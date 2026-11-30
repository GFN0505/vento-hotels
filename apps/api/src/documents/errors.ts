// Errors of the city ledger's printed documents in the spec's words ("Invoices", "Statement"), each
// with a `data.code` from CORPORATE_ERROR_CODES so the web app can react.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'NOT_FOUND' | 'PRECONDITION_FAILED'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const invoiceNotFound = () =>
  make('NOT_FOUND', 'INVOICE_NOT_FOUND', "We couldn't find that invoice")

// Opening balances came from the hotel's old system: Vento never issued them, so it can't print them.
export const openingBalanceNotPrintable = (legacyNumber: string) =>
  make(
    'BAD_REQUEST',
    'INVOICE_NOT_PRINTABLE',
    `${legacyNumber} is an opening balance from your old system. Print it from there.`,
  )

export const invoiceReadOnly = () =>
  make(
    'FORBIDDEN',
    'INVOICE_NOT_FOUND',
    'Only front desk, managers and finance can print invoices. Ask your GM.',
  )

export const statementReadOnly = () =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    'Only finance, sales, GMs and the owner can print statements. Ask finance.',
  )

export const companyNotFound = () =>
  make('NOT_FOUND', 'PROPERTY_NOT_FOUND', "We couldn't find that company")

export const statementAccessRequired = (entity: string) =>
  make(
    'FORBIDDEN',
    'COMPANY_ACCESS_REQUIRED',
    `Statements cover every ${entity} hotel. Only someone who works at all of them can print one. Ask finance.`,
  )

export const statementPeriod = () =>
  make('BAD_REQUEST', 'STATEMENT_PERIOD', 'Pick a From date on or before the To date.', {
    field: 'to',
  })

export const statementTooLong = (lines: number) =>
  make(
    'BAD_REQUEST',
    'STATEMENT_TOO_LONG',
    `This statement has ${lines.toLocaleString('en-NG')} lines. Pick a shorter period.`,
    { lines },
  )

export const printingOff = () =>
  make('PRECONDITION_FAILED', 'FEATURE_OFF', 'Printing is off on this server.')
