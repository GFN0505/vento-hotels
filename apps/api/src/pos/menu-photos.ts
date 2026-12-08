// An item's photo on the guests' menu (brick 2c, spec: docs/specs/stage-3-menu-photos.md), stored as
// the booking site stores its photos: the device resizes it first (at most 800px), the server checks
// its own bytes (never its name or declared type), and it is kept under a random public name. Add,
// replace and remove are audited as pos_item.photo_changed; a replaced or removed photo's row and file
// are deleted after the change commits. Never shown on the POS tablet.
import { randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  MENU_PHOTO_INVALID,
  MENU_PHOTO_MAX_BYTES,
  MENU_PHOTO_MAX_SIDE,
  type MenuItem,
  type RemoveItemPhotoInput,
  removeItemPhotoInputSchema,
  type SetItemPhotoInput,
  setItemPhotoInputSchema,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { posItemPhotos, posItems } from '../db/schema/pos.ts'
import { logger } from '../observability/log.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { type BookingHotel, holdBookingHotel, type Tx } from '../reservations/context.ts'
import { type ImageInfo, inspectImage } from '../storage/image.ts'
import type { Access } from '../tenancy/access.ts'
import { storageOff } from '../tenancy/errors.ts'
import { requireSetup } from './context.ts'
import { lockItem, viewOf } from './menu.ts'

type Deps = { db: Database; storage?: StorageProvider | undefined }

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const

const wrongFile = () =>
  new ORPCError('BAD_REQUEST', { message: MENU_PHOTO_INVALID, data: { code: 'PHOTO_INVALID' } })

// A photo, an image by its own bytes, small enough for a guest's phone on weak 3G. One whose size
// can't be read (some WebP files) is refused: its size is the point of the check.
function checkedImage(bytes: Uint8Array): ImageInfo {
  if (bytes.byteLength === 0 || bytes.byteLength > MENU_PHOTO_MAX_BYTES) throw wrongFile()
  const image = inspectImage(bytes)
  if (!image) throw wrongFile()
  if (image.width === null || image.height === null) throw wrongFile()
  if (Math.max(image.width, image.height) > MENU_PHOTO_MAX_SIDE) throw wrongFile()
  return image
}

export async function setItemPhoto(
  deps: Deps,
  access: Access,
  input: SetItemPhotoInput,
): Promise<MenuItem> {
  requireSetup(access)
  const ask = setItemPhotoInputSchema.parse(input)
  const storage = deps.storage
  if (!storage) throw storageOff()
  const bytes = Uint8Array.from(Buffer.from(ask.data, 'base64'))
  const image = checkedImage(bytes)
  const name = `${randomBytes(12).toString('base64url')}.${EXTENSIONS[image.type]}`
  const storageKey = `pos-menu/${access.organizationId}/${ask.propertyId}/${name}`
  // Written before the transaction: storage is outside the database. If the item isn't this
  // group's and hotel's, or the save fails, the file is taken away again below.
  await storage.put(storageKey, bytes, image.type)
  let saved: { item: MenuItem; old: OldPhoto }
  try {
    saved = await deps.db.transaction(async (tx) => {
      const hotel = await holdBookingHotel(tx, access, ask.propertyId)
      const row = await lockItem(tx, access, hotel, ask.id)
      await tx.insert(posItemPhotos).values({
        organizationId: access.organizationId,
        propertyId: hotel.id,
        name,
        storageKey,
        contentType: image.type,
      })
      const old = await placePhoto(tx, access, hotel, row, name)
      return { item: await viewOf(tx, row.id), old }
    })
  } catch (error) {
    // Nothing points at the file now: take it away again (a failed clean-up is only a stray file).
    await storage.delete(storageKey).catch(() => undefined)
    throw error
  }
  await deleteFile(deps.storage, saved.old)
  return saved.item
}

// Off the guests' menu. No photo already: nothing changes and nothing is recorded.
export async function removeItemPhoto(
  deps: Deps,
  access: Access,
  input: RemoveItemPhotoInput,
): Promise<MenuItem> {
  requireSetup(access)
  const ask = removeItemPhotoInputSchema.parse(input)
  const saved = await deps.db.transaction(async (tx) => {
    const hotel = await holdBookingHotel(tx, access, ask.propertyId)
    const row = await lockItem(tx, access, hotel, ask.id)
    const old = row.photo ? await placePhoto(tx, access, hotel, row, null) : null
    return { item: await viewOf(tx, row.id), old }
  })
  await deleteFile(deps.storage, saved.old)
  return saved.item
}

type OldPhoto = { storageKey: string } | null

// Points the item at its new photo (or none), records it, and deletes the old photo's row in the
// same transaction; its file goes after commit.
async function placePhoto(
  tx: Tx,
  access: Access,
  hotel: BookingHotel,
  row: { id: string; name: string; photo: string | null },
  photo: string | null,
): Promise<OldPhoto> {
  await tx.update(posItems).set({ photo, updatedAt: new Date() }).where(eq(posItems.id, row.id))
  await recordAudit(tx, access, {
    action: 'pos_item.photo_changed',
    entityType: 'pos_item',
    entityId: row.id,
    propertyId: hotel.id,
    businessDate: hotel.businessDate,
    before: { name: row.name, photo: row.photo },
    after: { name: row.name, photo },
  })
  if (!row.photo) return null
  const [old] = await tx
    .delete(posItemPhotos)
    .where(
      and(
        eq(posItemPhotos.organizationId, access.organizationId),
        eq(posItemPhotos.propertyId, hotel.id),
        eq(posItemPhotos.name, row.photo),
      ),
    )
    .returning({ storageKey: posItemPhotos.storageKey })
  return old ?? null
}

// Best effort: the photo is already off the menu and its address answers 404 without its row, so a
// file left behind is only a stray file.
async function deleteFile(storage: StorageProvider | undefined, old: OldPhoto) {
  if (!old || !storage) return
  await storage.delete(old.storageKey).catch((error: unknown) => {
    logger.warn({ err: error }, 'Old menu photo not deleted')
  })
}
