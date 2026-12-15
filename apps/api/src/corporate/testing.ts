// Test fixtures for corporate accounts: the city ledger's Kora (Victoria Island and Ikeja GRA owned
// by Kora Hospitality Ltd, Kora Port Harcourt by Kora PH Ltd, Tunde and Chiamaka at Victoria Island,
// Sade at Victoria Island and Ikeja GRA, Kunle with the whole group), plus a sales member, a waiter
// and the corporate-only plans: Acme Energy (Executive King ₦180,000, Deluxe King ₦130,000; free
// until 48 hours, then the first night) and Acme Flex (non-refundable) at Victoria Island, and Ikeja
// Corporate at Ikeja GRA. Accounts go through the services, as the desk and finance make them.
import {
  type AccountDetail,
  addDays,
  newId,
  type RatePlanView,
  type StayQuote,
} from '@vento/shared'
import { addOpeningBalanceInTx } from '../city-ledger/opening.ts'
import { koraCityLedger } from '../city-ledger/testing.ts'
import { rpc } from '../reservations/change/testing.ts'
import { COLLINS } from '../reservations/testing.ts'
import { loadAccess } from '../tenancy/access.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>

const FIRST_NIGHT = {
  cancellation: { kind: 'free_until', hours: 48, penalty: { kind: 'first_night' } },
  deposit: { kind: 'first_night', due: { kind: 'within_hours', hours: 48 } },
}

async function corporatePlan(
  t: TestApp,
  cookie: string,
  propertyId: string,
  fields: Record<string, unknown>,
): Promise<RatePlanView> {
  const made = await rpc<RatePlanView>(t, cookie, 'ratePlans/create', {
    propertyId,
    pricing: 'own',
    bookableBy: 'corporate_only',
    reason: 'Corporate contract signed',
    ...FIRST_NIGHT,
    ...fields,
  })
  if (made.status !== 200) throw new Error(`plan failed: ${made.data.message}`)
  return made.data
}

export async function koraCorporate(t: TestApp) {
  const k = await koraCityLedger(t)
  const sales = await person(t, k.orgId, 'Bola Adeyemi', 'sales')
  await limitTo(t, k.owner, sales, [k.vi.id, k.ikeja.id])
  const waiter = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
  const acmePlan = await corporatePlan(t, k.gm.cookie, k.vi.id, {
    name: 'Acme Energy',
    code: 'ACME',
    roomTypes: [
      { roomTypeId: k.types.exk.id, weekday: '180000' },
      { roomTypeId: k.types.dlk.id, weekday: '130000' },
    ],
  })
  const flexPlan = await corporatePlan(t, k.gm.cookie, k.vi.id, {
    name: 'Acme Flex',
    code: 'ACMEF',
    cancellation: { kind: 'non_refundable' },
    deposit: { kind: 'none' },
    roomTypes: [{ roomTypeId: k.types.dlk.id, weekday: '140000' }],
  })
  const ikejaPlan = await corporatePlan(t, k.owner.cookie, k.ikeja.id, {
    name: 'Ikeja Corporate',
    code: 'IKC',
    roomTypes: [{ roomTypeId: k.ikType.id, weekday: '90000' }],
  })
  return { ...k, sales, waiter, acmePlan, flexPlan, ikejaPlan }
}

export type KoraCorporate = Awaited<ReturnType<typeof koraCorporate>>

let serial = 0
// A unique company name for each test, so exposures and names never mix.
export const companyName = (stem = 'Lumen Events') => `${stem} ${++serial} Ltd`
// A TIN in brick 0's format, unique per call.
export const tinOf = () => `${String(20000000 + ++serial * 7919).slice(-8)}-0001`

export async function newAccount(
  t: TestApp,
  who: Person,
  fields: Record<string, unknown> = {},
): Promise<AccountDetail> {
  const made = await rpc<AccountDetail>(t, who.cookie, 'corporate/create', {
    name: companyName(),
    ...fields,
  })
  if (made.status !== 200) throw new Error(`account failed: ${JSON.stringify(made.data)}`)
  return made.data
}

// Finance gives the account credit (it needs a TIN).
export async function withCredit(
  t: TestApp,
  k: KoraCorporate,
  account: AccountDetail,
  creditLimit = '15000000',
): Promise<AccountDetail> {
  const set = await rpc<AccountDetail>(t, k.finance.cookie, 'corporate/setCredit', {
    accountId: account.id,
    version: account.version,
    creditLimit,
    paymentTermsDays: 30,
    reason: 'Director approved the account',
  })
  if (set.status !== 200) throw new Error(`credit failed: ${JSON.stringify(set.data)}`)
  return set.data
}

export async function link(t: TestApp, who: Person, accountId: string, ratePlanId: string) {
  const linked = await rpc(t, who.cookie, 'corporate/linkPlan', { accountId, ratePlanId })
  if (linked.status !== 200) throw new Error(`link failed: ${JSON.stringify(linked.data)}`)
}

// An opening balance from the old system (finance, through the service the seed and import use).
export async function opening(
  t: TestApp,
  k: KoraCorporate,
  input: {
    entityId: string
    propertyId: string
    accountId: string
    amount: string
    issueDate: string
  },
) {
  const access = await loadAccess(
    t.db,
    k.orgId,
    { id: k.finance.userId, name: 'Kunle Ade' },
    { allFeatures: true },
  )
  if (!access) throw new Error('no access')
  await t.db.transaction((tx) =>
    addOpeningBalanceInTx(tx, access, { ...input, legacyNumber: `OLD/${newId().slice(-6)}` }),
  )
}

// Quote and book one stay as New reservation does, with the corporate account picked (or none).
export async function bookFor(
  t: TestApp,
  who: Person,
  propertyId: string,
  stay: { roomTypeId: string; ratePlanId: string; arrival: string; nights?: number },
  corporateAccountId?: string,
) {
  const departure = addDays(stay.arrival, stay.nights ?? 2)
  const ask = {
    propertyId,
    roomTypeId: stay.roomTypeId,
    ratePlanId: stay.ratePlanId,
    arrival: stay.arrival,
    departure,
    adults: 1,
    children: 0,
    ...(corporateAccountId ? { corporateAccountId } : {}),
  }
  const quoted = await rpc<StayQuote>(t, who.cookie, 'reservations/quote', ask)
  const { corporateAccountId: _, propertyId: __, ...stayFields } = ask
  const booked = await rpc<{ id: string; number: string }>(t, who.cookie, 'reservations/create', {
    idempotencyKey: newId(),
    propertyId,
    ...(corporateAccountId ? { corporateAccountId } : {}),
    guest: COLLINS,
    source: 'phone',
    stays: [{ ...stayFields, quoteHash: quoted.data.quoteHash ?? 'unquoted' }],
  })
  return { quoted, booked }
}
