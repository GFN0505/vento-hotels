// What every whole-hotel tool shares (brick 1e, spec: "More lookups"): the gate (the group's module
// switch and the person's read permission for it), the cap on lists, and the link to a page. The
// tools give counts, money and staff names only: never a guest's name, phone, email or ID, nor any
// text staff typed (reasons, notes, titles).

import { ORPCError } from '@orpc/server'
import {
  ASK_VENTO_RULES,
  type AskVentoLink,
  type AskVentoPage,
  type Feature,
  type Permission,
} from '@vento/shared'
import { type Access, can } from '../../tenancy/access.ts'
import { type Scope, ScopeProblem } from '../scope.ts'

export const LIST_CAP = 10

type Gate = { area: string; feature: Feature; readers: readonly Permission[] }

// Module off: "You don't have <area> in Vento"; no read permission: "You don't have access to …".
export function gate(access: Access, { area, feature, readers }: Gate): void {
  if (!access.features.includes(feature)) throw new ScopeProblem(`You don't have ${area} in Vento.`)
  if (!readers.some((key) => can(access, key))) {
    throw new ScopeProblem(`You don't have access to ${area}.`)
  }
}

export const allows = (access: Access, readers: readonly Permission[]) =>
  readers.some((key) => can(access, key))

// The first 10 (already in order) and how many more there are.
export function capped<T>(items: readonly T[]): { items: T[]; more: number } {
  return { items: items.slice(0, LIST_CAP), more: Math.max(0, items.length - LIST_CAP) }
}

export function linkTo(
  label: string,
  to: AskVentoPage,
  scope: Pick<Scope, 'propertyId' | 'name'>,
  search: Record<string, string> = {},
): AskVentoLink {
  return {
    label: `${label}, ${scope.propertyId ? scope.name : 'All hotels'}`,
    to,
    search,
    propertyId: scope.propertyId,
  }
}

// Per-hotel pages (they ask to pick a hotel under All hotels). One hotel in view: that hotel. All
// hotels: the hotels that have what the answer is about (`withItems`, hotel ids), up to three,
// never simply the first hotel; none when no hotel has any. Without `withItems`, every hotel in
// scope has some (rooms and prices).
export function hotelLink(
  label: string,
  to: AskVentoPage,
  scope: Scope,
  search: Record<string, string> = {},
  withItems?: readonly string[],
): AskVentoLink[] {
  const named = withItems ? new Set(withItems) : null
  const hotels = scope.propertyId
    ? scope.hotels.filter((h) => h.id === scope.propertyId)
    : scope.hotels.filter((h) => !named || named.has(h.id))
  return hotels
    .slice(0, ASK_VENTO_RULES.maxLinks)
    .map((h) => ({ label: `${label}, ${h.name}`, to, search, propertyId: h.id }))
}

// Whole days between two calendar dates (b after a).
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export const hoursSince = (at: Date, now: Date) =>
  Math.max(0, Math.round((now.getTime() - at.getTime()) / 3_600_000))

// All hotels can mean many hotels: run per-hotel reads 4 at a time, so one question never holds
// more of the pool than a page does. Results keep the order of the items.
export async function inBatches<T, R>(
  items: readonly T[],
  run: (item: T) => Promise<R>,
  size = 4,
): Promise<R[]> {
  const out: R[] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(...(await Promise.all(items.slice(i, i + size).map(run))))
  }
  return out
}

// The ids of the hotels in scope with these names (for hotelLink's `withItems`).
export const idsNamed = (scope: Scope, names: readonly string[]) =>
  scope.hotels.filter((h) => names.includes(h.name)).map((h) => h.id)

// A page's own guard (reused, never copied): its refusal becomes "You don't have access to …".
export function guard(access: Access, area: string, check: (access: Access) => void): void {
  if (!passes(access, check)) throw new ScopeProblem(`You don't have access to ${area}.`)
}

// The same guard as a yes or no, for a tool that answers part by part.
export function passes(access: Access, check: (access: Access) => void): boolean {
  try {
    check(access)
    return true
  } catch (error) {
    if (error instanceof ORPCError) return false
    throw error
  }
}
