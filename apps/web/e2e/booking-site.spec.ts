// The booking site (spec: docs/specs/stage-4-booking-site.md), on the demo group. Desktop: Tunde
// (GM) changes Deluxe King's text and switches the site off and on; a guest books from Victoria
// Island's site, sees a plan blocked by a minimum stay, and Chiamaka finds the booking on the tape
// chart. Phone: a guest books both of Ikeja's Junior suites, then sees them sold out, and cancels
// from the manage link; the pages fit with no sideways scroll.
import { type Browser, devices, expect, type Page, test } from '@playwright/test'
import { newId } from '@vento/shared'
import { lagosDay, roomsAt, seedDemoGroup, signIn, siteOf } from './support'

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

async function fillDetails(guest: Page, first: string, last: string, phone: string) {
  await expect(guest.getByRole('heading', { name: 'Your details' })).toBeVisible()
  await guest.getByLabel('First name').fill(first)
  await guest.getByLabel('Last name').fill(last)
  await guest.getByLabel('Phone · WhatsApp').fill(phone)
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
    // The demo's site asks a 30% deposit (Stage 4 brick 2, its own test): back to pay at the hotel.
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

    // The guest: Best available blocked by the minimum stay, Bed & breakfast bookable.
    const { guest, close } = await asGuest(browser, site)
    await expect(guest.getByRole('heading', { name: 'Find a room' })).toBeVisible()
    await guest.goto(roomsAt(site, lagosDay(40), lagosDay(41)))
    await expect(guest.getByRole('heading', { name: 'Choose your room' })).toBeVisible()
    await expect(guest.getByText('Minimum 3 nights').first()).toBeVisible()
    await expect(guest.getByText('32 m² · king bed · sea breeze')).toBeVisible()
    await expect(
      guest.getByRole('button', { name: 'Book Deluxe King, Best available' }),
    ).toHaveCount(0)

    // Two nights from five days on, on the first room type free (free to cancel till then).
    await guest.getByRole('button', { name: 'Change dates' }).first().click()
    await guest.getByLabel('Check-in').fill(lagosDay(5))
    await guest.getByLabel('Check-out').fill(lagosDay(7))
    await guest.getByRole('button', { name: 'See rooms' }).click()
    const book = guest.getByRole('button', { name: /^Book .+, Best available$/ }).first()
    const label = (await book.getAttribute('aria-label')) ?? ''
    const roomType = label.replace(/^Book /, '').replace(/, Best available$/, '')
    await book.click()
    await fillDetails(guest, 'Kemi', 'Bankole', '+234 803 555 0142')
    await guest.getByLabel(/^Email/).fill('kemi.bankole@example.com')
    await guest.getByRole('button', { name: 'Confirm booking · Pay at the hotel' }).click()
    await expect(guest.getByRole('heading', { name: "You're booked, Kemi" })).toBeVisible()
    await guest.getByRole('link', { name: 'Manage booking' }).click()
    await expect(guest.getByRole('heading', { name: 'Your booking' })).toBeVisible()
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
    await expect(page.getByRole('heading', { name: 'Find a room' })).toBeVisible()
    await noSidewaysScroll(page)
    await page.goto(roomsAt(site, arrival, departure))
    await expect(page.getByRole('heading', { name: 'Choose your room' })).toBeVisible()
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: 'Book Junior Suite, Best available' }).click()
    await fillDetails(page, 'Bayo', 'Adeleke', '+234 802 555 0190')
    await page.getByLabel('Rooms').selectOption('2')
    await noSidewaysScroll(page)
    await page.getByRole('button', { name: 'Confirm booking · Pay at the hotel' }).click()
    await expect(page.getByRole('heading', { name: "You're booked, Bayo" })).toBeVisible()
    await expect(page.getByText('2 × Junior Suite')).toBeVisible()
    const manage =
      (await page.getByRole('link', { name: 'Manage booking' }).getAttribute('href')) ?? ''

    // Both Junior suites are gone for that night.
    await page.goto(roomsAt(site, arrival, departure))
    await expect(page.getByText('Sold out for these dates')).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Book Junior Suite, Best available' }),
    ).toHaveCount(0)

    // Cancelled from the private link: the suites are back on sale.
    await page.goto(manage)
    await page.getByRole('button', { name: 'Cancel booking' }).click()
    await page.getByRole('group').getByRole('button', { name: 'Cancel booking' }).click()
    await expect(page.getByRole('heading', { name: 'Booking cancelled' })).toBeVisible()
    await page.goto(roomsAt(site, arrival, departure))
    await expect(
      page.getByRole('button', { name: 'Book Junior Suite, Best available' }),
    ).toBeVisible()
  })
})
