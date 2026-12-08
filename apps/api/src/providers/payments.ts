// Payment providers sit behind this interface (decision 0011, decision 0034), like EmailProvider.
// Domain code (requests, recording, settlements) only sees these types; Paystack's own client lives
// in integrations/paystack and is never imported by domain code. Amounts here are naira strings;
// the provider converts to its own units (kobo for Paystack).
import type { ProviderKind } from '@vento/shared'

export type ProviderErrorCode =
  | 'key_rejected'
  | 'unavailable'
  | 'amount_too_large'
  | 'amount_too_small'
  | 'rejected'
  // Paystack has no transaction with this reference (Verify): nothing paid yet.
  | 'not_found'

// What a provider call can fail with, in our words; never carries the key or the raw payload.
export class ProviderError extends Error {
  readonly code: ProviderErrorCode
  // The provider's own error code or HTTP status, for the audit event and logs.
  readonly detail: string

  constructor(code: ProviderErrorCode, detail: string) {
    super(`Payment provider: ${code} (${detail})`)
    this.code = code
    this.detail = detail
  }
}

// Ids only (NDPA: the provider gets nothing about the guest but what they type on its own page).
export type RequestMetadata = {
  organizationId: string
  propertyId: string
  entityId: string
  requestId: string
}

export type NewRequest = {
  reference: string
  // What the guest pays, in naira.
  gross: string
  email: string
  expiresAt: Date
  metadata: RequestMetadata
}

export type TransferAccount = {
  accountNumber: string
  bankName: string
  accountName: string
  expiresAt: Date
}

// A transaction as Verify returns it, mapped.
export type Verified = {
  status: 'success' | 'pending' | 'failed' | 'abandoned' | 'reversed' | 'unknown'
  reference: string
  // Paystack's transaction id.
  transactionId: string
  currency: string
  // What the guest paid, in naira, and Paystack's fee.
  amount: string
  fee: string | null
  channel: 'bank_transfer' | 'card' | 'other'
  cardBrand: string | null
  cardLast4: string | null
  senderBank: string | null
  metadata: { [K in keyof RequestMetadata]?: string | undefined }
  paidAt: Date | null
}

export type Settlement = {
  id: string
  // The date Paystack paid it out (YYYY-MM-DD, Lagos).
  settledOn: string
  netTotal: string
  status: string
}

export interface PaymentProvider {
  readonly kind: ProviderKind
  // An authenticated read with the key: the business name Paystack holds, or key_rejected.
  verifyKey(): Promise<{ businessName: string | null }>
  createTransferRequest(request: NewRequest): Promise<TransferAccount>
  createCardRequest(request: NewRequest): Promise<{ checkoutUrl: string }>
  // The booking site's checkout (Stage 4 brick 2): every channel the account offers (card, bank
  // transfer, USSD) on the provider's own page, which sends the guest back to `callbackUrl`.
  createCheckoutRequest(
    request: NewRequest & { callbackUrl: string },
  ): Promise<{ checkoutUrl: string }>
  // null when the provider has no transaction with this reference (yet).
  verify(reference: string): Promise<Verified | null>
  listSettlements(since: string): Promise<Settlement[]>
  verifyWebhook(rawBody: string, signature: string): boolean
}

// What the server builds a provider from: a connection's kind and its (unsealed) key, for one call.
export type ProviderTarget = { kind: ProviderKind; secretKey: string; connectionId: string | null }
export type PaymentProviders = (target: ProviderTarget) => PaymentProvider
