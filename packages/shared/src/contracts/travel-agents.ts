// Travel agents (spec: docs/specs/stage-4-travel-agents.md). Behind the guests_sales feature.
// Agents are group-level master data that every corporate reader sees (CORPORATE_READERS); creating,
// editing, archiving and linking plans need corporate.manage. An agent's bookings and their totals
// cover only the hotels the member may read. No input carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { emailField, phoneField } from '../guests.ts'
import { idSchema } from '../ids.ts'
import { pageQuerySchema, pageSchema } from '../pagination.ts'
import { reservationStatusSchema } from '../reservations.ts'
import {
  agentContactSchema,
  agentFieldsSchema,
  agentNameSchema,
  agentNotesSchema,
  commissionPercentSchema,
  iataNumberSchema,
} from '../travel-agents.ts'

// `data.code` on errors from these procedures and from booking with an agent.
export const TRAVEL_AGENT_ERROR_CODES = [
  'AGENT_NOT_FOUND',
  'AGENT_ARCHIVED',
  'AGENT_NAME_TAKEN', // data: { agentId }
  'AGENT_CHANGED', // data: { byName, at }
  'AGENT_AND_ACCOUNT',
  'AGENT_REFERENCE_TAKEN', // data: { reservationId, number }
  'PLAN_NOT_CORPORATE',
  'PLAN_NOT_LINKED',
  // Stage 5 brick 3: Bills to corporate account names an archived or unknown account.
  'BILLS_TO_ACCOUNT_ARCHIVED',
  'FEATURE_OFF',
] as const
export type TravelAgentErrorCode = (typeof TRAVEL_AGENT_ERROR_CODES)[number]

export const AGENT_SEGMENTS = ['active', 'archived'] as const
export type AgentSegment = (typeof AGENT_SEGMENTS)[number]

export const agentRowSchema = z.object({
  id: idSchema,
  name: z.string(),
  contactName: z.string().nullable(),
  // Masked (D45): travelAgents.contact shows it in full, audited.
  maskedPhone: z.string().nullable(),
  commissionPercent: z.string().nullable(),
  linkedPlans: z.number().int(),
  // Bookings at the hotels the reader may read (all statuses).
  bookings: z.number().int(),
  archived: z.boolean(),
})
export type AgentRow = z.infer<typeof agentRowSchema>

export const listAgentsSchema = pageQuerySchema.extend({
  segment: z.enum(AGENT_SEGMENTS).default('active'),
  q: z.string().trim().max(120).optional(),
})
export type ListAgentsInput = z.input<typeof listAgentsSchema>

export const agentListSchema = pageSchema(agentRowSchema).extend({
  // The group has no active agent at all (the first empty state).
  none: z.boolean(),
  can: z.object({ create: z.boolean() }),
})
export type AgentList = z.infer<typeof agentListSchema>

export const agentSearchItemSchema = z.object({
  id: idSchema,
  name: z.string(),
  commissionPercent: z.string().nullable(),
  // The agent's linked plans at the hotel asked about.
  ratePlanIds: z.array(idSchema),
})
export type AgentSearchItem = z.infer<typeof agentSearchItemSchema>

export const linkedPlanSchema = z.object({
  ratePlanId: idSchema,
  planName: z.string(),
  propertyId: idSchema,
  hotelName: z.string(),
  planArchived: z.boolean(),
})
export type LinkedPlan = z.infer<typeof linkedPlanSchema>

