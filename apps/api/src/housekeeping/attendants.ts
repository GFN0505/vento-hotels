// Who can be given rooms at a hotel (spec: docs/specs/stage-2-assign-rooms.md): its room attendants
// and housekeeping supervisors (supervisors clean too), with every hotel or this one in their
// access. No rosters yet, so "on shift" is everyone who works here.
import { ATTENDANT_ROLES } from '@vento/shared'
import { and, asc, eq, exists, inArray, or } from 'drizzle-orm'
import { members, users } from '../db/schema/auth.ts'
import { memberProperties } from '../db/schema/tenancy.ts'
import type { Reader } from '../reservations/context.ts'

export type Attendant = { id: string; name: string }

export async function hotelAttendants(
  db: Reader,
  scope: { organizationId: string; propertyId: string },
): Promise<Attendant[]> {
  return db
    .select({ id: members.id, name: users.name })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .where(
      and(
        eq(members.organizationId, scope.organizationId),
        inArray(members.role, [...ATTENDANT_ROLES]),
        or(
          eq(members.allProperties, true),
          exists(
            db
              .select({ id: memberProperties.id })
              .from(memberProperties)
              .where(
                and(
                  eq(memberProperties.memberId, members.id),
                  eq(memberProperties.propertyId, scope.propertyId),
                ),
              ),
          ),
        ),
      ),
    )
    .orderBy(asc(users.name))
}
