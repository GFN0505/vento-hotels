// How postings, payments and folios read: what the folio page, the check-out sheet, Deposits held and
// the print layout show. Amounts are signed naira strings; references are masked; nothing here
// carries a guest's contact details or ID numbers.
import {
  bankAccountLabel,
  CHARGE_UNDO_SECONDS,
  type ChargeCode,
  chargeOf,
  creditStatus,
  dec,
  type FolioCompany,
  type FolioLetter,
  type FolioSummary,
  folioLabel,
  formatAccountNumber,
  formatRateDate,
  maskReference,
  type PaymentView,
  type PostingView,
  paystackPaymentWords,
  terminalLabel,
  toAmount,
} from '@vento/shared'
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { ownerSelfApproves } from '../approvals/owner-self-approval.ts'
import { exposureOf } from '../corporate/exposure.ts'
import { cashierShifts } from '../db/schema/cash.ts'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { corporateAccounts } from '../db/schema/corporate.ts'
import { bankAccounts, posTerminals } from '../db/schema/finance.ts'
import {
  folioPostings,
  paymentConfirmations,
  payments,
  postingTaxLines,
} from '../db/schema/folios.ts'
import { type Access, can } from '../tenancy/access.ts'
import type { FolioRow, Reader } from './context.ts'
import type { PostingRow } from './write.ts'

export type PaymentRow = typeof payments.$inferSelect

const METHOD_LABELS = {
  cash: 'Cash',
  bank_transfer: 'Transfer',
  pos_terminal: 'POS terminal',
  city_ledger: 'City ledger',
}

export const methodWords = (method: keyof typeof METHOD_LABELS) => METHOD_LABELS[method]

function matchWords(
  method: PaymentRow['method'],
  row: { provider: string | null; bankName: string | null; accountNumber: string | null },
  date: string,
): string {
  const day = formatRateDate(date, false)
  if (method === 'pos_terminal') return `Matched · ${row.provider ?? 'Terminal'} report ${day}`
  const bank = row.bankName ? row.bankName.replace(/\s+Bank$/i, '') : 'Bank'
  return `Matched · ${bank} ••••${row.accountNumber?.slice(-4) ?? ''} · ${day}`
}

