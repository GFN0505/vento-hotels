// Restaurant & bar › Menu (spec: docs/specs/stage-3-outlets-and-menus.md, design #38 MenuSetup):
// items with a price at each outlet, modifiers, tax category, station and Available. The page
// itself loads on demand.
import { createFileRoute } from '@tanstack/react-router'
import { MenuPage } from '@/components/pos/menu-page'

export const Route = createFileRoute('/_app/restaurant/menu')({
  staticData: { title: 'Menu' },
  component: MenuPage,
})
