// Outlets, tables and menus (Stage 3 brick 1, spec: docs/specs/stage-3-outlets-and-menus.md). A
// hotel's outlets (restaurant or bar, closing time, price basis), their tables by area, the kitchen
// and bar stations, and one menu: items in ordered categories, each with a price at every outlet
// that sells it, modifier groups, one station, a tax category and an Available switch (plan ⚑ 1, ⚑ 2).
// Prices are all-in by default (an outlet can say its prices exclude taxes and service charge).
// Money is a decimal string; nothing here is a float.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { amountSchema, dec } from './money.ts'
import { pageQuerySchema, pageSchema } from './pagination.ts'
import { formatNaira } from './rates.ts'
import { taxRuleInForceSchema } from './taxes.ts'

// Room service (brick 6b, stage-3-room-service.md) has no tables: its orders are taken against a
// room with a guest in house.
export const OUTLET_KINDS = ['restaurant', 'bar', 'room_service'] as const
export type OutletKind = (typeof OUTLET_KINDS)[number]
export const OUTLET_KIND_LABELS: Record<OutletKind, string> = {
  restaurant: 'Restaurant',
  bar: 'Bar',
  room_service: 'Room service',
}
export const takesTables = (kind: OutletKind) => kind !== 'room_service'

// The tax categories a menu item can have (a subset of TAX_CATEGORIES): its taxes and department.
export const MENU_TAX_CATEGORIES = ['food', 'beverage', 'exempt'] as const
export type MenuTaxCategory = (typeof MENU_TAX_CATEGORIES)[number]
export const MENU_TAX_LABELS: Record<MenuTaxCategory, string> = {
  food: 'Food',
  beverage: 'Beverage',
  exempt: 'No tax',
}

export const TABLE_SHAPES = ['round', 'square', 'rectangle'] as const
export type TableShape = (typeof TABLE_SHAPES)[number]
export const TABLE_SHAPE_LABELS: Record<TableShape, string> = {
  round: 'Round',
  square: 'Square',
  rectangle: 'Rectangle',
}

// pick one, required (Side); pick one or none (Spice); pick any (Extra pepper, No onions).
export const MODIFIER_RULES = ['one_required', 'one_optional', 'any'] as const
export type ModifierRule = (typeof MODIFIER_RULES)[number]
export const MODIFIER_RULE_LABELS: Record<ModifierRule, string> = {
  one_required: 'Pick 1, required',
  one_optional: 'Pick 1',
  any: 'Pick any',
}

// Limits that keep one hotel's setup a screenful each.
export const POS_MAX_OUTLETS = 12
export const POS_MAX_TABLES = 120
export const POS_MAX_STATIONS = 12
export const POS_MAX_CATEGORIES = 40
export const POS_MAX_ITEMS = 600
export const POS_MAX_GROUPS = 6
export const POS_MAX_OPTIONS = 12

const named = (what: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min, `Give the ${what} a name.`)
    .max(max, `Keep the name under ${max} characters.`)

export const outletNameSchema = named('outlet', 2, 40)
export const tableNameSchema = named('table', 1, 12)
export const areaNameSchema = z
  .string()
  .trim()
  .min(2, 'Name the area, e.g. Terrace.')
  .max(30, 'Keep the area under 30 characters.')
// Stations are printed on tickets as written: KITCHEN-1, GRILL-1, BAR-2.
export const stationNameSchema = named('station', 2, 20).transform((value) => value.toUpperCase())
export const categoryNameSchema = named('category', 2, 30)
export const itemNameSchema = named('item', 2, 40)
export const modifierGroupNameSchema = named('group', 2, 30)
export const optionNameSchema = named('choice', 1, 30)

export const closesAtSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter the closing time as HH:MM, e.g. 23:00.')

export const menuPriceSchema = amountSchema.refine(
  (value) => dec(value).greaterThan(0) && dec(value).lessThanOrEqualTo('10000000'),
  'Enter a price above ₦0.',
)
export const optionPriceSchema = amountSchema.refine(
  (value) => dec(value).greaterThanOrEqualTo(0) && dec(value).lessThanOrEqualTo('1000000'),
  'Enter ₦0 or more.',
)

