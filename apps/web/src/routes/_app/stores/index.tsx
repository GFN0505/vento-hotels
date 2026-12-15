// Stores (spec: docs/specs/stage-5-stores.md): the chosen hotel's stores.
import { createFileRoute } from '@tanstack/react-router'
import { StoresPage } from '@/components/stores/stores-page'

export const Route = createFileRoute('/_app/stores/')({
  staticData: { title: 'Stores' },
  component: StoresPage,
})
