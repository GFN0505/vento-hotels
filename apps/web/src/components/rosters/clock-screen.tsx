// The clock-in screen (design #44 Clock in with PIN; spec: stage-5-rosters.md): full screen at /clock
// on a hotel's registered phone or tablet (a staff entrance), with no one signed in. Staff pick their
// name, type their 4-digit clock-in PIN and press Clock in or Clock out. Online the clock time goes
// straight to Vento with the PIN, checked there under the lockout (five wrong tries lock it for 15
// minutes, as sign-in PINs). With no connection the device checks the PIN itself, proves it for this
// one clock time (offline-pin.ts) and keeps it in its own outbox (clock-queue.ts) until the
// connection is back; Vento marks it Offline (decision 0042).
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  CLOCK_SAVED_OFFLINE,
  type ClockKind,
  type ClockPerson,
  type ClockScreen as ClockScreenData,
  clockBinding,
  newId,
  PIN_LENGTH,
  rosterDepartmentLabel,
  wallClock,
} from '@vento/shared'
import { CircleCheck, Clock, TriangleAlert, WifiOff } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { checkPinOffline } from '@/components/pos/orders/offline-pin'
import { Button } from '@/components/ui/button'
import { PinPad } from '@/components/ui/pin-pad'
import { api } from '@/lib/api'
import { errorCode, errorData, isConnectionProblem, problemMessage } from '@/lib/errors'
import { initials } from '@/lib/team'
import { usePageTitle } from '@/lib/title'
import { useOnline } from '@/offline/connection'
import {
  dismissPunch,
  enqueuePunch,
  savedScreen,
  saveScreen,
  useQueuedPunches,
} from './clock-queue'
import './rosters.css'

type Ready = Extract<ClockScreenData, { status: 'ready' }>
const DONE_MS = 4000

export function ClockScreen() {
  usePageTitle('Clock in')
  const screen = useQuery({
    queryKey: ['clock-screen'],
    queryFn: async () => {
      try {
        const fresh = await api.clock.screen()
        if (fresh.status === 'ready') await saveScreen(fresh)
        return fresh
      } catch (error) {
        // No connection: the names and PIN checks this device saved last time.
        const saved = await savedScreen<Ready>()
        if (saved && isConnectionProblem(error as { status?: number })) return saved
        throw error
      }
    },
    refetchInterval: 60_000,
    retry: false,
  })
  if (screen.isPending) {
    return (
      <main className="rs-clock">
        <p className="rs-centre rs-muted">Loading…</p>
      </main>
    )
  }
  const data = screen.data
  if (!data) {
    return (
      <Notice
        title="Couldn't reach Vento"
        text="Check this device's connection. It tries again on its own."
        retry={() => void screen.refetch()}
      />
    )
  }
  if (data.status !== 'ready') return <NotAClock screen={data} />
  return <Clocking screen={data} />
}

function NotAClock({ screen }: { screen: Exclude<ClockScreenData, Ready> }) {
  const [title, text] =
    screen.status === 'off'
      ? [
          'Clock-in is not switched on',
          'Ask Vento to switch on Rosters & attendance for your group.',
        ]
      : screen.status === 'kitchen_display'
        ? [`${screen.device} is a kitchen display`, "A kitchen display can't be used to clock in."]
        : screen.status === 'revoked'
          ? ['This device was removed', 'A manager registers it again in Settings › Devices.']
          : [
              "This browser isn't a hotel device",
              'A manager registers it in Settings › Devices, then staff clock in here.',
            ]
  const register = screen.status !== 'off' && screen.status !== 'kitchen_display'
  return <Notice title={title} text={text} register={register} />
}

function Notice({
  title,
  text,
  retry,
  register,
}: {
  title: string
  text: string
  retry?: () => void
  register?: boolean
}) {
  return (
    <main className="rs-clock">
      <div className="rs-centre">
        <Clock aria-hidden="true" />
        <h1>{title}</h1>
        <p className="rs-muted">{text}</p>
        {retry ? <Button onClick={retry}>Try again</Button> : null}
        {register ? (
          <Link
            to="/settings/devices"
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
          >
            Open Settings › Devices
          </Link>
        ) : null}
      </div>
    </main>
  )
}

