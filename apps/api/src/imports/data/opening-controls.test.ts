// Opening balances against their subledgers (DOMAIN "Opening balance", ledger/opening.ts): the
// opening trial balance's accounts payable equals the open bills the suppliers import brought in,
// which post nothing of their own, in either order; a bill brought in after it posts once, against
// opening balance equity, and voiding one it holds posts the correction; each stock account carries
// at least the opening stock already in the stores, and opening stock after it fills in up to the
// ledger and no more.
import {
  type BillDetail,
  type DataImportJob,
  newId,
  type StockItem,
  type StoreDetail,
} from '@vento/shared'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ledgerAccounts, ledgerJournalLines } from '../../db/schema/ledger.ts'
import { bills } from '../../db/schema/payables.ts'
import { switchFeature } from '../../features/switches.ts'
import { companyById } from '../../ledger/context.ts'
import { openingJournalOf, payablesAccountOf, payablesOutsideLedger } from '../../ledger/opening.ts'
import { post } from '../../ledger/testing.ts'
import { type Coded, type KoraPayables, koraPayables } from '../../payables/testing.ts'
import { stockPositions } from '../../stores/ledger.ts'
import { createTestApp } from '../../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
type Job = DataImportJob & Coded

const base64 = (lines: string[]) => Buffer.from(lines.join('\n')).toString('base64')

