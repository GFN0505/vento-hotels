// Test fixtures for folios and payments: Kora as the approvals fixtures leave it (Kora Victoria
// Island with taxes set up, Deluxe King on Best available and Bed & breakfast, PINs and FD-VI-01),
// plus a Zenith guest transfer account, Moniepoint · Desk 1 at Desk 1, cash in US$ at ₦1,620/$ (CBN,
// 25 Nov 2026), and a live hotel so exceptions carry `liveProperty: true`.
import {
  type BankAccountView,
  type ChartRoom,
  type DrawerView,
  EMPTY_COUNT,
  type FolioPage,
  newId,
  type PaymentOptions,
  type PosTerminalView,
} from '@vento/shared'
import { koraApprovals } from '../approvals/testing.ts'
import { open } from '../cash/testing.ts'
import { setHotel } from '../finance/testing.ts'
import { bookStay, rpc } from '../reservations/change/testing.ts'
import { checkIn } from '../reservations/check-in/testing.ts'
import { DAY } from '../reservations/testing.ts'
import { roomsOf } from '../tape-chart/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>

export const FLOAT = { ...EMPTY_COUNT, '1000': 20 }

export async function koraFolios(t: TestApp) {
  const k = await koraApprovals(t)
  const zenith = (
    await t.rpc<BankAccountView>(k.finance.cookie, 'bankAccounts/create', {
      propertyId: k.vi.id,
      bankName: 'Zenith Bank',
      accountNumber: '0123454471',
      accountName: 'Kora Hospitality Ltd',
      currency: 'NGN',
      guestTransfer: true,
    })
  ).data
  const terminal = (
    await t.rpc<PosTerminalView>(k.finance.cookie, 'posTerminals/create', {
      propertyId: k.vi.id,
      provider: 'Moniepoint',
      name: 'Desk 1',
      terminalId: `2MPT${newId()
        .slice(-4)
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '0')}`,
      bankAccountId: zenith.id,
    })
  ).data
  const drawers = await t.rpc<{ items: DrawerView[] }>(k.finance.cookie, 'cash/drawers/list', {
    propertyId: k.vi.id,
  })
  const desk1Row = drawers.data.items[0]
  if (!desk1Row) throw new Error('no Desk 1')
  const desk1 = (
    await t.rpc<DrawerView>(k.finance.cookie, 'cash/drawers/update', {
      propertyId: k.vi.id,
      id: desk1Row.id,
      version: desk1Row.version,
      name: 'Desk 1',
      posTerminalIds: [terminal.id],
    })
  ).data
  const desk2 = (
    await t.rpc<DrawerView>(k.finance.cookie, 'cash/drawers/create', {
      propertyId: k.vi.id,
      name: 'Desk 2',
      posTerminalIds: [terminal.id],
    })
  ).data
  const cash = await t.rpc<{ message?: string }>(k.finance.cookie, 'paymentMethods/set', {
    propertyId: k.vi.id,
    method: 'cash',
    enabled: true,
    foreignCurrencies: ['USD'],
  })
  if (cash.status !== 200) throw new Error(`cash failed: ${cash.data.message}`)
  await t.rpc(k.finance.cookie, 'fxRates/enter', {
    rateDate: DAY,
    rates: [{ currency: 'USD', rate: '1620' }],
  })
  await setHotel(t, k.vi.id, { businessDate: DAY, liveSince: '2026-11-16' })
  const dlk = await roomsOf(t, k.owner.cookie, k.vi.id, k.types.dlk.id)
  return { ...k, zenith, terminal, desk1, desk2, dlk }
}

export type KoraFolios = Awaited<ReturnType<typeof koraFolios>>

export async function openShift(t: TestApp, k: KoraFolios, who: Person, drawerId?: string) {
  const opened = await open(t, who, k.vi.id, drawerId ?? k.desk1.id, FLOAT)
  if (opened.status !== 200) throw new Error(`open failed: ${opened.data.message}`)
  return opened.data
}

// A guest in house in a Deluxe King from the business date, for `nights`.
export async function inHouse(
  t: TestApp,
  k: KoraFolios,
  businessDate: string,
  roomIndex: number,
  nights = 2,
) {
  const booked = await bookStay(t, k.frontDesk.cookie, k.vi.id, {
    roomTypeId: k.types.dlk.id,
    ratePlanId: k.bar.id,
    arrival: businessDate,
    departure: addDaysTo(businessDate, nights),
  })
  const room = k.dlk[roomIndex] as ChartRoom
  const checked = await checkIn(t, k.gm.cookie, booked.stay, room.id, { businessDate })
  if (checked.status !== 200) throw new Error(`check-in failed: ${checked.data.message}`)
  return { ...booked, room }
}

function addDaysTo(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const folioOf = (
  t: TestApp,
  who: Person,
  stayId: string,
  letter: 'A' | 'B' = 'A',
  extra = {},
) => rpc<FolioPage>(t, who.cookie, 'folios/get', { stayId, letter, ...extra })

export const charge = (
  t: TestApp,
  who: Person,
  stayId: string,
  extra: Record<string, unknown> = {},
) =>
  rpc<{ id: string; gross: string }>(t, who.cookie, 'postings/charge', {
    idempotencyKey: newId(),
    id: newId(),
    stayId,
    letter: 'A',
    chargeCode: 'laundry',
    qty: 1,
    unitGross: '8000',
    ...extra,
  })

export const take = (
  t: TestApp,
  who: Person,
  stayId: string,
  lines: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) =>
  rpc<{ payments: { id: string; amountNgn: string; changeNgn: string }[]; balance: string }>(
    t,
    who.cookie,
    'payments/take',
    {
      idempotencyKey: newId(),
      stayId,
      letter: 'A',
      lines: lines.map((line) => ({ id: newId(), currency: 'NGN', ...line })),
      occurredAt: new Date().toISOString(),
      businessDate: DAY,
      ...extra,
    },
  )

export const options = (t: TestApp, who: Person, propertyId: string) =>
  rpc<PaymentOptions>(t, who.cookie, 'payments/options', { propertyId })

// A different 12-digit RRN each call.
let rrnSeed = 412038877000
export const nextRrn = () => String(++rrnSeed)
