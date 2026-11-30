// Night audit's words for a run and a closed day (spec: "UI copy"): the confirm, the progress
// line, what was posted, the payments, the Pick a hotel lines. Pure, so they're tested without a
// browser.
import {
  addDays,
  clockAt,
  type DayCloseFigures,
  dec,
  formatRateDate,
  type HotelAuditState,
  type NightAuditRun,
  type NightAuditState,
  PAYMENT_METHOD_INFO,
  type PaymentMethod,
  toAmount,
} from '@vento/shared'
import { naira, plural, shortDate } from './model'

export function confirmText(state: NightAuditState): string[] {
  const { preview, hotel } = state
  const D = hotel.businessDate
  const next = formatRateDate(addDays(D, 1))
  const lines = [
    preview.nights === 0
      ? `Nothing to post tonight. Vento files the day's figures and moves the business date to ${next}.`
      : `Vento posts ${plural(preview.nights, 'room night')} (${naira(preview.gross)} with taxes) to their folios, files the day's figures and moves the business date to ${next}. Charges can't be unposted afterwards; mistakes are corrected on a later date.`,
  ]
  if (state.firstAudit) {
    lines.push(
      `This is ${hotel.name}'s first night audit. Closing ${shortDate(D)} makes the hotel live: from then on, setup changes need a reason and reach the owner's report.`,
    )
  }
  return lines
}

export type Progress = {
  title: string
  line: string
  // 0–100, or null while filing (no count to show).
  percent: number | null
  interrupted: boolean
}

export function progressOf(run: NightAuditRun): Progress {
  const date = formatRateDate(run.businessDate)
  if (run.status === 'interrupted') {
    return {
      title: `Night audit stopped at ${run.staysDone} of ${plural(run.staysTotal, 'room')}.`,
      line: 'Nothing was charged twice.',
      percent: run.staysTotal ? Math.round((run.staysDone / run.staysTotal) * 100) : null,
      interrupted: true,
    }
  }
  if (run.step === 'closing') {
    return {
      title: `Running night audit for ${date}…`,
      line: "Filing the day's figures",
      percent: null,
      interrupted: false,
    }
  }
  return {
    title: `Running night audit for ${date}…`,
    line: `Posting room charges · ${run.staysDone} of ${run.staysTotal}`,
    percent: run.staysTotal ? Math.round((run.staysDone / run.staysTotal) * 100) : 0,
    interrupted: false,
  }
}

// "Posted ₦15,300,000.00 room and tax to 85 folios · 1 no-show charged · 1 waived · closed 01:01 by
// Ibrahim Musa"
export function postedLine(
  run: NightAuditRun,
  figures: DayCloseFigures | undefined,
  timeZone: string,
): string {
  const parts = [
    run.nightsPosted === 0
      ? 'Nothing to post'
      : `Posted ${naira(run.grossPosted)} room and tax to ${plural(figures?.posted.stays ?? run.staysDone, 'folio')}`,
  ]
  const noShows = figures?.noShows
  if (noShows && noShows.count > 0) {
    const charged = noShows.count - noShows.waived
    if (charged > 0) parts.push(`${plural(charged, 'no-show')} charged`)
    if (noShows.waived > 0) parts.push(`${noShows.waived} waived`)
  }
  if (run.completedAt) {
    parts.push(`closed ${clockAt(run.completedAt, timeZone)} by ${run.startedByName}`)
  }
  return parts.join(' · ')
}

export const methodLabel = (method: string) =>
  PAYMENT_METHOD_INFO[method as PaymentMethod]?.label ??
  (method === 'paystack' ? 'Paystack' : method.replaceAll('_', ' '))

// Payments in minus refunds out, in naira, and the split by method.
export function paymentsOf(figures: DayCloseFigures) {
  const by = new Map<string, ReturnType<typeof dec>>()
  for (const p of figures.payments) {
    const signed = p.direction === 'in' ? dec(p.amountNgn) : dec(p.amountNgn).negated()
    by.set(p.method, (by.get(p.method) ?? dec('0')).plus(signed))
  }
  const total = [...by.values()].reduce((sum, v) => sum.plus(v), dec('0'))
  return {
    total: toAmount(total),
    split: [...by.entries()].map(([method, v]) => `${methodLabel(method)} ${naira(toAmount(v))}`),
  }
}

// The Pick a hotel panel's lines: the night now ("Business date 25 Nov · Not started", "Running ·
// 40 of 85") and the last close ("Closed 26 Nov 00:52 · Bola Ojo").
export function groupLines(hotel: HotelAuditState): {
  now: string
  last: string | null
  tone: 'blue' | 'rose' | 'slate'
} {
  const run = hotel.run
  const last = hotel.lastClose
    ? `Closed ${dayClock(hotel.lastClose.closedAt, hotel.timeZone)} · ${hotel.lastClose.closedByName}`
    : null
  if (run?.status === 'posting') {
    const now =
      run.step === 'closing'
        ? "Running · filing the day's figures"
        : `Running · ${run.staysDone} of ${run.staysTotal}`
    return { now, last, tone: 'blue' }
  }
  if (run?.status === 'interrupted') {
    return { now: `Stopped at ${run.staysDone} of ${run.staysTotal}`, last, tone: 'rose' }
  }
  return {
    now: `Business date ${shortDate(hotel.businessDate)} · Not started`,
    last,
    tone: 'slate',
  }
}

// "26 Nov 00:52" in the hotel's time zone.
function dayClock(at: string, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(
    new Date(at),
  )
  return `${day} ${clockAt(at, timeZone)}`
}

// "26 Nov 2026 01:01" in the hotel's time zone.
export function closedAtLabel(at: string, timeZone: string): string {
  const day = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(new Date(at))
  return `${day} ${clockAt(at, timeZone)}`
}
