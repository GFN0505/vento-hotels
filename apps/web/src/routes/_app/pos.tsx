// Restaurant & bar › Orders (spec: docs/specs/stage-3-take-orders.md, design #11 POSTables, POSOrder):
// the table map and the order screen, full screen for a tablet. ?outlet= picks the outlet (a tablet
// opens at its home outlet); ?check= opens a check. The page loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { PosPage } from '@/components/pos/orders/pos-page'

type PosSearch = { outlet?: string | undefined; check?: string | undefined }

const id = (value: unknown) =>
  typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : undefined

export const Route = createFileRoute('/_app/pos')({
  staticData: { title: 'Orders' },
  validateSearch: (search: Record<string, unknown>): PosSearch => {
    const outlet = id(search.outlet)
    const check = id(search.check)
    return { ...(outlet ? { outlet } : {}), ...(check ? { check } : {}) }
  },
  component: () => (
    <FeatureGate feature="restaurant_pos">
      <PosPage />
    </FeatureGate>
  ),
})
