// Reads the first sheet of an .xlsx as rows of text, and writes a simple one (the demo's statement).
// Cells come from their stored text: a number stays the digits Excel saved (never read through a
// float), formulas give their cached value, macros are never run (they aren't even read).
import { dec, IMPORT_MAX_ROWS } from '@vento/shared'
import { openZip, writeZip, type Zip, ZipError } from './zip.ts'

// More columns than any statement has; cells beyond are ignored.
const MAX_COLUMNS = 200

export class XlsxError extends Error {}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) => {
    if (code[0] === '#') {
      const n =
        code[1] === 'x' || code[1] === 'X'
          ? Number.parseInt(code.slice(2), 16)
          : Number(code.slice(1))
      return n <= 0x10ffff ? String.fromCodePoint(n) : '\ufffd'
    }
    return ENTITIES[code.toLowerCase()] ?? ''
  })
}

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// All the text runs of a string item (rich text has several <t>).
const textOf = (xml: string) =>
  [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => decode(m[1] ?? '')).join('')

function sharedStrings(xml: string | undefined): string[] {
  if (!xml) return []
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1] ?? ''))
}

function firstSheetPath(files: Zip): string {
  const workbook = files.read('xl/workbook.xml')?.toString('utf8')
  const rels = files.read('xl/_rels/workbook.xml.rels')?.toString('utf8')
  const sheet = workbook?.match(/<sheet\b[^>]*\br:id="([^"]+)"/)?.[1]
  if (sheet && rels) {
    const rel = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)]
      .map((m) => m[1] ?? '')
      .find((attrs) => attrs.includes(`Id="${sheet}"`))
    const target = rel?.match(/Target="([^"]+)"/)?.[1]
    if (target) return target.startsWith('/') ? target.slice(1) : `xl/${target}`
  }
  if (files.has('xl/worksheets/sheet1.xml')) return 'xl/worksheets/sheet1.xml'
  throw new XlsxError('no worksheet')
}

// "C12" → 2 (zero-based column).
function columnOf(ref: string): number {
  const letters = ref.match(/^[A-Z]+/)?.[0] ?? 'A'
  let n = 0
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

export function readXlsx(buf: Buffer): string[][] {
  try {
    return parse(openZip(buf))
  } catch (error) {
    if (error instanceof XlsxError) throw error
    if (error instanceof ZipError || error instanceof RangeError) throw new XlsxError(error.message)
    throw error
  }
}

function parse(files: Zip): string[][] {
  const strings = sharedStrings(files.read('xl/sharedStrings.xml')?.toString('utf8'))
  const sheet = files.read(firstSheetPath(files))?.toString('utf8')
  if (!sheet) throw new XlsxError('no worksheet')
  const rows: string[][] = []
  for (const rowMatch of sheet.matchAll(/<row\b[^>]*\/>|<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    // Past the row limit, rows are only counted (readGrid says how many), never parsed.
    if (rows.length > IMPORT_MAX_ROWS + 10) {
      rows.push(rowMatch[1] ? ['…'] : [])
      continue
    }
    rows.push(cellsOf(rowMatch[1] ?? '', strings))
  }
  return rows
}

// Excel stores numbers as binary floats, so ₦1,250.50 can arrive as "1250.4999999999999". A float
// only holds 15 significant digits for sure: past that it's noise, rounded off here (as decimals).
export function tidyNumber(text: string): string {
  const digits = text.replace(/^-|\.|e.*$/gi, '').replace(/^0+/, '').length
  if (digits < 16 || !/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(text)) return text
  return dec(text).toSignificantDigits(15).toFixed()
}

function cellsOf(row: string, strings: readonly string[]): string[] {
  const cells: string[] = []
  let next = 0
  for (const cell of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const attrs = cell[1] ?? ''
    const body = cell[2] ?? ''
    const ref = attrs.match(/\br="([A-Z]+\d+)"/)?.[1]
    const col = ref ? columnOf(ref) : next
    if (col >= MAX_COLUMNS) break
    const type = attrs.match(/\bt="([^"]+)"/)?.[1] ?? 'n'
    const value = body.match(/<v>([\s\S]*?)<\/v>/)?.[1]
    let text = ''
    if (type === 's') text = strings[Number(value)] ?? ''
    else if (type === 'inlineStr') text = textOf(body)
    else if (value !== undefined) text = type === 'n' ? tidyNumber(decode(value)) : decode(value)
    while (cells.length < col) cells.push('')
    cells[col] = text
    next = col + 1
  }
  return cells
}

type Cell = string | { number: string }

const colName = (i: number) => {
  let s = ''
  let n = i + 1
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

function sheetXml(rows: readonly (readonly Cell[])[]): string {
  return rows
    .map((row, r) => {
      const cells = row
        .map((cell, c) => {
          const ref = `${colName(c)}${r + 1}`
          return typeof cell === 'string'
            ? `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`
            : `<c r="${ref}"><v>${cell.number}</v></c>`
        })
        .join('')
      return `<row r="${r + 1}">${cells}</row>`
    })
    .join('')
}

// A one-sheet workbook of text and numbers (numbers as typed, e.g. '450000.00').
export function writeXlsx(rows: readonly (readonly Cell[])[]): Buffer {
  return writeWorkbook([{ name: 'Statement', rows }])
}

// A workbook of text sheets (brick 17's templates: the columns, then Notes).
export function writeWorkbook(
  sheets: readonly { name: string; rows: readonly (readonly Cell[])[] }[],
): Buffer {
  const xml = (body: string) =>
    Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`)
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const sheetType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml'
  const n = sheets.map((_, i) => i + 1)
  return writeZip([
    {
      name: '[Content_Types].xml',
      data: xml(
        `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="${sheetType}"/>`).join('')}</Types>`,
      ),
    },
    {
      name: '_rels/.rels',
      data: xml(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
    },
    {
      name: 'xl/workbook.xml',
      data: xml(
        `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: xml(
        `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map((i) => `<Relationship Id="rId${i}" Type="${rel}/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}</Relationships>`,
      ),
    },
    ...sheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: xml(
        `<worksheet xmlns="${main}"><sheetData>${sheetXml(sheet.rows)}</sheetData></worksheet>`,
      ),
    })),
  ])
}