function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 10_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function Clocking({ screen }: { screen: Ready }) {
  const online = useOnline()
  const now = useNow()
  const queued = useQueuedPunches()
  const [person, setPerson] = useState<ClockPerson>()
  const [done, setDone] = useState<{ words: string; saved: boolean }>()
  useEffect(() => {
    if (!done) return
    const timer = window.setTimeout(() => setDone(undefined), DONE_MS)
    return () => window.clearTimeout(timer)
  }, [done])
  const refused = queued.filter((q) => q.state === 'refused')
  const waiting = queued.length - refused.length
  return (
    <main className="rs-clock">
      <header className="rs-clock-top">
        <div className="rs-grow">
          <h1>{person ? 'Clock in or out' : 'Clock in'}</h1>
          <p className="rs-small rs-muted">
            {screen.hotel} · {screen.device}
          </p>
        </div>
        <span className="rs-clock-time">{wallClock(now, screen.timeZone)}</span>
      </header>
      <div className="rs-clock-body">
        {online ? null : (
          <p className="rs-note is-amber" role="status">
            <WifiOff aria-hidden="true" />
            <span>Offline. Clock times save on this device and send when there's signal.</span>
          </p>
        )}
        {waiting > 0 && online ? (
          <p className="rs-note" role="status">
            Sending {waiting} clock {waiting === 1 ? 'time' : 'times'}…
          </p>
        ) : null}
        {refused.map((item) => (
          <div key={item.input.idempotencyKey} className="rs-note is-rose" role="alert">
            <TriangleAlert aria-hidden="true" />
            <span className="rs-grow">
              {item.name}'s clock {item.input.kind} at{' '}
              {wallClock(new Date(item.input.occurredAt), screen.timeZone)} wasn't saved:{' '}
              {item.message} Tell HR.
            </span>
            <Button size="sm" onClick={() => void dismissPunch(item.input.idempotencyKey)}>
              OK
            </Button>
          </div>
        ))}
        {done ? (
          <div className="rs-done" role="status">
            <CircleCheck aria-hidden="true" />
            <strong>{done.words}</strong>
            {done.saved ? <span>{CLOCK_SAVED_OFFLINE}</span> : null}
            <Button onClick={() => setDone(undefined)}>Next person</Button>
          </div>
        ) : person ? (
          <PinStep
            key={person.id}
            person={person}
            screen={screen}
            online={online}
            onBack={() => setPerson(undefined)}
            onDone={(words, saved) => {
              setPerson(undefined)
              setDone({ words, saved })
            }}
          />
        ) : (
          <PickName people={screen.people} onPick={setPerson} />
        )}
      </div>
    </main>
  )
}

