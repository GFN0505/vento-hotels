// The outbox (decision 0009, offline-sync skill): changes made while Vento can't be reached are kept
// on the device as commands, each with the key the device made and the time it happened, and sent
// in order when the connection is back. The server applies each once and decides the outcome. Only
// the allow-list below can be queued (Mark clean / Mark dirty, brick 7; check-in of an arrival
// already in a room, brick 8; payments, brick 10; the attendant's Start, Done and Do not disturb,
// Stage 2 brick 3, an inspection's pass or fail, brick 4, a fault reported with its photo, brick 7,
// a floor's room check, brick 8, a minibar posting, brick 10, a found item, brick 11, and a
// phone's power and diesel readings, brick 12, which always go through here, online too; and a POS
// tablet's open check, add items, covers, Send and remove before send, Stage 3 brick 2, also always;
// and a kitchen ticket the tablet printed offline, Stage 3 brick 3);
// everything else is disabled offline with its reason. A
// command is sent only by the person who made it, so a shared device never sends Grace's change
// under Chiamaka's name.

import { useQueryClient } from '@tanstack/react-query'
import {
  applyInspection,
  applyStep,
  type CheckInInput,
  floorWithCheck,
  formatRateDate,
  type Inspections,
  inspectionOf,
  loggedWords,
  type MyRooms,
  minibarPostedWords,
  orderInspections,
  orderShiftRooms,
  type PosCheck,
  type PosFloor,
  type ProgressInput,
  powerSavedWords,
  reportedWords,
  sentWords,
  shiftGroup,
} from '@vento/shared'
import { useEffect, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { isConnectionProblem } from '@/lib/errors'
import { isOnline, markReachable, markUnreachable, onReachabilityChange } from './connection'
import {
  afterAnswer,
  billReprintMessage,
  type CheckInCommand,
  type Command,
  discardItem,
  type FaultCommand,
  failureOf,
  forgetSealed,
  type InspectCommand,
  type LostItemCommand,
  type MinibarCommand,
  nextToSend,
  type PaymentCommand,
  type PosCommand,
  type PowerLogCommand,
  type PrintTicketCommand,
  type Queued,
  type RoomCheckCommand,
  type RoomStatusCommand,
  retryItem,
  type ShiftCommand,
} from './outbox-rules'
import { clearSavedToast } from './saved-toast'
import { forgetSealKey, unseal } from './sealed'
import { getOutboxItem, setOutboxItem } from './store'

export type {
  CheckInCommand,
  Command,
  FaultCommand,
  InspectCommand,
  LostItemCommand,
  MinibarCommand,
  PaymentCommand,
  PosCommand,
  PowerLogCommand,
  PrintTicketCommand,
  Queued,
  RoomCheckCommand,
  RoomStatusCommand,
  ShiftCommand,
}

export const OFFLINE_COMMANDS = [
  'rooms.setStatus',
  'stays.checkIn',
  'payments.take',
  'housekeeping.progress',
  'housekeeping.inspect',
  'workOrders.report',
  'roomChecks.submit',
  'minibar.post',
  'lostItems.log',
  'powerLog.save',
  'pos.check.open',
  'pos.check.addLines',
  'pos.check.setCovers',
  'pos.check.send',
  'pos.check.voidUnsent',
  'pos.check.voidSent',
  'pos.check.comp',
  'pos.check.bill',
  'pos.check.split',
  'pos.check.merge',
  'pos.check.pay',
  'pos.check.postToRoom',
  'print.ticket',
] as const

const isPos = (command: Command): command is PosCommand => command.kind.startsWith('pos.check.')

// A POS command, sent as the tablet took it; the answer is the check as the server has it.
function sendPos(command: PosCommand): Promise<PosCheck[]> {
  const one = async (sent: Promise<PosCheck>) => [await sent]
  const many = async (sent: Promise<{ checks: PosCheck[] }>) => (await sent).checks
  switch (command.kind) {
    case 'pos.check.open':
      return one(api.pos.check.open(command.input))
    case 'pos.check.addLines':
      return one(api.pos.check.addLines(command.input))
    case 'pos.check.setCovers':
      return one(api.pos.check.setCovers(command.input))
    case 'pos.check.send':
      return one(api.pos.check.send(command.input))
    case 'pos.check.voidUnsent':
      return one(api.pos.check.voidUnsent(command.input))
    case 'pos.check.voidSent':
      return one(api.pos.check.voidSent(command.input))
    case 'pos.check.comp':
      return one(api.pos.check.comp(command.input))
    case 'pos.check.bill':
      return one(api.pos.check.bill(command.input))
    case 'pos.check.split':
      return many(api.pos.check.split(command.input))
    case 'pos.check.merge':
      return many(api.pos.check.merge(command.input))
    case 'pos.check.pay':
      return one(api.pos.check.pay(command.input))
    case 'pos.check.postToRoom':
      return one(api.pos.check.postToRoom(command.input))
  }
}

type Sender = (command: Command) => Promise<{ outcome: string; message: string | null }>

const KEY = 'commands'
const SYNCED_KEY = 'last-synced'
let items: Queued[] = []
let loaded = false
// Read from the device once loaded, so the sync queue doesn't say "Everything is synced" first.
let ready = false
// When Vento last answered a change from this device, for "Last synced 17:31".
let lastSynced: number | undefined
let flushing = false
// A Retry pressed while a flush was finishing: run once more so it isn't left waiting.
let again = false
let sender: Sender | undefined
let member: string | undefined
// Told after each command the server applied, so screens can read the new state.
let onApplied: (() => void) | undefined
// Told when a queued check-in is sent ("Checking whether Daniel Mensah was checked in…").
let onSending: ((command: CheckInCommand) => void) | undefined
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

async function save() {
  await setOutboxItem(KEY, items)
}

async function load() {
  if (loaded) return
  loaded = true
  const [saved, synced] = await Promise.all([
    getOutboxItem<Queued[]>(KEY),
    getOutboxItem<number>(SYNCED_KEY),
  ])
  ready = true
  if (typeof synced === 'number') lastSynced = synced
  if (saved?.length) {
    // Kept in creation order; anything added before the load finished goes after.
    items = [
      ...saved,
      ...items.filter(
        (item) => !saved.some((s) => s.input.idempotencyKey === item.input.idempotencyKey),
      ),
    ]
  }
  emit()
}

// Sends this person's waiting commands, oldest first, one at a time; stops at the first that
// can't reach Vento and tries again when the connection is back.
export async function flush() {
  if (flushing || !sender || !isOnline()) return
  flushing = true
  emit()
  try {
    await load()
    for (;;) {
      const next = nextToSend(items, member)
      if (!next) break
      if (next.kind === 'stays.checkIn') onSending?.(next)
      try {
        const result = await sender(next)
        markReachable()
        // Applied, unchanged or kept out by a later change: the server has news either way.
        onApplied?.()
        items = afterAnswer(
          items,
          next.input.idempotencyKey,
          result.outcome === 'superseded'
            ? {
                outcome: 'attention',
                message: result.message ?? `${next.label}: kept as it was.`,
                problem: 'kept',
              }
            : { outcome: 'applied' },
        )
      } catch (error) {
        const failure = failureOf(error, isConnectionProblem(error as { status?: number }))
        if (failure === 'offline') {
          markUnreachable()
          break
        }
        // Left waiting: sent again once someone signs in (startOutbox runs then).
        if (failure === 'signed_out') break
        const message = error instanceof Error ? error.message : 'Vento refused this change.'
        items = afterAnswer(items, next.input.idempotencyKey, {
          outcome: 'attention',
          problem: 'refused',
          message:
            next.kind === 'stays.checkIn'
              ? `${next.guestName}'s check-in to ${next.roomNumber} couldn't sync: ${message}`
              : `${next.label}: ${message}`,
        })
      }
      // Vento answered (applied, kept or refused): the device is in step with it up to here.
      lastSynced = Date.now()
      await Promise.all([save(), setOutboxItem(SYNCED_KEY, lastSynced)])
      emit()
    }
  } finally {
    flushing = false
    // Everything of this person's sent: the "Saved on this device" toast has done its job (D13).
    if (member && !nextToSend(items, member)) clearSavedToast()
    emit()
    if (again) {
      again = false
      void flush()
    }
  }
}

// Set once the app knows who is signed in and how to send: queued commands then go out.
export function startOutbox(send: Sender, memberId: string | undefined, applied?: () => void) {
  sender = send
  member = memberId
  onApplied = applied
  void flush()
}

// What's on this device now, for a check before adding a command (a double tap).
export const queuedNow = (): readonly Queued[] => items

export async function enqueue(command: Command) {
  await load()
  items = [...items, { ...command, state: 'waiting' }]
  await save()
  emit()
}

// Device revoked or a full sign-out (decision 0029): queued check-ins lose their ID numbers and
// photo, and the key that sealed them is deleted.
export async function forgetSealedData() {
  await load()
  items = forgetSealed(items)
  await save()
  await forgetSealKey()
  emit()
}

// OK on a change kept out by a later one, and the sync queue's Discard (after its confirm): only
// the signed-in person's own change that needs them goes; never a waiting one or a payment.
export async function dismiss(key: string) {
  await load()
  items = discardItem(items, key, member)
  await save()
  emit()
}

export const discard = dismiss

// The sync queue's Retry: back to waiting with the same key, then sent.
export async function retry(key: string) {
  await load()
  items = retryItem(items, key)
  await save()
  emit()
  if (flushing) again = true
  else await flush()
}

if (typeof window !== 'undefined') {
  // Back online (the browser says so, or a request reached Vento again): send what's waiting.
  onReachabilityChange(() => {
    if (isOnline()) void flush()
  })
  void load()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useOutbox(): readonly Queued[] {
  return useSyncExternalStore(subscribe, () => items)
}

// Whether the device's outbox has been read yet (the sync queue's loading state).
export function useOutboxReady(): boolean {
  return useSyncExternalStore(subscribe, () => ready)
}

export function useLastSynced(): number | undefined {
  return useSyncExternalStore(subscribe, () => lastSynced)
}

// Whether changes are being sent right now ("Sending" in the sync queue).
export function useSending(): boolean {
  return useSyncExternalStore(subscribe, () => flushing)
}

// In the signed-in shell: queued changes go out for whoever is signed in now.
export function useOutboxRunner(memberId: string | undefined) {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!memberId) return
    startOutbox(
      async (command) => {
        if (isPos(command)) {
          const checks = await sendPos(command)
          // The map shows the server's checks at once, so nothing flickers back while it refetches.
          for (const check of checks) {
            queryClient.setQueriesData<PosFloor>(
              { queryKey: orpc.pos.floor.key() },
              (data) => data && floorWithCheck(data, check),
            )
          }
          // A bill printed with other tax lines than the server's: the sync queue asks for a reprint.
          const reprint =
            command.kind === 'pos.check.bill' && checks[0]
              ? billReprintMessage(command, checks[0])
              : null
          if (reprint) return { outcome: 'superseded', message: reprint }
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'print.ticket') {
          // The Send's tickets are marked "Printed offline" for the kitchen display.
          await api.print.ticket(command.input)
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'rooms.setStatus') {
          const result = await api.rooms.setStatus(command.input)
          return { outcome: result.outcome, message: result.message }
        }
        if (command.kind === 'housekeeping.progress') {
          const result = await api.housekeeping.progress(command.input)
          // The list shows the step from the queue until the refetch lands, so nothing flickers back.
          queryClient.setQueriesData<MyRooms>(
            { queryKey: orpc.housekeeping.myRooms.key() },
            (data) => data && withStep(data, command.input),
          )
          return { outcome: result.outcome, message: result.message }
        }
        if (command.kind === 'housekeeping.inspect') {
          const result = await api.housekeeping.inspect(command.input)
          queryClient.setQueriesData<Inspections>(
            { queryKey: orpc.housekeeping.inspections.key() },
            (data) => data && withResult(data, command),
          )
          return { outcome: result.outcome, message: result.message }
        }
        if (command.kind === 'workOrders.report') {
          const made = await api.workOrders.report(command.input)
          toast.success(reportedWords(made))
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'roomChecks.submit') {
          const sent = await api.roomChecks.submit(command.input)
          // "Room check sent · 14 rooms · 1 difference": never which, nor what kind.
          toast.success(sentWords(sent.rooms, sent.differences))
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'minibar.post') {
          // "Posted ₦7,500.00 to room 502" (the server's total), or a late charge for the desk when the guest's folio is closed.
          toast.success(minibarPostedWords(await api.minibar.post(command.input)))
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'lostItems.log') {
          // "Logged LF-0012 · Silver wristwatch"
          toast.success(loggedWords(await api.lostItems.log(command.input)))
          return { outcome: 'applied', message: null }
        }
        if (command.kind === 'powerLog.save') {
          // Applied, the same key again, or a later reading for the date kept (the sync queue says so).
          const saved = await api.powerLog.save(command.input)
          if (saved.outcome === 'applied') {
            toast.success(powerSavedWords(formatRateDate(saved.businessDate, false)))
          }
          return {
            outcome: saved.outcome === 'superseded' ? 'superseded' : 'applied',
            message: saved.message,
          }
        }
        if (command.kind === 'payments.take') {
          const taken = await api.payments.take(command.input)
          return { outcome: 'applied', message: taken.notes[0] ?? null }
        }
        return sendCheckIn(command)
      },
      memberId,
      () => {
        void queryClient.invalidateQueries({ queryKey: orpc.tapeChart.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.housekeeping.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.frontDesk.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.folios.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.workOrders.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.roomChecks.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.minibar.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.lostItems.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.powerLog.key() })
        void queryClient.invalidateQueries({ queryKey: orpc.pos.floor.key() })
      },
    )
  }, [memberId, queryClient])
}

