// The kitchen display (spec: docs/specs/stage-3-kitchen-display.md, design #11 KDS, plan ⚑ 3): a
// registered kitchen_display device shows its stations' tickets with no PIN. It asks every 1.5
// seconds, so a Send shows within 2; each ticket has its timer (amber from 10 minutes, rose from 15),
// items large with choices and the kitchen note, and Bump. "Print tickets as they arrive" prints each
// new ticket on this device's printer. Without a connection it keeps the last tickets on screen.
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  type BoardTicket,
  clockOf,
  KDS_POLL_MS,
  type KitchenBoard,
  seatWords,
  ticketAge,
  ticketPlace,
  ticketTimer,
} from '@vento/shared'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { usePageTitle } from '@/lib/title'
import { printTickets } from './ticket-print'
import './kitchen.css'

const BOARD_KEY = ['kitchen-board']
const LATE_MS = 2 * 60_000
// A new ticket is marked "New" this long.
const NEW_MS = 3000
type Ready = Extract<KitchenBoard, { status: 'ready' }>

export function KitchenDisplay() {
  usePageTitle('Kitchen display')
  const board = useQuery({
    queryKey: BOARD_KEY,
    queryFn: () => api.kitchen.board(),
    refetchInterval: KDS_POLL_MS,
    refetchIntervalInBackground: true,
    retry: false,
  })
  if (board.isPending) {
    return (
      <main className="kds">
        <p className="kds-empty kds-muted">Loading tickets…</p>
      </main>
    )
  }
  const data = board.data
  if (!data) {
    return (
      <Notice
        title="Couldn't reach Vento"
        text="Check this screen's connection. It tries again on its own."
      />
    )
  }
  if (data.status !== 'ready') return <NotADisplay board={data} />
  return <Board board={data} stale={board.isError} updatedAt={board.dataUpdatedAt} />
}

function NotADisplay({ board }: { board: Exclude<KitchenBoard, Ready> }) {
  const text = {
    unregistered:
      'Sign in as a manager on this screen, then register it in Settings › Devices as a Kitchen display with the stations it shows.',
    not_display: `This browser is ${'name' in board ? board.name : 'a device'}, not a kitchen display. Register a kitchen display in Settings › Devices.`,
    revoked: 'This screen was removed from Vento. Ask your manager to register it again.',
    off: "Restaurant & bar isn't switched on for your group. Ask Vento if you'd like to use it.",
  }[board.status]
  return (
    <Notice
      title="This screen isn't a kitchen display yet"
      text={text}
      link={board.status === 'unregistered' || board.status === 'not_display'}
    />
  )
}

function Notice({ title, text, link }: { title: string; text: string; link?: boolean }) {
  return (
    <main className="kds">
      <div className="kds-card">
        <h1>{title}</h1>
        <p>{text}</p>
        {link ? <Link to="/settings/devices">Open Settings › Devices</Link> : null}
      </div>
    </main>
  )
}

// The display's clock, set from the server's at each answer so timers don't drift with the device.
function useNow(serverNow: string) {
  const offset = useMemo(() => Date.parse(serverNow) - Date.now(), [serverNow])
  const [now, setNow] = useState(() => Date.now() + offset)
  useEffect(() => {
    setNow(Date.now() + offset)
    const timer = setInterval(() => setNow(Date.now() + offset), 1000)
    return () => clearInterval(timer)
  }, [offset])
  return now
}

