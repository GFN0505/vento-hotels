// The owner's daily report (spec: docs/specs/stage-1-owner-report.md): after night audit closes a
// day, the report lists that date's exceptions with names, amounts, reasons and approvers, is
// emailed once to owners and GMs who can read it, and is refused to anyone else. Kora Victoria
// Island, live since 16 Nov 2026.
import { ALARM_WORDS, type NightAuditRun, newId, type OwnerReport } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditEvents } from '../db/schema/governance.ts'
import { dayCloses } from '../db/schema/night-audit.ts'
import { charge, inHouse, type KoraFolios, koraFolios } from '../folios/testing.ts'
import { MemoryEmailProvider } from '../providers/email.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { sendOwnerReport, summaryOf, textOf, unsentCloses } from './send.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("owner's daily report", () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraFolios
  let ikejaGm: Person
  let closeId: string
  const D = DAY
  const report = (who: Person, propertyId = k.vi.id, date?: string) =>
    rpc<OwnerReport>(t, who.cookie, 'ownerReport/get', { propertyId, date })

  beforeAll(async () => {
    k = await koraFolios(t)
    ikejaGm = await person(t, k.orgId, 'Bola Ojo', 'general_manager')
    await limitTo(t, k.owner, ikejaGm, [k.ikeja.id])

    // A charge voided by the GM: a real exception through the folio service.
    const guest = await inHouse(t, k, D, 0, 3)
    const laundry = await charge(t, k.frontDesk, guest.stay.id)
    const voided = await rpc(t, k.gm.cookie, 'postings/void', {
      idempotencyKey: newId(),
      postingId: laundry.data.id,
      reason: 'Posted to the wrong room',
    })
    expect(voided.status).toBe(200)

    // A group-level setup change naming Kora VI, one at Kora Ikeja, and a Pay later undone within
    // the 8 seconds: the first is listed, the others aren't.
    const base = { organizationId: k.orgId, actorName: 'Kunle Ade', businessDate: D }
    const stayId = newId()
    await t.db.insert(auditEvents).values([
      {
        ...base,
        action: 'tax_rate.scheduled',
        entityType: 'tax',
        reason: 'Finance Act 2025',
        after: {
          exception: 'setup_changed',
          liveProperty: true,
          liveHotelIds: [k.vi.id],
          name: 'VAT',
        },
      },
      {
        ...base,
        propertyId: k.ikeja.id,
        action: 'bank_account.changed',
        entityType: 'bank_account',
        after: { exception: 'setup_changed', liveProperty: true },
      },
      {
        ...base,
        propertyId: k.vi.id,
        action: 'stay.pay_later_used',
        entityType: 'reservation',
        after: { exception: 'pay_later', liveProperty: true, stayId, amount: '186000.00' },
      },
      {
        ...base,
        propertyId: k.vi.id,
        action: 'stay.check_in_undone',
        entityType: 'reservation',
        after: { stayId, payLaterUndone: true },
        createdAt: new Date(Date.now() + 1000),
      },
    ])

    const closed = await rpc<NightAuditRun>(t, k.gm.cookie, 'nightAudit/start', {
      idempotencyKey: newId(),
      propertyId: k.vi.id,
      businessDate: D,
    })
    expect(closed.status).toBe(200)
    const [close] = await t.db
      .select({ id: dayCloses.id })
      .from(dayCloses)
      .where(and(eq(dayCloses.propertyId, k.vi.id), eq(dayCloses.businessDate, D)))
    if (!close) throw new Error('no day close')
    closeId = close.id
  }, 180_000)

  it('shows the closed day: figures first, then each exception with who, reason and approver', async () => {
    const res = await report(k.owner)
    expect(res.status).toBe(200)
    const r = res.data
    expect(r.state).toBe('closed')
    expect(r.date).toBe(D)
    expect(r.figures?.available).toBeGreaterThan(0)
    // The check-in helper's Pay later is real; the one undone within 8 seconds isn't listed.
    expect(r.groups.map((g) => g.type)).toEqual(['void', 'pay_later', 'setup_changed'])
    const [voided] = r.groups[0]?.items ?? []
    expect(voided).toMatchObject({
      amount: '8000.00',
      reason: 'Posted to the wrong room',
      opens: 'reservation',
    })
    expect(voided?.title).toContain('posted by')
    expect(voided?.reservationId).toBeTruthy()
    expect(voided?.title).toContain('Laundry')
    expect(r.groups[1]?.items).toHaveLength(1)
    expect(r.groups[2]?.items[0]).toMatchObject({ by: 'Kunle Ade', reason: 'Finance Act 2025' })
    expect(r.exceptions).toBe(3)
  })

  it('says when a date is still open, and reads only hotels within access', async () => {
    const open = await report(k.owner, k.vi.id, '2027-01-01')
    expect(open.data.state).toBe('open')
    expect(open.data.figures).toBeNull()
    expect((await report(k.frontDesk)).status).toBe(403)
    expect((await report(ikejaGm)).status).toBe(404)
    expect((await report(k.gm)).status).toBe(200)
  })

  it('emails owners and GMs who can read it, once, in calm words', async () => {
    const email = new MemoryEmailProvider()
    const deps = { db: t.db, email, webOrigin: 'http://localhost:5180', allFeatures: true }
    const sent = await sendOwnerReport(deps, closeId)
    const to = email.sent.map((m) => m.to)
    expect(to).toContain(k.owner.email)
    expect(to).toContain(k.gm.email)
    expect(to).not.toContain(k.frontDesk.email)
    expect(to).not.toContain(ikejaGm.email)
    expect(sent?.sent).toBe(to.length)
    const message = email.lastTo(k.owner.email)
    expect(message?.subject).toMatch(/· .*: \d+% occupied, ₦.* revenue, 3 exceptions$/)
    // One hotel's report: its name and own address (decision 0049).
    expect(message).toMatchObject({
      fromName: 'Kora Victoria Island',
      fromLocalPart: expect.stringMatching(/^kora-victoria-island(-\d+)?$/),
    })
    expect(message?.text).toContain('Void (1)')
    expect(message?.text).toContain('Reason: Posted to the wrong room')
    expect(message?.text).toContain(`/leakage?hotel=${k.vi.id}&date=${D}`)
    for (const word of ALARM_WORDS) {
      expect(`${message?.subject} ${message?.text}`.toLowerCase()).not.toContain(word)
    }
    // A retry, or a second job for the same close, sends nothing more.
    expect(await sendOwnerReport(deps, closeId)).toBeNull()
    expect(email.sent.length).toBe(to.length)
    const recorded = await t.db
      .select({ after: auditEvents.after })
      .from(auditEvents)
      .where(and(eq(auditEvents.entityId, closeId), eq(auditEvents.action, 'owner_report.sent')))
    expect(recorded).toHaveLength(1)
    // The sweep only picks closes with no report recorded.
    expect(await unsentCloses(t.db)).not.toContain(closeId)
  })

  it('writes the one-line summary with counts and names, or says there were none', async () => {
    const r = (await report(k.owner)).data
    expect(summaryOf(r)).toMatch(
      /Exceptions \(3\): 1 void \(Tunde Bello\) · 1 pay later \(Tunde Bello\) · 1 setup changed \(Kunle Ade\)/,
    )
    // Without a web address the email points to Leakage instead of a broken link.
    expect(textOf(r, null)).toContain('Open Leakage in Vento for the full report.')
    expect(summaryOf({ ...r, groups: [], exceptions: 0 })).toMatch(
      /No exceptions for \d+ \w+ \d{4}\.$/,
    )
  })
})
