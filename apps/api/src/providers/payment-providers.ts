// The server's provider factory: Paystack over the network for a real connection, Demo Paystack
// (no network, local and test servers only) for a demo one.
import type { Database } from '../db/client.ts'
import { PaystackProvider } from '../integrations/paystack/client.ts'
import { DemoProvider } from './demo-payments.ts'
import type { PaymentProviders } from './payments.ts'

export function createPaymentProviders(options: {
  db: Database
  apiBase: string
}): PaymentProviders {
  return (target) =>
    target.kind === 'demo'
      ? new DemoProvider(options.db, target.connectionId)
      : new PaystackProvider(target.secretKey, { apiBase: options.apiBase })
}
