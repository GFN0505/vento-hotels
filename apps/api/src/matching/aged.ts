// matching.aged (spec: "Leakage exceptions", for brick 16's owner's report): desk transfers and POS
// payments, and bank and terminal lines, not matched or set aside past the hotel's flag-after days,
// at a live hotel, on a business date. Derived from state, not from audit events: ageing is a
// state; the matches and set asides that end it are audited.
import { type AgedItem, daysFrom, formatRateDate, maskReference } from '@vento/shared'
import type { Reader } from '../folios/context.ts'
import { type Access, requireFeature, requirePermission } from '../tenancy/access.ts'
import { hotelPool } from './hotel-pool.ts'
import { lineAccount, senderWords } from './pool.ts'
import { money } from './views.ts'

export async function agedUnmatched(
  db: Reader,
  access: Access,
  input: { propertyId: string; businessDate?: string | undefined },
): Promise<{ items: AgedItem[] }> {
  requireFeature(access, 'front_desk')
  requirePermission(
    access,
    'leakage.view',
    "Only the owner, GMs and finance see the owner's report.",
  )
  const pool = await hotelPool(db, access, input.propertyId)
  if (!pool.hotel.live) return { items: [] }
  const on = input.businessDate ?? pool.hotel.businessDate
  const flag = pool.settings.flagAfterDays
  const payments: AgedItem[] = pool.own
    .map((p) => ({ p, days: daysFrom(p.businessDate, on) }))
    .filter(({ days }) => days > flag)
    .map(({ p, days }) => {
      const what =
        p.method === 'pos_terminal'
          ? `POS ${money(p.amount, p.currency)} · RRN ${p.reference ?? ''}`
          : `Transfer ${money(p.amount, p.currency)} · ref ${p.reference ? maskReference(p.reference) : '—'}`
      const confirmed = p.confirmedBy ? ` · Confirmed by ${p.confirmedBy}` : ''
      return {
        side: 'payment' as const,
        id: p.id,
        words: `Unmatched payment · ${what} · ${p.guestName} · ${p.reservationNumber} · taken by ${p.byName} ${formatRateDate(p.businessDate, false)} · not matched for ${days} days${confirmed}`,
        amount: p.amount,
        currency: p.currency,
        days,
      }
    })
  const lines: AgedItem[] = pool.lines
    .map((l) => ({ l, days: daysFrom(l.date, on) }))
    .filter(({ days }) => days > flag)
    .map(({ l, days }) => ({
      side: 'line' as const,
      id: l.id,
      words:
        l.kind === 'terminal'
          ? `Terminal line not matched · ${lineAccount(l)} · ${money(l.amount, l.currency)} · ${formatRateDate(l.date, false)} · ${days} days`
          : `Bank line not matched · ${lineAccount(l)} · ${money(l.amount, l.currency)} from ${senderWords(l.narration)} · ${formatRateDate(l.date, false)} · ${days} days`,
      amount: l.amount,
      currency: l.currency,
      days,
    }))
  return { items: [...payments, ...lines] }
}
