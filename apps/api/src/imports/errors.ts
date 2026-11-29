// Import errors in the spec's words ("Import errors", "UI copy"), each with a `data.code` from
// MATCHING_ERROR_CODES.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'
const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const IMPORT_ONLY = 'Only a GM, finance or the owner can import statements. Ask your GM.'

export const importFileType = () =>
  make('BAD_REQUEST', 'IMPORT_FILE_TYPE', 'Upload a CSV or Excel (.xlsx) file.')
export const importEmpty = () => make('BAD_REQUEST', 'IMPORT_EMPTY', 'This file has no rows.')
export const importTooLarge = () =>
  make('BAD_REQUEST', 'IMPORT_TOO_LARGE', 'That file is over 5 MB. Split it into smaller files.')
export const importTooManyRows = (rows: number) =>
  make(
    'BAD_REQUEST',
    'IMPORT_TOO_LARGE',
    `This file has ${rows.toLocaleString('en-NG')} rows. Split it into files of up to 5,000 rows.`,
  )
export const columnsRequired = (label: string, field: string) =>
  make('BAD_REQUEST', 'IMPORT_COLUMNS_REQUIRED', `Choose the column for ${label}.`, { field })
export const hasProblems = (count: number) =>
  make(
    'CONFLICT',
    'IMPORT_HAS_PROBLEMS',
    `${count === 1 ? '1 row has' : `${count} rows have`} a problem. Fix the file, or turn on Skip rows with problems.`,
  )
export const nothingNew = () =>
  make(
    'CONFLICT',
    'IMPORT_NOTHING_NEW',
    'Every line in this file was already imported. Nothing new to add.',
  )
export const importNotFound = () =>
  make('NOT_FOUND', 'IMPORT_NOT_FOUND', "We couldn't find that import")
export const importNotReady = () =>
  make('CONFLICT', 'IMPORT_COLUMNS_REQUIRED', 'Match the columns in your file first.')
export const importClosed = () =>
  make('CONFLICT', 'IMPORT_UNDO_BLOCKED', 'This import was undone. Import the file again.')
export const noStorage = () =>
  make(
    'CONFLICT',
    'IMPORT_NO_STORAGE',
    "Statement imports aren't set up on this server yet. Ask Vento.",
  )
export const undoExpired = (when: string) =>
  make(
    'CONFLICT',
    'IMPORT_UNDO_EXPIRED',
    `Imports can be undone for 24 hours. This one was at ${when}.`,
  )
export const undoBlocked = (lines: number, words: string) =>
  make(
    'CONFLICT',
    'IMPORT_UNDO_BLOCKED',
    `${lines === 1 ? '1 line' : `${lines} lines`} can't be undone: ${words}`,
  )
