// The demo world from docs/journeys/README.md: Kora Hotels Group, its three companies, four hotels
// (Kora Victoria Island with a placeholder logo when storage is given) and the people in the
// walkthroughs, each with a role, hotels, a sign-in and a staff PIN; room types and 382 rooms;
// rate plans (Kora Victoria Island's five with the Festive season, the others' three each);
// devices at Kora Victoria Island and Kora Ikeja GRA (none at Abuja or Port Harcourt, for the empty
// state); taxes, payment methods, bank accounts, POS terminals and 30 days of FX rates; about 430
// reservations at Kora Victoria Island and 20 at Kora Ikeja GRA; rooms assigned for the coming week,
// room statuses and rooms out of order (brick 7); guests in house with registrations and ID photos,
// a reversed check-in and the early check-ins of the day (brick 8); cash drawers and cashier shifts
// (brick 9); folios and payments (brick 10); bank statements and a terminal report imported and
// matched (brick 11); corporate accounts, invoice numbering and the city ledger (brick 12); a pending
// invite; and one permission change with its reason. Used for local development, browser tests and sales demos. Everything here is
// made up.
import { createHash, randomBytes } from 'node:crypto'
import { addDays, calendarDateIn, type DeviceKind, type MemberRole, newId } from '@vento/shared'
import { hashPassword } from 'better-auth/crypto'
import { eq } from 'drizzle-orm'
import { type Actor, recordAudit } from '../audit/record.ts'
import type { Database } from '../db/client.ts'
import { accounts, invitations, members, organizations, users } from '../db/schema/auth.ts'
import { lateCheckOutRules } from '../db/schema/front-desk.ts'
import { permissionOverrides } from '../db/schema/governance.ts'
import { matchingSettings } from '../db/schema/matching.ts'
import {
  devices,
  entities,
  invitationProperties,
  memberPins,
  memberProperties,
  properties,
} from '../db/schema/tenancy.ts'
import { makeOfflineKey } from '../devices/offline-key.ts'
import { switchFeature } from '../features/switches.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { demoEmailSender } from '../tenancy/email-sender.ts'
import { seedAllocationCreditNotes } from './allocation-credit-notes.ts'
import { seedAnalyticsHistory, seedForwardBookings } from './analytics.ts'
import { seedApprovals } from './approvals.ts'
import { seedAskVentoUsage } from './ask-vento-usage.ts'
import { seedBankReconciliation } from './bank-reconciliation.ts'
import { seedBookingAssistant } from './booking-assistant.ts'
import { seedBookingRules } from './booking-rules.ts'
import { seedBookingSite, writeSitePhotos } from './booking-site.ts'
import { seedCash } from './cash.ts'
import { seedChanges } from './changes.ts'
import { seedChannels } from './channels.ts'
import { receiveAcmeTransfer, seedCityLedgerStays } from './city-ledger.ts'
import { seedCorporate } from './corporate.ts'
import { seedEmployees } from './employees.ts'
import { seedFinance } from './finance.ts'
import { type PendingFile, seedFrontDesk, writeIdPhotos } from './front-desk.ts'
import { seedGroups } from './groups.ts'
import { holdConfirmations, seedGuestMessages } from './guest-messages.ts'
import { seedGuestProfiles } from './guest-profiles.ts'
import { seedHousekeeping } from './housekeeping.ts'
import { seedInstagramInbox } from './instagram-inbox.ts'
import { seedKitchen } from './kitchen.ts'
import { seedLeave } from './leave.ts'
import { seedLedger } from './ledger.ts'
import { seedLogo } from './logo.ts'
import { seedLostAndFound } from './lost-and-found.ts'
import { seedMaintenance } from './maintenance.ts'
import { seedMatching } from './matching.ts'
import { seedMenuPhotos, writeMenuPhotos } from './menu-photos.ts'
import { seedMinibar } from './minibar.ts'
import { seedLastNight } from './night-audit.ts'
import { seedOpenBill } from './open-bill.ts'
import { seedOpeningBills } from './opening-bills.ts'
import { seedOtaBookings } from './ota-bookings.ts'
import { seedPastFigures } from './past-figures.ts'
import { seedPayByTransfer } from './pay-by-transfer.ts'
import { seedPayrollRun } from './payroll-run.ts'
import { seedPaystack } from './paystack.ts'
import { seedPos } from './pos.ts'
import { seedPowerLog } from './power-log.ts'
import { seedPurchaseOrders, writeReceiptPhotos } from './purchase-orders.ts'
import { seedRates } from './rates.ts'
import { seedRequisitions } from './requisitions.ts'
import { accessFor, seedReservations } from './reservations.ts'
import { seedRoomChecks } from './room-checks.ts'
import { seedRooms } from './rooms.ts'
import { seedRosters } from './rosters.ts'
import { seedServiceCharge } from './service-charge.ts'
import { seedSitePayments } from './site-payments.ts'
import { seedStatementsReminders } from './statements-reminders.ts'
import { seedHotelStores, seedStores } from './stores.ts'
import { seedSuppliersBills } from './suppliers-bills.ts'
import { seedTapeChart } from './tape-chart.ts'
import { seedTaxReturns } from './tax-returns.ts'
import { seedTravelAgents } from './travel-agents.ts'
import { seedVoids } from './voids.ts'
import { seedWhatsAppInbox } from './whatsapp-inbox.ts'

// The demo hotels went live on Vento this many business days before the seed was loaded.
export const LIVE_DAYS_AGO = 10

type HotelKey = 'vi' | 'ikeja' | 'abuja' | 'ph'

type CompanyKey = 'hospitality' | 'abuja' | 'ph'

// The three companies from the designs (spec: stage-1-hotels-and-companies.md, "Demo seed").
const COMPANIES: Record<CompanyKey, { name: string; rcNumber: string; tin: string }> = {
  hospitality: { name: 'Kora Hospitality Ltd', rcNumber: 'RC 1184402', tin: '21847390-0001' },
  abuja: { name: 'Kora Hotels Abuja Ltd', rcNumber: 'RC 1290517', tin: '22910455-0001' },
  ph: { name: 'Kora PH Ltd', rcNumber: 'RC 1377281', tin: '23308817-0001' },
}

