// The power and diesel log against the test database (spec: docs/specs/stage-2-power-log.md): the
// generators, a week of readings with two deliveries, each day's cost at the price in force and per
// occupied room from the day close, the month to date and the tiles; saving again replaces the
// reading (audited with before and after), the same key again is a no-op, an older write is kept
// out; the window, the generator hours and the hotel with no generators; the target; the
// permissions, other groups, other hotels and the switch.
import type { Generator, PowerLog, SavedPowerLog } from '@vento/shared'
import { addDays, newId } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { dayCloses, nightAuditRuns } from '../db/schema/night-audit.ts'
import { powerLogDays } from '../db/schema/power-log.ts'
import { switchFeature } from '../features/switches.ts'
import { setHotel } from '../finance/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const D = '2026-11-25'

describe.skipIf(!url)('power and diesel log', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let sani: Person
  let desk: Person
  const generators: Generator[] = []

  const save = (who: Person, patch: Record<string, unknown> = {}, propertyId = k.vi.id) =>
    rpc<SavedPowerLog>(t, who.cookie, 'powerLog/save', {
      idempotencyKey: newId(),
      propertyId,
      businessDate: D,
      gridHours: '10',
      generatorHours: '14',
      solarKwh: '179',
      dieselUsed: '810',
      dieselAdded: '0',
      occurredAt: new Date().toISOString(),
      ...patch,
    })
  const read = (who: Person, propertyId = k.vi.id) =>
    rpc<PowerLog>(t, who.cookie, 'powerLog/get', { propertyId })
  const rowOn = async (date: string) => {
    const [row] = await t.db
      .select()
      .from(powerLogDays)
      .where(and(eq(powerLogDays.propertyId, k.vi.id), eq(powerLogDays.businessDate, date)))
    return row
  }
  // Night audit's day close for a date, with its occupied rooms (only the count is read).
  const close = async (date: string, occupied: number) => {
    const [run] = await t.db
      .insert(nightAuditRuns)
      .values({
        organizationId: k.orgId,
        propertyId: k.vi.id,
        businessDate: date,
        startedByMemberId: k.owner.memberId,
        startedByUserId: k.owner.userId,
        startedByName: 'Adaeze Okafor',
        startedAt: new Date(),
        idempotencyKey: newId(),
      })
      .returning({ id: nightAuditRuns.id })
    if (!run) throw new Error('no run')
    await t.db.insert(dayCloses).values({
      organizationId: k.orgId,
      propertyId: k.vi.id,
      businessDate: date,
      entityId: k.company.id,
      entityName: 'Kora Hospitality Ltd',
      vatRegistered: false,
      runId: run.id,
      closedAt: new Date(),
      closedByMemberId: k.owner.memberId,
      closedByName: 'Adaeze Okafor',
      firstClose: false,
      figures: { schemaVersion: 1, rooms: { occupied } },
    })
  }

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'housekeeping', to: 'on', reason: 'Power tests' })
    }
    sani = await person(t, k.orgId, 'Sani Bello', 'maintenance')
    desk = await person(t, k.orgId, 'Chiamaka Eze', 'front_desk')
    for (const who of [sani, desk]) await limitTo(t, k.owner, who, [k.vi.id])
    await setHotel(t, k.vi.id, { businessDate: D })
  }, 120_000)

  it('keeps generators: add, rename, resize, archive, each audited', async () => {
    for (const name of ['Generator 1 · 500 kVA diesel', 'Generator 2 · 500 kVA diesel']) {
      const added = await rpc<Generator>(t, sani.cookie, 'powerLog/saveGenerator', {
        propertyId: k.vi.id,
        name,
        tankLitres: 12000,
      })
      expect(added.status).toBe(200)
      generators.push(added.data)
    }
    const first = generators[0] as Generator
    const resized = await rpc<Generator>(t, sani.cookie, 'powerLog/saveGenerator', {
      propertyId: k.vi.id,
      id: first.id,
      name: first.name,
      tankLitres: 15000,
    })
    expect(resized.data.tankLitres).toBe(15000)
    const [changed] = await auditFor(t, k.orgId, 'power_generator.changed', first.id)
    expect(changed?.before).toEqual({ name: first.name, tankLitres: 12000 })
    expect(changed?.after).toEqual({ name: first.name, tankLitres: 15000 })

    const spare = await rpc<Generator>(t, sani.cookie, 'powerLog/saveGenerator', {
      propertyId: k.vi.id,
      name: 'Spare 60 kVA',
      tankLitres: 500,
    })
    const archived = await rpc(t, sani.cookie, 'powerLog/archiveGenerator', { id: spare.data.id })
    expect(archived.status).toBe(200)
    expect(await auditFor(t, k.orgId, 'power_generator.archived', spare.data.id)).toHaveLength(1)
    // Gone for good: not listed, not changeable.
    const again = await rpc(t, sani.cookie, 'powerLog/saveGenerator', {
      propertyId: k.vi.id,
      id: spare.data.id,
      name: 'Spare',
      tankLitres: 500,
    })
    expect(again.data.data?.code).toBe('GENERATOR_NOT_FOUND')
    await rpc(t, sani.cookie, 'powerLog/saveGenerator', {
      propertyId: k.vi.id,
      id: generators[1]?.id,
      name: 'Generator 2 · 500 kVA diesel',
      tankLitres: 15000,
    })
    const log = await read(sani)
    expect(log.data.generators.map((g) => g.tankLitres)).toEqual([15000, 15000])
  })

  it('costs each day at the price in force and per occupied room from the day close', async () => {
    // An earlier delivery, logged while it was in the window.
    await setHotel(t, k.vi.id, { businessDate: addDays(D, -4) })
    const earlier = await save(sani, {
      businessDate: addDays(D, -10),
      dieselUsed: '0',
      dieselAdded: '8000',
      pricePerLitre: '1100',
      supplier: 'Mainland depot',
    })
    expect(earlier.data.outcome).toBe('applied')
    await setHotel(t, k.vi.id, { businessDate: D })

    const week: [string, string, string, string, string][] = [
      ['9.5', '14.5', '182', '840', '0'],
      ['11', '13', '175', '760', '0'],
      ['6.5', '17.5', '190', '1010', '0'],
      ['8', '16', '168', '920', '4000'],
      ['12.5', '11.5', '186', '670', '0'],
      ['10', '14', '179', '810', '0'],
      ['7', '11', '150', '590', '0'],
    ]
    for (const [i, [grid, gen, solar, used, added]] of week.entries()) {
      const saved = await save(sani, {
        businessDate: addDays(D, i - 6),
        gridHours: grid,
        generatorHours: gen,
        solarKwh: solar,
        dieselUsed: used,
        dieselAdded: added,
        ...(added !== '0'
          ? { pricePerLitre: '1150', supplier: 'Total Energies depot, Apapa' }
          : {}),
        ...(i === 6 ? { dip: '18600' } : {}),
      })
      expect(saved.data).toEqual({
        outcome: 'applied',
        businessDate: addDays(D, i - 6),
        message: null,
      })
    }
    await close(addDays(D, -6), 92)
    await close(addDays(D, -5), 95)

    const { data } = await read(sani)
    expect(data.window).toEqual({ from: addDays(D, -6), to: D })
    expect(data.price).toBe('1150.00')
    expect(data.days.map((d) => d.businessDate)).toEqual(
      Array.from({ length: 7 }, (_, i) => addDays(D, i - 6)),
    )
    // Before the 22nd's delivery: the earlier ₦1,100; from it on, ₦1,150.
    expect(data.days.map((d) => d.cost)).toEqual([
      '924000.00',
      '836000.00',
      '1111000.00',
      '1058000.00',
      '770500.00',
      '931500.00',
      '678500.00',
    ])
    expect(data.days[0]).toMatchObject({
      gridHours: '9.5',
      solarKwh: '182.0',
      occupied: 92,
      perRoom: '10043.48',
      savedByName: 'Sani Bello',
    })
    expect(data.days[1]?.perRoom).toBe('8800.00')
    expect(data.days[2]).toMatchObject({ occupied: null, perRoom: null })
    expect(data.deliveries).toEqual([
      {
        businessDate: addDays(D, -3),
        litres: '4000.0',
        pricePerLitre: '1150.00',
        total: '4600000.00',
        supplier: 'Total Energies depot, Apapa',
        byName: 'Sani Bello',
      },
    ])
    // (924,000 + 836,000) ÷ (92 + 95), closed days only.
    expect(data.tiles.mtd).toEqual({ perRoom: '9411.76', days: 2 })
    expect(data.tiles.used).toEqual({ litres: '5600.0', cost: '6309500.00' })
    expect(data.tiles.grid).toEqual({ average: '9.2', previous: '10.0' })
    // 18,600 of 30,000 L; 800 L a day.
    expect(data.tiles.tank).toEqual({
      dip: '18600.0',
      dipDate: D,
      capacity: 30000,
      percent: 62,
      daysLeft: 23,
    })
    const [logged] = await auditFor(t, k.orgId, 'power_log.logged')
    expect(logged).toMatchObject({ actorName: 'Sani Bello', propertyId: k.vi.id })
  })

  it('replaces a reading with before and after, once per key, and keeps a later one', async () => {
    const key = newId()
    const first = await save(sani, { idempotencyKey: key, dieselUsed: '600', dip: '18600' })
    expect(first.data.outcome).toBe('applied')
    const row = await rowOn(D)
    expect(row?.dieselUsed).toBe('600.0')
    const changes = await auditFor(t, k.orgId, 'power_log.changed', row?.id)
    expect(changes[0]?.before).toMatchObject({ dieselUsed: '590.0' })
    expect(changes[0]?.after).toMatchObject({ dieselUsed: '600.0', dip: '18600.0' })

    // The outbox sends it again: nothing changes, nothing more in the audit.
    const replay = await save(sani, { idempotencyKey: key, dieselUsed: '600', dip: '18600' })
    expect(replay.data).toEqual({ outcome: 'unchanged', businessDate: D, message: null })
    expect(await auditFor(t, k.orgId, 'power_log.changed', row?.id)).toHaveLength(changes.length)

    // A phone's reading from before that save arrives late: the later one stays.
    const late = await save(sani, {
      dieselUsed: '100',
      occurredAt: new Date(Date.now() - 3600_000).toISOString(),
    })
    expect(late.data.outcome).toBe('superseded')
    expect(late.data.message).toBe("Power log 25 Nov: Sani B.'s later reading was kept.")
    expect((await rowOn(D))?.dieselUsed).toBe('600.0')
  })

  it('takes the business date and 6 days back only, and checks the generator hours', async () => {
    const old = await save(sani, { businessDate: addDays(D, -7) })
    expect(old.status).toBe(409)
    expect(old.data.data?.code).toBe('POWER_LOG_DATE_CLOSED')
    expect(old.data.message).toBe(
      "Readings for 18 Nov can't change now: the log takes 19 Nov to 25 Nov.",
    )
    const future = await save(sani, { businessDate: addDays(D, 1) })
    expect(future.data.data?.code).toBe('POWER_LOG_FUTURE_DATE')
    const hours = await save(sani, { generatorHours: '48.5' })
    expect(hours.data.data?.code).toBe('POWER_LOG_GENERATOR_HOURS')
    expect(hours.data.message).toBe("Generator hours can't be more than 48 with 2 generators.")
    const noPrice = await save(sani, { dieselAdded: '100' })
    expect(noPrice.status).toBe(400)

    // Abuja has no generators: grid and solar only.
    await setHotel(t, k.abuja.id, { businessDate: D })
    const diesel = await save(k.owner, { generatorHours: '0' }, k.abuja.id)
    expect(diesel.data.data?.code).toBe('POWER_LOG_NO_GENERATOR')
    const gridOnly = await save(
      k.owner,
      { generatorHours: '0', dieselUsed: '0', gridHours: '20' },
      k.abuja.id,
    )
    expect(gridOnly.data.outcome).toBe('applied')
    const abuja = await read(k.owner, k.abuja.id)
    expect(abuja.data.tiles.tank).toMatchObject({ capacity: 0, percent: null, daysLeft: null })
    expect(abuja.data.days.at(-1)).toMatchObject({ gridHours: '20.0', cost: null })
  })

  it('lets the GM and the owner set the target, audited, and not maintenance', async () => {
    const refused = await rpc(t, sani.cookie, 'powerLog/setTarget', {
      propertyId: k.vi.id,
      target: '11000',
    })
    expect(refused.status).toBe(403)
    const set = await rpc<string>(t, k.gm.cookie, 'powerLog/setTarget', {
      propertyId: k.vi.id,
      target: '11000',
    })
    expect(set.data).toBe('11000.00')
    const [event] = await auditFor(t, k.orgId, 'power_target.changed', k.vi.id)
    expect(event?.before).toEqual({ perOccupiedRoom: null, currency: 'NGN' })
    expect(event?.after).toEqual({ perOccupiedRoom: '11000.00', currency: 'NGN' })
    const { data } = await read(k.owner)
    expect(data).toMatchObject({ target: '11000.00', canManage: true, canSetTarget: true })
    expect((await read(sani)).data).toMatchObject({ canManage: true, canSetTarget: false })
    // The GM logs too.
    expect((await save(k.gm, { businessDate: addDays(D, -1) })).data.outcome).toBe('applied')
  })

  it('keeps other people, other hotels, other groups and a switched-off group out', async () => {
    expect((await read(desk)).status).toBe(403)
    expect((await save(desk)).status).toBe(403)
    // Sani works at Victoria Island only.
    const abuja = await read(sani, k.abuja.id)
    expect(abuja.data.data?.code).toBe('PROPERTY_NOT_FOUND')
    expect((await save(sani, {}, k.abuja.id)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    // Another group sees nothing of Kora's.
    expect((await read(k.outsider)).data.data?.code).toBe('PROPERTY_NOT_FOUND')
    const theirs = await rpc(t, k.outsider.cookie, 'powerLog/archiveGenerator', {
      id: generators[0]?.id,
    })
    expect(theirs.data.data?.code).toBe('GENERATOR_NOT_FOUND')
    const own = await read(k.outsider, k.otherHotel.id)
    expect(own.data.days.every((d) => !d.saved)).toBe(true)

    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'off', reason: 'Test' })
    expect((await read(sani)).data.data?.code).toBe('FEATURE_OFF')
    await switchFeature(t.db, k.orgId, { feature: 'housekeeping', to: 'on', reason: 'Test' })
  })
})
