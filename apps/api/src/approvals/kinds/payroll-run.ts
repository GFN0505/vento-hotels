// Stage 5 brick 13's approval kind `payroll_run` (spec: "Permissions, limits and approvals"): every
// run sent for approval (unless the owner sends it) is asked of one approver with payroll.approve
// who covers every hotel of the company and neither prepared nor last changed it: finance first,
// then the owner. Asked by Send for approval in the same transaction, answered in the approver's
// inbox with their PIN; the run is checked again at the yes. It waits JOURNAL_APPROVAL_DAYS like a
// journal, then the run is a draft again.
import {
  dec,
  type FolioApprovalSubject,
  formatMoney,
  formatRateDate,
  monthLabel,
  type Permission,
  roleLabel,
  toAmount,
} from '@vento/shared'
import type { Database } from '../../db/client.ts'
import { runBinding } from '../../payroll/approve.ts'
import { findRun, requirePrepare } from '../../payroll/context.ts'
import { runChanged, runNotFound } from '../../payroll/errors.ts'
import type { Access } from '../../tenancy/access.ts'
import { journalExpiry } from './manual-journal.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

export const PAYROLL_RUN = {
  kind: 'payroll_run',
  permission: 'payroll.approve' satisfies Permission as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedPayrollRun = {
  kind: 'payroll_run'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: string | null
  order: 'credit'
  excluded: string | null
  companyHotelIds: string[]
  expiresAt: Date
}

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })

export async function evaluatePayrollRun(
  db: Reader,
  access: Access,
  target: { runId: string },
  context: Context,
): Promise<EvaluatedPayrollRun> {
  requirePrepare(access)
  const { run, company } = await findRun(db, access, target.runId)
  // Asked once per send, before the request is recorded on the run.
  if (run.status !== 'reviewed' || run.approvalId) throw runChanged()
  const first = company.hotels[0]
  if (!first) throw runNotFound()
  const employer = toAmount(dec(run.pensionEmployer).plus(run.nsitf).plus(run.itf))
  return {
    kind: 'payroll_run',
    permission: PAYROLL_RUN.permission,
    hotel: {
      id: first.id,
      name: first.name,
      businessDate: first.businessDate,
      timeZone: first.timeZone,
    },
    value: run.net,
    bindingHash: runBinding(run),
    subject: {
      folioAction: 'payroll_run',
      hotelName: company.name,
      guestName: `${monthLabel(run.month, false)} ${run.month.slice(0, 4)} payroll`,
      reservationNumber: `${run.headcount} staff`,
      roomNumber: null,
      folioLabel: `Dated ${formatRateDate(run.periodEnd, true)}`,
      amount: run.net,
      what: run.id,
      detail: `Gross ${naira(run.gross)} · PAYE ${naira(run.paye)} · pension ${naira(run.pension)} · NHF ${naira(run.nhf)} · employer costs ${naira(employer)}`,
      correction: false,
      reason: null,
      requesterName: access.userName,
      requesterRole: roleLabel(access.role).toLowerCase(),
      requesterLimit: null,
      deviceName: context.deviceName,
    },
    actionKey: run.id,
    requesterLimit: null,
    order: 'credit',
    excluded: run.preparedByMemberId,
    companyHotelIds: company.hotels.map((h) => h.id),
    expiresAt: journalExpiry(context.now),
  }
}
