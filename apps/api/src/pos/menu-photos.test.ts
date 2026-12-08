// Menu photos against the test database (spec: docs/specs/stage-3-menu-photos.md): the F&B manager
// adds, replaces and removes an item's photo, each audited as pos_item.photo_changed; only images
// that are small enough are kept; the guests' menu shows it and serves it by its random name, and the
// tablet's menu never carries it; waiters, another hotel and another group can't touch it.
import {
  type GuestMenu,
  MENU_PHOTO_INVALID,
  type MenuItem,
  menuPhotoPath,
  type PosMenu,
} from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { solidPng } from '../storage/png.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { MENU_PHOTO_CACHE } from './guest-menu-http.ts'

const url = process.env.TEST_DATABASE_URL

const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const png = (width = 400, height = 300) => base64(solidPng(width, height, [176, 120, 62]))

describe.skipIf(!url)('menu photos', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let femi: Person
  let emeka: Person
  let abujaFnb: Person
  let menu: PosMenu
  let slug: string

  const item = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found
  }
  const setPhoto = (who: Person, id: string, data = png(), propertyId = k.vi.id) =>
    rpc<MenuItem & { message?: string; data?: { code?: string } }>(
      t,
      who.cookie,
      'pos/setItemPhoto',
      { propertyId, id, data },
    )
  const removePhoto = (who: Person, id: string) =>
    rpc<MenuItem>(t, who.cookie, 'pos/removeItemPhoto', { propertyId: k.vi.id, id })
  const guestPhoto = async (name: string) => {
    const response = await t.app.request(`/api/guest-menu/${slug}`)
    const body = (await response.json()) as GuestMenu
    return body.categories.flatMap((c) => c.items).find((i) => i.name === name)?.photo
  }
  const nameOf = (photoUrl: string | null) => photoUrl?.split('/').at(-1) ?? null

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    }
    femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    abujaFnb = await person(t, k.orgId, 'Bisi Lawal', 'fnb_manager')
    for (const who of [femi, emeka]) await limitTo(t, k.owner, who, [k.vi.id])
    await limitTo(t, k.owner, abujaFnb, [k.abuja.id])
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
    const calabash = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    slug = calabash?.guestMenu.slug ?? ''
  }, 120_000)

  it('adds a photo, audited, on the guests’ menu and never in the tablet’s menu', async () => {
    const tilapia = item('Grilled tilapia')
    const added = await setPhoto(femi, tilapia.id)
    expect(added.status).toBe(200)
    expect(added.data.photoUrl).toMatch(/^\/api\/guest-menu\/photos\/[A-Za-z0-9_-]{16}\.png$/)
    expect(added.data.photoUrl).not.toContain(tilapia.id)

    expect(await guestPhoto('Grilled tilapia')).toBe(added.data.photoUrl)
    expect(await guestPhoto('Suya platter')).toBeNull()
    const tablet = await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })
    expect(JSON.stringify(tablet.data)).not.toContain('photo')

    const served = await t.app.request(added.data.photoUrl ?? '')
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect(served.headers.get('cache-control')).toBe(MENU_PHOTO_CACHE)
    expect(served.headers.get('x-content-type-options')).toBe('nosniff')

    const [event] = await auditFor(t, k.orgId, 'pos_item.photo_changed', tilapia.id)
    expect(event?.before).toEqual({ name: 'Grilled tilapia', photo: null })
    expect(event?.after).toEqual({ name: 'Grilled tilapia', photo: nameOf(added.data.photoUrl) })
  })

  it('replaces a photo; the old one is deleted and answers 404', async () => {
    const tilapia = item('Grilled tilapia')
    const before = (await setPhoto(femi, tilapia.id)).data.photoUrl
    const after = await setPhoto(femi, tilapia.id, png(800, 600))
    expect(after.status).toBe(200)
    expect(after.data.photoUrl).not.toBe(before)
    expect(await guestPhoto('Grilled tilapia')).toBe(after.data.photoUrl)
    expect((await t.app.request(before ?? '')).status).toBe(404)
    expect([...t.storage.files.keys()].some((key) => key.endsWith(nameOf(before) ?? '-'))).toBe(
      false,
    )
    const events = await auditFor(t, k.orgId, 'pos_item.photo_changed', tilapia.id)
    expect(
      events.some(
        (e) =>
          (e.before as { photo: string }).photo === nameOf(before) &&
          (e.after as { photo: string }).photo === nameOf(after.data.photoUrl),
      ),
    ).toBe(true)
  })

  it('removes a photo, audited once; removing again records nothing', async () => {
    const jollof = item('Jollof rice with chicken')
    const added = (await setPhoto(femi, jollof.id)).data.photoUrl
    const removed = await removePhoto(femi, jollof.id)
    expect(removed.status).toBe(200)
    expect(removed.data.photoUrl).toBeNull()
    expect((await t.app.request(added ?? '')).status).toBe(404)
    expect(await guestPhoto('Jollof rice with chicken')).toBeNull()
    const count = (await auditFor(t, k.orgId, 'pos_item.photo_changed', jollof.id)).length
    expect(count).toBe(2)
    await removePhoto(femi, jollof.id)
    expect((await auditFor(t, k.orgId, 'pos_item.photo_changed', jollof.id)).length).toBe(count)
    const last = (await auditFor(t, k.orgId, 'pos_item.photo_changed', jollof.id)).find(
      (e) => (e.after as { photo: string | null }).photo === null,
    )
    expect(last?.before).toEqual({ name: 'Jollof rice with chicken', photo: nameOf(added) })
  })

  it('serves a photo only while a live dish on a guest menu that is on uses it', async () => {
    const suya = item('Suya platter')
    const photo = (await setPhoto(femi, suya.id)).data.photoUrl ?? ''
    expect((await t.app.request(photo)).status).toBe(200)
    await rpc(t, femi.cookie, 'pos/archiveItem', { propertyId: k.vi.id, id: suya.id })
    expect((await t.app.request(photo)).status).toBe(404)
    await rpc(t, femi.cookie, 'pos/restoreItem', { propertyId: k.vi.id, id: suya.id })
    expect((await t.app.request(photo)).status).toBe(200)
    // Hennessy VS is sold only at the Pool bar, whose guest menu is off.
    const hennessy = (await setPhoto(femi, item('Hennessy VS').id)).data.photoUrl ?? ''
    expect((await t.app.request(hennessy)).status).toBe(404)
  })

  it('refuses a file that isn’t an image, one too big, or too many pixels, storing nothing', async () => {
    const soup = item('Goat meat pepper soup')
    const files = t.storage.files.size
    const notImage = await setPhoto(femi, soup.id, base64(new TextEncoder().encode('<svg/>')))
    expect(notImage.status).toBe(400)
    expect(notImage.data.message).toBe(MENU_PHOTO_INVALID)
    const tooWide = await setPhoto(femi, soup.id, png(1200, 300))
    expect(tooWide.status).toBe(400)
    expect(tooWide.data.message).toBe(MENU_PHOTO_INVALID)
    const tooBig = await setPhoto(femi, soup.id, base64(new Uint8Array(1024 * 1024 + 10)))
    expect(tooBig.status).toBe(400)
    // A WebP whose size can't be read.
    const blind = new Uint8Array(40)
    blind.set(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))
    const unread = await setPhoto(femi, soup.id, base64(blind))
    expect(unread.data.message).toBe(MENU_PHOTO_INVALID)
    expect((await setPhoto(femi, soup.id, 'not base64!')).status).toBe(400)
    const huge = await t.app.request('/rpc/pos/setItemPhoto', {
      method: 'POST',
      headers: { cookie: femi.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        json: { propertyId: k.vi.id, id: soup.id, data: 'A'.repeat(1700_000) },
      }),
    })
    expect(huge.status).toBe(413)
    expect(await huge.json()).toEqual({ message: 'Photos can be up to 1 MB.' })
    expect(t.storage.files.size).toBe(files)
    expect((await auditFor(t, k.orgId, 'pos_item.photo_changed', soup.id)).length).toBe(0)
  })

  it('needs pos.setup at that hotel, in that group', async () => {
    const soup = item('Goat meat pepper soup')
    const files = t.storage.files.size
    expect((await setPhoto(emeka, soup.id)).status).toBe(403)
    expect((await setPhoto(abujaFnb, soup.id)).status).not.toBe(200)
    expect((await setPhoto(abujaFnb, soup.id, png(), k.abuja.id)).status).toBe(404)
    expect((await setPhoto(k.outsider, soup.id)).status).not.toBe(200)
    expect((await setPhoto(k.outsider, soup.id, png(), k.otherHotel.id)).status).not.toBe(200)
    expect((await removePhoto(emeka, soup.id)).status).toBe(403)
    // Another group can't take a Kora dish's photo off, with Kora's ids or its own hotel's.
    const tilapia = item('Grilled tilapia')
    const before = (await auditFor(t, k.orgId, 'pos_item.photo_changed', tilapia.id)).length
    for (const propertyId of [k.vi.id, k.otherHotel.id]) {
      const refused = await rpc(t, k.outsider.cookie, 'pos/removeItemPhoto', {
        propertyId,
        id: tilapia.id,
      })
      expect(refused.status).not.toBe(200)
    }
    expect((await auditFor(t, k.orgId, 'pos_item.photo_changed', tilapia.id)).length).toBe(before)
    expect(await guestPhoto('Grilled tilapia')).not.toBeNull()
    expect(t.storage.files.size).toBe(files)
    expect((await auditFor(t, k.orgId, 'pos_item.photo_changed', soup.id)).length).toBe(0)
  })

  it('answers an unknown or malformed photo name with a 404 cached five minutes', async () => {
    for (const name of ['AAAAAAAAAAAAAAAA.png', '..%2Fsecret', 'x.svg']) {
      const response = await t.app.request(menuPhotoPath(name))
      expect(response.status).toBe(404)
      expect(response.headers.get('cache-control')).toBe('public, max-age=300')
    }
  })
})