// Kora Ikeja GRA has no street, so completing a hotel's address can be tried on it.
const HOTELS: Record<
  HotelKey,
  {
    name: string
    // Booking prefixes from the reservations spec (Open question 5).
    prefix: string
    company: CompanyKey
    street: string | null
    area: string
    lga: string
    state: string
    rooms: number
  }
> = {
  vi: {
    name: 'Kora Victoria Island',
    prefix: 'VI',
    company: 'hospitality',
    street: 'Plot 1412 Ahmadu Bello Way',
    area: 'Victoria Island',
    lga: 'Eti-Osa',
    state: 'Lagos',
    rooms: 120,
  },
  ikeja: {
    name: 'Kora Ikeja GRA',
    prefix: 'IKJ',
    company: 'hospitality',
    street: null,
    area: 'Ikeja GRA',
    lga: 'Ikeja',
    state: 'Lagos',
    rooms: 86,
  },
  abuja: {
    name: 'Kora Abuja',
    prefix: 'ABJ',
    company: 'abuja',
    street: 'Plot 12 Aminu Kano Crescent',
    area: 'Wuse 2',
    lga: 'Abuja Municipal',
    state: 'FCT (Abuja)',
    rooms: 104,
  },
  ph: {
    name: 'Kora Port Harcourt',
    prefix: 'PH',
    company: 'ph',
    street: '15 Tombia Street',
    area: 'GRA Phase 2',
    lga: 'Obio-Akpor',
    state: 'Rivers',
    rooms: 72,
  },
}

// Who's who (docs/journeys/README.md). `hotels: 'all'` sees the whole group.
const PEOPLE: {
  name: string
  email: string
  role: MemberRole
  hotels: 'all' | HotelKey[]
  pin: string
}[] = [
  { name: 'Adaeze Okafor', email: 'adaeze', role: 'owner', hotels: 'all', pin: '8391' },
  { name: 'Tunde Bello', email: 'tunde', role: 'general_manager', hotels: ['vi'], pin: '5072' },
  { name: 'Chiamaka Eze', email: 'chiamaka', role: 'front_desk', hotels: ['vi'], pin: '2948' },
  { name: 'Ibrahim Musa', email: 'ibrahim', role: 'front_desk', hotels: ['vi'], pin: '6153' },
  { name: 'Blessing Udo', email: 'blessing', role: 'room_attendant', hotels: ['vi'], pin: '3807' },
  // A second room attendant (Stage 2 brick 2), with no rooms this morning.
  { name: 'Peter Eko', email: 'peter', role: 'room_attendant', hotels: ['vi'], pin: '6038' },
  {
    name: 'Grace Akpan',
    email: 'grace',
    role: 'housekeeping_supervisor',
    hotels: ['vi'],
    pin: '4719',
  },
  // Maintenance at Kora Victoria Island (Stage 2 brick 7): works the work orders board.
  { name: 'Sani Bello', email: 'sani', role: 'maintenance', hotels: ['vi'], pin: '5938' },
  { name: 'Emeka Nwosu', email: 'emeka', role: 'waiter', hotels: ['vi'], pin: '1586' },
  { name: 'Halima Yusuf', email: 'halima', role: 'cashier', hotels: ['vi'], pin: '9264' },
  { name: 'Femi Adeyemi', email: 'femi', role: 'fnb_manager', hotels: ['vi'], pin: '7430' },
  { name: 'Kunle Ade', email: 'kunle', role: 'finance', hotels: 'all', pin: '2671' },
  // The storekeeper at Kora Victoria Island (Stage 5 brick 9): sets up and counts the stores.
  { name: 'Musa Danladi', email: 'musa', role: 'storekeeper', hotels: ['vi'], pin: '3164' },
  // The member with 2 of 4 hotels: a hotel switch without All hotels.
  {
    name: 'Sade Bakare',
    email: 'sade',
    role: 'revenue_manager',
    hotels: ['vi', 'ikeja'],
    pin: '6294',
  },
  // Front desk at Kora Ikeja GRA, on FD-IKJ-01 (brick 8), so check-in can be tried at a second hotel.
  { name: 'Ifeoma Nnadi', email: 'ifeoma', role: 'front_desk', hotels: ['ikeja'], pin: '4826' },
  // The group's HR member (Stage 5 brick 12): keeps the employee records for every hotel.
  { name: 'Yetunde Ogunleye', email: 'yetunde', role: 'hr', hotels: 'all', pin: '5814' },
  // The group admin (Stage 5 role homes): runs the setup for every hotel; Home shows Setup health.
  { name: 'Tolani Bankole', email: 'tolani', role: 'group_admin', hotels: 'all', pin: '7152' },
]

const DEVICES: { name: string; kind: DeviceKind; hotel: HotelKey }[] = [
  { name: 'FD-VI-01', kind: 'front_desk', hotel: 'vi' },
  { name: 'POS-VI-03', kind: 'pos', hotel: 'vi' },
  // Stage 3 brick 2: Calabash's cashier station and the Pool bar tablet (homes set in seed/pos.ts).
  { name: 'POS-VI-04', kind: 'pos', hotel: 'vi' },
  { name: 'POS-VI-05', kind: 'pos', hotel: 'vi' },
  // Stage 3 brick 3: the kitchen display at the pass for KITCHEN-1 and GRILL-1 (seed/kitchen.ts).
  { name: 'KDS-VI-01', kind: 'kitchen_display', hotel: 'vi' },
  { name: 'HK-VI-07', kind: 'housekeeping', hotel: 'vi' },
  // Stage 5 brick 14: the phone at the staff entrance where staff clock in (seed/rosters.ts).
  { name: 'HR-VI-01', kind: 'housekeeping', hotel: 'vi' },
  { name: 'FD-IKJ-01', kind: 'front_desk', hotel: 'ikeja' },
]

