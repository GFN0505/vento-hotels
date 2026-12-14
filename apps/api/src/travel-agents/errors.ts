// Travel agent errors in the spec's words ("Empty, error and edge cases", the permissions), each
// with a `data.code` from TRAVEL_AGENT_ERROR_CODES so the web app can react. Never names another
// group's records.
import { ORPCError } from '@orpc/server'
import { clockAt, DEFAULT_TIME_ZONE } from '@vento/shared'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const READ_ONLY = 'Only front desk, sales and managers can see travel agents.'
export const MANAGE_ONLY =
  'Only sales, revenue, GMs, finance and the owner can change travel agents. Ask your GM.'

export const noPermission = (message: string) => new ORPCError('FORBIDDEN', { message })

export const agentNotFound = () =>
  make('NOT_FOUND', 'AGENT_NOT_FOUND', "We couldn't find that travel agent")

// Booking with an agent that was archived meanwhile (online, or a request sent late).
export const agentArchivedForBooking = (name: string) =>
  make(
    'CONFLICT',
    'AGENT_ARCHIVED',
    `${name} was archived. Pick another agent or book without one.`,
  )
export const agentIsArchived = (name: string) =>
  make('CONFLICT', 'AGENT_ARCHIVED', `${name} is archived.`)

export const agentNameTaken = (clash: { id: string; name: string }) =>
  make('CONFLICT', 'AGENT_NAME_TAKEN', `${clash.name} is already a travel agent.`, {
    field: 'name',
    agentId: clash.id,
  })

export const agentChanged = (name: string, by: { name: string; at: Date } | null) =>
  make(
    'CONFLICT',
    'AGENT_CHANGED',
    by
      ? `${by.name} changed ${name} at ${clockAt(by.at, DEFAULT_TIME_ZONE)}. Check their changes and try again.`
      : `${name} was changed meanwhile. Check the changes and try again.`,
    { byName: by?.name ?? null, at: by?.at.toISOString() ?? null },
  )

export const agentAndAccount = () =>
  make('BAD_REQUEST', 'AGENT_AND_ACCOUNT', 'Pick a travel agent or a corporate account, not both', {
    field: 'travelAgentId',
  })

export const referenceTaken = (reference: string, booking: { id: string; number: string }) =>
  make(
    'CONFLICT',
    'AGENT_REFERENCE_TAKEN',
    `${reference} is already on booking ${booking.number}. Check it isn't the same booking.`,
    { field: 'agentReference', reservationId: booking.id, number: booking.number },
  )

export const planNotLinkable = () =>
  make(
    'BAD_REQUEST',
    'PLAN_NOT_CORPORATE',
    'Only plans for linked accounts and agents can be linked. Set Who can book it first.',
    { field: 'ratePlanId' },
  )

// Stage 5 brick 3 (plan ⚑ 7): Bills to corporate account names an account that isn't live.
export const billsToAccountArchived = () =>
  make(
    'BAD_REQUEST',
    'BILLS_TO_ACCOUNT_ARCHIVED',
    "That corporate account was archived or isn't in your group. Pick another.",
    { field: 'billsToAccountId' },
  )
