import { checkTaxes, newId, type TaxRuleInForce } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  afterAnswer,
  billReprintMessage,
  canDiscard,
  canRetry,
  discardItem,
  failureOf,
  forgetSealed,
  nextToSend,
  type Queued,
  retryItem,
} from './outbox-rules'

const command = (key: string, memberId: string): Queued => ({
  kind: 'rooms.setStatus',
  state: 'waiting',
  memberId,
  label: `${key} marked dirty`,
  input: {
    idempotencyKey: key,
    propertyId: 'p',
    roomId: key,
    status: 'dirty',
    occurredAt: '2026-11-25T10:00:00.000Z',
  },
})

const checkIn = (key: string, state: Queued['state'] = 'waiting'): Queued => ({
  kind: 'stays.checkIn',
  state,
  memberId: 'chiamaka',
  label: `Daniel Mensah checked in to 502`,
  guestName: 'Daniel Mensah',
  roomNumber: '502',
  sealed: 'iv.sealed-id-numbers-and-photo',
  input: {
    idempotencyKey: key,
    stayId: 's',
    version: 1,
    roomId: 'r',
    printCard: false,
    occurredAt: '2026-11-25T10:00:00.000Z',
    businessDate: '2026-11-25',
    durationSeconds: 90,
    source: 'offline',
    propertyId: 'p',
  },
})

describe('outbox', () => {
  it('sends the oldest command of the person signed in, never someone else’s', () => {
    const list = [command('a', 'grace'), command('b', 'chiamaka'), command('c', 'chiamaka')]
    expect(nextToSend(list, 'chiamaka')?.input.idempotencyKey).toBe('b')
    expect(nextToSend(list, 'tunde')).toBeUndefined()
  })

  it('drops applied commands and keeps superseded ones for a person to read', () => {
    const list = [command('a', 'grace'), command('b', 'grace')]
    const applied = afterAnswer(list, 'a', { outcome: 'applied' })
    expect(applied.map((item) => item.input.idempotencyKey)).toEqual(['b'])
    const kept = afterAnswer(applied, 'b', {
      outcome: 'attention',
      message: 'Kept as dirty.',
      problem: 'kept',
    })
    expect(kept[0]).toMatchObject({
      state: 'attention',
      message: 'Kept as dirty.',
      problem: 'kept',
    })
    expect(nextToSend(kept, 'grace')).toBeUndefined()
  })

  it('keeps a command waiting when the session ended or the connection dropped', () => {
    expect(failureOf({ status: 401, code: 'UNAUTHORIZED' }, false)).toBe('signed_out')
    expect(failureOf({ code: 'UNAUTHORIZED' }, false)).toBe('signed_out')
    expect(failureOf({ status: 0 }, true)).toBe('offline')
    expect(failureOf({ status: 409, code: 'CONFLICT' }, false)).toBe('refused')
  })

  it('blanks a check-in’s sealed ID numbers and photo once it needs attention', () => {
    const kept = afterAnswer([checkIn('a'), checkIn('b')], 'a', {
      outcome: 'attention',
      message: 'Room taken.',
      problem: 'refused',
    })
    expect(kept[0]).toMatchObject({ state: 'attention', sealed: '', message: 'Room taken.' })
    expect(kept[1]).toMatchObject({ state: 'waiting', sealed: 'iv.sealed-id-numbers-and-photo' })
  })

  it('holds an offline check-in refused for an expired passport for the desk, never silently or resent (D53)', () => {
    for (const [status, code] of [
      [400, 'PASSPORT_EXPIRED'],
      [403, 'EXPIRED_PASSPORT_NOT_ALLOWED'],
    ] as const) {
      expect(
        failureOf(
          { status, code: status === 400 ? 'BAD_REQUEST' : 'FORBIDDEN', data: { code } },
          false,
        ),
      ).toBe('refused')
    }
    const kept = afterAnswer([checkIn('a')], 'a', {
      outcome: 'attention',
      problem: 'refused',
      message:
        "Daniel Mensah's check-in to 502 couldn't sync: Passport expired 1 Jan 2026, before arrival.",
    })
    expect(kept[0]).toMatchObject({ state: 'attention', sealed: '' })
    expect(canRetry(kept[0] as Queued)).toBe(false)
  })

  it('keeps a refused found item’s words but not its photo', () => {
    const found: Queued = {
      kind: 'lostItems.log',
      state: 'waiting',
      memberId: 'blessing',
      roomId: 'r',
      label: 'Found in 403 · Silver wristwatch',
      input: {
        idempotencyKey: 'f',
        propertyId: 'p',
        roomId: 'r',
        description: 'Silver wristwatch',
        storage: 'Housekeeping office',
        occurredAt: '2026-11-25T09:40:00.000Z',
        photo: { contentType: 'image/jpeg', data: 'base64-photo-bytes' },
      },
    }
    const [after] = afterAnswer([found], 'f', {
      outcome: 'attention',
      message: 'Room 403 was removed.',
      problem: 'refused',
    })
    expect(after).toMatchObject({ state: 'attention', input: { description: 'Silver wristwatch' } })
    expect(after?.input).not.toHaveProperty('photo')
  })

  it('keeps a power log reading Vento kept a later one over, to read and discard, never resend', () => {
    const reading: Queued = {
      kind: 'powerLog.save',
      state: 'waiting',
      memberId: 'sani',
      label: 'Power log · 24 Nov',
      input: {
        idempotencyKey: 'p',
        propertyId: 'vi',
        businessDate: '2026-11-24',
        gridHours: '10',
        generatorHours: '14',
        solarKwh: '179',
        dieselUsed: '810',
        dieselAdded: '0',
        occurredAt: '2026-11-24T17:00:00.000Z',
      },
    }
    const [after] = afterAnswer([reading], 'p', {
      outcome: 'attention',
      message: "Power log 24 Nov: Tunde B.'s later reading was kept.",
      problem: 'kept',
    })
    expect(after).toMatchObject({ state: 'attention', problem: 'kept' })
    expect(after && canRetry(after)).toBe(false)
    expect(after && canDiscard(after)).toBe(true)
  })

  it('forgets every sealed check-in on revoke or sign-out, keeping each for a person to read', () => {
    const list = [command('a', 'grace'), checkIn('b'), checkIn('c', 'attention')]
    const after = forgetSealed(list)
    expect(after[0]).toEqual(list[0])
    expect(after[1]).toMatchObject({ state: 'attention', sealed: '', problem: 'unsent' })
    expect(after[1]?.message).toContain("Daniel Mensah's check-in to 502 didn't sync")
    expect(after[2]).toMatchObject({ state: 'attention', sealed: '' })
    expect(nextToSend(after, 'chiamaka')).toBeUndefined()
  })

  it('retries a refused change in its place with the same key, never a kept one or a check-in', () => {
    const refused = afterAnswer([command('a', 'grace'), command('b', 'grace')], 'a', {
      outcome: 'attention',
      message: "403 is Peter E.'s room today.",
      problem: 'refused',
    })
    expect(canRetry(refused[0] as Queued)).toBe(true)
    const retried = retryItem(refused, 'a')
    expect(retried[0]).toEqual(command('a', 'grace'))
    expect(nextToSend(retried, 'grace')?.input.idempotencyKey).toBe('a')

    const kept = afterAnswer([command('a', 'grace')], 'a', {
      outcome: 'attention',
      message: 'Kept as clean.',
      problem: 'kept',
    })
    expect(retryItem(kept, 'a')).toEqual(kept)
    const checkInRefused = afterAnswer([checkIn('c')], 'c', {
      outcome: 'attention',
      message: 'Room taken.',
      problem: 'refused',
    })
    expect(retryItem(checkInRefused, 'c')).toEqual(checkInRefused)
    // Saved before brick 5, with no reason kept: read as refused.
    const legacy: Queued = { ...command('d', 'grace'), state: 'attention', message: 'No.' }
    expect(canRetry(legacy)).toBe(true)
  })

  it("discards only the person's own change that needs them; never a waiting one or a payment", () => {
    const list = afterAnswer([checkIn('a'), command('b', 'grace')], 'a', {
      outcome: 'attention',
      message: 'Room taken.',
      problem: 'refused',
    })
    // Someone else on a shared device can't remove Chiamaka's.
    expect(discardItem(list, 'a', 'grace')).toEqual(list)
    const after = discardItem(list, 'a', 'chiamaka')
    expect(after.map((item) => item.input.idempotencyKey)).toEqual(['b'])
    // Nothing of the check-in is left on the device, sealed or not.
    expect(JSON.stringify(after)).not.toContain('Daniel Mensah')
    expect(discardItem(after, 'b', 'grace')).toEqual(after)

    const payment: Queued = {
      kind: 'payments.take',
      state: 'attention',
      problem: 'refused',
      message: 'The shift is closed.',
      memberId: 'grace',
      shiftId: 's',
      propertyId: 'p',
      label: '₦14,500.00 · Cash · Room 405',
      input: { idempotencyKey: 'pay' } as Extract<Queued, { kind: 'payments.take' }>['input'],
    }
    expect(canDiscard(payment)).toBe(false)
    expect(discardItem([payment], 'pay', 'grace')).toEqual([payment])
  })
})

