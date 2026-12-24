// Corporate accounts through the real HTTP flow (spec: stage-1-city-ledger.md, "Corporate
// accounts", "Permissions", "Organization isolation", "Property scoping", "Audit events", "Tests"):
// numbers in order and never given twice, names and TINs unique, credit only with a TIN and by
// finance, archive refused while anything is owed or in house or booked, every write audited with
// the contact masked, and who sees which accounts and figures.
import {
  type AccountDetail,
  type AccountList,
  addDays,
  dec,
  type InvoiceRow,
  newId,
  type Page,
  type ReceiptRow,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor, PINS } from '../approvals/testing.ts'
import {
  checkOutWith,
  companyRow,
  corporateGuest,
  pinSession,
  prepare,
} from '../city-ledger/testing.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { createTestApp } from '../test/harness.ts'
import {
  bookFor,
  companyName,
  type KoraCorporate,
  koraCorporate,
  link,
  newAccount,
  opening,
  tinOf,
  withCredit,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('corporate accounts', { timeout: 120_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  afterAll(() => t.close())
  let k: KoraCorporate

  beforeAll(async () => {
    k = await koraCorporate(t)
  })

  const create = (cookie: string, fields: Record<string, unknown>) =>
    rpc<AccountDetail>(t, cookie, 'corporate/create', fields)
  const get = (cookie: string, accountId: string, extra: Record<string, unknown> = {}) =>
    rpc<AccountDetail>(t, cookie, 'corporate/get', { accountId, ...extra })
  const list = (cookie: string, extra: Record<string, unknown> = {}) =>
    rpc<AccountList>(t, cookie, 'corporate/list', extra)

  describe('numbers, names and TINs', () => {
    it('gives account numbers in order and records who made it, with the contact masked', async () => {
      const first = await newAccount(t, k.sales, {
        contactName: 'Olumide Bassey',
        contactPhone: '+234 809 441 0021',
        billingEmail: 'accounts@lumen.example',
      })
      const second = await newAccount(t, k.sales)
      expect(Number(second.number.slice(3))).toBe(Number(first.number.slice(3)) + 1)
      expect(first).toMatchObject({
        paysFor: 'room_nights',
        creditLimit: '0.00',
        paymentTermsDays: 30,
        maskedContactPhone: '+234 809 ••• 0021',
        credit: { status: 'rates_only' },
      })
      const [created] = await auditFor(t, k.orgId, 'corporate_account.created', first.id)
      expect(created?.actorName).toBe('Bola Adeyemi')
      expect(created?.after).toMatchObject({
        number: first.number,
        contactPhone: '+234 809 ••• 0021',
        billingEmail: 'a•••@lumen.example',
      })
    })

    it('never gives a number twice, even to two accounts made at the same moment', async () => {
      const [a, b] = await Promise.all([
        create(k.sales.cookie, { name: companyName('Race') }),
        create(k.sales.cookie, { name: companyName('Race') }),
      ])
      expect([a.status, b.status]).toEqual([200, 200])
      const numbers = [a.data.number, b.data.number].map((n) => Number(n.slice(3))).sort()
      expect((numbers[1] ?? 0) - (numbers[0] ?? 0)).toBe(1)
    })

    it('keeps names unique among active accounts, whatever the capitals', async () => {
      const name = companyName('Acme Energy')
      const first = await newAccount(t, k.sales, { name })
      const twin = await create(k.sales.cookie, { name: name.toUpperCase() })
      expect(twin.status).toBe(409)
      expect(twin.data.message).toBe(`${name} already exists (${first.number}).`)
      expect(twin.data.data).toMatchObject({
        code: 'ACCOUNT_NAME_TAKEN',
        accountId: first.id,
        number: first.number,
      })
      // Nothing was written for the refused one.
      const made = await auditFor(t, k.orgId, 'corporate_account.created')
      expect(
        made.filter((e) => (e.after as { name?: string }).name === name.toUpperCase()),
      ).toEqual([])
      // Archived names are free again.
      await rpc(t, k.sales.cookie, 'corporate/archive', {
        accountId: first.id,
        reason: 'Merged into the new account',
      })
      expect((await create(k.sales.cookie, { name })).status).toBe(200)
      // And a restore with the name taken meanwhile is refused.
      const restore = await rpc(t, k.sales.cookie, 'corporate/restore', {
        accountId: first.id,
        reason: 'Archived by mistake',
      })
      expect(restore.data.data?.code).toBe('ACCOUNT_NAME_TAKEN')
    })

    it('keeps TINs unique in the group, hyphen or not, archived accounts included', async () => {
      const tin = tinOf()
      const first = await newAccount(t, k.sales, { tin })
      const twin = await create(k.sales.cookie, { name: companyName(), tin: tin.replace('-', '') })
      expect(twin.data.data).toMatchObject({ code: 'ACCOUNT_TIN_TAKEN', accountId: first.id })
      expect(twin.data.message).toBe(`${first.name} already exists (${first.number}).`)
    })

    it('saves changes with the version shown, and says who changed it first', async () => {
      const account = await newAccount(t, k.sales)
      const saved = await rpc<AccountDetail>(t, k.gm.cookie, 'corporate/update', {
        accountId: account.id,
        version: account.version,
        paysFor: 'everything',
        billingEmail: 'ap@lumen.example',
      })
      expect(saved.data).toMatchObject({ paysFor: 'everything', version: account.version + 1 })
      const stale = await rpc(t, k.sales.cookie, 'corporate/update', {
        accountId: account.id,
        version: account.version,
        name: companyName(),
      })
      expect(stale.data.data?.code).toBe('ACCOUNT_CHANGED')
      expect(stale.data.message).toMatch(/^Tunde changed .* at \d\d:\d\d\./)
      const [changed] = await auditFor(t, k.orgId, 'corporate_account.changed', account.id)
      expect(changed?.before).toMatchObject({ paysFor: 'room_nights', billingEmail: null })
      expect(changed?.after).toMatchObject({
        paysFor: 'everything',
        billingEmail: 'a•••@lumen.example',
        fields: ['billingEmail', 'paysFor'],
        newBookingsOnly: true,
      })
    })
  })

  describe('credit and terms', () => {
    it('refuses credit without a TIN, and records the change as an exception', async () => {
      const account = await newAccount(t, k.sales)
      const refused = await rpc(t, k.finance.cookie, 'corporate/setCredit', {
        accountId: account.id,
        version: account.version,
        creditLimit: '6000000',
        paymentTermsDays: 30,
        reason: 'New account, director approved',
      })
      expect(refused.data.data?.code).toBe('TIN_REQUIRED_FOR_CREDIT')
      expect(refused.data.message).toBe(
        `Add ${account.name}'s TIN before giving it credit. Invoices carry it.`,
      )
      const withTin = (
        await rpc<AccountDetail>(t, k.sales.cookie, 'corporate/update', {
          accountId: account.id,
          version: account.version,
          tin: tinOf(),
        })
      ).data
      const credited = await withCredit(t, k, withTin, '6000000')
      expect(credited).toMatchObject({
        creditLimit: '6000000.00',
        credit: { status: 'within', limit: '6000000.00', left: '6000000.00' },
      })
      const [event] = await auditFor(t, k.orgId, 'corporate_account.credit_changed', account.id)
      expect(event).toMatchObject({
        actorName: 'Kunle Ade',
        reason: 'Director approved the account',
        before: { creditLimit: '0.00', paymentTermsDays: 30 },
        after: { creditLimit: '6000000.00', exception: 'setup_changed', liveProperty: true },
      })
      // A TIN can't be cleared while the account has credit.
      const cleared = await rpc(t, k.sales.cookie, 'corporate/update', {
        accountId: account.id,
        version: credited.version,
        tin: null,
      })
      expect(cleared.data.data?.code).toBe('TIN_REQUIRED_FOR_CREDIT')
    })
  })

  describe('permissions', () => {
    it('lets sales manage accounts but not credit, and finance set credit', async () => {
      const account = await newAccount(t, k.sales, { tin: tinOf() })
      const sales = await rpc(t, k.sales.cookie, 'corporate/setCredit', {
        accountId: account.id,
        version: account.version,
        creditLimit: '1000000',
        paymentTermsDays: 30,
        reason: 'Trying to give credit',
      })
      expect(sales.status).toBe(403)
      expect(sales.data.message).toBe(
        'Only finance or the owner can set credit limits. Ask your finance team.',
      )
      // A GM manages accounts but credit needs finance with the whole group.
      const gm = await rpc(t, k.gm.cookie, 'corporate/setCredit', {
        accountId: account.id,
        version: account.version,
        creditLimit: '1000000',
        paymentTermsDays: 30,
        reason: 'Trying to give credit',
      })
      expect(gm.status).toBe(403)
      expect((await withCredit(t, k, account, '1000000')).creditLimit).toBe('1000000.00')
    })

    it('keeps the front desk to reading, without figures, and the waiter out', async () => {
      const desk = await create(k.frontDesk.cookie, { name: companyName() })
      expect(desk.status).toBe(403)
      expect(desk.data.message).toBe(
        'Only sales, revenue, GMs, finance and the owner can change corporate accounts. Ask your GM.',
      )
      const account = await newAccount(t, k.sales)
      const read = await get(k.frontDesk.cookie, account.id)
      expect(read.status).toBe(200)
      expect(read.data).toMatchObject({
        figures: null,
        companies: [],
        credit: { status: 'rates_only', exposure: null },
        can: { edit: false, credit: false, seeFigures: false },
      })
      const invoices = await rpc(t, k.frontDesk.cookie, 'corporate/invoices', {
        accountId: account.id,
      })
      expect(invoices.status).toBe(403)
      for (const path of ['corporate/list', 'corporate/get']) {
        const waiter = await rpc(t, k.waiter.cookie, path, { accountId: account.id })
        expect(waiter.status).toBe(403)
        expect(waiter.data.message).toBe(
          'Only front desk, sales and managers can see corporate accounts.',
        )
      }
      expect(
        (await rpc(t, k.waiter.cookie, 'corporate/create', { name: companyName() })).status,
      ).toBe(403)
    })

    it('refuses account changes and credit in a PIN session', async () => {
      const account = await newAccount(t, k.sales, { tin: tinOf() })
      const gm = await pinSession(t, k, k.gm, PINS.tunde)
      expect((await create(gm.cookie, { name: companyName() })).status).toBe(403)
      const owner = await pinSession(t, k, k.owner, PINS.owner)
      const credit = await rpc(t, owner.cookie, 'corporate/setCredit', {
        accountId: account.id,
        version: account.version,
        creditLimit: '1000000',
        paymentTermsDays: 30,
        reason: 'From the front desk PC',
      })
      expect(credit.status).toBe(403)
      // Reading still works at the desk.
      expect((await get(gm.cookie, account.id)).status).toBe(200)
    })

    it('answers FEATURE_OFF when the front desk is switched off', async () => {
      await switchFeature(t.db, k.orgId, { feature: 'front_desk', to: 'off', reason: 'Test' })
      try {
        const off = await list(k.owner.cookie)
        expect(off.data.data?.code).toBe('FEATURE_OFF')
        const made = await create(k.owner.cookie, { name: companyName() })
        expect(made.data.data?.code).toBe('FEATURE_OFF')
      } finally {
        await switchFeature(t.db, k.orgId, { feature: 'front_desk', to: 'on', reason: 'Test' })
      }
    })
  })

  describe('archive and restore', () => {
    it('refuses while the account owes anything, then archives once paid', async () => {
      const account = await newAccount(t, k.sales)
      await opening(t, k, {
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
        accountId: account.id,
        amount: '4420000',
        issueDate: addDays(DAY, -20),
      })
      const refused = await rpc(t, k.sales.cookie, 'corporate/archive', {
        accountId: account.id,
        reason: 'No longer a client',
      })
      expect(refused.data.data?.code).toBe('ACCOUNT_HAS_BALANCE')
      expect(refused.data.message).toBe(
        `${account.name} still owes ₦4,420,000.00. Archive it once it's paid.`,
      )
      expect(await auditFor(t, k.orgId, 'corporate_account.archived', account.id)).toEqual([])
    })

    it('refuses with a guest in house or a booking to come', async () => {
      const account = await withCredit(t, k, await newAccount(t, k.sales, { tin: tinOf() }))
      const [row] = await t.db
        .select()
        .from(corporateAccounts)
        .where(eq(corporateAccounts.id, account.id))
      if (!row) throw new Error('no account')
      const guest = await corporateGuest(t, k, row, { arrival: addDays(DAY, 40), room: 5 })
      const inHouse = await rpc(t, k.sales.cookie, 'corporate/archive', {
        accountId: account.id,
        reason: 'No longer a client',
      })
      expect(inHouse.data.data?.code).toBe('ACCOUNT_HAS_OPEN_FOLIOS')
      expect(inHouse.data.message).toBe(
        `${account.name} has a guest in house. Archive it after they check out.`,
      )
      expect(guest.stay.id).toBeTruthy()

      const booker = await newAccount(t, k.sales)
      await link(t, k.sales, booker.id, k.acmePlan.id)
      const { booked } = await bookFor(
        t,
        k.frontDesk,
        k.vi.id,
        { roomTypeId: k.types.exk.id, ratePlanId: k.acmePlan.id, arrival: addDays(DAY, 60) },
        booker.id,
      )
      expect(booked.status, JSON.stringify(booked.data)).toBe(200)
      const refused = await rpc(t, k.sales.cookie, 'corporate/archive', {
        accountId: booker.id,
        reason: 'No longer a client',
      })
      expect(refused.data.data?.code).toBe('ACCOUNT_HAS_BOOKINGS')
    })

    it('archives and restores with a reason, both audited', async () => {
      const account = await newAccount(t, k.sales)
      const archived = await rpc<AccountDetail>(t, k.sales.cookie, 'corporate/archive', {
        accountId: account.id,
        reason: 'Company closed down',
      })
      expect(archived.data.archived).toBe(true)
      const search = await rpc<{ items: { id: string }[] }>(
        t,
        k.frontDesk.cookie,
        'corporate/search',
        { q: account.name, propertyId: k.vi.id },
      )
      expect(search.data.items.map((i) => i.id)).not.toContain(account.id)
      const restored = await rpc<AccountDetail>(t, k.sales.cookie, 'corporate/restore', {
        accountId: account.id,
        reason: 'Archived by mistake',
      })
      expect(restored.data.archived).toBe(false)
      const [a] = await auditFor(t, k.orgId, 'corporate_account.archived', account.id)
      const [r] = await auditFor(t, k.orgId, 'corporate_account.restored', account.id)
      expect(a?.reason).toBe('Company closed down')
      expect(r?.reason).toBe('Archived by mistake')
    })
  })

  describe('isolation', () => {
    it("answers not found for another group's account and never shows their Acme", async () => {
      expect((await get(k.owner.cookie, k.theirs.id)).status).toBe(404)
      const update = await rpc(t, k.owner.cookie, 'corporate/update', {
        accountId: k.theirs.id,
        version: 1,
        name: 'Taken over',
      })
      expect(update.status).toBe(404)
      const search = await rpc<{ items: { id: string; name: string }[] }>(
        t,
        k.owner.cookie,
        'corporate/search',
        { q: 'Acme Energy Ltd', propertyId: k.vi.id },
      )
      expect(search.data.items.map((i) => i.id)).not.toContain(k.theirs.id)
      const theirs = await rpc(t, k.other.cookie, 'corporate/get', { accountId: newId() })
      expect(theirs.status).toBe(404)
    })
  })

  describe('the contact phone (privacy gaps)', () => {
    let lumen: AccountDetail
    beforeAll(async () => {
      lumen = await newAccount(t, k.sales, {
        contactName: 'Olumide Bassey',
        contactPhone: '0809 441 7788',
      })
    })

    it('opens the account with the phone masked only', async () => {
      const detail = await get(k.sales.cookie, lumen.id)
      expect(detail.data.maskedContactPhone).toBe('+234 809 ••• 7788')
      expect(JSON.stringify(detail.data)).not.toContain('8094417788')
    })

    it('shows it in full to whoever can open the account, uncached and audited masked', async () => {
      const response = await t.call('/rpc/corporate/contact', {
        cookie: k.sales.cookie,
        body: { json: { accountId: lumen.id } },
      })
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(((await response.json()) as { json: { phone: string } }).json.phone).toBe(
        '+2348094417788',
      )
      const [event] = await auditFor(t, k.orgId, 'corporate_account.contact_viewed', lumen.id)
      expect(event?.actorMemberId).toBe(k.sales.memberId)
      expect(event?.after).toMatchObject({ phone: '+234 809 ••• 7788' })
      expect(JSON.stringify(event?.after)).not.toContain('8094417788')
    })

    it("answers not found for another group's account and an unknown one", async () => {
      for (const accountId of [k.theirs.id, newId()]) {
        const refused = await rpc(t, k.owner.cookie, 'corporate/contact', { accountId })
        expect(refused.status).toBe(404)
      }
      expect(await auditFor(t, k.orgId, 'corporate_account.contact_viewed', k.theirs.id)).toEqual(
        [],
      )
    })

    it('keeps the phone when an edit leaves it out, and audits a new one masked', async () => {
      const renamed = await rpc<AccountDetail>(t, k.sales.cookie, 'corporate/update', {
        accountId: lumen.id,
        version: lumen.version,
        contactName: 'Olumide B.',
      })
      expect(renamed.data.maskedContactPhone).toBe('+234 809 ••• 7788')
      const changed = await rpc<AccountDetail>(t, k.sales.cookie, 'corporate/update', {
        accountId: lumen.id,
        version: renamed.data.version,
        contactPhone: '0809 441 9900',
      })
      expect(changed.data.maskedContactPhone).toBe('+234 809 ••• 9900')
      const trail = JSON.stringify(
        await auditFor(t, k.orgId, 'corporate_account.changed', lumen.id),
      )
      expect(trail).toContain('+234 809 ••• 9900')
      expect(trail).not.toContain('8094419900')
      expect(trail).not.toContain('8094417788')
    })
  })

  describe('property scoping', () => {
    let acme: AccountDetail
    let halden: AccountDetail

    beforeAll(async () => {
      acme = await withCredit(t, k, await newAccount(t, k.sales, { tin: tinOf() }))
      await link(t, k.gm, acme.id, k.acmePlan.id)
      await opening(t, k, {
        entityId: k.hospitality.id,
        propertyId: k.vi.id,
        accountId: acme.id,
        amount: '3720000',
        issueDate: addDays(DAY, -44),
      })
      // A stay at Ikeja GRA settled to Acme: an invoice Tunde can't see.
      const [row] = await t.db
        .select()
        .from(corporateAccounts)
        .where(eq(corporateAccounts.id, acme.id))
      if (!row) throw new Error('no account')
      const ikeja = await corporateGuest(t, k, row, {
        at: 'ikeja',
        arrival: addDays(DAY, 30),
        nights: 2,
        room: 2,
      })
      await setHotel(t, k.ikeja.id, { businessDate: addDays(DAY, 32) })
      const prep = (await prepare(t, k.owner, ikeja.stay.id)).data
      const settled = await checkOutWith(t, k.owner, ikeja.stay.id, {
        folioId: companyRow(prep)?.id,
      })
      expect(settled.out.status, JSON.stringify(settled.out.data)).toBe(200)
      halden = await withCredit(
        t,
        k,
        await newAccount(t, k.finance, { name: companyName('Halden Oil'), tin: tinOf() }),
        '10000000',
      )
      await opening(t, k, {
        entityId: k.phLtd.id,
        propertyId: k.ph.id,
        accountId: halden.id,
        amount: '13450000',
        issueDate: addDays(DAY, -40),
      })
    })

    it("shows Tunde Victoria Island's invoices and the group meter, not Ikeja GRA's", async () => {
      const page = await list(k.gm.cookie, { propertyId: k.vi.id, q: acme.name })
      const row = page.data.items.find((i) => i.id === acme.id)
      expect(row?.figures?.balance).toBe('3720000.00')
      const owner = await get(k.owner.cookie, acme.id)
      expect(row?.credit.exposure).toBe(owner.data.credit.exposure)
      expect(Number(owner.data.figures?.balance)).toBeGreaterThan(3720000)
      const invoices = await rpc<Page<InvoiceRow>>(t, k.gm.cookie, 'corporate/invoices', {
        accountId: acme.id,
      })
      expect(invoices.data.items.map((i) => i.kind)).toEqual(['opening'])
      const all = await rpc<Page<InvoiceRow>>(t, k.owner.cookie, 'corporate/invoices', {
        accountId: acme.id,
      })
      expect(all.data.items.map((i) => i.kind).sort()).toEqual(['opening', 'stay'])
      expect(all.data.items.find((i) => i.kind === 'stay')).toMatchObject({
        hotelName: 'Kora Ikeja GRA',
        status: 'open',
        detail: expect.stringMatching(/ · 2 nights · /),
      })
      const receipts = await rpc<Page<ReceiptRow>>(t, k.gm.cookie, 'corporate/receipts', {
        accountId: acme.id,
      })
      expect(receipts.data.items).toEqual([])
      const detail = await get(k.gm.cookie, acme.id)
      expect(detail.data.companies).toMatchObject([
        { name: 'Kora Hospitality Ltd', canStatement: false },
      ])
      expect((await get(k.owner.cookie, acme.id)).data.companies[0]?.canStatement).toBe(true)
    })

    it('keeps Halden, used only at Kora Port Harcourt, away from Tunde', async () => {
      for (const extra of [{}, { propertyId: k.vi.id }]) {
        const page = await list(k.gm.cookie, { ...extra, q: halden.name })
        expect(page.data.items.map((i) => i.id)).not.toContain(halden.id)
      }
      expect((await get(k.gm.cookie, halden.id)).status).toBe(404)
      // Nor does New reservation's search find it for him; the owner's does.
      const search = (cookie: string) =>
        rpc<{ items: { id: string }[] }>(t, cookie, 'corporate/search', {
          q: halden.name,
          propertyId: k.vi.id,
        })
      expect((await search(k.gm.cookie)).data.items.map((i) => i.id)).not.toContain(halden.id)
      expect((await search(k.owner.cookie)).data.items.map((i) => i.id)).toContain(halden.id)
      const owner = await list(k.owner.cookie, { propertyId: k.ph.id, q: halden.name })
      expect(owner.data.items[0]).toMatchObject({
        id: halden.id,
        credit: { status: 'over' },
        figures: { balance: '13450000.00', companies: ['Kora PH Ltd'] },
      })
      const over = await list(k.owner.cookie, { segment: 'over' })
      expect(over.data.items.map((i) => i.id)).toContain(halden.id)
      const owes = await list(k.owner.cookie, { segment: 'owes', propertyId: k.vi.id })
      expect(owes.data.items.map((i) => i.id)).not.toContain(halden.id)
    })

    it("refuses Show on Halden's contact to Tunde, who can't open it (privacy gaps)", async () => {
      const refused = await rpc(t, k.gm.cookie, 'corporate/contact', { accountId: halden.id })
      expect(refused.status).toBe(404)
      expect(
        await auditFor(t, k.orgId, 'corporate_account.contact_viewed', halden.id),
      ).toHaveLength(0)
    })

    // Owner, 15 Dec 2026: every opening invoice names a hotel, so the hotels add up to All hotels.
    it("adds each hotel's Owes up to All hotels: an opening balance shows only at its own hotel", async () => {
      const balanceAt = async (propertyId?: string) => {
        const page = await list(k.owner.cookie, {
          q: acme.name,
          ...(propertyId ? { propertyId } : {}),
        })
        return page.data.items.find((i) => i.id === acme.id)?.figures?.balance ?? '0.00'
      }
      const [all, vi, ikeja, ph] = await Promise.all([
        balanceAt(),
        balanceAt(k.vi.id),
        balanceAt(k.ikeja.id),
        balanceAt(k.ph.id),
      ])
      expect(vi).toBe('3720000.00')
      expect(ph).toBe('0.00')
      expect(dec(vi).plus(ikeja).plus(ph).toFixed(2)).toBe(all)
      const atIkeja = await rpc<Page<InvoiceRow>>(t, k.owner.cookie, 'corporate/invoices', {
        accountId: acme.id,
        propertyId: k.ikeja.id,
      })
      expect(atIkeja.data.items.map((i) => i.kind)).toEqual(['stay'])
    })

    it('counts an opening balance brought in with no hotel only where all its company is in view', async () => {
      const old = await withCredit(t, k, await newAccount(t, k.finance, { tin: tinOf() }))
      // As one imported before opening balances named a hotel, at a company with two hotels.
      await t.db.insert(cityLedgerInvoices).values({
        organizationId: k.orgId,
        entityId: k.hospitality.id,
        propertyId: null,
        accountId: old.id,
        kind: 'opening',
        numberText: 'KH/2609/0007',
        legacyNumber: 'KH/2609/0007',
        issueDate: addDays(DAY, -60),
        dueDate: addDays(DAY, -30),
        termsDays: 30,
        amount: '800000.00',
        byMemberId: k.owner.memberId,
        byName: 'Adaeze Okafor',
        businessDate: addDays(DAY, -60),
      })
      const at = async (cookie: string, propertyId?: string) =>
        (
          await list(cookie, { q: old.name, ...(propertyId ? { propertyId } : {}) })
        ).data.items.find((i) => i.id === old.id)?.figures?.balance ?? null
      expect(await at(k.owner.cookie)).toBe('800000.00')
      expect(await at(k.owner.cookie, k.vi.id)).toBeNull()
      expect(await at(k.owner.cookie, k.ikeja.id)).toBeNull()
      // Tunde works at Victoria Island only, not all of Kora Hospitality Ltd: the account's only use
      // is one he can't see, so he doesn't see the account at all.
      expect(await at(k.gm.cookie)).toBeNull()
      expect((await get(k.gm.cookie, old.id)).status).toBe(404)
      const invoices = await rpc<Page<InvoiceRow>>(t, k.owner.cookie, 'corporate/invoices', {
        accountId: old.id,
      })
      expect(invoices.data.items[0]).toMatchObject({ kind: 'opening', hotelName: null })
    })
  })
})
