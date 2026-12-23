// The tablet's check commands (spec: docs/specs/stage-3-take-orders.md): each goes into the outbox
// with ids made here (decision 0009), online too, and is sent at once when there is a connection.
// The screens show it straight away from the queue (order-model.ts).
import {
  billTitle,
  type CompReason,
  dec,
  newId,
  type PosCheck,
  type PosCheckLine,
  type PosInHouseRoom,
  type PosPayLine,
  sendWords,
  totalWords,
  type VoidSentReason,
  type VoidUnsentReason,
} from '@vento/shared'
import { useCallback } from 'react'
import { enqueue, flush } from '@/offline/outbox'
import type { PosCommand } from '@/offline/outbox-rules'

// Each kind of command without what every one of them gets here.
type Draft = PosCommand extends infer C
  ? C extends PosCommand
    ? Omit<C, 'memberId' | 'outletId'>
    : never
  : never

type Where = {
  propertyId: string
  outletId: string
  memberId: string
  serverName: string
}

// Who said yes to a void after send or a comp (brick 4): an approval given online, a manager whose
// PIN the tablet checked offline, or nobody (the person's own permission).
// Offline, the tablet also sends the PIN's proof and the command key the proof is bound to.
export type Approval = {
  approvalId?: string
  offlineApproverId?: string
  offlinePinProof?: string
  idempotencyKey?: string
}

const approvalFields = ({ idempotencyKey: _key, ...rest }: Approval) => rest
const keyOf = (approval: Approval) =>
  approval.idempotencyKey ? { idempotencyKey: approval.idempotencyKey } : {}

const stamp = (propertyId: string) => ({
  propertyId,
  idempotencyKey: newId(),
  occurredAt: new Date().toISOString(),
})

