// Voids after send and comps against the test database (spec: docs/specs/stage-3-voids-and-comps.md):
// a waiter needs a manager's PIN (online through an approval, offline through the approver the
// tablet checked, re-checked here), nobody approves their own, the F&B manager acts on his own
// permission with no second person (⚑ 6), a VOID ticket goes to the kitchen, a comp is ₦0.00 with
// its menu price as the value, both are exceptions, resends change nothing, other groups are out.
import { createHash, createHmac } from 'node:crypto'
import {
  type KitchenBoard,
  newId,
  offlineApprovalBinding,
  type PosApprovers,
  type PosCheck,
  type PosMenu,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { auditFor } from '../approvals/testing.ts'
import { approvals } from '../db/schema/approvals.ts'
import { posCheckLines, posTickets } from '../db/schema/pos.ts'
import { memberPins } from '../db/schema/tenancy.ts'
import { switchFeature } from '../features/switches.ts'
import { rpc } from '../reservations/change/testing.ts'
import { seedPos } from '../seed/pos.ts'
import { loadAccess } from '../tenancy/access.ts'
import { type Kora, koraGroup, limitTo, type Person, person } from '../tenancy/testing.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('voids after send and comps', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  let k: Kora
  let femi: Person
  let emeka: Person
  let halima: Person
  let menu: PosMenu
  let tablet: string
  let femiTablet: string
  let device: string

  const FEMI_PIN = '2468'
  const command = () => ({
    propertyId: k.vi.id,
    idempotencyKey: newId(),
    occurredAt: new Date().toISOString(),
  })
  const calabash = () => {
    const found = menu.outlets.find((o) => o.name === 'Calabash restaurant')
    if (!found) throw new Error('no Calabash')
    return found
  }
  const itemId = (name: string) => {
    const found = menu.items.find((row) => row.name === name)
    if (!found) throw new Error(`no item ${name}`)
    return found.id
  }
  const cookieNamed = (response: Response, name: string) =>
    response.headers
      .getSetCookie()
      .find((c) => c.startsWith(`${name}=`))
      ?.split(';')[0] ?? ''

  // A check on a table with a Chapman, sent; returns the check and the line.
  async function sentChapman(tableName: string, cookie = tablet) {
    const id = newId()
    const outlet = calabash()
    const tableId = outlet.tables.find((row) => row.name === tableName)?.id
    await rpc(t, cookie, 'pos/check/open', {
      ...command(),
      id,
      outletId: outlet.id,
      tableId,
      covers: 2,
    })
    const lineId = newId()
    await rpc(t, cookie, 'pos/check/addLines', {
      ...command(),
      checkId: id,
      lines: [{ id: lineId, itemId: itemId('Chapman'), seat: 1, quantity: 2 }],
    })
    const sent = await rpc<PosCheck>(t, cookie, 'pos/check/send', { ...command(), checkId: id })
    expect(sent.status).toBe(200)
    return { checkId: id, lineId, total: sent.data.total }
  }

  const approveHere = (
    kind: 'pos_void' | 'pos_comp',
    target: { checkId: string; lineId: string; reason: string; note?: string },
    approverMemberId: string,
    pin: string,
    cookie = tablet,
  ) =>
    rpc<{ id: string; status: string; method: string }>(t, cookie, 'approvals/approveHere', {
      kind,
      pos: { propertyId: k.vi.id, ...target },
      idempotencyKey: newId(),
      approverMemberId,
      pin,
    })

  beforeAll(async () => {
    k = await koraGroup(t)
    for (const org of [k.orgId, k.otherOrgId]) {
      await switchFeature(t.db, org, { feature: 'restaurant_pos', to: 'on', reason: 'POS tests' })
    }
    femi = await person(t, k.orgId, 'Femi Adeyemi', 'fnb_manager')
    emeka = await person(t, k.orgId, 'Emeka Nwosu', 'waiter')
    halima = await person(t, k.orgId, 'Halima Bello', 'cashier')
    for (const who of [femi, emeka, halima]) await limitTo(t, k.owner, who, [k.vi.id])
    const access = await loadAccess(
      t.db,
      k.orgId,
      { id: femi.userId, name: 'Femi Adeyemi' },
      { allFeatures: true },
    )
    if (!access) throw new Error('no access')
    await t.db.transaction((tx) =>
      seedPos(tx, { organizationId: k.orgId, vi: k.vi.id, femi: access }),
    )
    menu = (await rpc<PosMenu>(t, emeka.cookie, 'pos/menu', { propertyId: k.vi.id })).data
    const registered = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: { json: { name: 'POS-VI-03', kind: 'pos', propertyId: k.vi.id } },
    })
    device = cookieNamed(registered, 'vento_device')
    await t.rpc(emeka.cookie, 'pins/set', { pin: '1586', password: PASSWORD })
    await t.rpc(femi.cookie, 'pins/set', { pin: FEMI_PIN, password: PASSWORD })
    await t.rpc(halima.cookie, 'pins/set', { pin: '3197', password: PASSWORD })
  }, 120_000)

  // Fresh PIN sessions for each test: a POS tablet's session ends after 90 seconds without use.
  const signIn = async (who: Person, pin: string) => {
    const response = await t.call('/api/auth/device/pin-sign-in', {
      cookie: device,
      body: { memberId: who.memberId, pin },
    })
    expect(response.status).toBe(200)
    return `${cookieNamed(response, 'better-auth.session_token')}; ${device}`
  }
  beforeEach(async () => {
    tablet = await signIn(emeka, '1586')
    femiTablet = await signIn(femi, FEMI_PIN)
  })

  it('needs a manager for a waiter, and approves with the PIN on the tablet once', async () => {
    const { checkId, lineId } = await sentChapman('4')
    const alone = await rpc(t, tablet, 'pos/check/voidSent', {
      ...command(),
      checkId,
      lineId,
      reason: 'changed_mind',
    })
    expect(alone.data.data?.code).toBe('POS_NEEDS_MANAGER')
    // Nobody approves their own.
    const own = await approveHere(
      'pos_void',
      { checkId, lineId, reason: 'changed_mind' },
      emeka.memberId,
      '1586',
    )
    expect(own.data.data?.code).toBe('SELF_APPROVAL')
    // A wrong PIN counts; the right one approves.
    expect(
      (
        await approveHere(
          'pos_void',
          { checkId, lineId, reason: 'changed_mind' },
          femi.memberId,
          '0000',
        )
      ).data.data?.code,
    ).toBe('WRONG_PIN')
    const approval = await approveHere(
      'pos_void',
      { checkId, lineId, reason: 'changed_mind', note: 'Kitchen had not started' },
      femi.memberId,
      FEMI_PIN,
    )
    expect(approval.status).toBe(200)
    expect(approval.data).toMatchObject({ status: 'approved', method: 'pin_here' })
    // Bound to the reason: another reason doesn't use it.
    const other = await rpc(t, tablet, 'pos/check/voidSent', {
      ...command(),
      checkId,
      lineId,
      reason: 'wrong_item',
      approvalId: approval.data.id,
    })
    expect(other.data.data?.code).toBe('APPROVAL_NOT_MATCHING')
    const key = command()
    const body = {
      ...key,
      checkId,
      lineId,
      reason: 'changed_mind',
      note: 'Kitchen had not started',
      approvalId: approval.data.id,
    }
    const voided = await rpc<PosCheck>(t, tablet, 'pos/check/voidSent', body)
    expect(voided.status).toBe(200)
    expect(voided.data.lines).toHaveLength(0)
    expect(voided.data.total).toBe('0.00')
    // A resend changes nothing: one VOID ticket.
    expect((await rpc(t, tablet, 'pos/check/voidSent', body)).status).toBe(200)
    const tickets = await t.db
      .select()
      .from(posTickets)
      .where(and(eq(posTickets.checkId, checkId), eq(posTickets.kind, 'void')))
    expect(tickets).toHaveLength(1)
    const [line] = await t.db.select().from(posCheckLines).where(eq(posCheckLines.id, lineId))
    expect(line).toMatchObject({
      status: 'voided',
      voidTicketId: tickets[0]?.id,
      voidApproverMemberId: femi.memberId,
    })
    const [event, ...more] = await auditFor(t, k.orgId, 'pos_check.line_voided_after_send', checkId)
    expect(more).toHaveLength(0)
    expect(event?.reason).toBe('Guest changed mind: Kitchen had not started')
    expect(event?.approverMemberId).toBe(femi.memberId)
    expect(event?.after).toMatchObject({
      exception: 'pos_void_after_send',
      name: 'Chapman',
      quantity: 2,
      table: '4',
      approverName: 'Femi Adeyemi',
      approvalMethod: 'pin_here',
      selfApproved: false,
      rungBy: 'Emeka Nwosu',
    })
    expect(event?.before).toMatchObject({ status: 'sent' })
    // Used once.
    const [used] = await t.db.select().from(approvals).where(eq(approvals.id, approval.data.id))
    expect(used?.usedEntityId).toBe(lineId)
  })

  it('lets the owner void after send at once, and never asks for an approval', async () => {
    await t.rpc(k.owner.cookie, 'pins/set', { pin: '8391', password: PASSWORD })
    const ownerTablet = await signIn(k.owner, '8391')
    const { checkId, lineId } = await sentChapman('11', ownerTablet)
    const target = { checkId, lineId, reason: 'changed_mind' }
    const asked = await approveHere('pos_void', target, femi.memberId, FEMI_PIN, ownerTablet)
    expect(asked.data.data?.code).toBe('APPROVAL_NOT_NEEDED')
    const voided = await rpc<PosCheck>(t, ownerTablet, 'pos/check/voidSent', {
      ...command(),
      ...target,
    })
    expect(voided.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'pos_check.line_voided_after_send', checkId)
    expect(event?.approverMemberId).toBeNull()
    expect(event?.after).toMatchObject({ selfApproved: true, rungBy: 'Adaeze Okafor' })
    const asks = await t.db
      .select({ id: approvals.id })
      .from(approvals)
      .where(
        and(
          eq(approvals.organizationId, k.orgId),
          eq(approvals.requesterMemberId, k.owner.memberId),
        ),
      )
    expect(asks).toHaveLength(0)
  })

  it('lets the F&B manager void after send on his own permission, with no second person', async () => {
    const { checkId, lineId } = await sentChapman('5', femiTablet)
    const voided = await rpc<PosCheck>(t, femiTablet, 'pos/check/voidSent', {
      ...command(),
      checkId,
      lineId,
      reason: 'wrong_table',
      note: 're-rung on table 6',
    })
    expect(voided.status).toBe(200)
    const [event] = await auditFor(t, k.orgId, 'pos_check.line_voided_after_send', checkId)
    expect(event?.approverMemberId).toBeNull()
    expect(event?.reason).toBe('Entered on the wrong table: re-rung on table 6')
    expect(event?.after).toMatchObject({ selfApproved: true, rungBy: 'Femi Adeyemi' })
    // An unsent line is removed without a manager, never voided after send.
    const outlet = calabash()
    const check = newId()
    await rpc(t, femiTablet, 'pos/check/open', {
      ...command(),
      id: check,
      outletId: outlet.id,
      tableId: outlet.tables.find((row) => row.name === '6')?.id,
      covers: 1,
    })
    const unsent = newId()
    await rpc(t, femiTablet, 'pos/check/addLines', {
      ...command(),
      checkId: check,
      lines: [{ id: unsent, itemId: itemId('Chapman'), seat: null, quantity: 1 }],
    })
    const refused = await rpc(t, femiTablet, 'pos/check/voidSent', {
      ...command(),
      checkId: check,
      lineId: unsent,
      reason: 'changed_mind',
    })
    expect(refused.data.data?.code).toBe('POS_CANT_CORRECT')
  })

  it('comps with a PIN proven offline: ₦0.00, the menu price as its value, re-checked at sync', async () => {
    const { checkId, lineId, total } = await sentChapman('7')
    const approvers = await rpc<PosApprovers>(t, tablet, 'pos/approvers', { propertyId: k.vi.id })
    const shown = approvers.data.approvers[0]
    expect(shown).toMatchObject({ name: 'Femi Adeyemi', role: 'F&B manager' })
    // The salt and sha256 of the offline key: never the sign-in PIN hash, never the key.
    expect(Object.keys(shown ?? {}).sort()).toEqual(
      ['memberId', 'name', 'offlineSalt', 'role', 'verifier'].sort(),
    )
    expect(shown?.verifier).toMatch(/^[0-9a-f]{64}$/)
    const [stored] = await t.db
      .select({ offlineKey: memberPins.offlineKey })
      .from(memberPins)
      .where(eq(memberPins.memberId, femi.memberId))
    const [salt = '', key = ''] = (stored?.offlineKey ?? '').split(':')
    expect(salt).toBe(shown?.offlineSalt)
    expect(createHash('sha256').update(Buffer.from(key, 'hex')).digest('hex')).toBe(shown?.verifier)
    // Only a tablet of the hotel gets them.
    expect(
      (await rpc(t, emeka.cookie, 'pos/approvers', { propertyId: k.vi.id })).data.data?.code,
    ).toBe('POS_NOT_A_DEVICE')

    // The tablet's command, made 3 minutes ago while offline, with Femi's proof of PIN.
    const late = new Date(Date.now() - 3 * 60_000).toISOString()
    const proofFor = (idempotencyKey: string, pinKey = key) =>
      createHmac('sha256', Buffer.from(pinKey, 'hex'))
        .update(
          offlineApprovalBinding({
            checkId,
            lineId,
            kind: 'pos_comp',
            reason: 'service_delay',
            value: total,
            idempotencyKey,
          }),
        )
        .digest('hex')
    const offline = (idempotencyKey = newId(), approver = femi.memberId) => ({
      propertyId: k.vi.id,
      idempotencyKey,
      occurredAt: late,
      checkId,
      lineId,
      reason: 'service_delay',
      note: 'during power cut',
      offlineApproverId: approver,
      offlinePinProof: proofFor(idempotencyKey),
    })
    // Online, or from a personal sign-in, naming an approver is refused: ask approveHere.
    const now = offline()
    expect(
      (await rpc(t, tablet, 'pos/check/comp', { ...now, occurredAt: new Date().toISOString() }))
        .data.data?.code,
    ).toBe('POS_NOT_OFFLINE')
    expect((await rpc(t, emeka.cookie, 'pos/check/comp', offline())).data.data?.code).toBe(
      'POS_NOT_OFFLINE',
    )
    // A proof missing or made without the right PIN is refused (Needs attention on the tablet).
    const { offlinePinProof: _proof, ...unproven } = offline()
    expect((await rpc(t, tablet, 'pos/check/comp', unproven)).status).toBe(400)
    const forged = offline()
    const bad = await rpc(t, tablet, 'pos/check/comp', {
      ...forged,
      offlinePinProof: proofFor(forged.idempotencyKey, '00'.repeat(32)),
    })
    expect(bad.status).toBe(403)
    expect(bad.data.data?.code).toBe('POS_PIN_NOT_PROVEN')
    expect(
      (await rpc(t, tablet, 'pos/check/comp', offline(newId(), emeka.memberId))).data.data?.code,
    ).toBe('SELF_APPROVAL')
    // A cashier can't approve: refused at sync.
    const cashier = await rpc(t, tablet, 'pos/check/comp', offline(newId(), halima.memberId))
    expect(cashier.data.data?.code).toBe('APPROVER_NOT_ELIGIBLE')

    const body = offline()
    const comped = await rpc<PosCheck>(t, tablet, 'pos/check/comp', body)
    expect(comped.status).toBe(200)
    expect(comped.data.total).toBe('0.00')
    expect(comped.data.lines[0]).toMatchObject({
      lineTotal: '0.00',
      status: 'sent',
      comp: { value: total, reason: 'Service delay: during power cut', byName: 'Emeka Nwosu' },
    })
    // Its own resend is a no-op; any other comp of the line is refused, even with an approval.
    expect((await rpc(t, tablet, 'pos/check/comp', body)).status).toBe(200)
    expect((await rpc(t, tablet, 'pos/check/comp', offline())).data.data?.code).toBe(
      'POS_CANT_CORRECT',
    )
    const [event, ...more] = await auditFor(t, k.orgId, 'pos_check.line_comped', checkId)
    expect(more).toHaveLength(0)
    expect(event?.after).toMatchObject({
      exception: 'pos_comp',
      amount: total,
      lineTotal: '0.00',
      approvalMethod: 'pin_offline',
      approverName: 'Femi Adeyemi',
    })
    const recorded = await t.db
      .select()
      .from(approvals)
      .where(and(eq(approvals.kind, 'pos_comp'), eq(approvals.usedEntityId, lineId)))
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({ method: 'pin_offline', approverMemberId: femi.memberId })
    // A comp doesn't reach the kitchen.
    const voids = await t.db
      .select()
      .from(posTickets)
      .where(and(eq(posTickets.checkId, checkId), eq(posTickets.kind, 'void')))
    expect(voids).toHaveLength(0)
  })

  it('refuses a second change to a voided line, and a void key that is a Send key', async () => {
    const { checkId, lineId } = await sentChapman('10', femiTablet)
    const sendKey = (
      await t.db
        .select({ key: posTickets.sendKey })
        .from(posTickets)
        .where(eq(posTickets.checkId, checkId))
    )[0]?.key
    const reused = await rpc(t, femiTablet, 'pos/check/voidSent', {
      ...command(),
      idempotencyKey: sendKey,
      checkId,
      lineId,
      reason: 'changed_mind',
    })
    expect(reused.data.data?.code).toBe('IDEMPOTENCY_CONFLICT')
    const first = { ...command(), checkId, lineId, reason: 'changed_mind' }
    expect((await rpc(t, femiTablet, 'pos/check/voidSent', first)).status).toBe(200)
    expect((await rpc(t, femiTablet, 'pos/check/voidSent', first)).status).toBe(200)
    expect(
      (await rpc(t, femiTablet, 'pos/check/voidSent', { ...first, idempotencyKey: newId() })).data
        .data?.code,
    ).toBe('POS_CANT_CORRECT')
  })

  it('shows the VOID ticket on the bar station’s kitchen display', async () => {
    const station = menu.stations.find((row) => row.name === 'BAR-2')?.id
    const registered = await t.call('/rpc/devices/register', {
      cookie: k.owner.cookie,
      body: {
        json: {
          name: 'KDS-VI-02',
          kind: 'kitchen_display',
          propertyId: k.vi.id,
          stationIds: [station],
        },
      },
    })
    const display = cookieNamed(registered, 'vento_device')
    const { checkId, lineId } = await sentChapman('9', femiTablet)
    await rpc(t, femiTablet, 'pos/check/voidSent', {
      ...command(),
      checkId,
      lineId,
      reason: 'changed_mind',
    })
    const shown = await rpc<KitchenBoard>(t, display, 'kitchen/board', undefined)
    if (shown.data.status !== 'ready') throw new Error(shown.data.status)
    const voids = shown.data.tickets.filter((ticket) => ticket.table === '9')
    expect(voids.map((ticket) => ticket.kind).sort()).toEqual(['order', 'void'])
    expect(voids.find((ticket) => ticket.kind === 'void')?.lines).toEqual([
      { quantity: 2, name: 'Chapman', seat: 1, note: null, modifiers: [] },
    ])
  })

  it('keeps other groups out', async () => {
    const { checkId, lineId } = await sentChapman('8')
    const theirs = await rpc(t, k.outsider.cookie, 'pos/check/voidSent', {
      ...command(),
      propertyId: k.otherHotel.id,
      checkId,
      lineId,
      reason: 'changed_mind',
    })
    expect(theirs.data.data?.code).toBe('POS_CHECK_NOT_FOUND')
    const vi = await rpc(t, k.outsider.cookie, 'pos/check/comp', {
      ...command(),
      checkId,
      lineId,
      reason: 'goodwill',
    })
    expect(vi.data.data?.code).toBe('PROPERTY_NOT_FOUND')
  })
})
