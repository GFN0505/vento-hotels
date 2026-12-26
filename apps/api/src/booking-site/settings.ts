// Rates & channels › Booking site (spec: docs/specs/stage-4-booking-site.md): the switch, the link,
// the page's words and contact, the cover photo, each room type's photo and two lines, and which
// plans sell on the site. The Edit rates and restrictions row (rates.edit, a personal sign-in),
// behind booking_engine; every change is audited. Another group's or another hotel's ids answer
// "not found".
import { randomBytes } from 'node:crypto'
import { ORPCError } from '@orpc/server'
import {
  type BookingSiteSettings,
  bankAccountLabel,
  type FirstSitePhotoInput,
  formatPhone,
  RESERVED_SITE_SLUGS,
  type RemoveSitePhotoInput,
  type SaveBookingSite,
  type SaveBookingSiteInput,
  type SetPlanOnSiteInput,
  type SetSitePaymentInput,
  SITE_PHOTO_MAX_BYTES,
  SITE_RESERVE_RULES,
  SITE_ROOM_PHOTOS_MAX,
  type SitePhotoInput,
  saveBookingSiteInputSchema,
  setPlanOnSiteInputSchema,
  setSitePaymentInputSchema,
  sitePhotoInputSchema,
  TRANSFER_HOLD_RULES,
  transferAccountLine,
} from '@vento/shared'
import { and, asc, eq, inArray, isNull, like, sql } from 'drizzle-orm'
import { type AuditEvent, recordAudit, recordAuditMany } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { isUniqueViolation } from '../db/errors.ts'
import { bookingSitePhotos, bookingSiteRoomTypes, bookingSites } from '../db/schema/booking-site.ts'
import { bankAccounts } from '../db/schema/finance.ts'
import { paymentProviderConnections } from '../db/schema/paystack.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { roomTypes } from '../db/schema/rooms.ts'
import { properties } from '../db/schema/tenancy.ts'
import { notifyOwners } from '../finance/bank-accounts.ts'
import { loadHotel } from '../finance/context.ts'
import { taxesNotSetUp } from '../finance/errors.ts'
import { methodSettings } from '../finance/payment-methods.ts'
import { taxesSetUp } from '../finance/taxes.ts'
import { paystackOn } from '../paystack/switch.ts'
import type { EmailProvider } from '../providers/email.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { EDIT_ONLY } from '../rates/context.ts'
import type { Tx } from '../reservations/context.ts'
import { inspectImage } from '../storage/image.ts'
import { type Access, propertyScope, requireFeature, requirePermission } from '../tenancy/access.ts'
import { hotelArchived, hotelNotFound, storageOff } from '../tenancy/errors.ts'
import { NO_TRANSFER_ACCOUNT, transferAccountFor } from '../transfer-holds/context.ts'
import { photoUrl } from './access.ts'
import { companyConnection, connectionProblem } from './pay.ts'

type Reader = Pick<Database, 'select'>
type Deps = { db: Database; storage?: StorageProvider | undefined }
type PaymentDeps = { db: Database; email: EmailProvider; webOrigin: string }

export function requireSiteSettings(access: Access): void {
  requireFeature(access, 'front_desk')
  requireFeature(access, 'booking_engine')
  requirePermission(access, 'rates.edit', EDIT_ONLY)
}

const slugTaken = () =>
  new ORPCError('CONFLICT', {
    message: 'That link is taken. Try another.',
    data: { code: 'SLUG_TAKEN', field: 'slug' },
  })
const notFound = (what: string) =>
  new ORPCError('NOT_FOUND', { message: `We couldn't find ${what}` })

type HotelRow = Pick<
  typeof properties.$inferSelect,
  | 'id'
  | 'name'
  | 'businessDate'
  | 'checkInTime'
  | 'checkOutTime'
  | 'archivedAt'
  | 'entityId'
  | 'liveSince'
>

