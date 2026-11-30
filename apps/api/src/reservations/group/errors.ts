// Group errors (brick 14), with a `data.code` the web app can react to.
import { ORPCError } from '@orpc/server'

const conflict = (code: string, message: string, data: Record<string, unknown> = {}) =>
  new ORPCError('CONFLICT', { message, data: { code, ...data } })

export const notAGroup = () =>
  new ORPCError('NOT_FOUND', {
    message: "This booking isn't a group.",
    data: { code: 'NOT_A_GROUP' },
  })

export const nameToCome = () =>
  conflict('NAME_TO_COME', 'Add the guest’s name first. Open the group to add it.')

export const roomNotNameable = (status: string) =>
  conflict(
    'ROOM_NOT_NAMEABLE',
    status === 'checked_in' || status === 'checked_out'
      ? 'This room is already checked in. Its guest stays as they are.'
      : 'This room was cancelled or marked no-show.',
  )

export const sameGuestTwice = (name: string) =>
  conflict(
    'GUEST_IN_TWO_ROOMS',
    `${name} is already in another room of this group on those nights.`,
  )

export const masterNotSettleable = (message: string) => conflict('MASTER_NOT_SETTLEABLE', message)

export const noMasterFolio = () =>
  conflict('NO_MASTER_FOLIO', 'This group has no master folio: each guest pays.')

export const masterMoveRefused = () =>
  conflict('MASTER_MOVE', 'Postings can’t be moved to or from the master folio yet.')
