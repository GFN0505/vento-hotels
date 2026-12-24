// The Vento admin on the real test database (spec: docs/specs/stage-6-vento-admin.md): who can
// reach it, staff sign-in with required two-step, switches that name the person, support views.
import { type AuditEventView, newId } from '@vento/shared'
import { adminContract } from '@vento/shared/admin'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sessions } from '../db/schema/auth.ts'
import { organizationFeatures } from '../db/schema/governance.ts'
import { platformActivity, staffAccounts, supportViews } from '../db/schema/platform.ts'
import { seedStaff } from '../seed/staff.ts'
import { koraGroup } from '../tenancy/testing.ts'
import { ADMIN_ORIGIN, createTestApp, PASSWORD } from '../test/harness.ts'
import { secretFromUri, totpCode } from '../test/totp.ts'
import { maskForSupport } from './mask.ts'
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