export async function paymentViews(
  db: Reader,
  ids: readonly string[],
): Promise<Map<string, PaymentView>> {
  if (ids.length === 0) return new Map()
  const rows = await db
    .select({
      payment: payments,
      shiftNumber: cashierShifts.number,
      provider: posTerminals.provider,
      terminalName: posTerminals.name,
      bankName: bankAccounts.bankName,
      accountNumber: bankAccounts.accountNumber,
      confirmedBy: paymentConfirmations.confirmedByName,
      confirmedAt: paymentConfirmations.createdAt,
      voided: sql<boolean>`exists (select 1 from ${payments} v where v.reverses_id = ${payments}.id)`,
      // A city ledger settlement's invoice (brick 12).
      invoiceNumber: cityLedgerInvoices.numberText,
      invoiceStatus: cityLedgerInvoices.status,
      invoiceAccount: corporateAccounts.name,
      // The active match's first line (brick 11): "Matched · Zenith ••••4471 · 25 Nov".
      matchedOn: sql<string | null>`(select min(l.line_date)::text from payment_matches m
        join payment_match_lines ml on ml.match_id = m.id and ml.released_at is null
        join statement_lines l on l.id = ml.statement_line_id
        where m.payment_id = ${payments}.id and m.unmatched_at is null)`,
    })
    .from(payments)
    .leftJoin(cashierShifts, eq(cashierShifts.id, payments.shiftId))
    .leftJoin(posTerminals, eq(posTerminals.id, payments.posTerminalId))
    .leftJoin(bankAccounts, eq(bankAccounts.id, payments.bankAccountId))
    .leftJoin(paymentConfirmations, eq(paymentConfirmations.paymentId, payments.id))
    .leftJoin(cityLedgerInvoices, eq(cityLedgerInvoices.id, payments.invoiceId))
    .leftJoin(corporateAccounts, eq(corporateAccounts.id, cityLedgerInvoices.accountId))
    .where(inArray(payments.id, [...ids]))
  return new Map(
    rows.map((row) => {
      const p = row.payment
      const transferIn = p.method === 'bank_transfer' && p.direction === 'in' && !p.reversesId
      const view: PaymentView = {
        id: p.id,
        method: p.method,
        direction: p.direction,
        currency: p.currency as PaymentView['currency'],
        amount: p.amount,
        fx:
          p.fxRate && p.fxSource && p.fxRateDate
            ? { rate: dec(p.fxRate).toString(), source: p.fxSource, date: p.fxRateDate }
            : null,
        amountNgn: p.amountNgn,
        changeNgn: p.changeNgn,
        terminalLabel:
          row.provider && row.terminalName
            ? terminalLabel({ provider: row.provider, name: row.terminalName })
            : null,
        accountLabel:
          row.bankName && row.accountNumber
            ? bankAccountLabel({ bankName: row.bankName, accountNumber: row.accountNumber })
            : null,
        reference: p.reference
          ? p.method === 'pos_terminal'
            ? p.reference
            : maskReference(p.reference)
          : null,
        senderName: p.senderName,
        guestAccount:
          p.guestBank || p.guestAccountLast4
            ? [p.guestBank, p.guestAccountLast4 ? `••••${p.guestAccountLast4}` : null]
                .filter(Boolean)
                .join(' ')
            : null,
        shiftNumber: row.shiftNumber ?? null,
        byMemberId: p.byMemberId,
        byName: p.byName,
        at: p.createdAt.toISOString(),
        businessDate: p.businessDate,
        transfer: transferIn
          ? {
              // A match confirms a transfer as well as a person does (brick 11).
              confirmed: Boolean(row.confirmedBy) || Boolean(row.matchedOn),
              byName: row.confirmedBy ?? null,
              at: row.confirmedAt?.toISOString() ?? null,
            }
          : null,
        voided: Boolean(row.voided),
        deposit: p.deposit,
        match: row.matchedOn ? { words: matchWords(p.method, row, row.matchedOn) } : null,
        invoice:
          p.invoiceId && row.invoiceNumber
            ? {
                id: p.invoiceId,
                number: row.invoiceNumber,
                accountName: row.invoiceAccount ?? '',
                void: row.invoiceStatus === 'void',
              }
            : null,
        paystack:
          p.method === 'paystack' && p.grossPaid
            ? {
                words: paystackPaymentWords(p),
                channel: p.providerChannel === 'card' ? 'card' : 'bank_transfer',
                guestFee: p.guestFee ?? '0.00',
                gross: p.grossPaid,
                differed: p.amountDiffered,
                late: p.late,
              }
            : null,
      }
      return [p.id, view]
    }),
  )
}

type Reader2 = Reader
export type ViewContext = {
  access: Access
  businessDate: string
  folio: FolioRow
  // The other folio of the stay (for Move).
  otherOpen: boolean
  // Payments whose shift is still open (a void lands on the same shift).
  openShiftPayments: Set<string>
  now?: Date
}

function voidAction(
  row: PostingRow,
  ctx: ViewContext,
  payment: PaymentView | undefined,
  shiftOpen: boolean,
): { action: PostingView['actions']['void']; blocked: string | null } {
  if (ctx.folio.status !== 'open' || row.kind === 'reversal' || row.kind === 'refund') {
    return { action: null, blocked: null }
  }
  if (row.source === 'room_night' || row.source === 'penalty' || row.source === 'forfeit') {
    return { action: null, blocked: null }
  }
  const sameDay = row.businessDate === ctx.businessDate
  const { access } = ctx
  if (payment) {
    // Fix brief D55: Paystack verified the money arrived, so it is never voided (the server refuses
    // it too); it is refunded from the folio's credit instead.
    if (payment.method === 'paystack') {
      return {
        action: null,
        blocked: 'Confirmed by Paystack, so it is refunded, not voided.',
      }
    }
    if (payment.match) {
      return {
        action: null,
        blocked: `This ${payment.method === 'pos_terminal' ? 'card payment' : 'transfer'} is matched to a bank line. Ask finance or your GM to unmatch it first.`,
      }
    }
    if (!shiftOpen) {
      return {
        action: null,
        blocked:
          `Shift ${payment.shiftNumber ?? ''} was counted. Refund the guest instead.`.replace(
            'Shift  was',
            'The shift was',
          ),
      }
    }
    const mine = payment.byMemberId === access.memberId
    return { action: mine || can(access, 'folio.void_same_day') ? 'void' : 'ask', blocked: null }
  }
  if (!sameDay)
    return { action: can(access, 'folio.correct_after_audit') ? 'correct' : 'ask', blocked: null }
  const own = row.byMemberId === access.memberId && can(access, 'folio.void_own_same_day')
  return { action: own || can(access, 'folio.void_same_day') ? 'void' : 'ask', blocked: null }
}