async function hotelOf(db: Reader, access: Access, propertyId: string, lock?: Tx) {
  const query = (lock ?? db)
    .select({
      id: properties.id,
      name: properties.name,
      businessDate: properties.businessDate,
      checkInTime: properties.checkInTime,
      checkOutTime: properties.checkOutTime,
      archivedAt: properties.archivedAt,
      entityId: properties.entityId,
      liveSince: properties.liveSince,
    })
    .from(properties)
    .where(and(eq(properties.id, propertyId), propertyScope(access)))
  const [row] = lock ? await query.for('share') : await query
  if (!row) throw hotelNotFound()
  if (row.archivedAt) throw hotelArchived()
  return row
}

// "Kora Victoria Island" → "kora-victoria-island", then -2, -3… if another hotel has it.
export function slugFrom(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  const padded = base.length >= 3 ? base : `${base}-hotel`.replace(/^-/, '')
  return (RESERVED_SITE_SLUGS as readonly string[]).includes(padded) ? `${padded}-hotel` : padded
}

async function freeSlug(db: Reader, name: string): Promise<string> {
  const base = slugFrom(name)
  const rows = await db
    .select({ slug: bookingSites.slug })
    .from(bookingSites)
    .where(like(bookingSites.slug, `${base}%`))
  const taken = new Set(rows.map((row) => row.slug))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

async function siteRow(db: Reader, access: Access, propertyId: string) {
  const [row] = await db
    .select()
    .from(bookingSites)
    .where(
      and(
        eq(bookingSites.organizationId, access.organizationId),
        eq(bookingSites.propertyId, propertyId),
      ),
    )
  return row
}

// The hotel's row, made (off, with a suggested link) the first time anything is saved.
async function ensureSite(tx: Tx, access: Access, hotel: HotelRow) {
  const existing = await siteRow(tx, access, hotel.id)
  if (existing) return existing
  const [row] = await tx
    .insert(bookingSites)
    .values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      slug: await freeSlug(tx, hotel.name),
    })
    .returning()
  if (!row) throw new Error('booking site not saved')
  return row
}

async function readSettings(
  db: Reader,
  access: Access,
  hotel: HotelRow,
): Promise<BookingSiteSettings> {
  const scope = and(
    eq(roomTypes.organizationId, access.organizationId),
    eq(roomTypes.propertyId, hotel.id),
  )
  const [site, types, texts, plans, connection] = await Promise.all([
    siteRow(db, access, hotel.id),
    db
      .select({ id: roomTypes.id, name: roomTypes.name })
      .from(roomTypes)
      .where(and(scope, isNull(roomTypes.archivedAt)))
      .orderBy(asc(roomTypes.sortOrder), asc(roomTypes.name)),
    db
      .select()
      .from(bookingSiteRoomTypes)
      .where(
        and(
          eq(bookingSiteRoomTypes.organizationId, access.organizationId),
          eq(bookingSiteRoomTypes.propertyId, hotel.id),
        ),
      ),
    db
      .select({
        id: ratePlans.id,
        name: ratePlans.name,
        code: ratePlans.code,
        bookableBy: ratePlans.bookableBy,
        onSite: ratePlans.onBookingSite,
      })
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.organizationId, access.organizationId),
          eq(ratePlans.propertyId, hotel.id),
          isNull(ratePlans.archivedAt),
        ),
      )
      .orderBy(asc(ratePlans.sortOrder), asc(ratePlans.name)),
    companyConnection(db, access.organizationId, hotel.entityId),
  ])
  const transfer = await transferView(db, access, hotel, site)
  const taxed = await taxesSetUp(db, { organizationId: access.organizationId, id: hotel.id })
  const textOf = new Map(texts.map((row) => [row.roomTypeId, row]))
  return {
    propertyId: hotel.id,
    hotelName: hotel.name,
    on: site?.on ?? false,
    slug: site?.slug ?? (await freeSlug(db, hotel.name)),
    cancellationText: site?.cancellationText ?? '',
    phone: site?.phone ? formatPhone(site.phone) : null,
    whatsapp: site?.whatsapp ? formatPhone(site.whatsapp) : null,
    checkInTime: hotel.checkInTime.slice(0, 5),
    checkOutTime: hotel.checkOutTime.slice(0, 5),
    coverPhotoUrl: photoUrl(site?.coverPhoto),
    payment: site?.payment ?? 'hotel',
    depositRule: site?.depositRule ?? null,
    depositPercent: site?.depositPercent ? String(Number(site.depositPercent)) : null,
    paystackBlocked: connectionProblem(connection, hotel),
    transfer,
    paystackOff: !paystackOn(),
    taxesSetUp: taxed,
    reserve: {
      freeReserve: site?.freeReserve ?? true,
      releaseAt: site?.releaseAt.slice(0, 5) ?? SITE_RESERVE_RULES.defaultReleaseAt,
      guaranteeFreeHours: site?.guaranteeFreeHours ?? SITE_RESERVE_RULES.defaultFreeHours,
      guaranteeDates: site?.guaranteeDates ?? [],
    },
    roomTypes: types.map((type) => ({
      roomTypeId: type.id,
      name: type.name,
      description: textOf.get(type.id)?.description ?? '',
      photos: (textOf.get(type.id)?.photos ?? []).map((name) => ({
        name,
        url: photoUrl(name) ?? '',
      })),
    })),
    plans: plans.map((plan) => ({
      ratePlanId: plan.id,
      name: plan.name,
      code: plan.code,
      corporateOnly: plan.bookableBy === 'corporate_only',
      onSite: plan.onSite && plan.bookableBy === 'anyone',
    })),
  }
}

