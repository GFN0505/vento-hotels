// The table map (design #11 POSTables): tables by area, free ones neutral with their seats, seated
// ones blue with covers, minutes and the running total, amber when seated over 25 minutes (D9). A
// legend counts them. A free table asks for covers and opens a check; a tap on a seated one opens
// its order straight away (steps-to-cut 3). Its check shows beside the map when the pointer rests on
// it or it has focus, and after a long press on a touch screen (in a dialog on a phone). Two checks
// on one table (two tablets offline) open a list of both, most recent first.
import {
  clockOf,
  itemsWords,
  POS_MAX_COVERS,
  type PosCheck,
  type PosTable,
  seatedWords,
  tableState,
  tablesWithChecks,
  totalLabel,
  totalWords,
  WAITING_WORDS,
} from '@vento/shared'
import { Minus, Plus } from 'lucide-react'
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { cn } from '@/lib/cn'
import { legendCounts, lineDetail, type ShownFloor } from './order-model'
import type { PosCommands } from './use-pos'

type Props = {
  floor: ShownFloor
  commands: PosCommands
  onOpen: (checkId: string) => void
}

// Minutes on the map move on without a refetch.
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

// How long a finger rests on a table before its check shows instead of the order opening.
const LONG_PRESS_MS = 500

// A long press on a touch screen: `onLong` after LONG_PRESS_MS unless the finger lifts or moves
// off; the tap that ends it is then swallowed (`swallow`), so the order doesn't open as well. A
// press that is called off (finger moved, scroll) clears it, and a keyboard Enter is never
// swallowed, so nothing stale eats a later tap or key.
function useLongPress(onLong: (tableId: string) => void) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const fired = useRef(false)
  const pressing = useRef(false)
  // Leaving the map mid-press drops the timer.
  useEffect(() => () => clearTimeout(timer.current), [])
  return {
    start: (event: PointerEvent, tableId: string) => {
      fired.current = false
      if (event.pointerType === 'mouse') return
      pressing.current = true
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        fired.current = true
        onLong(tableId)
      }, LONG_PRESS_MS)
    },
    // The finger lifted: the tap that follows is the end of the press.
    release: () => {
      pressing.current = false
      clearTimeout(timer.current)
    },
    // Called off while still down (moved off, scrolled): nothing to swallow afterwards.
    cancel: () => {
      clearTimeout(timer.current)
      if (pressing.current) fired.current = false
      pressing.current = false
    },
    swallow: (event: MouseEvent) => {
      const was = fired.current && event.detail !== 0
      fired.current = false
      return was
    },
  }
}

const wide = () => window.matchMedia('(min-width: 1024px)').matches

const summaryId = (tableId: string) => `table-${tableId}-check`

// "Check 42 · 3 covers · Emeka Nwosu · opened 19:05 · 4 items · ₦74,000.00. Tap to open the order."
function checkSummary(checks: readonly PosCheck[]): string {
  const [latest] = checks
  if (!latest) return ''
  if (checks.length > 1) return `${checks.length} checks. Tap to list them.`
  return `${[
    latest.number ? `Check ${latest.number}` : 'Saved on this device',
    `${latest.covers} ${latest.covers === 1 ? 'cover' : 'covers'}`,
    latest.serverName,
    `opened ${clockOf(latest.openedAt)}`,
    itemsWords(latest),
    totalWords(latest.total),
  ].join(' · ')}. Tap to open the order.`
}

