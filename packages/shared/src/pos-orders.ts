// Take orders and send (Stage 3 brick 2, spec: docs/specs/stage-3-take-orders.md). A check is opened
// on a table at an outlet with its covers, takes lines by seat (an item at the outlet's price plus
// its chosen options, a note for the kitchen), and Send turns every new line `sent` with one ticket
// per station. Every command carries ids the tablet made (UUID v7), so it works offline through the
// outbox and a resend is applied once. Money is a decimal string; nothing here is a float.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { dec, formatMoney, toAmount } from './money.ts'
import { OUTLET_KINDS, type PosTable, tableSchema } from './pos.ts'
import { formatNaira } from './rates.ts'

export const POS_MAX_COVERS = 20
export const POS_MAX_QUANTITY = 50
export const POS_NOTE_MAX = 60
// A check of more than 200 lines is a mistake or a banquet (banquets come with events).
export const POS_MAX_LINES = 200
export const POS_MAX_OPEN_CHECKS_PER_TABLE = 50
// A table with nothing sent for this long (since it was seated or its last Send) shows amber on
// the map and counts as "Waiting over 25 min" (D9, owner 23 Dec 2026); a room-service order, once
// open this long.
export const POS_WAITING_MINUTES = 25
// The table map and the check refresh this often online.
export const POS_REFRESH_MS = 15_000

export const CHECK_LINE_STATUSES = ['new', 'sent'] as const
export type CheckLineStatus = (typeof CHECK_LINE_STATUSES)[number]

export const VOID_UNSENT_REASONS = ['wrong_item', 'changed_mind', 'other'] as const
export type VoidUnsentReason = (typeof VOID_UNSENT_REASONS)[number]
export const VOID_UNSENT_LABELS: Record<VoidUnsentReason, string> = {
  wrong_item: 'Wrong item entered',
  changed_mind: 'Guest changed mind',
  other: 'Other',
}

export const coversSchema = z
  .number()
  .int()
  .min(1, 'At least 1 cover.')
  .max(POS_MAX_COVERS, `Up to ${POS_MAX_COVERS} covers.`)

// Reads -------------------------------------------------------------------------------------------

export const posCheckModifierSchema = z.object({
  optionId: idSchema,
  name: z.string(),
  price: z.string(),
})
export type PosCheckModifier = z.infer<typeof posCheckModifierSchema>

export const posCheckLineSchema = z.object({
  id: idSchema,
  // null: shared by the table.
  seat: z.number().int().nullable(),
  itemId: idSchema,
  name: z.string(),
  stationId: idSchema,
  quantity: z.number().int(),
  unitPrice: z.string(),
  lineTotal: z.string(),
  note: z.string().nullable(),
  status: z.enum(CHECK_LINE_STATUSES),
  sentAt: z.iso.datetime().nullable(),
  addedByName: z.string(),
  modifiers: z.array(posCheckModifierSchema),
  // Comped (Stage 3 brick 4): the line is ₦0.00 and `value` is what it was at its menu price.
  comp: z
    .object({ value: z.string(), reason: z.string(), byName: z.string() })
    .nullable()
    .default(null),
})
export type PosCheckLine = z.infer<typeof posCheckLineSchema>

// A payment on a check (Stage 3 brick 5). A transfer is Not confirmed until the matching queue or a
// manager confirms it; the reference is masked.
export const posCheckPaymentSchema = z.object({
  id: idSchema,
  method: z.enum(['cash', 'pos_terminal', 'bank_transfer']),
  amount: z.string(),
  reference: z.string().nullable(),
  terminal: z.string().nullable(),
  notConfirmed: z.boolean(),
  byName: z.string(),
  at: z.iso.datetime(),
})
export type PosCheckPayment = z.infer<typeof posCheckPaymentSchema>