const unique = <T>(values: readonly T[]) => new Set(values).size === values.length
const lower = (value: string) => value.toLowerCase()

// Reads -------------------------------------------------------------------------------------------

export const posHotelInputSchema = z.object({ propertyId: idSchema })

export const outletSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(OUTLET_KINDS),
  closesAt: z.string(),
  pricesIncludeTaxes: z.boolean(),
  tables: z.number().int(),
  // Its areas in the order they were first used.
  areas: z.array(z.string()),
  // Menu on guests' phones (brick 2b, stage-3-qr-menu.md): off until the F&B manager turns it on.
  // The link's random slug is kept while it's off, so turning it back on revives printed cards.
  guestMenu: z.object({ on: z.boolean(), slug: z.string().nullable() }),
})
export type Outlet = z.infer<typeof outletSchema>

export const stationSchema = z.object({
  id: idSchema,
  name: z.string(),
  outletIds: z.array(idSchema),
})
export type Station = z.infer<typeof stationSchema>

export const categorySchema = z.object({ id: idSchema, name: z.string(), items: z.number().int() })
export type MenuCategory = z.infer<typeof categorySchema>

// The Menu page's frame: everything but the items, which are paginated.
export const posSetupSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string() }),
  canEdit: z.boolean(),
  outlets: z.array(outletSchema),
  stations: z.array(stationSchema),
  // In menu order.
  categories: z.array(categorySchema),
  items: z.number().int(),
  unavailable: z.number().int(),
})
export type PosSetup = z.infer<typeof posSetupSchema>

export const tableSchema = z.object({
  id: idSchema,
  area: z.string(),
  name: z.string(),
  seats: z.number().int(),
  shape: z.enum(TABLE_SHAPES),
})
export type PosTable = z.infer<typeof tableSchema>

export const tablesInputSchema = z.object({ propertyId: idSchema, outletId: idSchema })
export const tablesSchema = z.object({ outletId: idSchema, tables: z.array(tableSchema) })
export type PosTables = z.infer<typeof tablesSchema>

export const modifierOptionSchema = z.object({ id: idSchema, name: z.string(), price: z.string() })
export const modifierGroupSchema = z.object({
  id: idSchema,
  name: z.string(),
  rule: z.enum(MODIFIER_RULES),
  options: z.array(modifierOptionSchema),
})
export type ModifierGroup = z.infer<typeof modifierGroupSchema>

export const outletPriceSchema = z.object({ outletId: idSchema, price: z.string() })
export type OutletPrice = z.infer<typeof outletPriceSchema>

export const menuItemSchema = z.object({
  id: idSchema,
  name: z.string(),
  categoryId: idSchema,
  stationId: idSchema,
  taxCategory: z.enum(MENU_TAX_CATEGORIES),
  available: z.boolean(),
  archived: z.boolean(),
  prices: z.array(outletPriceSchema),
  groups: z.array(modifierGroupSchema),
  // Its photo's address, shown on the guests' menu only (brick 2c), never on the POS tablet.
  photoUrl: z.string().nullable(),
})
export type MenuItem = z.infer<typeof menuItemSchema>

export const ITEM_SHOWS = ['all', 'food', 'beverage', 'unavailable', 'archived'] as const
export type ItemShow = (typeof ITEM_SHOWS)[number]

export const itemsInputSchema = pageQuerySchema.extend({
  propertyId: idSchema,
  show: z.enum(ITEM_SHOWS).default('all'),
  search: z.string().trim().max(40).optional(),
})
export type ItemsInput = z.input<typeof itemsInputSchema>
export const itemsPageSchema = pageSchema(menuItemSchema)
export type ItemsPage = z.infer<typeof itemsPageSchema>

