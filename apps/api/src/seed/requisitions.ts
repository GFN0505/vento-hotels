// The demo's requisition and transfer (spec: stage-5-requisitions.md, "Demo seed"), made up, through
// the services the screens use. At Victoria Island, RQ-VI-0001: Tunde asks the Kitchen store for
// 4 kg of tilapia for the Kitchen, Femi approves it with his PIN, Musa issues it with his (Dr 5110
// Cost of food ₦19,200.00, Cr 1310 Food stock), so tilapia falls to 8 kg against a reorder level of
// 12. Adaeze sets up a Main store at Kora Ikeja GRA (no opening stock), and TR-VI-0001 sends it 2
// bags of rice and 48 cans of malt from Victoria Island's Main store; Adaeze receives 2 and 46 ("Two
// cans crushed in the bus"), a transfer_short of ₦800.00. For the storekeeper's and F&B manager's
// Homes (stage-5-role-homes-polish.md), two stay open: RQ-VI-0002, the Pool bar's malt, approved by
// Femi and waiting for Musa to issue; RQ-VI-0003, the Kitchen's rice, waiting for Femi's approval.
import { newId } from '@vento/shared'
import { and, eq, isNull } from 'drizzle-orm'
import type { Database } from '../db/client.ts'
import { stores } from '../db/schema/stores.ts'
import { issueStock } from '../requisitions/issue.ts'
import {
  approveRequisition,
  createRequisition,
  submitRequisition,
} from '../requisitions/requisitions.ts'
import { receiveTransfer, sendTransfer } from '../requisitions/transfers.ts'
import { storeDetail } from '../stores/read.ts'
import { createStore } from '../stores/setup.ts'
import type { Access } from '../tenancy/access.ts'

type Tx = Parameters<Parameters<Database['transaction']>[0]>[0]
const db = (tx: Tx) => tx as unknown as Database

export type RequisitionsSeedContext = {
  vi: string
  ikeja: string
  tunde: Access
  femi: Access
  femiPin: string
  musa: Access
  musaPin: string
  adaeze: Access
  adaezePin: string
}

async function storeAt(tx: Tx, propertyId: string, name: string): Promise<string> {
  const [found] = await tx
    .select({ id: stores.id })
    .from(stores)
    .where(and(eq(stores.propertyId, propertyId), eq(stores.name, name), isNull(stores.archivedAt)))
  if (!found) throw new Error(`The requisitions demo needs the ${name}`)
  return found.id
}

export async function seedRequisitions(
  tx: Tx,
  context: RequisitionsSeedContext,
): Promise<{ lines: string[] }> {
  const { tunde, femi, musa, adaeze } = context
  const kitchenId = await storeAt(tx, context.vi, 'Kitchen store')
  const viMainId = await storeAt(tx, context.vi, 'Main store')
  const kitchen = await storeDetail(db(tx), musa, kitchenId)
  const tilapia = kitchen.lines.find((l) => l.name === 'Tilapia (whole)')
  if (!tilapia) throw new Error('The demo kitchen needs tilapia')

  const raised = await createRequisition(db(tx), tunde, {
    propertyId: context.vi,
    storeId: kitchenId,
    department: 'kitchen',
    note: 'Pepper soup for the Saturday wedding lunch.',
    lines: [{ storeItemId: tilapia.storeItemId, quantity: '4' }],
    idempotencyKey: newId(),
  })
  const submitted = await submitRequisition(db(tx), tunde, {
    requisitionId: raised.id,
    version: raised.version,
  })
  const approved = await approveRequisition(db(tx), femi, {
    requisitionId: submitted.id,
    pin: context.femiPin,
  })
  const issued = await issueStock(db(tx), musa, {
    requisitionId: approved.id,
    lines: approved.lines.map((l) => ({ lineId: l.id, quantity: l.toIssue })),
    pin: context.musaPin,
    idempotencyKey: newId(),
  })
  if (issued.status !== 'issued') throw new Error('The demo requisition should be issued')

  const ikejaMain = await createStore(db(tx), adaeze, {
    propertyId: context.ikeja,
    name: 'Main store',
    kind: 'main',
  })
  const viMain = await storeDetail(db(tx), musa, viMainId)
  const storeItem = (name: string) => {
    const found = viMain.lines.find((l) => l.name === name)
    if (!found) throw new Error(`The demo Main store needs ${name}`)
    return found.storeItemId
  }
  const sent = await sendTransfer(db(tx), musa, {
    fromStoreId: viMainId,
    toStoreId: ikejaMain.id,
    note: 'On the staff bus, Saturday morning.',
    lines: [
      { storeItemId: storeItem('Rice (50kg bag)'), quantity: '2' },
      { storeItemId: storeItem('Malt drink (can)'), quantity: '48' },
    ],
    pin: context.musaPin,
    idempotencyKey: newId(),
  })
  const arrived: Record<string, string> = { 'Rice (50kg bag)': '2', 'Malt drink (can)': '46' }
  const received = await receiveTransfer(db(tx), adaeze, {
    transferId: sent.id,
    lines: sent.lines.map((l) => ({ lineId: l.id, quantity: arrived[l.name] ?? l.sent })),
    reason: 'Two cans crushed in the bus',
    pin: context.adaezePin,
    idempotencyKey: newId(),
  })
  if (received.status !== 'received') throw new Error('The demo transfer should be received')

  const malt = await createRequisition(db(tx), tunde, {
    propertyId: context.vi,
    storeId: viMainId,
    department: 'bar',
    note: 'Pool bar, for the weekend.',
    lines: [{ storeItemId: storeItem('Malt drink (can)'), quantity: '24' }],
    idempotencyKey: newId(),
  })
  const maltSent = await submitRequisition(db(tx), tunde, {
    requisitionId: malt.id,
    version: malt.version,
  })
  const toIssue = await approveRequisition(db(tx), femi, {
    requisitionId: maltSent.id,
    pin: context.femiPin,
  })
  const rice = await createRequisition(db(tx), tunde, {
    propertyId: context.vi,
    storeId: viMainId,
    department: 'kitchen',
    note: 'Jollof for the staff canteen.',
    lines: [{ storeItemId: storeItem('Rice (50kg bag)'), quantity: '1' }],
    idempotencyKey: newId(),
  })
  const toApprove = await submitRequisition(db(tx), tunde, {
    requisitionId: rice.id,
    version: rice.version,
  })
  return {
    lines: [
      `Requisitions (Tunde raised, Femi approved, Musa issued): ${issued.number}, 4 kg of tilapia from the Kitchen store; tilapia is now 8 kg, below its reorder level of 12`,
      `Requisitions waiting: ${toIssue.number} (Pool bar's malt, approved, for Musa to issue) and ${toApprove.number} (Kitchen's rice, for Femi to approve)`,
      `Transfers (Adaeze): ${received.number} from Victoria Island's Main store to Kora Ikeja GRA, received 2 cans of malt short; the owner's report shows Transfer short ₦800.00`,
    ],
  }
}
