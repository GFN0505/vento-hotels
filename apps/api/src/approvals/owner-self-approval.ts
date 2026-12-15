// Decision 0041 (spec: docs/specs/stage-5-owner-skips-approval.md): the owner's own actions never
// wait for a second person. Every approval kind asks `ownerSelfApproves` where it would otherwise
// ask someone else; when it answers true the action completes at once, its own audit event carries
// `selfApprovedMark`, and `recordSelfApproval` writes the line the owner's daily report lists.
// Only the `owner` role, from the auth context: a group admin, GM or finance still needs a second
// person. Nothing here skips a permission, a limit check that isn't about a second person, or a
// reason the action asks for.
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import type { Access } from '../tenancy/access.ts'

export const SELF_APPROVED_WORDS = 'self-approved by the owner'

// Spread into the action's own audit event (`after`).
export const selfApprovedMark = { selfApproved: true, approval: SELF_APPROVED_WORDS } as const

// True when this actor's action completes without a second person.
export function ownerSelfApproves(access: Pick<Access, 'role'>): boolean {
  return access.role === 'owner'
}

export type SelfApproval = {
  // The approval kind skipped: 'manual_journal', 'credit_note', 'bill', 'stock_count',
  // 'requisition', 'transfer_confirmation'; later kinds (payroll) add their own.
  kind: string
  // How the report names it: "Manual journal", "Credit note".
  kindLabel: string
  entityType: string
  entityId: string
  // "JE-KHL-26-11-0001", "KHL-CN-000001", "RQ-VIC-0001".
  reference: string | null
  amount: string | null
  // The hotel and its business date. A company-level action (a journal) has no hotel: it is listed
  // in the company's section of the report instead (`company`).
  hotel: { id: string; name: string; businessDate: string; live: boolean } | null
  company?: { id: string; name: string } | undefined
  reason?: string | null | undefined
}

// One event per self-approval, in the action's transaction. Call it only where the action really
// happened (not on a replay), so an idempotent retry never lists it twice.
export async function recordSelfApproval(
  tx: Pick<Database, 'insert'>,
  access: Access,
  approval: SelfApproval,
): Promise<void> {
  await recordAudit(tx, access, {
    action: 'approval.self_approved',
    entityType: approval.entityType,
    entityId: approval.entityId,
    propertyId: approval.hotel?.id ?? null,
    businessDate: approval.hotel?.businessDate ?? null,
    reason: approval.reason ?? null,
    after: {
      exception: 'owner_self_approved',
      ...(approval.hotel ? { liveProperty: approval.hotel.live } : {}),
      ...selfApprovedMark,
      kind: approval.kind,
      kindLabel: approval.kindLabel,
      reference: approval.reference,
      amount: approval.amount,
      hotelName: approval.hotel?.name ?? approval.company?.name ?? null,
      ...(approval.company
        ? { entityId: approval.company.id, companyName: approval.company.name }
        : {}),
    },
  })
}
