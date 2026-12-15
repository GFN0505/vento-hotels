// The demo's stores (spec: stage-5-stores.md, "Demo seed"), made up, through the services the
// screens use, as Musa Danladi (storekeeper): Kora Victoria Island's main, kitchen, bar, housekeeping
// and fuel stores with 32 items. Food and beverage opening stock adds up to Kora Hospitality Ltd's
// opening balances on 1310 and 1320 (₦2,400,000.00 and ₦3,100,000.00), so Stores agrees with the
// ledger; housekeeping and fuel start at zero. Then a kitchen count within the limit, posted (tilapia
// ends at its reorder level), and a bar count above it, waiting for Tunde. Ikeja GRA has no stores.
// Kora Abuja and Kora Port Harcourt each have a main store set up by Adaeze, whose food and beverage
// opening stock is their company's 1310 and 1320 opening balances, so every company's Stores agrees
// with its ledger (spec: stage-5-finance-home.md, "As built: accounting check").
import { dec, newId, type StockCategory, type StoreKind, stockValue, toAmount } from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { requestApproval } from '../approvals/service.ts'
import type { Database } from '../db/client.ts'
import { stockItems, stores } from '../db/schema/stores.ts'
import { submitCount } from '../stores/count.ts'
import { storeDetail } from '../stores/read.ts'
import { addItem, createItem, createStore, writeOpening } from '../stores/setup.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type StoresSeedContext = {
  vi: string
  // Musa (storekeeper at Victoria Island) and his PIN, as the seed sets it.
  musa: Access
  musaPin: string
}

// [name, category, purchase unit, issue unit, per purchase, par, reorder, opening, unit cost]
type Row = readonly [string, StockCategory, string, string, string, string, string, string, string]

const STORES: { name: string; kind: StoreKind; items: readonly Row[] }[] = [
  {
    name: 'Main store',
    kind: 'main',
    items: [
      ['Rice (50kg bag)', 'food', 'bag', 'bag', '1', '16', '4', '10', '78000'],
      ['Vegetable oil (25L)', 'food', 'jerrycan', 'jerrycan', '1', '10', '3', '6', '55000'],
      ['Semovita (10kg)', 'food', 'bag', 'bag', '1', '20', '6', '12', '12000'],
      ['Flour (50kg)', 'food', 'bag', 'bag', '1', '4', '1', '2', '52000'],
      ['Seasoning cubes', 'food', 'carton', 'pack', '24', '10', '2', '2', '900'],
      ['Malt drink (can)', 'beverage', 'pack', 'can', '24', '720', '240', '480', '400'],
      ['Fruit juice (1L)', 'beverage', 'carton', 'pack', '12', '240', '60', '120', '1500'],
      ['Champagne (Moët)', 'beverage', 'carton', 'bottle', '6', '18', '6', '12', '65000'],
      ['Bottled water (75cl)', 'beverage', 'pack', 'bottle', '12', '480', '120', '140', '200'],
    ],
  },
  {
    name: 'Kitchen store',
    kind: 'kitchen',
    items: [
      ['Tilapia (whole)', 'food', 'carton', 'kg', '10', '40', '12', '14', '4800'],
      ['Chicken (whole)', 'food', 'carton', 'kg', '10', '80', '20', '60', '3500'],
      ['Beef', 'food', 'kg', 'kg', '1', '60', '15', '40', '6000'],
      ['Goat meat', 'food', 'kg', 'kg', '1', '40', '10', '25', '7000'],
      ['Fresh tomatoes', 'food', 'basket', 'basket', '1', '8', '2', '6', '18000'],
      ['Tatashe pepper', 'food', 'basket', 'basket', '1', '6', '2', '4', '15000'],
      ['Onions', 'food', 'bag', 'bag', '1', '3', '1', '2', '45000'],
      ['Eggs', 'food', 'crate', 'crate', '1', '30', '8', '20', '4500'],
    ],
  },
  {
    name: 'Bar store',
    kind: 'bar',
    items: [
      ['Star lager (bottle)', 'beverage', 'crate', 'bottle', '12', '360', '96', '240', '650'],
      ['Heineken (bottle)', 'beverage', 'crate', 'bottle', '12', '360', '96', '240', '800'],
      ['Guinness stout (bottle)', 'beverage', 'crate', 'bottle', '12', '180', '48', '120', '750'],
      ['Coca-Cola (50cl)', 'beverage', 'pack', 'bottle', '12', '360', '96', '240', '300'],
      ['Bottled water (75cl)', 'beverage', 'pack', 'bottle', '12', '720', '120', '480', '200'],
      ['Hennessy VS (bottle)', 'beverage', 'carton', 'bottle', '6', '24', '6', '18', '42000'],
      ['Jameson (bottle)', 'beverage', 'carton', 'bottle', '6', '18', '6', '12', '18000'],
      ['House red wine', 'beverage', 'carton', 'bottle', '6', '48', '12', '36', '9500'],
    ],
  },
  {
    name: 'Housekeeping store',
    kind: 'housekeeping',
    items: [
      ['Toilet roll', 'guest_supplies', 'bale', 'roll', '48', '400', '100', '0', '0'],
      ['Shower gel (30ml)', 'guest_supplies', 'carton', 'bottle', '100', '600', '150', '0', '0'],
      ['Bath soap (bar)', 'guest_supplies', 'carton', 'bar', '144', '600', '150', '0', '0'],
      ['Bleach (1L)', 'cleaning', 'carton', 'bottle', '12', '48', '12', '0', '0'],
      ['Air freshener', 'cleaning', 'carton', 'can', '24', '48', '12', '0', '0'],
      ['LED bulb (9W)', 'engineering', 'carton', 'bulb', '50', '100', '20', '0', '0'],
    ],
  },
  {
    name: 'Fuel store',
    kind: 'fuel',
    items: [['Diesel', 'fuel', 'drum', 'litre', '200', '4000', '1000', '0', '0']],
  },
]

