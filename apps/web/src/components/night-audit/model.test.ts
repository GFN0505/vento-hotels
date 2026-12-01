import type { AuditCheck, NightAuditRun, NightAuditState } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { calendarNote, previewAddsUp, previewRows, primaryFor, stepMarks, subtitle } from './model'
import { confirmText, groupLines, progressOf } from './run-model'

const check = (over: Partial<AuditCheck>): AuditCheck => ({
  kind: 'departures',
  tone: 'block',
  step: 1,
  title: '1 departure not checked out',
  detail: null,
  ...over,
})

const run = (over: Partial<NightAuditRun> = {}): NightAuditRun => ({
  id: '0193a000-0000-7000-8000-000000000001',
  businessDate: '2026-11-25',
  status: 'posting',
  step: 'posting',
  staysTotal: 85,
  staysDone: 40,
  nightsPosted: 40,
  grossPosted: '7200000.00',
  startedAt: '2026-11-26T00:00:00.000Z',
  startedByName: 'Ibrahim Musa',
  deviceName: 'FD-VI-02',
  errorCode: null,
  completedAt: null,
  dayCloseId: null,
  version: 1,
  ...over,
})

const state = (over: Partial<NightAuditState> = {}): NightAuditState => ({
  hotel: {
    id: '0193a000-0000-7000-8000-0000000000aa',
    name: 'Kora Victoria Island',
    timeZone: 'Africa/Lagos',
    businessDate: '2026-11-25',
    calendarDate: '2026-11-26',
    live: true,
  },
  firstAudit: false,
  opensAt: '2026-11-25T22:00:00.000Z',
  open: true,
  daysBehind: 1,
  canRun: true,
  canMarkNoShows: true,
  canCloseOther: true,
  canCheckOut: true,
  checks: [],
  departures: [],
  shifts: [],
  arrivals: [],
  preview: {
    stays: 2,
    nights: 2,
    roomNet: '200000.00',
    mealNet: '10000.00',
    taxes: [
      { name: 'Service charge', ratePercent: '10', amount: '21000.00' },
      { name: 'VAT', ratePercent: '7.5', amount: '17325.00' },
    ],
    rounding: '0.00',
    gross: '248325.00',
    toGuest: '68325.00',
    toCompany: '180000.00',
    companies: [{ accountName: 'Acme Energy Ltd', stays: 1, gross: '180000.00' }],
  },
  run: null,
  lastClose: null,
  ...over,
})

const arrival = {
  stayId: '0193a000-0000-7000-8000-0000000000b1',
  reservationId: '0193a000-0000-7000-8000-0000000000b2',
  reservationNumber: 'VI-2611-0391',
  guestName: 'Ngozi Eze',
  group: null,
  roomTypeName: 'Standard Queen',
  roomNumber: null,
  arrival: '2026-11-25',
  source: 'phone',
  guarantee: 'deposit',
  depositHeld: '147000.00',
  penalty: null,
  note: null,
  version: 2,
}

describe('the primary button', () => {
  it('runs at once from Checks on a clean night', () => {
    expect(primaryFor(state(), 'checks', true)).toMatchObject({
      label: 'Run night audit for 25 Nov',
      action: { kind: 'run' },
      disabled: false,
    })
  })

  it('stays on Continue to no-shows, disabled, while a check blocks', () => {
    const blocked = state({ checks: [check({}), check({ kind: 'shifts' })] })
    expect(primaryFor(blocked, 'checks', true)).toMatchObject({
      label: 'Continue to no-shows',
      disabled: true,
      note: '2 checks block the audit',
    })
    expect(primaryFor(state({ checks: [check({})] }), 'checks', true)?.note).toBe(
      '1 check blocks the audit',
    )
  })

  it('ignores notes and done rows when deciding', () => {
    const notes = state({ checks: [check({ tone: 'note' }), check({ tone: 'done' })] })
    expect(primaryFor(notes, 'checks', true)?.action).toEqual({ kind: 'run' })
  })

  it('goes to no-shows, then waits for every arrival to be decided', () => {
    const arriving = state({
      arrivals: [arrival],
      checks: [check({ kind: 'arrivals', step: 2 })],
    })
    expect(primaryFor(arriving, 'checks', true)).toMatchObject({
      label: 'Continue to no-shows',
      disabled: false,
      action: { kind: 'step', step: 'no-shows' },
    })
    expect(primaryFor(arriving, 'no-shows', true)).toMatchObject({
      label: 'Continue to posting',
      disabled: true,
      note: '1 arrival to decide',
    })
  })

  it('is disabled before 23:00 and offline, saying why', () => {
    expect(primaryFor(state({ open: false }), 'checks', true)).toMatchObject({
      disabled: true,
      note: 'Night audit for 25 Nov opens at 23:00.',
    })
    expect(primaryFor(state(), 'post', false)).toMatchObject({
      disabled: true,
      note: 'Night audit needs a connection.',
    })
  })

  it('is hidden for someone who can only read', () => {
    expect(primaryFor(state({ canRun: false }), 'checks', true)).toBeNull()
  })
})

