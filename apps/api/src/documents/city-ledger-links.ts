// documents.invoiceLink and documents.statementLink: a print of an invoice (original, then "REPRINT ·
// copy n") or a statement, each an audit event, answered with a 5-minute signed link the browser
// opens; the PDF is rendered when the link is opened (routes in app.ts). The invoice renders from its
// frozen snapshot with the copy and void status of that print, never recomputed; the statement is
// built from the ledger as the link is opened. Prints are facts, not exceptions (spec "Leakage").
import { ORPCError } from '@orpc/server'
import {
  CITY_LEDGER_READERS,
  creditNoteDataSchema,
  FOLIO_READERS,
  type InvoiceData,
  invoiceDataSchema,
  type StatementInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { cityLedgerInvoices, creditNotes } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { auditEvents } from '../db/schema/governance.ts'
import { properties } from '../db/schema/tenancy.ts'
import type { Reader } from '../folios/context.ts'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { renderCreditNote } from './credit-note.ts'
import {
  invoiceNotFound,
  invoiceReadOnly,
  openingBalanceNotPrintable,
  printingOff,
  statementAccessRequired,
  statementReadOnly,
} from './errors.ts'
import { renderInvoice } from './invoice.ts'
import {
  creditNoteLinkFor,
  invoiceLinkFor,
  readCreditNoteToken,
  readInvoiceToken,
  readStatementToken,
  statementLinkFor,
} from './ledger-link.ts'
import { renderStatement } from './statement.ts'
import { statementCompany, statementData } from './statement-data.ts'

type Deps = { db: Database; cardSecret?: string | undefined }

const reads = (access: Access, permissions: readonly Parameters<typeof can>[1][]) =>
  permissions.some((permission) => can(access, permission))

const inAccess = (access: Access, propertyId: string) =>
  access.allProperties || access.propertyIds.includes(propertyId)

async function businessDateOf(db: Reader, propertyId: string): Promise<string | null> {
  const [row] = await db
    .select({ businessDate: properties.businessDate })
    .from(properties)
    .where(eq(properties.id, propertyId))
  return row?.businessDate ?? null
}

// --- Invoice ----------------------------------------------------------------------------------------

// Readable with FOLIO_READERS or CITY_LEDGER_READERS at the invoice's hotel (its folio's hotel).
// Another group's invoice and one at a hotel outside access are both "not found".
export async function invoiceLink(
  deps: Deps,
  access: Access,
  input: { invoiceId: string },
): Promise<{ url: string; copy: number }> {
  requireFeature(access, 'front_desk')
  const readsLedger = reads(access, CITY_LEDGER_READERS)
  if (!readsLedger && !reads(access, FOLIO_READERS)) throw invoiceReadOnly()
  const [invoice] = await deps.db
    .select({
      id: cityLedgerInvoices.id,
      kind: cityLedgerInvoices.kind,
      numberText: cityLedgerInvoices.numberText,
      legacyNumber: cityLedgerInvoices.legacyNumber,
      propertyId: cityLedgerInvoices.propertyId,
      accountId: cityLedgerInvoices.accountId,
    })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.id, input.invoiceId),
        eq(cityLedgerInvoices.organizationId, access.organizationId),
      ),
    )
  if (!invoice) throw invoiceNotFound()
  if (invoice.kind === 'opening' || !invoice.propertyId) {
    // An opening balance has no hotel and no folio: only city ledger readers know it exists.
    if (!readsLedger) throw invoiceNotFound()
    throw openingBalanceNotPrintable(invoice.legacyNumber ?? invoice.numberText)
  }
  const propertyId = invoice.propertyId
  if (!inAccess(access, propertyId)) throw invoiceNotFound()
  const secret = deps.cardSecret
  if (!secret) throw printingOff()
  const businessDate = await businessDateOf(deps.db, propertyId)
  const copy = await deps.db.transaction(async (tx) => {
    // Held while counting, so two prints at once get copies 1 and 2, never 1 and 1. A row lock
    // doesn't update the row, so the frozen invoice's trigger never fires.
    await tx
      .select({ id: cityLedgerInvoices.id })
      .from(cityLedgerInvoices)
      .where(eq(cityLedgerInvoices.id, invoice.id))
      .for('no key update')
    const [printed] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, access.organizationId),
          eq(auditEvents.action, 'invoice.printed'),
          eq(auditEvents.entityId, invoice.id),
        ),
      )
    const next = (printed?.n ?? 0) + 1
    await recordAudit(tx, access, {
      action: 'invoice.printed',
      entityType: 'city_ledger_invoice',
      entityId: invoice.id,
      propertyId,
      businessDate,
      after: {
        invoiceId: invoice.id,
        number: invoice.numberText,
        accountId: invoice.accountId,
        copy: next,
        print: next === 1 ? 'original' : 'reprint',
      },
    })
    return next
  })
  return {
    url: invoiceLinkFor(secret, {
      organizationId: access.organizationId,
      invoiceId: invoice.id,
      copy,
    }),
    copy,
  }
}