// What a POS device keeps for offline selling (decision 0009): the hotel's outlets with their
// tables, the stations, the categories in order and every live item. No guest data.
export const posMenuSchema = z.object({
  hotel: z.object({ id: idSchema, name: z.string() }),
  outlets: z.array(outletSchema.extend({ tables: z.array(tableSchema) })),
  stations: z.array(stationSchema),
  categories: z.array(z.object({ id: idSchema, name: z.string() })),
  // No photos: they are for the guests' menu, never the tablet (brick 2c).
  items: z.array(menuItemSchema.omit({ archived: true, photoUrl: true })),
  // The tax rules in force on the hotel's business date (test fixes D10), kept with the menu on the
  // tablet so the bill lists what its total includes before it prints, offline too. Null when the
  // hotel's taxes aren't set up: the bill then says only that taxes are included.
  taxRules: z.array(taxRuleInForceSchema).nullable().default(null),
  // The business date those rules are for: when the floor's business date moves on (night audit),
  // the tablet fetches the menu again so its bills use the new day's rules.
  taxRulesDate: z.string().nullable().default(null),
})
export type PosMenu = z.infer<typeof posMenuSchema>

// Writes ------------------------------------------------------------------------------------------

export const archiveInputSchema = z.object({ propertyId: idSchema, id: idSchema })
export type ArchiveInput = z.infer<typeof archiveInputSchema>

export const saveOutletInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema.optional(),
  name: outletNameSchema,
  kind: z.enum(OUTLET_KINDS),
  closesAt: closesAtSchema,
  pricesIncludeTaxes: z.boolean().default(true),
})
export type SaveOutletInput = z.input<typeof saveOutletInputSchema>

export const saveTableInputSchema = z.object({
  propertyId: idSchema,
  outletId: idSchema,
  id: idSchema.optional(),
  area: areaNameSchema,
  name: tableNameSchema,
  seats: z.number().int().min(1, 'At least 1 seat.').max(30, 'Up to 30 seats.'),
  shape: z.enum(TABLE_SHAPES),
})
export type SaveTableInput = z.input<typeof saveTableInputSchema>

export const saveStationInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema.optional(),
  name: stationNameSchema,
  outletIds: z
    .array(idSchema)
    .min(1, 'Pick the outlets it serves.')
    .refine(unique, 'Each outlet once.'),
})
export type SaveStationInput = z.input<typeof saveStationInputSchema>

export const saveCategoryInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema.optional(),
  name: categoryNameSchema,
})
export type SaveCategoryInput = z.input<typeof saveCategoryInputSchema>

export const moveCategoryInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema,
  direction: z.enum(['up', 'down']),
})

const optionInputSchema = z.object({
  id: idSchema.optional(),
  name: optionNameSchema,
  price: optionPriceSchema,
})
const groupInputSchema = z
  .object({
    id: idSchema.optional(),
    name: modifierGroupNameSchema,
    rule: z.enum(MODIFIER_RULES),
    options: z
      .array(optionInputSchema)
      .min(1, 'Add at least one choice.')
      .max(POS_MAX_OPTIONS, `Up to ${POS_MAX_OPTIONS} choices.`),
  })
  .refine((group) => unique(group.options.map((option) => lower(option.name))), {
    message: 'Each choice once.',
    path: ['options'],
  })

export const saveItemInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema.optional(),
  name: itemNameSchema,
  categoryId: idSchema,
  stationId: idSchema,
  taxCategory: z.enum(MENU_TAX_CATEGORIES),
  available: z.boolean().default(true),
  prices: z
    .array(z.object({ outletId: idSchema, price: menuPriceSchema }))
    .min(1, 'Give it a price at one outlet at least.')
    .refine((prices) => unique(prices.map((p) => p.outletId)), 'One price per outlet.'),
  groups: z
    .array(groupInputSchema)
    .max(POS_MAX_GROUPS, `Up to ${POS_MAX_GROUPS} modifier groups.`)
    .refine((groups) => unique(groups.map((group) => lower(group.name))), 'Each group once.')
    .default([]),
})
export type SaveItemInput = z.input<typeof saveItemInputSchema>

export const setAvailableInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema,
  available: z.boolean(),
})
export type SetAvailableInput = z.infer<typeof setAvailableInputSchema>

