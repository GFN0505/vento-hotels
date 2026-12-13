// Who reads and who changes travel agents (spec: "Permissions"): readers are the corporate
// accounts' readers (front desk, sales and managers), changes need corporate.manage. Both need the
// guests & sales module (decision 0021), checked first.
import { CORPORATE_READERS } from '@vento/shared'
import { type Access, can, requireFeature } from '../tenancy/access.ts'
import { MANAGE_ONLY, noPermission, READ_ONLY } from './errors.ts'

export const readsAgents = (access: Access): boolean =>
  CORPORATE_READERS.some((key) => can(access, key))

export function requireAgentRead(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!readsAgents(access)) throw noPermission(READ_ONLY)
}

export function requireAgentManage(access: Access): void {
  requireFeature(access, 'guests_sales')
  if (!can(access, 'corporate.manage')) throw noPermission(MANAGE_ONLY)
}