// --- Credit note (Stage 5 brick 3) ----------------------------------------------------------------

// An approved credit note, readable as its invoice: CITY_LEDGER_READERS or FOLIO_READERS at its hotel.
export async function creditNoteLink(
  deps: Deps,
  access: Access,
  input: { creditNoteId: string },
): Promise<{ url: string; copy: number }> {
  requireFeature(access, 'front_desk')
  if (!reads(access, CITY_LEDGER_READERS) && !reads(access, FOLIO_READERS)) {
    throw invoiceReadOnly()
  }
  const [note] = await deps.db
    .select({
      id: creditNotes.id,
      numberText: creditNotes.numberText,
      status: creditNotes.status,
      propertyId: creditNotes.propertyId,
      accountId: creditNotes.accountId,
    })
    .from(creditNotes)
    .where(
      and(
        eq(creditNotes.id, input.creditNoteId),
        eq(creditNotes.organizationId, access.organizationId),
      ),
    )
  if (note?.status !== 'approved' || !inAccess(access, note.propertyId)) {
    throw invoiceNotFound()
  }
  const secret = deps.cardSecret
  if (!secret) throw printingOff()
  const businessDate = await businessDateOf(deps.db, note.propertyId)
  const copy = await deps.db.transaction(async (tx) => {
    // Held while counting, so two prints at once get copies 1 and 2.
    await tx
      .select({ id: creditNotes.id })
      .from(creditNotes)
      .where(eq(creditNotes.id, note.id))
      .for('no key update')
    const [printed] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, access.organizationId),
          eq(auditEvents.action, 'credit_note.printed'),
          eq(auditEvents.entityId, note.id),
        ),
      )
    const next = (printed?.n ?? 0) + 1
    await recordAudit(tx, access, {
      action: 'credit_note.printed',
      entityType: 'credit_note',
      entityId: note.id,
      propertyId: note.propertyId,
      businessDate,
      after: {
        creditNoteId: note.id,
        number: note.numberText,
        accountId: note.accountId,
        copy: next,
        print: next === 1 ? 'original' : 'reprint',
      },
    })
    return next
  })
  return {
    url: creditNoteLinkFor(secret, {
      organizationId: access.organizationId,
      creditNoteId: note.id,
      copy,
    }),
    copy,
  }
}

// --- Statement --------------------------------------------------------------------------------------