// An item's photo (brick 2c, spec: docs/specs/stage-3-menu-photos.md): resized on the device to at
// most 800px on its long side, so a guest on weak 3G loads it fast. Checked again on the server by
// its own bytes. Served at /api/guest-menu/photos/<name>: a random name, never an id.
export const MENU_PHOTO_MAX_BYTES = 1024 * 1024
export const MENU_PHOTO_MAX_SIDE = 800
export const MENU_PHOTO_NAME = /^[A-Za-z0-9_-]{16}\.(jpg|png|webp)$/
export const MENU_PHOTO_INVALID =
  'Use a JPEG, PNG or WebP photo, at most 800 pixels across and 1 MB.'
export const menuPhotoPath = (name: string) => `/api/guest-menu/photos/${name}`

export const setItemPhotoInputSchema = z.object({
  propertyId: idSchema,
  id: idSchema,
  // Base64, at most 1 MB decoded. Its type is read from its own bytes on the server.
  data: z
    .string()
    .max(Math.ceil((MENU_PHOTO_MAX_BYTES * 4) / 3) + 4, 'Photos can be up to 1 MB.')
    .regex(/^[A-Za-z0-9+/]*={0,2}$/, 'That isn’t a photo file.'),
})
export type SetItemPhotoInput = z.infer<typeof setItemPhotoInputSchema>

export const removeItemPhotoInputSchema = z.object({ propertyId: idSchema, id: idSchema })
export type RemoveItemPhotoInput = z.infer<typeof removeItemPhotoInputSchema>

// Words -------------------------------------------------------------------------------------------

// "₦24,000" in the menu table; "+₦3,000" or "₦0" (shown as nothing extra) on a choice.
export const menuPriceWords = (price: string) => formatNaira(price)
export const optionPriceWords = (price: string) =>
  dec(price).isZero() ? '' : `+${formatNaira(price)}`

// "Side · Pick 1, required" and "Fried plantain +₦3,000 · Yam chips +₦2,500 · No side".
export const groupTitle = (group: Pick<ModifierGroup, 'name' | 'rule'>) =>
  `${group.name} · ${MODIFIER_RULE_LABELS[group.rule]}`
export const groupChoices = (group: Pick<ModifierGroup, 'options'>) =>
  group.options
    .map((option) => [option.name, optionPriceWords(option.price)].filter(Boolean).join(' '))
    .join(' · ')

// The Modifiers column: "–", the one group's name, or "2 groups".
export const modifiersWords = (groups: readonly Pick<ModifierGroup, 'name'>[]) =>
  groups.length === 0
    ? '–'
    : groups.length === 1
      ? (groups[0]?.name ?? '–')
      : `${groups.length} groups`

// "prices incl. taxes" when every outlet is all-in, "prices excl. taxes" when none is.
export function priceBasisWords(outlets: readonly Pick<Outlet, 'pricesIncludeTaxes'>[]): string {
  const incl = outlets.filter((outlet) => outlet.pricesIncludeTaxes).length
  if (incl === outlets.length) return 'prices incl. taxes'
  if (incl === 0) return 'prices excl. taxes'
  return 'prices incl. or excl. taxes by outlet'
}

export const PRICE_BASIS_LABELS = {
  incl: 'Prices include taxes and service charge',
  excl: 'Taxes and service charge are added to the bill',
} as const

// "Kora Victoria Island · 2 outlets · 9 items · prices incl. taxes"
export function menuHeaderLine(setup: Pick<PosSetup, 'hotel' | 'outlets' | 'items'>): string {
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
  return [
    setup.hotel.name,
    plural(setup.outlets.length, 'outlet'),
    plural(setup.items, 'item'),
    ...(setup.outlets.length ? [priceBasisWords(setup.outlets)] : []),
  ].join(' · ')
}

// "06:30–23:00" is a later brick; Stage 3 stores when an outlet closes (brick 8 reads it).
export const closesWords = (closesAt: string) =>
  closesAt === '00:00' ? 'Closes at midnight' : `Closes ${closesAt}`
