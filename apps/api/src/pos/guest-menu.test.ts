// Menu on guests' phones against the test database (spec: docs/specs/stage-3-qr-menu.md): the public
// read by slug shows only what a printed menu would (no 86'd or archived items, no station, tax
// category, ids or other outlets' prices), answers the same 404 when off, unknown, replaced or
// switched off for the group, and is cached briefly; turning it on or off and New link need pos.setup
// and are audited; another group can't touch Kora's outlets.
import type { GuestMenu, MenuItem, Outlet, PosMenu } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { GUEST_MENU_CACHE } from './guest-menu-http.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)("menu on guests' phones", () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let femi: Person
  let emeka: Person
  let desk: Person
  let menu: PosMenu

  const outlet = (name: string) => {
    const found = menu.outlets.find((o) => o.name === name)
    if (!found) throw new Error(`no outlet ${name}`)
    return found
  }
  const item = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found
  }
  const read = async (slug: string | null) => {
    const response = await t.app.request(`/api/guest-menu/${slug ?? 'none'}`)
    return { response, body: (await response.json()) as GuestMenu & { message?: string } }
  }
  const set = (who: Person, outletId: string, on: boolean, propertyId = k.vi.id) =>
    rpc<Outlet>(t, who.cookie, 'pos/setGuestMenu', { propertyId, outletId, on })
  const names = (body: GuestMenu) => body.categories.flatMap((c) => c.items.map((i) => i.name))

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    }
    femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    for (const who of [femi, emeka, desk]) await limitTo(t, k.owner, who, [k.vi.id])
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
    menu = (await rpc<PosMenu>(t, femi.cookie, 'pos/menu', { propertyId: k.vi.id })).data
  }, 120_000)

  it("shows Calabash's menu as a printed menu would, cached for a minute", async () => {
    const calabash = outlet('Calabash restaurant')
    expect(calabash.guestMenu.on).toBe(true)
    expect(calabash.guestMenu.slug).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(calabash.guestMenu.slug).not.toContain(calabash.id.slice(0, 8))
    expect(outlet('Pool bar').guestMenu).toEqual({ on: false, slug: null })

    const { response, body } = await read(calabash.guestMenu.slug)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe(GUEST_MENU_CACHE)
    expect(response.headers.get('x-robots-tag')).toBe('noindex')
    expect(body).toMatchObject({
      hotel: 'Kora Victoria Island',
      outlet: 'Calabash restaurant',
      kind: 'restaurant',
      pricesIncludeTaxes: true,
    })
    // Categories in menu order; Spirits (Hennessy VS, Pool bar only) has nothing here.
    expect(body.categories.map((c) => c.name)).toEqual(['Mains', 'Soups', 'Grills', 'Drinks'])
    const lager = body.categories[3]?.items.find((i) => i.name === 'Star lager')
    expect(lager).toEqual({
      name: 'Star lager',
      price: '4000.00',
      priceText: '₦4,000',
      groups: [],
      photo: null,
    })
    const tilapia = body.categories[0]?.items.find((i) => i.name === 'Grilled tilapia')
    expect(tilapia?.groups).toEqual([
      {
        name: 'Side',
        rule: 'one_optional',
        options: [{ name: 'Fried plantain', price: '3000.00', priceText: '+₦3,000' }],
      },
      {
        name: 'Preparation',
        rule: 'any',
        options: [
          { name: 'Extra pepper', price: '0.00', priceText: '' },
          { name: 'No onions', price: '0.00', priceText: '' },
        ],
      },
    ])
    // Nothing a guest shouldn't see: no ids, station, tax category, cost or the Pool bar's prices.
    const text = JSON.stringify(body)
    for (const hidden of [
      calabash.id,
      item('Star lager').id,
      k.vi.id,
      k.orgId,
      'KITCHEN-1',
      'stationId',
      'taxCategory',
      'beverage',
      '3500',
      'Hennessy',
    ]) {
      expect(text).not.toContain(hidden)
    }
  })

  it("hides 86'd and archived items, and empty categories", async () => {
    const calabash = outlet('Calabash restaurant')
    const asun = item('Asun')
    const off = await rpc<MenuItem>(t, femi.cookie, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: asun.id,
      available: false,
    })
    expect(off.status).toBe(200)
    const soup = item('Goat meat pepper soup')
    expect(
      (await rpc(t, femi.cookie, 'pos/archiveItem', { propertyId: k.vi.id, id: soup.id })).status,
    ).toBe(200)
    const { body } = await read(calabash.guestMenu.slug)
    expect(names(body)).not.toContain('Asun')
    expect(names(body)).not.toContain('Goat meat pepper soup')
    expect(body.categories.map((c) => c.name)).toEqual(['Mains', 'Grills', 'Drinks'])

    await rpc(t, femi.cookie, 'pos/setAvailable', {
      propertyId: k.vi.id,
      id: asun.id,
      available: true,
    })
    expect(names((await read(calabash.guestMenu.slug)).body)).toContain('Asun')
  })

  it('turns on and off with an audit, keeping the link; the same answer twice changes nothing', async () => {
    const pool = outlet('Pool bar')
    // An exclusive outlet says so at the top.
    await rpc(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      id: pool.id,
      name: 'Pool bar',
      kind: 'bar',
      closesAt: '00:00',
      pricesIncludeTaxes: false,
    })
    const on = await set(femi, pool.id, true)
    expect(on.status).toBe(200)
    const slug = on.data.guestMenu.slug
    expect(on.data.guestMenu.on).toBe(true)
    const shown = await read(slug)
    expect(shown.body).toMatchObject({ outlet: 'Pool bar', kind: 'bar', pricesIncludeTaxes: false })
    expect(names(shown.body)).toEqual(['Asun', 'Chapman', 'Star lager', 'Hennessy VS'])

    expect((await set(femi, pool.id, true)).data.guestMenu.slug).toBe(slug)
    const off = await set(femi, pool.id, false)
    expect(off.data.guestMenu).toEqual({ on: false, slug })
    const missing = await read(slug)
    expect(missing.response.status).toBe(404)
    expect(missing.response.headers.get('cache-control')).toBe('no-store')
    expect(missing.body).toEqual({ message: "This menu isn't available." })
    // Back on: the cards already printed work again.
    expect((await set(k.gm, pool.id, true)).data.guestMenu.slug).toBe(slug)
    expect((await read(slug)).response.status).toBe(200)

    const changes = await auditFor(t, k.orgId, 'pos_outlet.guest_menu_changed', pool.id)
    expect(changes).toHaveLength(3)
    expect(changes.map((event) => (event.after as { on: boolean }).on).sort()).toEqual([
      false,
      true,
      true,
    ])
    const first = changes.find((event) => (event.before as { slug: string | null }).slug === null)
    expect(first?.before).toMatchObject({ outlet: 'Pool bar', on: false, slug: null })
    expect(first?.after).toMatchObject({ outlet: 'Pool bar', on: true, slug })
    expect(first?.propertyId).toBe(k.vi.id)
  })

  it('New link kills the old one at once, audited', async () => {
    const calabash = outlet('Calabash restaurant')
    const old = calabash.guestMenu.slug
    const renewed = await rpc<Outlet>(t, femi.cookie, 'pos/newGuestMenuLink', {
      propertyId: k.vi.id,
      outletId: calabash.id,
    })
    expect(renewed.status).toBe(200)
    const slug = renewed.data.guestMenu.slug
    expect(slug).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(slug).not.toBe(old)
    expect((await read(old)).response.status).toBe(404)
    expect((await read(slug)).response.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'pos_outlet.guest_menu_link_changed', calabash.id)
    expect(event?.before).toMatchObject({ slug: old })
    expect(event?.after).toMatchObject({ slug, on: true })
  })

  it('answers the same 404 for an unknown or malformed link and an archived outlet', async () => {
    for (const slug of ['AAAAAAAAAAAAAAAA', 'short', '..%2F..%2Fetc', outlet('Pool bar').id]) {
      const { response, body } = await read(slug)
      expect(response.status).toBe(404)
      expect(body).toEqual({ message: "This menu isn't available." })
    }
    const lounge = await rpc<Outlet>(t, femi.cookie, 'pos/saveOutlet', {
      propertyId: k.vi.id,
      name: 'Rooftop lounge',
      kind: 'bar',
      closesAt: '01:00',
    })
    const on = await set(femi, lounge.data.id, true)
    expect((await read(on.data.guestMenu.slug)).body.categories).toEqual([])
    await rpc(t, femi.cookie, 'pos/archiveOutlet', { propertyId: k.vi.id, id: lounge.data.id })
    expect((await read(on.data.guestMenu.slug)).response.status).toBe(404)
  })

  it("is gone while the group's restaurant switch is off", async () => {
    const slug = (
      await rpc<PosMenu>(t, femi.cookie, 'pos/menu', { propertyId: k.vi.id })
    ).data.outlets.find((o) => o.name === 'Calabash restaurant')?.guestMenu.slug
    await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'off', reason: 'test' })
    try {
      expect((await read(slug ?? null)).response.status).toBe(404)
    } finally {
      await switchFeature(t.db, k.orgId, { feature: 'restaurant_pos', to: 'on', reason: 'test' })
    }
    expect((await read(slug ?? null)).response.status).toBe(200)
  })

  it("keeps the link from staff who don't set it up: a waiter's tablet menu has no slug", async () => {
    const forWaiter = (await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id }))
      .data
    const calabash = forWaiter.outlets.find((o) => o.name === 'Calabash restaurant')
    expect(calabash?.guestMenu).toEqual({ on: true, slug: null })
    const forFemi = (await rpc<PosMenu>(t, femi.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    expect(forFemi.outlets.find((o) => o.name === 'Calabash restaurant')?.guestMenu.slug).toMatch(
      /^[A-Za-z0-9_-]{16}$/,
    )
  })

  it('refuses the 241st read in a minute from one network address, and nothing is cached', async () => {
    // Its own app with the rate limiter on (the shared one has it off).
    const limited = createTestApp(url ?? '', { rateLimit: true, max: 2 })
    try {
      const get = (ip: string) =>
        limited.app.request('/api/guest-menu/AAAAAAAAAAAAAAAA', {
          headers: { 'x-forwarded-for': ip },
        })
      for (let i = 0; i < 240; i++) expect((await get('203.0.113.7')).status).toBe(404)
      const refused = await get('203.0.113.7')
      expect(refused.status).toBe(429)
      expect(refused.headers.get('retry-after')).toBe('60')
      expect(refused.headers.get('cache-control')).toBe('no-store')
      expect(refused.headers.get('x-robots-tag')).toBe('noindex')
      expect(await refused.json()).toEqual({
        message: 'Too many tries. Wait a minute, then try again.',
      })
      // Another address (another guest network) still reads.
      expect((await get('203.0.113.8')).status).toBe(404)
    } finally {
      await limited.close()
    }
  }, 60_000)

  it('needs pos.setup and a hotel the person works at; other groups get not found', async () => {
    const pool = outlet('Pool bar')
    for (const who of [emeka, desk]) {
      const refused = await set(who, pool.id, false)
      expect(refused.status).toBe(403)
      expect(refused.data.message).toBe(
        'Only the F&B manager or the GM sets up outlets and the menu. Ask your GM.',
      )
      const renew = await rpc(t, who.cookie, 'pos/newGuestMenuLink', {
        propertyId: k.vi.id,
        outletId: pool.id,
      })
      expect(renew.status).toBe(403)
    }
    // Another group, with Kora's ids: its own hotel doesn't have the outlet, and Kora's isn't its.
    const theirs = await set(k.outsider, pool.id, false, k.otherHotel.id)
    expect(theirs.status).toBe(404)
    expect((await set(k.outsider, pool.id, false)).status).not.toBe(200)
    // Abuja's admin can't reach Victoria Island's outlet through Abuja.
    expect((await set(k.hotelAdmin, pool.id, false, k.abuja.id)).status).not.toBe(200)
    const still = (await rpc<PosMenu>(t, femi.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    expect(still.outlets.find((o) => o.id === pool.id)?.guestMenu.on).toBe(true)
  })
})
