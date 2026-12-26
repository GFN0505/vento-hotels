// Print QR (brick 2b, spec: docs/specs/stage-3-qr-menu.md): an A4 sheet of table cards for an
// outlet's menu on guests' phones, four to a page: the hotel, the outlet, the code and "Scan for our
// menu", one card for the outlet or one per table with its name. Full screen, so the browser prints
// the sheet and nothing else (its own stylesheet hides the bar). Every card carries the same link for
// now; when guests order from the table (Stage 4) each table's card gets its own, so reprint then.
// The QR library and this page's styles load only here.

import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import type { Outlet, PosTable } from '@vento/shared'
import { ArrowLeft, Printer, QrCode } from 'lucide-react'
import { useMemo } from 'react'
import { renderSVG } from 'uqr'
import { PageNote } from '@/components/shell/page-link'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Segmented } from '@/components/ui/segmented'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { guestMenuUrl } from './guest-menu-card'
import './qr-cards.css'

export type QrCardsSearch = { outlet?: string | undefined; per?: 'table' | undefined }

// "Table 12", but "Bar 1" as it is.
export const tableWords = (name: string) => (/^\d+[A-Za-z]?$/.test(name) ? `Table ${name}` : name)

export function QrCardsPage() {
  const me = useMe()
  const { scope } = useProperty()
  useScopedTitle('QR menu cards')
  if (me.isPending || !scope) return null
  if (!me.can('pos.setup')) {
    return (
      <div className="p-4">
        <NoAccess what="QR menu cards" ask="Ask your F&B manager or GM to print them." />
      </div>
    )
  }
  if (scope.kind === 'all') {
    return (
      <div className="flex flex-col gap-5 p-4">
        <h1 className="text-xl font-semibold">QR menu cards</h1>
        <PickHotel title="Each hotel has its own outlets. Pick a hotel." />
      </div>
    )
  }
  return <HotelCards key={scope.hotel.id} propertyId={scope.hotel.id} />
}

function HotelCards({ propertyId }: { propertyId: string }) {
  const search = useSearch({ from: '/_app/qr-cards' })
  const navigate = useNavigate({ from: '/qr-cards' })
  const setup = useQuery(orpc.pos.setup.queryOptions({ input: { propertyId } }))
  const live = (setup.data?.outlets ?? []).filter((outlet) => outlet.guestMenu.on)
  const outlet = live.find((o) => o.id === search.outlet) ?? live[0]
  const perTable = search.per === 'table'
  const tables = useQuery({
    ...orpc.pos.tables.queryOptions({ input: { propertyId, outletId: outlet?.id ?? '' } }),
    enabled: Boolean(outlet && perTable),
  })
  const pick = (next: Partial<QrCardsSearch>) =>
    navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="qr-toolbar flex flex-wrap items-center gap-3 border-b border-border bg-surface px-3 py-2 sm:px-4">
        <Link
          to="/restaurant/outlets"
          className="inline-flex min-h-11 items-center gap-1 font-medium text-pri-ink hover:underline"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Outlets and tables
        </Link>
        <h1 className="min-w-0 grow text-lg font-semibold">QR menu cards</h1>
        {outlet ? (
          <Button
            variant="primary"
            className="ml-auto shrink-0 max-lg:h-11"
            onClick={() => window.print()}
          >
            <Printer className="size-4" aria-hidden="true" />
            Print
          </Button>
        ) : null}
      </header>
      {setup.isPending ? (
        <div role="status" aria-label="Loading cards" className="qr-sheet" />
      ) : !outlet ? (
        <div className="p-4">
          <EmptyState
            icon={QrCode}
            tone="brand"
            action={
              <Link
                to="/restaurant/outlets"
                className="inline-flex min-h-11 items-center font-medium text-pri-ink hover:underline"
              >
                Go to Outlets and tables
              </Link>
            }
          >
            <span className="flex flex-col gap-1">
              <span className="font-semibold text-text">No menu on guests' phones yet</span>
              <span>Turn it on for an outlet in Outlets and tables, then print its cards.</span>
            </span>
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="qr-toolbar flex flex-wrap gap-4 border-b border-border px-4 py-3">
            {live.length > 1 ? (
              <Segmented
                label="Outlet"
                value={outlet.id}
                options={live.map((o) => ({ value: o.id, label: o.name }))}
                onChange={(id) => pick({ outlet: id })}
              />
            ) : null}
            <Segmented
              label="Cards"
              value={perTable ? 'table' : 'outlet'}
              options={[
                { value: 'outlet', label: 'One for the outlet' },
                { value: 'table', label: 'One per table' },
              ]}
              onChange={(value) => pick({ per: value === 'table' ? 'table' : undefined })}
            />
            <p className="w-full text-sm text-text-2">
              Cards link to{' '}
              <span className="num break-all text-text">
                {outlet.guestMenu.slug
                  ? guestMenuUrl(outlet.guestMenu.slug).replace(/^https?:\/\//, '')
                  : ''}
              </span>
            </p>
          </div>
          <Sheet
            hotel={setup.data?.hotel.name ?? ''}
            outlet={outlet}
            tables={perTable ? tables.data?.tables : undefined}
            loadingTables={perTable && tables.isPending}
          />
        </>
      )}
    </div>
  )
}

function Sheet({
  hotel,
  outlet,
  tables,
  loadingTables,
}: {
  hotel: string
  outlet: Outlet
  tables: readonly PosTable[] | undefined
  loadingTables: boolean
}) {
  const url = outlet.guestMenu.slug ? guestMenuUrl(outlet.guestMenu.slug) : ''
  // Black on white whatever the theme: a phone's camera needs the contrast. One code for every card.
  const code = useMemo(
    () =>
      url
        ? `data:image/svg+xml;utf8,${encodeURIComponent(
            renderSVG(url, { border: 2, ecc: 'M', whiteColor: 'white', blackColor: 'black' }),
          )}`
        : '',
    [url],
  )
  if (loadingTables) return <div role="status" aria-label="Loading tables" className="qr-sheet" />
  if (tables && tables.length === 0) {
    return (
      <p className="px-4 py-6 text-text-2">
        {outlet.name} has no tables yet.{' '}
        <PageNote
          page="outlets"
          text="Add them in Restaurant & bar › Outlets and tables, or print one card for the outlet."
        />
      </p>
    )
  }
  const cards = tables ? tables.map((table) => tableWords(table.name)) : [undefined]
  const address = url.replace(/^https?:\/\//, '')
  return (
    <section aria-label={`Cards for ${outlet.name}`} className="qr-sheet">
      {cards.map((table, index) => (
        <article key={table ?? index} className="qr-card">
          <p className="qr-hotel">{hotel}</p>
          <p className="qr-outlet">{outlet.name}</p>
          {table ? <p className="qr-table">{table}</p> : null}
          {code ? (
            <img
              src={code}
              alt={`QR code for ${outlet.name}'s menu`}
              className="qr-code"
              width={200}
              height={200}
            />
          ) : (
            <span className="qr-code" />
          )}
          <p className="qr-scan">Scan for our menu</p>
          <p className="qr-url">{address}</p>
        </article>
      ))}
    </section>
  )
}
