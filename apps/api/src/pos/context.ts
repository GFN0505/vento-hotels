// What the outlet and menu procedures share (spec: docs/specs/stage-3-outlets-and-menus.md): the
// restaurant_pos switch, who may read and change what, and the errors in the spec's words.
import { ORPCError } from '@orpc/server'
import { noGuestInRoomWords, POS_MENU_READERS } from '@vento/shared'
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

export const notFound = (what: 'outlet' | 'table' | 'station' | 'category' | 'item' | 'room') =>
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

// Take orders and send (Stage 3 brick 2, spec: docs/specs/stage-3-take-orders.md) -----------------

export const ORDER_ONLY =
  'Only waiters, cashiers and F&B managers take orders. Ask your F&B manager.'
export const VOID_ONLY =
  'Only waiters, cashiers and F&B managers remove items. Ask your F&B manager.'

// Open checks, add lines, covers and Send: in a PIN session and offline too.
export function requireOrder(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requirePermission(access, 'pos.order', ORDER_ONLY)
}

export function requireVoidUnsent(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requirePermission(access, 'pos.void_before_send', VOID_ONLY)
}

export const checkNotFound = () =>
  make('NOT_FOUND', 'POS_CHECK_NOT_FOUND', "We couldn't find that check at this hotel.")

export const lineNotFound = () =>
  make('NOT_FOUND', 'POS_LINE_NOT_FOUND', "We couldn't find that item on this check.")

// The same id used for something else: a tablet's bug, never a person's.
export const idReused = () =>
  make('CONFLICT', 'IDEMPOTENCY_CONFLICT', 'This change was already saved differently.')

export const notSoldHere = (item: string, outlet: string) =>
  make('CONFLICT', 'POS_NOT_SOLD_HERE', `${item} isn't sold at ${outlet}.`)

export const choiceProblem = (message: string) => make('BAD_REQUEST', 'POS_CHOICE', message)

export const lineSent = () =>
  make(
    'CONFLICT',
    'POS_LINE_SENT',
    "This item is with the kitchen. Void it after send, with a manager's PIN.",
  )

export const checkFull = () =>
  make('CONFLICT', 'POS_LIMIT', 'A check can have up to 200 items. Open another check.')

// Room service (brick 6b): an order is only taken for a room with a guest in house.
export const roomNotInHouse = (room: string) =>
  make('CONFLICT', 'POS_ROOM_NOT_IN_HOUSE', noGuestInRoomWords(room))

// A room-service order goes to its own room's folio, or is paid another way (brick 6b).
export const roomOrderElsewhere = (room: string) =>
  make(
    'CONFLICT',
    'POS_ROOM_ORDER_ELSEWHERE',
    `This order is for Room ${room}. Post it to Room ${room} or take another payment.`,
  )

// Send re-checks the guest is still in the room (brick 6b).
export const roomCheckedOut = (room: string) =>
  make(
    'CONFLICT',
    'POS_ROOM_CHECKED_OUT',
    `Room ${room} checked out. Take payment for this order or void it.`,
  )

export const noRoomTables = (hasTables = false) =>
  make(
    'CONFLICT',
    'POS_NO_TABLES',
    hasTables
      ? 'Room service takes orders by room number, so it has no tables. Remove its tables first.'
      : 'Room service takes orders by room number, so it has no tables.',
  )

export const kindLocked = (name: string) =>
  make(
    'CONFLICT',
    'POS_KIND_LOCKED',
    `${name} has open orders. Close them before changing it to or from room service.`,
  )

export const tableFull = () =>
  make('CONFLICT', 'POS_LIMIT', 'This table has 50 open checks. Close some first.')

export const notThisDevice = () =>
  make(
    'BAD_REQUEST',
    'POS_NOT_A_DEVICE',
    "This browser isn't a registered tablet. Register it in Settings › Devices first.",
  )

// Bills, splits and payments (Stage 3 brick 5, spec: docs/specs/stage-3-bills-and-payments.md) ----

export const PAY_ONLY = 'Only cashiers and managers take payments. Ask the cashier.'

// Billing, splitting and merging are table work: the waiter's own permission.
export const requireBill = requireOrder

export function requirePay(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requirePermission(access, 'payment.take', PAY_ONLY)
}

export const checkClosed = () =>
  make('CONFLICT', 'POS_CHECK_CLOSED', 'This check is already paid or merged. Open a new one.')

export const checkHasPayments = () =>
  make(
    'CONFLICT',
    'POS_CHECK_PAID_PART',
    'This check has a payment on it. Finish paying it before changing it.',
  )

export const splitProblem = (message: string) => make('BAD_REQUEST', 'POS_SPLIT', message)

export const mergeProblem = (message: string) => make('CONFLICT', 'POS_MERGE', message)

export const nothingToBill = () =>
  make('CONFLICT', 'POS_NOTHING_TO_BILL', 'There is nothing on this check to bill yet.')

export const exclusiveOutlet = (outlet: string) =>
  make(
    'CONFLICT',
    'POS_EXCLUSIVE_PRICES',
    `${outlet}'s prices don't include taxes. Billing for that outlet isn't available yet. Ask your GM.`,
  )

// Post to room (Stage 3 brick 6, spec: docs/specs/stage-3-post-to-room.md) ------------------------

export const POST_ONLY =
  'Only waiters, cashiers and F&B managers post to a room. Ask your F&B manager.'

// Needs the front desk too: it writes to the guest's folio.
export function requirePostToRoom(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requireFeature(access, 'front_desk')
  requirePermission(access, 'pos.post_to_room', POST_ONLY)
}

// The in-house list: for post to room, and for taking a room-service order by room (brick 6b).
export function requireInHouse(access: Access): void {
  requireFeature(access, 'restaurant_pos')
  requireFeature(access, 'front_desk')
  if (!can(access, 'pos.post_to_room')) requirePermission(access, 'pos.order', POST_ONLY)
}

export const noRoomGuest = (room: string) =>
  make(
    'CONFLICT',
    'POS_NO_ROOM_GUEST',
    `Room ${room} has no guest in house. Ask the guest to pay here, or send them to the front desk.`,
  )

export const roomChargesOff = (room: string) =>
  make(
    'CONFLICT',
    'POS_ROOM_CHARGES_OFF',
    `Room ${room} can't take room charges. Send the guest to the front desk.`,
  )

export const roomFolioClosed = (room: string) =>
  make(
    'CONFLICT',
    'POS_ROOM_FOLIO_CLOSED',
    `Room ${room}'s folio can't take charges. Send the guest to the front desk.`,
  )

export const postedWithPayments = () =>
  make(
    'CONFLICT',
    'POS_POST_PART_PAID',
    'This check has a payment on it. Finish paying it here; a part-paid check can’t go to a room.',
  )

export const overpaid = (owed: string) =>
  make('CONFLICT', 'POS_OVERPAID', `Only ${owed} is left to pay on this check. Refresh the check.`)

export const notBilled = () =>
  make('CONFLICT', 'POS_NOT_BILLED', 'Print the bill before taking payment.')
