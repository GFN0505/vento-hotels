// The shape every import kind fills: check the rows (fields, codes, duplicates) for the preview,
// apply one checked row inside its batch's savepoint, and say what a row and the import were.
import type { Database } from '../../../db/client.ts'
import type { Reader } from '../../../folios/context.ts'
import type { MatchingHotel } from '../../../matching/context.ts'
import type { Access } from '../../../tenancy/access.ts'
import type { Problem, SheetRow } from '../cells.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type Checked = {
  rowNumber: number
  raw: Record<string, string>
  status: 'valid' | 'invalid' | 'duplicate'
  normalized: Record<string, unknown> | null
  errors: Problem[]
}

// `asOf`: the date the file's balances are at, for kinds that ask for one (ledger opening balances).
export type CheckContext = {
  db: Reader
  access: Access
  hotel: MatchingHotel
  asOf?: string | undefined
}
export type ApplyContext = { tx: Tx; access: Access; hotel: MatchingHotel; jobId: string }

// What applying a row made, for its undo; `version` where undo checks nothing changed since.
export type Created = { kind: string; id: string; version?: number }
export type Applied = { created: Created[] } | { duplicate: string }

export type Kind<N> = {
  check: (ctx: CheckContext, rows: SheetRow[]) => Promise<Checked[]>
  apply: (ctx: ApplyContext, row: N) => Promise<Applied>
  previewHeaders: string[]
  previewCells: (row: N) => string[]
  summary: (rows: N[]) => { label: string; value: string }[]
}

export function checked(
  row: SheetRow,
  errors: Problem[],
  normalized: Record<string, unknown> | null,
  duplicate?: string,
): Checked {
  if (errors.length)
    return { rowNumber: row.rowNumber, raw: row.raw, status: 'invalid', normalized: null, errors }
  if (duplicate) {
    return {
      rowNumber: row.rowNumber,
      raw: row.raw,
      status: 'duplicate',
      normalized,
      errors: [{ field: null, message: duplicate }],
    }
  }
  return { rowNumber: row.rowNumber, raw: row.raw, status: 'valid', normalized, errors: [] }
}

export const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-NG')} ${n === 1 ? one : many}`
