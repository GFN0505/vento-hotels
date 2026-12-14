// Travel agents (spec: docs/specs/stage-4-travel-agents.md): the agency's fields as typed in the
// sheet, and the agent's reference on a booking. The commission % is kept for the record only
// (copied onto each booking); nothing is posted or paid from it. Money rules don't apply: it is a
// percentage, a decimal string with up to two places.
import { z } from 'zod'
import { emailField, phoneField } from './guests.ts'
import { idSchema } from './ids.ts'
import { dec } from './money.ts'

export const AGENT_NAME_MAX = 120
export const AGENT_NOTES_MAX = 500
export const AGENT_REFERENCE_MAX = 40
export const MAX_COMMISSION_PERCENT = '30'

export const agentNameSchema = z
  .string()
  .trim()
  .min(2, 'Enter the agency name')
  .max(AGENT_NAME_MAX, 'Use 120 characters or fewer')

const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, message)
    .transform((value) => (value === '' ? undefined : value))

export const agentContactSchema = optionalText(80, 'Use 80 characters or fewer')
export const agentNotesSchema = optionalText(AGENT_NOTES_MAX, 'Use 500 characters or fewer')

// IATA agency codes are 7 or 8 digits (the eighth is a check digit some agencies quote).
export const iataNumberSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s-]/g, ''))
  .refine(
    (value) => value === '' || /^\d{7,8}$/.test(value),
    'Use the 7 or 8 digits of the IATA number',
  )
  .transform((value) => (value === '' ? undefined : value))

// "10", "12.5", "7.25"; 0–30. Typed with a % sign or a comma is forgiven.
export const commissionPercentSchema = z
  .string()
  .trim()
  .transform((value) => value.replace('%', '').replace(',', '.').trim())
  .refine(
    (value) => value === '' || /^\d{1,2}(\.\d{1,2})?$/.test(value),
    'Use a percentage like 10 or 12.5',
  )
  .refine(
    (value) => value === '' || dec(value).lessThanOrEqualTo(MAX_COMMISSION_PERCENT),
    'Use 0 to 30%',
  )
  .transform((value) => (value === '' ? undefined : dec(value).toFixed(2)))

export const agentReferenceSchema = z
  .string()
  .trim()
  .max(AGENT_REFERENCE_MAX, 'Use 40 characters or fewer')
  .transform((value) => (value === '' ? undefined : value))

export const agentFieldsSchema = z.object({
  name: agentNameSchema,
  contactName: agentContactSchema.optional(),
  phone: phoneField.optional(),
  email: emailField.optional(),
  iataNumber: iataNumberSchema.optional(),
  commissionPercent: commissionPercentSchema.optional(),
  notes: agentNotesSchema.optional(),
  // Stage 5 brick 3 (plan ⚑ 7): the corporate account the agency pays through.
  billsToAccountId: idSchema.optional(),
})
export type AgentFields = z.infer<typeof agentFieldsSchema>
export type AgentFieldsInput = z.input<typeof agentFieldsSchema>

// "10%", "12.5%": the stored 10.00 without trailing zeros.
export function formatCommission(percent: string | null | undefined): string | null {
  if (percent === null || percent === undefined) return null
  return `${dec(percent).toString()}%`
}

// The reservation's line: "Travel agent · Skyline Travel & Tours · ref SKY-55821".
export function agentLine(agent: { name: string; reference: string | null }): string {
  return `Travel agent · ${agent.name}${agent.reference ? ` · ref ${agent.reference}` : ''}`
}
