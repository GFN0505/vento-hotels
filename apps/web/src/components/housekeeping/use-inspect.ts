// Pass or send back from Inspections (spec: stage-2-inspections.md). Like the attendant's steps,
// every result goes through the outbox, online too: the list changes at once from the queue
// (inspections-model.ts) and the outbox sends it now or when the connection is back, once
// (decision 0009). A refusal stays in the queue for the inspector to read, never dropped.
import { type InspectionResult, newId } from '@vento/shared'
import { useCallback } from 'react'
import { enqueue, flush, queuedNow } from '@/offline/outbox'

// Results being added right now, so a fast double tap adds one.
const sending = new Set<string>()

export function useInspect(propertyId: string, me: { memberId: string; name: string } | undefined) {
  return useCallback(
    async (
      room: { assignmentId: string; number: string },
      result: InspectionResult,
      failed: { items: string[]; note: string } = { items: [], note: '' },
    ) => {
      if (!me) return false
      const waiting = queuedNow().some(
        (item) =>
          item.kind === 'housekeeping.inspect' &&
          item.state === 'waiting' &&
          item.input.assignmentId === room.assignmentId,
      )
      if (waiting || sending.has(room.assignmentId)) return false
      sending.add(room.assignmentId)
      try {
        const note = failed.note.trim()
        await enqueue({
          kind: 'housekeeping.inspect',
          input: {
            idempotencyKey: newId(),
            propertyId,
            assignmentId: room.assignmentId,
            result,
            occurredAt: new Date().toISOString(),
            failedItems: result === 'fail' ? failed.items : [],
            ...(result === 'fail' && note ? { note } : {}),
          },
          memberId: me.memberId,
          byName: me.name,
          label: `${room.number} ${result === 'pass' ? 'passed' : 'sent back'}`,
        })
      } finally {
        sending.delete(room.assignmentId)
      }
      void flush()
      return true
    },
    [propertyId, me],
  )
}
