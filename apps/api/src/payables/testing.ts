// Test fixtures for suppliers, bills and petty cash: the ledger fixtures (Kora Hospitality Ltd with
// Victoria Island and Ikeja GRA, Kunle in finance, Tunde the GM at Victoria Island, PINs set, every
// hotel on 25 Nov 2026), a Zenith Bank account of Kora Hospitality Ltd mapped to 1110, and a
// storekeeper at Victoria Island.
import { type BillDetail, newId, type Supplier } from '@vento/shared'
import { accountsOf, type KoraLedger, koraLedger } from '../ledger/testing.ts'
import { limitTo, type Person, person } from '../tenancy/testing.ts'
import type { createTestApp } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>
export type Coded = { message?: string; data?: { code?: string } }

export async function koraPayables(t: TestApp) {
  const k = await koraLedger(t)
  const bank = await t.rpc<{ id: string } & Coded>(k.finance.cookie, 'bankAccounts/create', {
    propertyId: k.vi.id,
    bankName: 'Zenith Bank',
    accountNumber: '1012345678',
    accountName: 'Kora Hospitality Ltd',
    currency: 'NGN',
    guestTransfer: false,
    reason: 'Operating account',
  })
  if (bank.status !== 200) throw new Error(`bank failed: ${bank.data.message}`)
  const accounts = await accountsOf(t, k.finance, k.hospitality.id)
  const mapped = await t.rpc<Coded>(k.finance.cookie, 'ledger/setMapping', {
    entityId: k.hospitality.id,
    kind: 'bank_account',
    key: bank.data.id,
    accountId: accounts.byNumber('1110').id,
  })
  if (mapped.status !== 200) throw new Error(`mapping failed: ${mapped.data.message}`)
  const storekeeper: Person = await person(t, k.orgId, 'Musa Ibrahim', 'storekeeper')
  await limitTo(t, k.owner, storekeeper, [k.vi.id])
  return { ...k, bankId: bank.data.id, accounts, storekeeper }
}

export type KoraPayables = Awaited<ReturnType<typeof koraPayables>>
export type { KoraLedger }

export async function supplier(t: TestApp, who: Person, fields: Record<string, unknown>) {
  const made = await t.rpc<Supplier & Coded>(who.cookie, 'suppliers/create', {
    whtCategory: 'supply_of_goods',
    payeeType: 'company',
    ...fields,
  })
  if (made.status !== 200) throw new Error(`supplier failed: ${made.data.message}`)
  return made.data
}

export type BillLine = { account: string; amount: string; department?: string }

export function billInput(
  k: KoraPayables,
  supplierId: string,
  invoice: string,
  lines: BillLine[],
  extra: Record<string, unknown> = {},
) {
  return {
    supplierId,
    propertyId: k.vi.id,
    supplierInvoiceNumber: invoice,
    billDate: '2026-11-20',
    lines: lines.map((l) => ({
      accountId: k.accounts.byNumber(l.account).id,
      department: l.department ?? null,
      description: `Line ${l.account}`,
      amount: l.amount,
    })),
    idempotencyKey: newId(),
    ...extra,
  }
}

export async function enterBill(
  t: TestApp,
  who: Person,
  input: ReturnType<typeof billInput>,
): Promise<BillDetail> {
  const made = await t.rpc<BillDetail & Coded>(who.cookie, 'bills/create', input)
  if (made.status !== 200) throw new Error(`bill failed: ${made.data.message}`)
  return made.data
}

export async function approveBill(t: TestApp, who: Person, bill: BillDetail) {
  return t.rpc<BillDetail & Coded>(who.cookie, 'bills/approve', {
    billId: bill.id,
    version: bill.version,
  })
}
