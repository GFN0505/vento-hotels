// Menu on guests' phones (Stage 3 brick 2b, spec: docs/specs/stage-3-qr-menu.md). A view-only menu
// per outlet at /m/<slug>, read without signing in: the outlet and hotel names, categories in menu
// order, items that can be ordered now with their price at that outlet and their options. Nothing
// else leaves the server: no ids, cost, station, tax category or other outlets' prices. Amounts are
// decimal strings with the ₦ text made on the server, so the guest's page needs no money library.
import { z } from 'zod'
import { idSchema } from './ids.ts'
import { MODIFIER_RULES } from './pos.ts'

// 12 random bytes as base64url: 16 characters, 96 bits. Never the outlet's id.
export const GUEST_MENU_SLUG = /^[A-Za-z0-9_-]{16}$/
export const guestMenuSlugSchema = z.string().regex(GUEST_MENU_SLUG)

// The page's address on the web app's origin. Per-table cards use the same one for now; ordering
// from the table (the guest app, Stage 4) will give each table its own.
export const guestMenuPath = (slug: string) => `/m/${slug}`
// Where the page reads the menu (the API, same origin, decision 0019).
export const guestMenuApiPath = (slug: string) => `/api/guest-menu/${slug}`

export const setGuestMenuInputSchema = z.object({
  propertyId: idSchema,
  outletId: idSchema,
  on: z.boolean(),
})
export type SetGuestMenuInput = z.infer<typeof setGuestMenuInputSchema>

export const newGuestMenuLinkInputSchema = z.object({ propertyId: idSchema, outletId: idSchema })
export type NewGuestMenuLinkInput = z.infer<typeof newGuestMenuLinkInputSchema>

// The amount, and its words made on the server: "₦24,000" for an item, "+₦3,000" or "" (free) for
// an option.
const shownPrice = { price: z.string(), priceText: z.string() }

export const guestMenuOptionSchema = z.object({ name: z.string(), ...shownPrice })
export const guestMenuGroupSchema = z.object({
  name: z.string(),
  rule: z.enum(MODIFIER_RULES),
  options: z.array(guestMenuOptionSchema),
})
export const guestMenuItemSchema = z.object({
  name: z.string(),
  ...shownPrice,
  groups: z.array(guestMenuGroupSchema),
  // The dish's photo (brick 2c), or null: most dishes have none and look fine without.
  photo: z.string().nullable(),
})
export type GuestMenuItem = z.infer<typeof guestMenuItemSchema>

export const guestMenuSchema = z.object({
  hotel: z.string(),
  outlet: z.string(),
  kind: z.enum(['restaurant', 'bar']),
  // False: "Prices exclude service charge and taxes" at the top.
  pricesIncludeTaxes: z.boolean(),
  // In menu order; a category with nothing to order now is left out.
  categories: z.array(z.object({ name: z.string(), items: z.array(guestMenuItemSchema) })),
})
export type GuestMenu = z.infer<typeof guestMenuSchema>