describe.skipIf(!url)('opening balances against their subledgers', { timeout: 240_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraPayables
  const items: Record<string, StockItem> = {}
  const stores: Record<string, StoreDetail> = {}

  async function run(job: Job) {
    const applied = await t.rpc<Job>(k.owner.cookie, 'dataImport/apply', {
      idempotencyKey: newId(),
      jobId: job.id,
      skipProblems: false,
    })
    return applied.data
  }

  // Open bills at a hotel: [supplier, invoice, amount], dated before go-live.
  const openBills = (propertyId: string, rows: [string, string, string][]) =>
    t.rpc<Job>(k.owner.cookie, 'dataImport/create', {
      propertyId,
      kind: 'suppliers',
      fileName: 'suppliers.csv',
      content: base64([
        'Name,WHT category,Open bill: invoice number,Bill date,Amount still to pay',
        ...rows.map(
          ([name, invoice, amount]) => `${name},Supply of goods,${invoice},01/11/2026,${amount}`,
        ),
      ]),
    })

  const trialBalance = (propertyId: string, rows: string[][]) =>
    t.rpc<Job>(k.finance.cookie, 'dataImport/create', {
      propertyId,
      kind: 'ledger_opening_balances',
      asOf: '2026-11-15',
      fileName: 'tb.csv',
      content: base64(['Account number,Debit,Credit', ...rows.map((r) => r.join(','))]),
    })

  // Open bills the ledger doesn't hold: ₦0.00 once the controls agree.
  async function apOutside(entityId: string) {
    const account = await payablesAccountOf(t.db, entityId)
    return (await payablesOutsideLedger(t.db, entityId, account ?? '')).outside
  }

  async function stockAt(entityId: string, number: string) {
    const company = await companyById(t.db, k.orgId, entityId)
    if (!company) throw new Error('no company')
    return (await stockPositions(t.db, k.orgId, company)).find((p) => p.number === number)
  }

  async function linesOf(journalId: string | null | undefined) {
    const rows = await t.db
      .select({
        number: ledgerAccounts.number,
        debit: ledgerJournalLines.debit,
        credit: ledgerJournalLines.credit,
      })
      .from(ledgerJournalLines)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerJournalLines.accountId))
      .where(eq(ledgerJournalLines.journalId, journalId ?? ''))
      .orderBy(asc(ledgerJournalLines.lineNo))
    return rows.map((r) => [r.number, r.debit, r.credit])
  }

  const billNamed = async (invoice: string) =>
    (await t.db.select().from(bills).where(eq(bills.supplierInvoiceNumber, invoice)))[0]

  // Opening stock of an item in a hotel's store, as the owner (stock.setup).
  async function openStock(hotel: string, name: string, quantity: string, unitCost: string) {
    const store = stores[hotel]
    const item = items[name]
    if (!store || !item) throw new Error('no store or item')
    const added = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/addItem', {
      storeId: store.id,
      itemId: item.id,
      par: '10',
      reorder: '2',
    })
    const line = (added.status === 200 ? added.data : stores[hotel])?.lines.find(
      (l) => l.itemId === item.id,
    )
    const storeItemId =
      line?.storeItemId ??
      (
        await t.rpc<StoreDetail>(k.owner.cookie, 'stores/get', { storeId: store.id })
      ).data.lines.find((l) => l.itemId === item.id)?.storeItemId
    return t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/setOpening', {
      storeItemId,
      quantity,
      unitCost,
      reason: 'Go-live stock',
      idempotencyKey: newId(),
    })
  }

  beforeAll(async () => {
    k = await koraPayables(t)
    await switchFeature(t.db, k.orgId, { feature: 'inventory', to: 'on', reason: 'Opening tests' })
    for (const [hotel, id] of [
      ['vi', k.vi.id],
      ['ph', k.ph.id],
    ] as const) {
      const made = await t.rpc<StoreDetail & Coded>(k.owner.cookie, 'stores/create', {
        propertyId: id,
        name: 'Main store',
        kind: 'main',
      })
      if (made.status !== 200) throw new Error(`store failed: ${made.data.message}`)
      stores[hotel] = made.data
    }
    for (const name of ['Rice (50kg bag)', 'Vegetable oil (25L)', 'Semovita (10kg)']) {
      const made = await t.rpc<StockItem & Coded>(k.owner.cookie, 'stores/createItem', {
        name,
        category: 'food',
        purchaseUnit: 'bag',
        issueUnit: 'bag',
        perPurchase: '1',
      })
      if (made.status !== 200) throw new Error(`item failed: ${made.data.message}`)
      items[name] = made.data
    }
  })

  describe('bills and stock first, then the trial balance (Kora Hospitality Ltd)', () => {
    it('brings opening bills at each hotel with no journal of their own', async () => {
      const vi = await openBills(k.vi.id, [
        ['Lagos Linen Services Ltd', 'LLS-1187', '300000'],
        ['Coolpoint Air Conditioning Ltd', 'CP-0934', '150000'],
      ])
      expect((await run(vi.data)).status).toBe('applied')
      const ikeja = await openBills(k.ikeja.id, [['Ikeja Fresh Produce Ltd', 'IFP-5521', '50000']])
      expect((await run(ikeja.data)).status).toBe('applied')
      for (const invoice of ['LLS-1187', 'CP-0934', 'IFP-5521']) {
        expect(await billNamed(invoice)).toMatchObject({
          status: 'approved',
          opening: true,
          journalId: null,
        })
      }
      // The ledger holds none of it yet.
      expect(await apOutside(k.hospitality.id)).toBe('500000.00')
      const rice = await openStock('vi', 'Rice (50kg bag)', '2', '50000')
      expect(rice.status).toBe(200)
    })

    it('refuses a trial balance whose accounts payable differs from the open bills', async () => {
      const short = await trialBalance(k.vi.id, [
        ['1110', '2000000', ''],
        ['1310', '150000', ''],
        ['2010', '', '400000'],
        ['3010', '', '1750000'],
      ])
      expect(short.data.problems[0]?.message).toMatch(
        /^Accounts payable is ₦400,000\.00 but the company's open bills in Vento come to ₦500,000\.00: ₦100,000\.00 apart\./,
      )
    })

    it('refuses a trial balance whose stock account carries less than the stores hold', async () => {
      const low = await trialBalance(k.vi.id, [
        ['1110', '2000000', ''],
        ['1310', '80000', ''],
        ['2010', '', '500000'],
        ['3010', '', '1580000'],
      ])
      expect(low.data.problems[0]?.message).toMatch(
        /^1310 .+ is ₦80,000\.00 but the stores already hold ₦100,000\.00 of opening stock\./,
      )
    })

    it('posts the trial balance carrying exactly the bills, and AP agrees with them', async () => {
      const job = await trialBalance(k.vi.id, [
        ['1110', '2000000', ''],
        ['1310', '150000', ''],
        ['2010', '', '500000'],
        ['3010', '', '1650000'],
      ])
      expect(job.data.counts.problems).toBe(0)
      expect((await run(job.data)).status).toBe('applied')
      expect(await apOutside(k.hospitality.id)).toBe('0.00')
      expect(await stockAt(k.hospitality.id, '1310')).toMatchObject({
        stores: '100000.00',
        ledger: '150000.00',
      })
    })

    it('posts a bill brought in after the trial balance once, against opening balance equity', async () => {
      const late = await openBills(k.vi.id, [['Eko Electrical Works Ltd', 'EEW-2290', '70000']])
      expect((await run(late.data)).status).toBe('applied')
      const bill = await billNamed('EEW-2290')
      expect(await linesOf(bill?.journalId)).toEqual([
        ['3030', '70000.00', '0.00'],
        ['2010', '0.00', '70000.00'],
      ])
      expect(await apOutside(k.hospitality.id)).toBe('0.00')
    })

    it('fills in opening stock up to the ledger and no further', async () => {
      const over = await openStock('vi', 'Vegetable oil (25L)', '1', '60000')
      expect(over.status).toBe(409)
      expect(over.data.data?.code).toBe('OPENING_OVER_LEDGER')
      expect(over.data.message).toMatch(/would hold ₦160,000\.00 on 1310 .+ ₦150,000\.00/)
      const fits = await openStock('vi', 'Vegetable oil (25L)', '1', '50000')
      expect(fits.status).toBe(200)
      expect(await stockAt(k.hospitality.id, '1310')).toMatchObject({
        stores: '150000.00',
        ledger: '150000.00',
      })
    })

    it('voiding an opening bill the trial balance holds posts its correction', async () => {
      const bill = await billNamed('CP-0934')
      const voided = await t.rpc<BillDetail & Coded>(k.owner.cookie, 'bills/void', {
        billId: bill?.id,
        reason: 'Paid on the old system before go-live',
      })
      expect(voided.status).toBe(200)
      const after = await billNamed('CP-0934')
      expect(await linesOf(after?.voidJournalId)).toEqual([
        ['2010', '150000.00', '0.00'],
        ['3030', '0.00', '150000.00'],
      ])
      expect(await apOutside(k.hospitality.id)).toBe('0.00')
    })
  })

  describe('the trial balance first, then bills and stock (Kora PH Ltd)', () => {
    it('refuses accounts payable with no open bills behind it', async () => {
      const job = await trialBalance(k.ph.id, [
        ['1110', '1000000', ''],
        ['2010', '', '300000'],
        ['3010', '', '700000'],
      ])
      expect(job.data.problems[0]?.message).toMatch(
        /^Accounts payable is ₦300,000\.00 but the company's open bills in Vento come to ₦0\.00/,
      )
    })

    it('then posts each later bill once, and its undo takes it out again', async () => {
      const job = await trialBalance(k.ph.id, [
        ['1110', '1000000', ''],
        ['1310', '80000', ''],
        ['3010', '', '1080000'],
      ])
      expect(job.data.counts.problems).toBe(0)
      expect((await run(job.data)).status).toBe('applied')
      const bills = await openBills(k.ph.id, [['Rivers Seafood Supply Ltd', 'RSS-7781', '120000']])
      expect((await run(bills.data)).status).toBe('applied')
      const bill = await billNamed('RSS-7781')
      expect(await linesOf(bill?.journalId)).toEqual([
        ['3030', '120000.00', '0.00'],
        ['2010', '0.00', '120000.00'],
      ])
      expect(await apOutside(k.phLtd.id)).toBe('0.00')
      const undone = await t.rpc<Job>(k.owner.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: bills.data.id,
        reason: 'Wrong hotel',
      })
      expect(undone.data.status).toBe('undone')
      // Its own journal reversed, line by line.
      const voided = await billNamed('RSS-7781')
      expect(await linesOf(voided?.voidJournalId)).toEqual([
        ['3030', '0.00', '120000.00'],
        ['2010', '120000.00', '0.00'],
      ])
      expect(await apOutside(k.phLtd.id)).toBe('0.00')
    })

    it('lets opening stock fill in what the trial balance carries, never more', async () => {
      const over = await openStock('ph', 'Semovita (10kg)', '10', '10000')
      expect(over.data.data?.code).toBe('OPENING_OVER_LEDGER')
      const fits = await openStock('ph', 'Semovita (10kg)', '8', '10000')
      expect(fits.status).toBe(200)
      expect(await stockAt(k.phLtd.id, '1310')).toMatchObject({
        stores: '80000.00',
        ledger: '80000.00',
      })
    })
  })

  it('says a stock account was already over the ledger, rather than blaming a new opening', async () => {
    // A journal takes ₦10,000.00 off Kora PH Ltd's 1310 (stores ₦80,000.00, ledger then ₦70,000.00).
    await post(t, k, k.phLtd.id, '2026-11-20', 'Food stock written down', [
      { account: '3010', debit: '10000' },
      { account: '1310', credit: '10000' },
    ])
    const more = await openStock('ph', 'Rice (50kg bag)', '1', '1000')
    expect(more.status).toBe(409)
    expect(more.data.data?.code).toBe('OPENING_OVER_LEDGER')
    expect(more.data.message).toMatch(
      /^The stores already hold ₦80,000\.00 on 1310 .+, more than the ledger's ₦70,000\.00, before this opening stock\./,
    )
  })

  // A void and the trial balance at the same moment (review): both take the company's ledger lock
  // before reading the bills, so either the trial balance counts the bill and the void posts the
  // correction, or the trial balance sees it void and is refused as changed since the preview.
  describe('a void racing the trial balance (a second group)', () => {
    let r: KoraPayables
    beforeAll(async () => {
      r = await koraPayables(t)
    })

    for (const at of ['vi', 'ph'] as const) {
      it(`keeps accounts payable equal to the open bills at ${at === 'vi' ? 'Kora Hospitality Ltd' : 'Kora PH Ltd'}`, async () => {
        const hotel = at === 'vi' ? r.vi.id : r.ph.id
        const entityId = at === 'vi' ? r.hospitality.id : r.phLtd.id
        const suffix = at.toUpperCase()
        const brought = await t.rpc<Job>(r.owner.cookie, 'dataImport/create', {
          propertyId: hotel,
          kind: 'suppliers',
          fileName: 'suppliers.csv',
          content: base64([
            'Name,WHT category,Open bill: invoice number,Bill date,Amount still to pay',
            `Race Linen ${suffix} Ltd,Supply of goods,RL-${suffix}-1,01/11/2026,300000`,
            `Race Produce ${suffix} Ltd,Supply of goods,RP-${suffix}-1,01/11/2026,200000`,
          ]),
        })
        const applied = await t.rpc<Job>(r.owner.cookie, 'dataImport/apply', {
          idempotencyKey: newId(),
          jobId: brought.data.id,
          skipProblems: false,
        })
        expect(applied.data.status).toBe('applied')
        const tb = await t.rpc<Job>(r.finance.cookie, 'dataImport/create', {
          propertyId: hotel,
          kind: 'ledger_opening_balances',
          asOf: '2026-11-15',
          fileName: 'tb.csv',
          content: base64([
            'Account number,Debit,Credit',
            '1110,2000000,',
            '2010,,500000',
            '3010,,1500000',
          ]),
        })
        expect(tb.data.counts.problems).toBe(0)
        const [bill] = await t.db
          .select()
          .from(bills)
          .where(eq(bills.supplierInvoiceNumber, `RP-${suffix}-1`))
        await Promise.all([
          t.rpc(r.owner.cookie, 'bills/void', { billId: bill?.id, reason: 'Paid before go-live' }),
          t.rpc(r.owner.cookie, 'dataImport/apply', {
            idempotencyKey: newId(),
            jobId: tb.data.id,
            skipProblems: false,
          }),
        ])
        expect((await billNamed(`RP-${suffix}-1`))?.status).toBe('void')
        const account = await payablesAccountOf(t.db, entityId)
        const ap = await payablesOutsideLedger(t.db, entityId, account ?? '')
        if (await openingJournalOf(t.db, entityId)) {
          // The trial balance counted the bill; its void posted the correction.
          expect(ap).toMatchObject({ owed: '300000.00', inLedger: '300000.00', outside: '0.00' })
        } else {
          // The void came first: the trial balance was refused and nothing is in 2010.
          expect(ap).toMatchObject({ owed: '300000.00', inLedger: '0.00' })
        }
      })
    }
  })
})
