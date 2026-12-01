// From the uploaded grid to template cells (spec: "Kinds"): headers matched by name ignoring case,
// spaces and punctuation; extra columns ignored; a missing required column refuses the file. Dates
// and money read as the templates say, never guessed, money never through a float.
import {
  DATA_IMPORT_COLUMNS,
  type DataImportColumn,
  type DataImportKind,
  headerKey,
} from '@vento/shared'
import type { Grid } from '../parse.ts'
import { parseAmount, parseDate } from '../parse.ts'
import { columnsMissing } from './errors.ts'

export type Problem = { field: string | null; message: string }

export type SheetRow = {
  rowNumber: number
  // By column key ("roomType"), trimmed; '' when empty or the column is absent.
  cells: Record<string, string>
  // By template header, the cells kept for the problems download.
  raw: Record<string, string>
}

export function sheetRows(kind: DataImportKind, grid: Grid): SheetRow[] {
  const columns = DATA_IMPORT_COLUMNS[kind]
  const byKey = new Map(grid.headers.map((header) => [headerKey(header), header]))
  const found = new Map<string, string>()
  for (const column of columns) {
    const header = byKey.get(headerKey(column.header))
    if (header) found.set(column.key, header)
  }
  const missing = columns.filter((column) => column.required && !found.has(column.key))
  if (missing.length) throw columnsMissing(missing.map((column) => column.header))
  return grid.rows.map((row) => {
    const cells: Record<string, string> = {}
    const raw: Record<string, string> = {}
    for (const column of columns) {
      const header = found.get(column.key)
      const value = header ? (row.cells[header] ?? '').trim() : ''
      cells[column.key] = value
      if (header) raw[column.header] = value
    }
    return { rowNumber: row.rowNumber, cells, raw }
  })
}

export const headerOf = (kind: DataImportKind, key: string): string =>
  DATA_IMPORT_COLUMNS[kind].find((column: DataImportColumn) => column.key === key)?.header ?? key

// 25/11/2026 (day first), 2026-11-25, 25-Nov-2026 or an Excel date cell.
export function dateCell(text: string): string | null {
  const value = text.trim()
  if (!value) return null
  const parsed =
    parseDate(value, 'YYYY-MM-DD') ??
    parseDate(value, 'DD-MMM-YYYY') ??
    parseDate(value, 'DD/MM/YYYY')
  return parsed?.date ?? null
}

export type MoneyCell = { ok: true; value: string | null } | { ok: false; message: string }

// "125000", "125,000.00" or "₦125,000.00": naira only, above zero, at most 2 decimals.
export function moneyCell(text: string): MoneyCell {
  if (/^\s*(USD|GBP|EUR|\$|£|€)/i.test(text)) {
    return { ok: false, message: 'Enter naira amounts.' }
  }
  const parsed = parseAmount(text)
  if (!parsed.ok) {
    return {
      ok: false,
      message: parsed.reason === 'decimals' ? 'Use at most 2 decimals' : 'Not an amount',
    }
  }
  if (parsed.value !== null && !/^\d/.test(parsed.value)) {
    return { ok: false, message: 'Enter an amount above ₦0.00' }
  }
  if (parsed.value === '0.00') return { ok: false, message: 'Enter an amount above ₦0.00' }
  return parsed
}

export function wholeNumber(text: string, fallback: number, min: number, max: number) {
  const value = text.trim()
  if (!value) return { ok: true as const, value: fallback }
  if (!/^-?\d+$/.test(value)) return { ok: false as const }
  const n = Number(value)
  return n < min || n > max ? { ok: false as const } : { ok: true as const, value: n }
}

export function yesNo(text: string): boolean | null {
  const value = text.trim().toLowerCase()
  if (['', 'no', 'n', 'false', '0'].includes(value)) return false
  if (['yes', 'y', 'true', '1'].includes(value)) return true
  return null
}

// A code the file names that doesn't exist: the closest one by letters, for "Did you mean EXK?".
export function closest(code: string, codes: readonly string[]): string | null {
  const target = code.toUpperCase()
  let best: { code: string; score: number } | null = null
  for (const candidate of codes) {
    const shared = [...new Set(target)].filter((ch) => candidate.includes(ch)).length
    const score = shared / Math.max(target.length, candidate.length)
    if (candidate[0] === target[0] && score >= 0.5 && (!best || score > best.score)) {
      best = { code: candidate, score }
    }
  }
  return best?.code ?? null
}
