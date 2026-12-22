// How a Home part decides whether to show (spec: stage-5-role-homes-polish.md, "Permissions decide
// tiles"): the module must be switched on for the group and the person must be able to open the
// list behind it. Reusing a module's own read keeps its checks; a FORBIDDEN from it (switched off,
// no permission, a PIN session where a personal sign-in is needed) drops the part rather than
// erroring the page. Anything else (a broken query, a hotel outside access) still fails loudly.
import { ORPCError } from '@orpc/server'
import type { Feature, Permission } from '@vento/shared'
import type { Database } from '../../db/client.ts'
import { type Access, can } from '../../tenancy/access.ts'

export type Db = Database

export const canAny = (access: Access, list: readonly Permission[]) =>
  list.some((permission) => can(access, permission))

export const isOn = (access: Pick<Access, 'features'>, feature: Feature) =>
  access.features.includes(feature)

export async function orNull<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch (error) {
    if (error instanceof ORPCError && error.code === 'FORBIDDEN') return null
    throw error
  }
}

// One hotel as a part reads it: the hotel's business date and time zone are "today".
export type WorkHotel = {
  id: string
  name: string
  entityId: string
  businessDate: string
  timeZone: string
  live: boolean
}
