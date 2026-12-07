// Lost and found (spec: docs/specs/stage-2-lost-and-found.md). Anyone with lost_found.log logs a
// found item, online or from the phone's outbox with its photo, and sees the list; people with
// lost_found.manage see the stay it came from and record Guest contacted, Move, Returned and
// Dispose (a personal sign-in and a connection). Behind the housekeeping switch.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  contactedLostItemInputSchema,
  disposeLostItemInputSchema,
  loggedLostItemSchema,
  logLostItemInputSchema,
  lostItemDetailSchema,
  lostItemIdInputSchema,
  lostItemPhotoLinkSchema,
  lostItemRetentionSchema,
  lostItemsInputSchema,
  lostItemsPageSchema,
  moveLostItemInputSchema,
  returnLostItemInputSchema,
  roomLostItemSchema,
  roomLostItemsInputSchema,
  setLostItemRetentionInputSchema,
} from '../lost-and-found.ts'
import { boardInputSchema } from './housekeeping.ts'

export const lostItemsContract = {
  lostItems: {
    log: oc.input(logLostItemInputSchema).output(loggedLostItemSchema),
    list: oc.input(lostItemsInputSchema).output(lostItemsPageSchema),
    get: oc.input(lostItemIdInputSchema).output(lostItemDetailSchema),
    contacted: oc.input(contactedLostItemInputSchema).output(lostItemDetailSchema),
    move: oc.input(moveLostItemInputSchema).output(lostItemDetailSchema),
    return: oc.input(returnLostItemInputSchema).output(lostItemDetailSchema),
    dispose: oc.input(disposeLostItemInputSchema).output(lostItemDetailSchema),
    photo: oc.input(lostItemIdInputSchema).output(lostItemPhotoLinkSchema),
    // Items found in one room on the business date (the room page).
    room: oc.input(roomLostItemsInputSchema).output(z.array(roomLostItemSchema)),
    // The hotel's rooms to pick from, and its recently used storage places.
    options: oc.input(boardInputSchema).output(
      z.object({
        rooms: z.array(z.object({ id: idSchema, number: z.string(), floor: z.number().int() })),
        places: z.array(z.string()),
      }),
    ),
    retention: oc.output(lostItemRetentionSchema),
    setRetention: oc.input(setLostItemRetentionInputSchema).output(lostItemRetentionSchema),
  },
}
