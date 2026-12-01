// Data import errors in the spec's words ("UI copy"), each with a `data.code`.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'
const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const importForbidden = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN_REQUIRED',
    'Imports need your own sign-in, not a shared device. Sign in with your password.',
  )
export const dataImportNotFound = () =>
  make('NOT_FOUND', 'IMPORT_NOT_FOUND', "We couldn't find that import")
export const columnsMissing = (headers: readonly string[]) =>
  make(
    'BAD_REQUEST',
    'IMPORT_COLUMNS_MISSING',
    `This file has no ${headers.join(', ')} ${headers.length === 1 ? 'column' : 'columns'}. Use the template.`,
    { columns: headers },
  )
export const problemsLeft = (count: number) =>
  make(
    'CONFLICT',
    'IMPORT_HAS_PROBLEMS',
    `${count === 1 ? '1 row has' : `${count} rows have`} a problem. Fix the file, or turn on Skip rows with problems.`,
  )
export const nothingToImport = () =>
  make('CONFLICT', 'IMPORT_NOTHING_NEW', 'Every row is already in Vento. Nothing new to import.')
export const notPreviewed = () =>
  make('CONFLICT', 'IMPORT_UNDO_BLOCKED', 'This import was undone. Upload the file again.')
export const notApplied = () =>
  make(
    'CONFLICT',
    'IMPORT_UNDO_BLOCKED',
    "This import hasn't been applied, so there's nothing to undo.",
  )
export const undoExpired = (when: string) =>
  make(
    'CONFLICT',
    'IMPORT_UNDO_EXPIRED',
    `Imports can be undone for 24 hours. This one was applied ${when}.`,
  )
