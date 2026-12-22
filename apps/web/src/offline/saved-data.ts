// The data people last saw, kept on the device (decision 0009, offline shell): who they are, their
// group, its hotels and Home's figures. When Vento can't be reached, pages open with this copy and
// say when it was saved. Only reference data is kept: never guest records or ID numbers. It's all
// cleared on sign-out; when a shared device is locked, everything but the front desk lists goes
// (decision 0029: today's and tomorrow's lists stay on the desk PC through PIN locks).
import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query'
import { clearAll, getItem, setItem } from './store'

const KEY = 'queries'
const SESSION_KEY = 'vento.lastSession'

// The API paths worth keeping. Everything else is fetched fresh. Rooms and rates are kept so their pages
// opens offline (read-only) and the front desk bricks can show rooms through a power cut; hotels and
// companies so their settings open read-only offline.
const KEPT = new Set([
  'organization.current',
  'organization.home',
  // Home's figures (Stage 1 close-out): counts and naira totals only, never names.
  'home.desk',
  'home.hotel',
  'home.group',
  // Every role's Home (Stage 5): counts, table and outlet names, staff names on voids; no guests.
  'home.work',
  'properties.list',
  'properties.get',
  'entities.list',
  'roomTypes.list',
  'rooms.list',
  'rooms.summary',
  // Rate plans and the calendar pages already opened (and the ones fetched ahead): read-only offline.
  'ratePlans.list',
  'ratePlans.overview',
  'ratePlans.get',
  'rates.calendar',
  // The tape chart and day list last loaded (brick 7): readable offline under the banner, with
  // guests' names only (no contact or ID details); cleared on sign-out and device lock.
  'tapeChart.get',
  // The front desk lists (brick 8): names, booking numbers, rooms, nationality and readiness; no
  // phone, email, address or ID numbers. Kept through PIN locks (decision 0029), and the rule set
  // in force, so an assigned arrival can be checked in offline.
  'frontDesk.list',
  'ruleSets.current',
  // Folios opened at the desk and the payment dialog's options (brick 10): balances as of the last
  // load (no contact or ID details; references masked), so a payment can be taken offline.
  'folios.get',
  'payments.options',
  // Corporate accounts (brick 12): the list and the account pages already opened, readable
  // offline under the banner; company figures only, no guest names (invoices aren't kept).
  'corporate.list',
  'corporate.get',
  // Travel agents (Stage 4 brick 10): the agencies, their linked plans and the picker's answers,
  // like corporate accounts; agency data only. Their bookings (guest names) aren't kept.
  'travelAgents.list',
  'travelAgents.get',
  'travelAgents.search',
  // The attendant's rooms in order with their checklists (Stage 2 brick 3): room numbers and flags,
  // no guest names, so Start, Done and DND work through a power cut.
  'housekeeping.myRooms',
  // The supervisor's Inspections list (Stage 2 brick 4): room numbers, attendants and checklists,
  // no guest names, so pass and send back work through a power cut.
  'housekeeping.inspections',
  // The room checks due (Stage 2 brick 8): floors and room numbers only, never what the system
  // says, so a floor is checked through a power cut.
  'roomChecks.due',
  // The housekeeping and maintenance Homes (Stage 2 brick 13) read the room status board, the
  // maintenance board and Assets & power: room numbers, statuses, counts and staff names. What people
  // type (a work order's title, place, note and reporter; a reading's note) could name a guest, so it
  // is dropped before saving (TYPED below). Cleared on sign-out and on a PIN lock, like all but the
  // front desk lists, so the next person on a shared phone can't read them offline.
  'housekeeping.board',
  'workOrders.board',
  'powerLog.get',
  // Outlets, tables and the menu (Stage 3 brick 1): no guest data. The device menu is what POS
  // tablets sell from through a power cut; the setup pages open read-only offline.
  'pos.menu',
  'pos.setup',
  'pos.items',
  'pos.tables',
  // The table map with its open checks and the tablet's outlet (Stage 3 brick 2): table names,
  // items, covers and staff names; a room-service order adds its room and the guest's display name
  // (brick 6b), as the in-house list below has, and no contact or ID data. With the menu, they stay through a PIN lock, so
  // the next waiter on the tablet sells through a power cut.
  'pos.floor',
  'pos.thisDevice',
  // Rooms with a guest in house for post to room (brick 6): room, display name, stay and the desk's
  // switch, no contact or ID data. Kept through a PIN lock: the next waiter posts through a power cut.
  'pos.inHouse',
  // Who may approve a void after send or a comp, with their PIN verifiers (brick 4), so the tablet
  // checks a manager's PIN through a power cut. Cleared on a PIN lock, like all but the lists below.
  'pos.approvers',
])

