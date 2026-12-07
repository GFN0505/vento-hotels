// Restaurant & bar › Outlets and tables › Print QR (spec: docs/specs/stage-3-qr-menu.md): the A4 sheet
// of QR table cards for an outlet's menu on guests' phones, full screen so only the sheet prints.
// ?outlet= picks the outlet, ?per=table prints one card per table. The page loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { FeatureGate } from '@/components/feature-gate'
import { QrCardsPage, type QrCardsSearch } from '@/components/pos/qr-cards-page'

export const Route = createFileRoute('/_app/qr-cards')({
  staticData: { title: 'QR menu cards' },
  validateSearch: (search: Record<string, unknown>): QrCardsSearch => {
    const outlet =
      typeof search.outlet === 'string' && /^[0-9a-f-]{36}$/i.test(search.outlet)
        ? search.outlet
        : undefined
    return { ...(outlet ? { outlet } : {}), ...(search.per === 'table' ? { per: 'table' } : {}) }
  },
  component: () => (
    <FeatureGate feature="restaurant_pos">
      <QrCardsPage />
    </FeatureGate>
  ),
})
