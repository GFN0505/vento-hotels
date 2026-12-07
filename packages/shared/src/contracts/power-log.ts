// Power and diesel log (spec: docs/specs/stage-2-power-log.md): the Assets & power tab of the
// maintenance board. Maintenance and the GM log a business date's readings (online, or from the
// phone's outbox) and keep the hotel's generators; the GM and the owner set the target per occupied
// room. Behind the housekeeping switch, like work orders.
import { oc } from '@orpc/contract'
import {
  archiveGeneratorInputSchema,
  generatorSchema,
  powerLogInputSchema,
  powerLogSchema,
  savedPowerLogSchema,
  saveGeneratorInputSchema,
  savePowerLogInputSchema,
  setPowerTargetInputSchema,
} from '../power-log.ts'

export const powerLogContract = {
  powerLog: {
    get: oc.input(powerLogInputSchema).output(powerLogSchema),
    save: oc.input(savePowerLogInputSchema).output(savedPowerLogSchema),
    saveGenerator: oc.input(saveGeneratorInputSchema).output(generatorSchema),
    archiveGenerator: oc.input(archiveGeneratorInputSchema).output(generatorSchema),
    setTarget: oc.input(setPowerTargetInputSchema).output(powerLogSchema.shape.target),
  },
}
