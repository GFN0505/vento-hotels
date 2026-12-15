// The demo's corporate accounts (spec: stage-1-city-ledger.md, "Demo seed"), set up in setup week
// (D−13, before the hotels went live, so nothing reaches the owner's report) through the services:
// - invoice numbering: Kora Hospitality Ltd KHL from 118 (continuing the old system), Kora Hotels
//   Abuja Ltd KHA and Kora PH Ltd KPH from 1, by the owner;
// - Acme Energy Ltd · CL-0001 by Sade (sales), its Acme Energy and Acme Energy B&B plans at Kora
//   Victoria Island linked; ₦15,000,000.00 credit, 30 days, by Kunle; its two opening balances with
//   Kora Hospitality Ltd at Kora Victoria Island (where its rates are), by Kunle;
// - Halden Oil Services · CL-0002 (Kora Port Harcourt's client) by Kunle: ₦10,000,000.00, 30 days, no
//   rates, four opening balances with Kora PH Ltd at Kora Port Harcourt (₦13,450,000.00, over the
//   limit, every bucket);
// - Brightwater Capital Ltd · CL-0003 by Kunle: ₦5,000,000.00, no rates, nothing owed.
// Everything is made up.
import { addDays } from '@vento/shared'
import { and, eq, inArray } from 'drizzle-orm'
import { addOpeningBalance } from '../city-ledger/opening.ts'
import { createAccount, setCredit } from '../corporate/accounts.ts'
import { linkPlan } from '../corporate/plans.ts'
import type { Database } from '../db/client.ts'
import { ratePlans } from '../db/schema/rates.ts'
import { entities, properties } from '../db/schema/tenancy.ts'
import type { Access } from '../tenancy/access.ts'
import { updateEntity } from '../tenancy/entities.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type CorporateSeedContext = {
  organizationId: string
  businessDate: string
  // Setup week's business date (the rates seed's).
  setupDate: string
  hotels: Record<'vi' | 'ikeja' | 'abuja' | 'ph', string>
  companies: Record<'hospitality' | 'abuja' | 'ph', string>
  // Whole-group access for the owner and Kunle; Sade's own two hotels.
  access: { adaeze: Access; kunle: Access; sade: Access }
}

export type CorporateSeeded = { acmeId: string; haldenId: string; brightwaterId: string }

const SETUP_REASON = 'Agreed terms carried over from the old system'

// Setup week: every hotel on that business date and not live yet, then back as they were.
async function inSetupWeek<T>(tx: Tx, context: CorporateSeedContext, step: () => Promise<T>) {
  const ids = Object.values(context.hotels)
  const before = await tx
    .select({
      id: properties.id,
      businessDate: properties.businessDate,
      live: properties.liveSince,
    })
    .from(properties)
    .where(inArray(properties.id, ids))
  await tx
    .update(properties)
    .set({ businessDate: context.setupDate, liveSince: null })
    .where(inArray(properties.id, ids))
  try {
    return await step()
  } finally {
    for (const row of before) {
      await tx
        .update(properties)
        .set({ businessDate: row.businessDate, liveSince: row.live })
        .where(eq(properties.id, row.id))
    }
  }
}

async function setNumbering(
  tx: Tx,
  owner: Access,
  entityId: string,
  invoicePrefix: string,
  invoiceFirstNumber: number,
) {
  const [row] = await tx
    .select({ version: entities.version })
    .from(entities)
    .where(eq(entities.id, entityId))
  if (!row) throw new Error('The demo needs its three companies')
  await updateEntity(db(tx), owner, {
    id: entityId,
    version: row.version,
    invoicePrefix,
    invoiceFirstNumber,
  })
}

async function planId(tx: Tx, propertyId: string, code: string) {
  const [row] = await tx
    .select({ id: ratePlans.id })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, propertyId), eq(ratePlans.code, code)))
  if (!row) throw new Error(`The demo needs the ${code} plan at Kora Victoria Island`)
  return row.id
}

