// Notifications against the test database (spec: stage-2-notifications.md): who a kind reaches
// (roles who can see the hotel, or the named person if they can), one per person per event, the
// list and count (own rows only, the hotel switch, Needs action), mark read and mark all read, and
// isolation from other members, hotels and groups. The night audit hooks are in runs.test.ts.
import { NOTIFICATION_KINDS, type NotificationView, newId } from '@vento/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { notificationKindEnum } from '../db/schema/notifications.ts'
import { rpc } from '../reservations/change/testing.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { notify, notifyInEvent } from './notify.ts'

const url = process.env.TEST_DATABASE_URL

type List = { items: NotificationView[]; total: number; unread: number; needsAction: number }

it('keeps the database kinds equal to the shared ones', () => {
  expect(notificationKindEnum.enumValues).toEqual([...NOTIFICATION_KINDS])
})

describe.skipIf(!url)('notifications', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let desk: Person
  let attendant: Person
  let abujaGm: Person

  const finished = (propertyId: string, businessDate: string, eventKey = newId()) =>
    notify(t.db, {
      organizationId: k.orgId,
      propertyId,
      eventKey,
      subject: { kind: 'night_audit_finished', businessDate },
    })
  const sentBack = (memberIds: string[], propertyId = k.vi.id, eventKey = newId()) =>
    notify(t.db, {
      organizationId: k.orgId,
      propertyId,
      eventKey,
      memberIds,
      subject: {
        kind: 'room_sent_back',
        roomId: newId(),
        roomNumber: '404',
        byName: 'Grace Okon',
        note: 'Hair in shower drain.',
      },
    })
  const list = async (who: Person, input: Record<string, unknown> = {}) => {
    const read = await rpc<List>(t, who.cookie, 'notifications/list', input)
    if (read.status !== 200) throw new Error(`list failed: ${JSON.stringify(read.data)}`)
    return read.data
  }
  const unread = async (who: Person, propertyId?: string) =>
    (await rpc<{ unread: number }>(t, who.cookie, 'notifications/count', { propertyId })).data
      .unread

  beforeAll(async () => {
    k = await koraGroup(t)
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    await limitTo(t, k.owner, desk, [k.vi.id])
    attendant = await person(t, k.orgId, 'Blessing Udo', 'room_attendant')
    await limitTo(t, k.owner, attendant, [k.vi.id])
    abujaGm = await person(t, k.orgId, 'Musa Bello', 'general_manager')
    await limitTo(t, k.owner, abujaGm, [k.abuja.id])
  }, 120_000)

  it('reaches the GM and owner who can see the hotel, once per event', async () => {
    const key = newId()
    expect(await finished(k.vi.id, '2026-11-24', key)).toBe(2)
    // The same event again (a retried job) reaches nobody twice.
    expect(await finished(k.vi.id, '2026-11-24', key)).toBe(0)
    const gm = await list(k.gm)
    expect(gm.items.map((n) => n.subject)).toEqual([
      { kind: 'night_audit_finished', businessDate: '2026-11-24' },
    ])
    expect(gm.items[0]).toMatchObject({
      propertyId: k.vi.id,
      hotelName: 'Kora Victoria Island',
      needsAction: false,
      readAt: null,
    })
    expect((await list(k.owner)).total).toBe(1)
    // Not the desk, not the Abuja GM, not another group.
    expect((await list(desk)).total).toBe(0)
    expect((await list(abujaGm)).total).toBe(0)
    expect((await list(k.outsider)).total).toBe(0)
    // Abuja's close reaches its own GM and the owner, not Victoria Island's GM.
    expect(await finished(k.abuja.id, '2026-11-24')).toBe(2)
    expect((await list(abujaGm)).total).toBe(1)
    expect((await list(k.gm)).total).toBe(1)
  })

  it('reaches a named person only if they can see the hotel', async () => {
    expect(await sentBack([attendant.memberId])).toBe(1)
    // Named at Abuja, where she has no access: nothing.
    expect(await sentBack([attendant.memberId], k.abuja.id)).toBe(0)
    // A member of another group named by mistake: nothing.
    expect(await sentBack([k.outsider.memberId])).toBe(0)
    const mine = await list(attendant)
    expect(mine).toMatchObject({ total: 1, unread: 1, needsAction: 1 })
    expect(mine.items[0]?.subject).toMatchObject({ kind: 'room_sent_back', roomNumber: '404' })
  })

  it('counts, narrows to a hotel and to Needs action, and pages', async () => {
    // The owner has VI's and Abuja's closes; add a needs-action one at VI.
    await notify(t.db, {
      organizationId: k.orgId,
      propertyId: k.vi.id,
      eventKey: newId(),
      subject: { kind: 'night_audit_stopped', businessDate: '2026-11-25', reason: 'failed' },
    })
    expect(await unread(k.owner)).toBe(3)
    expect(await unread(k.owner, k.vi.id)).toBe(2)
    const vi = await list(k.owner, { propertyId: k.vi.id })
    expect(vi).toMatchObject({ total: 2, unread: 2, needsAction: 1 })
    // Newest first.
    expect(vi.items.map((n) => n.subject.kind)).toEqual([
      'night_audit_stopped',
      'night_audit_finished',
    ])
    const action = await list(k.owner, { needsAction: true })
    expect(action.total).toBe(1)
    expect(action.items[0]?.needsAction).toBe(true)
    const paged = await list(k.owner, { pageSize: 1, page: 2 })
    expect(paged).toMatchObject({ total: 3, page: 2, pageSize: 1 })
    expect(paged.items).toHaveLength(1)
    // Another group's hotel or one outside your access: not found.
    expect(
      (await rpc(t, k.gm.cookie, 'notifications/list', { propertyId: k.abuja.id })).status,
    ).toBe(404)
    expect(
      (await rpc(t, k.owner.cookie, 'notifications/count', { propertyId: k.otherHotel.id })).status,
    ).toBe(404)
  })

  it('marks your own read, never anyone else’s', async () => {
    const [gmAlert] = (await list(k.gm)).items
    if (!gmAlert) throw new Error('no alert')
    // The owner can't mark the GM's row, nor can another group.
    for (const who of [k.owner, k.outsider]) {
      const tried = await rpc(t, who.cookie, 'notifications/markRead', { id: gmAlert.id })
      expect(tried.status).toBe(404)
    }
    expect(await unread(k.gm)).toBe(2)
    expect((await rpc(t, k.gm.cookie, 'notifications/markRead', { id: gmAlert.id })).status).toBe(
      200,
    )
    // Again changes nothing.
    expect((await rpc(t, k.gm.cookie, 'notifications/markRead', { id: gmAlert.id })).status).toBe(
      200,
    )
    expect(await unread(k.gm)).toBe(1)
    const read = (await list(k.gm)).items.find((n) => n.id === gmAlert.id)
    expect(read?.readAt).not.toBeNull()
    // The owner's are untouched.
    expect(await unread(k.owner)).toBe(3)
  })

  it('marks all read at the chosen hotel only', async () => {
    const marked = await rpc<{ marked: number }>(t, k.owner.cookie, 'notifications/markAllRead', {
      propertyId: k.abuja.id,
    })
    expect(marked.data.marked).toBe(1)
    expect(await unread(k.owner, k.abuja.id)).toBe(0)
    expect(await unread(k.owner, k.vi.id)).toBe(2)
    const all = await rpc<{ marked: number }>(t, k.owner.cookie, 'notifications/markAllRead', {})
    expect(all.data.marked).toBe(2)
    expect(await unread(k.owner)).toBe(0)
    // The GM's own unread one is still there.
    expect(await unread(k.gm)).toBe(1)
  })

  it('hides a hotel’s alerts from a member who loses it', async () => {
    expect((await list(k.gm)).total).toBe(2)
    await limitTo(t, k.owner, k.gm, [k.abuja.id])
    expect((await list(k.gm)).total).toBe(0)
    expect(await unread(k.gm)).toBe(0)
    await limitTo(t, k.owner, k.gm, [k.vi.id])
    expect((await list(k.gm)).total).toBe(2)
  })

  it('never fails the event over a broken alert, and rolls back with it', async () => {
    const before = await unread(k.owner)
    const sent = await t.db.transaction(async (tx) => {
      // A subject that doesn't parse: reported (logged), nothing written, the transaction goes on.
      const broken = await notifyInEvent(tx, {
        organizationId: k.orgId,
        propertyId: k.vi.id,
        eventKey: newId(),
        subject: { kind: 'night_audit_finished', businessDate: 'yesterday' } as never,
      })
      const good = await notifyInEvent(tx, {
        organizationId: k.orgId,
        propertyId: k.vi.id,
        eventKey: newId(),
        subject: { kind: 'night_audit_finished', businessDate: '2026-11-26' },
      })
      return [broken, good]
    })
    expect(sent).toEqual([0, 2])
    expect(await unread(k.owner)).toBe(before + 1)
    // The event rolls back: its alert goes with it.
    await t.db
      .transaction(async (tx) => {
        await notifyInEvent(tx, {
          organizationId: k.orgId,
          propertyId: k.vi.id,
          eventKey: newId(),
          subject: { kind: 'night_audit_finished', businessDate: '2026-11-27' },
        })
        throw new Error('the event failed')
      })
      .catch(() => undefined)
    expect(await unread(k.owner)).toBe(before + 1)
  })
})