const accountLabel = (a: { bankName: string; accountNumber: string; accountName: string }) =>
  transferAccountLine(a)

// Decision 0055: whether the site may ask for a transfer, to which account, held how long.
async function transferView(
  db: Reader,
  access: Access,
  hotel: HotelRow,
  site: typeof bookingSites.$inferSelect | undefined,
): Promise<BookingSiteSettings['transfer']> {
  const where = {
    organizationId: access.organizationId,
    propertyId: hotel.id,
    entityId: hotel.entityId,
  }
  const [accounts, settings, shown] = await Promise.all([
    db
      .select({
        id: bankAccounts.id,
        bankName: bankAccounts.bankName,
        accountNumber: bankAccounts.accountNumber,
        accountName: bankAccounts.accountName,
      })
      .from(bankAccounts)
      .where(
        and(
          eq(bankAccounts.organizationId, access.organizationId),
          eq(bankAccounts.entityId, hotel.entityId),
          eq(bankAccounts.currency, 'NGN'),
          isNull(bankAccounts.archivedAt),
        ),
      )
      .orderBy(asc(bankAccounts.bankName), asc(bankAccounts.accountNumber)),
    methodSettings(db, hotel.id),
    transferAccountFor(db, where, site?.transferAccountId ?? null),
  ])
  const guestTransfer = settings.bank_transfer.guestTransferAccountId
  return {
    on: site?.transferOn ?? false,
    accountId: site?.transferAccountId ?? null,
    holdMinutes: site?.transferHoldMinutes ?? TRANSFER_HOLD_RULES.defaultHoldMinutes,
    accounts: accounts.map((a) => ({
      id: a.id,
      label: accountLabel(a),
      guestTransfer: a.id === guestTransfer,
    })),
    shown: shown ? accountLabel(shown) : null,
    blocked: shown ? null : NO_TRANSFER_ACCOUNT,
  }
}

export async function getBookingSite(
  db: Database,
  access: Access,
  input: { propertyId: string },
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  return readSettings(db, access, await hotelOf(db, access, input.propertyId))
}

const siteFacts = (row: typeof bookingSites.$inferSelect) => ({
  on: row.on,
  slug: row.slug,
  cancellationText: row.cancellationText,
  phone: row.phone,
  whatsapp: row.whatsapp,
})

