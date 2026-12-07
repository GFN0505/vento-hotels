// What the outlet and menu procedures share (spec: docs/specs/stage-3-outlets-and-menus.md): the
// restaurant_pos switch, who may read and change what, and the errors in the spec's words.
import { ORPCError } from '@orpc/server'
import { POS_MENU_READERS } from '@vento/shared'
import { type Access, can, requireFeature, requirePermission } from '../tenancy/access.ts'

export type Scope = { organizationId: string; propertyId: string }

export const SETUP_ONLY =
  'Only the F&B manager or the GM sets up outlets and the menu. Ask your GM.'
export const MENU_ONLY = "You can't see this hotel's menu. Ask your F&B manager."

export const canSetUp = (access: Access) => can(access, 'pos.setup')

export function requireSetupRead(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requirePermission(access, 'pos.setup', SETUP_ONLY)
}

// A change to setup needs a personal sign-in, like rooms, rates and minibar prices.
export function requireSetup(access: Access): void {
  requireSetupRead(access)
  if (access.deviceId) {
    throw new ORPCError('FORBIDDEN', {
      message:
        'Menu and outlet changes need your own sign-in, not a shared device. Sign in with your password.',
      data: { code: 'PERSONAL_SIGN_IN_REQUIRED' },
    })
  }
}

// Available on or off: the F&B manager may flip it on the restaurant tablet when the kitchen runs
// out, so a PIN session is enough.
export const requireAvailable = requireSetupRead

export function requireMenuRead(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  if (!POS_MENU_READERS.some((permission) => can(access, permission))) {
    throw new ORPCError('FORBIDDEN', { message: MENU_ONLY, data: { code: 'FORBIDDEN' } })
  }
}

const make = (status: 'BAD_REQUEST' | 'CONFLICT' | 'NOT_FOUND', code: string, message: string) =>
  new ORPCError(status, { message, data: { code } })

export const notFound = (what: 'outlet' | 'table' | 'station' | 'category' | 'item') =>
  make(
    'NOT_FOUND',
    `POS_${what.toUpperCase()}_NOT_FOUND`,
    `We couldn't find that ${what} at this hotel. Refresh and try again.`,
  )

// "Calabash restaurant is already an outlet here." / "Grilled tilapia is already on the menu."
export const nameTaken = (
  what: 'outlet' | 'table' | 'station' | 'category' | 'item',
  name: string,
) =>
  make(
    'CONFLICT',
    'POS_NAME_TAKEN',
    {
      outlet: `${name} is already an outlet at this hotel.`,
      table: `There's already a table ${name} at this outlet.`,
      station: `${name} is already a station at this hotel.`,
      category: `${name} is already a category on the menu.`,
      item: `${name} is already on the menu.`,
    }[what],
  )

export const tooMany = (what: string, max: number) =>
  make('CONFLICT', 'POS_LIMIT', `A hotel can have up to ${max} ${what}.`)

// Archiving something items still use: they move first, so no item is left without one.
export const stillUsed = (name: string, items: number, what: 'category' | 'station') =>
  make(
    'CONFLICT',
    'POS_IN_USE',
    items === 1
      ? `1 item ${what === 'station' ? 'goes to' : 'is in'} ${name}. Move it to another ${what} first.`
      : `${items} items ${what === 'station' ? 'go to' : 'are in'} ${name}. Move them to another ${what} first.`,
  )

export const restoreBlocked = (message: string) => make('CONFLICT', 'POS_RESTORE_BLOCKED', message)

// "2 items are sold only at Pool bar. Move or archive these items first."
export const onlySoldAt = (outlet: string, items: number) =>
  make(
    'CONFLICT',
    'POS_IN_USE',
    `${items === 1 ? '1 item is' : `${items} items are`} sold only at ${outlet}. Move or archive ${items === 1 ? 'it' : 'these items'} first.`,
  )
