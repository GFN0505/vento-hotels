// From an uploaded file to rows of named cells (data-import skill, "Parsing"): CSV or the first
// sheet of an .xlsx, the header row found, and dates and money read the way the person mapped them.
// Nothing here keeps the file's unmapped columns: callers pick the mapped ones out.
import { type DateFormat, IMPORT_MAX_BYTES, IMPORT_MAX_ROWS, toAmount } from '@vento/shared'
import { parseCsv } from './csv.ts'
import { importEmpty, importFileType, importTooLarge, importTooManyRows } from './errors.ts'
import { readXlsx, XlsxError } from './xlsx.ts'

export type Grid = {
  headers: string[]
  rows: { rowNumber: number; cells: Record<string, string> }[]
}

const isZip = (bytes: Buffer) => bytes.length > 4 && bytes.readUInt32LE(0) === 0x04034b50

function cellsOf(bytes: Buffer, fileName: string): string[][] {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.xlsx') || isZip(bytes)) {
    if (!isZip(bytes)) throw importFileType()
    try {
      return readXlsx(bytes)
    } catch (error) {
      if (error instanceof XlsxError) throw importFileType()
      throw error
    }
  }
  if (!lower.endsWith('.csv') && !lower.endsWith('.txt')) throw importFileType()
  const text = bytes.toString('utf8')
  // A binary file renamed .csv.
  if (text.includes('\u0000')) throw importFileType()
  return parseCsv(text)
}

export function readGrid(fileName: string, bytes: Buffer): Grid {
  if (bytes.length > IMPORT_MAX_BYTES) throw importTooLarge()
  const raw = cellsOf(bytes, fileName).map((row) => row.map((cell) => cell.trim()))
  // The header row: the first with three or more filled cells (banks put the account name above it).
  const headerIndex = raw.findIndex((row) => row.filter(Boolean).length >= 3)
  if (headerIndex < 0) throw importEmpty()
  const seen = new Map<string, number>()
  const headers = (raw[headerIndex] ?? []).map((cell, i) => {
    const base = cell || `Column ${String.fromCharCode(65 + (i % 26))}`
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    return count === 1 ? base : `${base} (${count})`
  })
  const rows = raw
    .map((row, i) => ({ rowNumber: i + 1, row }))
    .slice(headerIndex + 1)
    .filter(({ row }) => row.some(Boolean))
    .map(({ rowNumber, row }) => ({
      rowNumber,
      cells: Object.fromEntries(headers.map((header, i) => [header, row[i] ?? ''])),
    }))
  if (rows.length === 0) throw importEmpty()
  if (rows.length > IMPORT_MAX_ROWS) throw importTooManyRows(rows.length)
  return { headers, rows }
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const pad = (n: number) => String(n).padStart(2, '0')
const TIME = String.raw`(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp][Mm]))?)?`

export type ParsedDate = { date: string; time: string | null }

function build(y: number, m: number, d: number, time: (string | undefined)[]): ParsedDate | null {
  const year = y < 100 ? 2000 + y : y
  const at = new Date(Date.UTC(year, m - 1, d))
  if (at.getUTCFullYear() !== year || at.getUTCMonth() !== m - 1 || at.getUTCDate() !== d)
    return null
  const [h, min, s, ampm] = time
  if (h === undefined || min === undefined)
    return { date: `${year}-${pad(m)}-${pad(d)}`, time: null }
  let hour = Number(h)
  if (ampm) hour = (hour % 12) + (ampm.toLowerCase() === 'pm' ? 12 : 0)
  if (hour > 23 || Number(min) > 59) return null
  return { date: `${year}-${pad(m)}-${pad(d)}`, time: `${pad(hour)}:${min}:${s ?? '00'}` }
}

// Excel's day count (1900 date system), when the cell held a date as a number.
function fromSerial(text: string): ParsedDate | null {
  if (!/^\d{5}(\.\d+)?$/.test(text)) return null
  const serial = Number(text)
  const ms = Math.round((serial - 25569) * 86_400_000)
  const at = new Date(ms)
  const time = serial % 1 ? at.toISOString().slice(11, 19) : null
  return { date: at.toISOString().slice(0, 10), time }
}

export function parseDate(text: string, format: DateFormat): ParsedDate | null {
  const value = text.trim()
  if (!value) return null
  const serial = fromSerial(value)
  if (serial) return serial
  const sep = String.raw`[\/\-. ]`
  if (format === 'YYYY-MM-DD') {
    const m = value.match(new RegExp(String.raw`^(\d{4})${sep}(\d{1,2})${sep}(\d{1,2})${TIME}$`))
    return m ? build(Number(m[1]), Number(m[2]), Number(m[3]), m.slice(4)) : null
  }
  if (format === 'DD-MMM-YYYY') {
    const m = value.match(
      new RegExp(String.raw`^(\d{1,2})[-\s\/]([A-Za-z]{3,9})[-\s\/,]*(\d{2}|\d{4})${TIME}$`),
    )
    const month = m ? MONTHS.indexOf((m[2] ?? '').slice(0, 3).toLowerCase()) + 1 : 0
    return m && month ? build(Number(m[3]), month, Number(m[1]), m.slice(4)) : null
  }
  const m = value.match(
    new RegExp(String.raw`^(\d{1,2})${sep}(\d{1,2})${sep}(\d{2}|\d{4})${TIME}$`),
  )
  if (!m) return null
  const [a, b] = [Number(m[1]), Number(m[2])]
  return format === 'DD/MM/YYYY'
    ? build(Number(m[3]), b, a, m.slice(4))
    : build(Number(m[3]), a, b, m.slice(4))
}

export type ParsedAmount =
  | { ok: true; value: string | null }
  | { ok: false; reason: 'decimals' | 'invalid' }

// "125000", "125,000.00", "₦125,000.00", "(5,000.00)" or "-5000": a decimal string, never a float.
export function parseAmount(text: string): ParsedAmount {
  let value = text
    .trim()
    .replace(/^(NGN|USD|GBP|EUR)\s*/i, '')
    .replace(/[₦$£€\s,]/g, '')
  if (!value || value === '-') return { ok: true, value: null }
  let negative = false
  if (/^\(.*\)$/.test(value)) {
    negative = true
    value = value.slice(1, -1)
  }
  if (value.startsWith('-')) {
    negative = !negative
    value = value.slice(1)
  }
  if (!/^\d+(\.\d+)?$/.test(value)) return { ok: false, reason: 'invalid' }
  if ((value.split('.')[1] ?? '').length > 2) return { ok: false, reason: 'decimals' }
  return { ok: true, value: toAmount(negative ? `-${value}` : value) }
}
