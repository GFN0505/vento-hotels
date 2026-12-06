// The outbox's rules, kept apart so they're tested without a browser (outbox.ts).
import type {
  CheckInInput,
  InspectInput,
  ProgressInput,
  ReportWorkOrderInput,
  SetRoomStatusInput,
  TakePaymentInput,
} from '@vento/shared'

export type RoomStatusCommand = {
  kind: 'rooms.setStatus'
  input: SetRoomStatusInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // For the sync queue: "502 marked dirty".
  label: string
}

// An offline check-in of an arrival already in a room (brick 8, decision 0009's allow-list). The
// registrations, the ID photo and the ID choice travel sealed (sealed.ts); the rest is plain.
export type CheckInCommand = {
  kind: 'stays.checkIn'
  input: Omit<CheckInInput, 'registrations' | 'idDocument'> & {
    idempotencyKey: string
    occurredAt: string
    propertyId: string
  }
  sealed: string
  memberId: string
  // "Daniel Mensah checked in to 502"
  label: string
  guestName: string
  roomNumber: string
}

// A payment taken offline (brick 10, decision 0009's allow-list): cash, POS (RRN) or transfer on a
// cached folio, on the person's cached open shift. The server re-checks everything when it syncs.
export type PaymentCommand = {
  kind: 'payments.take'
  input: TakePaymentInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  shiftId: string
  propertyId: string
  // "₦14,500.00 · POS · Room 405"
  label: string
}

// Start, Done or Do not disturb on one of the attendant's rooms (Stage 2 brick 3, decision 0009's
// allow-list). My rooms shows the change at once from the queue (my-rooms-model.ts).
export type ShiftCommand = {
  kind: 'housekeeping.progress'
  input: ProgressInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "502 started"
  label: string
}

// Pass or send back from Inspections (Stage 2 brick 4, decision 0009's allow-list). The list shows
// the result at once from the queue (inspections-model.ts).
export type InspectCommand = {
  kind: 'housekeeping.inspect'
  input: InspectInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // The inspector's name, for the list's "by" while it waits.
  byName: string
  // "502 passed", "404 sent back"
  label: string
}

// A fault reported from the phone (Stage 2 brick 7, plan ⚑ 7), with its downscaled photo. Always
// through the outbox, online too; the server finds the first work order on a resend.
export type FaultCommand = {
  kind: 'workOrders.report'
  input: ReportWorkOrderInput & { idempotencyKey: string; occurredAt: string }
  memberId: string
  // "Fault in 503 · AC not cooling"
  label: string
}

export type Command =
  | RoomStatusCommand
  | CheckInCommand
  | PaymentCommand
  | ShiftCommand
  | InspectCommand
  | FaultCommand

// Payments still on this device for a shift: its count waits for them.
export const waitingPayments = (list: readonly Queued[], shiftId: string) =>
  list.filter(
    (item) => item.kind === 'payments.take' && item.state === 'waiting' && item.shiftId === shiftId,
  ).length

// Waiting to send, or sent and answered with something a person should read.
export type Queued = Command & { state: 'waiting' | 'attention'; message?: string }

// The next command this person can send: the oldest of theirs still waiting.
export function nextToSend(list: readonly Queued[], memberId: string | undefined) {
  return list.find((item) => item.state === 'waiting' && item.memberId === memberId)
}

// What a server answer does to the queue: applied ones leave it; superseded or refused ones stay
// for a person to read, never silently dropped.
export function afterAnswer(
  list: readonly Queued[],
  key: string,
  answer: { outcome: 'applied' } | { outcome: 'attention'; message: string },
): Queued[] {
  if (answer.outcome === 'applied') return list.filter((item) => item.input.idempotencyKey !== key)
  return list.map((item) =>
    item.input.idempotencyKey === key
      ? // A check-in that won't be sent again keeps no ID numbers or photo on the device.
        { ...withoutSecrets(item), state: 'attention' as const, message: answer.message }
      : item,
  )
}

// A refused fault keeps its words but not its photo, which would only fill the device.
const withoutSecrets = (item: Queued): Queued => {
  if (item.kind === 'stays.checkIn') return { ...item, sealed: '' }
  if (item.kind === 'workOrders.report' && item.input.photo) {
    const { photo: _photo, ...input } = item.input
    return { ...item, input }
  }
  return item
}

// When the device is removed or the person fully signs out (decision 0029), the sealed ID numbers
// and photos go with the key that opens them: a check-in still waiting can't be sent any more, so it
// stays for a person to read and do again, never silently dropped. Room status changes are kept.
export function forgetSealed(list: readonly Queued[]): Queued[] {
  return list.map((item) =>
    item.kind !== 'stays.checkIn'
      ? item
      : {
          ...withoutSecrets(item),
          state: 'attention' as const,
          message:
            item.state === 'waiting' || !item.message
              ? `${item.guestName}'s check-in to ${item.roomNumber} didn't sync before signing out. Check them in again.`
              : item.message,
        },
  )
}

// What a failed send means for the queue: the connection dropped (wait for it), the session ended
// (a device locked, a sign-in expired: wait for the person to sign in again), or the server refused
// the command (a person reads why). Only the last leaves the waiting list.
export function failureOf(
  error: unknown,
  connectionProblem: boolean,
): 'offline' | 'signed_out' | 'refused' {
  if (connectionProblem) return 'offline'
  const failure = error as { status?: number; code?: string } | null
  if (failure?.status === 401 || failure?.code === 'UNAUTHORIZED') return 'signed_out'
  return 'refused'
}