export function TableMap({ floor, commands, onOpen }: Props) {
  const now = useNow()
  // The table whose check shows beside the map (pointer, focus or long press on a wide screen).
  const [selected, setSelected] = useState<string>()
  const [opening, setOpening] = useState<PosTable>()
  // In a dialog: a table's several checks (tapped), or one table's check after a long press on a
  // phone, which has no room beside the map.
  const [listing, setListing] = useState<string>()
  const press = useLongPress((tableId) => (wide() ? setSelected(tableId) : setListing(tableId)))
  const rows = useMemo(() => tablesWithChecks(floor.tables, floor.checks), [floor])
  const states = rows.map((row) => tableState(row.checks, now))
  const counts = legendCounts(states)
  const areas = [...new Set(floor.tables.map((table) => table.area))]
  const chosen = rows.find((row) => row.table.id === selected && row.checks.length > 0)
  const listed = rows.find((row) => row.table.id === listing && row.checks.length > 0)

  if (floor.tables.length === 0) {
    return (
      <div className="mx-auto flex max-w-lg flex-col gap-2 p-6 text-center">
        <h1 className="text-xl font-semibold">{floor.outlet.name}</h1>
        <p className="text-text-2">
          {floor.outlet.name} has no tables yet. Ask your F&B manager to add them in Outlets and
          tables.
        </p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 grow flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex flex-col gap-5 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">Tables</h1>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-2" aria-label="Legend">
            <Legend swatch="border-border-strong bg-surface" label={`Free ${counts.free}`} />
            <Legend swatch="border-bl-dot bg-bl-bg" label={`Seated ${counts.seated}`} />
            <Legend swatch="border-am-dot bg-am-bg" label={`${WAITING_WORDS} ${counts.waiting}`} />
          </ul>
        </div>
        {areas.map((area) => (
          <section key={area} aria-label={area} className="flex flex-col gap-2.5">
            <h2 className="text-sm font-semibold tracking-[0.04em] text-text-3 uppercase">
              {area}
            </h2>
            <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 xl:grid-cols-5">
              {rows
                .filter((row) => row.table.area === area)
                .map((row) => {
                  const state = tableState(row.checks, now)
                  const latest = row.checks[0]
                  const words = latest
                    ? row.checks.length > 1
                      ? `${row.checks.length} checks`
                      : state === 'waiting'
                        ? WAITING_WORDS
                        : seatedWords(latest, now)
                    : `Free · ${row.table.seats}`
                  return (
                    <li key={row.table.id}>
                      {/* What the side panel shows, for screen readers on every screen size. */}
                      {latest ? (
                        <span id={summaryId(row.table.id)} className="sr-only">
                          {checkSummary(row.checks)}
                        </span>
                      ) : null}
                      <button
                        type="button"
                        aria-describedby={latest ? summaryId(row.table.id) : undefined}
                        aria-current={latest && selected === row.table.id ? 'true' : undefined}
                        onClick={(event) => {
                          if (press.swallow(event)) return
                          if (!latest) setOpening(row.table)
                          else if (row.checks.length === 1) onOpen(latest.id)
                          else setListing(row.table.id)
                        }}
                        // The check beside the map: on hover or focus where there's room for it.
                        onPointerEnter={(event) => {
                          if (latest && event.pointerType === 'mouse') setSelected(row.table.id)
                        }}
                        onFocus={() => {
                          if (latest && wide()) setSelected(row.table.id)
                        }}
                        onPointerDown={(event) => {
                          if (latest) press.start(event, row.table.id)
                        }}
                        onPointerUp={press.release}
                        onPointerLeave={press.cancel}
                        onPointerCancel={press.cancel}
                        // A long press shows the check, not the browser's menu.
                        onContextMenu={(event) => {
                          if (latest) event.preventDefault()
                        }}
                        className={cn(
                          'flex min-h-16 w-full touch-manipulation flex-col items-center justify-center gap-1 border-[1.5px] px-2 py-3 text-center select-none [-webkit-touch-callout:none]',
                          row.table.shape === 'round' ? 'rounded-full' : 'rounded-md',
                          state === 'free' && 'border-border-strong bg-surface hover:bg-surface-2',
                          state === 'seated' && 'border-bl-dot bg-bl-bg text-bl',
                          state === 'waiting' && 'border-am-dot bg-am-bg text-am',
                          selected === row.table.id && 'ring-3 ring-pri-line',
                        )}
                      >
                        <span className="text-lg font-semibold">
                          <span className="sr-only">Table </span>
                          {row.table.name}
                        </span>
                        <span className="num text-sm">{words}</span>
                      </button>
                    </li>
                  )
                })}
            </ul>
          </section>
        ))}
      </div>
      <aside
        aria-label="Selected table"
        aria-live="polite"
        className="border-border bg-surface max-lg:hidden lg:flex lg:flex-col lg:border-l"
      >
        {chosen ? (
          <TablePanel
            table={chosen.table}
            checks={chosen.checks}
            pricesIncludeTaxes={floor.outlet.pricesIncludeTaxes}
            onOpen={onOpen}
          />
        ) : (
          <p className="p-5 text-text-2">
            Tap a table to open its order, or a free table to open one. Point at a seated table to
            see its check here.
          </p>
        )}
      </aside>
      {listed ? (
        <Dialog
          open
          onClose={() => setListing(undefined)}
          title={
            listed.checks.length > 1
              ? `Table ${listed.table.name} · ${listed.checks.length} checks`
              : `Table ${listed.table.name}`
          }
        >
          <TablePanel
            table={listed.table}
            checks={listed.checks}
            pricesIncludeTaxes={floor.outlet.pricesIncludeTaxes}
            onOpen={onOpen}
            bare
          />
        </Dialog>
      ) : null}
      {opening ? (
        <CoversDialog
          table={opening}
          onClose={() => setOpening(undefined)}
          onOpen={async (covers) => {
            const id = await commands.open(opening, covers)
            setOpening(undefined)
            onOpen(id)
          }}
        />
      ) : null}
    </div>
  )
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5">
      <i aria-hidden="true" className={cn('size-3 rounded-[4px] border-[1.5px]', swatch)} />
      <span className="num">{label}</span>
    </li>
  )
}

