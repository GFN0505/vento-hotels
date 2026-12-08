// Before the table map, the outlet (spec: docs/specs/stage-3-take-orders.md). A registered tablet
// with no home outlet asks the F&B manager to choose one (pos.setup, personal sign-in, a
// connection); anyone else is told to ask. A browser that isn't a tablet picks an outlet for itself.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { closesWords, OUTLET_KIND_LABELS, type ThisPosDevice } from '@vento/shared'
import { ChevronRight, MonitorSmartphone, UtensilsCrossed } from 'lucide-react'
import { toast } from 'sonner'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import type { MenuOutlet } from './order-model'

type Tablet = NonNullable<ThisPosDevice['device']>

function OutletList({
  outlets,
  disabled,
  onPick,
}: {
  outlets: readonly MenuOutlet[]
  disabled?: boolean
  onPick: (outlet: MenuOutlet) => void
}) {
  return (
    <ul className="flex flex-col gap-2">
      {outlets.map((outlet) => (
        <li key={outlet.id}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(outlet)}
            className="flex min-h-16 w-full items-center gap-3 rounded-md border border-border bg-surface px-4 py-3 text-left hover:border-pri hover:bg-pri-soft disabled:cursor-not-allowed disabled:opacity-45"
          >
            <UtensilsCrossed className="size-5 flex-none text-text-3" aria-hidden="true" />
            <span className="flex grow flex-col">
              <span className="font-semibold">{outlet.name}</span>
              <span className="text-sm text-text-2">
                {OUTLET_KIND_LABELS[outlet.kind]}
                {outlet.kind === 'room_service'
                  ? ' · orders by room'
                  : ` · ${outlet.tables.length} ${outlet.tables.length === 1 ? 'table' : 'tables'}`}{' '}
                · {closesWords(outlet.closesAt)}
              </span>
            </span>
            <ChevronRight className="size-5 text-text-3" aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  )
}

function Frame({
  title,
  body,
  children,
}: {
  title: string
  body: string
  children?: React.ReactNode
}) {
  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-4 px-4 py-8 sm:py-12">
      <MonitorSmartphone className="size-6 text-text-3" aria-hidden="true" />
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-text-2">{body}</p>
      {children}
    </div>
  )
}

export function ChooseOutlet({
  tablet,
  outlets,
}: {
  tablet: Tablet
  outlets: readonly MenuOutlet[]
}) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const choose = useMutation({
    mutationFn: (outlet: MenuOutlet) => api.pos.setHomeOutlet({ outletId: outlet.id }),
    onSuccess: (data, outlet) => {
      queryClient.setQueryData(orpc.pos.thisDevice.queryKey(), data)
      toast.success(`${tablet.name} opens at ${outlet.name}`)
    },
    onError: (error) => toast.error(problemMessage(error)),
  })
  return (
    <Frame
      title="Choose this tablet's outlet"
      body={`${tablet.name} opens at this outlet's table map. Waiters can still switch outlet from the top bar.`}
    >
      {online ? null : (
        <p className="rounded-md bg-am-bg px-3 py-2 text-sm text-am">
          Choosing the outlet needs a connection.
        </p>
      )}
      <OutletList
        outlets={outlets}
        disabled={!online || choose.isPending}
        onPick={(outlet) => choose.mutate(outlet)}
      />
    </Frame>
  )
}

export function NotSetUp() {
  return (
    <Frame
      title="This tablet isn't set up yet"
      body="This tablet isn't set up for an outlet yet. Ask your F&B manager."
    />
  )
}

export function PickOutlet({ outlets }: { outlets: readonly MenuOutlet[] }) {
  const navigate = useNavigate({ from: '/pos' })
  return (
    <Frame
      title="Choose an outlet"
      body="Pick where you're taking orders. This browser remembers it."
    >
      <OutletList
        outlets={outlets}
        onPick={(outlet) => void navigate({ search: { outlet: outlet.id } })}
      />
    </Frame>
  )
}
