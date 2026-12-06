// What the minibar procedures share (spec: docs/specs/stage-2-minibar.md): the housekeeping switch,
// who may read, edit and post, and the errors in the spec's words.
import { ORPCError } from '@orpc/server'
import { MINIBAR_NO_GUEST } from '@vento/shared'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type Scope = { organizationId: string; propertyId: string }

export const POST_ONLY =
  'Only room attendants, supervisors and the GM post minibar items. Ask your supervisor.'
export const EDIT_ONLY = 'Only a housekeeping supervisor or GM changes minibar prices.'
export const READ_ONLY = "You can't see the minibar price list here. Ask your GM."
export const LATE_ONLY = 'Only the front desk resolves late charges. Ask the front desk.'

export function requirePost(access: Access): void {
  requireFeature(access, 'housekeeping')
  requireFeature(access, 'front_desk')
  requirePermission(access, 'minibar.post', POST_ONLY)
}

export const canEditPrices = (access: Access) => can(access, 'housekeeping.assign')

export function requireRead(access: Access): void {
  requireFeature(access, 'housekeeping')
  if (!(canEditPrices(access) || can(access, 'rooms.setup') || can(access, 'minibar.post'))) {
    throw new ORPCError('FORBIDDEN', { message: READ_ONLY, data: { code: 'FORBIDDEN' } })
  }
}

export function requireEdit(access: Access): void {
  requireFeature(access, 'housekeeping')
  requirePermission(access, 'housekeeping.assign', EDIT_ONLY)
  // A setting, so it needs a personal sign-in, like checklists and room credits.
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'Minibar prices need your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
}

export function requireLate(access: Access): void {
  requireFeature(access, 'housekeeping')
  requireFeature(access, 'front_desk')
  requirePermission(access, 'folio.post', LATE_ONLY)
}

const make = (status: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND', code: string, message: string) =>
  new ORPCError(status, { message, data: { code } })

export const noGuest = (roomNumber: string) =>
  make('CONFLICT', 'MINIBAR_NO_GUEST', MINIBAR_NO_GUEST(roomNumber))

export const itemNotFound = () =>
  make('NOT_FOUND', 'MINIBAR_ITEM_NOT_FOUND', "We couldn't find that minibar item at this hotel.")

export const itemGone = () =>
  make(
    'CONFLICT',
    'MINIBAR_ITEM_GONE',
    'An item is no longer on the minibar list. Check the list and post again.',
  )

export const nameTaken = (name: string) =>
  make('CONFLICT', 'MINIBAR_NAME_TAKEN', `${name} is already on the minibar list.`)

export const listFull = (max: number) =>
  make('CONFLICT', 'MINIBAR_LIST_FULL', `The minibar list holds up to ${max} items.`)

export const roomNotFound = () =>
  make('NOT_FOUND', 'MINIBAR_ROOM_NOT_FOUND', "We couldn't find that room at this hotel.")

export const lateChargeNotFound = () =>
  make('NOT_FOUND', 'LATE_CHARGE_NOT_FOUND', "We couldn't find that late charge.")

export const ownLateCharge = () =>
  new ORPCError('FORBIDDEN', {
    message: 'You posted this minibar charge, so someone else at the desk resolves it.',
    data: { code: 'OWN_LATE_CHARGE' },
  })

export const lateChargeResolved = (byName: string) =>
  make('CONFLICT', 'LATE_CHARGE_RESOLVED', `${byName} already resolved this late charge.`)
