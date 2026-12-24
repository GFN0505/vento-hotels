// How long a hotel-app session lasts (docs/DOMAIN.md "Session"): "Keep me signed in" keeps one
// 30 days and renews it while it's used, at most once a day; unticked, it lasts a day from sign-in
// and ends with the browser. Neither ends after an hour of use.
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sessions } from '../db/schema/auth.ts'
import { createTestApp, PASSWORD } from '../test/harness.ts'

const url = process.env.TEST_DATABASE_URL
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

describe.skipIf(!url)('session length', () => {
  const t = createTestApp(url ?? '')
  let email = ''
  beforeAll(async () => {
    email = (await t.signUp('Ngozi Session')).email
  })
  afterAll(() => t.close())

  async function signIn(rememberMe: boolean) {
    const response = await t.call('/api/auth/sign-in/email', {
      body: { email, password: PASSWORD, rememberMe },
    })
    expect(response.ok).toBe(true)
    const cookie = t.cookieFrom(response)
    const token = decodeURIComponent(cookie.match(/session_token=([^.;]+)/)?.[1] ?? '')
    const [row] = await t.db.select().from(sessions).where(eq(sessions.token, token))
    if (!row) throw new Error('no session row')
    return { cookie, row }
  }

  const stillSignedIn = async (cookie: string) => {
    const response = await t.call('/api/auth/get-session', { cookie })
    return Boolean(((await response.json()) as { session?: unknown } | null)?.session)
  }

  it('keeps a "Keep me signed in" session 30 days, renewed while it is used', async () => {
    const { cookie, row } = await signIn(true)
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * DAY)
    // Used again after two days, with an hour left: renewed for another 30 days.
    await t.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() + HOUR), updatedAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(sessions.id, row.id))
    expect(await stillSignedIn(cookie)).toBe(true)
    const [after] = await t.db.select().from(sessions).where(eq(sessions.id, row.id))
    expect((after?.expiresAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(29 * DAY)
  })

  it('keeps an unticked session a day from sign-in, so an hour of use never ends it', async () => {
    const { cookie, row } = await signIn(false)
    const left = row.expiresAt.getTime() - Date.now()
    expect(left).toBeGreaterThan(23 * HOUR)
    expect(left).toBeLessThanOrEqual(DAY)
    expect(await stillSignedIn(cookie)).toBe(true)
  })
})
