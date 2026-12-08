// PaystackProvider: a typed fetch wrapper over Paystack's REST API for one connection's secret key
// (never logged; errors carry Paystack's status and our code only). One retry on
// a network error or a 5xx with the same reference, so Paystack's idempotency on the reference
// keeps a retry from making two transactions. The call and its retry share one 6-second budget, so
// the server answers before the desk gives up at 8. Endpoints as Paystack's docs (paystack.com/docs)
// describe them: Charge with bank_transfer (Pay with Transfer), Initialize Transaction (card link, the booking site's checkout),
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

// The whole call, retry included: well inside the desk's PAYSTACK_RULES.answerSeconds (8 s).
export const PAYSTACK_CALL_BUDGET_MS = (PAYSTACK_RULES.answerSeconds - 2) * 1000
const MIN_RETRY_MS = 1500

export type PaystackSettings = {
  apiBase: string
  // Tests stand in for the network.
  fetch?: typeof fetch
  // The whole call's budget (retry included).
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
  // Down, refusing us (403) or rate-limiting (429): retried, and visible as Paystack not answering.
  if (status >= 500 || status === 403 || status === 429) {
    return new ProviderError('unavailable', String(status))
  }
  if (status === 404 || /reference not found|transaction not found/i.test(message)) {
    return new ProviderError('not_found', String(status))
  }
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

  // One budget for the call and its retry, under the desk's 8 seconds, so the server always answers
  // (account, or failed) before the desk falls back: a request is never left waiting unseen.
  async #call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    retried = false,
    deadline = Date.now() + (this.#settings.timeoutMs ?? PAYSTACK_CALL_BUDGET_MS),
  ): Promise<unknown> {
    const doFetch = this.#settings.fetch ?? fetch
    const left = deadline - Date.now()
    if (left <= 0) throw new ProviderError('unavailable', 'timeout')
    const canRetry = !retried && left > MIN_RETRY_MS
    let response: Response
    try {
      response = await doFetch(`${this.#settings.apiBase}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.#key}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        // The first try leaves time for one retry.
        signal: AbortSignal.timeout(retried ? left : Math.max(MIN_RETRY_MS, left / 2)),
      })
    } catch {
      if (canRetry) return this.#call(method, path, body, true, deadline)
      throw new ProviderError('unavailable', 'network')
    }
    if (response.status >= 500 && canRetry) return this.#call(method, path, body, true, deadline)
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

  // Initialize Transaction with no channel list (every channel the account has on) and our page to
  // come back to; Paystack adds its reference to that address, which we never read.
  async createCheckoutRequest(request: NewRequest & { callbackUrl: string }) {
    const data = z.object({ authorization_url: z.url() }).parse(
      await this.#call('POST', '/transaction/initialize', {
        ...this.#base(request),
        callback_url: request.callbackUrl,
      }),
    )
    return { checkoutUrl: data.authorization_url }
  }

  async verify(reference: string): Promise<Verified | null> {
    try {
      const data = await this.#call('GET', `/transaction/verify/${encodeURIComponent(reference)}`)
      return toVerified(transactionSchema.parse(data))
    } catch (error) {
      // Only "no such transaction" means nothing paid yet; anything else is thrown and retried.
      if (error instanceof ProviderError && error.code === 'not_found') return null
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
