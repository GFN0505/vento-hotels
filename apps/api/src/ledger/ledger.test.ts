// Stage 5 brick 1 (docs/specs/stage-5-chart-of-accounts.md, "Tests"): the seeded chart, account and
// mapping rules, journals through approval with gapless numbers, append-only posted journals and the
// database balance check, reversals, month locks, the opening balances import, the trial balance,
// the company exceptions, and who may see a company's ledger at all.
import {
  type DataImportJob,
  type JournalDetail,
  type JournalRow,
  type LedgerOverview,
  type MappingList,
  type MonthList,
  newId,
  type ReportView,
} from '@vento/shared'
import { and, count, eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { ledgerAccounts, ledgerJournals } from '../db/schema/ledger.ts'
import type { Page } from '../finance/testing.ts'
import { companyExceptionsOf } from '../owner-report/exceptions.ts'
import { createTestApp } from '../test/harness.ts'
import {
  accountsOf,
  approve,
  DAY,
  draft,
  type KoraLedger,
  koraLedger,
  PINS,
  post,
  submit,
} from './testing.ts'

const url = process.env.TEST_DATABASE_URL

type Coded = { message?: string; data?: { code?: string; month?: string } }

const csv = (rows: string[][]) =>
  Buffer.from(['Account number,Debit,Credit', ...rows.map((r) => r.join(','))].join('\n')).toString(
    'base64',
  )

describe.skipIf(!url)('the ledger', { timeout: 180_000 }, () => {
  const t = createTestApp(url ?? '', { max: 6 })
  afterAll(() => t.close())
  let k: KoraLedger
  let prefix = ''

  beforeAll(async () => {
    k = await koraLedger(t)
    const overview = await t.rpc<LedgerOverview>(k.finance.cookie, 'ledger/overview', {})
    prefix = overview.data.companies.find((c) => c.id === k.hospitality.id)?.prefix ?? ''
  })

  describe('who sees a company ledger', () => {
    it('lists the companies finance covers, each with the seeded chart, made once', async () => {
      const overview = await t.rpc<LedgerOverview>(k.finance.cookie, 'ledger/overview', {})
      expect(overview.status).toBe(200)
      expect(overview.data.companies.map((c) => c.name)).toEqual([
        'Kora Hospitality Ltd',
        'Kora PH Ltd',
      ])
      expect(overview.data.can).toEqual({ setup: true, post: true, lock: true, reopen: false })
      await t.rpc(k.finance.cookie, 'ledger/overview', {})
      const [made] = await t.db
        .select({ n: count() })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.entityId, k.hospitality.id))
      // 69 accounts, plus 3030 Opening balance equity and 6160 Cash over and short (Stage 5 brick 6)
      // and 2030 Goods received not invoiced (brick 10), and the payroll run's 2150 NSITF payable,
      // 2160 ITF payable, 2170 Net pay payable, 2180 Other payroll deductions and 6040 NSITF and
      // ITF (brick 13).
      expect(made?.n).toBe(77)
      const seeded = await auditFor(t, k.orgId, 'ledger_chart.seeded', k.hospitality.id)
      expect(seeded).toHaveLength(1)
    })

    it('refuses a finance member limited to one hotel of the company (Ikeja-only rule)', async () => {
      const overview = await t.rpc<LedgerOverview>(k.viFinance.cookie, 'ledger/overview', {})
      expect(overview.data.companies).toEqual([])
      const accounts = await t.rpc<Coded>(k.viFinance.cookie, 'ledger/accounts', {
        entityId: k.hospitality.id,
      })
      expect(accounts.status).toBe(403)
      expect(accounts.data.data?.code).toBe('COMPANY_ACCESS_REQUIRED')
    })

    it("answers another group's company as not found", async () => {
      const theirs = await t.rpc<Coded>(k.finance.cookie, 'ledger/accounts', {
        entityId: k.otherHotel.entityId,
      })
      expect(theirs.status).toBe(404)
      const outsider = await t.rpc<Coded>(k.other.cookie, 'ledger/accounts', {
        entityId: k.hospitality.id,
      })
      // The other group has finance off: the switch answers first.
      expect(outsider.status).toBe(403)
      expect(outsider.data.data?.code).toBe('FEATURE_OFF')
    })

    it('refuses the front desk, and every ledger call with finance off', async () => {
      const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'ledger/overview', {})
      expect(desk.status).toBe(403)
      const off = await t.rpc<Coded>(k.other.cookie, 'ledger/overview', {})
      expect(off.data.data?.code).toBe('FEATURE_OFF')
    })
  })

  describe('chart of accounts and mapping', () => {
    it('adds an account, refuses a taken number, and audits it', async () => {
      const made = await t.rpc<Coded & { id: string }>(k.finance.cookie, 'ledger/createAccount', {
        entityId: k.hospitality.id,
        number: '6420',
        name: 'Staff training',
        type: 'expense',
        department: 'admin',
      })
      expect(made.status).toBe(200)
      const again = await t.rpc<Coded>(k.finance.cookie, 'ledger/createAccount', {
        entityId: k.hospitality.id,
        number: '6420',
        name: 'Training again',
        type: 'expense',
        department: null,
      })
      expect(again.data.data?.code).toBe('ACCOUNT_NUMBER_TAKEN')
      expect(await auditFor(t, k.orgId, 'ledger_account.created', made.data.id)).toHaveLength(1)
    })

    it("keeps system accounts and mapped accounts, and GMs can't change the chart", async () => {
      const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
      const suspense = byNumber('2990')
      const archived = await t.rpc<Coded>(k.finance.cookie, 'ledger/archiveAccount', {
        id: suspense.id,
        version: suspense.version,
      })
      expect(archived.data.data?.code).toBe('ACCOUNT_SYSTEM')
      const rooms = byNumber('4010')
      expect(rooms.mapped).toBeGreaterThan(0)
      const mapped = await t.rpc<Coded>(k.finance.cookie, 'ledger/archiveAccount', {
        id: rooms.id,
        version: rooms.version,
      })
      expect(mapped.data.data?.code).toBe('ACCOUNT_MAPPED')
      const gm = await t.rpc<Coded>(k.gm.cookie, 'ledger/createAccount', {
        entityId: k.hospitality.id,
        number: '6430',
        name: 'Uniforms',
        type: 'expense',
        department: null,
      })
      expect(gm.status).toBe(403)
    })

    it('maps an item only to an account of the right type', async () => {
      const list = await t.rpc<MappingList>(k.finance.cookie, 'ledger/mappings', {
        entityId: k.hospitality.id,
      })
      const room = list.data.items.find((i) => i.kind === 'charge_code' && i.key === 'room_night')
      expect(room?.account?.number).toBe('4010')
      // One cash item per hotel of the company.
      expect(
        list.data.items.filter((i) => i.kind === 'payment_method' && i.label === 'Cash'),
      ).toHaveLength(2)
      const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
      const wrong = await t.rpc<Coded>(k.finance.cookie, 'ledger/setMapping', {
        entityId: k.hospitality.id,
        kind: 'charge_code',
        key: 'room_night',
        accountId: byNumber('1110').id,
      })
      expect(wrong.data.data?.code).toBe('MAPPING_TYPE')
      const right = await t.rpc<Coded>(k.finance.cookie, 'ledger/setMapping', {
        entityId: k.hospitality.id,
        kind: 'charge_code',
        key: 'minibar',
        accountId: byNumber('4910').id,
      })
      expect(right.status).toBe(200)
      expect((await auditFor(t, k.orgId, 'ledger_mapping.updated', k.hospitality.id)).length).toBe(
        1,
      )
    })
  })

  describe('journals', () => {
    it('drafts unbalanced, refuses to submit until it balances, and refuses own approval', async () => {
      const made = await draft(t, k.finance, k.hospitality.id, DAY, 'Accrue security', [
        { account: '6150', debit: '3250000' },
        { account: '2020', credit: '3200000' },
      ])
      expect(made.status).toBe(200)
      expect(made.data.totals.balanced).toBe(false)
      const early = await submit(t, k.finance, made.data.id, k.owner)
      expect(early.data.data?.code).toBe('JOURNAL_UNBALANCED')
      const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
      const fixed = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/updateJournal', {
        id: made.data.id,
        version: made.data.version,
        date: DAY,
        memo: 'Accrue November security contract',
        lines: [
          {
            accountId: byNumber('6150').id,
            propertyId: k.vi.id,
            department: 'admin',
            debit: '3250000',
            credit: '',
            memo: null,
          },
          {
            accountId: byNumber('2020').id,
            propertyId: null,
            department: null,
            debit: '',
            credit: '3250000',
            memo: null,
          },
        ],
      })
      expect(fixed.status).toBe(200)
      expect(fixed.data.totals).toMatchObject({ debit: '3250000.00', balanced: true })
      const own = await submit(t, k.finance, made.data.id, k.finance)
      expect(own.data.data?.code).toBe('SELF_APPROVAL')
      const approvers = await t.rpc<{ approvers: { name: string }[] }>(
        k.finance.cookie,
        'ledger/approvers',
        { entityId: k.hospitality.id },
      )
      expect(approvers.data.approvers.map((a) => a.name)).toEqual(['Adaeze Okafor'])
      // Tunde (GM, Victoria Island only) can't approve journals.
      const gm = await submit(t, k.finance, made.data.id, k.gm)
      expect(gm.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')
    })

    it('posts on approval with gapless numbers per company and month', async () => {
      const first = await post(t, k, k.hospitality.id, DAY, 'Prepaid insurance', [
        { account: '1260', debit: '1200000' },
        { account: '1110', credit: '1200000' },
      ])
      expect(first.status).toBe('posted')
      expect(first.number).toBe(`JE-${prefix}-26-11-0001`)
      expect(first.approverName).toBe('Adaeze Okafor')
      const second = await post(t, k, k.hospitality.id, '2026-11-20', 'Bank charges', [
        { account: '6130', debit: '15000' },
        { account: '1110', credit: '15000' },
      ])
      expect(second.number).toBe(`JE-${prefix}-26-11-0002`)
      const posted = await auditFor(t, k.orgId, 'journal.posted', first.id)
      expect(posted[0]?.after).toMatchObject({
        exception: 'manual_journal',
        draftedByName: 'Kunle Ade',
      })
    })

    it("the requester can't approve their own journal in the inbox", async () => {
      const made = await draft(t, k.finance, k.hospitality.id, DAY, 'Petty cash top-up', [
        { account: '1020', debit: '50000' },
        { account: '1010', credit: '50000' },
      ])
      const asked = await submit(t, k.finance, made.data.id, k.owner)
      expect(asked.data.status).toBe('pending_approval')
      const self = await approve(t, k.finance, asked.data.approval?.id ?? '', PINS.kunle)
      expect(self.status).toBe(403)
      // Declined: back to draft with the owner's words.
      const no = await t.rpc(k.owner.cookie, 'approvals/decline', {
        id: asked.data.approval?.id,
        comment: 'Attach the petty cash count first',
      })
      expect(no.status).toBe(200)
      const back = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
        id: made.data.id,
      })
      expect(back.data.status).toBe('draft')
      expect(back.data.rejected?.comment).toBe('Attach the petty cash count first')
    })

    it('never lets the drafter approve, even when someone else submits the journal', async () => {
      // Drafter A (the owner), submitter B (Kunle), approver A: refused when asked.
      const mine = await draft(t, k.owner, k.hospitality.id, DAY, 'Owner accrual', [
        { account: '6110', debit: '80000' },
        { account: '2020', credit: '80000' },
      ])
      expect(mine.status).toBe(200)
      const asked = await submit(t, k.finance, mine.data.id, k.owner)
      expect(asked.data.data?.code).toBe('SELF_APPROVAL')
      const list = await t.rpc<{ approvers: { name: string }[] }>(
        k.finance.cookie,
        'ledger/approvers',
        { entityId: k.hospitality.id, journalId: mine.data.id },
      )
      expect(list.data.approvers.map((a) => a.name)).not.toContain('Adaeze Okafor')
      // And under the journal's lock at approval: a request that names the drafter is refused.
      const kunles = await draft(t, k.finance, k.hospitality.id, DAY, 'Kunle accrual', [
        { account: '6110', debit: '90000' },
        { account: '2020', credit: '90000' },
      ])
      const waiting = await submit(t, k.finance, kunles.data.id, k.owner)
      expect(waiting.data.status).toBe('pending_approval')
      await t.db
        .update(ledgerJournals)
        .set({ draftedByMemberId: k.owner.memberId })
        .where(eq(ledgerJournals.id, kunles.data.id))
      const yes = await approve(t, k.owner, waiting.data.approval?.id ?? '', PINS.owner)
      expect(yes.status).toBe(403)
      const still = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
        id: kunles.data.id,
      })
      expect(still.data.status).toBe('pending_approval')
    })

    it('refuses to post a journal whose account was archived while it waited', async () => {
      const made = await t.rpc<Coded & { id: string; version: number }>(
        k.finance.cookie,
        'ledger/createAccount',
        {
          entityId: k.hospitality.id,
          number: '6480',
          name: 'Uniforms',
          type: 'expense',
          department: 'admin',
        },
      )
      const waiting = await submit(
        t,
        k.finance,
        (
          await draft(t, k.finance, k.hospitality.id, DAY, 'Uniforms accrual', [
            { account: '6480', debit: '70000' },
            { account: '2020', credit: '70000' },
          ])
        ).data.id,
        k.owner,
      )
      const gone = await t.rpc(k.finance.cookie, 'ledger/archiveAccount', {
        id: made.data.id,
        version: made.data.version,
      })
      expect(gone.status).toBe(200)
      const yes = await approve(t, k.owner, waiting.data.approval?.id ?? '', PINS.owner)
      expect(yes.data.data?.code).toBe('ACCOUNT_ARCHIVED')
    })

    it('replays a draft by its key only for the same company, and refuses the key elsewhere', async () => {
      const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
      const key = newId()
      const body = (entityId: string, accountIds: [string, string]) => ({
        entityId,
        idempotencyKey: key,
        date: DAY,
        memo: 'Keyed accrual',
        lines: [
          {
            accountId: accountIds[0],
            propertyId: null,
            department: null,
            debit: '1000',
            credit: '',
            memo: null,
          },
          {
            accountId: accountIds[1],
            propertyId: null,
            department: null,
            debit: '',
            credit: '1000',
            memo: null,
          },
        ],
      })
      const first = await t.rpc<JournalDetail>(
        k.finance.cookie,
        'ledger/draftJournal',
        body(k.hospitality.id, [byNumber('6110').id, byNumber('2020').id]),
      )
      const again = await t.rpc<JournalDetail>(
        k.finance.cookie,
        'ledger/draftJournal',
        body(k.hospitality.id, [byNumber('6110').id, byNumber('2020').id]),
      )
      expect(again.data.id).toBe(first.data.id)
      const ph = await accountsOf(t, k.finance, k.phLtd.id)
      const elsewhere = await t.rpc<Coded>(
        k.finance.cookie,
        'ledger/draftJournal',
        body(k.phLtd.id, [ph.byNumber('6110').id, ph.byNumber('2020').id]),
      )
      expect(elsewhere.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    })

    it('keeps posted journals append-only in the database, and balanced by a database check', async () => {
      const [posted] = await t.db
        .select()
        .from(ledgerJournals)
        .where(
          and(eq(ledgerJournals.entityId, k.hospitality.id), eq(ledgerJournals.status, 'posted')),
        )
      if (!posted) throw new Error('no posted journal')
      await expect(
        t.db.execute(sql`update ledger_journals set memo = 'changed' where id = ${posted.id}`),
      ).rejects.toMatchObject({ cause: { code: '23001' } })
      await expect(
        t.db.execute(sql`delete from ledger_journal_lines where journal_id = ${posted.id}`),
      ).rejects.toMatchObject({ cause: { code: '23001' } })
      await expect(
        t.db.execute(sql`delete from ledger_journals where id = ${posted.id}`),
      ).rejects.toMatchObject({ cause: { code: '23001' } })
      // A draft whose lines don't balance can't be marked posted, even with matching totals.
      const { byNumber } = await accountsOf(t, k.finance, k.hospitality.id)
      const id = newId()
      await t.db.execute(sql`
        insert into ledger_journals (id, organization_id, entity_id, date, source, memo, total_debit, total_credit, drafted_by_name, idempotency_key)
        values (${id}, ${k.orgId}, ${k.hospitality.id}, ${DAY}, 'manual', 'Bad', 100, 100, 'Test', ${newId()})
      `)
      await t.db.execute(sql`
        insert into ledger_journal_lines (id, organization_id, entity_id, journal_id, line_no, account_id, debit, credit)
        values (${newId()}, ${k.orgId}, ${k.hospitality.id}, ${id}, 1, ${byNumber('1010').id}, 100, 0),
               (${newId()}, ${k.orgId}, ${k.hospitality.id}, ${id}, 2, ${byNumber('1020').id}, 0, 90)
      `)
      await expect(
        t.db.execute(
          sql`update ledger_journals set status = 'posted', number = 'JE-X', posted_at = now() where id = ${id}`,
        ),
      ).rejects.toMatchObject({ cause: { code: '23514' } })
      await t.db.execute(sql`update ledger_journals set status = 'discarded' where id = ${id}`)
    })

    it('reverses a posted journal once, with a reason and an approval', async () => {
      const original = await post(t, k, k.hospitality.id, DAY, 'Wrong supplier accrual', [
        { account: '6150', debit: '80000' },
        { account: '2020', credit: '80000' },
      ])
      const noReason = await t.rpc<Coded>(k.finance.cookie, 'ledger/reverseJournal', {
        id: original.id,
        date: DAY,
        reason: '',
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(noReason.status).toBe(400)
      const reversal = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/reverseJournal', {
        id: original.id,
        date: DAY,
        reason: 'Accrued to the wrong supplier',
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(reversal.status).toBe(200)
      expect(reversal.data.status).toBe('pending_approval')
      expect(reversal.data.lines[0]).toMatchObject({ accountNumber: '6150', credit: '80000.00' })
      await approve(t, k.owner, reversal.data.approval?.id ?? '', PINS.owner)
      const after = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
        id: original.id,
      })
      expect(after.data.reversedBy?.number).toMatch(new RegExp(`^JE-${prefix}-26-11-`))
      const twice = await t.rpc<Coded>(k.finance.cookie, 'ledger/reverseJournal', {
        id: original.id,
        date: DAY,
        reason: 'Again',
        approverMemberId: k.owner.memberId,
        idempotencyKey: newId(),
      })
      expect(twice.data.data?.code).toBe('JOURNAL_ALREADY_REVERSED')
      expect((await auditFor(t, k.orgId, 'journal.reversed', original.id))[0]?.reason).toBe(
        'Accrued to the wrong supplier',
      )
    })

    it('lists journals without other companies or groups', async () => {
      const page = await t.rpc<Page<JournalRow>>(k.finance.cookie, 'ledger/journals', {
        entityId: k.phLtd.id,
      })
      expect(page.data.items).toEqual([])
      const theirs = await t.rpc<Coded>(k.other.cookie, 'ledger/journal', {
        id: (await t.db.select({ id: ledgerJournals.id }).from(ledgerJournals).limit(1))[0]?.id,
      })
      expect(theirs.status).toBe(403)
    })
  })

  describe('the opening balances import', () => {
    const create = (rows: string[][], asOf = '2026-11-15') =>
      t.rpc<DataImportJob & Coded>(k.finance.cookie, 'dataImport/create', {
        propertyId: k.ph.id,
        kind: 'ledger_opening_balances',
        asOf,
        fileName: 'tb.csv',
        content: csv(rows),
      })

    it('refuses a file that does not balance, or whose controls disagree', async () => {
      const unbalanced = await create([
        ['1110', '1000000', ''],
        ['3010', '', '900000'],
      ])
      expect(unbalanced.status).toBe(200)
      expect(unbalanced.data.problems[0]?.message).toMatch(/differ by ₦100,000\.00/)
      const control = await create([
        ['1220', '500000', ''],
        ['3010', '', '500000'],
      ])
      expect(control.data.problems[0]?.message).toMatch(/City ledger control is ₦500,000\.00/)
      const skip = await t.rpc<Coded>(k.finance.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: control.data.id,
        skipProblems: true,
      })
      expect(skip.status).toBe(409)
    })

    it('posts one opening journal, refuses a second, and undo reverses it', async () => {
      const job = await create([
        ['1110', '25000000', ''],
        ['1510', '40000000', ''],
        ['3010', '', '65000000'],
      ])
      expect(job.data.counts.problems).toBe(0)
      const applied = await t.rpc<DataImportJob>(k.finance.cookie, 'dataImport/apply', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        skipProblems: false,
      })
      expect(applied.data.status).toBe('applied')
      const [opening] = await t.db
        .select()
        .from(ledgerJournals)
        .where(and(eq(ledgerJournals.entityId, k.phLtd.id), eq(ledgerJournals.source, 'opening')))
      expect(opening).toMatchObject({
        status: 'posted',
        totalDebit: '65000000.00',
        date: '2026-11-15',
      })
      expect(await auditFor(t, k.orgId, 'ledger_opening.imported', opening?.id)).toHaveLength(1)
      const second = await create([
        ['1110', '1', ''],
        ['3010', '', '1'],
      ])
      expect(second.data.problems[0]?.message).toMatch(
        /^Already loaded: Kora PH Ltd has opening balances \(JE-/,
      )
      const undone = await t.rpc<DataImportJob>(k.finance.cookie, 'dataImport/undo', {
        idempotencyKey: newId(),
        jobId: job.data.id,
        reason: 'Wrong as-of date',
      })
      expect(undone.data.status).toBe('undone')
      const [reversal] = await t.db
        .select()
        .from(ledgerJournals)
        .where(eq(ledgerJournals.reversesId, opening?.id ?? ''))
      expect(reversal).toMatchObject({ status: 'posted', source: 'reversal' })
      expect(await auditFor(t, k.orgId, 'ledger_opening.undone', opening?.id)).toHaveLength(1)
    })

    it('is behind finance and ledger.setup', async () => {
      const gm = await t.rpc<Coded>(k.gm.cookie, 'dataImport/create', {
        propertyId: k.vi.id,
        kind: 'ledger_opening_balances',
        asOf: '2026-11-15',
        fileName: 'tb.csv',
        content: csv([
          ['1110', '1', ''],
          ['3010', '', '1'],
        ]),
      })
      expect(gm.status).toBe(403)
    })
  })

  describe('months and the trial balance', () => {
    it("rolls last year's profit into retained earnings in the trial balance", async () => {
      await post(t, k, k.phLtd.id, '2025-12-31', 'Security for December 2025', [
        { account: '6150', debit: '1000000' },
        { account: '1110', credit: '1000000' },
      ])
      await post(t, k, k.phLtd.id, DAY, 'Security for November', [
        { account: '6150', debit: '400000' },
        { account: '1110', credit: '400000' },
      ])
      const tb = await t.rpc<ReportView>(k.finance.cookie, 'reports/get', {
        report: 'trial_balance',
        propertyId: k.ph.id,
        date: DAY,
      })
      expect(tb.status).toBe(200)
      expect(tb.data.from).toBe('2026-11-01')
      const all = tb.data.tables.flatMap((x) => x.rows)
      const line = (n: string) => all.find((r) => r.cells.account?.startsWith(n))?.cells
      expect(line('3020')).toMatchObject({ opening: '1000000.00', closing: '1000000.00' })
      expect(line('6150')).toMatchObject({
        opening: '0.00',
        debits: '400000.00',
        closing: '400000.00',
      })
      expect(line('1110')).toMatchObject({ opening: '-1000000.00', closing: '-1400000.00' })
      const difference = tb.data.figures.find((f) => f.label === 'Difference')
      expect(difference?.value).toBe('0.00')
      const desk = await t.rpc<Coded>(k.frontDesk.cookie, 'reports/get', {
        report: 'trial_balance',
        propertyId: k.vi.id,
        date: DAY,
      })
      expect(desk.status).toBe(403)
    })

    it('locks in order, refuses journals in a locked month, and only the owner reopens', async () => {
      const future = await t.rpc<Coded>(k.finance.cookie, 'ledger/lockMonth', {
        entityId: k.hospitality.id,
        month: '2026-12',
      })
      expect(future.data.data?.code).toBe('MONTH_FUTURE')
      const october = await t.rpc<Coded>(k.finance.cookie, 'ledger/lockMonth', {
        entityId: k.hospitality.id,
        month: '2026-10',
      })
      expect(october.status).toBe(200)
      const late = await draft(t, k.finance, k.hospitality.id, '2026-10-31', 'Late accrual', [
        { account: '6150', debit: '1' },
        { account: '2020', credit: '1' },
      ])
      expect(late.data.data?.code).toBe('MONTH_LOCKED')
      expect(late.data.message).toBe('October 2026 is locked. Ask the owner to reopen it.')
      // A journal waiting for approval holds November open.
      const waiting = await draft(t, k.finance, k.hospitality.id, DAY, 'Waiting accrual', [
        { account: '6150', debit: '10' },
        { account: '2020', credit: '10' },
      ])
      await submit(t, k.finance, waiting.data.id, k.owner)
      const november = await t.rpc<Coded>(k.finance.cookie, 'ledger/lockMonth', {
        entityId: k.hospitality.id,
        month: '2026-11',
      })
      expect(november.data.data?.code).toBe('MONTH_PENDING')
      const byFinance = await t.rpc<Coded>(k.finance.cookie, 'ledger/reopenMonth', {
        entityId: k.hospitality.id,
        month: '2026-10',
        reason: 'Late invoice',
      })
      expect(byFinance.data.data?.code).toBe('OWNER_ONLY')
      const reopened = await t.rpc<Coded>(k.owner.cookie, 'ledger/reopenMonth', {
        entityId: k.hospitality.id,
        month: '2026-10',
        reason: 'Late supplier invoice for October',
      })
      expect(reopened.status).toBe(200)
      const months = await t.rpc<MonthList>(k.finance.cookie, 'ledger/months', {
        entityId: k.hospitality.id,
      })
      expect(months.data.items.find((m) => m.month === '2026-10')).toMatchObject({
        status: 'open',
        reopenedByName: 'Adaeze Okafor',
      })
      const [event] = await t.db
        .select()
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, k.orgId), eq(auditEvents.action, 'period.reopened')),
        )
      expect(event?.after).toMatchObject({ exception: 'period_reopened', month: '2026-10' })
      expect(event?.reason).toBe('Late supplier invoice for October')
    })

    it("lists the company's exceptions for the owner's report, once each, with names", async () => {
      const groups = await companyExceptionsOf(t.db, k.orgId, k.hospitality.id, {
        after: null,
        upTo: new Date(),
      })
      const journals = groups.find((g) => g.type === 'manual_journal')
      expect(journals?.items.length).toBeGreaterThanOrEqual(4)
      expect(new Set(journals?.items.map((i) => i.id)).size).toBe(journals?.items.length)
      expect(journals?.items[0]).toMatchObject({ by: 'Kunle Ade', approvedBy: 'Adaeze Okafor' })
      const reopened = groups.find((g) => g.type === 'period_reopened')
      expect(reopened?.items).toHaveLength(1)
      expect(reopened?.items[0]).toMatchObject({
        by: 'Adaeze Okafor',
        reason: 'Late supplier invoice for October',
      })
      const other = await companyExceptionsOf(t.db, k.orgId, k.phLtd.id, {
        after: null,
        upTo: new Date(),
      })
      expect(other.find((g) => g.type === 'period_reopened')).toBeUndefined()
    })
  })
})
