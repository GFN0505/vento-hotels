// The folio (design #7 Folio, FolioMobile; spec "Folios"): a hotel page. The stay, the balance large
// (rose when owed, emerald at ₦0.00, credit when negative), what's due at check-out until night
// audit exists, Folio A · Guest and Folio B · {payer} as tabs, the postings in business-date order
// with each charge's breakdown, payments indented with their shift and confirmation, reversed pairs
// behind Show voids, and the totals over every posting. P posts a charge, T takes a payment, O
// checks out. Offline it shows the last copy and only Take payment works.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { dec, type FolioLetter, formatRateDate, toAmount } from '@vento/shared'
import { AlertTriangle, LogOut } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { AuditSheet } from '@/components/audit/audit-sheet'
import { PaystackRequestPanel } from '@/components/paystack/request-panel'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { EmptyState } from '@/components/ui/empty-state'
import { PageHeader } from '@/components/ui/page-header'
import { orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMediaQuery } from '@/lib/media'
import { offlineSince, useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { ConfirmTransferDialog } from './confirm-transfer-dialog'
import { Actions } from './folio-actions'
import { AddFolioB, ReverseCheckOut } from './folio-dialogs'
import { FolioHeader } from './folio-header'
import { describeFolioEvent } from './folio-print'
import { type Open, POST_OFFLINE } from './folio-types'
import { balanceText, naira } from './format'
import { MoveDialog } from './move-dialog'
import { PostChargeDialog } from './post-charge-dialog'
import { PostingsSection } from './postings-section'
import { RefundDialog } from './refund-dialog'
import { SettleFolioDialog } from './settle-folio-dialog'
import { TakePaymentDialog } from './take-payment-dialog'
import { useFolioWatch } from './use-folio-watch'
import { VoidDialog } from './void-dialog'

const CheckOutSheet = lazy(() =>
  import('@/components/front-desk/check-out-sheet').then((m) => ({ default: m.CheckOutSheet })),
)

export type FolioSearch = { letter?: FolioLetter | undefined; voids?: boolean | undefined }

export function FolioPage({
  stayId,
  search,
  onSearch,
}: {
  stayId: string
  search: FolioSearch
  onSearch: (patch: FolioSearch) => void
}) {
  useScopedTitle('Folio')
  const { scope } = useProperty()
  if (scope?.kind === 'all') {
    return (
      <div className="flex flex-col gap-5">
        <PageHeader title="Folio" scope="pick" />
        <PickHotel title="Folios are per hotel. Pick a hotel." />
      </div>
    )
  }
  return <Folio stayId={stayId} search={search} onSearch={onSearch} />
}

function Folio({
  stayId,
  search,
  onSearch,
}: {
  stayId: string
  search: FolioSearch
  onSearch: (p: FolioSearch) => void
}) {
  const online = useOnline()
  const phone = useMediaQuery('(max-width: 767px)')
  const client = useQueryClient()
  const letter = search.letter ?? 'A'
  const query = useQuery(
    orpc.folios.get.queryOptions({ input: { stayId, letter, showVoids: Boolean(search.voids) } }),
  )
  // Waiting on a transfer confirmation from elsewhere: watch in the background, reload on change.
  useFolioWatch(
    stayId,
    Boolean(query.data?.folios.some((f) => f.unconfirmed.length)),
    () => void query.refetch(),
  )
  const [open, setOpen] = useState<Open>(null)
  // The Paystack card stays on screen once its request is paid (the folio stops returning it), so
  // the desk sees "received · Confirmed by Paystack" until they leave the page.
  const live = query.data?.paymentRequest ?? null
  const [lastRequest, setLastRequest] = useState(live)
  useEffect(() => {
    if (live) setLastRequest(live)
  }, [live])
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const outbox = useOutbox()
  const data = query.data
  const pendingHere = outbox.filter(
    (item) =>
      item.kind === 'payments.take' && item.state === 'waiting' && item.input.stayId === stayId,
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!data || open || document.querySelector('dialog[open]')) return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      )
        return
      const key = event.key.toLowerCase()
      if (key === 'p' && data.can.post && online) setOpen({ kind: 'post' })
      else if (key === 't' && data.can.take) setOpen({ kind: 'take' })
      else if (key === 'o' && data.can.checkOut && online) setOpen({ kind: 'check_out' })
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [data, open, online])

  if (query.isPending) return <FolioSkeleton />
  if (!data) {
    return (
      <Card>
        <EmptyState
          icon={AlertTriangle}
          action={
            <Button
              className="max-lg:h-11"
              onClick={() => query.refetch()}
              loading={query.isFetching}
            >
              Try again
            </Button>
          }
        >
          {query.error &&
          problemMessage(query.error) !==
            "Can't reach Vento right now. Your details are kept on this page. Try again in a moment."
            ? problemMessage(query.error)
            : "Couldn't load the folio. Nothing changed; payments already taken are saved."}
        </EmptyState>
      </Card>
    )
  }

  const folio = data.folios.find((f) => f.letter === data.letter) ?? data.folios[0]
  const other = data.folios.find((f) => f.letter !== data.letter)
  const stay = data.stay
  const total = data.folios.reduce((sum, f) => sum.plus(f.balance), dec('0'))
  const shown = balanceText(folio?.balance ?? '0.00', folio)
  const credit =
    folio && dec(folio.balance).isNegative() ? toAmount(dec(folio.balance).abs()) : null
  const postBlocked = data.postBlocked ?? (!online ? POST_OFFLINE : null)
  const pickedRows = data.postings.items.filter((p) => picked.has(p.id))
  const payments = data.postings.items.flatMap((p) =>
    p.payment && p.payment.direction === 'in' && !p.payment.voided ? [p.payment] : [],
  )
  const badge =
    data.letter === 'M'
      ? { tone: 'blue' as const, text: 'Group master folio' }
      : stay.status === 'checked_out'
        ? { tone: 'slate' as const, text: 'Checked out' }
        : stay.status === 'checked_in'
          ? stay.departure <= data.hotel.businessDate
            ? { tone: 'amber' as const, text: 'Due out today' }
            : { tone: 'emerald' as const, text: 'In house' }
          : stay.status === 'confirmed'
            ? { tone: 'blue' as const, text: `Arrives ${formatRateDate(stay.arrival, false)}` }
            : { tone: 'slate' as const, text: stay.status === 'no_show' ? 'No-show' : 'Cancelled' }

  const refresh = () => void client.invalidateQueries({ queryKey: orpc.folios.key() })
  const unconfirmed = data.folios.flatMap((f) => f.unconfirmed)

  return (
    <div className={cn('flex flex-col gap-4', phone && 'pb-20')}>
      {!online ? (
        <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          Offline since {offlineSince() ?? 'a moment ago'}. Payments save on this computer and sync
          later. Balances are as of{' '}
          {new Date(query.dataUpdatedAt).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          })}
          .
        </p>
      ) : null}
      <nav aria-label="Breadcrumb" className="text-sm text-text-3">
        <Link to="/front-desk" className="hover:text-text">
          Front desk
        </Link>{' '}
        ›{' '}
        <Link
          to="/reservations/$reservationId"
          params={{ reservationId: stay.reservationId }}
          className="hover:text-text"
        >
          {stay.number}
        </Link>{' '}
        › Folio
      </nav>
      <FolioHeader
        data={data}
        folio={folio}
        other={other}
        stayId={stayId}
        online={online}
        phone={phone}
        postBlocked={postBlocked}
        credit={credit}
        pickedRows={pickedRows}
        badge={badge}
        shown={shown}
        total={total}
        onSearch={onSearch}
        setPicked={setPicked}
        setOpen={setOpen}
        asOf={
          online
            ? undefined
            : new Date(query.dataUpdatedAt).toLocaleTimeString('en-GB', {
                hour: '2-digit',
                minute: '2-digit',
              })
        }
      />

      {unconfirmed.length ? (
        <p
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-sm bg-am-bg px-3 py-2 text-sm text-am"
        >
          <AlertTriangle className="size-4" aria-hidden="true" />
          {unconfirmed.length === 1
            ? `${naira(unconfirmed[0]?.amount ?? '0')} transfer not confirmed in the bank yet. Check-out waits for it.`
            : `${unconfirmed.length} transfers not confirmed in the bank yet. Check-out waits for them.`}
        </p>
      ) : null}
      {lastRequest && lastRequest.folioId === folio?.id ? (
        <PaystackRequestPanel key={lastRequest.id} request={lastRequest} compact />
      ) : null}
      {pendingHere.length ? (
        <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          {pendingHere.map((item) => item.label).join(' · ')} · Will sync
        </p>
      ) : null}

      <PostingsSection
        data={data}
        folio={folio}
        search={search}
        onSearch={onSearch}
        online={online}
        postBlocked={postBlocked}
        picked={picked}
        setPicked={setPicked}
        expanded={expanded}
        setExpanded={setExpanded}
        setOpen={setOpen}
        refresh={refresh}
      />

      {phone ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t border-border bg-surface px-4 py-3">
          {data.can.post ? (
            <Button
              className="h-11 grow"
              disabled={Boolean(postBlocked)}
              onClick={() => setOpen({ kind: 'post' })}
            >
              Post charge
            </Button>
          ) : null}
          {data.can.take ? (
            <Button
              variant="primary"
              className="h-11 grow"
              onClick={() => setOpen({ kind: 'take' })}
            >
              Take payment
            </Button>
          ) : null}
          {data.can.checkOut ? (
            <Button
              className="h-11"
              disabled={!online}
              aria-label="Check out"
              onClick={() => setOpen({ kind: 'check_out' })}
            >
              <LogOut className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      ) : null}

      {open?.kind === 'post' && folio ? (
        <PostChargeDialog
          stayId={stayId}
          // Folio B pays everything: desk charges default to it (the agent can pick Folio A).
          letter={stay.routing === 'everything' && other ? 'B' : folio.letter}
          choices={data.folios.length > 1 ? data.folios : undefined}
          propertyId={data.hotel.id}
          title={`Post charge · Folio ${folio.letter}`}
          context={`${stay.guestName}${stay.roomNumber ? ` · ${stay.roomNumber}` : ''} · business date ${formatRateDate(data.hotel.businessDate)}`}
          roomNumber={stay.roomNumber}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'take' && folio ? (
        <TakePaymentDialog
          stayId={stayId}
          letter={folio.letter}
          propertyId={data.hotel.id}
          businessDate={data.hotel.businessDate}
          balance={folio.balance}
          suggested={toAmount(
            dec(folio.balance).plus(
              folio.letter === stay.roomNightsFolio ? data.unposted.total : '0',
            ),
          )}
          title={`Take payment · Folio ${folio.letter}`}
          context={`${stay.guestName}${stay.roomNumber ? ` · ${stay.roomNumber}` : ''}`}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'refund' && folio?.id && credit ? (
        <RefundDialog
          folioId={folio.id}
          number={stay.number}
          credit={credit}
          payments={payments}
          original={open.paymentId}
          timeZone={data.hotel.timeZone}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'void' ? (
        <VoidDialog
          posting={open.posting}
          businessDate={data.hotel.businessDate}
          timeZone={data.hotel.timeZone}
          roomNumber={stay.roomNumber}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'move' && other ? (
        <MoveDialog
          postings={open.postings}
          toLetter={other.letter}
          toLabel={other.label}
          onClose={() => {
            setPicked(new Set())
            setOpen(null)
          }}
        />
      ) : null}
      {open?.kind === 'confirm' && open.posting.payment ? (
        <ConfirmTransferDialog
          payment={{
            paymentId: open.posting.payment.id,
            amount: open.posting.payment.amountNgn,
            reference: open.posting.payment.reference,
            byName: open.posting.payment.byName,
            businessDate: open.posting.payment.businessDate,
          }}
          guestName={stay.guestName}
          mode={open.mode}
          timeZone={data.hotel.timeZone}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'reverse' ? (
        <ReverseCheckOut
          stayId={stayId}
          guestName={stay.guestName}
          roomNumber={stay.roomNumber}
          invoice={data.folios.find((f) => f.invoice?.status === 'issued')?.invoice ?? null}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'settle' && folio?.id && folio.company ? (
        <SettleFolioDialog
          folioId={folio.id}
          accountName={folio.company.name}
          balance={folio.balance}
          timeZone={data.hotel.timeZone}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'add_b' ? (
        <AddFolioB
          stayId={stayId}
          propertyId={data.hotel.id}
          onClose={() => setOpen(null)}
          onDone={() => onSearch({ letter: 'B' })}
        />
      ) : null}
      {open?.kind === 'audit' && folio?.id ? (
        <AuditSheet
          entityType="folio"
          entityId={folio.id}
          title={`${folio.label} · ${stay.guestName}`}
          describe={describeFolioEvent}
          empty="Nothing has happened on this folio yet."
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'check_out' ? (
        <Suspense fallback={null}>
          <CheckOutSheet
            stayId={stayId}
            onClose={() => setOpen(null)}
            onDone={() => {
              setOpen(null)
              refresh()
            }}
          />
        </Suspense>
      ) : null}
      {phone ? null : (
        <p className="flex flex-wrap gap-x-3 text-sm text-text-3">
          <span>
            <kbd>P</kbd> post charge
          </span>
          <span>
            <kbd>T</kbd> take payment
          </span>
          {data.can.checkOut ? (
            <span>
              <kbd>O</kbd> check out
            </span>
          ) : null}
        </p>
      )}
      {phone ? (
        <Actions
          data={data}
          online={online}
          postBlocked={postBlocked}
          credit={credit}
          picked={pickedRows}
          onOpen={setOpen}
        />
      ) : null}
    </div>
  )
}

function FolioSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading the folio"
      className="flex flex-col gap-4"
    >
      <span className="h-28 animate-pulse rounded-md bg-surface-2" />
      <span className="h-64 animate-pulse rounded-md bg-surface-2" />
    </div>
  )
}
