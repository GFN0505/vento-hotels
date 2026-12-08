// For tests: a Paystack stand-in in memory. Keys in `keys` are accepted; transactions are set by the
// test (`pay`) and returned by Verify; `failNext` makes the next call fail with a code; webhooks are
// signed with the real HMAC so the route's check runs for real.
import type { ProviderKind } from '@vento/shared'
import { signatureMatches } from '../integrations/paystack/mapping.ts'
import {
  type NewRequest,
  type PaymentProvider,
  ProviderError,
  type ProviderErrorCode,
  type Settlement,
  type TransferAccount,
  type Verified,
} from './payments.ts'

export class MemoryPaystack {
  readonly keys = new Set<string>()
  readonly transactions = new Map<string, Verified>()
  readonly requests: NewRequest[] = []
  readonly settlements: Settlement[] = []
  failNext: ProviderErrorCode | null = null
  verifyCalls = 0

  provider(secretKey: string, kind: ProviderKind = 'paystack'): PaymentProvider {
    const memory = this
    const fail = () => {
      if (memory.failNext) {
        const code = memory.failNext
        memory.failNext = null
        throw new ProviderError(code, 'test')
      }
    }
    return {
      kind,
      async verifyKey() {
        fail()
        if (!memory.keys.has(secretKey)) throw new ProviderError('key_rejected', '401')
        return { businessName: 'Kora Hospitality Ltd (Paystack)' }
      },
      async createTransferRequest(request): Promise<TransferAccount> {
        fail()
        memory.requests.push(request)
        return {
          accountNumber: '9912345678',
          bankName: 'Paystack-Titan',
          accountName: 'Kora Hospitality Ltd',
          expiresAt: request.expiresAt,
        }
      },
      async createCardRequest(request) {
        fail()
        memory.requests.push(request)
        return { checkoutUrl: `https://checkout.paystack.test/${request.reference}` }
      },
      async createCheckoutRequest(request) {
        fail()
        memory.requests.push(request)
        return { checkoutUrl: `https://checkout.paystack.test/${request.reference}` }
      },
      async verify(reference) {
        memory.verifyCalls++
        fail()
        return memory.transactions.get(reference) ?? null
      },
      async listSettlements() {
        fail()
        return memory.settlements
      },
      verifyWebhook(rawBody, signature) {
        return signatureMatches(rawBody, signature, secretKey)
      },
    }
  }
}
