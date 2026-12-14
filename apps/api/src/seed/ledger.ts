// The demo's ledgers (spec: docs/specs/stage-5-chart-of-accounts.md, "Demo seed"), relative to the
// business date D (the demo goes live with the night audit of D−10, so its opening balances are as
// of D−11, each company's last day on the old system):
// - Kora Hospitality Ltd, Kora Hotels Abuja Ltd and Kora PH Ltd get the hotel chart, mapped by
//   default, and their opening balances through the ledger opening balances import (as Kunle). The
//   city ledger control agrees with the companies' city ledger opening balances (Acme ₦5,880,000.00
//   at Kora Hospitality Ltd; Halden ₦13,450,000.00 at Kora PH Ltd; none at Abuja); no deposits were
//   brought forward, so Guest deposits opens at nil.
// - The month before the opening month is locked by Kunle (October in the designs); the rest open.
// - Kunle drafts "Accrue {D's month} security contract ₦3,250,000.00" at Kora Hospitality Ltd and
//   sends it to Adaeze, who approves it from her inbox with her PIN.
// - Stage 5 brick 2: every closed business date posted by the backfill, Laundry left unmapped at
//   Kora Hospitality Ltd so Suspense shows.
// Every figure is made up. Written through the services, with their audit events.
import { addMonths, ledgerDateLabel, monthLabel, monthOf, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { ledgerAccounts, ledgerJournals, ledgerMappings } from '../db/schema/ledger.ts'
import { applyDataImport } from '../imports/data/apply.ts'
import { createDataImport } from '../imports/data/create.ts'
import { backfillLedger } from '../ledger/backfill.ts'
import { ensureChart } from '../ledger/chart.ts'
import { loadCompany } from '../ledger/context.ts'
import { draftJournal } from '../ledger/journals.ts'
import { lockMonth } from '../ledger/periods.ts'
import { submitJournal } from '../ledger/workflow.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

// The old systems' trial balances: [account, debit, credit]. Retained earnings balances each.
type Row = readonly [string, string, string]
export const OPENINGS: Record<'hospitality' | 'abuja' | 'ph', readonly Row[]> = {
  hospitality: [
    ['1010', '1250000.00', ''],
    ['1110', '48500000.00', ''],
    ['1220', '5880000.00', ''],
    ['1310', '2400000.00', ''],
    ['1320', '3100000.00', ''],
    ['1510', '850000000.00', ''],
    ['1520', '120000000.00', ''],
    ['1590', '', '96000000.00'],
    ['2010', '', '7450000.00'],
    ['2020', '', '2100000.00'],
    ['2320', '', '3280000.00'],
    ['3010', '', '500000000.00'],
    ['3020', '', '422300000.00'],
  ],
  abuja: [
    ['1010', '600000.00', ''],
    ['1110', '21750000.00', ''],
    ['1310', '1150000.00', ''],
    ['1320', '1400000.00', ''],
    ['1510', '420000000.00', ''],
    ['1520', '64000000.00', ''],
    ['1590', '', '38000000.00'],
    ['2010', '', '3900000.00'],
    ['2320', '', '1450000.00'],
    ['3010', '', '300000000.00'],
    ['3020', '', '165550000.00'],
  ],
  ph: [
    ['1010', '800000.00', ''],
    ['1110', '26300000.00', ''],
    ['1220', '13450000.00', ''],
    ['1310', '1300000.00', ''],
    ['1320', '1700000.00', ''],
    ['1510', '380000000.00', ''],
    ['1520', '58000000.00', ''],
    ['1590', '', '41000000.00'],
    ['2010', '', '4600000.00'],
    ['2320', '', '1950000.00'],
    ['3010', '', '250000000.00'],
    ['3020', '', '184000000.00'],
  ],
}

export const SECURITY_ACCRUAL = '3250000.00'

export type LedgerSeedContext = {
  businessDate: string
  // The day before go-live: the opening balances' as-of date.
  asOf: string
  companies: { hospitality: string; abuja: string; ph: string }
  // A hotel of each company, for the import (it runs from a hotel, for that hotel's company).
  hotels: { hospitality: string; abuja: string; ph: string }
  kunle: Access
  adaezeMemberId: string
}

const csvOf = (rows: readonly Row[]) =>
  Buffer.from(['Account number,Debit,Credit', ...rows.map((r) => r.join(','))].join('\n')).toString(
    'base64',
  )

export const securityMemo = (businessDate: string) =>
  `Accrue ${monthLabel(monthOf(businessDate), false)} security contract`

export async function seedLedger(tx: Tx, context: LedgerSeedContext): Promise<string[]> {
  const { kunle } = context
  for (const key of ['hospitality', 'abuja', 'ph'] as const) {
    const company = await loadCompany(db(tx), kunle, context.companies[key])
    await ensureChart(db(tx), kunle.organizationId, company)
    const job = await createDataImport(db(tx), kunle, undefined, {
      propertyId: context.hotels[key],
      kind: 'ledger_opening_balances',
      asOf: context.asOf,
      fileName: `${company.name} trial balance.csv`,
      content: csvOf(OPENINGS[key]),
    })
    if (job.counts.problems > 0) {
      const why = job.problems.map((p) => p.message).join('; ')
      throw new Error(`${company.name}'s opening balances don't load: ${why}`)
    }
    await applyDataImport(db(tx), kunle, {
      idempotencyKey: newId(),
      jobId: job.id,
      skipProblems: false,
    })
    // The month before the opening month was closed on the old system: locked here.
    await lockMonth(db(tx), kunle, {
      entityId: company.id,
      month: addMonths(monthOf(context.asOf), -1),
    })
  }

  const account = async (number: string) => {
    const [row] = await tx
      .select({ id: ledgerAccounts.id })
      .from(ledgerAccounts)
      .where(
        and(
          eq(ledgerAccounts.entityId, context.companies.hospitality),
          eq(ledgerAccounts.number, number),
        ),
      )
    if (!row) throw new Error(`The demo needs account ${number}`)
    return row.id
  }
  const memo = securityMemo(context.businessDate)
  const accrual = await draftJournal(db(tx), kunle, {
    entityId: context.companies.hospitality,
    idempotencyKey: newId(),
    date: context.businessDate,
    memo,
    lines: [
      {
        accountId: await account('6150'),
        propertyId: context.hotels.hospitality,
        department: 'admin',
        debit: SECURITY_ACCRUAL,
        credit: '',
        memo: 'Sentinel Guards, monthly contract',
      },
      {
        accountId: await account('2020'),
        propertyId: null,
        department: null,
        debit: '',
        credit: SECURITY_ACCRUAL,
        memo: null,
      },
    ],
  })
  await submitJournal(db(tx), kunle, {
    id: accrual.id,
    approverMemberId: context.adaezeMemberId,
    idempotencyKey: newId(),
  })
  const locked = monthLabel(addMonths(monthOf(context.asOf), -1))
  const posts = await seedLedgerPosts(tx, {
    organizationId: kunle.organizationId,
    hospitality: context.companies.hospitality,
  })
  return [
    ...posts,
    `Ledger (as Kunle): Finance › Ledger shows Kora Hospitality Ltd's opening balances at ${ledgerDateLabel(context.asOf)} and ${locked} locked under Months; Trial balance balances`,
    `Journal approval (as Adaeze): "${memo}" ₦3,250,000.00 from Kunle waits in the inbox; approve it with your PIN and it posts with its number`,
  ]
}

// Stage 5 brick 2 (spec: stage-5-ledger-posts.md, "Demo seed"): every closed business date since
// go-live posted to its company's ledger by the backfill, with Laundry at Kora Hospitality Ltd left
// unmapped (only the first time) so its charges wait in Suspense and the Ledger page shows the banner.
export async function seedLedgerPosts(
  tx: Tx,
  context: { organizationId: string; hospitality: string },
): Promise<string[]> {
  const [posted] = await tx
    .select({ id: ledgerJournals.id })
    .from(ledgerJournals)
    .where(
      and(
        eq(ledgerJournals.organizationId, context.organizationId),
        eq(ledgerJournals.source, 'night_audit'),
      ),
    )
    .limit(1)
  if (!posted) {
    await tx
      .delete(ledgerMappings)
      .where(
        and(
          eq(ledgerMappings.entityId, context.hospitality),
          eq(ledgerMappings.kind, 'charge_code'),
          eq(ledgerMappings.key, UNMAPPED_IN_DEMO),
        ),
      )
  }
  const done = await backfillLedger(
    db(tx),
    { organizationId: context.organizationId },
    { force: true },
  )
  return [
    `Ledger posts itself (as Kunle): Finance › Ledger › Journals has a Night audit journal per hotel for every closed date (${done.posted} posted now); Laundry isn't mapped at Kora Hospitality Ltd, so the Suspense banner shows above the tabs; Map opens Mapping filtered to it`,
    'P&L (as Tunde): Reports › P&L shows Kora Victoria Island only; as Kunle or Adaeze, Show › every hotel of the company',
  ]
}

// The charge code the demo leaves unmapped: Kora Victoria Island charges laundry most days.
export const UNMAPPED_IN_DEMO = 'laundry'
