// Front desk › Transfers to confirm (decision 0053, spec: docs/specs/stage-6-pay-by-transfer.md):
// bookings awaiting a bank transfer at one hotel, and Confirm payment, which needs Take payment at
// that hotel and the person's own open shift. Behind front_desk; nothing carries an organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { idSchema } from '../ids.ts'
import {
  confirmedTransferSchema,
  confirmTransferInputSchema,
  transferCountSchema,
  transfersInputSchema,
  transfersSchema,
} from '../transfer-holds.ts'

export const bookingTransfersContract = {
  bookingTransfers: {
    list: oc.input(transfersInputSchema).output(transfersSchema),
    count: oc.input(z.object({ propertyId: idSchema })).output(transferCountSchema),
    confirm: oc.input(confirmTransferInputSchema).output(confirmedTransferSchema),
  },
}