function TablePanel({
  table,
  checks,
  pricesIncludeTaxes,
  onOpen,
  bare = false,
}: {
  table: PosTable
  checks: PosCheck[]
  pricesIncludeTaxes: boolean
  onOpen: (checkId: string) => void
  // In a dialog, which has the title.
  bare?: boolean
}) {
  return (
    <div className="flex min-h-0 flex-col overflow-y-auto">
      {bare ? null : (
        <h2 className="border-b border-border px-4 py-3 text-lg font-semibold">
          Table {table.name}
          {checks.length > 1 ? ` · ${checks.length} checks` : ''}
        </h2>
      )}
      {checks.map((check) => (
        <div key={check.id} className="flex flex-col border-b border-border last:border-b-0">
          <p className="num px-4 pt-3 text-sm text-text-2">
            {check.covers} {check.covers === 1 ? 'cover' : 'covers'} · {check.serverName} · opened{' '}
            {clockOf(check.openedAt)}
            {check.number ? ` · check ${check.number}` : ' · saved on this device'}
          </p>
          <ul className="flex flex-col px-4 py-2">
            {check.lines.length === 0 ? (
              <li className="py-1.5 text-text-2">Nothing on this check yet.</li>
            ) : (
              check.lines.map((line) => (
                <li key={line.id} className="flex gap-2 py-1.5">
                  <span className="num w-6 flex-none font-semibold">{line.quantity}</span>
                  <span className="min-w-0 grow">
                    <span className="block truncate">{line.name}</span>
                    <span className="block truncate text-sm text-text-3">{lineDetail(line)}</span>
                  </span>
                  <span className="num">{totalWords(line.lineTotal)}</span>
                </li>
              ))
            )}
          </ul>
          <div className="num flex items-center justify-between gap-2 border-t border-border px-4 py-2.5 font-semibold">
            <span className="text-sm font-normal text-text-2">
              {totalLabel(pricesIncludeTaxes)}
            </span>
            <span>{totalWords(check.total)}</span>
          </div>
          <div className="px-4 pb-4">
            <Button variant="primary" size="xl" className="w-full" onClick={() => onOpen(check.id)}>
              Open order
            </Button>
          </div>
        </div>
      ))}
    </div>
  )
}

export function CoversStepper({
  label,
  value,
  onChange,
}: {
  label: string
  value: number
  onChange: (value: number) => void
}) {
  return (
    <fieldset className="flex items-center gap-2">
      <legend className="sr-only">{label}</legend>
      <Button
        size="icon"
        className="size-12 lg:size-12"
        aria-label="Fewer covers"
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        <Minus className="size-4" aria-hidden="true" />
      </Button>
      <output aria-live="polite" className="num w-8 text-center text-lg font-semibold">
        {value}
      </output>
      <Button
        size="icon"
        className="size-12 lg:size-12"
        aria-label="More covers"
        disabled={value >= POS_MAX_COVERS}
        onClick={() => onChange(value + 1)}
      >
        <Plus className="size-4" aria-hidden="true" />
      </Button>
    </fieldset>
  )
}

function CoversDialog({
  table,
  onClose,
  onOpen,
}: {
  table: PosTable
  onClose: () => void
  onOpen: (covers: number) => Promise<void>
}) {
  const [covers, setCovers] = useState(Math.min(table.seats, POS_MAX_COVERS))
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Covers for table ${table.name}`}
      description={`${table.seats} ${table.seats === 1 ? 'seat' : 'seats'} · ${table.area}`}
      footer={
        <>
          <Button size="xl" onClick={onClose}>
            Cancel
          </Button>
          <Button
            size="xl"
            variant="primary"
            loading={busy}
            onClick={async () => {
              setBusy(true)
              await onOpen(covers)
            }}
          >
            Open table
          </Button>
        </>
      }
    >
      <CoversStepper label="Covers" value={covers} onChange={setCovers} />
    </Dialog>
  )
}
