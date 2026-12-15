import type { payslipEmails } from '../db/schema/payroll.ts'

// A payslip still queued 10 minutes after Mark as paid was lost (the process stopped before the
// job was queued): it reads as not sent, and Print payslips includes it.
export const STALE_SLIP_MS = 10 * 60 * 1000
export function slipStatus(
  slip: Pick<typeof payslipEmails.$inferSelect, 'status' | 'createdAt'>,
  now = Date.now(),
): 'queued' | 'sent' | 'failed' {
  if (slip.status === 'queued' && now - slip.createdAt.getTime() > STALE_SLIP_MS) return 'failed'
  return slip.status
}