// D10: a bill printed offline from the tablet's saved rules, synced after night audit changed them.
describe('a bill printed with other tax rates than the server used', () => {
  const rule = (
    kind: TaxRuleInForce['kind'],
    name: string,
    ratePercent: string,
  ): TaxRuleInForce => ({
    taxId: newId(),
    rateId: newId(),
    kind,
    name,
    ratePercent,
    categories: ['food', 'beverage'],
    base: 'net',
  })
  const vat = rule('vat', 'VAT', '7.5')
  const lines = [{ total: '24500.00', category: 'food' as const }]
  const printed = checkTaxes(lines, [rule('service_charge', 'Service charge', '10'), vat])
  const label = 'Table 4 · Bill 42'

  it('asks for a reprint when the server froze other lines', () => {
    const server = checkTaxes(lines, [rule('service_charge', 'Service charge', '12.5'), vat])
    expect(billReprintMessage({ label, printedTaxes: printed }, { taxes: server })).toBe(
      "Table 4 · Bill 42: the printed bill's taxes differ from Vento's, as the tax rates changed. Open the check and tap Print again so the guest has the right bill.",
    )
    // The queue keeps it for a person to read (Changed meanwhile, OK clears it).
    const queued = {
      kind: 'pos.check.bill',
      input: { propertyId: newId(), idempotencyKey: 'bill', occurredAt: '', checkId: newId() },
      memberId: 'emeka',
      outletId: newId(),
      label,
      printedTaxes: printed,
      state: 'waiting',
    } as Queued
    const [after] = afterAnswer([queued], 'bill', {
      outcome: 'attention',
      problem: 'kept',
      message: 'x',
    })
    expect(after).toMatchObject({ state: 'attention', problem: 'kept' })
  })

  it('stays quiet when the lines match, or for a bill saved before the comparison', () => {
    expect(billReprintMessage({ label, printedTaxes: printed }, { taxes: printed })).toBeNull()
    expect(billReprintMessage({ label }, { taxes: printed })).toBeNull()
  })
})