export const agentDetailSchema = z.object({
  id: idSchema,
  name: z.string(),
  contactName: z.string().nullable(),
  // Masked (D45): travelAgents.contact shows it in full, audited. The edit sheet leaves the
  // phone blank to keep it.
  maskedPhone: z.string().nullable(),
  email: z.string().nullable(),
  iataNumber: z.string().nullable(),
  commissionPercent: z.string().nullable(),
  notes: z.string().nullable(),
  archived: z.boolean(),
  version: z.number().int(),
  // At the hotels the reader works at.
  linkedPlans: z.array(linkedPlanSchema),
  // Stage 5 brick 3 (plan ⚑ 7): the corporate account the agency pays through, or none.
  billsTo: z.object({ id: idSchema, number: z.string(), name: z.string() }).nullable(),
  can: z.object({ edit: z.boolean(), book: z.boolean() }),
})
export type AgentDetail = z.infer<typeof agentDetailSchema>

export const agentBookingsInputSchema = pageQuerySchema.extend({
  agentId: idSchema,
  propertyId: idSchema.optional(),
  status: reservationStatusSchema.optional(),
  arrivalFrom: calendarDateSchema.optional(),
  arrivalTo: calendarDateSchema.optional(),
})
export type AgentBookingsInput = z.input<typeof agentBookingsInputSchema>

export const agentBookingRowSchema = z.object({
  id: idSchema,
  number: z.string(),
  guestName: z.string(),
  propertyName: z.string(),
  arrival: calendarDateSchema,
  departure: calendarDateSchema,
  status: reservationStatusSchema,
  reference: z.string().nullable(),
  total: z.string(),
})
export type AgentBookingRow = z.infer<typeof agentBookingRowSchema>

export const agentBookingsSchema = pageSchema(agentBookingRowSchema).extend({
  // Over every booking the filters match, not only this page. Room nights leave out cancelled
  // and no-show stays.
  totals: z.object({ bookings: z.number().int(), roomNights: z.number().int() }),
})
export type AgentBookings = z.infer<typeof agentBookingsSchema>

export const createAgentSchema = agentFieldsSchema
export type CreateAgentInput = z.input<typeof createAgentSchema>

// Each field sent replaces the stored one; null clears it.
export const updateAgentSchema = z.object({
  agentId: idSchema,
  version: z.number().int().min(1),
  name: agentNameSchema.optional(),
  contactName: agentContactSchema.nullable().optional(),
  phone: phoneField.nullable().optional(),
  email: emailField.nullable().optional(),
  iataNumber: iataNumberSchema.nullable().optional(),
  commissionPercent: commissionPercentSchema.nullable().optional(),
  notes: agentNotesSchema.nullable().optional(),
  billsToAccountId: idSchema.nullable().optional(),
})
export type UpdateAgentInput = z.input<typeof updateAgentSchema>

export const setPlanAgentsSchema = z.object({
  ratePlanId: idSchema,
  agentIds: z.array(idSchema).max(200),
})
export type SetPlanAgentsInput = z.input<typeof setPlanAgentsSchema>

const named = z.object({ id: idSchema, name: z.string() })

export const travelAgentsContract = {
  travelAgents: {
    list: oc.input(listAgentsSchema).output(agentListSchema),
    // The picker: active agents by name, with their linked plans at the hotel when one is given.
    search: oc
      .input(z.object({ q: z.string().trim().max(120), propertyId: idSchema.optional() }))
      .output(z.object({ items: z.array(agentSearchItemSchema) })),
    get: oc.input(z.object({ agentId: idSchema })).output(agentDetailSchema),
    // Show: the agency's full phone (D45), audited as travel_agent.contact_viewed.
    contact: oc
      .input(z.object({ agentId: idSchema }))
      .output(z.object({ phone: z.string().nullable() })),
    bookings: oc.input(agentBookingsInputSchema).output(agentBookingsSchema),
    create: oc.input(createAgentSchema).output(agentDetailSchema),
    update: oc.input(updateAgentSchema).output(agentDetailSchema),
    archive: oc.input(z.object({ agentId: idSchema })).output(agentDetailSchema),
    // Rates & channels › a plan's Who can book it: the agents a corporate-only plan is linked to.
    setPlanAgents: oc.input(setPlanAgentsSchema).output(z.object({ agents: z.array(named) })),
  },
}
