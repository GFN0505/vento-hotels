// The Paystack card on Settings › Payments for a hotel's company: the connection without its key,
// the fee rate versions, the webhook URL (editors only), the last event and what's still waiting.

import {
  bankAccountLabel,
  feeRateWords,
  type PaystackCard,
  type PaystackConnectionView,
} from '@vento/shared'
import { and, asc, eq, isNull, max, min, sql } from 'drizzle-orm'
import { bankAccounts } from '../db/schema/finance.ts'
import {
  type ConnectionRow,
  paymentProviderFeeRates,
  paymentRequests,
} from '../db/schema/paystack.ts'
import { companyRule } from '../finance/bank-accounts.ts'
import { loadHotel, requirePaymentsRead } from '../finance/context.ts'
import { type Access, can } from '../tenancy/access.ts'
import { activeConnection, type PaystackDeps, type Reader } from './context.ts'
import { openSecret } from './secrets.ts'
import { paystackOn } from './switch.ts'

export async function waitingOn(db: Reader, connectionId: string) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int`, until: max(paymentRequests.expiresAt) })
    .from(paymentRequests)
    .where(
      and(eq(paymentRequests.connectionId, connectionId), eq(paymentRequests.status, 'waiting')),
    )
  return row && row.count > 0 && row.until ? { count: row.count, until: row.until } : null
}

async function connectionView(
  deps: PaystackDeps,
  row: ConnectionRow,
  editable: boolean,
  businessDate: string,
): Promise<PaystackConnectionView> {
  const db = deps.db
  const [rates, [account], waiting, [first]] = await Promise.all([
    db
      .select()
      .from(paymentProviderFeeRates)
      .where(eq(paymentProviderFeeRates.connectionId, row.id))
      .orderBy(asc(paymentProviderFeeRates.effectiveFrom)),
    db.select().from(bankAccounts).where(eq(bankAccounts.id, row.paysIntoBankAccountId)),
    waitingOn(db, row.id),
    db
      .select({ at: min(paymentProviderFeeRates.createdAt) })
      .from(paymentProviderFeeRates)
      .where(eq(paymentProviderFeeRates.connectionId, row.id)),
  ])
  const inForce = rates.filter((r) => r.effectiveFrom <= businessDate).at(-1)?.id ?? rates[0]?.id
  return {
    id: row.id,
    provider: row.provider,
    mode: row.mode,
    businessName: row.businessName,
    keyLast4: row.keyLast4,
    feePayer: row.feePayer,
    paysInto: { id: row.paysIntoBankAccountId, label: account ? bankAccountLabel(account) : '' },
    feeRates: rates.map((r) => ({
      id: r.id,
      percent: r.percent,
      flat: r.flat,
      flatWaivedBelow: r.flatWaivedBelow,
      cap: r.cap,
      effectiveFrom: r.effectiveFrom,
      source: r.source,
      checkedOn: r.checkedOn,
      words: feeRateWords(r),
      inForce: r.id === inForce,
    })),
    webhookUrl:
      editable && row.provider === 'paystack'
        ? `${deps.payments.publicBaseUrl}/webhooks/paystack/${openSecret(row.webhookTokenSealed)}`
        : null,
    lastEventAt: row.lastEventAt?.toISOString() ?? null,
    overpaidOn: row.overpaidOn,
    waiting: waiting ? { count: waiting.count, until: waiting.until.toISOString() } : null,
    connectedAt: (first?.at ?? row.createdAt).toISOString(),
    connectedByName: row.connectedByName,
  }
}

export async function paystackCard(
  deps: PaystackDeps,
  access: Access,
  input: { propertyId: string },
): Promise<PaystackCard> {
  requirePaymentsRead(access)
  const hotel = await loadHotel(deps.db, access, input.propertyId)
  const [rule, row, accounts] = await Promise.all([
    companyRule(deps.db, access, hotel.entityId),
    activeConnection(deps.db, access.organizationId, hotel.entityId),
    deps.db
      .select()
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, hotel.entityId),
          eq(bankAccounts.currency, 'NGN'),
          isNull(bankAccounts.archivedAt),
        ),
      )
      .orderBy(asc(bankAccounts.bankName)),
  ])
  const canEdit = can(access, 'finance.setup') && rule.canEdit && !access.deviceId
  return {
    businessDate: hotel.businessDate,
    entityId: hotel.entityId,
    entityName: hotel.entityName,
    connection: row ? await connectionView(deps, row, canEdit, hotel.businessDate) : null,
    canEdit,
    bankAccounts: accounts.map((a) => ({ id: a.id, label: bankAccountLabel(a) })),
    demoAvailable: deps.payments.demoAllowed,
    off: !paystackOn(),
    live: rule.live.length > 0,
  }
}
