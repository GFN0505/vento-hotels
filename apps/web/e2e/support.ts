// Shared helpers for browser tests: reading emails from the local outbox, signing in, setting up a
// hotel group, and the accessibility check every page must pass (docs/UX-STANDARD.md, section 5).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page } from '@playwright/test'
import { OUTBOX } from '../playwright.config'

export const PASSWORD = 'Correct-horse-42!'

type OutboxEmail = { to: string; subject: string; text: string }

// One unreadable file must not fail every later test that reads the outbox.
function readEmail(path: string): OutboxEmail | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as OutboxEmail
  } catch {
    return undefined
  }
}

export async function linkFromEmail(email: string, subject: RegExp): Promise<string> {
  // The API saves emails as files in the outbox; poll briefly for this person's message.
  for (let attempt = 0; attempt < 50; attempt++) {
    const files = (() => {
      try {
        return readdirSync(OUTBOX)
          .filter((f) => f.endsWith('.json'))
          .sort()
      } catch {
        return []
      }
    })()
    for (const file of files.reverse()) {
      const message = readEmail(join(OUTBOX, file))
      if (!message) continue
      const match = message.to === email && subject.test(message.subject)
      const link = match ? message.text.match(/https?:\/\/\S+/)?.[0] : undefined
      if (link) return link
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`No email matching ${subject} for ${email}`)
}

export async function signIn(page: Page, email: string, password: string) {
  await page.goto('/sign-in')
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

// Creates an owner; ends on "Check your inbox", before the email is confirmed.
export async function signUpOwner(page: Page, tag: string): Promise<string> {
  const email = `owner.${tag}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@example.test`
  await page.goto('/get-started')
  await page.getByLabel('Full name').fill('Adaeze Okafor')
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Create a password').fill(PASSWORD)
  await page.getByLabel('Confirm password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible()
  return email
}

// Creates an owner, confirms their email and sets up Kora Hotels Group; ends signed in on home.
export async function signUpOwnerWithGroup(page: Page, tag: string): Promise<string> {
  const email = await signUpOwner(page, tag)
  await page.goto(await linkFromEmail(email, /Confirm your email/))
  await page.getByLabel('Group name').fill('Kora Hotels Group')
  await page.getByLabel('Company', { exact: true }).fill('Kora Hospitality Ltd')
  await page.getByLabel('First hotel').fill('Kora Victoria Island')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(
    page.getByRole('heading', { name: /^Good (morning|afternoon|evening)/ }),
  ).toBeVisible()
  return email
}

// Switches the page to dark mode the way a person's profile choice will.
export async function switchToDarkMode(page: Page) {
  await page.evaluate(() => localStorage.setItem('vento.theme', 'dark'))
  await page.reload()
}

// Fails the test on any WCAG 2.2 A/AA violation axe can detect, listing each one clearly. Waits for
// entrance animations to finish first, so contrast is measured on the settled page.
export async function expectAccessible(page: Page) {
  // Settled means no entrance animation running, checked again a moment later: content that arrives
  // from the API after the first check starts its own fade-in, and contrast mid-fade isn't real.
  const settled = () =>
    page.waitForFunction(() =>
      document
        .getAnimations()
        .every(
          (a) =>
            a.playState !== 'running' ||
            a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
        ),
    )
  await settled()
  await new Promise((resolve) => setTimeout(resolve, 300))
  await settled()
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const problems = results.violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.map((n) => n.target.join(' ')).join('\n    ')}`,
  )
  expect(problems, `Accessibility problems on ${page.url()}`).toEqual([])
  // Nothing wider than the screen (docs/UX-STANDARD.md, section 6): a long email or name that
  // pushes the page sideways also zooms phones out and hides bottom sheets.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(overflow, `Page scrolls sideways on ${page.url()}`).toBeLessThanOrEqual(0)
}

// On an empty Rooms page (the builder): Standard Queen 301–314 and Deluxe King 401–414, with 414
// switched to Standard Queen in the preview; 28 rooms in all.
export async function buildRooms(page: Page) {
  await page.getByLabel('Name', { exact: true }).first().fill('Standard Queen')
  await page.getByLabel('Bed').first().selectOption('queen')
  await page.getByRole('button', { name: 'Add type' }).click()
  await page.getByLabel('Name', { exact: true }).nth(1).fill('Deluxe King')
  await page.getByLabel('Max guests').nth(1).fill('3')
  await page.getByLabel('First floor, line 1').fill('3')
  await page.getByLabel('Last floor, line 1').fill('3')
  await page.getByLabel('Last number, line 1').fill('14')
  await page.getByRole('button', { name: 'Add line' }).click()
  await page.getByLabel('Line 2 · Room type').selectOption({ label: 'Deluxe King' })
  await page.getByLabel('First floor, line 2').fill('4')
  await page.getByLabel('Last floor, line 2').fill('4')
  await page.getByLabel('Last number, line 2').fill('14')
  // Room 414 becomes a Standard Queen in the preview.
  await page.getByRole('button', { name: 'Room 414, Deluxe King' }).click()
  await page.getByLabel('Type', { exact: true }).selectOption({ label: 'Standard Queen' })
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('button', { name: 'Create 28 rooms' }).click()
  await expect(page.getByText('28 rooms created at Kora Victoria Island')).toBeVisible()
}

// A plain square PNG of one colour, e.g. a hotel logo to upload.
export function solidPng(size: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const out = Buffer.alloc(12 + data.length)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), 8 + data.length)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 2, 0, 0, 0], 8) // 8-bit RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 0x3c)])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// Loads the demo group (docs/journeys/README.md) under its own name and email domain, so specs
// can share the test database. Returns the domain people sign in with.
// Analytics' history and bookings to come cost each seed several seconds, so specs leave them out
// unless they need them (`analyticsHistory: true`); `pnpm db:seed` keeps them in.
export function seedDemoGroup(
  tag: string,
  password: string,
  options: { analyticsHistory?: boolean } = {},
): string {
  const run = `${tag}-${Date.now().toString(36)}`
  const domain = `kora-${run}.example`
  execFileSync('node', [fileURLToPath(new URL('../../api/src/seed/cli.ts', import.meta.url))], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      ALLOW_DEV_GUEST_DATA_KEY: 'true',
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      DEMO_PASSWORD: password,
      DEMO_SLUG: `kora-${run}`,
      DEMO_EMAIL_DOMAIN: domain,
      DEMO_ANALYTICS_HISTORY: options.analyticsHistory ? 'true' : 'false',
    },
    stdio: 'pipe',
  })
  return domain
}

// The statement the demo seed writes for the owner to upload (brick 11), dated from the seed's
// business date: today in Lagos (apps/api/src/seed/statements.ts, fixtureName).
export function seededStatement(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
  const [year, month, day] = today.split('-')
  const months = [
    'jan',
    'feb',
    'mar',
    'apr',
    'may',
    'jun',
    'jul',
    'aug',
    'sep',
    'oct',
    'nov',
    'dec',
  ]
  const name = `zenith-4471-${Number(day)}-${months[Number(month) - 1]}-${year}.xlsx`
  return fileURLToPath(new URL(`../../api/src/seed/files/${name}`, import.meta.url))
}

// Picks an option in a Combobox (components/ui/combobox.tsx) by typing part of it, as people do.
export async function choose(scope: Page | Locator, label: string, option: string) {
  const box = scope.getByRole('combobox', { name: label, exact: true })
  await box.fill(option)
  await scope.getByRole('option', { name: option, exact: true }).click()
  await expect(box).toHaveValue(option)
}

// A stay of `nights` from `arrival` that misses the demo's Festive season at Kora Victoria Island
// (18 Dec 2026 – 2 Jan 2027, higher prices and a 2-night minimum: apps/api/src/seed/rates.ts,
// VI_DATES). Tests that check plan prices book "N days from today"; in December that lands in the
// season, so the stay moves past it by whole season lengths, keeping tests' dates apart.
const FESTIVE = { from: '2026-12-18', to: '2027-01-02' }
const SEASON_DAYS = 16

function addIsoDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

// The Adeyemi–Nwosu wedding's first night (apps/api/src/seed/reservations.ts, weddingDay): Junior
// Suite 7 of 8 booked that night and 8 of 8 the next.
export function weddingDay(today: string): string {
  return outsideFestive(addIsoDays(today, 15), 2)[0]
}

export function outsideFestive(arrival: string, nights: number): [string, string] {
  let from = arrival
  // The last night is departure − 1; a stay overlaps when it starts by the season's end and its
  // last night is on or after the season's start.
  while (from <= FESTIVE.to && addIsoDays(from, nights - 1) >= FESTIVE.from) {
    from = addIsoDays(from, SEASON_DAYS)
  }
  return [from, addIsoDays(from, nights)]
}

// What Mr Asante owes at check-out on the demo seed: his three nights, less his ₦450,000.00
// transfer, plus ₦14,500.00 of extras. His nights move with the calendar and one may fall on the
// seeded Saturday 5 Dec price, so they are read from his folio (as apps/api/src/seed/demo.test.ts
// does). "₦14,500.00" on most days. Asked as the signed-in person on `page`.
export async function asanteDue(page: Page): Promise<string> {
  const rpc = async <T>(path: string, input: unknown): Promise<T> => {
    const response = await page.request.post(`/rpc/${path}`, { data: { json: input } })
    expect(response.ok(), path).toBe(true)
    return ((await response.json()) as { json: T }).json
  }
  const hotels = await rpc<{ items: { id: string; name: string }[] }>('properties/list', {})
  const propertyId = hotels.items.find((h) => h.name === 'Kora Victoria Island')?.id
  const departures = await rpc<{ items: { guestName: string; stayId: string }[] }>(
    'frontDesk/list',
    { propertyId, tab: 'departures', search: 'Asante' },
  )
  const stayId = departures.items.find((r) => r.guestName === 'Kwame Asante')?.stayId
  const folio = await rpc<{
    postings: { items: { kind: string; department: string | null; gross: string }[] }
  }>('folios/get', { stayId })
  // Whole naira with kobo: integer kobo keeps the sum exact.
  const kobo = folio.postings.items
    .filter((p) => p.kind === 'charge' && p.department === 'rooms')
    .reduce((sum, p) => sum + Math.round(Number(p.gross) * 100), 0)
  const due = kobo - 45_000_000 + 1_450_000
  return `₦${(due / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`
}

// What `nights` nights from `arrival` cost on a plan at Kora Victoria Island, in kobo, read from its
// rate calendar as the signed-in person on `page`. The demo's dates move with today, so some nights
// fall on the seeded Festive season's prices (apps/api/src/seed/rates.ts) and some don't; tests that
// check a seeded stay's money work it out from here, as apps/api/src/seed/demo.test.ts does.
export async function viNights(
  page: Page,
  plan: string,
  roomType: string,
  arrival: string,
  nights: number,
): Promise<number> {
  const rpc = async <T>(path: string, input: unknown): Promise<T> => {
    const response = await page.request.post(`/rpc/${path}`, { data: { json: input } })
    expect(response.ok(), path).toBe(true)
    return ((await response.json()) as { json: T }).json
  }
  const hotels = await rpc<{ items: { id: string; name: string }[] }>('properties/list', {})
  const propertyId = hotels.items.find((h) => h.name === 'Kora Victoria Island')?.id
  const calendar = await rpc<{
    roomTypes: {
      name: string
      rows: { name: string; cells: { date: string; price: string }[] }[]
    }[]
  }>('rates/calendar', { propertyId, from: arrival, nights })
  const cells = calendar.roomTypes
    .find((t) => t.name === roomType)
    ?.rows.find((r) => r.name === plan)?.cells
  if (!cells || cells.length !== nights) throw new Error(`No ${plan} ${roomType} from ${arrival}`)
  return cells.reduce((sum, cell) => sum + Math.round(Number(cell.price) * 100), 0)
}

// Kobo as the app shows money: "₦186,000.00".
export const naira = (kobo: number) =>
  `₦${(kobo / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

// Mrs Ngozi Okafor's arrival on the demo seed: Bed & breakfast Deluxe King tonight and tomorrow,
// less her matched ₦150,000.00 deposit (brick 13b). "₦186,000.00" outside the Festive season.
export async function okaforToCover(page: Page): Promise<string> {
  return naira(
    (await viNights(page, 'Bed & breakfast', 'Deluxe King', lagosDay(0), 2)) - 15_000_000,
  )
}

// The booking site (Stage 4 brick 1): the seed's links for a test group
// (apps/api/src/seed/booking-site.ts, demoSiteSlug).
export function siteOf(domain: string, hotel: 'vi' | 'ikeja' | 'abuja'): string {
  const group = domain
    .replace(/\.example$/, '')
    .slice(0, 50)
    .replace(/-+$/, '')
  return `/book/${group}-${hotel}`
}

// A date at the hotel, days from today (the seed's business date is today in Lagos).
export function lagosDay(days: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date())
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

// A site opened on the rooms for one stay, 2 adults per room.
export const roomsAt = (site: string, arrival: string, departure: string) =>
  `${site}?in=${arrival}&out=${departure}&adults=2&children=0`

// The guest picks the first room that can be booked and says who's coming. Returns its room type.
export async function chooseRoom(
  guest: Page,
  who: { name: string; phone: string },
  room?: string,
): Promise<string> {
  const choose = room
    ? guest.getByRole('button', { name: `Choose, ${room}` })
    : guest.getByRole('button', { name: /^Choose, / }).first()
  const label = (await choose.getAttribute('aria-label')) ?? ''
  await choose.click()
  await guest.getByRole('heading', { name: "Who's coming?" }).waitFor()
  await guest.getByLabel('Full name').fill(who.name)
  await guest.getByLabel('Phone number').fill(who.phone)
  return label.replace('Choose, ', '')
}
