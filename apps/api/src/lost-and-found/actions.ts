// Managing a found item (spec: docs/specs/stage-2-lost-and-found.md, rules 6–7): Guest contacted,
// Move, Returned and Dispose, for people with lost_found.manage on their own sign-in, online only.
// Each runs in one transaction that locks the item first, refuses a closed one (LOST_ITEM_CLOSED)
// and writes its audit event with before and after. Dispose only when due, or at any time for ID
// documents (then only Destroyed), never by the person who logged it. An item with ID documents
// that is returned or destroyed loses its photo from storage in the same transaction (NDPA: the
// audit event keeps that it existed).
import { ORPCError } from '@orpc/server'
import {
  contactedLostItemInputSchema,
  disposalsFor,
  disposeLostItemInputSchema,
  type LostItemDetail,
  lostItemIdInputSchema,
  lostItemNumber,
  moveLostItemInputSchema,
  returnLostItemInputSchema,
  WORK_ORDER_PHOTO_LINK_SECONDS,
} from '@vento/shared'
import { eq } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { lostItems } from '../db/schema/lost-and-found.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { holdBookingHotel, type Tx } from '../reservations/context.ts'
import type { Access } from '../tenancy/access.ts'
import {
  canLog,
  canManage,
  findItem,
  idDocumentsDestroyed,
  itemClosed,
  itemNotFound,
  type LostItemRow,
  lockItem,
  MANAGE_ONLY,
  notDue,
  ownItem,
  requireManage,
  requireRead,
  storageOff,
} from './context.ts'
import { keptWords, lostItemDetail } from './read.ts'

type Deps = {
  db: Pick<Database, 'transaction' | 'select'>
  privateStorage?: StorageProvider | undefined
}

const snapshot = (row: LostItemRow) => ({
  number: lostItemNumber(row.number),
  status: row.status,
  storage: row.storage,
  contacted: row.contactedAt !== null,
})

// The change, its audit event (the hotel's business date, before and after) and the detail after.
async function change(
  tx: Tx,
  access: Access,
  row: LostItemRow,
  action: string,
  set: (businessDate: string) => Partial<typeof lostItems.$inferInsert>,
  extra: Record<string, unknown> = {},
): Promise<LostItemDetail> {
  const hotel = await holdBookingHotel(tx, access, row.propertyId)
  const [updated] = await tx
    .update(lostItems)
    .set({ ...set(hotel.businessDate), updatedAt: new Date() })
    .where(eq(lostItems.id, row.id))
    .returning()
  if (!updated) throw itemNotFound()
  await recordAudit(tx, access, {
    action,
    entityType: 'lost_item',
    entityId: row.id,
    propertyId: row.propertyId,
    businessDate: hotel.businessDate,
    before: snapshot(row),
    after: { ...snapshot(updated), roomId: row.roomId, stayId: row.stayId, ...extra },
  })
  return lostItemDetail(tx, access, updated)
}

async function openItem(tx: Tx, access: Access, id: string) {
  const row = await lockItem(tx, access, id)
  if (row.status !== 'stored') throw itemClosed(row)
  return row
}

// ID documents are never kept (rule 7): their photo goes once the item leaves the hotel's hands.
// Deleted inside the transaction, so a storage failure leaves the item stored and the photo with
// it, and the person tries again.
async function dropIdPhoto(deps: Deps, row: LostItemRow) {
  if (!row.idDocuments || !row.photoKey) return {}
  if (!deps.privateStorage) throw storageOff()
  await deps.privateStorage.delete(row.photoKey)
  return {
    photoKey: null,
    photoContentType: null,
    photoBytes: null,
    photoDeletedAt: new Date(),
  }
}

export async function contactedLostItem(
  db: Deps['db'],
  access: Access,
  input: z.input<typeof contactedLostItemInputSchema>,
): Promise<LostItemDetail> {
  requireManage(access)
  const ask = contactedLostItemInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await openItem(tx, access, ask.id)
    return change(
      tx,
      access,
      row,
      'lost_item.contacted',
      () => ({ contactedAt: new Date(), contactedByName: access.userName, contactNote: ask.note }),
      { contactNote: ask.note },
    )
  })
}

