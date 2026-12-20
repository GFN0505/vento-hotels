// Leave (spec: docs/specs/stage-5-leave.md), behind the Rosters & attendance switch. For signed-in
// members only; no input carries an organizationId.
import { oc } from '@orpc/contract'
import {
  approveLeaveSchema,
  decideLeaveSchema,
  enterLeaveSchema,
  leaveBalancesInputSchema,
  leaveBalancesSchema,
  leaveEntitlementsInputSchema,
  leaveEntitlementsSchema,
  leaveListInputSchema,
  leaveListSchema,
  leaveRequestSchema,
  leaveStaffInputSchema,
  leaveStaffSchema,
  saveLeaveEntitlementsSchema,
} from '../leave.ts'

// `data.code` on errors from these procedures.
export const LEAVE_ERROR_CODES = [
  'FEATURE_OFF',
  'FORBIDDEN',
  'PERSONAL_SIGN_IN',
  'LEAVE_NOT_FOUND',
  'EMPLOYEE_NOT_FOUND',
  'COMPANY_NOT_FOUND',
  'LEAVE_CHANGED',
  'OWN_LEAVE',
  'OWN_ENTRY',
  'LEAVE_DECIDED',
  'LEAVE_OVERLAPS',
  'NOT_EMPLOYED',
  'CASUAL_LEAVE',
  'NOT_ENOUGH_LEFT',
  'LEAVE_PAID',
  'BELOW_MINIMUM',
] as const
export type LeaveErrorCode = (typeof LEAVE_ERROR_CODES)[number]

export const leaveContract = {
  leave: {
    list: oc.input(leaveListInputSchema).output(leaveListSchema),
    staff: oc.input(leaveStaffInputSchema).output(leaveStaffSchema),
    enter: oc.input(enterLeaveSchema).output(leaveRequestSchema),
    approve: oc.input(approveLeaveSchema).output(leaveRequestSchema),
    decline: oc.input(decideLeaveSchema).output(leaveRequestSchema),
    cancel: oc.input(decideLeaveSchema).output(leaveRequestSchema),
    balances: oc.input(leaveBalancesInputSchema).output(leaveBalancesSchema),
    entitlements: oc.input(leaveEntitlementsInputSchema).output(leaveEntitlementsSchema),
    saveEntitlements: oc.input(saveLeaveEntitlementsSchema).output(leaveEntitlementsSchema),
  },
}