function PickName({
  people,
  onPick,
}: {
  people: readonly ClockPerson[]
  onPick: (person: ClockPerson) => void
}) {
  const [search, setSearch] = useState('')
  const shown = useMemo(() => {
    const words = search.trim().toLowerCase()
    return words ? people.filter((p) => p.fullName.toLowerCase().includes(words)) : people
  }, [people, search])
  if (people.length === 0) {
    return (
      <div className="rs-centre">
        <h2>No one can clock in here yet</h2>
        <p className="rs-muted">HR sets each person's clock-in PIN on their employee page.</p>
      </div>
    )
  }
  return (
    <>
      <label className="rs-visually-hidden" htmlFor="clock-search">
        Find your name
      </label>
      <input
        id="clock-search"
        className="rs-search"
        type="search"
        placeholder="Find your name"
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {shown.length === 0 ? (
        <p className="rs-muted">No one called "{search.trim()}" here.</p>
      ) : (
        <ul className="rs-people" aria-label="Staff">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => onPick(p)}>
                <span className="rs-avatar" aria-hidden="true">
                  {initials(p.fullName)}
                </span>
                <span className="rs-grow">
                  <span className="rs-person-name">{p.fullName}</span>
                  <span className="rs-person-job">{personLine(p)}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

const personLine = (p: ClockPerson) =>
  [
    rosterDepartmentLabel(p.department),
    p.shiftToday ? `rostered ${p.shiftToday.span}` : 'not rostered today',
  ].join(' · ')

function PinStep({
  person,
  screen,
  online,
  onBack,
  onDone,
}: {
  person: ClockPerson
  screen: Ready
  online: boolean
  onBack: () => void
  onDone: (words: string, saved: boolean) => void
}) {
  const [pin, setPin] = useState('')
  const [shake, setShake] = useState(0)
  const [problem, setProblem] = useState<string>()
  const [busy, setBusy] = useState<ClockKind>()
  // Suggest the other one after a clock-in or out in the past day.
  const next: ClockKind = person.last?.kind === 'in' ? 'out' : 'in'
  const time = wallClock(new Date(), screen.timeZone)

  async function clock(kind: ClockKind) {
    if (pin.length !== PIN_LENGTH || busy) return
    setBusy(kind)
    setProblem(undefined)
    try {
      const punch = {
        employeeId: person.id,
        kind,
        occurredAt: new Date().toISOString(),
        idempotencyKey: newId(),
      }
      const words = `${person.fullName.split(' ')[0]} clocked ${kind} at ${wallClock(new Date(punch.occurredAt), screen.timeZone)}`
      if (online) {
        // Online the PIN goes to Vento, which checks it under the lockout. It is never kept here.
        try {
          await api.clock.punch({ ...punch, offline: false, pin })
          onDone(words, false)
          return
        } catch (error) {
          // Lost the connection on the way: saved here as an offline clock time, same key.
          if (!isConnectionProblem(error as { status?: number })) {
            wrong(pinProblem(error))
            return
          }
        }
      }
      // With no connection Vento won't take a PIN that was locked when this list was loaded.
      if (person.locked) {
        wrong('Your PIN is locked. Try again later, or ask HR.')
        return
      }
      const checked = await checkPinOffline(
        { memberId: person.id, offlineSalt: person.offlineSalt, verifier: person.verifier },
        pin,
        clockBinding(punch),
      )
      if (!checked.ok) {
        wrong(
          checked.locked
            ? 'Too many wrong PINs. Try again in 15 minutes, or ask HR.'
            : `Wrong PIN. ${checked.triesLeft} ${checked.triesLeft === 1 ? 'try' : 'tries'} left.`,
        )
        return
      }
      await enqueuePunch({
        input: { ...punch, offline: true, proof: checked.proof },
        name: person.fullName,
      })
      onDone(words, true)
    } finally {
      setBusy(undefined)
    }
  }

  function wrong(message: string) {
    setPin('')
    setShake((n) => n + 1)
    setProblem(message)
  }

  return (
    <>
      <div className="rs-clock-who">
        <span className="rs-avatar is-lg" aria-hidden="true">
          {initials(person.fullName)}
        </span>
        <h2>{person.fullName}</h2>
        <p className="rs-small rs-muted">{personLine(person)}</p>
        {person.last ? (
          <p className="rs-faint">
            Last clocked {person.last.kind} at{' '}
            {wallClock(new Date(person.last.at), screen.timeZone)}
          </p>
        ) : null}
      </div>
      <div className="rs-pin">
        <p className="rs-muted" id="clock-pin-label">
          Your clock-in PIN
        </p>
        <PinPad
          length={pin.length}
          shake={shake}
          error={Boolean(problem)}
          disabled={Boolean(busy)}
          onDigit={(digit) => {
            setProblem(undefined)
            setPin((p) => (p.length < PIN_LENGTH ? p + digit : p))
          }}
          onErase={() => setPin((p) => p.slice(0, -1))}
          onEnter={() => void clock(next)}
          onEscape={onBack}
          corner={
            <Button variant="ghost" onClick={onBack}>
              Switch
            </Button>
          }
        />
        {problem ? (
          <p className="rs-note is-rose" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
      <div className="rs-clock-buttons">
        <Button
          variant={next === 'in' ? 'primary' : 'default'}
          disabled={pin.length !== PIN_LENGTH || Boolean(busy)}
          loading={busy === 'in'}
          onClick={() => void clock('in')}
        >
          {next === 'in' ? `Clock in · ${time}` : 'Clock in'}
        </Button>
        <Button
          variant={next === 'out' ? 'primary' : 'default'}
          disabled={pin.length !== PIN_LENGTH || Boolean(busy)}
          loading={busy === 'out'}
          onClick={() => void clock('out')}
        >
          {next === 'out' ? `Clock out · ${time}` : 'Clock out'}
        </Button>
      </div>
      <p className="rs-faint rs-text-centre">
        Works offline. Times are taken from this device and checked when it syncs; Vento marks them
        Offline.
      </p>
    </>
  )
}

function pinProblem(error: unknown): string {
  const code = errorCode(error)
  if (code === 'PIN_LOCKED') return 'Too many wrong PINs. Try again in 15 minutes, or ask HR.'
  if (code === 'PIN_NEEDS_RESET') return 'Your PIN is locked. Ask HR to set a new one.'
  const left = errorData(error).triesLeft
  if (typeof left === 'number') return `Wrong PIN. ${left} ${left === 1 ? 'try' : 'tries'} left.`
  return problemMessage(error)
}