export async function saveBookingSite(
  db: Database,
  access: Access,
  input: SaveBookingSiteInput | SaveBookingSite,
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  const ask = saveBookingSiteInputSchema.parse(input)
  try {
    return await db.transaction(async (tx) => {
      const hotel = await hotelOf(tx, access, ask.propertyId, tx)
      const before = await ensureSite(tx, access, hotel)
      // Never switched on without taxes: no night would have a price. One already on can still be
      // edited, or switched off.
      if (ask.on && !before.on) {
        const ready = await taxesSetUp(tx, { organizationId: access.organizationId, id: hotel.id })
        if (!ready) throw taxesNotSetUp(hotel.name)
      }
      const [after] = await tx
        .update(bookingSites)
        .set({
          on: ask.on,
          slug: ask.slug,
          cancellationText: ask.cancellationText,
          phone: ask.phone ?? null,
          whatsapp: ask.whatsapp ?? null,
          updatedAt: new Date(),
        })
        .where(eq(bookingSites.id, before.id))
        .returning()
      if (!after) throw new Error('booking site not saved')
      const textChanges = await saveTexts(tx, access, hotel.id, ask.roomTypes)
      const changed =
        JSON.stringify(siteFacts(before)) !== JSON.stringify(siteFacts(after)) ||
        textChanges.length > 0
      if (changed) {
        await recordAudit(tx, access, {
          action: 'booking_site.settings_changed',
          entityType: 'booking_site',
          entityId: after.id,
          propertyId: hotel.id,
          businessDate: hotel.businessDate,
          before: { ...siteFacts(before), roomTypes: textChanges.map((c) => c.before) },
          after: { ...siteFacts(after), roomTypes: textChanges.map((c) => c.after) },
        })
      }
      return readSettings(tx, access, hotel)
    })
  } catch (error) {
    if (isUniqueViolation(error)) throw slugTaken()
    throw error
  }
}

// Each room type's two lines; only this hotel's active types, only what changed.
async function saveTexts(
  tx: Tx,
  access: Access,
  propertyId: string,
  asked: { roomTypeId: string; description: string }[],
) {
  if (asked.length === 0) return []
  const types = await tx
    .select({ id: roomTypes.id, name: roomTypes.name })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.organizationId, access.organizationId),
        eq(roomTypes.propertyId, propertyId),
        inArray(
          roomTypes.id,
          asked.map((a) => a.roomTypeId),
        ),
        isNull(roomTypes.archivedAt),
      ),
    )
  const nameOf = new Map(types.map((type) => [type.id, type.name]))
  if (nameOf.size !== new Set(asked.map((a) => a.roomTypeId)).size) {
    throw notFound('that room type')
  }
  const changes: { before: unknown; after: unknown }[] = []
  for (const ask of asked) {
    const row = await roomTypeRow(tx, access, propertyId, ask.roomTypeId)
    if (row.description === ask.description) continue
    await tx
      .update(bookingSiteRoomTypes)
      .set({ description: ask.description, updatedAt: new Date() })
      .where(eq(bookingSiteRoomTypes.id, row.id))
    const name = nameOf.get(ask.roomTypeId)
    changes.push({
      before: { roomType: name, description: row.description },
      after: { roomType: name, description: ask.description },
    })
  }
  return changes
}

async function roomTypeRow(tx: Tx, access: Access, propertyId: string, roomTypeId: string) {
  await tx
    .insert(bookingSiteRoomTypes)
    .values({ organizationId: access.organizationId, propertyId, roomTypeId })
    .onConflictDoNothing({ target: bookingSiteRoomTypes.roomTypeId })
  const [row] = await tx
    .select()
    .from(bookingSiteRoomTypes)
    .where(
      and(
        eq(bookingSiteRoomTypes.roomTypeId, roomTypeId),
        eq(bookingSiteRoomTypes.organizationId, access.organizationId),
        eq(bookingSiteRoomTypes.propertyId, propertyId),
      ),
    )
    .for('update')
  if (!row) throw notFound('that room type')
  return row
}

export async function setPlanOnSite(
  db: Database,
  access: Access,
  input: SetPlanOnSiteInput,
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  const ask = setPlanOnSiteInputSchema.parse(input)
  return db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, ask.propertyId, tx)
    const [plan] = await tx
      .select()
      .from(ratePlans)
      .where(
        and(
          eq(ratePlans.id, ask.ratePlanId),
          eq(ratePlans.organizationId, access.organizationId),
          eq(ratePlans.propertyId, hotel.id),
          isNull(ratePlans.archivedAt),
        ),
      )
      .for('update')
    if (!plan) throw notFound('that rate plan')
    if (ask.on && plan.bookableBy === 'corporate_only') {
      throw new ORPCError('BAD_REQUEST', {
        message: `${plan.name} is for linked accounts and agents, so it never sells on the booking site.`,
      })
    }
    if (plan.onBookingSite !== ask.on) {
      // Not a price or terms change: the plan's version stays (quotes made on it stay good).
      await tx
        .update(ratePlans)
        .set({ onBookingSite: ask.on, updatedAt: new Date() })
        .where(eq(ratePlans.id, plan.id))
      await recordAudit(tx, access, {
        action: 'rate_plan.booking_site_changed',
        entityType: 'rate_plan',
        entityId: plan.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { plan: plan.name, onBookingSite: plan.onBookingSite },
        after: { plan: plan.name, onBookingSite: ask.on },
      })
    }
    return readSettings(tx, access, hotel)
  })
}