async function giveCredit(
  tx: Tx,
  kunle: Access,
  account: { id: string; version: number },
  creditLimit: string,
) {
  await setCredit(db(tx), kunle, {
    accountId: account.id,
    version: account.version,
    creditLimit,
    paymentTermsDays: 30,
    reason: SETUP_REASON,
  })
}

async function openings(
  tx: Tx,
  kunle: Access,
  base: { entityId: string; propertyId: string; accountId: string; D: string },
  rows: [legacyNumber: string, daysAgo: number, amount: string][],
) {
  for (const [legacyNumber, daysAgo, amount] of rows) {
    await addOpeningBalance(db(tx), kunle, {
      entityId: base.entityId,
      propertyId: base.propertyId,
      accountId: base.accountId,
      legacyNumber,
      issueDate: addDays(base.D, -daysAgo),
      amount,
    })
  }
}

export async function seedCorporate(
  tx: Tx,
  context: CorporateSeedContext,
): Promise<CorporateSeeded> {
  const D = context.businessDate
  const { adaeze, kunle, sade } = context.access
  return inSetupWeek(tx, context, async () => {
    // Numbering first: every settlement after this takes the company's next number.
    await setNumbering(tx, adaeze, context.companies.hospitality, 'KHL', 118)
    await setNumbering(tx, adaeze, context.companies.abuja, 'KHA', 1)
    await setNumbering(tx, adaeze, context.companies.ph, 'KPH', 1)

    // Numbers go in creation order: Acme CL-0001, Halden CL-0002, Brightwater CL-0003.
    const acme = await createAccount(db(tx), sade, {
      name: 'Acme Energy Ltd',
      tin: '10293847-0001',
      rcNumber: '845512',
      billingAddress: '14 Adeola Odeku Street, Victoria Island, Lagos',
      contactName: 'Olumide Bassey',
      contactPhone: '+234 809 441 0021',
      billingEmail: 'accounts@acme-energy.example',
      paysFor: 'room_nights',
    })
    const halden = await createAccount(db(tx), kunle, {
      name: 'Halden Oil Services',
      tin: '20581934-0001',
      rcNumber: '1022874',
      billingAddress: 'Plot 31 Trans-Amadi Industrial Layout, Port Harcourt, Rivers',
      contactName: 'Ibiere Georgewill',
      billingEmail: 'payables@halden-oil.example',
      paysFor: 'room_nights',
    })
    const brightwater = await createAccount(db(tx), kunle, {
      name: 'Brightwater Capital Ltd',
      tin: '31740265-0001',
      billingAddress: '7 Kofo Abayomi Street, Victoria Island, Lagos',
      paysFor: 'room_nights',
    })

    for (const code of ['ACME', 'ACME-BB']) {
      await linkPlan(db(tx), sade, {
        accountId: acme.id,
        ratePlanId: await planId(tx, context.hotels.vi, code),
      })
    }

    await giveCredit(tx, kunle, acme, '15000000')
    await giveCredit(tx, kunle, halden, '10000000')
    await giveCredit(tx, kunle, brightwater, '5000000')

    const acmeAt = {
      entityId: context.companies.hospitality,
      propertyId: context.hotels.vi,
      accountId: acme.id,
      D,
    }
    await openings(tx, kunle, acmeAt, [
      ['VI/2610/0214', 44, '3720000'],
      ['VI/2611/0362', 23, '2160000'],
    ])
    const haldenAt = {
      entityId: context.companies.ph,
      propertyId: context.hotels.ph,
      accountId: halden.id,
      D,
    }
    await openings(tx, kunle, haldenAt, [
      ['PH/2608/0117', 95, '3500000'],
      ['PH/2609/0164', 70, '1900000'],
      ['PH/2610/0208', 40, '3850000'],
      ['PH/2611/0251', 12, '4200000'],
    ])
    return { acmeId: acme.id, haldenId: halden.id, brightwaterId: brightwater.id }
  })
}