function describe(row: PostingRow): string {
  if (row.chargeCode) {
    const label = chargeOf(row.chargeCode as ChargeCode).label
    const night =
      row.serviceDate && row.source === 'room_night'
        ? ` · ${new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${row.serviceDate}T00:00:00Z`))}`
        : ''
    return [`${label}${night}`, row.description, row.reference].filter(Boolean).join(' · ')
  }
  return row.description ?? 'Payment'
}

export async function postingViews(
  db: Reader2,
  rows: readonly PostingRow[],
  ctx: ViewContext,
  letters: Map<string, FolioLetter>,
): Promise<PostingView[]> {
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  const [lines, reversals, origins] = await Promise.all([
    db
      .select()
      .from(postingTaxLines)
      .where(inArray(postingTaxLines.postingId, ids))
      .orderBy(asc(postingTaxLines.position)),
    db
      .select({
        reversesId: folioPostings.reversesId,
        kind: folioPostings.reversalKind,
        byName: folioPostings.byName,
        at: folioPostings.createdAt,
        reason: folioPostings.reason,
        movedTo: sql<
          string | null
        >`(select f.letter::text from folio_postings c join folios f on f.id = c.folio_id where c.moved_from_id = ${folioPostings}.reverses_id limit 1)`,
      })
      .from(folioPostings)
      .where(inArray(folioPostings.reversesId, ids)),
    db
      .select({ id: folioPostings.id, folioId: folioPostings.folioId })
      .from(folioPostings)
      .where(
        inArray(
          folioPostings.id,
          rows.map((row) => row.movedFromId).filter((id): id is string => Boolean(id)),
        ),
      ),
  ])
  const paymentIds = rows.map((row) => row.paymentId).filter((id): id is string => Boolean(id))
  const paymentsById = await paymentViews(db, paymentIds)
  const reversedBy = new Map(reversals.map((r) => [r.reversesId as string, r]))
  const originFolio = new Map(origins.map((o) => [o.id, o.folioId]))
  const now = ctx.now ?? new Date()
  return rows.map((row) => {
    const reversed = reversedBy.get(row.id)
    const payment = row.paymentId ? paymentsById.get(row.paymentId) : undefined
    const paymentRow = row.kind === 'payment' ? payment : undefined
    const shiftOpen = paymentRow ? ctx.openShiftPayments.has(paymentRow.id) : false
    const { action, blocked } = reversed
      ? { action: null, blocked: null }
      : voidAction(row, ctx, paymentRow, shiftOpen)
    const age = (now.getTime() - row.createdAt.getTime()) / 1000
    const undoSeconds =
      !reversed &&
      row.kind === 'charge' &&
      row.source === 'desk' &&
      row.byMemberId === ctx.access.memberId &&
      ctx.folio.status === 'open'
        ? Math.max(0, Math.ceil(CHARGE_UNDO_SECONDS - age))
        : 0
    const transferOpen =
      paymentRow?.transfer && !paymentRow.transfer.confirmed && !paymentRow.voided && !reversed
    const fromLetter = row.movedFromId
      ? letters.get(originFolio.get(row.movedFromId) ?? '')
      : undefined
    const moveNote =
      row.reversalKind === 'move'
        ? null
        : reversed?.kind === 'move'
          ? `Moved to Folio ${reversed.movedTo ?? ''}`.trim()
          : fromLetter
            ? `Moved from Folio ${fromLetter}`
            : null
    return {
      id: row.id,
      kind: row.kind,
      chargeCode: row.chargeCode,
      description: describe(row),
      department: row.department,
      businessDate: row.businessDate,
      serviceDate: row.serviceDate,
      qty: row.qty,
      gross: row.gross,
      net: row.net,
      rounding: row.rounding,
      taxLines: lines
        .filter((line) => line.postingId === row.id)
        .map((line) => ({
          kind: line.kind as 'vat' | 'state_tax' | 'service_charge',
          name: line.name,
          ratePercent: dec(line.ratePercent).toString(),
          amount: line.amount,
        })),
      reference: row.reference
        ? row.paymentId
          ? maskReference(row.reference)
          : row.reference
        : null,
      byName: row.byName,
      at: row.createdAt.toISOString(),
      reason: row.reason,
      source: row.source,
      reversalKind: row.reversalKind,
      reversesId: row.reversesId,
      reversedBy: reversed?.kind
        ? {
            kind: reversed.kind,
            byName: reversed.byName,
            at: reversed.at.toISOString(),
            reason: reversed.reason,
          }
        : null,
      moveNote,
      payment: payment ?? null,
      actions: {
        undoSeconds: Math.min(CHARGE_UNDO_SECONDS, undoSeconds),
        void: action,
        move:
          !reversed &&
          ctx.otherOpen &&
          ctx.folio.status === 'open' &&
          (row.kind === 'charge' || row.kind === 'payment') &&
          can(ctx.access, 'folio.post'),
        confirm: transferOpen
          ? can(ctx.access, 'payment.confirm_transfer') &&
            // The owner confirms their own, self-approved (decision 0041).
            (paymentRow?.byMemberId !== ctx.access.memberId || ownerSelfApproves(ctx.access))
            ? 'confirm'
            : 'ask'
          : null,
      },
      voidBlocked: blocked,
    }
  })
}

// A folio's figures over all its postings (server-side, however many pages there are).
export async function folioSummaries(
  db: Reader,
  rows: readonly FolioRow[],
): Promise<Map<string, FolioSummary>> {
  if (rows.length === 0) return new Map()
  const ids = rows.map((row) => row.id)
  const [sums, taxes, unconfirmed] = await Promise.all([
    db
      .select({
        folioId: folioPostings.folioId,
        balance: sql<string>`coalesce(sum(${folioPostings.gross}), 0)::numeric(14,2)::text`,
        charges: sql<string>`coalesce(sum(${folioPostings.gross}) filter (where ${folioPostings.chargeCode} is not null), 0)::numeric(14,2)::text`,
        payments: sql<string>`coalesce(-sum(${folioPostings.gross}) filter (where ${folioPostings.chargeCode} is null), 0)::numeric(14,2)::text`,
      })
      .from(folioPostings)
      .where(inArray(folioPostings.folioId, ids))
      .groupBy(folioPostings.folioId),
    db
      .select({
        folioId: folioPostings.folioId,
        name: postingTaxLines.name,
        kind: postingTaxLines.kind,
        position: sql<number>`min(${postingTaxLines.position})::int`,
        amount: sql<string>`sum(${postingTaxLines.amount})::numeric(14,2)::text`,
      })
      .from(postingTaxLines)
      .innerJoin(folioPostings, eq(folioPostings.id, postingTaxLines.postingId))
      .where(inArray(folioPostings.folioId, ids))
      .groupBy(folioPostings.folioId, postingTaxLines.name, postingTaxLines.kind),
    // Where the transfer's payment posting is now (a move puts it on the other folio; the payment
    // row keeps the folio it was taken on).
    db
      .select({
        folioId: folioPostings.folioId,
        paymentId: payments.id,
        amount: payments.amountNgn,
        reference: payments.reference,
        byName: payments.byName,
        byMemberId: payments.byMemberId,
        businessDate: payments.businessDate,
      })
      .from(folioPostings)
      .innerJoin(payments, eq(payments.id, folioPostings.paymentId))
      .leftJoin(paymentConfirmations, eq(paymentConfirmations.paymentId, payments.id))
      .where(
        and(
          inArray(folioPostings.folioId, ids),
          eq(folioPostings.kind, 'payment'),
          sql`not exists (select 1 from folio_postings r where r.reverses_id = ${folioPostings.id})`,
          eq(payments.method, 'bank_transfer'),
          eq(payments.direction, 'in'),
          isNull(payments.reversesId),
          isNull(paymentConfirmations.id),
          sql`not exists (select 1 from payments v where v.reverses_id = ${payments.id})`,
          // A matched transfer is confirmed (brick 11): the check-out gate lets it through.
          sql`not exists (select 1 from payment_matches m where m.payment_id = ${payments.id} and m.unmatched_at is null)`,
        ),
      )
      .orderBy(asc(payments.createdAt)),
  ])
  const ORDER: Record<string, number> = { service_charge: 0, vat: 1, state_tax: 2 }
  const [companies, invoices] = await Promise.all([
    companiesOf(db, rows),
    db
      .select({
        folioId: cityLedgerInvoices.folioId,
        id: cityLedgerInvoices.id,
        number: cityLedgerInvoices.numberText,
        status: cityLedgerInvoices.status,
        amount: cityLedgerInvoices.amount,
        accountName: corporateAccounts.name,
        createdAt: cityLedgerInvoices.createdAt,
      })
      .from(cityLedgerInvoices)
      .innerJoin(corporateAccounts, eq(corporateAccounts.id, cityLedgerInvoices.accountId))
      .where(inArray(cityLedgerInvoices.folioId, ids))
      .orderBy(desc(cityLedgerInvoices.createdAt)),
  ])
  // The active invoice, else the latest voided one.
  const invoiceOf = (folioId: string) => {
    const mine = invoices.filter((i) => i.folioId === folioId)
    const shown = mine.find((i) => i.status === 'issued') ?? mine[0]
    return shown
      ? {
          id: shown.id,
          number: shown.number,
          status: shown.status,
          amount: shown.amount,
          accountName: shown.accountName,
        }
      : null
  }
  return new Map(
    rows.map((row) => {
      const sum = sums.find((s) => s.folioId === row.id)
      return [
        row.id,
        {
          id: row.id,
          letter: row.letter,
          payerName: row.payerName,
          label: folioLabel(row.letter, row.payerName),
          number: row.number,
          status: row.status,
          balance: toAmount(sum?.balance ?? '0'),
          charges: toAmount(sum?.charges ?? '0'),
          payments: toAmount(sum?.payments ?? '0'),
          taxes: taxes
            .filter((t) => t.folioId === row.id && !dec(t.amount).isZero())
            .sort(
              (a, b) => (ORDER[a.kind] ?? 9) - (ORDER[b.kind] ?? 9) || a.name.localeCompare(b.name),
            )
            .map((t) => ({ name: t.name, kind: t.kind, amount: toAmount(t.amount) })),
          settledAt: row.settledAt?.toISOString() ?? null,
          company: companies.get(row.id) ?? null,
          invoice: invoiceOf(row.id),
          unconfirmed: unconfirmed
            .filter((u) => u.folioId === row.id)
            .map((u) => ({
              paymentId: u.paymentId,
              amount: u.amount,
              reference: u.reference ? maskReference(u.reference) : null,
              byName: u.byName,
              byMemberId: u.byMemberId,
              businessDate: u.businessDate,
            })),
        },
      ]
    }),
  )
}

// Folio A before its first posting: a summary with nothing on it.
export function emptySummary(letter: FolioLetter, number: string): FolioSummary {
  return {
    id: null,
    letter,
    payerName: null,
    label: folioLabel(letter, null),
    number: `${number}-${letter}`,
    status: 'open',
    balance: '0.00',
    charges: '0.00',
    payments: '0.00',
    taxes: [],
    settledAt: null,
    company: null,
    invoice: null,
    unconfirmed: [],
  }
}

// Company folios' accounts and credit lines (brick 12): "Acme Energy Ltd · CL-0001 · Credit used
// ₦4,420,000.00 of ₦15,000,000.00". Used is the group-wide exposure without this stay's own bill.
async function companiesOf(
  db: Reader,
  rows: readonly FolioRow[],
): Promise<Map<string, FolioCompany>> {
  const out = new Map<string, FolioCompany>()
  const linked = rows.filter((row) => row.corporateAccountId)
  if (linked.length === 0) return out
  const accounts = await db
    .select()
    .from(corporateAccounts)
    .where(
      inArray(
        corporateAccounts.id,
        linked.map((row) => row.corporateAccountId as string),
      ),
    )
  for (const row of linked) {
    const account = accounts.find((a) => a.id === row.corporateAccountId)
    if (!account) continue
    const parts = await exposureOf(db, row.organizationId, account.id, {
      stayId: row.stayId,
      folioId: row.id,
    })
    const used = toAmount(dec(parts.owes).plus(parts.inHouse))
    out.set(row.id, {
      accountId: account.id,
      number: formatAccountNumber(account.number),
      name: account.name,
      archived: account.archivedAt !== null,
      limit: account.creditLimit,
      used,
      status: creditStatus(used, account.creditLimit),
    })
  }
  return out
}

// Of these payments, those whose shift is still open.
export async function onOpenShift(db: Reader, paymentIds: readonly string[]): Promise<Set<string>> {
  if (paymentIds.length === 0) return new Set()
  const rows = await db
    .select({ id: payments.id })
    .from(payments)
    .innerJoin(cashierShifts, eq(cashierShifts.id, payments.shiftId))
    .where(and(inArray(payments.id, [...paymentIds]), eq(cashierShifts.status, 'open')))
  return new Set(rows.map((row) => row.id))
}