type Json = Record<string, unknown>
const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null
const eachOf = (data: unknown, list: string, strip: Json): unknown =>
  isJson(data) && Array.isArray(data[list])
    ? { ...data, [list]: data[list].map((row) => (isJson(row) ? { ...row, ...strip } : row)) }
    : data

// Free text dropped from the saved copy, per path (the screens fall back to the category and area).
const TYPED: Record<string, (data: unknown) => unknown> = {
  'workOrders.board': (data) =>
    eachOf(data, 'items', { title: '', location: null, reportedByName: '', resolutionNote: null }),
  'powerLog.get': (data) => eachOf(data, 'days', { note: null }),
}

export function withoutTyped(state: ReturnType<typeof dehydrate>): ReturnType<typeof dehydrate> {
  return {
    ...state,
    queries: state.queries.map((query) => {
      const strip = TYPED[pathOf(query.queryKey)]
      return strip ? { ...query, state: { ...query.state, data: strip(query.state.data) } } : query
    }),
  }
}

// What survives a PIN lock on a shared device (decision 0029).
const KEPT_THROUGH_LOCK = new Set([
  'frontDesk.list',
  'ruleSets.current',
  'folios.get',
  'payments.options',
  // A POS tablet's menu, table map and outlet (Stage 3 brick 2).
  'pos.menu',
  'pos.floor',
  'pos.thisDevice',
  'pos.inHouse',
])

type Saved = { savedAt: number; state: ReturnType<typeof dehydrate> }

function pathOf(queryKey: readonly unknown[]): string {
  const path = queryKey[0]
  return Array.isArray(path) ? path.join('.') : ''
}

export function isKept(queryKey: readonly unknown[]): boolean {
  return KEPT.has(pathOf(queryKey))
}

export const isKeptThroughLock = (queryKey: readonly unknown[]) =>
  KEPT_THROUGH_LOCK.has(pathOf(queryKey))

let savedAt: number | undefined

export const lastSavedAt = () => savedAt

// Before the first render: put the saved copy in the cache, marked as old so it refreshes online.
export async function restore(client: QueryClient) {
  const saved = await getItem<Saved>(KEY)
  if (!saved) return
  savedAt = saved.savedAt
  hydrate(client, saved.state)
  // Shown at once, but fetched again as soon as a page uses it: a copy saved seconds before a
  // reload can already be out of date (a hotel just archived, access just removed).
  void client.invalidateQueries({ refetchType: 'none' })
}

// Saves a little after the data changes, so a burst of requests writes once.
export function keepSaving(client: QueryClient) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.state.status !== 'success') return
    if (!isKept(event.query.queryKey)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      const state = withoutTyped(
        dehydrate(client, {
          shouldDehydrateQuery: (query) =>
            query.state.status === 'success' && isKept(query.queryKey),
        }),
      )
      savedAt = Date.now()
      void setItem(KEY, { savedAt, state } satisfies Saved)
    }, 1000)
  })
}

// Who was signed in, so the app can open without reaching Vento. Names and ids only.
export type SessionSnapshot = {
  user: { id: string; name: string; email: string }
  organizationId: string | undefined
}

export function rememberSession(snapshot: SessionSnapshot) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(snapshot))
  } catch {
    // Storage blocked: the app needs a connection to open, as before.
  }
}

export function rememberedSession(): SessionSnapshot | undefined {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? (JSON.parse(raw) as SessionSnapshot) : undefined
  } catch {
    return undefined
  }
}

// Announced when someone signs out, for what lives only in memory (the booking sheet's draft).
export const SIGNED_OUT = 'vento:signed-out'

// `keepDeskLists`: a shared device's PIN lock keeps the front desk lists (decision 0029). A full
// sign-out clears everything.
export async function clearSavedData(
  client?: QueryClient,
  options: { keepDeskLists?: boolean } = {},
) {
  const saved = options.keepDeskLists ? await getItem<Saved>(KEY) : undefined
  savedAt = undefined
  try {
    localStorage.removeItem(SESSION_KEY)
  } catch {
    // Nothing kept.
  }
  client?.clear()
  await clearAll()
  if (saved) {
    const queries = saved.state.queries.filter((query) => isKeptThroughLock(query.queryKey))
    if (queries.length) {
      await setItem(KEY, {
        savedAt: saved.savedAt,
        state: { ...saved.state, mutations: [], queries },
      } satisfies Saved)
    }
  }
}

export const isDeskList = (queryKey: readonly unknown[]) => pathOf(queryKey) === 'frontDesk.list'
