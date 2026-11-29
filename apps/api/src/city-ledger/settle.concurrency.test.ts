// Settlements racing (spec: "Credit check" and "Invoices" tests): two hotels settle the same account
// at once, the pair over the limit together, and exactly one passes (the account row, lock 2e,
// serializes them; the second sees the first's invoice); and 200 settlements across Victoria Island
// and Ikeja GRA number Kora Hospitality Ltd's invoices without a gap or a duplicate (its counter, lock
// 2f). Real separate connections. Each round's stays are copied in SQL from stays made through the
// HTTP flow once, so 200 rounds stay fast; each round has its own account so rounds never mix.
import { addDays, newId } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cityLedgerInvoices } from '../db/schema/city-ledger.ts'
import { setHotel } from '../finance/testing.ts'
import { writeCharge } from '../folios/write.ts'
import { bookStay, cancel, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp } from '../test/harness.ts'
import { addAccount, counterOf, type KoraCityLedger, koraCityLedger } from './testing.ts'

const url = process.env.TEST_DATABASE_URL
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 200)

type Result = {
  status: number
  data: {
    invoice?: { number: string }
    number?: string
    data?: { code?: string }
    message?: string
  }
}

describe.skipIf(!url)('settlements under concurrency', { timeout: 900_000 }, () => {
  const t = createTestApp(url ?? '', { max: 8 })
  const gate = new pg.Client({ connectionString: url })
  afterAll(async () => {
    await gate.end()
    await t.close()
  })
  let k: KoraCityLedger
  let ikDesk: Person
  // Templates: a checked-in stay and a cancelled one at each hotel.
  const tpl = { vi: { inHouse: '', cancelled: '' }, ikeja: { inHouse: '', cancelled: '' } }
  let copies = 0

  beforeAll(async () => {
    await gate.connect()
    k = await koraCityLedger(t)
    ikDesk = await person(t, k.orgId, 'Bola Ade', 'front_desk')
    await limitTo(t, k.owner, ikDesk, [k.ikeja.id])
    for (const at of ['vi', 'ikeja'] as const) {
      const hotelId = at === 'vi' ? k.vi.id : k.ikeja.id
      const cookie = k.owner.cookie
      const ask = {
        roomTypeId: at === 'vi' ? k.types.dlk.id : k.ikType.id,
        ratePlanId: at === 'vi' ? k.bar.id : k.ikBar.id,
        arrival: DAY,
        departure: addDays(DAY, 1),
      }
      const stayIn = await bookStay(t, cookie, hotelId, ask)
      const room = (at === 'vi' ? k.dlk : k.ikRooms)[7] ?? (at === 'vi' ? k.dlk : k.ikRooms)[0]
      const checked = await checkIn(t, cookie, stayIn.stay, room?.id as string, {
        businessDate: DAY,
      })
      if (checked.status !== 200)
        throw new Error(`template check-in failed: ${checked.data.message}`)
      tpl[at].inHouse = stayIn.stay.id
      const later = await bookStay(t, cookie, hotelId, {
        ...ask,
        arrival: addDays(DAY, 2),
        departure: addDays(DAY, 3),
      })
      const ended = await cancel(t, cookie, later.id)
      if (ended.status !== 200) throw new Error(`template cancel failed: ${ended.data.message}`)
      tpl[at].cancelled = later.stay.id
    }
  })

  // A copy of a template stay (its reservation, the stay and its nights) on `date`, billed to the
  // account with room nights routed to Folio B.
  async function copyStay(templateId: string, accountId: string, date: string): Promise<string> {
    copies++
    const reservationId = newId()
    const stayId = newId()
    await t.db.execute(sql`
      insert into reservations
      select (jsonb_populate_record(null::reservations, to_jsonb(r) || jsonb_build_object(
        'id', ${reservationId}::uuid, 'number', r.number || '-' || ${copies}::text,
        'idempotency_key', ${newId()}::uuid, 'arrival', ${date}::date,
        'departure', (${date}::date + 1)))).*
      from reservations r where r.id = (select reservation_id from stays where id = ${templateId}::uuid)`)
    await t.db.execute(sql`
      insert into stays
      select (jsonb_populate_record(null::stays, to_jsonb(s) || jsonb_build_object(
        'id', ${stayId}::uuid, 'reservation_id', ${reservationId}::uuid, 'arrival', ${date}::date,
        'departure', (${date}::date + 1), 'room_from', null, 'version', 1,
        'checked_in_business_date', case when s.status = 'checked_in' then ${date}::date end,
        'routing', 'room_nights', 'bill_to_account_id', ${accountId}::uuid))).*
      from stays s where s.id = ${templateId}::uuid`)
    await t.db.execute(sql`
      insert into stay_nights
      select (jsonb_populate_record(null::stay_nights, to_jsonb(n) || jsonb_build_object(
        'id', ${newId()}::uuid, 'stay_id', ${stayId}::uuid, 'date', ${date}::date))).*
      from stay_nights n where n.stay_id = ${templateId}::uuid
      order by n.date limit 1`)
    return stayId
  }

  // Waits until `n` requests wait on the gate's lock, then lets them go.
  async function throughGate<T>(lock: string, n: number, requests: () => Promise<T>[]) {
    await gate.query('begin')
    await gate.query(lock)
    const pending = requests()
    const deadline = Date.now() + 15_000
    for (;;) {
      await gate.query('select pg_stat_clear_snapshot()')
      const waiting = await gate.query(
        `select count(*)::int as n from pg_stat_activity
         where wait_event_type = 'Lock' and datname = current_database() and pid <> pg_backend_pid()`,
      )
      if (waiting.rows[0].n >= n) break
      if (Date.now() > deadline) {
        await gate.query('rollback')
        throw new Error('the settlements never reached the lock')
      }
      await new Promise((resolve) => setTimeout(resolve, 2))
    }
    await gate.query('commit')
    return Promise.all(pending)
  }

  it(`lets exactly one of two hotels settle an account the pair would take over its limit, in ${ROUNDS} races`, async () => {
    const start = addDays(DAY, 10)
    for (let round = 0; round < ROUNDS; round++) {
      const date = addDays(start, round)
      for (const hotel of [k.vi.id, k.ikeja.id]) await setHotel(t, hotel, { businessDate: date })
      // ₦150,000.00 at Victoria Island and ₦100,000.00 at Ikeja GRA: each within ₦200,000.00, not both.
      const account = await addAccount(t, k.orgId, { creditLimit: '200000.00' })
      const vi = await copyStay(tpl.vi.inHouse, account.id, date)
      const ikeja = await copyStay(tpl.ikeja.inHouse, account.id, date)
      const out = (who: Person, stayId: string) =>
        rpc(t, who.cookie, 'checkOut/checkOut', {
          idempotencyKey: newId(),
          stayId,
          version: 1,
          cityLedger: { folioId: stayId },
        }) as Promise<Result>
      const results = await throughGate(
        `select id from corporate_accounts where id = '${account.id}' for no key update`,
        2,
        () => [out(k.frontDesk, vi), out(ikDesk, ikeja)],
      )
      const passed = results.filter((r) => r.status === 200)
      expect(passed, JSON.stringify(results.map((r) => r.data))).toHaveLength(1)
      expect(results.filter((r) => r.data.data?.code === 'CREDIT_LIMIT_EXCEEDED')).toHaveLength(1)
      const invoices = await t.db
        .select({ id: cityLedgerInvoices.id })
        .from(cityLedgerInvoices)
        .where(eq(cityLedgerInvoices.accountId, account.id))
      expect(invoices).toHaveLength(1)
    }
  })

  it(`numbers ${ROUNDS} invoices across two hotels of one company without a gap or a duplicate`, async () => {
    const date = addDays(DAY, 10 + ROUNDS + 5)
    for (const hotel of [k.vi.id, k.ikeja.id]) await setHotel(t, hotel, { businessDate: date })
    const atVi = await addAccount(t, k.orgId, { creditLimit: '999999999.00' })
    const atIkeja = await addAccount(t, k.orgId, { creditLimit: '999999999.00' })
    const folioIds: { folioId: string; who: Person }[] = []
    for (let i = 0; i < ROUNDS; i++) {
      const vi = i % 2 === 0
      const account = vi ? atVi : atIkeja
      const stayId = await copyStay(vi ? tpl.vi.cancelled : tpl.ikeja.cancelled, account.id, date)
      folioIds.push({
        folioId: await companyFolioWithCharge(stayId, account.id),
        who: vi ? k.frontDesk : ikDesk,
      })
    }
    const before = await counterOf(t, k.hospitality.id)
    const first = before?.nextNumber ?? 0
    // 16 in flight at a time: every settlement still queues on the one counter row, but the pool's
    // 5-second connect timeout isn't hit when the rest of the suite loads the database.
    const results: Result[] = []
    const queue = [...folioIds]
    await Promise.all(
      Array.from({ length: 16 }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
          const { folioId, who } = next
          results.push(
            (await rpc(t, who.cookie, 'cityLedger/settleFolio', {
              idempotencyKey: newId(),
              folioId,
            })) as Result,
          )
        }
      }),
    )
    expect(results.filter((r) => r.status !== 200).map((r) => r.data.message)).toEqual([])
    const numbers = results.map((r) => Number((r.data.number ?? '').slice(4))).sort((a, b) => a - b)
    expect(numbers).toEqual(Array.from({ length: ROUNDS }, (_, i) => first + i))
    expect((await counterOf(t, k.hospitality.id))?.nextNumber).toBe(first + ROUNDS)
  })

  // A cancelled stay's company Folio B with a ₦10,000.00 penalty-like charge (no tax lines).
  async function companyFolioWithCharge(stayId: string, accountId: string) {
    const folioId = newId()
    const [stay] = (
      await t.db.execute<{ property_id: string; reservation_id: string; number: string }>(sql`
        select s.property_id, s.reservation_id, r.number from stays s
        join reservations r on r.id = s.reservation_id where s.id = ${stayId}::uuid`)
    ).rows
    if (!stay) throw new Error('no stay')
    await t.db.execute(sql`
      insert into folios (id, organization_id, property_id, reservation_id, stay_id, letter, number,
        payer_name, corporate_account_id)
      values (${folioId}::uuid, ${k.orgId}::uuid, ${stay.property_id}::uuid, ${stay.reservation_id}::uuid,
        ${stayId}::uuid, 'B', ${`${stay.number}-B`}, 'Acme Energy', ${accountId}::uuid)`)
    await t.db.transaction((tx) =>
      writeCharge(
        tx,
        {
          organizationId: k.orgId,
          memberId: k.owner.memberId,
          userName: 'Adaeze Okafor',
          deviceId: null,
        },
        { propertyId: stay.property_id, businessDate: DAY },
        {
          folioId,
          code: 'cancellation_penalty',
          breakdown: {
            currency: 'NGN',
            pricing: 'inclusive',
            category: 'accommodation',
            net: '10000.00',
            lines: [],
            rounding: '0.00',
            gross: '10000.00',
          },
          qty: 1,
          unitGross: '10000.00',
          source: 'penalty',
        },
      ),
    )
    return folioId
  }
})