export async function moveLostItem(
  db: Deps['db'],
  access: Access,
  input: z.input<typeof moveLostItemInputSchema>,
): Promise<LostItemDetail> {
  requireManage(access)
  const ask = moveLostItemInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const row = await openItem(tx, access, ask.id)
    // Already there: nothing changes, nothing is recorded.
    if (row.storage === ask.storage) return lostItemDetail(tx, access, row)
    return change(tx, access, row, 'lost_item.moved', () => ({ storage: ask.storage }))
  })
}

export async function returnLostItem(
  deps: Deps,
  access: Access,
  input: z.input<typeof returnLostItemInputSchema>,
): Promise<LostItemDetail> {
  requireManage(access)
  const ask = returnLostItemInputSchema.parse(input)
  return deps.db.transaction(async (tx) => {
    const row = await openItem(tx, access, ask.id)
    const photo = await dropIdPhoto(deps, row)
    return change(
      tx,
      access,
      row,
      'lost_item.returned',
      (businessDate) => ({
        status: 'returned',
        closedAt: new Date(),
        closedBusinessDate: businessDate,
        closedByMemberId: access.memberId,
        closedByName: access.userName,
        returnedTo: ask.returnedTo,
        closeNote: ask.note,
        ...photo,
      }),
      { returnedTo: ask.returnedTo, closeNote: ask.note, photoDeleted: 'photoKey' in photo },
    )
  })
}

export async function disposeLostItem(
  deps: Deps,
  access: Access,
  input: z.input<typeof disposeLostItemInputSchema>,
): Promise<LostItemDetail> {
  requireManage(access)
  const ask = disposeLostItemInputSchema.parse(input)
  return deps.db.transaction(async (tx) => {
    const row = await openItem(tx, access, ask.id)
    if (row.foundByMemberId === access.memberId) throw ownItem()
    if (row.idDocuments && ask.how !== 'destroyed') throw idDocumentsDestroyed()
    const hotel = await holdBookingHotel(tx, access, row.propertyId)
    if (!disposalsFor(row, hotel.businessDate).includes(ask.how)) throw notDue(keptWords(row))
    const photo = await dropIdPhoto(deps, row)
    return change(
      tx,
      access,
      row,
      'lost_item.disposed',
      (businessDate) => ({
        status: 'disposed',
        closedAt: new Date(),
        closedBusinessDate: businessDate,
        closedByMemberId: access.memberId,
        closedByName: access.userName,
        disposal: ask.how,
        closeNote: ask.note,
        ...photo,
      }),
      { disposal: ask.how, closeNote: ask.note, photoDeleted: 'photoKey' in photo },
    )
  })
}

// The photo: a 60-second link for people who manage items, or the person who logged it.
export async function lostItemPhoto(
  deps: { db: Database; privateStorage?: StorageProvider | undefined },
  access: Access,
  input: z.input<typeof lostItemIdInputSchema>,
  resHeaders?: Headers,
) {
  requireRead(access)
  const ask = lostItemIdInputSchema.parse(input)
  const row = await findItem(deps.db, access, ask.id)
  const logger = row.foundByMemberId === access.memberId && canLog(access)
  if (!canManage(access) && !logger) {
    throw new ORPCError('FORBIDDEN', { message: MANAGE_ONLY, data: { code: 'FORBIDDEN' } })
  }
  if (!row.photoKey || !row.photoContentType) throw itemNotFound()
  if (!deps.privateStorage) throw storageOff()
  const url = await deps.privateStorage.signedDownload(
    row.photoKey,
    WORK_ORDER_PHOTO_LINK_SECONDS,
    {
      contentType: row.photoContentType,
      disposition: 'inline',
    },
  )
  resHeaders?.set('cache-control', 'no-store')
  return {
    url,
    contentType: row.photoContentType,
    expiresInSeconds: WORK_ORDER_PHOTO_LINK_SECONDS,
  }
}
