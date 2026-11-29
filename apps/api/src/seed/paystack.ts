// The demo's Paystack (spec: stage-1-paystack-desk-payments.md, "Demo seed"), through the Paystack
// services as on a local server (Demo Paystack, no network), on the seed's business date D:
// - Kora Hospitality Ltd: Demo Paystack connected by Kunle Ade, paying into Zenith ••••4471, fee
//   paid by the guest, the default fee rates. Kora Hotels Abuja Ltd and Kora PH Ltd: not connected.
// - Mr Rasheed Shittu (402, arriving D+1): a ₦150,000.00 deposit by Paystack transfer, asked by
//   Chiamaka on her open shift 1 (the guest paid ₦152,000.00), Confirmed by Paystack.
// - Mrs Dubois' Folio B: a ₦100,000.00 transfer request by Chiamaka that expired; nothing posted.
// - Paystack's settlement of D's payments (₦150,000.00, net of fees) fetched; its bank line is in
//   the D+1 statement file the CLI writes (paystackSettlementCsv).
import { newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { guests, stays } from '../db/schema/reservations.ts'
import { connectPaystack } from '../paystack/connection.ts'
import type { PaystackDeps } from '../paystack/context.ts'
import { demoOutcome } from '../paystack/demo.ts'
import { createPaymentRequest } from '../paystack/requests.ts'
import { syncSettlements } from '../paystack/settlements.ts'
import { DemoProvider } from '../providers/demo-payments.ts'
import type { Access } from '../tenancy/access.ts'
import { zenithAccount } from './matching.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export type PaystackSeedContext = {
  organizationId: string
  vi: string
  kunle: Access
  chiamaka: Access
}

async function stayOf(tx: Tx, organizationId: string, lastName: string, firstName: string) {
  const [row] = await tx
    .select({ id: stays.id })
    .from(stays)
    .innerJoin(guests, eq(guests.id, stays.guestId))
    .where(
      and(
        eq(stays.organizationId, organizationId),
        eq(guests.lastName, lastName),
        eq(guests.firstName, firstName),
      ),
    )
  if (!row) throw new Error(`The demo needs ${firstName} ${lastName}'s stay`)
  return row.id
}

export async function seedPaystack(tx: Tx, context: PaystackSeedContext): Promise<string[]> {
  const db = tx as unknown as Database
  const deps: PaystackDeps = {
    db,
    // The seed sends no email: the owners' "Paystack connected" notice is for real changes.
    email: { send: async () => {} },
    webOrigin: '',
    payments: {
      providers: (target) => new DemoProvider(db, target.connectionId),
      publicBaseUrl: 'http://localhost:5180',
      demoAllowed: true,
      customerEmailDomain: 'guests.vento.invalid',
    },
  }
  const kunle: Access = { ...context.kunle, allProperties: true }
  await connectPaystack(deps, kunle, {
    propertyId: context.vi,
    demo: true,
    paysIntoBankAccountId: await zenithAccount(tx, context.organizationId),
    feePayer: 'guest',
  })
  const chiamaka = context.chiamaka
  const shittu = await stayOf(tx, context.organizationId, 'Shittu', 'Rasheed')
  const deposit = await createPaymentRequest(deps, chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: shittu,
    kind: 'transfer',
    applied: '150000.00',
  })
  await demoOutcome(deps, chiamaka, { id: deposit.id, outcome: 'pay' })
  const dubois = await stayOf(tx, context.organizationId, 'Dubois', 'Claire')
  const expired = await createPaymentRequest(deps, chiamaka, {
    idempotencyKey: newId(),
    id: newId(),
    stayId: dubois,
    letter: 'B',
    kind: 'transfer',
    applied: '100000.00',
  })
  await demoOutcome(deps, chiamaka, { id: expired.id, outcome: 'expire' })
  await syncSettlements(deps, { organizationId: context.organizationId })
  return [
    "Paystack (Demo Paystack, local only): Mr Rasheed Shittu's ₦150,000.00 deposit Confirmed by Paystack; an expired ₦100,000.00 transfer on Mrs Dubois' Folio B; as Chiamaka, Take payment › Card or Bank transfer shows the fee and the demo box",
  ]
}