type SealedCheckIn = {
  registrations: CheckInInput['registrations']
  idDocument: CheckInInput['idDocument']
  photo?: { documentId: string; contentType: 'image/jpeg' | 'application/pdf'; base64: string }
}

// A queued check-in: the photo first (stored once by its id), then the check-in that names it. The
// server re-checks everything; a refusal comes back in its words, for a person to read.
async function sendCheckIn(command: CheckInCommand) {
  const open = await unseal<SealedCheckIn>(command.sealed)
  if (open.photo) {
    await api.registrations.uploadIdDocument({
      documentId: open.photo.documentId,
      propertyId: command.input.propertyId,
      contentType: open.photo.contentType,
      source: 'offline',
      data: open.photo.base64,
    })
  }
  const { propertyId: _hotel, ...input } = command.input
  await api.checkIn.checkIn({
    ...input,
    registrations: open.registrations,
    idDocument: open.idDocument,
    source: 'offline',
    printCard: false,
  })
  return { outcome: 'applied', message: null }
}

export function onCheckInSending(listener: ((command: CheckInCommand) => void) | undefined) {
  onSending = listener
}

// A step the server applied, written into the cached My rooms list.
function withStep(data: MyRooms, input: ProgressInput): MyRooms {
  const rooms = data.rooms.map((room) => {
    if (room.assignmentId !== input.assignmentId) return room
    const next = applyStep(room, input.step, input.occurredAt)
    return next ? { ...next, group: shiftGroup(next) } : room
  })
  return { ...data, rooms: orderShiftRooms(rooms) }
}

// A result the server applied, written into the cached Inspections list.
function withResult(data: Inspections, command: InspectCommand): Inspections {
  const rooms = data.rooms.map((room) => {
    if (room.assignmentId !== command.input.assignmentId) return room
    return applyInspection(room, inspectionOf(command.input, command.byName)) ?? room
  })
  return { ...data, rooms: orderInspections(rooms) }
}
