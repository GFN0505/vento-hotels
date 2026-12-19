// A run in the ledger (spec: "Behind the scenes"). On approval, one journal dated the month's last
// day: Dr salaries and wages (gross and additions), employer pension, NSITF and ITF by hotel and
// department (someone at several hotels split equally, the remainder to the first); Cr PAYE, pension
// (both parts), NHF, NSITF, ITF, other deductions and net pay payable. On Mark as paid: Dr net pay
// payable, Cr the bank, for the net on the bank schedule. An unmapped or archived account goes to
// Suspense, as night audit does. Posted only while the finance switch is on, like requisitions.
// Brick 15: the service charge shared is not a salary cost: it is paid out of each hotel's service
// charge payable (Dr service charge payable, by hotel), and its PAYE and net are credited like pay.
import {
  type Decimal,
  dec,
  type LedgerDepartment,
  monthLabel,
  PAYROLL_COST_KEYS,
  PAYROLL_COST_LABELS,
  PAYROLL_PAYABLE_KEYS,
  PAYROLL_PAYABLE_LABELS,
  type PayrollCostKey,
  type PayrollPayableKey,
  toAmount,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { ledgerAccounts, ledgerMappings } from '../db/schema/ledger.ts'
import { payrollRunLines } from '../db/schema/payroll.ts'
import { ensureChart } from '../ledger/chart.ts'
import type { Company } from '../ledger/context.ts'
import type { CleanLine } from '../ledger/journals.ts'
import { type Posted, postDocument } from '../payables/post.ts'
import type { Access } from '../tenancy/access.ts'
import { splitByHotel } from './calc.ts'
import type { RunRow, Tx } from './context.ts'
import { serviceChargeAccounts } from './service-charge.ts'

type Target = { accountId: string; mapped: boolean }
type Line = CleanLine & {
  unmappedKind: 'payroll_cost' | 'payroll_payable' | 'tax' | null
  unmappedKey: string | null
}

export type PayrollAccounts = {
  cost: Record<PayrollCostKey, Target>
  payable: Record<PayrollPayableKey, Target>
  suspenseId: string
}

export async function payrollAccounts(
  tx: Pick<Tx, 'select'>,
  entityId: string,
): Promise<PayrollAccounts> {
  const rows = await tx
    .select({ kind: ledgerMappings.kind, key: ledgerMappings.key, id: ledgerAccounts.id })
    .from(ledgerMappings)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerMappings.accountId))
    .where(
      and(
        eq(ledgerMappings.entityId, entityId),
        inArray(ledgerMappings.kind, ['payroll_cost', 'payroll_payable']),
        isNull(ledgerAccounts.archivedAt),
      ),
    )
  const [suspense] = await tx
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.entityId, entityId), eq(ledgerAccounts.role, 'suspense')))
  if (!suspense) throw new Error('A seeded chart always has Suspense')
  const find = (kind: 'payroll_cost' | 'payroll_payable', key: string): Target => {
    const found = rows.find((r) => r.kind === kind && r.key === key)
    return found ? { accountId: found.id, mapped: true } : { accountId: suspense.id, mapped: false }
  }
  return {
    cost: Object.fromEntries(PAYROLL_COST_KEYS.map((k) => [k, find('payroll_cost', k)])) as Record<
      PayrollCostKey,
      Target
    >,
    payable: Object.fromEntries(
      PAYROLL_PAYABLE_KEYS.map((k) => [k, find('payroll_payable', k)]),
    ) as Record<PayrollPayableKey, Target>,
    suspenseId: suspense.id,
  }
}

function costLine(
  target: Target,
  key: PayrollCostKey,
  propertyId: string,
  department: LedgerDepartment,
  amount: string,
): Line {
  return {
    accountId: target.accountId,
    propertyId,
    department,
    debit: amount,
    credit: '0.00',
    memo: target.mapped ? null : `Not mapped: Payroll costs · ${PAYROLL_COST_LABELS[key]}`,
    unmappedKind: target.mapped ? null : 'payroll_cost',
    unmappedKey: target.mapped ? null : key,
  }
}

function payableLine(
  target: Target,
  key: PayrollPayableKey,
  side: 'debit' | 'credit',
  amount: string,
): Line {
  return {
    accountId: target.accountId,
    propertyId: null,
    department: null,
    debit: side === 'debit' ? amount : '0.00',
    credit: side === 'credit' ? amount : '0.00',
    memo: target.mapped ? null : `Not mapped: Payroll payables · ${PAYROLL_PAYABLE_LABELS[key]}`,
    unmappedKind: target.mapped ? null : 'payroll_payable',
    unmappedKey: target.mapped ? null : key,
  }
}