function Board({ board, stale, updatedAt }: { board: Ready; stale: boolean; updatedAt: number }) {
  const { device, tickets } = board
  const queryClient = useQueryClient()
  const now = useNow(board.now)
  const [busy, setBusy] = useState<string>()
  const { fresh, said } = useNewTickets(board)

  const bump = async (ticket: BoardTicket) => {
    setBusy(ticket.id)
    try {
      await api.kitchen.bump({ ticketId: ticket.id })
      queryClient.setQueryData<KitchenBoard>(BOARD_KEY, (data) =>
        data?.status === 'ready'
          ? { ...data, tickets: data.tickets.filter((row) => row.id !== ticket.id) }
          : data,
      )
    } catch {
      toast.error(`Couldn't bump ${ticketPlace(ticket)}. Check the connection and try again.`)
    } finally {
      setBusy(undefined)
    }
  }
  const print = (ticket: BoardTicket) => {
    printTickets([ticket], device.timeZone)
    void api.kitchen.printed({ ticketIds: [ticket.id], explicit: true }).catch(() => undefined)
  }
  const togglePrinting = async (on: boolean) => {
    try {
      await api.kitchen.setPrinting({ on })
      await queryClient.invalidateQueries({ queryKey: BOARD_KEY })
    } catch {
      toast.error("Couldn't change printing. Check the connection and try again.")
    }
  }

  return (
    <main className="kds">
      <header className="kds-top">
        <h1>Kitchen</h1>
        <span className="kds-muted">
          {device.stations.join(' · ')} · {device.name}
        </span>
        <span className="kds-grow" />
        <span className="kds-muted">{tickets.length} open</span>
        <span className="kds-legend" aria-hidden="true">
          <span>
            <i data-age="fresh" />
            under 10 min
          </span>
          <span>
            <i data-age="amber" />
            10–15
          </span>
          <span>
            <i data-age="rose" />
            over 15
          </span>
        </span>
        <label className="kds-switch">
          <input
            type="checkbox"
            checked={device.printsTickets}
            onChange={(event) => void togglePrinting(event.target.checked)}
          />
          Print tickets as they arrive
        </label>
        <span className="kds-clock">{clockOf(new Date(now).toISOString(), device.timeZone)}</span>
      </header>
      {stale ? (
        <p className="kds-banner" role="status">
          No connection. Tickets as of {clockOf(new Date(updatedAt).toISOString(), device.timeZone)}
          ; new ones show when it's back.
        </p>
      ) : null}
      <p className="kds-sr" role="status">
        {said}
      </p>
      <div className="kds-body">
        {tickets.length === 0 ? (
          <p className="kds-empty kds-muted">
            No tickets. New orders show here as soon as they're sent.
          </p>
        ) : (
          <ul className="kds-grid" aria-label="Tickets">
            {tickets.map((ticket) => (
              <Ticket
                key={ticket.id}
                ticket={ticket}
                now={now}
                busy={busy === ticket.id}
                fresh={fresh.has(ticket.id)}
                onBump={() => void bump(ticket)}
                onPrint={() => print(ticket)}
              />
            ))}
          </ul>
        )}
        <AllDay tickets={tickets} />
      </div>
    </main>
  )
}

type TicketProps = {
  ticket: BoardTicket
  now: number
  busy: boolean
  fresh: boolean
  onBump: () => void
  onPrint: () => void
}

const OVER = { fresh: '', amber: 'Over 10 min', rose: 'Over 15 min' } as const

