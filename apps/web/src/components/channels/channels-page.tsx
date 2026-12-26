// Rates & channels › Channels (specs: docs/specs/stage-4-channel-send.md and stage-4-ota-bookings.md;
// design Channels): connect a channel manager, map room types and rate plans to each channel, Full
// resync, Disconnect with a reason, the Incoming tab (bookings the channels sent, with Try again) and
// the Sync log tab. Setup and Incoming need rates.edit at the hotel; the log needs rate calendar read
// access. Online only.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CHANNEL_PROVIDER_LABELS,
  CHANNEL_WINDOW_DAYS,
  type ChannelSettings,
  DEMO_BOOKING_KINDS,
  DEMO_BOOKING_LABELS,
  mappedRowCount,
  type Property,
} from '@vento/shared'
import { Copy, RefreshCw, Unplug } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/rates/confirm-dialog'
import { RatesHotel, useCanReadRates } from '@/components/rates/rates-hotel'
import { RatesSkeleton } from '@/components/rates/skeletons'
import { RatesLoadError } from '@/components/rates/states'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { ConnectCard } from './connect-card'
import { OFFLINE_STATUS } from './format'
import { Incoming } from './incoming'
import { MappingCard } from './mapping-card'
import type { ChannelsSearch, OnChannelsSearch } from './search'
import { ChannelStatusLine } from './status-line'
import { SyncLog } from './sync-log'

const TITLE = 'Channels'
const DESCRIPTION = 'Booking.com, Expedia and Airbnb, kept up to date from Vento.'

type Props = { search: ChannelsSearch; onSearch: OnChannelsSearch }

export function ChannelsPage(props: Props) {
  const me = useMe()
  const canRead = useCanReadRates()
  if (!me.isPending && !canRead) {
    return (
      <NoAccess
        what="channels"
        ask="It comes with the rate calendar. Ask your GM if you need it."
      />
    )
  }
  return (
    <RatesHotel title={TITLE} description={DESCRIPTION}>
      {(hotel) => <HotelChannels hotel={hotel} {...props} />}
    </RatesHotel>
  )
}

function HotelChannels({ hotel, search, onSearch }: Props & { hotel: Property }) {
  const me = useMe()
  const online = useOnline()
  const canEdit = me.can('rates.edit')
  const tab = canEdit ? (search.tab ?? 'setup') : 'log'
  return (
    <div className="flex flex-col gap-5">
      {!online ? (
        <p role="status" className="rounded-lg border border-border bg-am-bg px-4 py-2.5 text-am">
          {OFFLINE_STATUS}
        </p>
      ) : null}
      {canEdit ? (
        <Setup hotel={hotel} tab={tab} onSearch={onSearch} />
      ) : (
        <PageHeader title={TITLE} description={DESCRIPTION} />
      )}
      <ChannelStatusLine propertyId={hotel.id} />
      {canEdit ? <SubTabs tab={tab} onSearch={onSearch} /> : null}
      {tab === 'log' ? <SyncLog propertyId={hotel.id} search={search} onSearch={onSearch} /> : null}
      {tab === 'incoming' ? (
        <Incoming propertyId={hotel.id} search={search} onSearch={onSearch} />
      ) : null}
    </div>
  )
}

type Tab = 'setup' | 'incoming' | 'log'
// Each tab keeps none of another's filters.
const CLEARED = {
  status: undefined,
  result: undefined,
  from: undefined,
  to: undefined,
  page: undefined,
} as const