// The approval journal's lines: costs summed per account, hotel and department; payables per key.
export async function runJournalLines(
  tx: Tx,
  run: RunRow,
  accounts: PayrollAccounts,
): Promise<Line[]> {
  const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  const costs = new Map<
    string,
    { key: PayrollCostKey; hotel: string; dept: LedgerDepartment; amount: Decimal }
  >()
  const add = (key: PayrollCostKey, hotel: string, dept: LedgerDepartment, amount: string) => {
    const k = `${key}|${hotel}|${dept}`
    const had = costs.get(k)
    costs.set(k, { key, hotel, dept, amount: (had?.amount ?? dec('0')).plus(amount) })
  }
  const shared = new Map<string, Decimal>()
  for (const l of lines) {
    if (l.serviceChargePropertyId && dec(l.serviceChargeShare).greaterThan(0)) {
      const was = shared.get(l.serviceChargePropertyId) ?? dec('0')
      shared.set(l.serviceChargePropertyId, was.plus(l.serviceChargeShare))
    }
    const pay: [PayrollCostKey, string][] = [
      ['salaries', toAmount(dec(l.gross).plus(l.additions).minus(l.serviceChargeShare))],
      ['pension_employer', l.pensionEmployer],
      ['nsitf', l.nsitf],
      ['itf', l.itf],
    ]
    for (const [key, amount] of pay) {
      for (const [hotel, share] of splitByHotel(amount, l.hotelIds))
        add(key, hotel, l.department, share)
    }
  }
  const sum = (pick: (l: (typeof lines)[number]) => string) =>
    toAmount(lines.reduce((t, l) => t.plus(pick(l)), dec('0')))
  const p = accounts.payable
  const pools = shared.size ? await serviceChargeAccounts(tx, run, accounts.suspenseId) : new Map()
  const fromPools: Line[] = [...shared.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([hotel, amount]) => {
      const target = pools.get(hotel)
      const mapped = target?.mapped ?? false
      return {
        accountId: target?.accountId ?? accounts.suspenseId,
        propertyId: hotel,
        department: null,
        debit: toAmount(amount),
        credit: '0.00',
        memo: mapped ? 'Service charge shared' : 'Not mapped: Taxes · Service charge',
        unmappedKind: mapped || !target ? null : 'tax',
        unmappedKey: mapped || !target ? null : target.taxId,
      }
    })
  return [
    ...[...costs.values()]
      .sort((a, b) => `${a.key}${a.hotel}${a.dept}`.localeCompare(`${b.key}${b.hotel}${b.dept}`))
      .map((c) => costLine(accounts.cost[c.key], c.key, c.hotel, c.dept, toAmount(c.amount))),
    ...fromPools,
    payableLine(
      p.paye,
      'paye',
      'credit',
      sum((l) => l.paye),
    ),
    payableLine(
      p.pension,
      'pension',
      'credit',
      sum((l) => toAmount(dec(l.pension).plus(l.pensionEmployer))),
    ),
    payableLine(
      p.nhf,
      'nhf',
      'credit',
      sum((l) => l.nhf),
    ),
    payableLine(
      p.nsitf,
      'nsitf',
      'credit',
      sum((l) => l.nsitf),
    ),
    payableLine(
      p.itf,
      'itf',
      'credit',
      sum((l) => l.itf),
    ),
    payableLine(
      p.other_deductions,
      'other_deductions',
      'credit',
      sum((l) => l.otherDeductions),
    ),
    payableLine(
      p.net_pay,
      'net_pay',
      'credit',
      sum((l) => l.net),
    ),
  ]
}

export async function postRunJournal(
  tx: Tx,
  access: Access,
  company: Company,
  run: RunRow,
  key: string,
): Promise<Posted | null> {
  if (!access.features.includes('finance')) return null
  await ensureChart(tx, access.organizationId, company)
  const accounts = await payrollAccounts(tx, company.id)
  return postDocument(tx, access, company, {
    date: run.periodEnd,
    source: 'payroll',
    memo: `Payroll ${monthLabel(run.month, false)} ${run.month.slice(0, 4)} · ${run.headcount} staff`,
    lines: await runJournalLines(tx, run, accounts),
    idempotencyKey: key,
    ahead: true,
  })
}

export async function postPaidJournal(
  tx: Tx,
  access: Access,
  company: Company,
  run: RunRow,
  paid: {
    date: string
    amount: string
    bankLedgerAccountId: string
    bankLabel: string
    key: string
  },
): Promise<Posted | null> {
  // The caller posts it only when the run's approval journal was posted (run.journalId).
  const accounts = await payrollAccounts(tx, company.id)
  return postDocument(tx, access, company, {
    date: paid.date,
    source: 'payroll_payment',
    memo: `Salaries ${monthLabel(run.month, false)} ${run.month.slice(0, 4)} · ${paid.bankLabel}`,
    lines: [
      payableLine(accounts.payable.net_pay, 'net_pay', 'debit', paid.amount),
      {
        accountId: paid.bankLedgerAccountId,
        propertyId: null,
        department: null,
        debit: '0.00',
        credit: paid.amount,
        memo: null,
      },
    ],
    idempotencyKey: paid.key,
  })
}