export function usePosCommands(where: Where) {
  const { propertyId, outletId, memberId, serverName } = where
  const put = useCallback(
    async (command: Draft) => {
      await enqueue({ ...command, memberId, outletId } as PosCommand)
      void flush()
    },
    [memberId, outletId],
  )

  return {
    open: useCallback(
      async (table: { id: string; name: string }, covers: number) => {
        const id = newId()
        await put({
          kind: 'pos.check.open',
          input: { ...stamp(propertyId), id, outletId, tableId: table.id, covers },
          serverName,
          label: `Table ${table.name} · ${covers} ${covers === 1 ? 'cover' : 'covers'}`,
        })
        return id
      },
      [put, propertyId, outletId, serverName],
    ),
    // Room service (brick 6b): an order for the room the tablet's in-house list names.
    openRoom: useCallback(
      async (room: PosInHouseRoom) => {
        const id = newId()
        await put({
          kind: 'pos.check.open',
          input: {
            ...stamp(propertyId),
            id,
            outletId,
            room: { roomId: room.roomId, stayId: room.stayId },
            covers: 1,
          },
          serverName,
          room: { number: room.roomNumber, guestName: room.guestName },
          label: `Room ${room.roomNumber} · new order`,
        })
        return id
      },
      [put, propertyId, outletId, serverName],
    ),
    add: useCallback(
      (check: PosCheck, place: string, line: PosCheckLine) =>
        put({
          kind: 'pos.check.addLines',
          input: {
            ...stamp(propertyId),
            checkId: check.id,
            lines: [
              {
                id: line.id,
                itemId: line.itemId,
                seat: line.seat,
                quantity: line.quantity,
                optionIds: line.modifiers.map((modifier) => modifier.optionId),
                note: line.note,
              },
            ],
          },
          preview: [line],
          label: `${place} · ${line.quantity} × ${line.name}`,
        }),
      [put, propertyId],
    ),
    setCovers: useCallback(
      (check: PosCheck, place: string, covers: number) =>
        put({
          kind: 'pos.check.setCovers',
          input: { ...stamp(propertyId), checkId: check.id, covers },
          label: `${place} · ${covers} ${covers === 1 ? 'cover' : 'covers'}`,
        }),
      [put, propertyId],
    ),
    // Returns the Send's key: an offline print names it (`print.ticket`, Stage 3 brick 3).
    send: useCallback(
      async (check: PosCheck, place: string, lines: number) => {
        const input = { ...stamp(propertyId), checkId: check.id }
        await put({
          kind: 'pos.check.send',
          input,
          label: `${place} · ${sendWords(lines)}`,
        })
        return input.idempotencyKey
      },
      [put, propertyId],
    ),
    // The tablet printed a Send's kitchen tickets itself, offline: queued after the Send.
    printed: useCallback(
      async (check: PosCheck, place: string, sendKey: string) => {
        await enqueue({
          kind: 'print.ticket',
          input: { ...stamp(propertyId), checkId: check.id, sendKey },
          memberId,
          label: `${place} · kitchen ticket`,
        })
        void flush()
      },
      [propertyId, memberId],
    ),
    // Returns the void's key: an offline print of its VOID ticket names it (`print.ticket`).
    voidSent: useCallback(
      async (
        check: PosCheck,
        place: string,
        line: PosCheckLine,
        reason: VoidSentReason,
        note: string | undefined,
        approval: Approval,
      ) => {
        const input = {
          ...stamp(propertyId),
          checkId: check.id,
          lineId: line.id,
          reason,
          ...(note ? { note } : {}),
          ...approvalFields(approval),
          ...keyOf(approval),
        }
        await put({
          kind: 'pos.check.voidSent',
          input,
          label: `${place} · ${line.name} voided after send`,
        })
        return input.idempotencyKey
      },
      [put, propertyId],
    ),
    comp: useCallback(
      (
        check: PosCheck,
        place: string,
        line: PosCheckLine,
        reason: CompReason,
        note: string | undefined,
        approval: Approval,
      ) =>
        put({
          kind: 'pos.check.comp',
          input: {
            ...stamp(propertyId),
            checkId: check.id,
            lineId: line.id,
            reason,
            ...(note ? { note } : {}),
            ...approvalFields(approval),
            ...keyOf(approval),
          },
          compedBy: serverName,
          label: `${place} · ${line.name} comped`,
        }),
      [put, propertyId, serverName],
    ),
    // Brick 5. The first bill makes the check billed; every later one is a reprint ("copy 2").
    // `check.taxes` is what the tablet prints, kept to compare with the server's when it syncs.
    bill: useCallback(
      (check: PosCheck, place: string) =>
        put({
          kind: 'pos.check.bill',
          input: { ...stamp(propertyId), checkId: check.id },
          printedTaxes: check.taxes,
          label: `${place} · ${billTitle(check)}`,
        }),
      [put, propertyId],
    ),
    split: useCallback(
      (check: PosCheck, place: string, parts: { id: string; lineIds: string[] }[]) =>
        put({
          kind: 'pos.check.split',
          input: { ...stamp(propertyId), checkId: check.id, parts },
          label: `${place} · split into ${parts.length + 1} checks`,
        }),
      [put, propertyId],
    ),
    merge: useCallback(
      (check: PosCheck, place: string, from: PosCheck) =>
        put({
          kind: 'pos.check.merge',
          input: { ...stamp(propertyId), checkId: check.id, fromCheckId: from.id },
          label: `${place} · merged with check ${from.number || 'new'}`,
        }),
      [put, propertyId],
    ),
    pay: useCallback(
      (check: PosCheck, place: string, lines: PosPayLine[]) =>
        put({
          kind: 'pos.check.pay',
          input: { ...stamp(propertyId), checkId: check.id, lines },
          byName: serverName,
          label: `${place} · payment ${totalWords(
            lines.reduce((sum, line) => sum.plus(line.amount), dec('0')).toFixed(2),
          )}`,
        }),
      [put, propertyId, serverName],
    ),
    // Brick 6: charge the billed check to an in-house guest's room (no guest PIN; the guest signs).
    postToRoom: useCallback(
      (check: PosCheck, place: string, room: PosInHouseRoom) =>
        put({
          kind: 'pos.check.postToRoom',
          input: {
            ...stamp(propertyId),
            checkId: check.id,
            roomId: room.roomId,
            stayId: room.stayId,
          },
          roomNumber: room.roomNumber,
          guestName: room.guestName,
          label: `${place} · to room ${room.roomNumber}`,
        }),
      [put, propertyId],
    ),
    remove: useCallback(
      (
        check: PosCheck,
        place: string,
        line: PosCheckLine,
        reason: VoidUnsentReason,
        note?: string,
      ) =>
        put({
          kind: 'pos.check.voidUnsent',
          input: {
            ...stamp(propertyId),
            checkId: check.id,
            lineId: line.id,
            reason,
            ...(note ? { note } : {}),
          },
          label: `${place} · ${line.name} removed`,
        }),
      [put, propertyId],
    ),
  }
}

export type PosCommands = ReturnType<typeof usePosCommands>
