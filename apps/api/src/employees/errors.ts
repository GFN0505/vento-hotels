// Employee errors in the spec's words ("Empty, error and edge cases"), each with a `data.code` from
// EMPLOYEE_ERROR_CODES so the web app can react. Another group's ids and employees at hotels the
// member doesn't work at are "not found" alike, never revealing they exist.
import { ORPCError } from '@orpc/server'

type Status = 'BAD_REQUEST' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'

const make = (status: Status, code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError(status, { message, data: { code, ...data } })

export const READ_ONLY = 'Only HR, finance and the owner see employees.'
export const MANAGE_ONLY = 'Only HR and the owner add or change employees.'
export const PAY_ONLY = "Only HR, finance and the owner see and change employees' pay and bank."
export const SETUP_ONLY = 'Only finance and the owner set up pay components and pay rules.'

export const noPermission = (message: string) => make('FORBIDDEN', 'FORBIDDEN', message)
export const personalSignIn = () =>
  make(
    'FORBIDDEN',
    'PERSONAL_SIGN_IN',
    'Sign in with your own email and password to work on employees.',
  )
export const employeeNotFound = () =>
  make('NOT_FOUND', 'EMPLOYEE_NOT_FOUND', "We couldn't find that employee.")
export const employeeChanged = () =>
  make(
    'CONFLICT',
    'EMPLOYEE_CHANGED',
    'Someone changed this employee while you were editing. Reload to see their changes.',
  )
export const notActive = (name: string) =>
  make('CONFLICT', 'EMPLOYEE_NOT_ACTIVE', `${name} has left. Their record can't change now.`)
export const notLeft = (name: string) =>
  make('CONFLICT', 'EMPLOYEE_NOT_LEFT', `Mark ${name} as left before archiving.`)
export const allHotelsNeeded = (name: string) =>
  make(
    'FORBIDDEN',
    'ALL_HOTELS_NEEDED',
    `${name} works at a hotel you don't. Ask someone who works at all of them.`,
  )
export const staffNumberTaken = (number: string) =>
  make('CONFLICT', 'STAFF_NUMBER_TAKEN', `Staff number ${number} is taken.`, {
    field: 'staffNumber',
  })
export const hotelsOfCompany = (company: string) =>
  make('BAD_REQUEST', 'HOTELS_OF_COMPANY', `Pick hotels of ${company}.`, { field: 'propertyIds' })
export const companyNotFound = () =>
  make('BAD_REQUEST', 'HOTELS_OF_COMPANY', "We couldn't find that company.", { field: 'entityId' })
export const componentNotFound = () =>
  make('NOT_FOUND', 'COMPONENT_NOT_FOUND', "We couldn't find that pay component.")
export const componentNameTaken = (name: string) =>
  make('CONFLICT', 'COMPONENT_NAME_TAKEN', `There's already a pay component called ${name}.`, {
    field: 'name',
  })
export const memberNotFound = () =>
  make('BAD_REQUEST', 'MEMBER_NOT_FOUND', "We couldn't find that member in your group.")
export const memberLinked = (name: string) =>
  make('CONFLICT', 'MEMBER_LINKED', `${name} is linked to another employee.`, {
    field: 'memberId',
  })
export const leftBeforeStart = () =>
  make('BAD_REQUEST', 'LEFT_BEFORE_START', "Leaving date can't be before the start date.", {
    field: 'leftOn',
  })
export const bankUnchanged = () =>
  make('BAD_REQUEST', 'BANK_UNCHANGED', 'That is the account already on file.')
export const ruleNotFound = () =>
  make('NOT_FOUND', 'RULE_NOT_FOUND', "We couldn't find that pay rule.")
export const ruleExists = (date: string) =>
  make('CONFLICT', 'RULE_EXISTS', `There's already a version from ${date}. Pick another date.`, {
    field: 'effectiveFrom',
  })
export const ruleVerified = () =>
  make('CONFLICT', 'RULE_VERIFIED', 'This version is already marked as checked.')
export const badInput = (field: string, message: string) =>
  make('BAD_REQUEST', 'BAD_REQUEST', message, { field })
export const payBeforeStart = () =>
  make('BAD_REQUEST', 'PAY_BEFORE_START', "Pay can't change before the start date.", {
    field: 'effectiveFrom',
  })
export const backdatedReason = () =>
  make('BAD_REQUEST', 'REASON_NEEDED', 'Give a reason for changing pay from a past date.', {
    field: 'reason',
  })
export const componentFixed = (name: string) =>
  make(
    'CONFLICT',
    'COMPONENT_FIXED',
    `${name} is one of the standard components: its name stays.`,
    {
      field: 'name',
    },
  )
