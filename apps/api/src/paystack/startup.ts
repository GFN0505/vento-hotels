// The API refuses to start with a Demo Paystack connection anywhere but a local server or tests:
// demo "payments" there would read as real money (decision 0034).
import { eq, sql } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { paymentProviderConnections } from '../db/schema/paystack.ts'

export async function refuseDemoConnections(db: Pick<Database, 'select'>) {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(paymentProviderConnections)
    .where(eq(paymentProviderConnections.provider, 'demo'))
  if ((row?.count ?? 0) > 0) {
    throw new Error('A Demo Paystack connection exists; it is allowed on local servers only')
  }
}
