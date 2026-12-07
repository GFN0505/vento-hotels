// Outlets, tables and menus against the test database (spec: docs/specs/stage-3-outlets-and-menus.md):
// outlets with their price basis and closing time, tables by area, stations and their outlets,
// ordered categories, items priced per outlet with modifier groups, Available, archive and restore,
// each audited with before and after; the device menu; who may read and change what, a PIN session,
// other hotels, other groups and the switch.
import type {
  ItemsPage,
  MenuCategory,
  MenuItem,
  Outlet,
  PosMenu,
  PosSetup,
  PosTable,
  PosTables,
  Station,
} from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('outlets, tables and menus', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let femi: Person
  let emeka: Person
  let desk: Person
  let calabash: Outlet
  let pool: Outlet
  let kitchen: Station
  let bar: Station
  let mains: MenuCategory
  let drinks: MenuCategory
  let tilapia: MenuItem
  let lager: MenuItem

  const setup = (who: Person, propertyId = k.vi.id) =>
    rpc<PosSetup>(t, who.cookie, 'pos/setup', { propertyId })
  const saveItem = (who: Person, body: Record<string, unknown>) =>
    rpc<MenuItem>(t, who.cookie, 'pos/saveItem', { propertyId: k.vi.id, ...body })

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    }
    femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    for (const who of [femi, emeka, desk]) await limitTo(t, k.owner, who, [k.vi.id])
  }, 120_000)

  it('keeps outlets with their kind, closing time and price basis, all-in by default', async () => {
    const added = await rpc<Outlet>(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Calabash restaurant',
      kind: 'restaurant',
      closesAt: '23:00',
    })
    expect(added.status).toBe(200)
    calabash = added.data
    expect(calabash).toMatchObject({ pricesIncludeTaxes: true, tables: 0, areas: [] })
    pool = (
      await rpc<Outlet>(t, femi.cookie, 'pos/saveOutlet', {
        propertyId: k.vi.id,
        name: 'Pool bar',
        kind: 'bar',
        closesAt: '22:00',
      })
    ).data
    const later = await rpc<Outlet>(t, k.gm.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      id: pool.id,
      name: 'Pool bar',
      kind: 'bar',
      closesAt: '00:00',
      pricesIncludeTaxes: true,
    })
    expect(later.data.closesAt).toBe('00:00')
    const [changed] = await auditFor(t, k.orgId, 'pos_outlet.changed', pool.id)
    expect(changed?.before).toMatchObject({ closesAt: '22:00' })
    expect(changed?.after).toMatchObject({ closesAt: '00:00' })
    expect(await auditFor(t, k.orgId, 'pos_outlet.created', calabash.id)).toHaveLength(1)

    const twice = await rpc(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'calabash RESTAURANT',
      kind: 'restaurant',
      closesAt: '23:00',
    })
    expect(twice.data.data?.code).toBe('POS_NAME_TAKEN')
    expect(twice.data.message).toBe('calabash RESTAURANT is already an outlet at this hotel.')
    const badTime = await rpc(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Terrace',
      kind: 'bar',
      closesAt: '24:30',
    })
    expect(badTime.status).toBe(400)

    // Exclusive prices are a choice for an outlet whose printed menu adds them.
    const lounge = await rpc<Outlet>(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Rooftop lounge',
      kind: 'bar',
      closesAt: '01:00',
      pricesIncludeTaxes: false,
    })
    expect(lounge.data.pricesIncludeTaxes).toBe(false)
    expect((await setup(femi)).data.outlets).toHaveLength(3)
    const archived = await rpc(t, femi.cookie, 'pos/archiveOutlet', {
      propertyId: k.vi.id,
      id: lounge.data.id,
    })
    expect(archived.status).toBe(200)
    expect(await auditFor(t, k.orgId, 'pos_outlet.archived', lounge.data.id)).toHaveLength(1)
    expect((await setup(femi)).data.outlets.map((o) => o.name)).toEqual([
      'Calabash restaurant',
      'Pool bar',
    ])
  })

  it('keeps tables by area, in natural order, one name per outlet', async () => {
    const table = (name: string, area: string, seats = 4, outletId = calabash.id) =>
      rpc<PosTable>(t, femi.cookie, 'pos/saveTable', {
        propertyId: k.vi.id,
        outletId,
        area,
        name,
        seats,
        shape: 'square',
      })
    for (const name of ['10', '2', '1']) await table(name, 'Main hall')
    const twelve = await table('12', 'Terrace', 2)
    expect(twelve.data).toMatchObject({ area: 'Terrace', seats: 2, shape: 'square' })
    expect((await table('12', 'Terrace')).data.data?.code).toBe('POS_NAME_TAKEN')
    // The same name at another outlet is fine.
    expect((await table('1', 'Pool deck', 4, pool.id)).status).toBe(200)

    const read = await rpc<PosTables>(t, femi.cookie, 'pos/tables', {
      propertyId: k.vi.id,
      outletId: calabash.id,
    })
    expect(read.data.tables.map((row) => `${row.area} ${row.name}`)).toEqual([
      'Main hall 1',
      'Main hall 2',
      'Main hall 10',
      'Terrace 12',
    ])
    const outlet = (await setup(femi)).data.outlets.find((o) => o.id === calabash.id)
    expect(outlet).toMatchObject({ tables: 4, areas: ['Main hall', 'Terrace'] })

    const moved = await rpc<PosTable>(t, femi.cookie, 'pos/saveTable', {
      propertyId: k.vi.id,
      outletId: calabash.id,
      id: twelve.data.id,
      area: 'Terrace',
      name: '12',
      seats: 6,
      shape: 'rectangle',
    })
    expect(moved.data).toMatchObject({ seats: 6, shape: 'rectangle' })
    const [changed] = await auditFor(t, k.orgId, 'pos_table.changed', twelve.data.id)
    expect(changed?.before).toMatchObject({ outlet: 'Calabash restaurant', seats: 2 })
    expect(changed?.after).toMatchObject({ seats: 6, shape: 'rectangle' })
    const ten = read.data.tables.find((row) => row.name === '10')
    await rpc(t, femi.cookie, 'pos/archiveTable', { propertyId: k.vi.id, id: ten?.id })
    expect(await auditFor(t, k.orgId, 'pos_table.archived', ten?.id)).toHaveLength(1)
    const after = await rpc<PosTables>(t, femi.cookie, 'pos/tables', {
      propertyId: k.vi.id,
      outletId: calabash.id,
    })
    expect(after.data.tables.map((row) => row.name)).toEqual(['1', '2', '12'])
  })

  it('keeps stations in capitals with the outlets they serve', async () => {
    const kitchenSaved = await rpc<Station>(t, femi.cookie, 'pos/saveStation', {
      propertyId: k.vi.id,
      name: 'kitchen-1',
      outletIds: [calabash.id],
    })
    kitchen = kitchenSaved.data
    expect(kitchen).toMatchObject({ name: 'KITCHEN-1', outletIds: [calabash.id] })
    bar = (
      await rpc<Station>(t, femi.cookie, 'pos/saveStation', {
        propertyId: k.vi.id,
        name: 'BAR-2',
        outletIds: [pool.id],
      })
    ).data
    const both = await rpc<Station>(t, femi.cookie, 'pos/saveStation', {
      propertyId: k.vi.id,
      id: bar.id,
      name: 'BAR-2',
      outletIds: [calabash.id, pool.id],
    })
    expect(both.data.outletIds).toEqual([calabash.id, pool.id])
    const [changed] = await auditFor(t, k.orgId, 'pos_station.changed', bar.id)
    expect(changed?.before).toEqual({ name: 'BAR-2', outlets: ['Pool bar'] })
    expect(changed?.after).toEqual({ name: 'BAR-2', outlets: ['Calabash restaurant', 'Pool bar'] })
    const none = await rpc(t, femi.cookie, 'pos/saveStation', {
      propertyId: k.vi.id,
      name: 'GRILL-1',
      outletIds: [],
    })
    expect(none.status).toBe(400)
  })

  it('keeps categories in order: moved up and down, archived only when empty', async () => {
    const add = (name: string) =>
      rpc<MenuCategory>(t, femi.cookie, 'pos/saveCategory', { propertyId: k.vi.id, name })
    mains = (await add('Mains')).data
    const grills = (await add('Grills')).data
    drinks = (await add('Drinks')).data
    await rpc(t, femi.cookie, 'pos/moveCategory', {
      propertyId: k.vi.id,
      id: drinks.id,
      direction: 'up',
    })
    expect((await setup(femi)).data.categories.map((c) => c.name)).toEqual([
      'Mains',
      'Drinks',
      'Grills',
    ])
    expect(await auditFor(t, k.orgId, 'pos_category.moved', drinks.id)).toHaveLength(1)
    // The first one can't go higher: nothing changes.
    await rpc(t, femi.cookie, 'pos/moveCategory', {
      propertyId: k.vi.id,
      id: mains.id,
      direction: 'up',
    })
    expect((await setup(femi)).data.categories[0]?.name).toBe('Mains')
    await rpc(t, femi.cookie, 'pos/archiveCategory', { propertyId: k.vi.id, id: grills.id })
    expect((await setup(femi)).data.categories.map((c) => c.name)).toEqual(['Mains', 'Drinks'])
  })

  it('prices an item at each outlet with its modifier groups, audited as it was and is', async () => {
    const saved = await saveItem(femi, {
      name: 'Grilled tilapia',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      prices: [{ outletId: calabash.id, price: '24000' }],
      groups: [
        {
          name: 'Side',
          rule: 'one_optional',
          options: [{ name: 'Fried plantain', price: '3000' }],
        },
        {
          name: 'Preparation',
          rule: 'any',
          options: [
            { name: 'Extra pepper', price: '0' },
            { name: 'No onions', price: '0' },
          ],
        },
      ],
    })
    expect(saved.status).toBe(200)
    tilapia = saved.data
    expect(tilapia).toMatchObject({
      available: true,
      archived: false,
      prices: [{ outletId: calabash.id, price: '24000.00' }],
    })
    expect(tilapia.groups.map((g) => [g.name, g.rule, g.options.map((o) => o.price)])).toEqual([
      ['Side', 'one_optional', ['3000.00']],
      ['Preparation', 'any', ['0.00', '0.00']],
    ])
    const [created] = await auditFor(t, k.orgId, 'pos_item.created', tilapia.id)
    expect(created?.after).toMatchObject({
      name: 'Grilled tilapia',
      category: 'Mains',
      station: 'KITCHEN-1',
      prices: [{ outlet: 'Calabash restaurant', price: '24000.00' }],
    })

    // A price at each outlet: Star lager ₦4,000 at Calabash and ₦3,500 at the Pool bar.
    lager = (
      await saveItem(femi, {
        name: 'Star lager',
        categoryId: drinks.id,
        stationId: bar.id,
        taxCategory: 'beverage',
        prices: [
          { outletId: calabash.id, price: '4000' },
          { outletId: pool.id, price: '3500' },
        ],
      })
    ).data
    expect(lager.prices).toEqual([
      { outletId: calabash.id, price: '4000.00' },
      { outletId: pool.id, price: '3500.00' },
    ])

    // Side becomes required at ₦3,000 → ₦3,500; Preparation goes; the plantain keeps its id.
    const side = tilapia.groups[0]
    const plantain = side?.options[0]
    const edited = await saveItem(femi, {
      id: tilapia.id,
      name: 'Grilled tilapia',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      prices: [{ outletId: calabash.id, price: '25000' }],
      groups: [
        {
          id: side?.id,
          name: 'Side',
          rule: 'one_required',
          options: [
            { id: plantain?.id, name: 'Fried plantain', price: '3500' },
            { name: 'Yam chips', price: '2500' },
          ],
        },
      ],
    })
    expect(edited.data.groups).toHaveLength(1)
    expect(edited.data.groups[0]?.id).toBe(side?.id)
    expect(edited.data.groups[0]?.options[0]).toEqual({
      id: plantain?.id,
      name: 'Fried plantain',
      price: '3500.00',
    })
    const [changed] = await auditFor(t, k.orgId, 'pos_item.changed', tilapia.id)
    expect(changed?.before).toMatchObject({
      prices: [{ outlet: 'Calabash restaurant', price: '24000.00' }],
    })
    expect(changed?.after).toMatchObject({
      prices: [{ outlet: 'Calabash restaurant', price: '25000.00' }],
      groups: [{ name: 'Side', rule: 'one_required' }],
    })

    const twice = await saveItem(femi, {
      name: 'grilled TILAPIA',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      prices: [{ outletId: calabash.id, price: '1000' }],
    })
    expect(twice.data.data?.code).toBe('POS_NAME_TAKEN')
    const free = await saveItem(femi, {
      name: 'Free water',
      categoryId: drinks.id,
      stationId: bar.id,
      taxCategory: 'beverage',
      prices: [{ outletId: pool.id, price: '0' }],
    })
    expect(free.status).toBe(400)
    const noPrice = await saveItem(femi, {
      name: 'Mystery dish',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      prices: [],
    })
    expect(noPrice.status).toBe(400)
    // A station still used can't be archived; neither can a category with items.
    const station = await rpc(t, femi.cookie, 'pos/archiveStation', {
      propertyId: k.vi.id,
      id: kitchen.id,
    })
    expect(station.data.message).toBe('1 item goes to KITCHEN-1. Move it to another station first.')
    const category = await rpc(t, femi.cookie, 'pos/archiveCategory', {
      propertyId: k.vi.id,
      id: drinks.id,
    })
    expect(category.data.data?.code).toBe('POS_IN_USE')
  })

  it('switches Available, archives and restores, and pages the list by filter', async () => {
    const off = await rpc<MenuItem>(t, femi.cookie, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: tilapia.id,
      available: false,
    })
    expect(off.data.available).toBe(false)
    const [event] = await auditFor(t, k.orgId, 'pos_item.availability_changed', tilapia.id)
    expect(event?.before).toEqual({ name: 'Grilled tilapia', available: true })
    expect(event?.after).toEqual({ name: 'Grilled tilapia', available: false })
    expect((await setup(femi)).data).toMatchObject({ items: 2, unavailable: 1 })
    // Saving the item never brings it back: only Available does.
    const saved = await saveItem(femi, {
      id: tilapia.id,
      name: 'Grilled tilapia',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      available: true,
      prices: off.data.prices,
      groups: off.data.groups,
    })
    expect(saved.status).toBe(200)
    expect(saved.data.available).toBe(false)
    expect(saved.data.groups.map((g) => g.id)).toEqual(off.data.groups.map((g) => g.id))

    const page = (show: string, extra: Record<string, unknown> = {}) =>
      rpc<ItemsPage>(t, femi.cookie, 'pos/items', { propertyId: k.vi.id, show, ...extra })
    expect((await page('unavailable')).data.items.map((i) => i.name)).toEqual(['Grilled tilapia'])
    expect((await page('beverage')).data.items.map((i) => i.name)).toEqual(['Star lager'])
    // Menu order: Mains before Drinks.
    const all = await page('all', { pageSize: 1 })
    expect(all.data).toMatchObject({ page: 1, pageSize: 1, total: 2 })
    expect(all.data.items[0]?.name).toBe('Grilled tilapia')
    expect((await page('all', { search: 'lag' })).data.items.map((i) => i.name)).toEqual([
      'Star lager',
    ])

    await rpc(t, femi.cookie, 'pos/archiveItem', { propertyId: k.vi.id, id: lager.id })
    expect(await auditFor(t, k.orgId, 'pos_item.archived', lager.id)).toHaveLength(1)
    expect((await page('all')).data.total).toBe(1)
    expect((await page('archived')).data.items[0]).toMatchObject({ id: lager.id, archived: true })
    const back = await rpc<MenuItem>(t, femi.cookie, 'pos/restoreItem', {
      propertyId: k.vi.id,
      id: lager.id,
    })
    expect(back.data).toMatchObject({ archived: false, prices: lager.prices })
    expect(await auditFor(t, k.orgId, 'pos_item.restored', lager.id)).toHaveLength(1)

    // An outlet that is an item's only seller can't be archived until the item moves or goes.
    const terrace = await rpc<Outlet>(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Terrace bar',
      kind: 'bar',
      closesAt: '22:00',
    })
    const palm = await saveItem(femi, {
      name: 'Palm wine',
      categoryId: drinks.id,
      stationId: bar.id,
      taxCategory: 'beverage',
      prices: [{ outletId: terrace.data.id, price: '3000' }],
    })
    const refused = await rpc(t, femi.cookie, 'pos/archiveOutlet', {
      propertyId: k.vi.id,
      id: terrace.data.id,
    })
    expect(refused.data.data?.code).toBe('POS_IN_USE')
    expect(refused.data.message).toBe(
      '1 item is sold only at Terrace bar. Move or archive it first.',
    )
    await rpc(t, femi.cookie, 'pos/archiveItem', { propertyId: k.vi.id, id: palm.data.id })
    const archived = await rpc(t, femi.cookie, 'pos/archiveOutlet', {
      propertyId: k.vi.id,
      id: terrace.data.id,
    })
    expect(archived.status).toBe(200)
    // With no live outlet left to sell it, it can't come back.
    const blocked = await rpc(t, femi.cookie, 'pos/restoreItem', {
      propertyId: k.vi.id,
      id: palm.data.id,
    })
    expect(blocked.data.data?.code).toBe('POS_RESTORE_BLOCKED')
    expect(blocked.data.message).toBe(
      "Palm wine isn't sold at any outlet now. Add the item again instead.",
    )
  })

  it('gives a POS device the whole menu, and keeps the front desk out', async () => {
    const menu = await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })
    expect(menu.status).toBe(200)
    expect(menu.data.outlets.map((o) => [o.name, o.tables.length])).toEqual([
      ['Calabash restaurant', 3],
      ['Pool bar', 1],
    ])
    expect(menu.data.categories.map((c) => c.name)).toEqual(['Mains', 'Drinks'])
    expect(menu.data.items.map((i) => [i.name, i.available])).toEqual([
      ['Grilled tilapia', false],
      ['Star lager', true],
    ])
    expect((await rpc(t, desk.cookie, 'pos/menu', { propertyId: k.vi.id })).status).toBe(403)
    // A waiter reads the menu but never changes it.
    expect((await setup(emeka)).status).toBe(403)
    const refused = await saveItem(emeka, {
      name: 'Chapman',
      categoryId: drinks.id,
      stationId: bar.id,
      taxCategory: 'beverage',
      prices: [{ outletId: calabash.id, price: '6000' }],
    })
    expect(refused.status).toBe(403)
    expect(refused.data.message).toBe(
      'Only the F&B manager or the GM sets up outlets and the menu. Ask your GM.',
    )
  })

  it('takes Available but not setup from a PIN session on the restaurant tablet', async () => {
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
    await t.rpc(femi.cookie, 'pins/set', { pin: '7430', password: PASSWORD })
    const signIn = await t.call('/api/auth/device/pin-sign-in', {
      cookie: device,
      body: { memberId: femi.memberId, pin: '7430' },
    })
    expect(signIn.status).toBe(200)
    const tablet = `${cookieNamed(signIn, 'better-auth.session_token')}; ${device}`
    const on = await rpc<MenuItem>(t, tablet, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: tilapia.id,
      available: true,
    })
    expect(on.data.available).toBe(true)
    const [event] = await auditFor(t, k.orgId, 'pos_item.availability_changed', tilapia.id)
    expect(event?.deviceId).not.toBeNull()
    expect(
      (await rpc<PosSetup>(t, tablet, 'pos/setup', { propertyId: k.vi.id })).data.canEdit,
    ).toBe(false)
    const price = await rpc(t, tablet, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Tablet outlet',
      kind: 'bar',
      closesAt: '23:00',
    })
    expect(price.data.data?.code).toBe('PERSONAL_SIGN_IN_REQUIRED')
  })

  it('keeps other hotels, other groups and a switched-off group out', async () => {
    // Femi works at Victoria Island only.
    expect((await setup(femi, k.abuja.id)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    // An Abuja outlet can't price a Victoria Island item, even for the owner.
    const abuja = await rpc<Outlet>(t, k.owner.cookie, 'pos/saveOutlet', {
      propertyId: k.abuja.id,
      name: 'Abuja grill',
      kind: 'restaurant',
      closesAt: '22:00',
    })
    const crossed = await saveItem(k.owner, {
      name: 'Pepper soup',
      categoryId: mains.id,
      stationId: kitchen.id,
      taxCategory: 'food',
      prices: [{ outletId: abuja.data.id, price: '11000' }],
    })
    expect(crossed.data.data?.code).toBe('POS_OUTLET_NOT_FOUND')
    // Another group sees nothing of Kora's.
    expect((await setup(k.outsider)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    const theirs = await rpc(t, k.outsider.cookie, 'pos/archiveItem', {
      propertyId: k.otherHotel.id,
      id: tilapia.id,
    })
    expect(theirs.data.data?.code).toBe('POS_ITEM_NOT_FOUND')
    const own = await setup(k.outsider, k.otherHotel.id)
    expect(own.data).toMatchObject({ outlets: [], items: 0 })

    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'off', reason: 'Test' })
    expect((await setup(femi)).data.data?.code).toBe('FEATURE_OFF')
    expect((await rpc(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })).data.data?.code).toBe(
      'FEATURE_OFF',
    )
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'Test' })
  })
})