// CITY_LEDGER_READERS who work at every active hotel of the company (a statement shows them all).
export async function statementLink(
  deps: Deps,
  access: Access,
  input: StatementInput,
): Promise<{ url: string; copy: number; lines: number }> {
  requireFeature(access, 'front_desk')
  if (!reads(access, CITY_LEDGER_READERS)) throw statementReadOnly()
  const company = await statementCompany(deps.db, access.organizationId, input.entityId)
  if (!access.allProperties && !company.hotels.every((h) => inAccess(access, h.id))) {
    throw statementAccessRequired(company.name)
  }
  const secret = deps.cardSecret
  if (!secret) throw printingOff()
  const now = new Date()
  // Built now (it refuses a period of more than 500 lines) for the audited closing balance; the
  // link builds it again with this moment as "Generated".
  const data = await statementData(deps.db, access, input, now)
  const period = { from: input.from, to: input.to }
  const copy = await deps.db.transaction(async (tx) => {
    // The account row held while counting, as the invoice's (prints of one statement are numbered).
    await tx
      .select({ id: corporateAccounts.id })
      .from(corporateAccounts)
      .where(eq(corporateAccounts.id, input.accountId))
      .for('no key update')
    const [printed] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.organizationId, access.organizationId),
          eq(auditEvents.action, 'statement.printed'),
          eq(auditEvents.entityId, input.accountId),
          sql`${auditEvents.after}->>'entityId' = ${input.entityId}`,
          sql`${auditEvents.after}->>'from' = ${input.from}`,
          sql`${auditEvents.after}->>'to' = ${input.to}`,
        ),
      )
    const next = (printed?.n ?? 0) + 1
    await recordAudit(tx, access, {
      action: 'statement.printed',
      entityType: 'corporate_account',
      entityId: input.accountId,
      businessDate: data.issuedOn,
      after: {
        accountId: input.accountId,
        accountName: data.account.name,
        accountNumber: data.account.number,
        entityId: company.id,
        entityName: company.name,
        ...period,
        openingBalance: data.openingBalance,
        closingBalance: data.closingBalance,
        lines: data.lines.length,
        copy: next,
      },
    })
    return next
  })
  const url = statementLinkFor(secret, {
    organizationId: access.organizationId,
    accountId: input.accountId,
    entityId: company.id,
    ...period,
    byName: access.userName,
    at: now.toISOString(),
  })
  return { url, copy, lines: data.lines.length }
}

// --- The files behind the links ---------------------------------------------------------------------

const expired = (what: string) =>
  new Response(`This link has expired. Print the ${what} again from Vento.`, {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  })

const pdf = (bytes: Buffer, filename: string) =>
  new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `inline; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  })

// GET /api/files/invoice?t=…: the frozen snapshot with this print's copy and the row's void status.
export async function invoiceResponse(
  db: Reader,
  secret: string | undefined,
  token: string | undefined,
): Promise<Response> {
  const claims = secret && token ? readInvoiceToken(secret, token) : null
  if (!claims) return expired('invoice')
  const [row] = await db
    .select({
      number: cityLedgerInvoices.numberText,
      snapshot: cityLedgerInvoices.snapshot,
      status: cityLedgerInvoices.status,
    })
    .from(cityLedgerInvoices)
    .where(
      and(
        eq(cityLedgerInvoices.id, claims.invoiceId),
        eq(cityLedgerInvoices.organizationId, claims.organizationId),
      ),
    )
  if (!row?.snapshot) return expired('invoice')
  const data: InvoiceData = invoiceDataSchema.parse(row.snapshot)
  const bytes = await renderInvoice(data, { copy: claims.copy, void: row.status === 'void' })
  return pdf(bytes, `invoice-${row.number}.pdf`)
}

// GET /api/files/statement?t=…: built from the ledger now, dated as when it was printed.
export async function statementResponse(
  db: Reader,
  secret: string | undefined,
  token: string | undefined,
): Promise<Response> {
  const claims = secret && token ? readStatementToken(secret, token) : null
  if (!claims) return expired('statement')
  const data = await statementData(
    db,
    { organizationId: claims.organizationId, userName: claims.byName },
    { accountId: claims.accountId, entityId: claims.entityId, from: claims.from, to: claims.to },
    new Date(claims.at),
  ).catch((error: unknown) => {
    // The account or company went (or the period grew past 500 lines): the link no longer prints.
    if (error instanceof ORPCError) return null
    throw error
  })
  if (!data) return expired('statement')
  return pdf(await renderStatement(data), `statement-${data.account.number}.pdf`)
}

// GET /api/files/credit-note?t=…: the frozen snapshot with this print's copy.
export async function creditNoteResponse(
  db: Reader,
  secret: string | undefined,
  token: string | undefined,
): Promise<Response> {
  const claims = secret && token ? readCreditNoteToken(secret, token) : null
  if (!claims) return expired('credit note')
  const [row] = await db
    .select({ number: creditNotes.numberText, snapshot: creditNotes.snapshot })
    .from(creditNotes)
    .where(
      and(
        eq(creditNotes.id, claims.creditNoteId),
        eq(creditNotes.organizationId, claims.organizationId),
      ),
    )
  if (!row?.snapshot) return expired('credit note')
  const bytes = await renderCreditNote(creditNoteDataSchema.parse(row.snapshot), {
    copy: claims.copy,
  })
  return pdf(bytes, `credit-note-${row.number}.pdf`)
}
