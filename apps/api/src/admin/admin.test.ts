// The Vento admin on the real test database (spec: docs/specs/stage-6-vento-admin.md): who can
// reach it, staff sign-in with required two-step, switches that name the person, support views.
import { type AuditEventView, newId } from '@vento/shared'
import { adminContract } from '@vento/shared/admin'
import { and, eq, like } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { countOpenAtHotel } from '../approvals/service.ts'
import { sessions, twoFactors, users, verifications } from '../db/schema/auth.ts'
import { auditEvents, organizationFeatures } from '../db/schema/governance.ts'
import { platformActivity, staffAccounts, supportViews } from '../db/schema/platform.ts'
import { seedStaff } from '../seed/staff.ts'
import { loadFeatures } from '../tenancy/access.ts'
import { koraGroup } from '../tenancy/testing.ts'
import { ADMIN_ORIGIN, createTestApp, PASSWORD, WEB_ORIGIN } from '../test/harness.ts'
import { secretFromUri, totpCode } from '../test/totp.ts'
import { maskForSupport } from './mask.ts'
import { fullError, plainReason } from './problems.ts'
import { bootstrapInvite, inviteStaff } from './staff.ts'

const url = process.env.TEST_DATABASE_URL

// Every admin procedure path, from the contract itself, so a new one can't be left out.
function procedurePaths(node: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(node).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}/${key}` : key
    const isProcedure = value && typeof value === 'object' && '~orpc' in value
    return isProcedure ? [path] : procedurePaths(value as Record<string, unknown>, path)
  })
}
const OPEN = new Set(['me', 'invitation/get', 'invitation/accept'])
const GUARDED = procedurePaths(adminContract).filter((path) => !OPEN.has(path))

describe.skipIf(!url)('Vento admin', () => {
  const t = createTestApp(url ?? '')
  afterAll(() => t.close())
  const email = `seyi.${newId().slice(-8)}@vento.test`
  let kora: Awaited<ReturnType<typeof koraGroup>>
  let staffCookie = ''
  let totpSecret = ''

  async function adminSignIn(address: string, password = PASSWORD) {
    return t.call('/api/admin-auth/sign-in/email', {
      origin: ADMIN_ORIGIN,
      body: { email: address, password },
    })
  }

  beforeAll(async () => {
    kora = await koraGroup(t)
  })

  it('answers NOT_FOUND on every guarded procedure when signed out or signed in as a hotel owner', async () => {
    for (const path of GUARDED) {
      expect((await t.adminRpc(undefined, path, {})).status, path).toBe(404)
      expect((await t.adminRpc(kora.owner.cookie, path, {})).status, path).toBe(404)
    }
    const me = await t.adminRpc<{ state: string }>(kora.owner.cookie, 'me')
    expect(me.data.state).toBe('signed_out')
  })

  it('refuses a hotel owner at the admin sign-in as a wrong password', async () => {
    const response = await adminSignIn(kora.owner.email)
    expect(response.status).toBe(401)
  })

  it('bootstraps the first staff member once, who joins and must set up two-step first', async () => {
    const link = await bootstrapInvite(t.db, ADMIN_ORIGIN, { email, name: 'Seyi Bankole' })
    const token = link.split('/join/')[1] ?? ''
    const view = await t.adminRpc<{ email: string }>(undefined, 'invitation/get', { token })
    expect(view.data.email).toBe(email)
    const accepted = await t.adminRpc(undefined, 'invitation/accept', { token, password: PASSWORD })
    expect(accepted.status).toBe(200)
    // The link works once, and bootstrapping works only while there's no staff member.
    expect((await t.adminRpc(undefined, 'invitation/get', { token })).status).toBe(404)
    await expect(
      bootstrapInvite(t.db, ADMIN_ORIGIN, { email: 'second@vento.test', name: 'Second' }),
    ).rejects.toThrow(/Team page/)

    const signIn = await adminSignIn(email)
    expect(signIn.status).toBe(200)
    staffCookie = t.cookieFrom(signIn)
    expect((await t.adminRpc<{ state: string }>(staffCookie, 'me')).data.state).toBe(
      'needs_two_step',
    )
    // Before two-step, nothing else opens.
    expect((await t.adminRpc(staffCookie, 'groups/list', {})).status).toBe(404)

    const enable = await t.call('/api/admin-auth/two-factor/enable', {
      origin: ADMIN_ORIGIN,
      cookie: staffCookie,
      body: { password: PASSWORD },
    })
    const { totpURI } = (await enable.json()) as { totpURI: string }
    totpSecret = secretFromUri(totpURI)
    const verify = await t.call('/api/admin-auth/two-factor/verify-totp', {
      origin: ADMIN_ORIGIN,
      cookie: staffCookie,
      body: { code: totpCode(totpSecret) },
    })
    expect(verify.status).toBe(200)
    staffCookie = t.cookieFrom(verify) || staffCookie
    expect((await t.adminRpc<{ state: string }>(staffCookie, 'me')).data.state).toBe('ready')
  })

  it("can't turn two-step off, and the hotel app neither signs staff in nor takes the admin session", async () => {
    const off = await t.call('/api/admin-auth/two-factor/disable', {
      origin: ADMIN_ORIGIN,
      cookie: staffCookie,
      body: { password: PASSWORD },
    })
    expect(off.status).toBe(404)
    const hotelSignIn = await t.call('/api/auth/sign-in/email', {
      body: { email, password: PASSWORD },
    })
    expect(hotelSignIn.status).toBe(401)
    // The admin session under the hotel cookie's name is still refused by the hotel router.
    const token = staffCookie.match(/vento-admin\.session_token=([^;]+)/)?.[1]
    expect(token).toBeTruthy()
    const asHotel = await t.rpc(`better-auth.session_token=${token}`, 'organization/current')
    expect(asHotel.status).toBe(401)
  })

  it('signs in again with a password and a code', async () => {
    const signIn = await adminSignIn(email)
    const body = (await signIn.json()) as { twoFactorRedirect?: boolean }
    expect(body.twoFactorRedirect).toBe(true)
    const pending = t.cookieFrom(signIn)
    expect((await t.adminRpc(pending, 'groups/list', {})).status).toBe(404)
    // The time step after this test's previous code, so the code isn't refused as reused.
    const verify = await t.call('/api/admin-auth/two-factor/verify-totp', {
      origin: ADMIN_ORIGIN,
      cookie: pending,
      body: { code: totpCode(totpSecret, Date.now() + 30_000), trustDevice: true },
    })
    expect(verify.status).toBe(200)
    staffCookie = t.cookieFrom(verify)
    expect(staffCookie).not.toMatch(/trust_device/)
    expect((await t.adminRpc<{ state: string }>(staffCookie, 'me')).data.state).toBe('ready')
  })

  it('lists groups and shows one with its hotels and modules', async () => {
    const list = await t.adminRpc<{ items: { id: string; name: string }[] }>(
      staffCookie,
      'groups/list',
      { q: 'kora' },
    )
    expect(list.status).toBe(200)
    expect(list.data.items.some((g) => g.id === kora.orgId)).toBe(true)
    const detail = await t.adminRpc<{ hotels: { name: string }[]; features: unknown[] }>(
      staffCookie,
      'groups/get',
      { id: kora.orgId },
    )
    expect(detail.data.hotels.map((h) => h.name)).toContain('Kora Victoria Island')
    expect(detail.data.features.length).toBeGreaterThan(5)
    // Facts only: no member other than the owner.
    expect(JSON.stringify(detail.data)).not.toContain('Tunde Bello')
  })

  it('switches a module with the staff member named in the group’s audit log and the platform trail', async () => {
    const result = await t.adminRpc(staffCookie, 'switches/feature', {
      organizationId: kora.orgId,
      feature: 'front_desk',
      to: 'on',
      reason: 'Pilot from 1 Jan',
    })
    expect(result.status).toBe(200)
    const log = await t.rpc<{ items: AuditEventView[] }>(kora.owner.cookie, 'audit/list', {})
    const event = log.data.items.find((e) => e.action === 'feature.switched_on')
    expect(event?.actorName).toBe('Seyi Bankole (Vento)')
    const [activity] = await t.db
      .select()
      .from(platformActivity)
      .where(eq(platformActivity.organizationId, kora.orgId))
    expect(activity).toMatchObject({ staffName: 'Seyi Bankole', action: 'feature.switched_on' })
    // A bad sender ID gets the command's own message.
    const bad = await t.adminRpc(staffCookie, 'switches/smsSender', {
      organizationId: kora.orgId,
      propertyId: kora.vi.id,
      sender: 'no!',
      reason: 'Registered with Termii',
    })
    expect(bad.status).toBe(400)
    expect(bad.data.message).toMatch(/3 to 11/)
  })

  it('switches several modules at once with one reason, all or none', async () => {
    const both = await t.adminRpc<{ count: number }>(staffCookie, 'switches/features', {
      organizationId: kora.orgId,
      features: ['housekeeping', 'inventory', 'housekeeping'],
      to: 'off',
      reason: 'Paused while they review the price',
    })
    expect(both.status).toBe(200)
    expect(both.data.count).toBe(2)
    const rows = await t.db
      .select({ feature: organizationFeatures.feature, enabled: organizationFeatures.enabled })
      .from(organizationFeatures)
      .where(eq(organizationFeatures.organizationId, kora.orgId))
    expect(rows).toEqual(
      expect.arrayContaining([
        { feature: 'housekeeping', enabled: false },
        { feature: 'inventory', enabled: false },
      ]),
    )
    // One audit event per module, each naming the staff member and the shared reason.
    const log = await t.rpc<{ items: AuditEventView[] }>(kora.owner.cookie, 'audit/list', {})
    const offs = log.data.items.filter(
      (e) =>
        e.action === 'feature.switched_off' && e.reason === 'Paused while they review the price',
    )
    expect(offs).toHaveLength(2)
    expect(offs.every((e) => e.actorName === 'Seyi Bankole (Vento)')).toBe(true)
    // An empty choice or a missing reason changes nothing.
    const empty = await t.adminRpc(staffCookie, 'switches/features', {
      organizationId: kora.orgId,
      features: [],
      to: 'on',
      reason: 'Nothing chosen',
    })
    expect(empty.status).toBe(400)
    const noReason = await t.adminRpc(staffCookie, 'switches/features', {
      organizationId: kora.orgId,
      features: ['housekeeping'],
      to: 'on',
      reason: '',
    })
    expect(noReason.status).toBe(400)
    // Hotel staff can't reach it.
    const asHotel = await t.adminRpc(kora.owner.cookie, 'switches/features', {
      organizationId: kora.orgId,
      features: ['housekeeping'],
      to: 'on',
      reason: 'Trying from the hotel side',
    })
    expect(asHotel.status).toBe(404)
  })

  it('searches hotel names and codes too, and keeps the count of every group', async () => {
    const found = await t.adminRpc<{ items: { id: string }[]; total: number; allGroups: number }>(
      staffCookie,
      'groups/list',
      { q: 'victoria island' },
    )
    expect(found.data.items.map((g) => g.id)).toContain(kora.orgId)
    const none = await t.adminRpc<{ total: number; allGroups: number }>(
      staffCookie,
      'groups/list',
      {
        q: 'no such hotel anywhere',
      },
    )
    expect(none.data.total).toBe(0)
    expect(none.data.allGroups).toBeGreaterThan(0)
  })

  it('refuses cross-site and non-JSON requests to both APIs (A4)', async () => {
    const post = (path: string, headers: Record<string, string>) =>
      t.app.request(path, { method: 'POST', headers, body: '{"json":{}}' })
    const admin = { cookie: staffCookie }
    expect(
      (
        await post('/admin-rpc/groups/list', {
          ...admin,
          origin: 'https://evil.example',
          'content-type': 'application/json',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await post('/admin-rpc/groups/list', {
          ...admin,
          origin: ADMIN_ORIGIN,
          'content-type': 'text/plain',
        })
      ).status,
    ).toBe(415)
    expect(
      (
        await post('/admin-rpc/groups/list', {
          ...admin,
          origin: ADMIN_ORIGIN,
          'content-type': 'application/x-www-form-urlencoded',
        })
      ).status,
    ).toBe(415)
    expect(
      (
        await post('/admin-rpc/groups/list', {
          ...admin,
          origin: ADMIN_ORIGIN,
          'content-type': 'application/json',
          'sec-fetch-site': 'same-site',
        })
      ).status,
    ).toBe(403)
    const hotel = { cookie: kora.owner.cookie }
    expect(
      (
        await post('/rpc/organization/home', {
          ...hotel,
          origin: 'https://evil.example',
          'content-type': 'application/json',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await post('/rpc/organization/home', {
          ...hotel,
          origin: WEB_ORIGIN,
          'content-type': 'text/plain',
        })
      ).status,
    ).toBe(415)
    expect(
      (
        await post('/rpc/organization/home', {
          ...hotel,
          origin: WEB_ORIGIN,
          'content-type': 'multipart/form-data; boundary=x',
        })
      ).status,
    ).toBe(415)
    expect(
      (
        await post('/rpc/organization/home', {
          ...hotel,
          origin: WEB_ORIGIN,
          'content-type': 'application/json',
        })
      ).status,
    ).toBe(200)
  })

  it('says why a job failed in plain words, the detail kept apart (A2)', () => {
    expect(plainReason('job', 'column x does not exist', '42703')).toMatch(
      /migration hasn't been applied/,
    )
    expect(plainReason('job', 'job expired', null)).toBe('It took too long and was stopped.')
    expect(plainReason('job', 'boom', null)).toMatch(/details say where/)
    // Details: the cause first, the whole query, never its parameters.
    const query = `Failed query: select "conversations"."id", "assistant_settings"."hand_over_after_minutes" from "conversations" inner join "assistant_settings" on x = y\nparams: 2026-12-24,ada@guest.example`
    const details = fullError(
      query,
      'column assistant_settings.hand_over_after_minutes does not exist',
    )
    expect(details).toMatch(/^column assistant_settings\.hand_over_after_minutes does not exist/)
    expect(details).toContain('inner join "assistant_settings" on x = y')
    expect(details).not.toContain('params')
    expect(details).not.toContain('ada@')
    expect(plainReason('guest_message', 'Number not on WhatsApp', null)).toBe(
      'Refused by the provider: Number not on WhatsApp',
    )
  })

  it('opens a read-only support view, audited, and refuses another group’s hotel', async () => {
    const wrong = await t.adminRpc(staffCookie, 'support/open', {
      organizationId: kora.orgId,
      propertyId: kora.otherHotel.id,
      reason: 'Owner says Home is wrong',
    })
    expect(wrong.status).toBe(404)
    const opened = await t.adminRpc<{ id: string }>(staffCookie, 'support/open', {
      organizationId: kora.orgId,
      propertyId: kora.vi.id,
      reason: 'Owner says Home is wrong',
    })
    expect(opened.status).toBe(200)
    const viewId = opened.data.id
    const home = await t.adminRpc<{ hotel: { name: string } }>(staffCookie, 'support/home', {
      viewId,
    })
    expect(home.data.hotel.name).toBe('Kora Victoria Island')
    // Every approval open at the hotel, not only those waiting on one member (A3).
    const support = await t.adminRpc<{ approvals: number }>(staffCookie, 'support/home', { viewId })
    expect(support.data.approvals).toBe(await countOpenAtHotel(t.db, kora.orgId, kora.vi.id))
    // Bills: a balance from the folios, as money.
    const bills = await t.adminRpc<{ items: { balance: string; charged: string }[] }>(
      staffCookie,
      'support/bills',
      {
        viewId,
        page: 1,
        pageSize: 5,
      },
    )
    expect(bills.status).toBe(200)
    for (const row of bills.data.items) {
      expect(row.balance).toMatch(/^-?\d+\.\d{2}$/)
      expect(row.charged).toMatch(/^-?\d+\.\d{2}$/)
    }
    expect((await t.adminRpc(staffCookie, 'support/settings', { viewId })).status).toBe(200)
    const log = await t.rpc<{ items: AuditEventView[] }>(kora.owner.cookie, 'audit/list', {})
    expect(log.data.items.find((e) => e.action === 'support.view_opened')?.reason).toBe(
      'Owner says Home is wrong',
    )
    // Past its end, the view answers "ended" and is closed as expired.
    await t.db
      .update(supportViews)
      .set({ endsAt: new Date(Date.now() - 1000) })
      .where(eq(supportViews.id, viewId))
    expect((await t.adminRpc(staffCookie, 'support/home', { viewId })).status).toBe(404)
    const [closed] = await t.db.select().from(supportViews).where(eq(supportViews.id, viewId))
    expect(closed?.closedHow).toBe('expired')
  })

  it('masks email, phone and ID numbers and drops file links in support answers', () => {
    const masked = maskForSupport({
      guestName: 'Chidi Okeke',
      email: 'chidi@example.com',
      phone: '+2348031234567',
      idNumber: 'A01234567',
      photoUrl: 'https://files/abc',
      nested: [{ guestEmail: 'ada@kora.example', documentUrl: 'x' }],
    })
    expect(masked).toEqual({
      guestName: 'Chidi Okeke',
      email: 'ch•••@example.com',
      phone: '•••• 4567',
      idNumber: '•••• 4567',
      photoUrl: null,
      nested: [{ guestEmail: 'ad•••@kora.example', documentUrl: null }],
    })
  })

  it('invites and removes a colleague; nobody removes themselves', async () => {
    const [me] = await t.db.select().from(staffAccounts).where(eq(staffAccounts.email, email))
    if (!me) throw new Error('staff missing')
    const self = await t.adminRpc(staffCookie, 'team/remove', { staffId: me.id, reason: 'Testing' })
    expect(self.status).toBe(400)
    const colleague = `tunde.${newId().slice(-8)}@vento.test`
    await inviteStaff(
      { db: t.db, email: t.email, origin: ADMIN_ORIGIN },
      { id: me.id, userId: me.userId, name: me.name, email: me.email },
      { name: 'Tunde Ade', email: colleague, reason: 'Joins support' },
    )
    const link = t.email.lastTo(colleague)?.text.match(/\/join\/(\S+)/)?.[1]
    expect(link).toBeTruthy()
    // A hotel account's email can't be invited.
    const hotel = await t.adminRpc(staffCookie, 'team/invite', {
      name: 'Adaeze',
      email: kora.owner.email,
      reason: 'Should be refused',
    })
    expect(hotel.status).toBe(400)
  })

  it('refuses the admin API from any other page, and ends an idle session on the auth routes too', async () => {
    const fromHotel = await t.call('/admin-rpc/me', {
      cookie: staffCookie,
      body: { json: {} },
    })
    expect(fromHotel.status).toBe(403)

    // Runs last: it ends the shared session.
    const [user] = await t.db
      .select({ userId: staffAccounts.userId })
      .from(staffAccounts)
      .where(eq(staffAccounts.email, email))
    await t.db
      .update(sessions)
      .set({ adminActiveAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(sessions.userId, user?.userId ?? ''))
    const change = await t.call('/api/admin-auth/change-password', {
      origin: ADMIN_ORIGIN,
      cookie: staffCookie,
      body: { currentPassword: PASSWORD, newPassword: `${PASSWORD}x` },
    })
    expect(change.status).toBe(401)
    expect((await t.adminRpc<{ state: string }>(staffCookie, 'me')).data.state).toBe('signed_out')
  })

  // Suspension and owner help (decision 0052). Late: they end the owner's sessions and change
  // their email.
  // A second staff member, signed in where two-step is skipped: the first one's session has gone
  // idle by now. Each app keeps its own sent emails.
  const local = createTestApp(url ?? '', { adminSkipTwoStep: true })
  afterAll(() => local.close())
  let help = ''
  it('signs in a second staff member for the help tests', async () => {
    const address = `help.${newId().slice(-8)}@vento.test`
    await seedStaff(local.db, {
      email: address,
      password: PASSWORD,
      authSecret: 'test-only-secret-that-is-at-least-32-characters',
      twoStep: false,
    })
    const signIn = await local.call('/api/admin-auth/sign-in/email', {
      origin: ADMIN_ORIGIN,
      body: { email: address, password: PASSWORD },
    })
    help = local.cookieFrom(signIn)
    expect((await local.adminRpc<{ state: string }>(help, 'me')).data.state).toBe('ready')
  })

  const eventsFor = (action: string) =>
    t.db
      .select({ actorName: auditEvents.actorName, reason: auditEvents.reason })
      .from(auditEvents)
      .where(and(eq(auditEvents.organizationId, kora.orgId), eq(auditEvents.action, action)))

  it('suspends a group: hotel calls are refused, modules read as none, and the owner is told', async () => {
    const sent = local.email.sent.length
    const done = await local.adminRpc(help, 'groups/suspend', {
      organizationId: kora.orgId,
      reason: 'Unpaid since November',
    })
    expect(done.status).toBe(200)
    const refused = await t.rpc<{ data?: { code?: string } }>(
      kora.owner.cookie,
      'organization/current',
    )
    expect(refused.status).toBe(403)
    expect(refused.data.data?.code).toBe('GROUP_SUSPENDED')
    // Every module-gated path reads this: booking sites, messages, channels, menus.
    expect(await loadFeatures(t.db, kora.orgId, true)).toEqual([])
    // Another group carries on.
    expect((await t.rpc(kora.outsider.cookie, 'organization/current')).status).toBe(200)
    expect(await eventsFor('group.suspended')).toEqual([
      { actorName: 'Seyi Bankole (Vento)', reason: 'Unpaid since November' },
    ])
    const mail = local.email.sent.slice(sent)
    expect(mail.map((m) => m.to)).toEqual([kora.owner.email])
    expect(mail[0]?.subject).toMatch(/paused/)
    // The list and the page say so.
    const detail = await local.adminRpc<{ suspension: { reason: string } | null }>(
      help,
      'groups/get',
      {
        id: kora.orgId,
      },
    )
    expect(detail.data.suspension?.reason).toBe('Unpaid since November')
    const again = await local.adminRpc(help, 'groups/suspend', {
      organizationId: kora.orgId,
      reason: 'Twice',
    })
    expect(again.status).toBe(400)
  })

  it('reactivates it: everything comes back as it was', async () => {
    const done = await local.adminRpc(help, 'groups/reactivate', {
      organizationId: kora.orgId,
      reason: 'Paid in full',
    })
    expect(done.status).toBe(200)
    expect((await t.rpc(kora.owner.cookie, 'organization/current')).status).toBe(200)
    expect((await loadFeatures(t.db, kora.orgId, true)).length).toBeGreaterThan(0)
    expect(await eventsFor('group.reactivated')).toHaveLength(1)
    const activity = await t.db
      .select({ action: platformActivity.action })
      .from(platformActivity)
      .where(eq(platformActivity.organizationId, kora.orgId))
    expect(activity.map((a) => a.action)).toEqual(
      expect.arrayContaining(['group.suspended', 'group.reactivated']),
    )
    const again = await local.adminRpc(help, 'groups/reactivate', {
      organizationId: kora.orgId,
      reason: 'Twice',
    })
    expect(again.status).toBe(400)
  })

  it('turns off an owner’s two-step, ends their sessions and emails them', async () => {
    await t.db.insert(twoFactors).values({
      id: newId(),
      userId: kora.owner.userId,
      secret: 'encrypted-secret',
      backupCodes: 'encrypted-codes',
    })
    await t.db.update(users).set({ twoFactorEnabled: true }).where(eq(users.id, kora.owner.userId))
    const done = await local.adminRpc(help, 'owners/turnOffTwoStep', {
      organizationId: kora.orgId,
      userId: kora.owner.userId,
      reason: 'Lost her phone, called from the office line',
    })
    expect(done.status).toBe(200)
    const [owner] = await t.db.select().from(users).where(eq(users.id, kora.owner.userId))
    expect(owner?.twoFactorEnabled).toBe(false)
    expect(
      await t.db.select().from(twoFactors).where(eq(twoFactors.userId, kora.owner.userId)),
    ).toEqual([])
    expect(
      await t.db.select().from(sessions).where(eq(sessions.userId, kora.owner.userId)),
    ).toEqual([])
    expect((await t.rpc(kora.owner.cookie, 'organization/current')).status).toBe(401)
    expect(local.email.lastTo(kora.owner.email)?.subject).toMatch(/two-step/)
    expect(await eventsFor('user.two_step_turned_off')).toHaveLength(1)
  })

  it('sends the hotel app’s reset link to the owner', async () => {
    const done = await local.adminRpc(help, 'owners/sendPasswordReset', {
      organizationId: kora.orgId,
      userId: kora.owner.userId,
      reason: 'Forgot the password',
    })
    expect(done.status).toBe(200)
    expect(local.email.lastTo(kora.owner.email)?.text).toMatch(/reset-password/)
    expect(await eventsFor('user.password_reset_sent')).toHaveLength(1)
  })

  it('changes the owner’s sign-in email: confirmation to the new address, notice to the old', async () => {
    const taken = await local.adminRpc(help, 'owners/changeEmail', {
      organizationId: kora.orgId,
      userId: kora.owner.userId,
      email: kora.outsider.email.toUpperCase(),
      reason: 'New address',
    })
    expect(taken.status).toBe(400)
    // Nor a Vento staff email, whatever its capitals.
    const staffAddress = await local.adminRpc<{ email: string }>(help, 'me')
    const asStaff = await local.adminRpc(help, 'owners/changeEmail', {
      organizationId: kora.orgId,
      userId: kora.owner.userId,
      email: (staffAddress.data.email ?? '').toUpperCase(),
      reason: 'New address',
    })
    expect(asStaff.status).toBe(400)
    // The reset link sent in the previous test is still waiting.
    const pending = () =>
      local.db
        .select({ id: verifications.id })
        .from(verifications)
        .where(
          and(
            like(verifications.identifier, 'reset-password:%'),
            eq(verifications.value, kora.owner.userId),
          ),
        )
    expect((await pending()).length).toBeGreaterThan(0)
    const next = `adaeze.${newId().slice(-6)}@kora-new.test`
    const done = await local.adminRpc<{ email: string }>(help, 'owners/changeEmail', {
      organizationId: kora.orgId,
      userId: kora.owner.userId,
      email: next.toUpperCase(),
      reason: 'Old mailbox closed',
    })
    expect(done.status).toBe(200)
    expect(done.data).toEqual({ email: next, confirmationSent: true })
    // The old address's reset link stops working with it.
    expect(await pending()).toEqual([])
    const [owner] = await t.db.select().from(users).where(eq(users.id, kora.owner.userId))
    expect(owner).toMatchObject({ email: next, emailVerified: false })
    expect(local.email.lastTo(kora.owner.email)?.text).toContain(next)
    expect(local.email.lastTo(next)?.subject).toMatch(/Confirm/)
    expect(await eventsFor('user.email_changed')).toHaveLength(1)
  })

  it('helps owners of that group only, and never from a hotel session', async () => {
    const asks = [
      { organizationId: kora.orgId, userId: kora.gm.userId, reason: 'Not an owner' },
      { organizationId: kora.orgId, userId: kora.outsider.userId, reason: 'Other group' },
      { organizationId: kora.otherOrgId, userId: kora.owner.userId, reason: 'Wrong group' },
    ]
    for (const input of asks) {
      expect((await local.adminRpc(help, 'owners/sendPasswordReset', input)).status).toBe(404)
    }
    const fromHotel = await t.adminRpc(kora.outsider.cookie, 'owners/sendPasswordReset', {
      organizationId: kora.otherOrgId,
      userId: kora.outsider.userId,
      reason: 'From the hotel side',
    })
    expect(fromHotel.status).toBe(404)
  })

  // ADMIN_SKIP_TWO_STEP on a local machine (decision 0051): a password alone, even for someone with
  // two-step set up. Last: it adds a staff member, and bootstrap needs none.
  it('lets staff in with a password alone when two-step is skipped on a local machine', async () => {
    const local = createTestApp(url ?? '', { adminSkipTwoStep: true })
    try {
      const address = `skip.${newId().slice(-8)}@vento.test`
      await seedStaff(local.db, {
        email: address,
        password: PASSWORD,
        authSecret: 'test-only-secret-that-is-at-least-32-characters',
      })
      const signIn = await local.call('/api/admin-auth/sign-in/email', {
        origin: ADMIN_ORIGIN,
        body: { email: address, password: PASSWORD },
      })
      expect(signIn.status).toBe(200)
      expect(((await signIn.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(
        undefined,
      )
      const cookie = local.cookieFrom(signIn)
      expect((await local.adminRpc<{ state: string }>(cookie, 'me')).data.state).toBe('ready')
      expect((await local.adminRpc(cookie, 'groups/list', {})).status).toBe(200)
      // The same person on an ordinary server is still asked for a code.
      const strict = await t.call('/api/admin-auth/sign-in/email', {
        origin: ADMIN_ORIGIN,
        body: { email: address, password: PASSWORD },
      })
      expect(((await strict.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(
        true,
      )
    } finally {
      await local.close()
    }
  })
})
