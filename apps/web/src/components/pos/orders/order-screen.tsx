// The order screen (design #11 POSOrder): the table, its check number and covers (−/+) on top;
// categories, Find item, the seat the next lines go to, and the items as tiles at the outlet's
// price (86'd ones say Sold out). An item without options adds in one tap; one with options opens
// its sheet. The check on the right: "New · not sent" lines first, then each Send's lines under its
// time; a new line can be removed with a reason; Send sends every new line. On a phone, Menu and
// Check are two views of the same screen. A room-service order (brick 6b) shows its room and guest
// instead of the table, with no covers or seats: every line is Shared.
import {
  type CompReason,
  clockOf,
  type KitchenTicket,
  newId,
  offlineTickets,
  type PosCheck,
  type PosCheckLine,
  type PosMenu,
  placeWords,
  seatWords,
  sendWords,
  totalLabel,
  totalWords,
  type VoidSentReason,
} from '@vento/shared'
import { ChevronLeft, Search } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useProperty } from '@/components/shell/property-context'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/cn'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { CorrectDialog, type Correction } from './correct-dialog'
import { OfflineTickets } from './offline-tickets'
import { OptionsDialog } from './options-dialog'
import {
  lineDetail,
  lineGroups,
  previewLine,
  priceAt,
  type ShownFloor,
  type SoldItem,
  soldAt,
} from './order-model'
import { RemoveDialog } from './remove-dialog'
import { CoversStepper } from './table-map'
import type { PosCommands } from './use-pos'

// Brick 5's bill, split, merge and pay load when the bill is opened, not with the order screen.
const BillSheet = lazy(() => import('./bill-sheet').then((m) => ({ default: m.BillSheet })))

type Props = {
  floor: ShownFloor
  check: PosCheck
  menu: PosMenu
  commands: PosCommands
  propertyId: string
  userName: string
  onBack: () => void
}

