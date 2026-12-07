// Kitchen display and tickets against the test database (spec: docs/specs/stage-3-kitchen-display.md):
// a display registered with its stations sees only their tickets, with no PIN, and nothing of another
// hotel or group; Bump is audited with the display and happens once; the display's own prints and
// the sending tablet's offline print (`print.ticket`, replay-safe) mark the tickets.
import { type KitchenBoard, newId, type PosCheck, type PosMenu } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { posTickets } from '../db/schema/pos.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

type Ready = Extract<KitchenBoard, { status: 'ready' }>

describe.skipIf(!url)('kitchen display and tickets', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let emeka: Person
  let desk: Person
  let abujaWaiter: Person
  let menu: PosMenu
  let otherStation: string
  // Device cookies: KITCHEN-1 + GRILL-1, BAR-2 only, and a POS tablet.
  let kitchen: { cookie: string; id: string; status: number }
  let bar: { cookie: string; id: string; status: number }
  let tablet: string

  const station = (name: string) => {
    const found = menu.stations.find((row) => row.name === name)
    if (!found) throw new Error(`no station ${name}`)
    return found.id
  }
  const item = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found
  }
  const calabash = () => {
    const found = menu.outlets.find((row) => row.name === 'Calabash restaurant')
    if (!found) throw new Error('no Calabash')
    return found
  }
  const command = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const register = async (
    owner: Person,
    body: { name: string; kind: string; propertyId: string; stationIds?: string[] },
  ) => {
    const response = await t.call('/rpc/devices/register', {
      cookie: owner.cookie,
      body: { json: body },
    })
    const json = (await response.json()) as { json: { id: string; message?: string } }
    const cookie =
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith('vento_device='))
        ?.split(';')[0] ?? ''
    return { status: response.status, cookie, id: json.json.id, message: json.json.message }
  }
  const board = async (cookie: string) =>
    (await rpc<KitchenBoard>(t, cookie, 'kitchen/board', undefined)).data
  const ready = async (cookie: string) => {
    const shown = await board(cookie)
    if (shown.status !== 'ready') throw new Error(`board is ${shown.status}`)
    return shown as Ready
  }
  // Table 4 at Calabash: one item for each station, then Send. Returns the check and Send's key.
  const sendOrder = async (tableName: string) => {
    const table = calabash().tables.find((row) => row.name === tableName)
    if (!table) throw new Error(`no table ${tableName}`)
    const checkId = newId()
    await rpc<PosCheck>(t, emeka.cookie, 'pos/check/open', {
      ...command(),
      id: checkId,
      outletId: calabash().id,
      tableId: table.id,
      covers: 2,
    })
    const tilapia = item('Grilled tilapia')
    const plantain = tilapia.groups
      .flatMap((group) => group.options)
      .find((row) => row.name === 'Fried plantain')
    await rpc<PosCheck>(t, emeka.cookie, 'pos/check/addLines', {
      ...command(),
      checkId,
      lines: [
        {
          id: newId(),
          itemId: tilapia.id,
          seat: 1,
          quantity: 1,
          optionIds: plantain ? [plantain.id] : [],
          note: 'No bones',
        },
        { id: newId(), itemId: item('Suya platter').id, seat: null, quantity: 2 },
        { id: newId(), itemId: item('Star lager').id, seat: null, quantity: 1 },
      ],
    })
    const sendKey = newId()
    const sent = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/send', {
      ...command(),
      idempotencyKey: sendKey,
      checkId,
    })
    expect(sent.status).toBe(200)
    return { checkId, sendKey }
  }

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'KDS tests' })
    }
    const femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    abujaWaiter = await person(t, k.orgId, 'Bisi Lawal', 'waiter')
    for (const who of [femi, emeka, desk]) await limitTo(t, k.owner, who, [k.vi.id])
    await limitTo(t, k.owner, abujaWaiter, [k.abuja.id])
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: femi.userId, name: 'Femi Adeyemi' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: access }),
    )
    // Another group with its own stations.
    const outsider = await loadAccess(
      t.db,
      k.otherOrgId,
      { id: k.outsider.userId, name: 'Other Owner' },
      { allFeatures: true },
    )
    if (!outsider) throw new Error('no outsider access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.otherOrgId, vi: k.otherHotel.id, femi: outsider }),
    )
    const otherMenu = await rpc<PosMenu>(t, k.outsider.cookie, 'pos/menu', {
      propertyId: k.otherHotel.id,
    })
    otherStation = otherMenu.data.stations[0]?.id ?? ''
    menu = (await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    kitchen = await register(k.owner, {
      name: 'KDS-VI-01',
      kind: 'kitchen_display',
      propertyId: k.vi.id,
      stationIds: [station('KITCHEN-1'), station('GRILL-1')],
    })
    bar = await register(k.owner, {
      name: 'KDS-VI-02',
      kind: 'kitchen_display',
      propertyId: k.vi.id,
      stationIds: [station('BAR-2')],
    })
    tablet = (await register(k.owner, { name: 'POS-VI-03', kind: 'pos', propertyId: k.vi.id }))
      .cookie
  }, 120_000)

  it("registers a display only with its own hotel's stations, audited", async () => {
    expect(kitchen.status).toBe(200)
    const none = await register(k.owner, {
      name: 'KDS-VI-09',
      kind: 'kitchen_display',
      propertyId: k.vi.id,
    })
    expect(none.status).toBe(400)
    // Another group's station, or a Victoria Island station for an Abuja display: refused.
    for (const [propertyId, stationIds] of [
      [k.vi.id, [otherStation]],
      [k.abuja.id, [station('KITCHEN-1')]],
    ] as const) {
      const refused = await register(k.owner, {
        name: 'KDS-X-01',
        kind: 'kitchen_display',
        propertyId,
        stationIds: [...stationIds],
      })
      expect(refused.status).toBe(400)
      expect(refused.message).toBe("Choose the stations it shows, from this hotel's stations.")
    }
    const [event] = await auditFor(t, k.orgId, 'device.registered', kitchen.id)
    expect(event?.after).toMatchObject({
      kind: 'kitchen_display',
      stations: ['GRILL-1', 'KITCHEN-1'],
      printsTickets: false,
    })
  })

  it('opens only on a kitchen display, without a PIN', async () => {
    expect(await board('')).toEqual({ status: 'unregistered' })
    expect(await board(tablet)).toEqual({ status: 'not_display', name: 'POS-VI-03' })
    // A signed-in person's session is not a display either.
    expect((await board(k.owner.cookie)).status).toBe('unregistered')
    const shown = await ready(kitchen.cookie)
    expect(shown.device).toMatchObject({
      name: 'KDS-VI-01',
      stations: ['GRILL-1', 'KITCHEN-1'],
      printsTickets: false,
    })
    // Bump needs a display too.
    expect((await rpc(t, tablet, 'kitchen/bump', { ticketId: newId() })).status).toBe(403)
  })

  it('lists nobody on its lock screen and refuses a PIN sign-in', async () => {
    const lock = await rpc<{ status: string; people?: unknown }>(
      t,
      kitchen.cookie,
      'devices/lockScreen',
      undefined,
    )
    expect(lock.data).toEqual({ status: 'kitchen_display' })
    await t.rpc(emeka.cookie, 'pins/set', { pin: '1586', password: PASSWORD })
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: kitchen.cookie,
      body: { memberId: emeka.memberId, pin: '1586' },
    })
    expect(signIn.status).not.toBe(200)
    expect(
      signIn.headers.getSetCookie().some((c) => c.startsWith('better-auth.session_token=')),
    ).toBe(false)
  })

  it("shows each display only its stations' tickets, with choices and the note", async () => {
    const { checkId } = await sendOrder('4')
    const shown = (await ready(kitchen.cookie)).tickets.filter((row) => row.table === '4')
    expect(shown.map((row) => row.station).sort()).toEqual(['GRILL-1', 'KITCHEN-1'])
    const food = shown.find((row) => row.station === 'KITCHEN-1')
    expect(food).toMatchObject({
      outlet: 'Calabash restaurant',
      covers: 2,
      server: 'Emeka Nwosu',
      printedOffline: false,
      printedAt: null,
      lines: [
        {
          quantity: 1,
          name: 'Grilled tilapia',
          seat: 1,
          modifiers: ['Fried plantain'],
          note: 'No bones',
        },
      ],
    })
    const drinks = (await ready(bar.cookie)).tickets.filter((row) => row.table === '4')
    expect(drinks.map((row) => row.station)).toEqual(['BAR-2'])
    expect(drinks[0]?.lines).toEqual([
      { quantity: 1, name: 'Star lager', seat: null, modifiers: [], note: null },
    ])
    // Nothing on the board carries a price.
    expect(JSON.stringify(shown)).not.toMatch(/price|total|24000|27000/i)
    expect(checkId).toBeTruthy()
  })

  it('bumps once, audited with the display, and only its own tickets', async () => {
    await sendOrder('5')
    const ticket = (await ready(kitchen.cookie)).tickets.find((row) => row.table === '5')
    if (!ticket) throw new Error('no ticket')
    const first = await rpc(t, kitchen.cookie, 'kitchen/bump', { ticketId: ticket.id })
    expect(first.status).toBe(200)
    const again = await rpc(t, kitchen.cookie, 'kitchen/bump', { ticketId: ticket.id })
    expect(again.status).toBe(200)
    const events = await auditFor(t, k.orgId, 'pos_ticket.bumped', ticket.id)
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      deviceId: kitchen.id,
      actorName: 'KDS-VI-01',
      actorMemberId: null,
      propertyId: k.vi.id,
    })
    const [row] = await t.db.select().from(posTickets).where(eq(posTickets.id, ticket.id))
    expect(row?.bumpedByDeviceId).toBe(kitchen.id)
    expect((await ready(kitchen.cookie)).tickets.some((row) => row.id === ticket.id)).toBe(false)
    // The bar display can't bump the kitchen's ticket.
    const other = (await ready(kitchen.cookie)).tickets[0]
    if (!other) throw new Error('no other ticket')
    const crossed = await rpc(t, bar.cookie, 'kitchen/bump', { ticketId: other.id })
    expect(crossed.status).toBe(404)
  })

  it("keeps another group's display away from these tickets", async () => {
    const outsiderDisplay = await register(k.outsider, {
      name: 'KDS-OTHER-01',
      kind: 'kitchen_display',
      propertyId: k.otherHotel.id,
      stationIds: [otherStation],
    })
    expect(outsiderDisplay.status).toBe(200)
    expect((await ready(outsiderDisplay.cookie)).tickets).toEqual([])
    const ours = (await ready(kitchen.cookie)).tickets[0]
    if (!ours) throw new Error('no ticket')
    const bumped = await rpc(t, outsiderDisplay.cookie, 'kitchen/bump', { ticketId: ours.id })
    expect(bumped.status).toBe(404)
    await rpc(t, outsiderDisplay.cookie, 'kitchen/printed', { ticketIds: [ours.id] })
    const [row] = await t.db.select().from(posTickets).where(eq(posTickets.id, ours.id))
    expect(row?.printedAt).toBeNull()
  })

  it('records the display printing a ticket, and its printing switch', async () => {
    const ticket = (await ready(kitchen.cookie)).tickets[0]
    if (!ticket) throw new Error('no ticket')
    expect(
      (await rpc(t, kitchen.cookie, 'kitchen/printed', { ticketIds: [ticket.id] })).status,
    ).toBe(200)
    // An auto-print again (or its retry) writes nothing; a tapped Print is a reprint.
    await rpc(t, kitchen.cookie, 'kitchen/printed', { ticketIds: [ticket.id] })
    expect(await auditFor(t, k.orgId, 'pos_ticket.printed', ticket.id)).toHaveLength(1)
    await rpc(t, kitchen.cookie, 'kitchen/printed', { ticketIds: [ticket.id], explicit: true })
    const printed = await auditFor(t, k.orgId, 'pos_ticket.printed', ticket.id)
    expect(printed.map((event) => (event.after as { copy: string }).copy).sort()).toEqual([
      'original',
      'reprint',
    ])
    expect((await ready(kitchen.cookie)).tickets[0]?.printedAt).not.toBeNull()
    await rpc(t, kitchen.cookie, 'kitchen/setPrinting', { on: true })
    expect((await ready(kitchen.cookie)).device.printsTickets).toBe(true)
    expect(await auditFor(t, k.orgId, 'device.printing_changed', kitchen.id)).toHaveLength(1)
  })

  it('marks a Send the tablet printed offline, once however often it syncs', async () => {
    const { checkId, sendKey } = await sendOrder('6')
    const print = { ...command(), checkId, sendKey }
    const first = await rpc<{ tickets: number }>(t, emeka.cookie, 'print/ticket', print)
    expect(first.data).toEqual({ tickets: 3 })
    const again = await rpc<{ tickets: number }>(t, emeka.cookie, 'print/ticket', print)
    expect(again.data).toEqual({ tickets: 0 })
    const shown = (await ready(kitchen.cookie)).tickets.filter((row) => row.table === '6')
    expect(shown.every((row) => row.printedOffline && row.printedAt)).toBe(true)
    const events = await auditFor(t, k.orgId, 'pos_ticket.printed')
    const offline = events.filter(
      (event) => (event.after as { by?: string }).by === 'tablet_offline',
    )
    expect(offline).toHaveLength(3)
    expect(offline[0]?.actorMemberId).toBe(emeka.memberId)
    // Another hotel's waiter, and someone who doesn't take orders, are refused.
    expect((await rpc(t, abujaWaiter.cookie, 'print/ticket', print)).status).toBe(404)
    expect((await rpc(t, desk.cookie, 'print/ticket', print)).status).toBe(403)
  })

  it('stops a removed display at once', async () => {
    await t.rpc(k.owner.cookie, 'devices/revoke', { id: bar.id, reason: 'Screen broke' })
    expect(await board(bar.cookie)).toEqual({ status: 'revoked' })
    const ticket = (await ready(kitchen.cookie)).tickets[0]
    expect(
      (await rpc(t, bar.cookie, 'kitchen/bump', { ticketId: ticket?.id ?? newId() })).status,
    ).toBe(403)
  })
})
