// A run's remittances (spec: "Remittance schedules"). On approval, with the ledger on, each becomes a
// filed row on brick 8's Remittances page, to be marked paid there (Dr the payable, Cr the bank):
// PAYE per state of residence, pension per PFA (employee and employer parts), NHF, NSITF and ITF.
// Its amount is the run's, fixed at approval; it is never unfiled (the run never changes).
import { dec, newId, type PayrollRemittanceKind, type TaxFigures, toAmount } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { payrollRunLines } from '../db/schema/payroll.ts'
import { taxReturns } from '../db/schema/tax-returns.ts'
import type { Company } from '../ledger/context.ts'
import type { Access } from '../tenancy/access.ts'
import type { RunRow, Tx } from './context.ts'
import { payrollAccounts } from './ledger.ts'

export const NO_STATE = 'State not set'
export const NO_PFA = 'PFA not set'
// The authority as the remittance's scope where there is one per company.
export const SINGLE_SCOPE: Record<'nhf' | 'nsitf' | 'itf', string> = {
  nhf: 'FMBN',
  nsitf: 'NSITF',
  itf: 'ITF',
}

type LineRow = typeof payrollRunLines.$inferSelect

export type Remittance = { kind: PayrollRemittanceKind; scope: string; amount: string }

// Each remittance a run's lines owe, in page order, leaving out any of ₦0.00.
export function remittancesOf(lines: readonly LineRow[]): Remittance[] {
  const out = new Map<string, Remittance>()
  const add = (kind: PayrollRemittanceKind, scope: string, amount: string) => {
    const k = `${kind}|${scope}`
    const had = out.get(k)
    out.set(k, { kind, scope, amount: toAmount(dec(had?.amount ?? '0').plus(amount)) })
  }
  for (const l of lines) {
    add('paye', l.stateOfResidence ?? NO_STATE, l.paye)
    add('pension', l.pfa ?? NO_PFA, toAmount(dec(l.pension).plus(l.pensionEmployer)))
    add('nhf', SINGLE_SCOPE.nhf, l.nhf)
    add('nsitf', SINGLE_SCOPE.nsitf, l.nsitf)
    add('itf', SINGLE_SCOPE.itf, l.itf)
  }
  const order: PayrollRemittanceKind[] = ['paye', 'pension', 'nhf', 'nsitf', 'itf']
  return [...out.values()]
    .filter((r) => dec(r.amount).greaterThan(0))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.scope.localeCompare(b.scope))
}

const PAYABLE_KEY = {
  paye: 'paye',
  pension: 'pension',
  nhf: 'nhf',
  nsitf: 'nsitf',
  itf: 'itf',
} as const

export async function writeRemittanceRows(
  tx: Tx,
  access: Access,
  company: Company,
  run: RunRow,
): Promise<number> {
  const lines = await tx.select().from(payrollRunLines).where(eq(payrollRunLines.runId, run.id))
  const accounts = await payrollAccounts(tx, company.id)
  const rows = remittancesOf(lines).map((r) => {
    const figures: TaxFigures = {
      output: r.amount,
      input: null,
      net: r.amount,
      toPay: r.amount,
      check: null,
      preGoLive: false,
    }
    return {
      organizationId: access.organizationId,
      entityId: company.id,
      kind: r.kind,
      scope: r.scope,
      month: run.month,
      accountId: accounts.payable[PAYABLE_KEY[r.kind]].accountId,
      toPay: r.amount,
      figures,
      filedOn: company.latestDate,
      filedByMemberId: access.memberId,
      filedByName: access.userName,
      payrollRunId: run.id,
      idempotencyKey: newId(),
    }
  })
  if (rows.length) await tx.insert(taxReturns).values(rows)
  return rows.length
}