// What the total includes, backed out of all-in prices by the tax rules in force (billed and paid
// checks only). Net + each line + rounding = the total.
export const posCheckTaxesSchema = z.object({
  net: z.string(),
  // taxId from Stage 5 brick 2, so the ledger finds the tax's account even after a rename; older
  // bills have only the name. ratePercent since the test fixes (D10): "VAT 7.5%" on the bill.
  lines: z.array(
    z.object({
      taxId: z.string().optional(),
      name: z.string(),
      ratePercent: z.string().optional(),
      amount: z.string(),
    }),
  ),
  rounding: z.string(),
})
export type PosCheckTaxes = z.infer<typeof posCheckTaxesSchema>

// A room-service order's room (brick 6b): the stay in it when the order was taken and the guest's
// display name then. No contact or ID data.
export const posCheckRoomSchema = z.object({
  roomId: idSchema,
  stayId: idSchema,
  number: z.string(),
  guestName: z.string(),
})
export type PosCheckRoom = z.infer<typeof posCheckRoomSchema>

export const posCheckSchema = z.object({
  id: idSchema,
  number: z.number().int(),
  outletId: idSchema,
  // A table's check, or a room-service order with `room` instead (exactly one of the two).
  tableId: idSchema.nullable(),
  room: posCheckRoomSchema.nullable().default(null),
  covers: z.number().int(),
  serverMemberId: idSchema,
  serverName: z.string(),
  openedAt: z.iso.datetime(),
  businessDate: z.string(),
  // The sum of the lines not voided: all-in at an all-in outlet.
  total: z.string(),
  // Oldest first; voided lines are kept in the record, not here.
  lines: z.array(posCheckLineSchema),
  // Brick 5: open → billed (the bill is printed) → paid. A paid check leaves the table map.
  status: z.enum(['open', 'billed', 'paid', 'merged', 'posted_to_room']).default('open'),
  billedAt: z.iso.datetime().nullable().default(null),
  // Bills printed so far: the second is "REPRINT · copy 2".
  billCopies: z.number().int().default(0),
  taxes: posCheckTaxesSchema.nullable().default(null),
  payments: z.array(posCheckPaymentSchema).default([]),
})
export type PosCheck = z.infer<typeof posCheckSchema>

export const posFloorInputSchema = z.object({ propertyId: idSchema, outletId: idSchema })
export const posFloorSchema = z.object({
  outlet: z.object({
    id: idSchema,
    name: z.string(),
    kind: z.enum(OUTLET_KINDS).default('restaurant'),
    pricesIncludeTaxes: z.boolean(),
  }),
  tables: z.array(tableSchema),
  // Open checks at the outlet, most recent first.
  checks: z.array(posCheckSchema),
  // The hotel's business date now, so the tablet knows when its saved tax rules are a day old.
  businessDate: z.string().nullable().default(null),
})
export type PosFloor = z.infer<typeof posFloorSchema>

export const posCheckInputSchema = z.object({ propertyId: idSchema, checkId: idSchema })

// The browser's registered device (decision 0022), if it is one, with its home outlet.
export const thisPosDeviceSchema = z.object({
  device: z
    .object({
      id: idSchema,
      name: z.string(),
      propertyId: idSchema,
      homeOutletId: idSchema.nullable(),
    })
    .nullable(),
})
export type ThisPosDevice = z.infer<typeof thisPosDeviceSchema>

export const setHomeOutletInputSchema = z.object({ outletId: idSchema })

// Commands ----------------------------------------------------------------------------------------

// What every command from a tablet carries: the hotel, the outbox's key and when it happened there.
const command = {
  propertyId: idSchema,
  idempotencyKey: idSchema,
  occurredAt: z.iso.datetime(),
}
export const posCommand = command

export const openCheckInputSchema = z
  .object({
    ...command,
    // Made on the tablet: the check exists there before the server has seen it.
    id: idSchema,
    outletId: idSchema,
    // A table at a restaurant or bar, or (room service, brick 6b) the room and the stay the tablet
    // saw in it: the server checks again that the guest is in house there.
    tableId: idSchema.optional(),
    room: z.object({ roomId: idSchema, stayId: idSchema }).optional(),
    covers: coversSchema,
  })
  .refine((input) => Boolean(input.tableId) !== Boolean(input.room), {
    message: 'A table or a room.',
    path: ['tableId'],
  })
export type OpenCheckInput = z.infer<typeof openCheckInputSchema>

