// Corporate account errors in the spec's words ("Corporate accounts", "Negotiated rates", "Empty,
// error and edge cases", the permissions table), each with a `data.code` from CORPORATE_ERROR_CODES
// so the web app can react. Never names another group's records.
import { ORPCError } from '@orpc/server'
import { clockAt, DEFAULT_TIME_ZONE, formatMoney } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export const READ_ONLY = 'Only front desk, sales and managers can see corporate accounts.'
export const MANAGE_ONLY =
  'Only sales, revenue, GMs, finance and the owner can change corporate accounts. Ask your GM.'
export const CREDIT_ONLY = 'Only finance or the owner can set credit limits. Ask your finance team.'
export const FIGURES_ONLY = 'Only finance, sales and managers can see what companies owe.'

export const noPermission = (message: string) => new ORPCError('FORBIDDEN', { message })

export const accountNotFound = () =>
  make('NOT_FOUND', 'ACCOUNT_NOT_FOUND', "We couldn't find that corporate account")

// Booking with an account that was archived meanwhile.
export const accountArchivedForBooking = (name: string) =>
  make(
    'CONFLICT',
    'ACCOUNT_ARCHIVED',
    `${name} was archived. Pick another account or book without one.`,
  )
export const accountIsArchived = (name: string) =>
  make('CONFLICT', 'ACCOUNT_ARCHIVED', `${name} is archived. Restore it to change it.`)

export const accountNameTaken = (clash: { id: string; name: string; number: string }) =>
  make('CONFLICT', 'ACCOUNT_NAME_TAKEN', `${clash.name} already exists (${clash.number}).`, {
    field: 'name',
    accountId: clash.id,
    number: clash.number,
  })
export const accountTinTaken = (clash: { id: string; name: string; number: string }) =>
  make('CONFLICT', 'ACCOUNT_TIN_TAKEN', `${clash.name} already exists (${clash.number}).`, {
    field: 'tin',
    accountId: clash.id,
    number: clash.number,
  })

export const accountChanged = (name: string, by: { name: string; at: Date } | null) =>
  make(
    'CONFLICT',
    'ACCOUNT_CHANGED',
    by
      ? `${by.name} changed ${name} at ${clockAt(by.at, DEFAULT_TIME_ZONE)}. Check their changes and try again.`
      : `${name} was changed meanwhile. Check the changes and try again.`,
    { byName: by?.name ?? null, at: by?.at.toISOString() ?? null },
  )

export const tinRequiredForCredit = (name: string) =>
  make(
    'BAD_REQUEST',
    'TIN_REQUIRED_FOR_CREDIT',
    `Add ${name}'s TIN before giving it credit. Invoices carry it.`,
    { field: 'creditLimit' },
  )
// Clearing the TIN of an account that has credit.
export const tinNeededForCredit = (name: string) =>
  make(
    'BAD_REQUEST',
    'TIN_REQUIRED_FOR_CREDIT',
    `${name} has credit, so it needs its TIN. Set its credit to ₦0.00 first.`,
    { field: 'tin' },
  )

export const accountHasBalance = (name: string, balance: string) =>
  make(
    'CONFLICT',
    'ACCOUNT_HAS_BALANCE',
    balance.startsWith('-')
      ? `${name} has ${naira(balance.slice(1))} in credit. Archive it once that's settled.`
      : `${name} still owes ${naira(balance)}. Archive it once it's paid.`,
    { balance },
  )
export const accountHasOpenFolios = (name: string) =>
  make(
    'CONFLICT',
    'ACCOUNT_HAS_OPEN_FOLIOS',
    `${name} has a guest in house. Archive it after they check out.`,
  )
export const accountHasBookings = (name: string, count: number) =>
  make(
    'CONFLICT',
    'ACCOUNT_HAS_BOOKINGS',
    `${name} has ${count === 1 ? 'a booking' : `${count} bookings`} still to come. Archive it after ${count === 1 ? 'it ends' : 'they end'} or book ${count === 1 ? 'it' : 'them'} without the account.`,
    { count },
  )
export const accountBillsAgents = (name: string, agents: readonly string[]) =>
  make(
    'CONFLICT',
    'ACCOUNT_BILLS_AGENTS',
    `${agents.join(', ')} ${agents.length === 1 ? 'bills' : 'bill'} to ${name}. Unlink ${agents.length === 1 ? 'it' : 'them'} on the travel agent first, then archive.`,
    { agents },
  )

export const planNotCorporate = () =>
  make('BAD_REQUEST', 'PLAN_NOT_CORPORATE', 'Only corporate-only plans can be linked.', {
    field: 'ratePlanId',
  })
export const planAlreadyLinked = (plan: string, account: string) =>
  make('CONFLICT', 'PLAN_ALREADY_LINKED', `${plan} is already one of ${account}'s rates.`)
export const planNotLinked = (plan: string, account: string) =>
  make('BAD_REQUEST', 'PLAN_NOT_LINKED', `${plan} is for ${account}'s bookings.`, {
    field: 'ratePlanId',
  })
export const linkNotFound = () =>
  make('NOT_FOUND', 'PLAN_NOT_LINKED', "That rate isn't linked to this account")
