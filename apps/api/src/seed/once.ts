// What the demo's once scripts share (opening-checks-once.ts, opening-invoice-hotels-once.ts): the
// four hotels by name, and a demo person's whole-group access to act as.
import { memberRoleSchema } from '@vento/shared'
import { and, eq, like } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import type { Access } from '../tenancy/access.ts'
import { accessFor } from './reservations.ts'

export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]

export const HOTELS = {
  vi: 'Kora Victoria Island',
  ikeja: 'Kora Ikeja GRA',
  abuja: 'Kora Abuja',
  ph: 'Kora Port Harcourt',
} as const
export type HotelKey = keyof typeof HOTELS

export async function personAccess(
  tx: Tx,
  organizationId: string,
  hotelIds: Record<HotelKey, string>,
  where: { role?: string; email?: string },
): Promise<Access> {
  const [row] = await tx
    .select({
      userId: users.id,
      memberId: members.id,
      name: users.name,
      role: members.role,
    })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, organizationId),
        where.role ? eq(members.role, where.role) : undefined,
        where.email ? like(users.email, `${where.email}@%`) : undefined,
      ),
    )
    .limit(1)
  if (!row) throw new Error(`The demo needs ${where.email ?? where.role}`)
  const access = await accessFor(
    tx,
    { organizationId, hotels: hotelIds },
    { ...row, role: memberRoleSchema.parse(row.role) },
  )
  return { ...access, allProperties: true, propertyIds: Object.values(hotelIds) }
}
