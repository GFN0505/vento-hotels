// The demo's dish photos (spec: docs/specs/stage-3-menu-photos.md, "Demo seed"): Grilled tilapia,
// Jollof rice with chicken and Goat meat pepper soup at Kora Victoria Island get a photo on the
// guests' menu, made the way the booking site's seed makes its photos (a drawn stand-in; the hotel
// adds its own). Only when there's storage; the files are written after the transaction.
import { randomBytes } from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import { posItemPhotos, posItems } from '../db/schema/pos.ts'
import type { StorageProvider } from '../providers/storage.ts'
import type { Tx } from '../reservations/context.ts'
import { pngFromPixels } from '../storage/png.ts'

type Rgb = [number, number, number]
export type MenuPhotoFile = { key: string; bytes: Uint8Array }

// The dish's colour on a white plate on a dark table.
const DISHES: Record<string, Rgb> = {
  'Grilled tilapia': [176, 120, 62],
  'Jollof rice with chicken': [214, 92, 40],
  'Goat meat pepper soup': [128, 52, 30],
}
const SIZE = 320

function plate(dish: Rgb): Uint8Array {
  const table: Rgb = [58, 42, 32]
  const rim: Rgb = [242, 238, 230]
  const centre = SIZE / 2
  return pngFromPixels(SIZE, SIZE, (x, y) => {
    const d = Math.hypot(x - centre, y - centre) / centre
    if (d > 0.92) return table
    if (d > 0.62) return rim
    // A little light from the top left, so it reads as food rather than a flat disc.
    const shade = 1.15 - ((x + y) / (2 * SIZE)) * 0.35
    return dish.map((c) => Math.min(255, Math.round(c * shade))) as Rgb
  })
}

export async function seedMenuPhotos(
  tx: Tx,
  context: { organizationId: string; vi: string; actor: Actor; withPhotos: boolean },
): Promise<MenuPhotoFile[]> {
  if (!context.withPhotos) return []
  const { organizationId, vi } = context
  const items = await tx
    .select({ id: posItems.id, name: posItems.name, photo: posItems.photo })
    .from(posItems)
    .where(
      and(
        eq(posItems.organizationId, organizationId),
        eq(posItems.propertyId, vi),
        inArray(posItems.name, Object.keys(DISHES)),
      ),
    )
  const files: MenuPhotoFile[] = []
  for (const item of items) {
    const colour = DISHES[item.name]
    if (!colour || item.photo) continue
    const name = `${randomBytes(12).toString('base64url')}.png`
    const key = `pos-menu/${organizationId}/${vi}/${name}`
    files.push({ key, bytes: plate(colour) })
    await tx.insert(posItemPhotos).values({
      organizationId,
      propertyId: vi,
      name,
      storageKey: key,
      contentType: 'image/png',
    })
    await tx.update(posItems).set({ photo: name }).where(eq(posItems.id, item.id))
    await recordAudit(tx, context.actor, {
      action: 'pos_item.photo_changed',
      entityType: 'pos_item',
      entityId: item.id,
      propertyId: vi,
      before: { name: item.name, photo: null },
      after: { name: item.name, photo: name },
    })
  }
  return files
}

export async function writeMenuPhotos(
  storage: StorageProvider | undefined,
  files: readonly MenuPhotoFile[],
): Promise<void> {
  if (!storage) return
  for (const file of files) await storage.put(file.key, file.bytes, 'image/png')
}
