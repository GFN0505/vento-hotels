// E-invoicing sits behind an interface (decisions 0011 and 0034): NRS e-invoicing (MBS) through an
// accredited provider is an open question in docs/DOMAIN.md. Until one is chosen, invoices are
// issued without a fiscal number and the no-op provider leaves them not submitted. A provider never
// changes an invoice's content: it only returns what to set, once, in the e-invoice columns.
export type EInvoiceSubmission = {
  invoiceId: string
  organizationId: string
  entityId: string
  number: string
  // The frozen InvoiceData and its SHA-256, exactly as issued.
  snapshot: unknown
  contentHash: string
}

export type EInvoiceResult = {
  status: string
  reference: string | null
  qr: string | null
  submittedAt: Date
}

export interface EInvoiceProvider {
  // Null: nothing was submitted (no provider, or the invoice isn't in scope).
  submit(invoice: EInvoiceSubmission): Promise<EInvoiceResult | null>
}

export class NoEInvoiceProvider implements EInvoiceProvider {
  async submit(_invoice: EInvoiceSubmission): Promise<EInvoiceResult | null> {
    return null
  }
}

let current: EInvoiceProvider = new NoEInvoiceProvider()

export const eInvoiceProvider = () => current

// Tests (and, later, start-up with a chosen provider) swap it here.
export function setEInvoiceProvider(provider: EInvoiceProvider): void {
  current = provider
}