// The opening values per category, for the check below and the demo test.
export function demoOpeningValue(category: StockCategory): string {
  const values = STORES.flatMap((store) =>
    store.items.filter((row) => row[1] === category).map((row) => stockValue(row[7], row[8])),
  )
  return toAmount(values.reduce((sum, v) => sum.plus(v), dec('0')))
}

export async function seedStores(tx: Tx, context: StoresSeedContext): Promise<string[]> {
  const { musa } = context
  if (demoOpeningValue('food') !== '2400000.00' || demoOpeningValue('beverage') !== '3100000.00') {
    throw new Error('The demo stores must add up to Kora Hospitality Ltd’s stock opening balances')
  }
  const itemIds = new Map<string, string>()
  const storeIds = new Map<string, string>()
  for (const store of STORES) {
    const made = await createStore(db(tx), musa, {
      propertyId: context.vi,
      name: store.name,
      kind: store.kind,
    })
    storeIds.set(store.name, made.id)
    for (const row of store.items) {
      const [name, category, purchaseUnit, issueUnit, perPurchase, par, reorder, qty, cost] = row
      let itemId = itemIds.get(name)
      if (!itemId) {
        const item = await createItem(db(tx), musa, {
          name,
          category,
          purchaseUnit,
          issueUnit,
          perPurchase: Number(perPurchase).toFixed(3),
        })
        itemId = item.id
        itemIds.set(name, itemId)
      }
      const added = await addItem(db(tx), musa, {
        storeId: made.id,
        itemId,
        par: Number(par).toFixed(3),
        reorder: Number(reorder).toFixed(3),
      })
      if (qty === '0') continue
      const line = added.lines.find((l) => l.itemId === itemId)
      if (!line) throw new Error(`The demo couldn't stock ${name}`)
      await writeOpening(tx, musa, {
        storeItemId: line.storeItemId,
        quantity: Number(qty).toFixed(3),
        unitCost: Number(cost).toFixed(4),
        idempotencyKey: newId(),
        atGoLive: true,
      })
    }
  }
  const countOf = async (storeName: string, counted: Record<string, string>) => {
    const storeId = storeIds.get(storeName) ?? ''
    const detail = await storeDetail(db(tx), musa, storeId)
    return submitCount(
      db(tx),
      musa,
      {
        storeId,
        lines: Object.entries(counted).map(([name, value]) => {
          const line = detail.lines.find((l) => l.name === name)
          if (!line) throw new Error(`The demo can't count ${name}`)
          return { storeItemId: line.storeItemId, counted: Number(value).toFixed(3) }
        }),
        pin: context.musaPin,
        idempotencyKey: newId(),
      },
      (inner, countId, approverMemberId, idempotencyKey) =>
        requestApproval(
          inner as unknown as Database,
          musa,
          { kind: 'stock_count', count: { countId }, approverMemberId, idempotencyKey },
          null,
        ),
    )
  }
  // Within the ₦50,000.00 limit: posted at once. Tilapia ends at its reorder level (12 kg).
  const kitchen = await countOf('Kitchen store', {
    'Tilapia (whole)': '12',
    'Chicken (whole)': '59',
    Eggs: '20',
  })
  if (kitchen.status !== 'posted') throw new Error('The demo kitchen count should post')
  // Above the limit: two bottles of Hennessy short, waiting for Tunde.
  const bar = await countOf('Bar store', {
    'Hennessy VS (bottle)': '16',
    'Heineken (bottle)': '238',
    'Star lager (bottle)': '240',
  })
  if (bar.status !== 'pending_approval') throw new Error('The demo bar count should wait')
  return [
    'Stores (Musa, storekeeper): Victoria Island’s five stores; the kitchen store has tilapia at its reorder level, and its count is posted (₦13,100.00 short, within the limit)',
    `Approvals (Tunde): Musa’s bar store count, ₦85,600.00 short, waits for approval; Stores agrees with the ledger on 1310 and 1320 (Kunle)`,
  ]
}

