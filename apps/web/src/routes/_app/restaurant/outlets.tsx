// Restaurant & bar › Outlets and tables (spec: docs/specs/stage-3-outlets-and-menus.md, design #38
// MenuOutlets): each outlet's closing time and price basis, its tables by area, and the stations.
import { createFileRoute } from '@tanstack/react-router'
import { OutletsPage } from '@/components/pos/outlets-page'

export const Route = createFileRoute('/_app/restaurant/outlets')({
  staticData: { title: 'Outlets and tables' },
  component: OutletsPage,
})