const paymentFacts = (row: typeof bookingSites.$inferSelect) => ({
  payment: row.payment,
  depositRule: row.depositRule,
  depositPercent: row.depositPercent,
  transferOn: row.transferOn,
  transferAccountId: row.transferAccountId,
  transferHoldMinutes: row.transferHoldMinutes,
  freeReserve: row.freeReserve,
  releaseAt: row.releaseAt.slice(0, 5),
  guaranteeFreeHours: row.guaranteeFreeHours,
  guaranteeDates: row.guaranteeDates,
})

const transferNeeded = () =>
  new ORPCError('CONFLICT', {
    message: NO_TRANSFER_ACCOUNT,
    data: { code: 'TRANSFER_ACCOUNT_NEEDED', field: 'transferAccountId' },
  })

// Booking site › Payment (Stage 4 brick 2): Pay at the hotel, a deposit (the first night, or 10–100%
// of the stay) or full payment. Taking money needs the owning company's Paystack (live, or test on a
// hotel not yet live); the connection is held FOR SHARE so a disconnect waits for this.
export async function setSitePayment(
  deps: PaymentDeps,
  access: Access,
  input: SetSitePaymentInput,
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  const ask = setSitePaymentInputSchema.parse(input)
  const { db } = deps
  const saved = await db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, ask.propertyId, tx)
    const where = {
      organizationId: access.organizationId,
      propertyId: hotel.id,
      entityId: hotel.entityId,
    }
    // Decision 0055: the account guests would be shown must exist (a naira account of the
    // hotel's own company), whether or not transfers are on yet.
    const chosen = ask.transferAccountId ?? null
    const shown = await transferAccountFor(tx, where, chosen)
    if (chosen && !shown) throw transferNeeded()
    if (ask.transferOn && !shown) throw transferNeeded()
    if (ask.payment !== 'hotel') {
      const [connection] = await tx
        .select()
        .from(paymentProviderConnections)
        .where(
          and(
            eq(paymentProviderConnections.organizationId, access.organizationId),
            eq(paymentProviderConnections.entityId, hotel.entityId),
            eq(paymentProviderConnections.status, 'active'),
          ),
        )
        .for('share')
      const problem = connectionProblem(connection, hotel)
      // A deposit or full payment needs a way to take it: Paystack, or a transfer.
      if (problem && !ask.transferOn) {
        throw new ORPCError('CONFLICT', { message: problem, data: { code: 'PAYSTACK_NEEDED' } })
      }
    }
    const before = await ensureSite(tx, access, hotel)
    const shownBefore = await transferAccountFor(tx, where, before.transferAccountId)
    const deposit = ask.payment === 'deposit'
    const [after] = await tx
      .update(bookingSites)
      .set({
        payment: ask.payment,
        depositRule: deposit ? (ask.depositRule ?? 'first_night') : null,
        depositPercent:
          deposit && ask.depositRule === 'percent' ? String(ask.depositPercent ?? 0) : null,
        transferOn: ask.transferOn,
        transferAccountId: chosen,
        transferHoldMinutes: ask.transferHoldMinutes,
        freeReserve: ask.freeReserve,
        releaseAt: ask.releaseAt,
        guaranteeFreeHours: ask.guaranteeFreeHours,
        guaranteeDates: [...ask.guaranteeDates].sort((a, b) => a.from.localeCompare(b.from)),
        updatedAt: new Date(),
      })
      .where(eq(bookingSites.id, before.id))
      .returning()
    if (!after) throw new Error('booking site not saved')
    if (JSON.stringify(paymentFacts(before)) !== JSON.stringify(paymentFacts(after))) {
      await recordAudit(tx, access, {
        action: 'booking_site.payment_settings_changed',
        entityType: 'booking_site',
        entityId: after.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: paymentFacts(before),
        after: paymentFacts(after),
      })
    }
    // Which account guests are told to pay into, as they'd see it: a diverted account costs a day's
    // deposits, so on a live hotel it's an exception and the owners are emailed at once.
    const wasShown = before.transferOn ? (shownBefore?.id ?? null) : null
    const nowShown = after.transferOn ? (shown?.id ?? null) : null
    let notice: { before: string | null; after: string | null } | null = null
    if (wasShown !== nowShown) {
      const label = (a: typeof shown) => (a ? bankAccountLabel(a) : null)
      notice = {
        before: before.transferOn ? label(shownBefore) : null,
        after: after.transferOn ? label(shown) : null,
      }
      const live = hotel.liveSince !== null
      await recordAudit(tx, access, {
        action: 'booking_site.transfer_account_set',
        entityType: 'booking_site',
        entityId: after.id,
        propertyId: hotel.id,
        businessDate: hotel.businessDate,
        before: { accountId: wasShown, account: notice.before },
        after: {
          accountId: nowShown,
          account: notice.after,
          ...(live ? { liveProperty: true, exception: 'setup_changed' } : { liveProperty: false }),
        },
      })
      if (!live) notice = null
    }
    return { view: await readSettings(tx, access, hotel), notice }
  })
  if (saved.notice) {
    const hotel = await loadHotel(db, access, ask.propertyId)
    await notifyOwners(deps, access, [
      { hotel, ...saved.notice, reason: 'Booking site › Payment', path: '/rates/booking-site' },
    ])
  }
  return saved.view
}

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const