// Kora Abuja's and Kora Port Harcourt's main stores: [item, opening quantity, unit cost]. The items
// are the group's, made with Victoria Island's stores; levels as Victoria Island's.
type Held = readonly [string, string, string]
export const HOTEL_STORES: Record<'abuja' | 'ph', readonly Held[]> = {
  abuja: [
    ['Rice (50kg bag)', '10', '78000'],
    ['Vegetable oil (25L)', '4', '55000'],
    ['Semovita (10kg)', '8', '12000'],
    ['Eggs', '12', '4500'],
    ['Star lager (bottle)', '480', '650'],
    ['Heineken (bottle)', '360', '800'],
    ['Hennessy VS (bottle)', '12', '42000'],
    ['Malt drink (can)', '480', '400'],
    ['Bottled water (75cl)', '250', '200'],
    ['Jameson (bottle)', '3', '18000'],
  ],
  ph: [
    ['Rice (50kg bag)', '12', '78000'],
    ['Vegetable oil (25L)', '4', '55000'],
    ['Semovita (10kg)', '6', '12000'],
    ['Eggs', '16', '4500'],
    ['Star lager (bottle)', '600', '650'],
    ['Heineken (bottle)', '480', '800'],
    ['Guinness stout (bottle)', '240', '750'],
    ['Hennessy VS (bottle)', '12', '42000'],
    ['Malt drink (can)', '480', '400'],
    ['Bottled water (75cl)', '250', '200'],
  ],
}

const rowOf = (name: string) => {
  const row = STORES.flatMap((store) => store.items).find((r) => r[0] === name)
  if (!row) throw new Error(`The demo has no ${name}`)
  return row
}

// The opening values per hotel and category, for the check below and the demo test.
export function hotelOpeningValue(hotel: 'abuja' | 'ph', category: StockCategory): string {
  const values = HOTEL_STORES[hotel]
    .filter(([name]) => rowOf(name)[1] === category)
    .map(([, qty, cost]) => stockValue(qty, cost))
  return toAmount(values.reduce((sum, v) => sum.plus(v), dec('0')))
}

const EXPECTED = {
  abuja: { food: '1150000.00', beverage: '1400000.00' },
  ph: { food: '1300000.00', beverage: '1700000.00' },
} as const

// After Victoria Island's stores (its items) and the trial balances. A hotel with a store already is
// left as it is (the once script on a database that has them). Returns the stores made.
export async function seedHotelStores(
  tx: Tx,
  context: { hotels: Record<'abuja' | 'ph', string>; owner: Access },
): Promise<number> {
  let made = 0
  for (const hotel of ['abuja', 'ph'] as const) {
    for (const category of ['food', 'beverage'] as const) {
      if (hotelOpeningValue(hotel, category) !== EXPECTED[hotel][category]) {
        throw new Error(`The demo's ${hotel} stores must add up to its stock opening balances`)
      }
    }
    const propertyId = context.hotels[hotel]
    const [has] = await tx
      .select({ id: stores.id })
      .from(stores)
      .where(eq(stores.propertyId, propertyId))
      .limit(1)
    if (has) continue
    const store = await createStore(db(tx), context.owner, {
      propertyId,
      name: 'Main store',
      kind: 'main',
    })
    made += 1
    const names = HOTEL_STORES[hotel].map(([name]) => name)
    const items = await tx
      .select({ id: stockItems.id, name: stockItems.name })
      .from(stockItems)
      .where(
        and(
          eq(stockItems.organizationId, context.owner.organizationId),
          inArray(stockItems.name, names),
          isNull(stockItems.archivedAt),
        ),
      )
    for (const [name, qty, cost] of HOTEL_STORES[hotel]) {
      const item = items.find((i) => i.name === name)
      if (!item) throw new Error(`The demo needs the item ${name}`)
      const row = rowOf(name)
      const added = await addItem(db(tx), context.owner, {
        storeId: store.id,
        itemId: item.id,
        par: Number(row[5]).toFixed(3),
        reorder: Number(row[6]).toFixed(3),
      })
      const line = added.lines.find((l) => l.itemId === item.id)
      if (!line) throw new Error(`The demo couldn't stock ${name}`)
      await writeOpening(tx, context.owner, {
        storeItemId: line.storeItemId,
        quantity: Number(qty).toFixed(3),
        unitCost: Number(cost).toFixed(4),
        idempotencyKey: newId(),
        atGoLive: true,
      })
    }
  }
  return made
}