function SubTabs({ tab, onSearch }: { tab: Tab; onSearch: OnChannelsSearch }) {
  const tabs = [
    { id: 'setup', label: 'Setup' },
    { id: 'incoming', label: 'Incoming' },
    { id: 'log', label: 'Sync log' },
  ] as const
  return (
    <div role="tablist" aria-label="Channels" className="flex gap-1 border-b border-border">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={tab === t.id}
          className={cn(
            '-mb-px flex h-11 items-center border-b-2 border-transparent px-3 font-medium text-text-2 hover:text-text lg:h-10',
            tab === t.id && 'border-pri text-text',
          )}
          onClick={() =>
            onSearch({ ...CLEARED, tab: t.id === 'setup' ? undefined : t.id }, { push: true })
          }
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

function Setup({
  hotel,
  tab,
  onSearch,
}: {
  hotel: Property
  tab: Tab
  onSearch: OnChannelsSearch
}) {
  const settings = useQuery(
    orpc.channels.settings.queryOptions({ input: { propertyId: hotel.id } }),
  )
  if (settings.isPending) return <RatesSkeleton title={TITLE} />
  if (settings.isError) {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title={TITLE} />
        <RatesLoadError onRetry={() => void settings.refetch()} what="channels" />
      </div>
    )
  }
  return (
    <SetupBody
      // Starts over only when something changed: coming back from Channex's tab refetches, and
      // mapping rows ticked but not saved yet must stay.
      key={JSON.stringify(settings.data)}
      settings={settings.data}
      showCards={tab === 'setup'}
      onSearch={onSearch}
    />
  )
}

function SetupBody({
  settings,
  showCards,
  onSearch,
}: {
  settings: ChannelSettings
  showCards: boolean
  onSearch: OnChannelsSearch
}) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const [confirmResync, setConfirmResync] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const connection = settings.connection
  const connected = Boolean(connection?.connected)
  const mapped = mappedRowCount(settings.mapping) > 0
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: orpc.channels.status.key() })
    void queryClient.invalidateQueries({ queryKey: orpc.channels.log.key() })
  }
  const resync = useMutation(
    orpc.channels.resync.mutationOptions({
      onSuccess: () => {
        setConfirmResync(false)
        refresh()
        toast.success('Full resync queued.')
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  const disconnect = useMutation(
    orpc.channels.disconnect.mutationOptions({
      onSuccess: (next) => {
        setDisconnecting(false)
        queryClient.setQueryData(
          orpc.channels.settings.queryKey({ input: { propertyId: next.propertyId } }),
          next,
        )
        refresh()
        toast.success('Disconnected. Nothing more is sent to your channels.')
      },
    }),
  )
  const failNext = useMutation(
    orpc.channels.demoFailNext.mutationOptions({
      onSuccess: () => toast.success('The next push will fail, then retry in a minute.'),
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )

  return (
    <>
      <PageHeader
        title={TITLE}
        badge={
          connected ? (
            <StatusBadge tone="emerald">
              Connected · {CHANNEL_PROVIDER_LABELS[connection?.provider ?? 'channex']}
            </StatusBadge>
          ) : (
            <StatusBadge>Not connected</StatusBadge>
          )
        }
        description={DESCRIPTION}
        actions={
          connected ? (
            <>
              <Button
                className="max-lg:h-11"
                disabled={!online || !mapped}
                onClick={() => setConfirmResync(true)}
              >
                <RefreshCw className="size-4" aria-hidden="true" />
                Full resync
              </Button>
              <Button
                className="max-lg:h-11"
                disabled={!online}
                onClick={() => setDisconnecting(true)}
              >
                <Unplug className="size-4" aria-hidden="true" />
                Disconnect
              </Button>
            </>
          ) : null
        }
      />
      {showCards ? (
        connected && connection ? (
          <>
            <Card className="flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="font-semibold">
                  {connection.channels.map((c) => c.name).join(' · ') || 'No channels yet'}
                </h2>
                <p className="num truncate text-sm text-text-2">
                  {connection.provider === 'channex'
                    ? `Channex property ${connection.providerPropertyId}${connection.keyHint ? ` · key ${connection.keyHint}` : ''}`
                    : 'Demo channels: nothing leaves Vento.'}
                  {connection.connectedByName
                    ? ` · connected by ${connection.connectedByName}`
                    : ''}
                </p>
              </div>
              {settings.demoAllowed && connection.provider === 'demo' ? (
                <Button
                  size="sm"
                  className="max-lg:h-11"
                  disabled={!online}
                  loading={failNext.isPending}
                  onClick={() => failNext.mutate({ propertyId: settings.propertyId })}
                >
                  Fail the next push
                </Button>
              ) : null}
            </Card>
            {connection.provider === 'channex' && connection.webhookUrl ? (
              <WebhookCard url={connection.webhookUrl} />
            ) : null}
            {settings.demoAllowed && connection.provider === 'demo' ? (
              <DemoBookings propertyId={settings.propertyId} disabled={!online || !mapped} />
            ) : null}
            <MappingCard settings={settings} canWrite={online} />
          </>
        ) : (
          <ConnectCard
            settings={settings}
            canWrite={online}
            onDone={() => onSearch({ tab: undefined })}
          />
        )
      ) : null}
      {confirmResync ? (
        <ConfirmDialog
          title="Full resync?"
          confirmLabel="Full resync"
          pending={resync.isPending}
          onConfirm={() => resync.mutate({ propertyId: settings.propertyId })}
          onClose={() => setConfirmResync(false)}
        >
          <p>
            Send {CHANNEL_WINDOW_DAYS} days of availability, rates and restrictions to every mapped
            channel?
          </p>
        </ConfirmDialog>
      ) : null}
      <ReasonDialog
        open={disconnecting}
        title="Disconnect channels?"
        label="Why are you disconnecting?"
        confirmLabel="Disconnect"
        destructive
        pending={disconnect.isPending}
        error={disconnect.error ? problemMessage(disconnect.error) : undefined}
        onConfirm={(reason) => disconnect.mutate({ propertyId: settings.propertyId, reason })}
        onClose={() => {
          disconnect.reset()
          setDisconnecting(false)
        }}
      >
        <p className="text-text-2">
          Nothing more is sent: your channels keep the last availability and prices they got until
          you update them in each extranet. The mapping is kept for when you reconnect.
        </p>
      </ReasonDialog>
    </>
  )
}

// Channex calls this address when a booking arrives, so it is pulled at once (else every 5 minutes).
function WebhookCard({ url }: { url: string }) {
  const copy = () =>
    void navigator.clipboard.writeText(url).then(
      () => toast.success('Webhook address copied.'),
      () => toast.error("Couldn't copy. Select the address and copy it."),
    )
  return (
    <Card className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h2 className="font-semibold">Booking webhook</h2>
        <p className="text-sm text-text-2">
          In Channex, add a webhook for booking events with this address, so bookings reach Vento at
          once. Without it Vento checks every 5 minutes.
        </p>
        <p className="num mt-1 truncate text-sm" title={url}>
          {url}
        </p>
      </div>
      <Button size="sm" className="max-lg:h-11" onClick={copy}>
        <Copy className="size-4" aria-hidden="true" />
        Copy address
      </Button>
    </Card>
  )
}

// Demo channels only (local and test servers): a booking as Booking.com would send it.
function DemoBookings({ propertyId, disabled }: { propertyId: string; disabled: boolean }) {
  const queryClient = useQueryClient()
  const send = useMutation(
    orpc.channels.demoBooking.mutationOptions({
      onSuccess: (result) => {
        void queryClient.invalidateQueries({ queryKey: orpc.channels.incoming.key() })
        toast.success(`Demo booking ${result.reference} sent. See it on Incoming.`)
      },
      onError: (error) => toast.error(problemMessage(error)),
    }),
  )
  return (
    <Card className="flex flex-col gap-3 p-5">
      <div>
        <h2 className="font-semibold">Send a demo booking</h2>
        <p className="text-sm text-text-2">
          As Booking.com would send it, through the same path as a real channel booking.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {DEMO_BOOKING_KINDS.map((kind) => (
          <Button
            key={kind}
            size="sm"
            className="max-lg:h-11"
            disabled={disabled || send.isPending}
            loading={send.isPending && send.variables?.kind === kind}
            onClick={() => send.mutate({ propertyId, kind })}
          >
            {DEMO_BOOKING_LABELS[kind]}
          </Button>
        ))}
      </div>
    </Card>
  )
}
