// What every Paystack procedure and job shares: the settings the server starts with, the company's
// active connection, the fee rate in force on a business date, a provider for one call (the key
// unsealed only for it), and the requester's access when the server records on their behalf.

import {
  DEFAULT_MATRIX,
  type FeeRate,
  featuresOn,
  type Permission,
  type PermissionRule,
} from '@vento/shared'
import { and, desc, eq, lte } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import {
  type ConnectionRow,
  paymentProviderConnections,
  paymentProviderFeeRates,
} from '../db/schema/paystack.ts'
import type { JobQueue } from '../jobs/queue.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { PaymentProvider, PaymentProviders } from '../providers/payments.ts'
import type { Access } from '../tenancy/access.ts'
import { openSecret } from './secrets.ts'
import { paystackOn } from './switch.ts'

export type Reader = Pick<Database, 'select' | 'execute'>

export type PaymentSettings = {
  providers: PaymentProviders
  // Where Paystack reaches the API: webhook URLs are `{publicBaseUrl}/webhooks/paystack/{token}`.
  publicBaseUrl: string
  // Local and test servers only: Demo Paystack.
  demoAllowed: boolean
  // A Vento-owned domain whose mail is discarded: Paystack needs an email; never the guest's.
  customerEmailDomain: string
  // Paystack's published webhook IPs, when set; otherwise any address with a valid signature.
  webhookIps?: readonly string[] | undefined
  // pg-boss: webhook events are worked in a job. Without it (tests), they're worked after the reply.
  queue?: JobQueue | undefined
}

export type PaystackDeps = {
  db: Database
  email: EmailProvider
  webOrigin: string
  payments: PaymentSettings
}

export async function activeConnection(
  db: Pick<Database, 'select'>,
  organizationId: string,
  entityId: string,
): Promise<ConnectionRow | undefined> {
  if (!paystackOn()) return undefined
  const [row] = await db
    .select()
    .from(paymentProviderConnections)
    .where(
      and(
        eq(paymentProviderConnections.organizationId, organizationId),
        eq(paymentProviderConnections.entityId, entityId),
        eq(paymentProviderConnections.status, 'active'),
      ),
    )
  return row
}

export type FeeRateRow = typeof paymentProviderFeeRates.$inferSelect

// The version in force on a business date: the latest starting on or before it (the first version
// starts on the connect date, so one is always found for today).
export async function rateInForce(
  db: Pick<Database, 'select'>,
  connectionId: string,
  businessDate: string,
): Promise<FeeRateRow> {
  const [row] = await db
    .select()
    .from(paymentProviderFeeRates)
    .where(
      and(
        eq(paymentProviderFeeRates.connectionId, connectionId),
        lte(paymentProviderFeeRates.effectiveFrom, businessDate),
      ),
    )
    .orderBy(desc(paymentProviderFeeRates.effectiveFrom))
    .limit(1)
  if (row) return row
  const [first] = await db
    .select()
    .from(paymentProviderFeeRates)
    .where(eq(paymentProviderFeeRates.connectionId, connectionId))
    .orderBy(paymentProviderFeeRates.effectiveFrom)
    .limit(1)
  if (!first) throw new Error('connection has no fee rate')
  return first
}

export const rateOf = (row: FeeRateRow): FeeRate => ({
  percent: row.percent,
  flat: row.flat,
  flatWaivedBelow: row.flatWaivedBelow,
  cap: row.cap,
})

export function providerFor(settings: PaymentSettings, connection: ConnectionRow): PaymentProvider {
  // A demo connection only ever runs where Demo Paystack is allowed (local servers and tests).
  if (connection.provider === 'demo' && !settings.demoAllowed) {
    throw new Error('Demo Paystack is not allowed on this server')
  }
  return settings.providers({
    kind: connection.provider,
    secretKey: connection.provider === 'demo' ? '' : openSecret(connection.secretKeySealed),
    connectionId: connection.id,
  })
}

// The requester, for writes the server makes after Paystack verified a payment: the posting and
// payment name them (as brick 10's "taker"); the audit event's actor is the system.
export function requesterAccess(
  organizationId: string,
  // No member for the booking site's checkout (Stage 4 brick 2).
  member: { memberId: string | null; name: string },
): Access {
  return {
    organizationId,
    userId: '',
    userName: member.name,
    // Access's convention for "no person" (as siteAccess): personOf reads '' as null.
    memberId: member.memberId ?? '',
    role: 'owner',
    allProperties: true,
    propertyIds: [],
    rules: DEFAULT_MATRIX.owner as Record<Permission, PermissionRule>,
    features: featuresOn(new Map(), true),
    deviceId: null,
  }
}
