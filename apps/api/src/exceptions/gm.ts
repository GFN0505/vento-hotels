// The hotel's GM, whom "Ask" sends a note to (spec: stage-2-quick-turns.md): the member with the GM
// role who works at that hotel (given it, or every hotel). Several: the first by name. None: null,
// and the panel offers "Add note" only.
import { and, asc, eq, exists, or } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { members, users } from '../db/schema/auth.ts'
import { memberProperties } from '../db/schema/tenancy.ts'

export async function hotelGm(
  db: Pick<Database, 'select'>,
  organizationId: string,
  propertyId: string,
): Promise<{ memberId: string; name: string } | null> {
  const [row] = await db
    .select({ memberId: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, organizationId),
        eq(members.role, 'general_manager'),
        or(
          eq(members.allProperties, true),
          exists(
            db
              .select({ id: memberProperties.id })
              .from(memberProperties)
              .where(
                and(
                  eq(memberProperties.memberId, members.id),
                  eq(memberProperties.propertyId, propertyId),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(users.name))
    .limit(1)
  return row ?? null
}