export type SeedOptions = {
  password: string
  // Where the placeholder logo goes. Without storage the demo has no logo, and nothing else changes.
  storage?: StorageProvider | undefined
  // The private bucket for the demo guests' placeholder ID photos (brick 8). Without it the photos'
  // rows exist but their files don't.
  privateStorage?: StorageProvider | undefined
  // Tests use their own slug and email domain so they never collide with a seeded dev database.
  slug?: string
  emailDomain?: string
  // Analytics' history and bookings to come (stage-6-analytics.md, "Demo seed"): on for `pnpm
  // db:seed`, so the owner's demo is rich; off for tests that don't need it, whose many seeds would
  // each pay several seconds for it. Off, only dates with activity are closed, as before brick 1.
  analyticsHistory?: boolean
  // A month of Ask Vento questions for the Vento admin's usage page. Default: the development demo
  // only, since a browser test's owner expects her own Ask Vento history to start empty.
  askVentoHistory?: boolean
}

export type SeedResult =
  | {
      status: 'seeded'
      organizationId: string
      people: { name: string; email: string; role: MemberRole; pin: string }[]
      // Bookings to try today, with their numbers (brick 6).
      tryToday: string[]
      // The seed's business date D (the statement file to upload is dated from it).
      businessDate: string
    }
  | { status: 'exists'; organizationId: string }

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export async function seedDemo(db: Database, options: SeedOptions): Promise<SeedResult> {
  const slug = options.slug ?? 'kora-hotels-group'
  const domain = options.emailDomain ?? 'kora.example'
  const [existing] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.slug, slug))
  if (existing) return { status: 'exists', organizationId: existing.id }
  // Changes the seed makes "this morning" are clamped to the real time when it runs before them;
  // the stayover step of last night's close must not override them either way.
  const seedStartedAt = new Date()

  const passwordHash = await hashPassword(options.password)
  const pinHashes = await Promise.all(PEOPLE.map((person) => hashPassword(person.pin)))
  const offlineKeys = await Promise.all(PEOPLE.map((person) => makeOfflineKey(person.pin)))

  const result = await db.transaction(async (tx) => {
    const organizationId = newId()
    await tx.insert(organizations).values({ id: organizationId, name: 'Kora Hotels Group', slug })

    const companyIds = {} as Record<CompanyKey, string>
    for (const [key, company] of Object.entries(COMPANIES) as [
      CompanyKey,
      (typeof COMPANIES)[CompanyKey],
    ][]) {
      companyIds[key] = newId()
      await tx.insert(entities).values({
        id: companyIds[key],
        organizationId,
        ...company,
        vatRegistered: true,
      })
    }

    const hotelIds = {} as Record<HotelKey, string>
    const businessDate = calendarDateIn('Africa/Lagos')
    for (const [key, hotel] of Object.entries(HOTELS) as [HotelKey, (typeof HOTELS)[HotelKey]][]) {
      hotelIds[key] = newId()
      await tx.insert(properties).values({
        id: hotelIds[key],
        organizationId,
        entityId: companyIds[hotel.company],
        name: hotel.name,
        bookingPrefix: hotel.prefix,
        // kora-victoria-island; a test's own copy adds its group's id.
        emailSender: await demoEmailSender(
          tx,
          hotel.name,
          organizationId,
          slug !== 'kora-hotels-group',
        ),
        addressLine1: hotel.street,
        area: hotel.area,
        lga: hotel.lga,
        state: hotel.state,
        businessDate,
        // Live on Vento since the night audit 10 days ago (going-live.md: the first audit closes
        // 16 Nov 2026), so room changes ask for a reason in the demo.
        liveSince: addDays(businessDate, -LIVE_DAYS_AGO),
      })
      await tx.insert(matchingSettings).values({ organizationId, propertyId: hotelIds[key] })
      await tx
        .insert(lateCheckOutRules)
        .values({ organizationId, propertyId: hotelIds[key], effectiveFrom: '2000-01-01' })
      await holdConfirmations(tx, organizationId, hotelIds[key])
    }

    const seeded: {
      name: string
      email: string
      role: MemberRole
      pin: string
      memberId: string
      userId: string
    }[] = []
    for (const [index, person] of PEOPLE.entries()) {
      const userId = newId()
      const memberId = newId()
      const email = `${person.email}@${domain}`
      await tx.insert(users).values({ id: userId, name: person.name, email, emailVerified: true })
      await tx.insert(accounts).values({
        id: newId(),
        userId,
        providerId: 'credential',
        accountId: userId,
        password: passwordHash,
      })
      await tx.insert(members).values({
        id: memberId,
        organizationId,
        userId,
        role: person.role,
        allProperties: person.hotels === 'all',
      })
      if (person.hotels !== 'all') {
        await tx
          .insert(memberProperties)
          .values(
            person.hotels.map((key) => ({ organizationId, memberId, propertyId: hotelIds[key] })),
          )
      }
      await tx.insert(memberPins).values({
        organizationId,
        memberId,
        pinHash: pinHashes[index] ?? '',
        offlineKey: offlineKeys[index] ?? null,
      })
      seeded.push({ ...person, email, memberId, userId })
    }

    const owner = seeded[0]
    if (!owner) throw new Error('The demo needs an owner')
    const actor: Actor = {
      organizationId,
      userId: owner.userId,
      memberId: owner.memberId,
      userName: owner.name,
    }

    const hotels = Object.fromEntries(
      (Object.keys(HOTELS) as HotelKey[]).map((key) => [key, { id: hotelIds[key], businessDate }]),
    ) as Record<HotelKey, { id: string; businessDate: string }>
    const roomCount = await seedRooms(tx, actor, organizationId, hotels)
    const expected = Object.values(HOTELS).reduce((sum, hotel) => sum + hotel.rooms, 0)
    if (roomCount !== expected) throw new Error(`Seeded ${roomCount} rooms, expected ${expected}`)
    // Kora Victoria Island's five plans and the other hotels' three each.
    // Rates were set up in setup week (going-live.md step 4, 13 Nov for a 16 Nov go-live), so their
    // events carry that business date and liveProperty: false, consistent with liveSince.
    const setupWeek = Object.fromEntries(
      Object.entries(hotels).map(([key, hotel]) => [
        key,
        { ...hotel, businessDate: addDays(businessDate, -(LIVE_DAYS_AGO + 3)) },
      ]),
    ) as typeof hotels
    const planCount = await seedRates(tx, actor, organizationId, setupWeek)
    if (planCount !== 14) throw new Error(`Seeded ${planCount} rate plans, expected 14`)

    // Taxes, payment setup and FX rates, set up by Kunle Ade (finance).
    const kunle = seeded.find((person) => person.role === 'finance')
    if (!kunle) throw new Error('The demo needs Kunle Ade (finance)')
    await seedFinance(
      tx,
      { organizationId, userId: kunle.userId, memberId: kunle.memberId, userName: kunle.name },
      { organizationId, hotels: hotelIds, companies: companyIds, businessDate },
    )

    // Shared devices. Their secrets are random and thrown away: to use one, register a real
    // browser from Settings › Devices.
    const deviceIds = new Map<string, string>()
    for (const device of DEVICES) {
      const deviceId = newId()
      deviceIds.set(device.name, deviceId)
      await tx.insert(devices).values({
        id: deviceId,
        organizationId,
        propertyId: hotelIds[device.hotel],
        name: device.name,
        kind: device.kind,
        tokenHash: sha256(randomBytes(32).toString('base64url')),
        lastSeenAt: new Date(),
      })
      await recordAudit(tx, actor, {
        action: 'device.registered',
        entityType: 'device',
        entityId: deviceId,
        propertyId: hotelIds[device.hotel],
        after: { name: device.name, kind: device.kind, propertyName: HOTELS[device.hotel].name },
      })
    }

    // A GM for Kora Abuja, invited and not yet joined.
    const invitationId = newId()
    await tx.insert(invitations).values({
      id: invitationId,
      organizationId,
      email: `ngozi@${domain}`,
      role: 'general_manager',
      status: 'pending',
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      inviterId: owner.userId,
      tokenHash: sha256(randomBytes(32).toString('base64url')),
      allProperties: false,
    })
    await tx.insert(invitationProperties).values({
      organizationId,
      invitationId,
      propertyId: hotelIds.abuja,
    })
    await recordAudit(tx, actor, {
      action: 'member.invited',
      entityType: 'invitation',
      entityId: invitationId,
      after: {
        email: `ngozi@${domain}`,
        role: 'general_manager',
        allProperties: false,
        propertyIds: [hotelIds.abuja],
      },
    })

    // The owner gave front desk a little more room on discounts, with a reason.
    await tx.insert(permissionOverrides).values({
      organizationId,
      role: 'front_desk',
      permission: 'stay.rate_override',
      allowed: true,
      limitValue: '12.00',
    })
    await recordAudit(tx, actor, {
      action: 'permission.changed',
      entityType: 'permission',
      before: {
        role: 'front_desk',
        permission: 'stay.rate_override',
        allowed: true,
        limit: '10.00',
      },
      after: {
        role: 'front_desk',
        permission: 'stay.rate_override',
        allowed: true,
        limit: '12.00',
      },
      reason: 'Weekend corporate guests ask for a little more',
    })

    // Reservations, booked through the booking service by the desk, revenue and the GM.
    const pinOf = (email: string) => {
      const found = PEOPLE.find((person) => person.email === email)
      if (!found) throw new Error(`The demo needs ${email}`)
      return found.pin
    }
    const who = (email: string) => {
      const found = seeded.find((person) => person.email === `${email}@${domain}`)
      if (!found) throw new Error(`The demo needs ${email}`)
      return { userId: found.userId, memberId: found.memberId, name: found.name, role: found.role }
    }
    const booking = { organizationId, hotels: { vi: hotelIds.vi, ikeja: hotelIds.ikeja } }
    // The owner and Kunle work at every hotel (accessFor gives the two hotels the bookings use).
    const groupAccess = async (email: string) => ({
      ...(await accessFor(tx, booking, who(email))),
      allProperties: true,
      propertyIds: Object.values(hotelIds),
    })

    // Corporate accounts, before the bookings: Mr Mensah's plan is Acme's (stage-1-city-ledger.md).
    const corporate = await seedCorporate(tx, {
      organizationId,
      businessDate,
      setupDate: addDays(businessDate, -(LIVE_DAYS_AGO + 3)),
      hotels: hotelIds,
      companies: companyIds,
      access: {
        adaeze: await groupAccess('adaeze'),
        kunle: await groupAccess('kunle'),
        sade: await accessFor(tx, booking, who('sade')),
      },
    })

    await seedReservations(tx, {
      ...booking,
      businessDate,
      people: { chiamaka: who('chiamaka'), sade: who('sade'), tunde: who('tunde') },
      acmeId: corporate.acmeId,
    })

    // Approvals: over-limit discounts approved, declined and expired (stage-1-approvals.md).
    const actorOf = (email: string): Actor => {
      const person = who(email)
      return {
        organizationId,
        userId: person.userId,
        memberId: person.memberId,
        userName: person.name,
      }
    }
    await seedApprovals(tx, {
      organizationId,
      businessDate,
      hotels: booking.hotels,
      deviceId: deviceIds.get('FD-VI-01') ?? '',
      deviceName: 'FD-VI-01',
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        ibrahim: await accessFor(tx, booking, who('ibrahim')),
        sade: await accessFor(tx, booking, who('sade')),
      },
      approvers: { tunde: actorOf('tunde'), adaeze: actorOf('adaeze') },
      limits: { tunde: '50.00', adaeze: null },
    })

    // Changes, cancellations, no-shows and waivers (stage-1-modify-cancel.md).
    const tryToday = await seedChanges(tx, {
      organizationId,
      businessDate,
      hotels: booking.hotels,
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        ibrahim: await accessFor(tx, booking, who('ibrahim')),
        sade: await accessFor(tx, booking, who('sade')),
        tunde: await accessFor(tx, booking, who('tunde')),
      },
      pins: { tunde: PEOPLE.find((person) => person.email === 'tunde')?.pin ?? '' },
    })

    // Rooms in use: assignments, room statuses and out of order (stage-1-tape-chart.md).
    const files: PendingFile[] = []
    const onTheChart = await seedTapeChart(tx, {
      files,
      organizationId,
      businessDate,
      hotels: booking.hotels,
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        tunde: await accessFor(tx, booking, who('tunde')),
        grace: await accessFor(tx, booking, who('grace')),
        sade: await accessFor(tx, booking, who('sade')),
        adaeze: await accessFor(tx, booking, who('adaeze')),
      },
    })

    // The house: in-house guests, check-ins, a reversal and registrations (stage-1-front-desk-check-in.md).
    const atTheDesk = await seedFrontDesk(tx, {
      organizationId,
      businessDate,
      hotels: booking.hotels,
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        ibrahim: await accessFor(tx, booking, who('ibrahim')),
        tunde: await accessFor(tx, booking, who('tunde')),
        ifeoma: await accessFor(tx, booking, who('ifeoma')),
      },
    })
    files.push(...atTheDesk.files)

    // Cash drawers and cashier shifts (stage-1-cashier-shifts.md).
    const onTheDesk = await seedCash(tx, {
      files,
      organizationId,
      businessDate,
      hotels: hotelIds,
      finance: {
        organizationId,
        userId: kunle.userId,
        memberId: kunle.memberId,
        userName: kunle.name,
      },
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        tunde: await accessFor(tx, booking, who('tunde')),
        ibrahim: await accessFor(tx, booking, who('ibrahim')),
      },
    })

    // Acme's guests: an invoice issued at check-out and a guest due out today (stage-1-city-ledger.md).
    const onTheLedger = await seedCityLedgerStays(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      acmeId: corporate.acmeId,
      files,
      access: {
        chiamaka: await accessFor(tx, booking, who('chiamaka')),
        sade: await accessFor(tx, booking, who('sade')),
      },
    })

    // Statements imported and matched (stage-1-payment-matching.md).
    const onMatching = await seedMatching(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      kunle: await accessFor(tx, booking, who('kunle')),
    })
    // Acme's transfer received to its city ledger, after the import (stage-1-city-ledger.md).
    const received = await receiveAcmeTransfer(tx, {
      organizationId,
      vi: hotelIds.vi,
      acmeId: corporate.acmeId,
      kunle: await groupAccess('kunle'),
    })

    // Paystack at the desk with Demo Paystack (stage-1-paystack-desk-payments.md).
    const onPaystack = await seedPaystack(tx, {
      organizationId,
      vi: hotelIds.vi,
      kunle: await accessFor(tx, booking, who('kunle')),
      chiamaka: await accessFor(tx, booking, who('chiamaka')),
    })

    // A wedding booked as a group with its master folio (stage-1-group-reservations.md), last of the
    // bookings so no other demo number moves.
    const onGroups = await seedGroups(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      sade: await accessFor(tx, booking, who('sade')),
    })

    // Last night closed at every hotel (stage-1-night-audit.md), after everything dated D − 1.
    const adaeze = await groupAccess('adaeze')
    // Analytics (stage-6-analytics.md): stays checked out since go-live at every hotel, before the
    // closes read them; the bookings to come are added at the end.
    const analytics = {
      organizationId,
      businessDate,
      liveSince: addDays(businessDate, -LIVE_DAYS_AGO),
      seedStartedAt,
      owner: adaeze,
      hotels: [
        {
          key: 'vi' as const,
          id: hotelIds.vi,
          desk: await accessFor(tx, booking, who('ibrahim')),
          cashier: await accessFor(tx, booking, who('halima')),
          drawer: 'Desk 2',
        },
        {
          key: 'ikeja' as const,
          id: hotelIds.ikeja,
          desk: await accessFor(tx, booking, who('ifeoma')),
          drawer: 'Desk 1',
        },
        { key: 'abuja' as const, id: hotelIds.abuja, desk: adaeze, drawer: 'Desk 1' },
        { key: 'ph' as const, id: hotelIds.ph, desk: adaeze, drawer: 'Desk 1' },
      ],
    }
    const withHistory = options.analyticsHistory ?? true
    const onHistory = withHistory ? await seedAnalyticsHistory(tx, analytics) : []
    // The old system's figures before go-live (stage-6-past-figures.md), with the history.
    const onPast = withHistory ? await seedPastFigures(tx, analytics) : []
    const lastNight = await seedLastNight(tx, {
      organizationId,
      businessDate,
      seedStartedAt,
      everyDate: withHistory,
      hotels: [
        { id: hotelIds.vi, closer: await accessFor(tx, booking, who('ibrahim')), at: '01:10' },
        { id: hotelIds.ikeja, closer: adaeze, at: '00:48' },
        { id: hotelIds.abuja, closer: adaeze, at: '00:52' },
        { id: hotelIds.ph, closer: adaeze, at: '00:55' },
      ],
    })

    // 06:45: Grace assigns the day's rooms (room-attendant-shift.md), after last night's roll.
    const onTheBoard = await seedHousekeeping(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      seedStartedAt,
      grace: await accessFor(tx, booking, who('grace')),
      blessingMemberId: who('blessing').memberId,
    })

    // This morning's faults and work orders at Victoria Island (stage-2-work-orders.md).
    const onMaintenance = await seedMaintenance(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      seedStartedAt,
      chiamaka: await accessFor(tx, booking, who('chiamaka')),
      blessing: await accessFor(tx, booking, who('blessing')),
      tunde: await accessFor(tx, booking, who('tunde')),
      sani: await accessFor(tx, booking, who('sani')),
    })

    // This morning's 10:00 room check of floor 4 and its skipper (stage-2-room-checks.md).
    const onRoomChecks = await seedRoomChecks(tx, {
      organizationId,
      businessDate,
      vi: hotelIds.vi,
      seedStartedAt,
      blessing: await accessFor(tx, booking, who('blessing')),
    })

    // Victoria Island's minibar prices and a late charge for the desk (stage-2-minibar.md).
    const onMinibar = await seedMinibar(tx, {
      businessDate,
      vi: hotelIds.vi,
      seedStartedAt,
      grace: await accessFor(tx, booking, who('grace')),
      blessing: await accessFor(tx, booking, who('blessing')),
    })

    // Victoria Island's lost and found: five items, one due to dispose, one passport
    // (stage-2-lost-and-found.md).
    const onLostAndFound = await seedLostAndFound(tx, {
      vi: hotelIds.vi,
      seedStartedAt,
      blessing: await accessFor(tx, booking, who('blessing')),
      halima: await accessFor(tx, booking, who('halima')),
      grace: await accessFor(tx, booking, who('grace')),
      chiamaka: await accessFor(tx, booking, who('chiamaka')),
    })

    // Victoria Island's generators, a week of power and diesel readings and the target
    // (stage-2-power-log.md).
    const onPower = await seedPowerLog(tx, {
      organizationId,
      vi: hotelIds.vi,
      businessDate,
      sani: await accessFor(tx, booking, who('sani')),
      tunde: await accessFor(tx, booking, who('tunde')),
    })

    // A month of Ask Vento questions for the Vento admin's usage page (stage-6-vento-admin.md).
    const onAskVento =
      (options.askVentoHistory ?? !options.slug)
        ? await seedAskVentoUsage(tx, {
            organizationId,
            people: {
              adaeze: who('adaeze').memberId,
              tunde: who('tunde').memberId,
              kunle: who('kunle').memberId,
            },
          })
        : []

    // Victoria Island's Calabash restaurant and Pool bar, their tables, the stations and the menu
    // at all-in prices (stage-3-outlets-and-menus.md).
    const onPos = await seedPos(tx, {
      organizationId,
      vi: hotelIds.vi,
      femi: await accessFor(tx, booking, who('femi')),
    })
    // Three Calabash dishes with a photo on the guests' menu (stage-3-menu-photos.md).
    const menuFiles = await seedMenuPhotos(tx, {
      organizationId,
      vi: hotelIds.vi,
      actor: await accessFor(tx, booking, who('femi')),
      withPhotos: Boolean(options.storage),
    })
    // KDS-VI-01 at the pass, and three Calabash tables already sent to it (stage-3-kitchen-display.md).
    const onKitchen = await seedKitchen(tx, {
      organizationId,
      vi: hotelIds.vi,
      emeka: await accessFor(tx, booking, who('emeka')),
    })

    // Last night's Pool bar void after send on table 3 (stage-3-voids-and-comps.md).
    const onVoids = await seedVoids(tx, {
      organizationId,
      vi: hotelIds.vi,
      businessDate,
      femi: await accessFor(tx, booking, who('femi')),
    })

    // Tonight's open Pool bar bill for night audit's checks (stage-3-night-audit-open-bills.md).
    const onOpenBill = await seedOpenBill(tx, {
      vi: hotelIds.vi,
      businessDate,
      femi: await accessFor(tx, booking, who('femi')),
    })

    // Victoria Island and Ikeja on the booking site, and Ada Okafor's booking from it
    // (stage-4-booking-site.md).
    const onSite = await seedBookingSite(tx, {
      organizationId,
      groupSlug: slug,
      hotels: { vi: hotelIds.vi, ikeja: hotelIds.ikeja },
      businessDate,
      actor,
      withPhotos: Boolean(options.storage),
    })
    // Victoria Island's site asks a 30% deposit: one paid, one released unpaid
    // (stage-4-site-payments.md).
    const onSitePayments = await seedSitePayments(tx, {
      organizationId,
      groupSlug: slug,
      vi: hotelIds.vi,
      businessDate,
      actor,
    })
    // Kora Abuja (no Paystack) asks the first night by transfer: two bookings waiting for theirs,
    // one released (decision 0055).
    const onTransfers = await seedPayByTransfer(tx, {
      organizationId,
      groupSlug: slug,
      abuja: hotelIds.abuja,
      businessDate,
      actor,
      withPhotos: Boolean(options.storage),
    })
    // Reserve free or guarantee, busy dates, and one room reserved free (decision 0056).
    const onRules = await seedBookingRules(tx, {
      organizationId,
      groupSlug: slug,
      vi: hotelIds.vi,
      abuja: hotelIds.abuja,
      businessDate,
      actor,
    })

    // Guest messages: templates on everywhere, Demo WhatsApp at Victoria Island and a log
    // (stage-4-guest-messages.md).
    const onMessages = await seedGuestMessages(tx, { organizationId, vi: hotelIds.vi, actor })
    // Victoria Island on Demo channels with a sync log; Ikeja not connected
    // (stage-4-channel-send.md).
    const onChannels = await seedChannels(tx, { organizationId, vi: hotelIds.vi, actor })
    // OTA bookings through Demo channels: new, changed, cancelled and one overbooked arrival
    // (stage-4-ota-bookings.md).
    const onOta = await seedOtaBookings(tx, {
      vi: hotelIds.vi,
      access: await accessFor(tx, booking, who('tunde')),
    })

    // Guest inbox: two WhatsApp chats at Victoria Island, quick replies and the follow-up
    // template approved (stage-4-whatsapp-inbox.md).
    const chiamaka = who('chiamaka')
    const onInbox = await seedWhatsAppInbox(tx, {
      organizationId,
      vi: hotelIds.vi,
      chiamaka: {
        organizationId,
        userId: chiamaka.userId,
        memberId: chiamaka.memberId,
        userName: chiamaka.name,
      },
    })
    // Instagram DMs in the same inbox: @tolu.travels unread, @ngozi.eats handled by Chiamaka
    // (stage-4-instagram-inbox.md).
    const onInstagram = await seedInstagramInbox(tx, {
      organizationId,
      vi: hotelIds.vi,
      chiamaka: {
        organizationId,
        userId: chiamaka.userId,
        memberId: chiamaka.memberId,
        userName: chiamaka.name,
      },
    })

    // Guest profiles: Mr Kwame Mensah across two hotels, the Ama Owusu duplicates, a blacklisted guest
    // and Victoria Island's block (stage-4-guest-profiles.md).
    const onProfiles = await seedGuestProfiles(tx, {
      organizationId,
      hotels: booking.hotels,
      businessDate,
      tunde: await accessFor(tx, booking, who('tunde')),
      ifeoma: await accessFor(tx, booking, who('ifeoma')),
    })

    // Travel agents: Skyline (10%, Agent net, two bookings) and Harmattan Holidays
    // (stage-4-travel-agents.md).
    const onAgents = await seedTravelAgents(tx, {
      organizationId,
      vi: hotelIds.vi,
      businessDate,
      tunde: await accessFor(tx, booking, who('tunde')),
      chiamaka: await accessFor(tx, booking, who('chiamaka')),
    })

    // Open bills from the old systems, brought in at every hotel before the ledgers: the opening
    // trial balances' accounts payable is exactly them (stage-5-finance-home.md, accounting check).
    const onOpeningBills = await seedOpeningBills(tx, {
      businessDate,
      hotels: hotelIds,
      owner: await groupAccess('adaeze'),
    })

    // Ledgers: the three companies' charts, opening balances as of go-live, the month before locked,
    // and Kunle's accrual waiting for Adaeze (stage-5-chart-of-accounts.md).
    const onLedger = await seedLedger(tx, {
      businessDate,
      asOf: addDays(businessDate, -(LIVE_DAYS_AGO + 1)),
      companies: companyIds,
      hotels: { hospitality: hotelIds.vi, abuja: hotelIds.abuja, ph: hotelIds.ph },
      kunle: await groupAccess('kunle'),
      adaezeMemberId: owner.memberId,
    })

    // Allocation and credit notes: Halden short-paid by WHT (Awaited), Tunde's credit note on
    // KHL-000118 waiting for Kunle, Skyline billed through its own account (stage-5-allocation-
    // credit-notes.md).
    const onAllocation = await seedAllocationCreditNotes(tx, {
      organizationId,
      businessDate,
      ph: hotelIds.ph,
      haldenId: corporate.haldenId,
      kunle: await groupAccess('kunle'),
      tunde: await accessFor(tx, booking, who('tunde')),
    })

    // Statements and reminders: Kora Hospitality Ltd's Send reminders on, Acme's log with last
    // month's statement Delivered and a reminder Failed (stage-5-statements-reminders.md).
    const onReminders = await seedStatementsReminders(tx, {
      organizationId,
      hospitalityId: companyIds.hospitality,
      acmeId: corporate.acmeId,
      kunle: await groupAccess('kunle'),
    })

    // Suppliers, bills and petty cash: Bariga's bill Paid with WHT, another overdue, Mainland's
    // diesel waiting for Kunle, and Victoria Island's petty cash (stage-5-suppliers-bills.md).
    const onSuppliers = await seedSuppliersBills(tx, {
      vi: hotelIds.vi,
      hospitalityId: companyIds.hospitality,
      businessDate,
      since: addDays(businessDate, -(LIVE_DAYS_AGO + 1)),
      kunle: await groupAccess('kunle'),
      tunde: await accessFor(tx, booking, who('tunde')),
    })

    // Bank reconciliation: Zenith ••••4471's money out matched and posted, the month in progress
    // (stage-5-bank-reconciliation.md).
    const onBank = await seedBankReconciliation(tx, {
      organizationId,
      vi: hotelIds.vi,
      hospitalityId: companyIds.hospitality,
      businessDate,
      kunle: await groupAccess('kunle'),
    })

    // Tax returns: November VAT, before go-live, filed and paid from Zenith ••••4471 and matched;
    // December open (stage-5-tax-returns.md).
    const onTax = await seedTaxReturns(tx, {
      organizationId,
      vi: hotelIds.vi,
      hospitalityId: companyIds.hospitality,
      businessDate,
      kunle: await groupAccess('kunle'),
      kunlePin: pinOf('kunle'),
    })

    // Stores: Victoria Island's five stores agreeing with the ledger, a kitchen count posted and a
    // bar count waiting for Tunde (stage-5-stores.md).
    const onStores = await seedStores(tx, {
      vi: hotelIds.vi,
      musa: { ...(await accessFor(tx, booking, who('musa'))), propertyIds: [hotelIds.vi] },
      musaPin: pinOf('musa'),
    })
    // Kora Abuja's and Kora Port Harcourt's main stores, holding their companies' opening stock.
    await seedHotelStores(tx, {
      hotels: { abuja: hotelIds.abuja, ph: hotelIds.ph },
      owner: await groupAccess('adaeze'),
    })
    // Purchase orders: PO-VI-0001 to Bariga Fresh Fish, approved by Tunde, sent and part received
    // with GRN-VI-0001; the tilapia still to come (stage-5-purchase-orders.md).
    const onOrders = await seedPurchaseOrders(tx, {
      vi: hotelIds.vi,
      musa: { ...(await accessFor(tx, booking, who('musa'))), propertyIds: [hotelIds.vi] },
      musaPin: pinOf('musa'),
      tunde: await accessFor(tx, booking, who('tunde')),
      tundePin: pinOf('tunde'),
    })
    // Requisitions and transfers: RQ-VI-0001 (Tunde, Femi, Musa) and TR-VI-0001 to Ikeja's new Main
    // store, received short by Adaeze (stage-5-requisitions.md).
    const onRequisitions = await seedRequisitions(tx, {
      vi: hotelIds.vi,
      ikeja: hotelIds.ikeja,
      tunde: await accessFor(tx, booking, who('tunde')),
      femi: await accessFor(tx, booking, who('femi')),
      femiPin: pinOf('femi'),
      musa: { ...(await accessFor(tx, booking, who('musa'))), propertyIds: [hotelIds.vi] },
      musaPin: pinOf('musa'),
      adaeze: await groupAccess('adaeze'),
      adaezePin: pinOf('adaeze'),
    })
    // Employees: 25 at Victoria Island as at go-live, and Peter's bank change by Yetunde on Adaeze's
    // report (stage-5-employees.md).
    const onEmployees = await seedEmployees(tx, {
      vi: hotelIds.vi,
      entityId: companyIds.hospitality,
      yetunde: await groupAccess('yetunde'),
      members: Object.fromEntries(
        seeded.map((person) => [person.email.split('@')[0] ?? '', person.memberId]),
      ),
      taxYear: Number(businessDate.slice(0, 4)),
    })
    // Payroll: the pay rules in force marked checked by Kunle; this month left to prepare
    // (stage-5-payroll-run.md).
    const onPayroll = await seedPayrollRun(tx, { kunle: await groupAccess('kunle'), businessDate })
    // Rosters and attendance: Rooms at Victoria Island rostered and published by Grace, clock-ins from
    // HR-VI-01, one late and one corrected by Yetunde (stage-5-rosters.md).
    const onRosters = await seedRosters(tx, {
      vi: hotelIds.vi,
      grace: { ...(await accessFor(tx, booking, who('grace'))), propertyIds: [hotelIds.vi] },
      yetunde: await groupAccess('yetunde'),
      deviceId: deviceIds.get('HR-VI-01') ?? '',
      deviceName: 'HR-VI-01',
      businessDate,
    })
    // Ask Vento: a paid add-on inside Executive analytics, off by default; on for the demo group
    // (stage-6-ask-vento.md).
    await switchFeature(tx as unknown as Database, organizationId, {
      feature: 'ask_vento',
      to: 'on',
      reason: 'Demo: Ask Vento for the walkthrough',
    })
    // Service charge: who shares Victoria Island's pool, the share's tax rule checked by Kunle
    // (stage-5-service-charge.md).
    const onServiceCharge = await seedServiceCharge(tx, {
      entityId: companyIds.hospitality,
      kunle: await groupAccess('kunle'),
      businessDate,
    })

    // Leave: Chiamaka's annual leave next week (Grace enters, Yetunde approves) and Tolu's unpaid day
    // yesterday (Yetunde enters, Tunde approves) (stage-5-leave.md).
    const onLeave = await seedLeave(tx, {
      vi: hotelIds.vi,
      grace: { ...(await accessFor(tx, booking, who('grace'))), propertyIds: [hotelIds.vi] },
      yetunde: await groupAccess('yetunde'),
      tunde: { ...(await accessFor(tx, booking, who('tunde'))), propertyIds: [hotelIds.vi] },
      businessDate,
    })

    const onTheBooks = withHistory ? await seedForwardBookings(tx, analytics) : []

    return {
      status: 'seeded' as const,
      organizationId,
      viId: hotelIds.vi,
      ownerMemberId: owner.memberId,
      // Brick 8: the booking assistant is seeded after the group is saved, turned on by Tunde.
      tunde: actorOf('tunde'),
      people: seeded.map(({ name, email, role, pin }) => ({ name, email, role, pin })),
      tryToday: [
        ...tryToday,
        ...onTheChart,
        ...atTheDesk.tryToday,
        ...onTheDesk,
        ...onTheLedger,
        ...onMatching,
        ...onPaystack,
        ...received,
        ...onGroups,
        ...lastNight,
        ...onTheBoard,
        ...onMaintenance,
        ...onRoomChecks,
        ...onMinibar,
        ...onLostAndFound,
        ...onPower,
        ...onAskVento,
        ...onPos,
        ...onKitchen,
        ...onVoids,
        ...onOpenBill,
        ...onSite.lines,
        ...onSitePayments,
        ...onTransfers.lines,
        ...onRules,
        ...onMessages,
        ...onChannels,
        ...onOta,
        ...onInbox,
        ...onInstagram,
        ...onProfiles,
        ...onAgents,
        ...onOpeningBills,
        ...onLedger,
        ...onAllocation,
        ...onReminders,
        ...onSuppliers,
        ...onBank,
        ...onTax,
        ...onStores,
        ...onOrders.lines,
        ...onRequisitions.lines,
        ...onEmployees.lines,
        ...onPayroll,
        ...onRosters,
        ...onServiceCharge,
        ...onLeave,
        ...onHistory,
        ...onPast,
        ...onTheBooks,
      ],
      businessDate,
      files,
      receiptPhotos: onOrders.photos,
      siteFiles: [...onSite.files, ...onTransfers.files],
      menuFiles,
    }
  })
  // After the group is saved: storage is outside the database, so it's never written mid-transaction.
  await writeIdPhotos(options.privateStorage, result.files)
  await writeReceiptPhotos(options.privateStorage, result.receiptPhotos)
  await writeSitePhotos(options.storage, result.siteFiles)
  await writeMenuPhotos(options.storage, result.menuFiles)
  if (options.storage) {
    await seedLogo(db, options.storage, {
      organizationId: result.organizationId,
      propertyId: result.viId,
      memberId: result.ownerMemberId,
    })
  }
  // The booking assistant answers its two demo chats through the real turn, which writes in its own
  // transactions (stage-4-booking-assistant.md).
  const onAssistant = await seedBookingAssistant(db, {
    organizationId: result.organizationId,
    vi: result.viId,
    tunde: result.tunde,
  })
  return {
    status: result.status,
    organizationId: result.organizationId,
    people: result.people,
    tryToday: [...result.tryToday, ...onAssistant],
    businessDate: result.businessDate,
  }
}
