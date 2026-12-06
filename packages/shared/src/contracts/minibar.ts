// Minibar (spec: docs/specs/stage-2-minibar.md). The price list per hotel is read by whoever posts
// or sets up housekeeping and edited with housekeeping.assign; attendants, supervisors and GMs post
// with minibar.post, online or from the phone's outbox; the desk resolves late charges with
// folio.post. Behind the housekeeping switch.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  archiveMinibarItemInputSchema,
  lateChargesSchema,
  minibarItemSchema,
  minibarListSchema,
  minibarPostedSchema,
  postMinibarInputSchema,
  resolveLateChargeInputSchema,
  saveMinibarItemInputSchema,
} from '../minibar.ts'
import { boardInputSchema } from './housekeeping.ts'

export const minibarContract = {
  minibar: {
    items: oc.input(boardInputSchema).output(minibarListSchema),
    saveItem: oc.input(saveMinibarItemInputSchema).output(minibarItemSchema),
    archiveItem: oc.input(archiveMinibarItemInputSchema).output(z.object({ id: idSchema })),
    post: oc.input(postMinibarInputSchema).output(minibarPostedSchema),
    lateCharges: oc.input(boardInputSchema).output(lateChargesSchema),
    resolveLateCharge: oc.input(resolveLateChargeInputSchema).output(z.object({ id: idSchema })),
  },
}
