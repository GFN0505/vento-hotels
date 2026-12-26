// The booking site (spec: docs/specs/stage-4-booking-site.md), on the demo group. Desktop: Tunde
// (GM) changes Deluxe King's text and switches the site off and on; a guest books from Victoria
// Island's site, sees a plan blocked by a minimum stay, and Chiamaka finds the booking on the tape
// chart. Phone: a guest books both of Ikeja's Junior suites, then sees them sold out, and cancels
// from the manage link; the pages fit with no sideways scroll.
import { type Browser, devices, expect, type Page, test } from '@playwright/test'
import { newId } from '@vento/shared'
import {
  chooseRoom,
  expectAccessible,
  lagosDay,
  roomsAt,
  seedDemoGroup,
  signIn,
  siteOf,
} from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

// A guest who has never seen the site: a fresh browser, nothing from an earlier visit.
async function asGuest(browser: Browser, url: string, phone = false) {
  const context = await browser.newContext(phone ? { ...devices['Pixel 7'] } : {})
  const guest = await context.newPage()
  await guest.goto(url)
  return { guest, close: () => context.close() }
}

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(wide).toBe(false)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('settings, a minimum stay, booking on the site and the booking on the tape chart', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`booking-site-${testInfo.project.name}`, PASSWORD)
    const site = siteOf(domain, 'vi')
    await signedIn(page, 'tunde', domain)

    // Settings: the room text and the switch.
    await page.goto('/rates/booking-site')
    await expect(page.getByRole('heading', { name: 'Booking site', level: 1 })).toBeVisible()
    await expect(page.getByText('Taking bookings')).toBeVisible()
    await page.getByLabel('Deluxe King', { exact: true }).fill('32 m² · king bed · sea breeze')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Booking site saved', { exact: true })).toBeVisible()
    // The demo's site asks a deposit (Stage 4 brick 2, its own test): back to pay at the hotel.
    await page.getByRole('radio', { name: 'At the hotel' }).check()
    await page.getByRole('button', { name: 'Save payment' }).click()
    await expect(page.getByText('Guests pay at the hotel')).toBeVisible()

    await page.getByLabel('Take bookings on the site').uncheck()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Booking site saved. It’s off.')).toBeVisible()
    const off = await asGuest(browser, site)
    await expect(
      off.guest.getByRole('heading', {
        name: "This hotel isn't taking online bookings right now.",
      }),
    ).toBeVisible()
    await off.close()
    await page.getByLabel('Take bookings on the site').check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Taking bookings')).toBeVisible()

    // A minimum stay of 3 nights on Best available, far ahead (through the rates API).
    const settings = await page.request.post('/rpc/bookingSite/get', {
      data: { json: { propertyId: await viId(page) } },
    })
    const body = (await settings.json()) as {
      json: { plans: { ratePlanId: string; code: string }[]; roomTypes: { roomTypeId: string }[] }
    }
    const bar = body.json.plans.find((p) => p.code === 'BAR')
    const set = await page.request.post('/rpc/rates/setDates', {
      data: {
        json: {
          ratePlanId: bar?.ratePlanId,
          batchId: newId(),
          roomTypeIds: body.json.roomTypes.map((t) => t.roomTypeId),
          from: lagosDay(40),
          to: lagosDay(41),
          minStay: 3,
          reason: 'Long weekend',
        },
      },
    })
    expect(set.ok()).toBe(true)

    // The guest: one night is too short, and one press makes it three.
    const { guest, close } = await asGuest(browser, site)
    await expect(
      guest.getByRole('heading', { name: 'Kora Victoria Island', level: 1 }),
    ).toBeVisible()
    await expect(
      guest.getByText(/^Rooms from ₦[\d,]+ a night in \w+, taxes included\./),
    ).toBeVisible()
    await guest.goto(roomsAt(site, lagosDay(40), lagosDay(41)))
    await expect(guest.getByRole('heading', { name: /^Rooms for / })).toBeVisible()
    await expect(guest.getByText('32 m² · king bed · sea breeze')).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Choose, Deluxe King' })).toHaveCount(0)
    await guest.getByRole('button', { name: 'Make it 3 nights, Deluxe King' }).click()
    await expect(guest.getByRole('button', { name: 'Choose, Deluxe King' })).toBeVisible()
    await expect(guest).toHaveURL(new RegExp(`in=${lagosDay(40)}&out=${lagosDay(43)}`))

    // Two nights picked on the calendar, the second photo, and back from the details.
    await guest.goto(site)
    const from = lagosDay(5)
    if (from.slice(0, 7) !== lagosDay(0).slice(0, 7)) {
      await guest.getByRole('button', { name: 'Next month' }).click()
    }
    await guest.locator(`#days [data-k="${from}"]`).click()
    if (lagosDay(7).slice(0, 7) !== from.slice(0, 7)) {
      await guest.getByRole('button', { name: 'Next month' }).click()
    }
    await guest.locator(`#days [data-k="${lagosDay(7)}"]`).click()
    await guest.getByRole('button', { name: /^See rooms from ₦/ }).click()
    await guest.getByRole('button', { name: 'Next photo of Junior Suite' }).click()
    await expect(guest.getByAltText('Junior Suite, photo 2 of 4')).toBeVisible()
    await guest.getByLabel('Add breakfast').check()
    await expect(guest.getByText('for 2 nights, breakfast included').first()).toBeVisible()
    await guest.getByLabel('Add breakfast').uncheck()
    const roomType = await chooseRoom(guest, { name: 'Kemi Bankole', phone: '+234 803 555 0142' })
    await guest.goBack()
    await expect(guest.getByRole('heading', { name: /^Rooms for / })).toBeVisible()
    await chooseRoom(guest, { name: 'Kemi Bankole', phone: '+234 803 555 0142' }, roomType)
    await guest.getByLabel(/^Email/).fill('kemi.bankole@example.com')
    await guest.getByRole('button', { name: 'Reserve my room' }).click()
    await expect(guest.getByRole('heading', { name: "You're booked, Kemi" })).toBeVisible()
    // The address is the booking's own now: opened again, the same page.
    await guest.reload()
    await expect(guest.getByRole('heading', { name: "You're booked, Kemi" })).toBeVisible()
    await expect(guest.getByRole('button', { name: 'Cancel booking' })).toBeVisible()
    await close()

    // The desk: on the tape chart, unassigned.
    await page.context().clearCookies()
    await signedIn(page, 'chiamaka', domain)
    await page.goto('/tape-chart')
    await expect(page.getByRole('heading', { name: 'Tape chart' })).toBeVisible()
    await page.getByLabel('Room type').selectOption({ label: roomType })
    await page
      .getByRole('button', { name: /^Unassigned/, expanded: false })
      .first()
      .click()
    await expect(
      page.getByRole('button', { name: new RegExp(`Kemi Bankole, ${roomType}`) }).first(),
    ).toBeVisible()
  })
})