const wrongFile = () =>
  new ORPCError('BAD_REQUEST', {
    message: 'Use a JPEG, PNG or WebP photo up to 5 MB.',
    data: { code: 'PHOTO_INVALID' },
  })

// A photo, already resized by the browser, checked by its own bytes (never its name or declared
// type), stored under a random name and set on the cover or a room type. Old files stay: a page
// open on a phone keeps showing what it loaded.
export async function setSitePhoto(
  deps: Deps,
  access: Access,
  input: SitePhotoInput,
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  const ask = sitePhotoInputSchema.parse(input)
  const storage = deps.storage
  if (!storage) throw storageOff()
  const bytes = Uint8Array.from(Buffer.from(ask.data, 'base64'))
  if (bytes.byteLength === 0 || bytes.byteLength > SITE_PHOTO_MAX_BYTES) throw wrongFile()
  const image = inspectImage(bytes)
  if (!image) throw wrongFile()
  const hotel = await hotelOf(deps.db, access, ask.propertyId)
  const name = `${randomBytes(12).toString('base64url')}.${EXTENSIONS[image.type]}`
  const storageKey = `booking-site/${access.organizationId}/${hotel.id}/${name}`
  // Written before the transaction: storage is outside the database, and an unused file is harmless.
  await storage.put(storageKey, bytes, image.type)
  try {
    return await savePhoto(deps.db, access, { hotelId: hotel.id, name, storageKey, image, ask })
  } catch (error) {
    // Nothing points at the file now: take it away again (a failed clean-up is only a stray file).
    await storage.delete(storageKey).catch(() => undefined)
    throw error
  }
}

type PhotoToSave = {
  hotelId: string
  name: string
  storageKey: string
  image: NonNullable<ReturnType<typeof inspectImage>>
  ask: SitePhotoInput
}