describe('the steps', () => {
  it('marks No-shows and posting as nothing to decide on a clean night', () => {
    const marks = stepMarks(state(), 'checks', null)
    expect(marks.map((m) => m.mark)).toEqual(['current', 'done', 'done', 'todo', 'todo'])
    expect(marks[1]?.hint).toBe('Nothing to decide')
  })

  it('says why a step is locked: checks first, then the arrivals; 4 and 5 run after posting', () => {
    const blocked = stepMarks(state({ checks: [check({})] }), 'checks', null)
    expect(blocked.map((m) => m.hint)).toEqual([
      null,
      null,
      'Fix the checks first',
      'Runs after posting',
      'Runs after posting',
    ])
    const arrivals = state({ arrivals: [{} as NightAuditState['arrivals'][number]] })
    expect(stepMarks(arrivals, 'no-shows', null)[2]?.hint).toBe('Decide the arrivals first')
  })

  it('ticks posting, then reports, while a run goes', () => {
    const posting = state({ run: run() })
    expect(stepMarks(posting, 'checks', null).map((m) => m.mark)).toEqual([
      'done',
      'done',
      'current',
      'todo',
      'todo',
    ])
    const filing = state({ run: run({ step: 'closing' }) })
    expect(stepMarks(filing, 'checks', null)[3]?.mark).toBe('current')
  })
})

describe('the preview', () => {
  it('lists room revenue, meals, each tax and the guest and company split', () => {
    expect(previewRows(state().preview)).toEqual([
      { label: 'Room revenue (before taxes)', amount: '200000.00' },
      { label: 'Meals in the rate', amount: '10000.00' },
      { label: 'Service charge 10%', amount: '21000.00', sub: true },
      { label: 'VAT 7.5%', amount: '17325.00', sub: true },
      { label: 'To folios', amount: '248325.00', strong: true },
      { label: 'To guest folios', amount: '68325.00', sub: true },
      { label: 'To company folios', amount: '180000.00', sub: true },
    ])
  })

  it('adds up: net, meals, taxes and rounding make the gross, split between guest and company', () => {
    expect(previewAddsUp(state().preview)).toBe(true)
    expect(previewAddsUp({ ...state().preview, toGuest: '68325.01' })).toBe(false)
  })

  it('drops meals, rounding and company rows when they are zero', () => {
    const plain = { ...state().preview, mealNet: '0.00', toCompany: '0.00', companies: [] }
    expect(previewRows(plain).map((r) => r.label)).not.toContain('Meals in the rate')
    expect(previewRows(plain).map((r) => r.label)).not.toContain('To company folios')
  })

  it('says the postings carry the business date when the calendar has moved on', () => {
    expect(calendarNote(state())).toBe(
      'Postings are dated business date 25 Nov 2026 even though the calendar shows 26 Nov.',
    )
    const sameDay = state()
    sameDay.hotel = { ...sameDay.hotel, calendarDate: '2026-11-25' }
    expect(calendarNote(sameDay)).toBeNull()
  })
})

describe('the run', () => {
  it('shows posting progress, then filing', () => {
    expect(progressOf(run())).toEqual({
      title: 'Running night audit for 25 Nov 2026…',
      line: 'Posting room charges · 40 of 85',
      percent: 47,
      interrupted: false,
    })
    expect(progressOf(run({ step: 'closing' })).line).toBe("Filing the day's figures")
  })

  it('says where an interrupted run stopped and that nothing was charged twice', () => {
    expect(progressOf(run({ status: 'interrupted', staysDone: 52 }))).toMatchObject({
      title: 'Night audit stopped at 52 of 85 rooms.',
      line: 'Nothing was charged twice.',
      interrupted: true,
    })
  })

  it('confirms with the nights, the gross and the next date, and the go-live on a first audit', () => {
    expect(confirmText(state())).toEqual([
      "Vento posts 2 room nights (₦248,325.00 with taxes) to their folios, files the day's figures and moves the business date to 26 Nov 2026. Charges can't be unposted afterwards; mistakes are corrected on a later date.",
    ])
    expect(confirmText(state({ firstAudit: true }))[1]).toBe(
      "This is Kora Victoria Island's first night audit. Closing 25 Nov makes the hotel live: from then on, setup changes need a reason and reach the owner's report.",
    )
  })

  it('names who started or closed it', () => {
    expect(subtitle(state(), null)).toBe('Opens from 23:00 · not started')
    expect(subtitle(state({ run: run() }), null)).toBe('Started 01:00 by Ibrahim Musa')
    expect(subtitle(state(), run({ completedAt: '2026-11-26T00:01:00.000Z' }))).toBe(
      'Closed 01:01 by Ibrahim Musa',
    )
  })

  it('describes each hotel for Pick a hotel', () => {
    const hotel = {
      propertyId: '0193a000-0000-7000-8000-0000000000aa',
      name: 'Kora Ikeja GRA',
      timeZone: 'Africa/Lagos',
      businessDate: '2026-11-25',
      run: null,
      lastClose: {
        id: '0193a000-0000-7000-8000-0000000000cc',
        businessDate: '2026-11-24',
        closedAt: '2026-11-24T23:52:00.000Z',
        closedByName: 'Bola Ojo',
      },
    }
    expect(groupLines(hotel)).toEqual({
      now: 'Business date 25 Nov · Not started',
      last: 'Closed 25 Nov 00:52 · Bola Ojo',
      tone: 'slate',
    })
    expect(groupLines({ ...hotel, run: run() }).now).toBe('Running · 40 of 85')
  })
})
