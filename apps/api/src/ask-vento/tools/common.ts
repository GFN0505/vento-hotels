// What every whole-hotel tool shares (brick 1e, spec: "More lookups"): the gate (the group's module
// switch and the person's read permission for it), the cap on lists, and the link to a page. The
// tools give counts, money and staff names only: never a guest's name, phone, email or ID, nor any
// text staff typed (reasons, notes, titles).
import type { AskVentoLink, AskVentoPage, Feature, Permission } from '@vento/shared'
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

// Per-hotel pages: All hotels links the first hotel in scope, named.
export function hotelLink(
  label: string,
  to: AskVentoPage,
  scope: Scope,
  search: Record<string, string> = {},
): AskVentoLink[] {
  const hotel = scope.hotels[0]
  if (!hotel) return []
  return [{ label: `${label}, ${hotel.name}`, to, search, propertyId: hotel.id }]
}

// Whole days between two calendar dates (b after a).
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

export const hoursSince = (at: Date, now: Date) =>
  Math.max(0, Math.round((now.getTime() - at.getTime()) / 3_600_000))