const unique = <T>(values: readonly T[]) => new Set(values).size === values.length

export const newLineSchema = z.object({
  id: idSchema,
  itemId: idSchema,
  seat: z.number().int().min(1).max(POS_MAX_COVERS).nullable(),
  quantity: z
    .number()
    .int()
    .min(1, 'At least 1.')
    .max(POS_MAX_QUANTITY, `Up to ${POS_MAX_QUANTITY} at a time.`),
  optionIds: z.array(idSchema).max(40).refine(unique, 'Each choice once.').default([]),
  note: z
    .string()
    .trim()
    .max(POS_NOTE_MAX, `Keep the note under ${POS_NOTE_MAX} characters.`)
    .nullable()
    .default(null)
    .transform((value) => value || null),
})
export type NewLine = z.input<typeof newLineSchema>

export const addLinesInputSchema = z.object({
  ...command,
  checkId: idSchema,
  lines: z
    .array(newLineSchema)
    .min(1)
    .max(POS_MAX_LINES)
    .refine((lines) => unique(lines.map((line) => line.id)), 'Each line once.'),
})
export type AddLinesInput = z.input<typeof addLinesInputSchema>

export const setCoversInputSchema = z.object({
  ...command,
  checkId: idSchema,
  covers: coversSchema,
})
export type SetCoversInput = z.infer<typeof setCoversInputSchema>

export const sendInputSchema = z.object({ ...command, checkId: idSchema })
export type SendInput = z.infer<typeof sendInputSchema>

export const voidUnsentInputSchema = z
  .object({
    ...command,
    checkId: idSchema,
    lineId: idSchema,
    reason: z.enum(VOID_UNSENT_REASONS),
    note: z.string().trim().max(200, 'Keep it under 200 characters.').optional(),
  })
  .refine((input) => input.reason !== 'other' || (input.note?.length ?? 0) >= 3, {
    message: 'Say why in a few words.',
    path: ['note'],
  })
export type VoidUnsentInput = z.infer<typeof voidUnsentInputSchema>

// Voids after send and comps (Stage 3 brick 4, spec: docs/specs/stage-3-voids-and-comps.md). Both
// need pos.void_after_send: a waiter asks an F&B manager or GM to enter their PIN on the same tablet
// (an approval of kind pos_void or pos_comp). Online the server checks the PIN first and the command
// carries the approval; offline the tablet checks it against the saved verifiers and the command
// carries the approver, whom the server checks again when it syncs.
export const VOID_SENT_REASONS = ['changed_mind', 'wrong_item', 'wrong_table', 'other'] as const
export type VoidSentReason = (typeof VOID_SENT_REASONS)[number]
export const VOID_SENT_LABELS: Record<VoidSentReason, string> = {
  changed_mind: 'Guest changed mind',
  wrong_item: 'Wrong item entered',
  wrong_table: 'Entered on the wrong table',
  other: 'Other',
}

export const COMP_REASONS = ['service_delay', 'not_right', 'goodwill', 'other'] as const
export type CompReason = (typeof COMP_REASONS)[number]
export const COMP_LABELS: Record<CompReason, string> = {
  service_delay: 'Service delay',
  not_right: "Dish wasn't right",
  goodwill: 'Goodwill',
  other: 'Other',
}

const reasonNote = z.string().trim().max(200, 'Keep it under 200 characters.').optional()
// Who said yes: an approval given online, an approver whose PIN the tablet checked offline, or
// nobody (the person has the permission themselves).
const approvedBy = {
  approvalId: idSchema.optional(),
  offlineApproverId: idSchema.optional(),
  // HMAC-SHA256(the approver's offline key, offlineApprovalBinding(…)), hex: proof the PIN was typed.
  offlinePinProof: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
}
const oneApproval = (input: {
  approvalId?: string | undefined
  offlineApproverId?: string | undefined
  offlinePinProof?: string | undefined
}) =>
  !(input.approvalId && input.offlineApproverId) &&
  Boolean(input.offlineApproverId) === Boolean(input.offlinePinProof)
