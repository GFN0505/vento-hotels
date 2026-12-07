// Assets & power (spec: docs/specs/stage-2-power-log.md, design #13 MaintPower): the power and
// diesel log beside the work orders board. The page itself loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { PowerPage } from '@/components/maintenance/power-page'

export const Route = createFileRoute('/_app/maintenance/power')({
  staticData: { title: 'Assets & power' },
  component: PowerPage,
})
