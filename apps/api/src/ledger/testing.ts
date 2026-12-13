// Test fixtures for the ledger: Kora as the finance fixtures leave it (Kora Hospitality Ltd with
// Victoria Island and Ikeja GRA, Kora PH Ltd with Port Harcourt; Kunle in finance with the whole
// group, Folake in finance at Victoria Island only), finance switched on, every hotel on 25 Nov 2026,
// and PINs for the owner, Kunle and Tunde.
import { type JournalDetail, type LedgerAccount, type LedgerOverview, newId } from '@vento/shared'
import { switchFeature } from '../features/switches.ts'
import { koraFinance, type Page, setHotel } from '../finance/testing.ts'
import type { Person } from '../tenancy/testing.ts'
import { type createTestApp, PASSWORD } from '../test/harness.ts'

type TestApp = ReturnType<typeof createTestApp>

export const DAY = '2026-11-25'
export const PINS = { owner: '8391', kunle: '2671', tunde: '5072' } as const

export async function koraLedger(t: TestApp) {
  const k = await koraFinance(t)
  await switchFeature(t.db, k.orgId, { feature: 'finance', to: 'on', reason: 'Ledger tests' })
  for (const hotel of [k.vi, k.ikeja, k.ph]) await setHotel(t, hotel.id, { businessDate: DAY })
  for (const [who, pin] of [
    [k.owner, PINS.owner],
    [k.finance, PINS.kunle],
    [k.gm, PINS.tunde],
  ] as const) {
    const set = await t.rpc(who.cookie, 'pins/set', { pin, password: PASSWORD })
    if (set.status !== 200) throw new Error(`pin failed: ${set.data.message}`)
  }
  const overview = await t.rpc<LedgerOverview>(k.finance.cookie, 'ledger/overview', {})
  if (overview.status !== 200) throw new Error(`overview failed: ${overview.data.message}`)
  return { ...k }
}

export type KoraLedger = Awaited<ReturnType<typeof koraLedger>>

export async function accountsOf(t: TestApp, who: Person, entityId: string) {
  const page = await t.rpc<Page<LedgerAccount>>(who.cookie, 'ledger/accounts', {
    entityId,
    pageSize: 100,
  })
  if (page.status !== 200) throw new Error(`accounts failed: ${page.data.message}`)
  const byNumber = (number: string) => {
    const found = page.data.items.find((a) => a.number === number)
    if (!found) throw new Error(`no account ${number}`)
    return found
  }
  return { items: page.data.items, byNumber }
}

export type Side = { account: string; debit?: string; credit?: string; propertyId?: string }

// Draft a journal from account numbers; `lines` as [number, debit, credit].
export async function draft(
  t: TestApp,
  who: Person,
  entityId: string,
  date: string,
  memo: string,
  sides: Side[],
) {
  const { byNumber } = await accountsOf(t, who, entityId)
  return t.rpc<JournalDetail & { data?: { code?: string } }>(who.cookie, 'ledger/draftJournal', {
    entityId,
    idempotencyKey: newId(),
    date,
    memo,
    lines: sides.map((s) => ({
      accountId: byNumber(s.account).id,
      propertyId: s.propertyId ?? null,
      department: null,
      debit: s.debit ?? '',
      credit: s.credit ?? '',
      memo: null,
    })),
  })
}

export async function submit(t: TestApp, who: Person, id: string, approver: Person) {
  return t.rpc<JournalDetail & { data?: { code?: string } }>(who.cookie, 'ledger/submitJournal', {
    id,
    approverMemberId: approver.memberId,
    idempotencyKey: newId(),
  })
}

export async function approve(t: TestApp, who: Person, approvalId: string, pin: string) {
  return t.rpc<{ status: string; data?: { code?: string } }>(who.cookie, 'approvals/approve', {
    id: approvalId,
    pin,
  })
}

// Draft, submit to the owner and approve: a posted journal.
export async function post(
  t: TestApp,
  k: KoraLedger,
  entityId: string,
  date: string,
  memo: string,
  sides: Side[],
): Promise<JournalDetail> {
  const made = await draft(t, k.finance, entityId, date, memo, sides)
  if (made.status !== 200) throw new Error(`draft failed: ${made.data.message}`)
  const asked = await submit(t, k.finance, made.data.id, k.owner)
  if (asked.status !== 200) throw new Error(`submit failed: ${asked.data.message}`)
  const approvalId = asked.data.approval?.id
  if (!approvalId) throw new Error('no approval')
  const yes = await approve(t, k.owner, approvalId, PINS.owner)
  if (yes.status !== 200) throw new Error(`approve failed: ${JSON.stringify(yes.data)}`)
  const posted = await t.rpc<JournalDetail>(k.finance.cookie, 'ledger/journal', {
    id: made.data.id,
  })
  return posted.data
}