const noteWhenOther = (input: { reason: string; note?: string | undefined }) =>
  input.reason !== 'other' || (input.note?.length ?? 0) >= 3

export const voidSentInputSchema = z
  .object({
    ...command,
    checkId: idSchema,
    lineId: idSchema,
    reason: z.enum(VOID_SENT_REASONS),
    note: reasonNote,
    ...approvedBy,
  })
  .refine(noteWhenOther, { message: 'Say why in a few words.', path: ['note'] })
  .refine(oneApproval, { message: 'One approval.', path: ['approvalId'] })
export type VoidSentInput = z.infer<typeof voidSentInputSchema>

export const compInputSchema = z
  .object({
    ...command,
    checkId: idSchema,
    lineId: idSchema,
    reason: z.enum(COMP_REASONS),
    note: reasonNote,
    ...approvedBy,
  })
  .refine(noteWhenOther, { message: 'Say why in a few words.', path: ['note'] })
  .refine(oneApproval, { message: 'One approval.', path: ['approvalId'] })
export type CompInput = z.infer<typeof compInputSchema>

// The approval's action (`approvals.approveHere` with kind pos_void or pos_comp): the line and the
// reason it is bound to.
export const posApprovalTargetSchema = z.object({
  propertyId: idSchema,
  checkId: idSchema,
  lineId: idSchema,
  // The command's reason key (wrong_table, service_delay…).
  reason: z.enum([...VOID_SENT_REASONS, ...COMP_REASONS]),
  note: reasonNote,
})
export type PosApprovalTarget = z.infer<typeof posApprovalTargetSchema>

// "Entered on the wrong table: re-rung on table 6"
export function reasonWords(label: string, note?: string | null): string {
  return note ? `${label}: ${note}` : label
}

// The people who may approve on this tablet, F&B manager first, with what lets the tablet check a
// PIN while offline: the salt of their offline approval key and sha256 of the key (never the
// sign-in PIN hash, and never the key). Only a registered POS tablet of the hotel gets them.
export const posApproversSchema = z.object({
  approvers: z.array(
    z.object({
      memberId: idSchema,
      name: z.string(),
      role: z.string(),
      offlineSalt: z.string(),
      verifier: z.string(),
    }),
  ),
})
export type PosApprovers = z.infer<typeof posApproversSchema>

// What an offline PIN proof is bound to: the line, the action, its reason and value, and the
// command's own key, so a proof can't be used for anything else.
export function offlineApprovalBinding(a: {
  checkId: string
  lineId: string
  kind: 'pos_void' | 'pos_comp'
  reason: string
  value: string
  idempotencyKey: string
}): string {
  return [a.checkId, a.lineId, a.kind, a.reason, toAmount(a.value), a.idempotencyKey].join('|')
}

// Money -------------------------------------------------------------------------------------------

// A line's price: the item at the outlet plus each chosen option, times the quantity, rounded once.
export function linePrice(
  itemPrice: string,
  optionPrices: readonly string[],
  quantity: number,
): { unitPrice: string; lineTotal: string } {
  const unit = optionPrices.reduce((sum, price) => sum.plus(price), dec(itemPrice))
  return { unitPrice: toAmount(unit), lineTotal: toAmount(unit.times(quantity)) }
}

export const checkTotal = (lines: readonly Pick<PosCheckLine, 'lineTotal'>[]) =>
  toAmount(lines.reduce((sum, line) => sum.plus(line.lineTotal), dec('0')))

// Words -------------------------------------------------------------------------------------------

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

// "19:07" in the hotel's time zone.
export function clockOf(iso: string, timeZone = 'Africa/Lagos'): string {
  return new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(iso))
}

// "Table 12" or, for a room-service order, "Room 502".
export function placeWords(
  check: Pick<PosCheck, 'tableId' | 'room'>,
  tables: readonly Pick<PosTable, 'id' | 'name'>[],
): string {
  if (check.room) return `Room ${check.room.number}`
  return `Table ${tables.find((table) => table.id === check.tableId)?.name ?? ''}`.trim()
}

// The room-service list's order, newest first: room-service orders only.
export const roomOrders = (checks: readonly PosCheck[]) =>
  checks
    .filter((check) => check.room)
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt) || b.id.localeCompare(a.id))