async function savePhoto(
  db: Database,
  access: Access,
  { hotelId, name, storageKey, image, ask }: PhotoToSave,
): Promise<BookingSiteSettings> {
  const hotel = { id: hotelId }
  return db.transaction(async (tx) => {
    const locked = await hotelOf(tx, access, hotel.id, tx)
    await tx.insert(bookingSitePhotos).values({
      organizationId: access.organizationId,
      propertyId: hotel.id,
      name,
      storageKey,
      contentType: image.type,
    })
    const event = ask.roomTypeId
      ? await changePhotos(tx, access, locked, ask.roomTypeId, (now) => {
          if (now.length >= SITE_ROOM_PHOTOS_MAX) throw tooManyPhotos()
          return [...now, name]
        })
      : await placeCover(tx, access, locked, name)
    await recordAuditMany(tx, access, [event])
    return readSettings(tx, access, locked)
  })
}

const tooManyPhotos = () =>
  new ORPCError('CONFLICT', {
    message: `A room type has up to ${SITE_ROOM_PHOTOS_MAX} photos. Remove one first.`,
    data: { code: 'PHOTOS_FULL' },
  })

export async function removeSitePhoto(
  db: Database,
  access: Access,
  input: RemoveSitePhotoInput,
): Promise<BookingSiteSettings> {
  return saveChange(db, access, input.propertyId, (tx, hotel) =>
    input.roomTypeId
      ? changePhotos(tx, access, hotel, input.roomTypeId, (now) =>
          now.filter((name) => name !== input.photo),
        )
      : placeCover(tx, access, hotel, null),
  )
}

// Guests see this one first; the others keep their order.
export async function firstSitePhoto(
  db: Database,
  access: Access,
  input: FirstSitePhotoInput,
): Promise<BookingSiteSettings> {
  return saveChange(db, access, input.propertyId, (tx, hotel) =>
    changePhotos(tx, access, hotel, input.roomTypeId, (now) => {
      if (!now.includes(input.photo)) throw notFound('that photo')
      return [input.photo, ...now.filter((name) => name !== input.photo)]
    }),
  )
}

async function saveChange(
  db: Database,
  access: Access,
  propertyId: string,
  change: (tx: Tx, hotel: HotelRow) => Promise<AuditEvent>,
): Promise<BookingSiteSettings> {
  requireSiteSettings(access)
  return db.transaction(async (tx) => {
    const hotel = await hotelOf(tx, access, propertyId, tx)
    const event = await change(tx, hotel)
    if (JSON.stringify(event.before) !== JSON.stringify(event.after)) {
      await recordAuditMany(tx, access, [event])
    }
    return readSettings(tx, access, hotel)
  })
}

const photoEvent = (hotel: HotelRow, entityId: string) => ({
  action: 'booking_site.photo_changed' as const,
  entityType: 'booking_site' as const,
  entityId,
  propertyId: hotel.id,
  businessDate: hotel.businessDate,
})

async function placeCover(
  tx: Tx,
  access: Access,
  hotel: HotelRow,
  name: string | null,
): Promise<AuditEvent> {
  const site = await ensureSite(tx, access, hotel)
  await tx
    .update(bookingSites)
    .set({ coverPhoto: name, updatedAt: new Date() })
    .where(eq(bookingSites.id, site.id))
  return {
    ...photoEvent(hotel, site.id),
    before: { photo: 'cover', name: site.coverPhoto },
    after: { photo: 'cover', name },
  }
}

// A room type's photos, changed on its locked row: two uploads at once both land.
async function changePhotos(
  tx: Tx,
  access: Access,
  hotel: HotelRow,
  roomTypeId: string,
  change: (now: string[]) => string[],
): Promise<AuditEvent> {
  const [type] = await tx
    .select({ id: roomTypes.id, name: roomTypes.name })
    .from(roomTypes)
    .where(
      and(
        eq(roomTypes.id, roomTypeId),
        eq(roomTypes.organizationId, access.organizationId),
        eq(roomTypes.propertyId, hotel.id),
        isNull(roomTypes.archivedAt),
      ),
    )
  if (!type) throw notFound('that room type')
  const row = await roomTypeRow(tx, access, hotel.id, type.id)
  const photos = change(row.photos)
  await tx
    .update(bookingSiteRoomTypes)
    .set({ photos, updatedAt: new Date() })
    .where(eq(bookingSiteRoomTypes.id, row.id))
  return {
    ...photoEvent(hotel, row.id),
    before: { photo: type.name, photos: row.photos },
    after: { photo: type.name, photos },
  }
}
