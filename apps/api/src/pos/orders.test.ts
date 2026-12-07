// Take orders and send against the test database (spec: docs/specs/stage-3-take-orders.md): a check
// opened with the tablet's id (once, however often it's sent), lines priced by the server from the
// menu with their options (Grilled tilapia + Fried plantain = ₦27,000.00), the choice rules, items
// not sold at the outlet, covers, Send with one ticket per station, void before send, the table
// map, a POS tablet's home outlet, a PIN session, other hotels, other groups and the switch.
import {
  newId,
  type PosCheck,
  type PosFloor,
  type PosMenu,
  type ThisPosDevice,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { posCheckLines, posTickets } from '../db/schema/pos.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('take orders and send', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let femi: Person
  let emeka: Person
  let desk: Person
  let abujaWaiter: Person
  let menu: PosMenu

  const outlet = (name: string) => {
    const found = menu.outlets.find((o) => o.name === name)
    if (!found) throw new Error(`no outlet ${name}`)
    return found
  }
  const table = (outletName: string, name: string) => {
    const found = outlet(outletName).tables.find((row) => row.name === name)
    if (!found) throw new Error(`no table ${name}`)
    return found
  }
  const item = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found
  }
  const option = (itemName: string, name: string) => {
    const found = item(itemName)
      .groups.flatMap((group) => group.options)
      .find((row) => row.name === name)
    if (!found) throw new Error(`no option ${name}`)
    return found.id
  }
  const command = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const open = (who: Person, tableName: string, covers = 2, id = newId(), at = 'Calabash') =>
    rpc<PosCheck>(t, who.cookie, 'pos/check/open', {
      ...command(),
      id,
      outletId: outlet(at === 'Calabash' ? 'Calabash restaurant' : 'Pool bar').id,
      tableId: table(at === 'Calabash' ? 'Calabash restaurant' : 'Pool bar', tableName).id,
      covers,
    })
  type Line = { itemId: string; seat?: number | null; quantity?: number; optionIds?: string[] }
  const add = (who: Person, checkId: string, lines: Line[], key = command()) =>
    rpc<PosCheck>(t, who.cookie, 'pos/check/addLines', {
      ...key,
      checkId,
      lines: lines.map((line) => ({ id: newId(), seat: null, quantity: 1, ...line })),
    })
  const floor = (who: Person, outletName = 'Calabash restaurant', propertyId = k.vi.id) =>
    rpc<PosFloor>(t, who.cookie, 'pos/floor', { propertyId, outletId: outlet(outletName).id })

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    }
    femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    abujaWaiter = await person(t, k.orgId, 'Bisi Lawal', 'waiter')
    for (const who of [femi, emeka, desk]) await limitTo(t, k.owner, who, [k.vi.id])
    await limitTo(t, k.owner, abujaWaiter, [k.abuja.id])
    // The demo's outlets, tables, stations and menu, through the real services.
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
    menu = (await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })).data
  }, 120_000)

  it('opens a check with the tablet’s id, once however often it is sent', async () => {
    const id = newId()
    const first = await open(emeka, '4', 3, id)
    expect(first.status).toBe(200)
    expect(first.data).toMatchObject({
      id,
      number: 1,
      covers: 3,
      serverName: 'Emeka Nwosu',
      serverMemberId: emeka.memberId,
      total: '0.00',
      lines: [],
    })
    expect(first.data.businessDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const again = await open(emeka, '4', 3, id)
    expect(again.data).toMatchObject({ id, number: 1 })
    const [opened, ...more] = await auditFor(t, k.orgId, 'pos_check.opened', id)
    expect(more).toHaveLength(0)
    expect(opened?.after).toMatchObject({ table: '4', covers: 3, number: 1 })
    expect(opened?.businessDate).toBe(first.data.businessDate)
    // The same id for another table is a tablet's bug, never a second check.
    expect((await open(emeka, '5', 2, id)).data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    // A table of another outlet is refused.
    const crossed = await rpc(t, emeka.cookie, 'pos/check/open', {
      ...command(),
      id: newId(),
      outletId: outlet('Calabash restaurant').id,
      tableId: table('Pool bar', 'Bar 1').id,
      covers: 1,
    })
    expect(crossed.data.data?.code).toBe('POS_TABLE_NOT_FOUND')
    expect((await open(emeka, '4', 21)).status).toBe(400)
  })

  it('prices lines from the menu with their options: tilapia and fried plantain is ₦27,000.00', async () => {
    const check = (await open(emeka, '12', 2)).data
    const key = command()
    const lines = [
      {
        id: newId(),
        itemId: item('Grilled tilapia').id,
        seat: 1,
        quantity: 1,
        optionIds: [
          option('Grilled tilapia', 'No onions'),
          option('Grilled tilapia', 'Fried plantain'),
          option('Grilled tilapia', 'Extra pepper'),
        ],
        note: 'Allergy: no groundnut oil',
      },
      { id: newId(), itemId: item('Chapman').id, seat: 2, quantity: 1 },
    ]
    const added = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/addLines', {
      ...key,
      checkId: check.id,
      lines,
    })
    expect(added.status).toBe(200)
    const [tilapia, chapman] = added.data.lines
    expect(tilapia).toMatchObject({
      name: 'Grilled tilapia',
      seat: 1,
      unitPrice: '27000.00',
      lineTotal: '27000.00',
      status: 'new',
      note: 'Allergy: no groundnut oil',
      addedByName: 'Emeka Nwosu',
    })
    // In the item's group order: Side, then Preparation.
    expect(tilapia?.modifiers.map((m) => [m.name, m.price])).toEqual([
      ['Fried plantain', '3000.00'],
      ['Extra pepper', '0.00'],
      ['No onions', '0.00'],
    ])
    expect(chapman).toMatchObject({ lineTotal: '6000.00', seat: 2 })
    expect(added.data.total).toBe('33000.00')
    // A resend of the same lines (the outbox after a dropped answer) adds nothing.
    const resent = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/addLines', {
      ...key,
      checkId: check.id,
      lines,
    })
    expect(resent.data.lines).toHaveLength(2)
    expect(resent.data.total).toBe('33000.00')
    const events = await auditFor(t, k.orgId, 'pos_check.lines_added', check.id)
    expect(events).toHaveLength(1)
    expect(events[0]?.after).toMatchObject({
      lines: [
        { name: 'Grilled tilapia', unitPrice: '27000.00', lineTotal: '27000.00' },
        { name: 'Chapman', lineTotal: '6000.00' },
      ],
    })
    // Quantity multiplies the whole line, rounded once.
    const lager = await add(emeka, check.id, [{ itemId: item('Star lager').id, quantity: 3 }])
    expect(lager.data.lines.at(-1)).toMatchObject({ unitPrice: '4000.00', lineTotal: '12000.00' })
  })

  it('checks the choices, the note and the quantity, and refuses items not sold here', async () => {
    const check = (await open(emeka, '6', 4)).data
    // A group that needs a choice, added for this test.
    const saved = await rpc<{ id: string }>(t, femi.cookie, 'pos/saveItem', {
      propertyId: k.vi.id,
      name: 'Yam porridge',
      categoryId: menu.categories[0]?.id,
      stationId: item('Jollof rice with chicken').stationId,
      taxCategory: 'food',
      prices: [{ outletId: outlet('Calabash restaurant').id, price: '9000' }],
      groups: [
        {
          name: 'Protein',
          rule: 'one_required',
          options: [
            { name: 'Fish', price: '2000' },
            { name: 'Goat', price: '2500' },
          ],
        },
      ],
    })
    expect(saved.status).toBe(200)
    menu = (await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    const yam = item('Yam porridge').id
    const none = await add(emeka, check.id, [{ itemId: yam }])
    expect(none.status).toBe(400)
    expect(none.data.message).toBe('Pick a protein for Yam porridge.')
    const both = await add(emeka, check.id, [
      { itemId: yam, optionIds: [option('Yam porridge', 'Fish'), option('Yam porridge', 'Goat')] },
    ])
    expect(both.data.message).toBe('Pick one protein for Yam porridge.')
    const elsewhere = await add(emeka, check.id, [
      { itemId: yam, optionIds: [option('Grilled tilapia', 'Fried plantain')] },
    ])
    expect(elsewhere.data.data?.code).toBe('POS_CHOICE')
    const goat = await add(emeka, check.id, [
      { itemId: yam, optionIds: [option('Yam porridge', 'Goat')], quantity: 2 },
    ])
    expect(goat.data.lines.at(-1)).toMatchObject({ unitPrice: '11500.00', lineTotal: '23000.00' })

    const long = await add(emeka, check.id, [
      { itemId: item('Chapman').id, note: 'x'.repeat(61) } as Line,
    ])
    expect(long.status).toBe(400)
    expect(
      (await add(emeka, check.id, [{ itemId: item('Chapman').id, quantity: 51 }])).status,
    ).toBe(400)
    const hennessy = await add(emeka, check.id, [{ itemId: item('Hennessy VS').id }])
    expect(hennessy.data.data?.code).toBe('POS_NOT_SOLD_HERE')
    expect(hennessy.data.message).toBe("Hennessy VS isn't sold at Calabash restaurant.")
    // Available off is the tablet's to enforce: the server takes it (the kitchen sees the ticket).
    await rpc(t, femi.cookie, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: item('Asun').id,
      available: false,
    })
    expect((await add(emeka, check.id, [{ itemId: item('Asun').id }])).status).toBe(200)
    await rpc(t, femi.cookie, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: item('Asun').id,
      available: true,
    })
  })

  it('sends every new line, one ticket per station, once', async () => {
    const check = (await open(emeka, '7', 3)).data
    await add(emeka, check.id, [
      { itemId: item('Jollof rice with chicken').id, seat: 1, quantity: 2 },
      { itemId: item('Suya platter').id, seat: 3 },
      { itemId: item('Goat meat pepper soup').id, seat: 3 },
      { itemId: item('Star lager').id, quantity: 3 },
      { itemId: item('Asun').id },
    ])
    const key = command()
    const sent = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/send', {
      ...key,
      checkId: check.id,
    })
    expect(sent.status).toBe(200)
    expect(sent.data.total).toBe('74000.00')
    expect(sent.data.lines.every((line) => line.status === 'sent' && line.sentAt)).toBe(true)
    const tickets = await t.db
      .select()
      .from(posTickets)
      .where(eq(posTickets.checkId, check.id))
      .orderBy(asc(posTickets.number))
    expect(tickets).toHaveLength(3)
    const names = (await auditFor(t, k.orgId, 'pos_check.sent', check.id))[0]?.after as {
      tickets: { station: string; lines: { name: string }[] }[]
    }
    expect(
      names.tickets.map((ticket) => [ticket.station, ticket.lines.map((l) => l.name)]),
    ).toEqual([
      ['KITCHEN-1', ['Jollof rice with chicken', 'Goat meat pepper soup']],
      ['GRILL-1', ['Suya platter', 'Asun']],
      ['BAR-2', ['Star lager']],
    ])
    // Per hotel: one number after another.
    const numbers = tickets.map((ticket) => ticket.number)
    expect(numbers[1]).toBe((numbers[0] ?? 0) + 1)
    // The same Send again, and a Send with nothing new, make no tickets.
    await rpc(t, emeka.cookie, 'pos/check/send', { ...key, checkId: check.id })
    await rpc(t, emeka.cookie, 'pos/check/send', { ...command(), checkId: check.id })
    expect(
      await t.db.select().from(posTickets).where(eq(posTickets.checkId, check.id)),
    ).toHaveLength(3)
    expect(await auditFor(t, k.orgId, 'pos_check.sent', check.id)).toHaveLength(1)
    // A line added later goes on its own ticket, at its station now.
    await add(emeka, check.id, [{ itemId: item('Chapman').id }])
    const later = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/send', {
      ...command(),
      checkId: check.id,
    })
    expect(later.data.lines.filter((line) => line.status === 'sent')).toHaveLength(6)
    expect(
      await t.db.select().from(posTickets).where(eq(posTickets.checkId, check.id)),
    ).toHaveLength(4)
  })

  it('holds up under races and replays: one check, one set of tickets, a Send key used once', async () => {
    // Two sends of the same open, at once: one check.
    const id = newId()
    const [a, b] = await Promise.all([open(emeka, '14', 2, id), open(emeka, '14', 2, id)])
    expect([a.status, b.status]).toEqual([200, 200])
    expect(a.data.number).toBe(b.data.number)
    expect(await auditFor(t, k.orgId, 'pos_check.opened', id)).toHaveLength(1)

    // Two Sends with different keys, at once: one set of tickets with distinct numbers.
    await add(emeka, id, [
      { itemId: item('Jollof rice with chicken').id },
      { itemId: item('Suya platter').id },
      { itemId: item('Chapman').id },
    ])
    await Promise.all([
      rpc(t, emeka.cookie, 'pos/check/send', { ...command(), checkId: id }),
      rpc(t, emeka.cookie, 'pos/check/send', { ...command(), checkId: id }),
    ])
    const tickets = await t.db.select().from(posTickets).where(eq(posTickets.checkId, id))
    expect(tickets).toHaveLength(3)
    expect(new Set(tickets.map((ticket) => ticket.number)).size).toBe(3)

    // A Send that reached the server before its lines: replaying its key later sends nothing.
    const early = (await open(emeka, '15', 2)).data
    const key = command()
    await rpc(t, emeka.cookie, 'pos/check/send', { ...key, checkId: early.id })
    await add(emeka, early.id, [{ itemId: item('Asun').id }])
    const replay = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/send', {
      ...key,
      checkId: early.id,
    })
    expect(replay.data.lines.map((line) => line.status)).toEqual(['new'])
    expect(
      await t.db.select().from(posTickets).where(eq(posTickets.checkId, early.id)),
    ).toHaveLength(0)
  })

  it('removes a line not sent yet with a reason, never a sent one', async () => {
    const check = (await open(emeka, '8', 2)).data
    const added = await add(emeka, check.id, [
      { itemId: item('Asun').id },
      { itemId: item('Chapman').id },
    ])
    const [asun, chapman] = added.data.lines
    if (!asun || !chapman) throw new Error('lines missing')
    const voidIt = (who: Person, lineId: string, reason: string, note?: string) =>
      rpc<PosCheck>(t, who.cookie, 'pos/check/voidUnsent', {
        ...command(),
        checkId: check.id,
        lineId,
        reason,
        ...(note ? { note } : {}),
      })
    expect((await voidIt(emeka, asun.id, 'other')).status).toBe(400)
    const removed = await voidIt(emeka, asun.id, 'changed_mind')
    expect(removed.data.lines.map((line) => line.name)).toEqual(['Chapman'])
    expect(removed.data.total).toBe('6000.00')
    const [event] = await auditFor(t, k.orgId, 'pos_check.line_voided', check.id)
    expect(event?.reason).toBe('Guest changed mind')
    expect(event?.before).toMatchObject({ name: 'Asun', lineTotal: '10000.00', status: 'new' })
    // Kept in the record.
    const [kept] = await t.db
      .select()
      .from(posCheckLines)
      .where(and(eq(posCheckLines.id, asun.id), eq(posCheckLines.status, 'voided')))
    expect(kept?.voidReason).toBe('changed_mind')
    // Again: nothing more happens.
    await voidIt(emeka, asun.id, 'changed_mind')
    expect(await auditFor(t, k.orgId, 'pos_check.line_voided', check.id)).toHaveLength(1)
    await rpc(t, emeka.cookie, 'pos/check/send', { ...command(), checkId: check.id })
    const sent = await voidIt(emeka, chapman.id, 'wrong_item')
    expect(sent.status).toBe(409)
    expect(sent.data.message).toBe(
      'This item is with the kitchen. Voiding it needs a manager — coming soon.',
    )
  })

  it('changes covers, audited', async () => {
    const check = (await open(emeka, '9', 4)).data
    const changed = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/setCovers', {
      ...command(),
      checkId: check.id,
      covers: 5,
    })
    expect(changed.data.covers).toBe(5)
    const [event] = await auditFor(t, k.orgId, 'pos_check.covers_changed', check.id)
    expect(event?.before).toEqual({ covers: 4 })
    expect(event?.after).toMatchObject({ covers: 5 })
    await rpc(t, emeka.cookie, 'pos/check/setCovers', {
      ...command(),
      checkId: check.id,
      covers: 5,
    })
    expect(await auditFor(t, k.orgId, 'pos_check.covers_changed', check.id)).toHaveLength(1)
  })

  it('shows the map: open checks most recent first, two on one table both kept', async () => {
    const first = (await open(emeka, '10', 2)).data
    const second = (await open(femi, '10', 4)).data
    const map = await floor(emeka)
    expect(map.status).toBe(200)
    expect(map.data.outlet).toMatchObject({ name: 'Calabash restaurant', pricesIncludeTaxes: true })
    expect(map.data.tables).toHaveLength(16)
    const onTen = map.data.checks.filter(
      (check) => check.tableId === table('Calabash restaurant', '10').id,
    )
    expect(onTen.map((check) => check.id)).toEqual([second.id, first.id])
    expect(onTen[0]?.serverName).toBe('Femi Adeyemi')
    // Anyone taking orders at the outlet adds to Emeka's check; each line says who added it.
    const added = await add(femi, first.id, [{ itemId: item('Chapman').id }])
    expect(added.data).toMatchObject({ serverName: 'Emeka Nwosu' })
    expect(added.data.lines[0]?.addedByName).toBe('Femi Adeyemi')
    const read = await rpc<PosCheck>(t, emeka.cookie, 'pos/check/get', {
      propertyId: k.vi.id,
      checkId: first.id,
    })
    expect(read.data.total).toBe('6000.00')
  })

  it('works in a PIN session on the tablet, which opens at its home outlet', async () => {
    const cookieNamed = (response: Response, name: string) =>
      response.headers
        .getSetCookie()
        .find((c) => c.startsWith(`${name}=`))
        ?.split(';')[0] ?? ''
    const registered = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: { json: { name: 'POS-VI-03', kind: 'pos', propertyId: k.vi.id } },
    })
    const device = cookieNamed(registered, 'vento_device')
    const here = (cookie: string) => rpc<ThisPosDevice>(t, cookie, 'pos/thisDevice', undefined)
    expect((await here(emeka.cookie)).data.device).toBeNull()
    expect((await here(`${emeka.cookie}; ${device}`)).data.device).toMatchObject({
      name: 'POS-VI-03',
      homeOutletId: null,
    })
    await t.rpc(emeka.cookie, 'pins/set', { pin: '1586', password: PASSWORD })
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: device,
      body: { memberId: emeka.memberId, pin: '1586' },
    })
    expect(signIn.status).toBe(200)
    const tablet = `${cookieNamed(signIn, 'better-auth.session_token')}; ${device}`
    // Choosing the outlet needs the F&B manager's own sign-in at the tablet.
    const calabash = outlet('Calabash restaurant').id
    const refused = await rpc(t, tablet, 'pos/setHomeOutlet', { outletId: calabash })
    expect(refused.status).toBe(403)
    expect(
      (await rpc(t, femi.cookie, 'pos/setHomeOutlet', { outletId: calabash })).data.data?.code,
    ).toBe('POS_NOT_A_DEVICE')
    const set = await rpc<ThisPosDevice>(t, `${femi.cookie}; ${device}`, 'pos/setHomeOutlet', {
      outletId: calabash,
    })
    expect(set.data.device?.homeOutletId).toBe(calabash)
    expect((await here(tablet)).data.device?.homeOutletId).toBe(calabash)
    const [event] = await auditFor(t, k.orgId, 'pos_device.outlet_set')
    expect(event?.after).toMatchObject({ outlet: 'Calabash restaurant', device: 'POS-VI-03' })
    const lock = await rpc<{ device: { outletName: string | null } }>(
      t,
      device,
      'devices/lockScreen',
      undefined,
    )
    expect(lock.data.device.outletName).toBe('Calabash restaurant')

    // Emeka takes an order on the tablet; the device is on the record.
    const id = newId()
    const opened = await rpc<PosCheck>(t, tablet, 'pos/check/open', {
      ...command(),
      id,
      outletId: calabash,
      tableId: table('Calabash restaurant', '11').id,
      covers: 2,
    })
    expect(opened.status).toBe(200)
    const [audited] = await auditFor(t, k.orgId, 'pos_check.opened', id)
    expect(audited?.deviceId).not.toBeNull()
  })

  it('keeps the front desk, other hotels, other groups and a switched-off group out', async () => {
    const check = (await open(emeka, '13', 2)).data
    const refused = await open(desk, '14', 2)
    expect(refused.status).toBe(403)
    expect(refused.data.message).toBe(
      'Only waiters, cashiers and F&B managers take orders. Ask your F&B manager.',
    )
    expect((await floor(desk)).status).toBe(403)
    // A waiter at Abuja can't read or write Victoria Island's checks.
    expect((await floor(abujaWaiter)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    expect(
      (await add(abujaWaiter, check.id, [{ itemId: item('Chapman').id }])).data.data?.code,
    ).toBe('PROPERTY_NOT_FOUND')
    // Another group gets "not found" for Kora's check, even through its own hotel.
    const theirs = await rpc(t, k.outsider.cookie, 'pos/check/get', {
      propertyId: k.otherHotel.id,
      checkId: check.id,
    })
    expect(theirs.data.data?.code).toBe('POS_CHECK_NOT_FOUND')
    const write = await rpc(t, k.outsider.cookie, 'pos/check/send', {
      ...command(),
      propertyId: k.otherHotel.id,
      checkId: check.id,
    })
    expect(write.data.data?.code).toBe('POS_CHECK_NOT_FOUND')
    expect(
      (await rpc(t, k.outsider.cookie, 'pos/check/get', { propertyId: k.vi.id, checkId: check.id }))
        .data.data?.code,
    ).toBe('PROPERTY_NOT_FOUND')

    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'off', reason: 'Test' })
    expect((await floor(emeka)).data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'Test' })
  })
})