export function OrderScreen({ floor, check, menu, commands, propertyId, userName, onBack }: Props) {
  const outletId = floor.outlet.id
  const table = floor.tables.find((row) => row.id === check.tableId)
  const place = placeWords(check, floor.tables)
  const room = check.room
  const items = useMemo(() => soldAt(menu.items, outletId), [menu.items, outletId])
  const categories = menu.categories.filter((category) =>
    items.some((item) => item.categoryId === category.id),
  )
  const [category, setCategory] = useState(categories[0]?.id)
  const [find, setFind] = useState('')
  const [seat, setSeat] = useState<number | null>(room ? null : 1)
  const [choosing, setChoosing] = useState<SoldItem>()
  const [view, setView] = useState<'menu' | 'check'>('menu')
  // A Send with no connection: the tablet prints its tickets (Stage 3 brick 3).
  const [offlineSend, setOfflineSend] = useState<{ sendKey: string; tickets: KitchenTicket[] }>()
  const deviceName = useMe().data?.device?.name ?? null
  const { scope } = useProperty()
  const timeZone = scope?.kind === 'hotel' ? scope.hotel.timeZone : 'Africa/Lagos'
  const shown = find.trim()
    ? items.filter((item) => item.name.toLowerCase().includes(find.trim().toLowerCase()))
    : items.filter((item) => item.categoryId === category)

  // Covers wait a moment for more taps, so 2 → 5 is one change on the record.
  const [covers, setCovers] = useState(check.covers)
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => setCovers(check.covers), [check.covers])
  const changeCovers = (next: number) => {
    setCovers(next)
    clearTimeout(pending.current)
    pending.current = setTimeout(() => {
      if (next !== check.covers) void commands.setCovers(check, place, next)
    }, 700)
  }
  useEffect(() => () => clearTimeout(pending.current), [])
  // A seat past the covers goes back to Shared.
  const seatShown = seat !== null && seat > covers ? null : seat

  const addLine = async (line: PosCheckLine | undefined) => {
    if (!line) return
    // The check shows it at once; a toast would sit over Send.
    await commands.add(check, place, line)
  }
  const tap = (item: SoldItem) => {
    if (!item.available) return
    if (item.groups.length) {
      setChoosing(item)
      return
    }
    void addLine(
      previewLine({
        id: newId(),
        item,
        outletId,
        seat: seatShown,
        quantity: 1,
        choices: {},
        note: null,
        addedByName: userName,
      }),
    )
  }

  return (
    <div className="flex min-h-0 grow flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-surface px-3 py-2 sm:px-4">
        <Button
          size="icon"
          className="size-12 lg:size-12"
          aria-label={room ? 'Back to orders' : 'Back to tables'}
          onClick={onBack}
        >
          <ChevronLeft className="size-5" aria-hidden="true" />
        </Button>
        <div className="flex min-w-0 flex-col">
          <h1 className="text-lg font-semibold">
            {place}
            {room ? <span className="font-normal text-text-2"> · {room.guestName}</span> : null}
          </h1>
          <span className="num text-sm text-text-2">
            {check.number ? `Check ${check.number}` : 'Saved on this device'} · opened{' '}
            {clockOf(check.openedAt)} · {check.serverName.split(' ')[0]}'s check
          </span>
        </div>
        {room ? null : (
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-sm text-text-2">
              Covers
            </span>
            <CoversStepper label="Covers" value={covers} onChange={changeCovers} />
          </div>
        )}
      </div>
      <fieldset className="flex border-b border-border bg-surface lg:hidden">
        <legend className="sr-only">Show</legend>
        {(['menu', 'check'] as const).map((which) => (
          <button
            key={which}
            type="button"
            aria-pressed={view === which}
            onClick={() => setView(which)}
            className={cn(
              'h-12 flex-1 border-b-2 border-transparent font-medium text-text-2',
              view === which && 'border-pri text-text',
            )}
          >
            {which === 'menu' ? 'Menu' : `Check · ${check.lines.length}`}
          </button>
        ))}
      </fieldset>
      <div className="flex min-h-0 grow flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_340px]">
        <section
          aria-label="Menu"
          className={cn('flex flex-col gap-3.5 p-3 sm:p-4', view !== 'menu' && 'max-lg:hidden')}
        >
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-3"
              aria-hidden="true"
            />
            <label htmlFor="find-item" className="sr-only">
              Find item
            </label>
            <input
              id="find-item"
              type="search"
              value={find}
              onChange={(event) => setFind(event.target.value)}
              placeholder="Find item"
              className="h-12 w-full rounded-sm border border-input bg-surface pr-3 pl-9 text-base"
            />
          </div>
          {find.trim() ? null : (
            <fieldset className="flex flex-wrap gap-2">
              <legend className="sr-only">Categories</legend>
              {categories.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  aria-pressed={category === row.id}
                  onClick={() => setCategory(row.id)}
                  className={cn(
                    'h-11 rounded-full border border-border-strong bg-surface px-4 font-medium',
                    category === row.id && 'border-pri bg-pri-soft text-pri-ink',
                  )}
                >
                  {row.name}
                </button>
              ))}
            </fieldset>
          )}
          <fieldset className={cn('flex flex-wrap items-center gap-2', room && 'hidden')}>
            <legend className="float-left mr-1 text-sm text-text-2">Next items for</legend>
            {[null, ...Array.from({ length: covers }, (_, i) => i + 1)].map((value) => (
              <button
                key={value ?? 'shared'}
                type="button"
                aria-pressed={seatShown === value}
                onClick={() => setSeat(value)}
                className={cn(
                  'h-11 rounded-sm border border-border-strong bg-surface px-3 text-sm font-medium',
                  seatShown === value && 'border-pri bg-pri-soft text-pri-ink',
                )}
              >
                {seatWords(value)}
              </button>
            ))}
          </fieldset>
          {shown.length === 0 ? (
            <p className="text-text-2">
              {find.trim()
                ? `Nothing called “${find.trim()}” here.`
                : 'Nothing in this category here.'}
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
              {shown.map((item) => {
                const price = priceAt(item, outletId) ?? '0'
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      disabled={!item.available}
                      onClick={() => tap(item)}
                      className="flex min-h-16 w-full flex-col items-start justify-between gap-1 rounded-md border border-border bg-surface p-3 text-left hover:border-pri disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <span className="font-medium">{item.name}</span>
                      <span className="num text-sm text-text-2">
                        {item.available ? totalWords(price) : 'Sold out'}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <CheckPanel
          className={cn(view !== 'check' && 'max-lg:hidden')}
          floor={floor}
          check={check}
          place={place}
          commands={commands}
          propertyId={propertyId}
          userName={userName}
          timeZone={timeZone}
          menu={menu}
          onOfflineSend={(lines, sendKey, kind) =>
            setOfflineSend({
              sendKey,
              tickets: offlineTickets(
                lines,
                menu.stations,
                {
                  outlet: floor.outlet.name,
                  table: room?.number ?? table?.name ?? '',
                  room: room?.number ?? null,
                  covers: check.covers,
                  checkNumber: check.number || null,
                  server: check.serverName,
                  sentAt: new Date().toISOString(),
                  device: deviceName,
                },
                kind,
              ),
            })
          }
        />
      </div>
      {offlineSend ? (
        <OfflineTickets
          tickets={offlineSend.tickets}
          timeZone={timeZone}
          onPrinted={() => void commands.printed(check, place, offlineSend.sendKey)}
          onClose={() => setOfflineSend(undefined)}
        />
      ) : null}
      {choosing ? (
        <OptionsDialog
          item={choosing}
          outletId={outletId}
          seat={seatShown}
          addedByName={userName}
          onClose={() => setChoosing(undefined)}
          onAdd={async (line) => {
            setChoosing(undefined)
            await addLine(line)
          }}
        />
      ) : null}
    </div>
  )
}

function CheckPanel({
  className,
  floor,
  check,
  menu,
  place,
  commands,
  propertyId,
  userName,
  timeZone,
  onOfflineSend,
}: {
  className?: string
  floor: ShownFloor
  check: PosCheck
  menu: PosMenu
  place: string
  commands: PosCommands
  propertyId: string
  userName: string
  timeZone: string
  onOfflineSend: (lines: PosCheckLine[], sendKey: string, kind?: 'order' | 'void') => void
}) {
  const online = useOnline()
  const own = useMe().can('pos.void_after_send')
  const [selected, setSelected] = useState<string>()
  const [removing, setRemoving] = useState<PosCheckLine>()
  // A void after send or a comp (brick 4).
  const [correcting, setCorrecting] = useState<{ kind: Correction; line: PosCheckLine }>()
  const [billing, setBilling] = useState(false)
  const groups = lineGroups(check.lines)
  const unsent = groups.unsent.length

  const lineRow = (line: PosCheckLine) => {
    const open = selected === line.id
    return (
      <li key={line.id} className="border-b border-border">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setSelected(open ? undefined : line.id)}
          className={cn(
            'flex min-h-12 w-full gap-2 px-4 py-2 text-left hover:bg-surface-2',
            open && 'bg-pri-soft',
          )}
        >
          <span className="num w-6 flex-none font-semibold">{line.quantity}</span>
          <span className="min-w-0 grow">
            <span className="block">{line.name}</span>
            <span className="block text-sm text-text-3">{lineDetail(line)}</span>
            {line.comp ? (
              <span className="num block text-sm font-medium text-text-2">
                Comp · {totalWords(line.comp.value)} · {line.comp.reason}
              </span>
            ) : null}
          </span>
          <span className="num">{totalWords(line.lineTotal)}</span>
        </button>
        {open ? (
          <div className="flex flex-wrap gap-2 bg-pri-soft px-4 pb-3">
            <Button
              size="xl"
              variant="danger"
              onClick={() =>
                line.status === 'new' ? setRemoving(line) : setCorrecting({ kind: 'void', line })
              }
            >
              Void
            </Button>
            {line.comp ? null : (
              <Button size="xl" onClick={() => setCorrecting({ kind: 'comp', line })}>
                Comp
              </Button>
            )}
          </div>
        ) : null}
      </li>
    )
  }

  return (
    <aside
      aria-label="Check"
      className={cn('flex min-h-0 flex-col border-border bg-surface lg:border-l', className)}
    >
      <div className="min-h-0 grow overflow-y-auto">
        {check.lines.length === 0 ? (
          <p className="p-4 text-text-2">Nothing on this check yet. Tap an item to add it.</p>
        ) : null}
        {unsent ? (
          <>
            <h2 className="px-4 pt-3 pb-1 text-xs font-semibold tracking-[0.04em] text-text-3 uppercase">
              New · not sent
            </h2>
            <ul>{groups.unsent.map(lineRow)}</ul>
          </>
        ) : null}
        {groups.sent.map((group) => {
          const here = group.lines.some((line) => floor.savedHere.has(line.id))
          return (
            <div key={group.at}>
              <h2 className="num px-4 pt-3 pb-1 text-xs font-semibold tracking-[0.04em] text-text-3 uppercase">
                Sent {clockOf(group.at)}
                {here ? ' · saved on this device' : ''}
              </h2>
              <ul>{group.lines.map(lineRow)}</ul>
            </div>
          )
        })}
      </div>
      <div className="num flex items-center justify-between gap-2 border-t border-border px-4 py-3">
        <span className="text-sm text-text-2">{totalLabel(floor.outlet.pricesIncludeTaxes)}</span>
        <span className="text-lg font-semibold">{totalWords(check.total)}</span>
      </div>
      <div className="px-4 pb-4">
        <Button
          variant="primary"
          size="xl"
          className="h-14 w-full"
          disabled={unsent === 0}
          onClick={async () => {
            const lines = groups.unsent
            const sendKey = await commands.send(check, place, unsent)
            if (!online) onOfflineSend(lines, sendKey)
          }}
        >
          {unsent ? sendWords(unsent) : 'Nothing new to send'}
        </Button>
        <Button
          size="xl"
          className="mt-2 h-12 w-full"
          disabled={check.lines.length === 0}
          onClick={() => setBilling(true)}
        >
          {check.status === 'billed' ? 'Bill · billed' : 'Bill'}
        </Button>
      </div>
      {billing ? (
        <Suspense fallback={null}>
          <BillSheet
            floor={floor}
            check={check}
            menu={menu}
            place={place}
            timeZone={timeZone}
            propertyId={propertyId}
            commands={commands}
            onClose={() => setBilling(false)}
          />
        </Suspense>
      ) : null}
      {correcting ? (
        <CorrectDialog
          kind={correcting.kind}
          line={correcting.line}
          propertyId={propertyId}
          checkId={check.id}
          own={own}
          userName={userName}
          onClose={() => setCorrecting(undefined)}
          onDone={async (reason, note, approval) => {
            const { kind, line } = correcting
            if (kind === 'void') {
              const key = await commands.voidSent(
                check,
                place,
                line,
                reason as VoidSentReason,
                note,
                approval,
              )
              toast.success(`${line.name} voided. The kitchen gets a VOID ticket.`)
              if (!online) onOfflineSend([line], key, 'void')
            } else {
              await commands.comp(check, place, line, reason as CompReason, note, approval)
              toast.success(`${line.name} comped`)
            }
            setCorrecting(undefined)
            setSelected(undefined)
          }}
        />
      ) : null}
      {removing ? (
        <RemoveDialog
          line={removing}
          onClose={() => setRemoving(undefined)}
          onRemove={async (reason, note) => {
            await commands.remove(check, place, removing, reason, note)
            toast.success(`${removing.name} removed`)
            setRemoving(undefined)
            setSelected(undefined)
          }}
        />
      ) : null}
    </aside>
  )
}