async function viId(page: Page): Promise<string> {
  const hotels = await page.request.post('/rpc/properties/list', {
    data: { json: { pageSize: 100 } },
  })
  const list = (await hotels.json()) as { json: { items: { id: string; name: string }[] } }
  const id = list.json.items.find((item) => item.name === 'Kora Victoria Island')?.id
  if (!id) throw new Error('No Victoria Island')
  return id
}

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('books two rooms, sees the type sold out, and cancels from the manage link', async ({
    page,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`booking-site-${testInfo.project.name}`, PASSWORD)
    const site = siteOf(domain, 'ikeja')
    const arrival = lagosDay(60)
    const departure = lagosDay(61)

    await page.goto(site)
    await expect(page.getByRole('heading', { name: 'Kora Ikeja GRA', level: 1 })).toBeVisible()
    await noSidewaysScroll(page)
    await page.goto(roomsAt(site, arrival, departure))
    await expect(page.getByRole('heading', { name: /^Rooms for / })).toBeVisible()
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: /^2 adults/ }).click()
    await page.getByRole('button', { name: 'More rooms' }).click()
    await expect(page.getByRole('button', { name: /^2 rooms · 2 adults in each/ })).toBeVisible()
    await chooseRoom(page, { name: 'Bayo Adeleke', phone: '+234 802 555 0190' }, 'Junior Suite')
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: 'Reserve my room' }).click()
    await expect(page.getByRole('heading', { name: "You're booked, Bayo" })).toBeVisible()
    await expect(page.getByText('2 × Junior Suite')).toBeVisible()
    await noSidewaysScroll(page)
    const manage = page.url()
    expect(manage).toContain('/book/manage/')

    // Both Junior suites are gone for that night.
    await page.goto(roomsAt(site, arrival, departure))
    await expect(page.getByRole('button', { name: 'Other dates, Junior Suite' })).toBeVisible()

    // Cancelled from the private link: the suites are back on sale.
    await page.goto(manage)
    await page.getByRole('button', { name: 'Cancel booking' }).click()
    await page.getByRole('button', { name: 'Yes, cancel it' }).click()
    await expect(page.getByRole('heading', { name: 'Booking cancelled' })).toBeVisible()
    await page.goto(roomsAt(site, arrival, departure))
    await expect(page.getByRole('button', { name: 'Choose, Junior Suite' })).toBeVisible()
  })
})

// A new form after a reload has a new key, so the server asks instead (docs/DOMAIN.md, Booking site).
test('the same guest is never booked twice by accident', async ({ page, browser }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`site-twice-${testInfo.project.name}`, PASSWORD)
  const stay = roomsAt(siteOf(domain, 'ikeja'), lagosDay(60), lagosDay(61))
  const guest = { name: 'Favour John', phone: '+234 802 555 0177' }
  const start = async (on: Page) => {
    await on.goto(stay)
    await chooseRoom(on, guest)
  }
  const reserve = (on: Page) => on.getByRole('button', { name: 'Reserve my room' })

  // Sent twice at once: one request, one booking.
  await start(page)
  let sent = 0
  page.on('request', (request) => {
    if (request.url().endsWith('/confirm')) sent++
  })
  await page.locator('form[data-confirm]').evaluate((form: HTMLFormElement) => {
    form.requestSubmit()
    form.requestSubmit()
  })
  await expect(page.getByRole('heading', { name: "You're booked, Favour" })).toBeVisible()
  expect(sent).toBe(1)
  const first = page.url()

  // The same details on a new form: the first booking is offered.
  await start(page)
  await reserve(page).click()
  await expect(page.getByText(/^You already have booking .+ for these nights\.$/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Book another room' })).toBeInViewport({ ratio: 1 })
  await expectAccessible(page)
  await noSidewaysScroll(page)
  await page.getByRole('link', { name: 'Open my booking' }).click()
  await expect(page).toHaveURL(first)

  // In another browser: no number and no link. Asked for on purpose, another room is booked.
  const context = await browser.newContext()
  const other = await context.newPage()
  await start(other)
  await reserve(other).click()
  await expect(
    other.getByText(/^There is already a booking with this phone or email/),
  ).toBeVisible()
  await expect(other.getByRole('link', { name: 'Open my booking' })).toHaveCount(0)
  await other.getByRole('button', { name: 'Book another room' }).click()
  await expect(other.getByRole('heading', { name: "You're booked, Favour" })).toBeVisible()
  expect(other.url()).not.toBe(first)
  await context.close()
})
