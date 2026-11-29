// PaystackProvider: a typed fetch wrapper over Paystack's REST API for one connection's secret key
// (never logged; errors carry Paystack's status and our code only). 8-second timeout; one retry on
// a network error or a 5xx with the same reference, so Paystack's idempotency on the reference
// keeps a retry from making two transactions. Endpoints as Paystack's docs (paystack.com/docs)
// describe them: Charge with bank_transfer (Pay with Transfer), Initialize Transaction (card link),
// Verify Transaction, List Settlements.
import { PAYSTACK_RULES, toKobo } from '@vento/shared'
import { z } from 'zod'
import {
  type NewRequest,
  type PaymentProvider,
  ProviderError,
  type Settlement,
  type TransferAccount,
  type Verified,
} from '../../providers/payments.ts'
import {
  settlementSchema,
  signatureMatches,
  toSettlement,
  toVerified,
  transactionSchema,
} from './mapping.ts'

export type PaystackSettings = {
  apiBase: string
  // Tests stand in for the network.
  fetch?: typeof fetch
  timeoutMs?: number
}

const envelope = z.object({
  status: z.boolean(),
  message: z.string().optional(),
  data: z.unknown().optional(),
})

const chargeSchema = z.object({
  account_number: z.string().optional(),
  account_name: z.string().optional(),
  bank: z.object({ name: z.string().optional() }).nullish(),
  account_expires_at: z.string().nullish(),
})

function errorFor(status: number, message: string): ProviderError {
  if (status === 401) return new ProviderError('key_rejected', '401')
  if (status >= 500) return new ProviderError('unavailable', String(status))
  if (/amount/i.test(message) && /(max|exceed|limit|greater)/i.test(message))
    return new ProviderError('amount_too_large', String(status))
  if (/amount/i.test(message) && /(min|less)/i.test(message))
    return new ProviderError('amount_too_small', String(status))
  return new ProviderError('rejected', String(status))
}

export class PaystackProvider implements PaymentProvider {
  readonly kind = 'paystack' as const
  readonly #key: string
  readonly #settings: PaystackSettings

  constructor(secretKey: string, settings: PaystackSettings) {
    this.#key = secretKey
    this.#settings = settings
  }

  async #call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    retried = false,
  ): Promise<unknown> {
    const doFetch = this.#settings.fetch ?? fetch
    let response: Response
    try {
      response = await doFetch(`${this.#settings.apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(
          this.#settings.timeoutMs ?? PAYSTACK_RULES.answerSeconds * 1000,
        ),
      })
    } catch {
      if (!retried) return this.#call(method, path, body, true)
      throw new ProviderError('unavailable', 'network')
    }
    if (response.status >= 500 && !retried) return this.#call(method, path, body, true)
    const parsed = envelope.safeParse(await response.json().catch(() => null))
    if (!response.ok || !parsed.success || !parsed.data.status) {
      throw errorFor(response.status, parsed.success ? (parsed.data.message ?? '') : '')
    }
    return parsed.data.data
  }

  async verifyKey() {
    // The lightest authenticated read; Paystack doesn't expose the business name on it.
    await this.#call('GET', '/integration/payment_session_timeout')
    return { businessName: null }
  }

  #base(request: NewRequest) {
    return {
      email: request.email,
      amount: String(toKobo(request.gross)),
      currency: 'NGN',
      reference: request.reference,
      metadata: request.metadata,
    }
  }

  async createTransferRequest(request: NewRequest): Promise<TransferAccount> {
    const data = chargeSchema.parse(
      await this.#call('POST', '/charge', {
        ...this.#base(request),
        bank_transfer: { account_expires_at: request.expiresAt.toISOString() },
      }),
    )
    if (!data.account_number) throw new ProviderError('rejected', 'no account')
    return {
      accountNumber: data.account_number,
      bankName: data.bank?.name ?? 'Paystack',
      accountName: data.account_name ?? '',
      expiresAt: data.account_expires_at ? new Date(data.account_expires_at) : request.expiresAt,
    }
  }

  async createCardRequest(request: NewRequest) {
    const data = z.object({ authorization_url: z.url() }).parse(
      await this.#call('POST', '/transaction/initialize', {
        ...this.#base(request),
        channels: ['card'],
      }),
    )
    return { checkoutUrl: data.authorization_url }
  }

  async verify(reference: string): Promise<Verified | null> {
    try {
      const data = await this.#call('GET', `/transaction/verify/${encodeURIComponent(reference)}`)
      return toVerified(transactionSchema.parse(data))
    } catch (error) {
      // "Transaction reference not found": nothing paid yet.
      if (error instanceof ProviderError && error.code === 'rejected') return null
      throw error
    }
  }

  async listSettlements(since: string): Promise<Settlement[]> {
    const data = await this.#call('GET', `/settlement?from=${since}T00:00:00.000Z&perPage=100`)
    return z.array(settlementSchema).parse(data).map(toSettlement)
  }

  verifyWebhook(rawBody: string, signature: string): boolean {
    return signatureMatches(rawBody, signature, this.#key)
  }
}
