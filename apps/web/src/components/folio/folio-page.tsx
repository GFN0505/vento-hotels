// The folio (design #7 Folio, FolioMobile; spec "Folios"): a hotel page. The stay, the balance large
// (rose when owed, emerald at ₦0.00, credit when negative), what's due at check-out until night
// audit exists, Folio A · Guest and Folio B · {payer} as tabs, the postings in business-date order
// with each charge's breakdown, payments indented with their shift and confirmation, reversed pairs
// behind Show voids, and the totals over every posting. P posts a charge, T takes a payment, O
// checks out. Offline it shows the last copy and only Take payment works.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  dec,
  type FolioPage as FolioData,
  type FolioLetter,
  formatRateDate,
  newId,
  nightsBetween,
  type PostingView,
  payerNameSchema,
  REVERSE_CHECK_OUT_REASONS,
  toAmount,
} from '@vento/shared'
import {
  AlertTriangle,
  ChevronDown,
  CircleCheck,
  History,
  LogOut,
  Plus,
  Printer,
  ReceiptText,
  Undo2,
  Wallet,
} from 'lucide-react'
import { lazy, type ReactNode, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { AuditSheet } from '@/components/audit/audit-sheet'
import { PickHotel } from '@/components/shell/pick-hotel'
import { useProperty } from '@/components/shell/property-context'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { cn } from '@/lib/cn'
import { problemMessage } from '@/lib/errors'
import { useMediaQuery } from '@/lib/media'
import { offlineSince, useOnline } from '@/offline/connection'
import { useOutbox } from '@/offline/outbox'
import { describeFolioEvent, printFolio } from './folio-print'
import { balanceText, foreignLine, naira, paymentLine } from './format'
import { PostChargeDialog } from './post-charge-dialog'
import { ConfirmTransferDialog, MoveDialog, RefundDialog, VoidDialog } from './posting-dialogs'
import { ReasonPills } from './reason-pills'
import { TakePaymentDialog } from './take-payment-dialog'

const CheckOutSheet = lazy(() =>
  import('@/components/front-desk/check-out-sheet').then((m) => ({ default: m.CheckOutSheet })),
)

export type FolioSearch = { letter?: FolioLetter | undefined; voids?: boolean | undefined }

type Open =
  | { kind: 'post' }
  | { kind: 'take' }
  | { kind: 'refund' }
  | { kind: 'add_b' }
  | { kind: 'audit' }
  | { kind: 'check_out' }
  | { kind: 'void'; posting: PostingView }
  | { kind: 'move'; postings: PostingView[] }
  | { kind: 'confirm'; posting: PostingView; mode: 'confirm' | 'ask' }
  | { kind: 'reverse' }
  | null

const POST_OFFLINE = 'Posting charges needs a connection.'
const CHECK_OUT_OFFLINE = 'Check-out needs a connection to settle the final balance.'
const PRINT_OFFLINE = "Print available when you're back online."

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
  const query = useQuery({
    ...orpc.folios.get.queryOptions({
      input: { stayId, letter, showVoids: Boolean(search.voids) },
    }),
    refetchInterval: (q) => (q.state.data?.folios.some((f) => f.unconfirmed.length) ? 8000 : false),
  })
  const [open, setOpen] = useState<Open>(null)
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
  const shown = balanceText(folio?.balance ?? '0.00')
  const credit =
    folio && dec(folio.balance).isNegative() ? toAmount(dec(folio.balance).abs()) : null
  const postBlocked = data.postBlocked ?? (!online ? POST_OFFLINE : null)
  const pickedRows = data.postings.items.filter((p) => picked.has(p.id))
  const payments = data.postings.items.flatMap((p) =>
    p.payment && p.payment.direction === 'in' && !p.payment.voided ? [p.payment] : [],
  )
  const badge =
    stay.status === 'checked_out'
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
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                tabIndex={-1}
                className="truncate text-[22px] leading-tight font-semibold tracking-[-0.02em] focus:outline-none"
              >
                {stay.guestName}
              </h1>
              <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>
            </div>
            <p className="num text-sm text-text-2">
              {stay.roomNumber ? `Room ${stay.roomNumber} · ` : ''}
              {stay.roomTypeName} · {formatRateDate(stay.arrival, false)}–
              {formatRateDate(stay.departure)} · {nightsBetween(stay.arrival, stay.departure)}{' '}
              {stay.nights === 1 ? 'night' : 'nights'} · {stay.number}
            </p>
            {data.unposted.nights.length ? (
              <p className="num text-sm text-text-2">
                Plus {data.unposted.nights.length} room{' '}
                {data.unposted.nights.length === 1 ? 'night' : 'nights'} to post at check-out{' '}
                {naira(data.unposted.total)} · Due at check-out{' '}
                <strong className="text-text">{naira(data.dueAtCheckOut)}</strong>
              </p>
            ) : null}
          </div>
          <div className="flex flex-col items-end gap-1 max-sm:w-full max-sm:items-start">
            <span className="text-sm text-text-3">{folio?.label ?? 'Folio A · Guest'}</span>
            <span
              className={cn(
                'num text-[28px] leading-none font-semibold tracking-[-0.02em]',
                shown.tone === 'owed'
                  ? 'text-ro'
                  : shown.tone === 'settled'
                    ? 'text-em'
                    : 'text-text',
              )}
            >
              {shown.tone === 'owed' ? `Balance ${shown.text}` : shown.text}
            </span>
            {data.folios.length > 1 ? (
              <span className="num text-sm text-text-3">All folios {naira(toAmount(total))}</span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
          <div
            role="tablist"
            aria-label="Folios"
            className="flex flex-wrap gap-1 rounded-sm bg-surface-2 p-1"
          >
            {data.folios.map((f) => (
              <button
                key={f.letter}
                type="button"
                role="tab"
                aria-selected={f.letter === data.letter}
                onClick={() => {
                  setPicked(new Set())
                  onSearch({ letter: f.letter })
                }}
                className={cn(
                  'min-h-11 rounded-sm px-3 text-sm font-medium lg:min-h-8',
                  f.letter === data.letter
                    ? 'bg-surface text-text shadow-[0_1px_2px_rgba(16,24,40,0.08)]'
                    : 'text-text-2 hover:text-text',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          {data.folios.length < 2 && data.can.post ? (
            <Button
              variant="ghost"
              className="max-lg:h-11"
              disabled={Boolean(postBlocked)}
              onClick={() => setOpen({ kind: 'add_b' })}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add folio B
            </Button>
          ) : null}
          {other && data.can.post && stay.status !== 'checked_out' ? (
            <label className="flex items-center gap-2 text-sm text-text-2">
              Room nights to
              <select
                className="h-11 rounded-sm border border-input bg-surface px-2 text-[16px] lg:h-8 lg:text-sm"
                value={stay.roomNightsFolio}
                disabled={!online}
                onChange={(event) =>
                  void api.folios
                    .setRoomNightsFolio({ stayId, letter: event.target.value as FolioLetter })
                    .then(() => {
                      toast.success(`Room nights post to Folio ${event.target.value}`)
                      refresh()
                    })
                    .catch((error: unknown) => toast.error(problemMessage(error)))
                }
              >
                {data.folios.map((f) => (
                  <option key={f.letter} value={f.letter}>
                    Folio {f.letter}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <span className="grow" />
          {!phone ? (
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
      </Card>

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
      {pendingHere.length ? (
        <p role="status" className="rounded-sm bg-am-bg px-3 py-2 text-sm text-am">
          {pendingHere.map((item) => item.label).join(' · ')} · Will sync
        </p>
      ) : null}

      <section
        aria-labelledby="postings-heading"
        className="overflow-hidden rounded-md border border-border bg-surface shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <h2 id="postings-heading" className="font-semibold">
            Postings
          </h2>
          {data.voids ? (
            <button
              type="button"
              aria-pressed={Boolean(search.voids)}
              onClick={() => onSearch({ voids: !search.voids })}
              className={cn(
                'inline-flex min-h-11 items-center rounded-full border px-3 text-sm lg:min-h-7',
                search.voids
                  ? 'border-pri bg-pri-soft text-pri-ink'
                  : 'border-border hover:bg-surface-2',
              )}
            >
              Show voids {data.voids}
            </button>
          ) : null}
        </div>
        {data.postings.items.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            action={
              data.can.post ? (
                <Button
                  className="max-lg:h-11"
                  disabled={Boolean(postBlocked)}
                  onClick={() => setOpen({ kind: 'post' })}
                >
                  Post charge
                </Button>
              ) : undefined
            }
          >
            No charges yet. Room nights post at check-out; extras post here as they happen.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {data.postings.items.map((posting) => (
              <PostingRow
                key={posting.id}
                posting={posting}
                online={online}
                checked={picked.has(posting.id)}
                expanded={expanded.has(posting.id)}
                canPick={posting.actions.move}
                onPick={(on) =>
                  setPicked((prev) => {
                    const next = new Set(prev)
                    if (on) next.add(posting.id)
                    else next.delete(posting.id)
                    return next
                  })
                }
                onExpand={() =>
                  setExpanded((prev) => {
                    const next = new Set(prev)
                    if (next.has(posting.id)) next.delete(posting.id)
                    else next.add(posting.id)
                    return next
                  })
                }
                onOpen={setOpen}
                onUndo={() =>
                  void api.postings
                    .undo({ idempotencyKey: newId(), postingId: posting.id })
                    .then(() => {
                      toast('Charge undone')
                      refresh()
                    })
                    .catch((error: unknown) => toast.error(problemMessage(error)))
                }
              />
            ))}
          </ul>
        )}
        {folio ? (
          <dl className="num flex flex-col gap-1 border-t border-border bg-surface-2/60 px-4 py-3 text-sm">
            <Total label="Charges">{naira(folio.charges)}</Total>
            {folio.taxes.length ? (
              <Total label="Includes" muted>
                {folio.taxes.map((t) => `${t.name} ${naira(t.amount)}`).join(' · ')}
              </Total>
            ) : null}
            <Total label="Payments">{naira(folio.payments)}</Total>
            <Total label="Balance" strong>
              {naira(folio.balance)}
            </Total>
          </dl>
        ) : null}
      </section>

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
          letter={folio.letter}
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
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open?.kind === 'add_b' ? (
        <AddFolioB
          stayId={stayId}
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

function Actions({
  data,
  online,
  postBlocked,
  credit,
  picked,
  onOpen,
}: {
  data: FolioData
  online: boolean
  postBlocked: string | null
  credit: string | null
  picked: PostingView[]
  onOpen: (open: Open) => void
}) {
  const folio = data.folios.find((f) => f.letter === data.letter)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {picked.length ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          onClick={() => onOpen({ kind: 'move', postings: picked })}
        >
          Move charges · {picked.length}
        </Button>
      ) : null}
      {data.can.auditTrail && folio?.id ? (
        <Button className="max-lg:h-11" onClick={() => onOpen({ kind: 'audit' })}>
          <History className="size-4" aria-hidden="true" />
          Audit trail
        </Button>
      ) : null}
      {folio?.id ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : PRINT_OFFLINE}
          onClick={() =>
            void api.folios
              .print({ stayId: data.stay.id, letter: data.letter })
              .then(printFolio)
              .catch((error: unknown) => toast.error(problemMessage(error)))
          }
        >
          <Printer className="size-4" aria-hidden="true" />
          Print folio
        </Button>
      ) : null}
      {credit && data.can.refund ? (
        <Button
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : 'Refunds need a connection.'}
          onClick={() => onOpen({ kind: 'refund' })}
        >
          Refund
        </Button>
      ) : null}
      {data.can.post ? (
        <Button
          className="max-lg:h-11"
          disabled={Boolean(postBlocked)}
          title={postBlocked ?? undefined}
          aria-keyshortcuts="P"
          onClick={() => onOpen({ kind: 'post' })}
        >
          <Plus className="size-4" aria-hidden="true" />
          Post charge
        </Button>
      ) : null}
      {data.can.take ? (
        <Button
          variant={data.can.checkOut ? 'default' : 'primary'}
          className="max-lg:h-11"
          aria-keyshortcuts="T"
          onClick={() => onOpen({ kind: 'take' })}
        >
          <Wallet className="size-4" aria-hidden="true" />
          Take payment
        </Button>
      ) : null}
      {data.can.checkOut ? (
        <Button
          variant="primary"
          className="max-lg:h-11"
          disabled={!online}
          title={online ? undefined : CHECK_OUT_OFFLINE}
          aria-keyshortcuts="O"
          onClick={() => onOpen({ kind: 'check_out' })}
        >
          <LogOut className="size-4" aria-hidden="true" />
          Check out
        </Button>
      ) : null}
      {postBlocked && postBlocked !== POST_OFFLINE ? (
        <span className="text-sm text-text-3">{postBlocked}</span>
      ) : null}
      {!online ? <span className="text-sm text-text-3">{POST_OFFLINE}</span> : null}
    </div>
  )
}

function PostingRow({
  posting,
  online,
  checked,
  expanded,
  canPick,
  onPick,
  onExpand,
  onOpen,
  onUndo,
}: {
  posting: PostingView
  online: boolean
  checked: boolean
  expanded: boolean
  canPick: boolean
  onPick: (on: boolean) => void
  onExpand: () => void
  onOpen: (open: Open) => void
  onUndo: () => void
}) {
  const isMoney =
    posting.kind === 'payment' || posting.kind === 'refund' || Boolean(posting.payment)
  const reversed = Boolean(posting.reversedBy)
  const reversal = posting.kind === 'reversal'
  const [undoLeft, setUndoLeft] = useState(posting.actions.undoSeconds)
  useEffect(() => {
    if (undoLeft <= 0) return
    const timer = setTimeout(() => setUndoLeft((n) => n - 1), 1000)
    return () => clearTimeout(timer)
  }, [undoLeft])
  const payment = posting.payment
  const at = new Date(posting.at).toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Africa/Lagos',
  })
  return (
    <li className={cn('flex flex-col gap-1 px-4 py-2.5', isMoney && 'bg-surface-2/40 sm:pl-10')}>
      <div className="flex items-start gap-3">
        {canPick ? (
          <input
            type="checkbox"
            aria-label={`Pick ${posting.description}`}
            checked={checked}
            onChange={(event) => onPick(event.target.checked)}
            className="mt-1 size-4 flex-none accent-pri"
          />
        ) : null}
        <div className="flex min-w-0 grow flex-col">
          <span
            className={cn(
              'flex flex-wrap items-center gap-x-2 gap-y-0.5',
              reversed && 'text-text-3 line-through',
            )}
          >
            <span className="min-w-0 break-words font-medium">
              {payment ? paymentLine(payment) : posting.description}
            </span>
            {payment?.transfer && !payment.voided ? (
              payment.transfer.confirmed ? (
                <StatusBadge tone="emerald">
                  Confirmed by {payment.transfer.byName}
                  {payment.transfer.at
                    ? ` · ${new Date(payment.transfer.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' })}`
                    : ''}
                </StatusBadge>
              ) : (
                <StatusBadge tone="amber">Not confirmed</StatusBadge>
              )
            ) : null}
            {payment?.deposit && posting.kind === 'payment' ? (
              <StatusBadge tone="blue">Deposit</StatusBadge>
            ) : null}
          </span>
          <span className="num text-sm text-text-3">
            {formatRateDate(posting.businessDate, false)} ·{' '}
            {posting.department ? `${posting.department} · ` : ''}
            {posting.byName} · {at}
            {posting.moveNote ? ` · ${posting.moveNote}` : ''}
          </span>
          {payment && foreignLine(payment) ? (
            <span className="num text-sm text-text-3">{foreignLine(payment)}</span>
          ) : null}
          {reversal ? (
            <span className="text-sm text-text-2">
              {posting.reversalKind === 'undo'
                ? 'Undone'
                : posting.reversalKind === 'move'
                  ? 'Moved'
                  : posting.reversalKind === 'correction'
                    ? 'Correction'
                    : 'Void'}
              {posting.reason ? ` · ${posting.reason}` : ''} · {posting.byName}
            </span>
          ) : null}
          {expanded && posting.taxLines.length ? (
            <dl className="num mt-1 flex flex-col gap-0.5 text-sm text-text-2">
              <Total label="Net">{naira(posting.net)}</Total>
              {posting.taxLines.map((line) => (
                <Total key={line.name} label={`${line.name} ${line.ratePercent}%`}>
                  {naira(line.amount)}
                </Total>
              ))}
              {dec(posting.rounding).isZero() ? null : (
                <Total label="Rounding">{naira(posting.rounding)}</Total>
              )}
            </dl>
          ) : null}
        </div>
        <span
          className={cn(
            'num flex-none text-right font-medium',
            reversed && 'text-text-3 line-through',
            dec(posting.gross).isNegative() && 'text-text-2',
          )}
        >
          {naira(posting.gross)}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5 sm:pl-7">
        {posting.taxLines.length ? (
          <Button
            size="sm"
            variant="ghost"
            className="max-lg:h-11"
            aria-expanded={expanded}
            onClick={onExpand}
          >
            <ChevronDown
              className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
              aria-hidden="true"
            />
            Includes
          </Button>
        ) : null}
        {undoLeft > 0 ? (
          <Button size="sm" className="max-lg:h-11" disabled={!online} onClick={onUndo}>
            <Undo2 className="size-3.5" aria-hidden="true" />
            Undo · {undoLeft}s
          </Button>
        ) : null}
        {posting.actions.void ? (
          <Button
            size="sm"
            variant="ghost"
            className="text-ro max-lg:h-11"
            disabled={!online}
            onClick={() => onOpen({ kind: 'void', posting })}
          >
            {posting.actions.void === 'correct'
              ? 'Correct'
              : posting.actions.void === 'ask'
                ? 'Void (ask)'
                : 'Void'}
          </Button>
        ) : null}
        {posting.actions.move ? (
          <Button
            size="sm"
            variant="ghost"
            className="max-lg:h-11"
            disabled={!online}
            onClick={() => onOpen({ kind: 'move', postings: [posting] })}
          >
            Move to other folio
          </Button>
        ) : null}
        {posting.actions.confirm ? (
          <Button
            size="sm"
            className="max-lg:h-11"
            disabled={!online}
            onClick={() =>
              onOpen({ kind: 'confirm', posting, mode: posting.actions.confirm ?? 'ask' })
            }
          >
            <CircleCheck className="size-3.5" aria-hidden="true" />
            {posting.actions.confirm === 'confirm' ? 'Confirm received' : 'Ask to confirm'}
          </Button>
        ) : null}
        {posting.voidBlocked ? (
          <span className="text-xs text-text-3">{posting.voidBlocked}</span>
        ) : null}
      </div>
    </li>
  )
}

function Total({
  label,
  children,
  strong,
  muted,
}: {
  label: string
  children: ReactNode
  strong?: boolean
  muted?: boolean
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap justify-between gap-x-4',
        strong && 'border-t border-border pt-1 font-semibold',
        muted && 'text-text-3',
      )}
    >
      <dt>{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

function AddFolioB({
  stayId,
  onClose,
  onDone,
}: {
  stayId: string
  onClose: () => void
  onDone: () => void
}) {
  const client = useQueryClient()
  const [name, setName] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const parsed = payerNameSchema.safeParse(name)
    if (!parsed.success) return setProblem(parsed.error.issues[0]?.message)
    setBusy(true)
    try {
      await api.folios.addB({ stayId, payerName: parsed.data })
      toast.success('Folio B added')
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      onDone()
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="Add folio B"
      description="For a second payer, e.g. the guest's company"
      className="max-w-[480px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            className="max-lg:h-11"
            loading={busy}
            onClick={() => void submit()}
          >
            Add folio B
          </Button>
        </div>
      }
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Field
          label="Payer name"
          hint="e.g. Lumière SARL"
          maxLength={60}
          autoFocus
          value={name}
          error={problem}
          onChange={(e) => setName(e.target.value)}
        />
      </form>
    </Dialog>
  )
}

function ReverseCheckOut({
  stayId,
  guestName,
  roomNumber,
  onClose,
}: {
  stayId: string
  guestName: string
  roomNumber: string | null
  onClose: () => void
}) {
  const client = useQueryClient()
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [key] = useState(newId)
  const submit = async () => {
    if (reason.trim().length < 3) return setProblem('Add a reason.')
    setBusy(true)
    try {
      await api.checkOut.reverse({ idempotencyKey: key, stayId, reason: reason.trim() })
      toast.success('Check-out reversed')
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.frontDesk.key() })
      onClose()
    } catch (error) {
      setProblem(problemMessage(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Reverse check-out for ${guestName}?`}
      description={`They go back in house${roomNumber ? ` in Room ${roomNumber}` : ''} and the folios reopen. Recorded with your name. The owner sees this in tomorrow's report.`}
      className="max-w-[520px]"
      footer={
        <div className="flex w-full justify-end gap-2">
          <Button className="max-lg:h-11" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="danger"
            className="max-lg:h-11"
            loading={busy}
            onClick={() => void submit()}
          >
            Reverse check-out
          </Button>
        </div>
      }
    >
      <ReasonPills
        reasons={REVERSE_CHECK_OUT_REASONS}
        value={reason}
        onChange={setReason}
        error={problem}
      />
    </Dialog>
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
