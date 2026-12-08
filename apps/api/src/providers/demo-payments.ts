// Demo Paystack (local and test servers only; the API refuses to start with a demo connection
// elsewhere): no network. Its one-time accounts and card links are made up; a "payment" exists only
// when the demo box stores a charge.success event as if Paystack had sent it, which Verify then
// reads back. Settlements pay each business date's demo payments out at once, net of fees.
import { createHash } from 'node:crypto'
import { dec, toAmount } from '@vento/shared'
import { and, desc, eq, gte, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { payments } from '../db/schema/folios.ts'
import { providerEvents } from '../db/schema/paystack.ts'
import { toVerified, transactionSchema } from '../integrations/paystack/mapping.ts'
import {
  type NewRequest,
  type PaymentProvider,
  ProviderError,
  type Settlement,
  type TransferAccount,
  type Verified,
} from './payments.ts'

type Reader = Pick<Database, 'select'>

// Paystack's per-transaction limit, as the demo plays it.
const DEMO_LIMIT = '10000000.00'

export class DemoProvider implements PaymentProvider {
  readonly kind = 'demo' as const
  readonly #db: Reader
  readonly #connectionId: string | null

  constructor(db: Reader, connectionId: string | null) {
    this.#db = db
    this.#connectionId = connectionId
  }

  async verifyKey() {
    return { businessName: null }
  }

  #check(request: NewRequest) {
    if (dec(request.gross).greaterThan(DEMO_LIMIT)) {
      throw new ProviderError('amount_too_large', 'demo limit')
    }
  }

  async createTransferRequest(request: NewRequest): Promise<TransferAccount> {
    this.#check(request)
    const digits = BigInt(`0x${createHash('sha256').update(request.reference).digest('hex')}`)
      .toString()
      .slice(0, 8)
    return {
      accountNumber: `99${digits}`,
      bankName: 'Demo Bank (Paystack-Titan)',
      accountName: '',
      expiresAt: request.expiresAt,
    }
  }

  async createCardRequest(request: NewRequest) {
    this.#check(request)
    return { checkoutUrl: `https://demo-paystack.invalid/pay/${request.reference}` }
  }

  // No Paystack page: back to the booking's own page, which plays the checkout (demo=1).
  async createCheckoutRequest(request: NewRequest & { callbackUrl: string }) {
    this.#check(request)
    const url = new URL(request.callbackUrl)
    url.searchParams.set('demo', '1')
    return { checkoutUrl: url.toString() }
  }

  async verify(reference: string): Promise<Verified | null> {
    if (!this.#connectionId) return null
    const [event] = await this.#db
      .select({ body: providerEvents.rawBody })
      .from(providerEvents)
      .where(
        and(
          eq(providerEvents.connectionId, this.#connectionId),
          eq(providerEvents.reference, reference),
          eq(providerEvents.type, 'charge.success'),
        ),
      )
      .orderBy(desc(providerEvents.receivedAt))
      .limit(1)
    const data = (event?.body as { data?: unknown } | undefined)?.data
    const parsed = transactionSchema.safeParse(data)
    return parsed.success ? toVerified(parsed.data) : null
  }

  async listSettlements(since: string): Promise<Settlement[]> {
    if (!this.#connectionId) return []
    const rows = await this.#db
      .select({
        date: payments.businessDate,
        net: sql<string>`sum(${payments.grossPaid} - coalesce(${payments.providerFee}, 0))::text`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.providerConnectionId, this.#connectionId),
          gte(payments.businessDate, since),
        ),
      )
      .groupBy(payments.businessDate)
    return rows.map((row) => ({
      id: `demo-${row.date}`,
      settledOn: row.date,
      netTotal: toAmount(row.net),
      status: 'success',
    }))
  }

  verifyWebhook(): boolean {
    return false
  }
}