function Ticket({ ticket, now, busy, fresh, onBump, onPrint }: TicketProps) {
  // A VOID ticket (brick 4) names itself first, so the cook stops that item.
  // A room-service order (brick 6b) reads "Room service · Room 502", with no covers.
  const name = `${ticket.kind === 'void' ? 'VOID · ' : ''}${
    ticket.room ? `${ticket.outlet} · ${ticketPlace(ticket)}` : ticketPlace(ticket)
  }`
  const id = useId()
  const age = ticketAge(ticket.sentAt, now)
  const timer = ticketTimer(ticket.sentAt, now)
  const [minutes = '0', seconds = '0'] = timer.split(':')
  return (
    <li
      className="kds-ticket"
      data-new={fresh || undefined}
      aria-labelledby={`${id}-name ${id}-where`}
    >
      <div className="kds-head" data-age={age}>
        <div>
          <h2 id={`${id}-name`}>
            {name}
            {ticket.room ? null : ` · ${ticket.covers} ${ticket.covers === 1 ? 'cover' : 'covers'}`}
          </h2>
          <small id={`${id}-where`}>
            {ticket.station} · {ticket.outlet} · {ticket.server}
          </small>
          {fresh ? <span className="kds-chip">New</span> : null}
        </div>
        <div className="kds-when">
          <span
            className="kds-timer"
            role="timer"
            aria-label={`Waiting ${Number(minutes)} min ${Number(seconds)} s${OVER[age] ? `, ${OVER[age].toLowerCase()}` : ''}`}
          >
            {timer}
          </span>
          {OVER[age] ? <span className="kds-over">{OVER[age]}</span> : null}
          <button
            type="button"
            className="kds-print"
            onClick={onPrint}
            aria-label={`Print ${name} · ${ticket.station}`}
          >
            Print
          </button>
        </div>
      </div>
      {ticket.printedOffline ? <span className="kds-badge">Printed offline</span> : null}
      <ul className="kds-lines">
        {ticket.lines.map((line, index) => (
          // Lines of one ticket never move, so their place is a stable key.
          // biome-ignore lint/suspicious/noArrayIndexKey: see above
          <li key={index}>
            <b className="kds-qty">{line.quantity} ×</b> {line.name}
            {line.seat !== null ? <small>{seatWords(line.seat)}</small> : null}
            {line.modifiers.map((modifier) => (
              <small key={modifier}>{modifier}</small>
            ))}
            {line.note ? <small className="kds-note">Note: {line.note}</small> : null}
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="kds-bump"
        onClick={onBump}
        disabled={busy}
        aria-label={`Bump ${name} · ${ticket.station}`}
      >
        Bump
      </button>
    </li>
  )
}

// How many of each item are waiting, across the open tickets (design: "All day").
function AllDay({ tickets }: { tickets: readonly BoardTicket[] }) {
  const counts = new Map<string, number>()
  for (const line of tickets.flatMap((ticket) => ticket.lines)) {
    counts.set(line.name, (counts.get(line.name) ?? 0) + line.quantity)
  }
  const rows = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return (
    <aside className="kds-side" aria-label="All day">
      <h2>ALL DAY</h2>
      <ul>
        {rows.map(([name, count]) => (
          <li key={name}>
            <span>{name}</span>
            <b>{count}</b>
          </li>
        ))}
      </ul>
    </aside>
  )
}

// Tickets that arrived while the display is open: marked "New" for 3 seconds and announced. With
// "Print tickets as they arrive" on, each one not printed yet (by another display, or its tablet
// offline) prints here once.
function useNewTickets(board: Ready) {
  const seen = useRef<Set<string>>(undefined)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set())
  const [said, setSaid] = useState('')
  useEffect(() => {
    const ids = board.tickets.map((ticket) => ticket.id)
    if (!seen.current) {
      seen.current = new Set(ids)
      return
    }
    const known = seen.current
    const arrived = board.tickets.filter((ticket) => !known.has(ticket.id))
    for (const id of ids) known.add(id)
    if (arrived.length === 0) return
    setFresh((now) => new Set([...now, ...arrived.map((ticket) => ticket.id)]))
    setSaid(arrived.map((ticket) => `New ticket: ${ticketPlace(ticket)}`).join('. '))
    setTimeout(
      () => setFresh((now) => new Set([...now].filter((id) => !arrived.some((t) => t.id === id)))),
      NEW_MS,
    )
    // A Send that syncs late was made offline: its tablet printed it, and says so right after.
    const toPrint = arrived.filter(
      (ticket) =>
        ticket.printedAt === null && Date.parse(board.now) - Date.parse(ticket.sentAt) < LATE_MS,
    )
    if (!board.device.printsTickets || toPrint.length === 0) return
    printTickets(toPrint, board.device.timeZone)
    void api.kitchen
      .printed({ ticketIds: toPrint.map((ticket) => ticket.id) })
      .catch(() => undefined)
  }, [board])
  return { fresh, said }
}