export const itemsWords = (check: Pick<PosCheck, 'lines'>) => {
  const n = check.lines.reduce((sum, line) => sum + line.quantity, 0)
  return n === 0 ? 'Nothing yet' : `${n} ${n === 1 ? 'item' : 'items'}`
}

export const noGuestInRoomWords = (room: string) => `Room ${room} has no guest in house.`

export const seatWords = (seat: number | null) => (seat === null ? 'Shared' : `Seat ${seat}`)

// "Send 6 to kitchen"
export const sendWords = (lines: number) => `Send ${lines} to kitchen`

export const minutesSince = (iso: string, now: number) =>
  Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000))

// "3 · 9 min · ₦74,000" for a seated table on the map.
export const seatedWords = (
  check: Pick<PosCheck, 'covers' | 'openedAt' | 'total'> & { status?: PosCheck['status'] },
  now: number,
) =>
  [
    String(check.covers),
    `${minutesSince(check.openedAt, now)} min`,
    ...(dec(check.total).isZero() ? [] : [formatNaira(check.total)]),
    ...(check.status === 'billed' ? ['Billed'] : []),
  ].join(' · ')

export type TableState = 'free' | 'seated' | 'waiting'

// When a check last moved on: its last Send, or when it was opened if nothing was sent yet.
export function lastActivity(check: Pick<PosCheck, 'openedAt' | 'lines'>): string {
  return check.lines.reduce(
    (latest, line) => (line.sentAt && line.sentAt > latest ? line.sentAt : latest),
    check.openedAt,
  )
}

// Amber when a check on the table has had nothing sent for over 25 minutes since it was seated or
// since its last Send, whichever is later (D9, owner 23 Dec 2026): a table whose food just went to
// the kitchen isn't waiting; one that hasn't ordered again in 25 minutes is.
export function tableState(checks: readonly PosCheck[], now: number): TableState {
  if (checks.length === 0) return 'free'
  return checks.some((check) => minutesSince(lastActivity(check), now) > POS_WAITING_MINUTES)
    ? 'waiting'
    : 'seated'
}

// A room-service order is waiting once it has been open over 25 minutes (owner, 23 Dec 2026).
export const roomOrderWaiting = (check: Pick<PosCheck, 'openedAt'>, now: number) =>
  minutesSince(check.openedAt, now) > POS_WAITING_MINUTES

// "Waiting over 25 min", from the threshold.
export const WAITING_WORDS = `Waiting over ${POS_WAITING_MINUTES} min`

// The bottom of the check: all-in outlets show a total, exclusive ones a subtotal.
export function totalLabel(pricesIncludeTaxes: boolean): string {
  return pricesIncludeTaxes
    ? 'Total · includes taxes and service charge'
    : 'Subtotal · taxes and service charge are added to the bill'
}

export const totalWords = (total: string) => naira(total)

// "Emeka's check"
export const serverWords = (name: string) => `${name.split(' ')[0] ?? name}'s check`

// The table map's tables with their open checks, most recent first.
export function tablesWithChecks(
  tables: readonly PosTable[],
  checks: readonly PosCheck[],
): { table: PosTable; checks: PosCheck[] }[] {
  return tables.map((table) => ({
    table,
    checks: checks
      .filter((check) => check.tableId === table.id)
      .sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
  }))
}

// A check the server answered with, written into a table map (it replaces the old copy, or joins the
// map of its outlet), so the screen never flickers back while the map refetches.
export function floorWithCheck(floor: PosFloor, check: PosCheck): PosFloor {
  if (check.outletId !== floor.outlet.id) return floor
  const others = floor.checks.filter((row) => row.id !== check.id)
  // A paid, posted or merged check leaves the table map.
  if (check.status === 'paid' || check.status === 'merged' || check.status === 'posted_to_room')
    return { ...floor, checks: others }
  const checks = [...others, check].sort(
    (a, b) => b.openedAt.localeCompare(a.openedAt) || b.id.localeCompare(a.id),
  )
  return { ...floor, checks }
}
