// Kitchen display and tickets (Stage 3 brick 3, spec: docs/specs/stage-3-kitchen-display.md). The
// display's procedures are public: the browser's kitchen_display device cookie is what lets them in
// (no PIN, plan ⚑ 3). `print.ticket` is the sending tablet's record of an offline print.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  bumpInputSchema,
  displayPrintedInputSchema,
  kitchenBoardSchema,
  printTicketInputSchema,
  setPrintingInputSchema,
} from '../kitchen.ts'

const ok = z.object({ ok: z.literal(true) })

export const kitchenContract = {
  kitchen: {
    board: oc.output(kitchenBoardSchema),
    bump: oc.input(bumpInputSchema).output(ok),
    printed: oc.input(displayPrintedInputSchema).output(ok),
    setPrinting: oc.input(setPrintingInputSchema).output(ok),
  },
  print: {
    ticket: oc.input(printTicketInputSchema).output(z.object({ tickets: z.number().int() })),
  },
}
