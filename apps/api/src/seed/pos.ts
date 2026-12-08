// Outlets, tables and menus in the demo (Stage 3 brick 1, stage-3-plan.md "Demo-world items",
// stage-3-outlets-and-menus.md "Seed"): Kora Victoria Island's Calabash restaurant (closes 23:00,
// 16 tables: main hall 1–10, terrace 11–14, private room 15–16) and Pool bar (closes at midnight,
// tables 1–8 and Bar 1–4) and Room service (brick 6b: no tables, closes 23:30, a few dishes and
// drinks at their own prices); stations KITCHEN-1, GRILL-1 and BAR-2; and the waiter walkthrough's
// menu at all-in prices (plan ⚑ 1), set up by Femi Adeyemi through the real services so each is
// audited. Star lager is ₦4,000 at Calabash and ₦3,500 at the Pool bar. Calabash's menu is on guests'
// phones at a random link (brick 2b). A hotel that already has outlets is left as it is.
import type { MenuTaxCategory, ModifierRule, TableShape } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import { posOutlets } from '../db/schema/pos.ts'
import { devices } from '../db/schema/tenancy.ts'
import { setGuestMenu } from '../pos/guest-menu.ts'
import { saveCategory, saveItem } from '../pos/menu.ts'
import { saveOutlet, saveStation, saveTable } from '../pos/outlets.ts'
import type { Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'

// Calabash's menu on guests' phones (brick 2b): the link is random, so the seed prints it.
const guestMenuTryIt = (slug: string | null) =>
  slug
    ? [
        `Menu on guests' phones: open http://localhost:5180/m/${slug} on your phone or in a private window (no sign-in): Calabash restaurant's menu with all-in prices, Grilled tilapia's options, and photos of Grilled tilapia, Jollof rice with chicken and Goat meat pepper soup. As Femi, open Suya platter in Restaurant & bar › Menu and Add photo: it shows on the guest menu within a minute, never on the tablets. As Femi Adeyemi (password), switch Asun's Available off in Restaurant & bar › Menu and it leaves the guest menu within a minute. Outlets and tables › Menu on guests' phones: turn the Pool bar's on, Copy link, Print QR (one card per table), and New link for Calabash (the old link stops working)`,
      ]
    : []

export const POS_TRY_IT = [
  "Menu: as Femi Adeyemi (password), Restaurant & bar › Menu lists Calabash and Pool bar prices, all-in: Star lager ₦4,000 at Calabash and ₦3,500 at the Pool bar, Hennessy VS at the Pool bar only. Open Grilled tilapia: its Side (Fried plantain +₦3,000) and Preparation (Extra pepper, No onions) groups. Switch Asun's Available off (it shows under 86'd) and Bring back; every change is in the audit log",
  "Take orders: register this browser as a Restaurant & bar tablet at Kora Victoria Island (as Adaeze, Settings › Devices; the seed's POS-VI-03, POS-VI-04 at Calabash and POS-VI-05 at the Pool bar are on the list), then, signed in as Femi Adeyemi (password) on it, open Restaurant & bar and choose Calabash restaurant as its outlet. Lock it and sign in as Emeka Nwosu (PIN 1586): tap table 4, 3 covers, add Jollof rice with chicken ×2, Suya platter, Goat meat pepper soup, Star lager ×3 and Asun (₦74,000), then Send. Table 12: Grilled tilapia with Fried plantain is ₦27,000. Go offline (DevTools › Network) and keep ordering: it syncs when you're back. Without a tablet, Emeka can sign in with his password and pick the outlet",
  'Room service: on the same tablet (Emeka, PIN 1586), Switch outlet › Room service lists the open room-service orders instead of tables. New order, type room 308 (it reads Room 308 · Ms Ebere Nnamdi · in house; a room with no guest, e.g. 305, is refused), add Goat meat pepper soup (₦12,000 here, ₦11,000 at Calabash) and a Chapman, Send: the kitchen ticket reads Room service · Room 308. Bill, then Post to room: room 308 is already filled in',
  "Outlets and tables: as Femi Adeyemi (password), Restaurant & bar › Outlets and tables shows Calabash (closes 23:00) with its 16 tables in Main hall, Terrace and Private room, the Pool bar (closes at midnight) with its pool deck tables and Bar 1–4, and the stations KITCHEN-1, GRILL-1 and BAR-2. Add a table, or change one's seats",
]

type Table = { name: string; area: string; seats: number; shape: TableShape }

const range = (from: number, to: number, area: string, seats: (n: number) => number) =>
  Array.from({ length: to - from + 1 }, (_, i): Table => {
    const n = from + i
    const size = seats(n)
    return {
      name: String(n),
      area,
      seats: size,
      shape: size <= 2 ? 'round' : size >= 6 ? 'rectangle' : 'square',
    }
  })

// 2–6 seats each: twos by the window, fours in the middle, sixes for families and the private room.
const CALABASH_TABLES: Table[] = [
  ...range(1, 10, 'Main hall', (n) => (n <= 2 ? 2 : n >= 9 ? 6 : 4)),
  ...range(11, 14, 'Terrace', (n) => (n === 12 ? 2 : 4)),
  ...range(15, 16, 'Private room', () => 6),
]
const POOL_TABLES: Table[] = [
  ...range(1, 8, 'Pool deck', (n) => (n <= 4 ? 2 : 4)),
  ...['Bar 1', 'Bar 2', 'Bar 3', 'Bar 4'].map(
    (name): Table => ({ name, area: 'Bar', seats: 1, shape: 'round' }),
  ),
]

const CATEGORIES = ['Mains', 'Soups', 'Grills', 'Drinks', 'Spirits'] as const
type Category = (typeof CATEGORIES)[number]
type Station = 'KITCHEN-1' | 'GRILL-1' | 'BAR-2'
type Group = { name: string; rule: ModifierRule; options: { name: string; price: string }[] }
type Item = {
  name: string
  category: Category
  station: Station
  taxCategory: MenuTaxCategory
  calabash?: string
  pool?: string
  // Room service's own price (brick 6b), a little above the restaurant's.
  room?: string
  groups?: Group[]
}

// The walkthrough's prices (waiter-dinner-service.md), all-in.
const ITEMS: Item[] = [
  {
    name: 'Grilled tilapia',
    category: 'Mains',
    station: 'KITCHEN-1',
    taxCategory: 'food',
    calabash: '24000',
    groups: [
      { name: 'Side', rule: 'one_optional', options: [{ name: 'Fried plantain', price: '3000' }] },
      {
        name: 'Preparation',
        rule: 'any',
        options: [
          { name: 'Extra pepper', price: '0' },
          { name: 'No onions', price: '0' },
        ],
      },
    ],
  },
  {
    name: 'Jollof rice with chicken',
    category: 'Mains',
    station: 'KITCHEN-1',
    taxCategory: 'food',
    calabash: '14000',
    room: '15000',
  },
  {
    name: 'Goat meat pepper soup',
    category: 'Soups',
    station: 'KITCHEN-1',
    taxCategory: 'food',
    calabash: '11000',
    room: '12000',
  },
  {
    name: 'Suya platter',
    category: 'Grills',
    station: 'GRILL-1',
    taxCategory: 'food',
    calabash: '13000',
  },
  {
    name: 'Asun',
    category: 'Grills',
    station: 'GRILL-1',
    taxCategory: 'food',
    calabash: '10000',
    pool: '10000',
  },
  {
    name: 'Chapman',
    category: 'Drinks',
    station: 'BAR-2',
    taxCategory: 'beverage',
    calabash: '6000',
    pool: '6000',
    room: '6500',
  },
  {
    name: 'Star lager',
    category: 'Drinks',
    station: 'BAR-2',
    taxCategory: 'beverage',
    calabash: '4000',
    pool: '3500',
    room: '4500',
  },
  {
    name: 'Hennessy VS',
    category: 'Spirits',
    station: 'BAR-2',
    taxCategory: 'beverage',
    pool: '18000',
  },
]

export async function seedPos(
  tx: Tx,
  context: { organizationId: string; vi: string; femi: Access },
): Promise<string[]> {
  const [existing] = await tx
    .select({ id: posOutlets.id })
    .from(posOutlets)
    .where(
      and(
        eq(posOutlets.organizationId, context.organizationId),
        eq(posOutlets.propertyId, context.vi),
      ),
    )
    .limit(1)
  if (existing) {
    const [calabash] = await tx
      .select({ slug: posOutlets.guestMenuSlug })
      .from(posOutlets)
      .where(
        and(
          eq(posOutlets.organizationId, context.organizationId),
          eq(posOutlets.propertyId, context.vi),
          eq(posOutlets.guestMenuOn, true),
        ),
      )
      .limit(1)
    return [...POS_TRY_IT, ...guestMenuTryIt(calabash?.slug ?? null)]
  }
  const propertyId = context.vi
  const by = context.femi
  const calabash = await saveOutlet(tx, by, {
    propertyId,
    name: 'Calabash restaurant',
    kind: 'restaurant',
    closesAt: '23:00',
  })
  const pool = await saveOutlet(tx, by, {
    propertyId,
    name: 'Pool bar',
    kind: 'bar',
    closesAt: '00:00',
  })
  // Phone orders from the rooms (brick 6b): no tables, the kitchen's last order at 23:30.
  const roomService = await saveOutlet(tx, by, {
    propertyId,
    name: 'Room service',
    kind: 'room_service',
    closesAt: '23:30',
  })
  for (const [outletId, tables] of [
    [calabash.id, CALABASH_TABLES],
    [pool.id, POOL_TABLES],
  ] as const) {
    for (const table of tables) await saveTable(tx, by, { propertyId, outletId, ...table })
  }
  const stations: Record<Station, string> = {
    'KITCHEN-1': (
      await saveStation(tx, by, {
        propertyId,
        name: 'KITCHEN-1',
        outletIds: [calabash.id, roomService.id],
      })
    ).id,
    'GRILL-1': (
      await saveStation(tx, by, {
        propertyId,
        name: 'GRILL-1',
        outletIds: [calabash.id, pool.id, roomService.id],
      })
    ).id,
    'BAR-2': (
      await saveStation(tx, by, {
        propertyId,
        name: 'BAR-2',
        outletIds: [calabash.id, pool.id, roomService.id],
      })
    ).id,
  }
  const categories = {} as Record<Category, string>
  for (const name of CATEGORIES)
    categories[name] = (await saveCategory(tx, by, { propertyId, name })).id
  for (const item of ITEMS) {
    await saveItem(tx, by, {
      propertyId,
      name: item.name,
      categoryId: categories[item.category],
      stationId: stations[item.station],
      taxCategory: item.taxCategory,
      prices: [
        ...(item.calabash ? [{ outletId: calabash.id, price: item.calabash }] : []),
        ...(item.pool ? [{ outletId: pool.id, price: item.pool }] : []),
        ...(item.room ? [{ outletId: roomService.id, price: item.room }] : []),
      ],
      groups: item.groups ?? [],
    })
  }
  // The tablets open at their outlets (stage-3-take-orders.md "Demo seed").
  const homes = [
    ['POS-VI-03', calabash],
    ['POS-VI-04', calabash],
    ['POS-VI-05', pool],
  ] as const
  const tablets = await tx
    .select({ id: devices.id, name: devices.name })
    .from(devices)
    .where(
      and(
        eq(devices.organizationId, context.organizationId),
        eq(devices.propertyId, propertyId),
        inArray(
          devices.name,
          homes.map(([name]) => name),
        ),
      ),
    )
  for (const [name, outlet] of homes) {
    const tablet = tablets.find((row) => row.name === name)
    if (!tablet) continue
    await tx.update(devices).set({ homeOutletId: outlet.id }).where(eq(devices.id, tablet.id))
    await recordAudit(tx, by, {
      action: 'pos_device.outlet_set',
      entityType: 'device',
      entityId: tablet.id,
      propertyId,
      before: { homeOutletId: null },
      after: { homeOutletId: outlet.id, outlet: outlet.name, device: name },
    })
  }
  // Calabash's menu is on guests' phones; the Pool bar's stays off (stage-3-qr-menu.md "Demo seed").
  const shown = await setGuestMenu(tx, by, { propertyId, outletId: calabash.id, on: true })
  return [...POS_TRY_IT, ...guestMenuTryIt(shown.guestMenu.slug)]
}
