// Stage 5 brick 3's approval kind `credit_note` (spec: "Credit notes", plan ⚑ 9): every credit note
// needs a yes from finance or the owner who didn't draft it, at the invoice's hotel; no amount limit.
// Asked when it is drafted (Submit for approval), answered in the approver's inbox with their PIN;
// the yes numbers and posts it in the approver's transaction (city-ledger/credit-notes.ts). It waits
// JOURNAL_APPROVAL_DAYS like a journal, not a desk's 30 minutes or business date.
import { type FolioApprovalSubject, type Permission, roleLabel, toAmount } from '@vento/shared'
import { eq } from 'drizzle-orm'
import {
  creditNoteBinding,
  creditNoteLinesInWords,
  loadCreditNote,
  requireCreditNote,
} from '../../city-ledger/credit-notes.ts'
import { creditNoteNotFound, creditNoteNotPending } from '../../city-ledger/errors.ts'
import type { Database } from '../../db/client.ts'
import { cityLedgerInvoices } from '../../db/schema/city-ledger.ts'
import { corporateAccounts } from '../../db/schema/corporate.ts'
import { properties } from '../../db/schema/tenancy.ts'
import type { Access } from '../../tenancy/access.ts'
import { journalExpiry } from './manual-journal.ts'

type Reader = Pick<Database, 'select' | 'execute'>
type Context = { now: Date; deviceName: string | null }

// Finance, group admins and the owner post to the ledger; a GM drafts but never approves.
export const CREDIT_NOTE = {
  kind: 'credit_note',
  permission: 'journal.post' as Permission,
  valueKind: 'amount_ngn',
} as const

export type EvaluatedCreditNote = {
  kind: 'credit_note'
  permission: Permission
  hotel: { id: string; name: string; businessDate: string; timeZone: string }
  value: string
  bindingHash: string
  subject: FolioApprovalSubject
  actionKey: string
  requesterLimit: null
  order: 'credit'
  excluded: string
  expiresAt: Date
}

export async function evaluateCreditNote(
  db: Reader,
  access: Access,
  target: { creditNoteId: string },
  context: Context,
): Promise<EvaluatedCreditNote> {
  requireCreditNote(access)
  const note = await loadCreditNote(db, access, target.creditNoteId)
  if (!(access.allProperties || access.propertyIds.includes(note.propertyId))) {
    throw creditNoteNotFound()
  }
  // Asked once, when drafted: a credit note whose request ran out is withdrawn and drafted again.
  if (note.status !== 'pending' || note.approvalId) throw creditNoteNotPending(note.status)
  const [about] = await db
    .select({
      invoiceNumber: cityLedgerInvoices.numberText,
      accountName: corporateAccounts.name,
      hotelId: properties.id,
      hotelName: properties.name,
      businessDate: properties.businessDate,
      timeZone: properties.timeZone,
    })
    .from(cityLedgerInvoices)
    .innerJoin(corporateAccounts, eq(corporateAccounts.id, cityLedgerInvoices.accountId))
    .innerJoin(properties, eq(properties.id, note.propertyId))
    .where(eq(cityLedgerInvoices.id, note.invoiceId))
  if (!about) throw creditNoteNotFound()
  const amount = toAmount(note.amount)
  return {
    kind: 'credit_note',
    permission: CREDIT_NOTE.permission,
    hotel: {
      id: about.hotelId,
      name: about.hotelName,
      businessDate: about.businessDate,
      timeZone: about.timeZone,
    },
    value: amount,
    bindingHash: creditNoteBinding(note),
    subject: {
      folioAction: 'credit_note',
      hotelName: about.hotelName,
      guestName: about.accountName,
      reservationNumber: about.invoiceNumber,
      roomNumber: null,
      folioLabel: 'Credit note',
      amount,
      what: note.reason,
      detail: creditNoteLinesInWords(note.lines as never),
      correction: false,
      reason: note.reason,
      requesterName: access.userName,
      requesterRole: roleLabel(access.role).toLowerCase(),
      requesterLimit: null,
      deviceName: context.deviceName,
    },
    actionKey: note.id,
    requesterLimit: null,
    order: 'credit',
    excluded: note.draftedByMemberId,
    expiresAt: journalExpiry(context.now),
  }
}
