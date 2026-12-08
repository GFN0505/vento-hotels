// Menu photos (spec: docs/specs/stage-3-menu-photos.md), on the demo group: Femi Adeyemi (F&B manager)
// adds a photo to Suya platter in Restaurant & bar › Menu; it's resized on the device and shows beside
// the dish on the guest's menu, lazy and at most 800px; Remove takes it off. On a phone the guest's
// menu with a photo still fits with no sideways scroll.

import { fileURLToPath } from 'node:url'
import {
  type Browser,
  type BrowserContextOptions,
  devices,
  expect,
  type Page,
  test,
} from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
// 1200 × 900: bigger than a menu photo may be, so the device must make it smaller.
const DISH = fileURLToPath(new URL('./fixtures/dish.png', import.meta.url))

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function guestMenuUrl(page: Page) {
  await page.goto('/restaurant/outlets')
  await expect(page.getByRole('heading', { name: "Menu on guests' phones" })).toBeVisible()
  return (
    (await page
      .getByRole('link', { name: "Open Calabash restaurant's guest menu" })
      .getAttribute('href')) ?? ''
  )
}

async function openItem(page: Page, name: string) {
  await page.goto('/restaurant/menu')
  await page.getByRole('button', { name }).first().click()
  const sheet = page.getByRole('dialog', { name })
  await expect(sheet.getByRole('heading', { name: /^Photo/ })).toBeVisible()
  return sheet
}

// A guest who has never seen the menu: a fresh browser, so nothing comes from an earlier visit.
async function asGuest(browser: Browser, url: string, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options)
  const guest = await context.newPage()
  await guest.goto(url)
  await expect(guest.getByRole('heading', { name: 'Calabash restaurant', level: 1 })).toBeVisible()
  const dish = (name: string) => guest.getByRole('listitem').filter({ hasText: name })
  return { guest, dish, close: () => context.close() }
}

async function addPhoto(page: Page) {
  const sheet = await openItem(page, 'Suya platter')
  await expect(sheet.getByText('No photo yet')).toBeAttached()
  await sheet.getByTestId('item-photo-file').setInputFiles(DISH)
  await expect(page.getByText('Photo saved. Guests see it on the menu.')).toBeVisible()
  await expect(sheet.getByRole('img', { name: 'Suya platter' })).toBeVisible()
  return sheet
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test("add a dish's photo, see it on the guest's menu, then remove it", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`menu-photos-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)
    const url = await guestMenuUrl(page)

    const sheet = await addPhoto(page)
    await expect(sheet.getByText('Shown on the menu on guests’ phones only')).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Change photo of Suya platter' })).toBeVisible()
    await page.keyboard.press('Escape')

    const first = await asGuest(browser, url)
    const photo = first.dish('Suya platter').locator('img')
    await expect(photo).toHaveAttribute('loading', 'lazy')
    await expect(photo).toHaveAttribute(
      'src',
      /^\/api\/guest-menu\/photos\/[A-Za-z0-9_-]{16}\.jpg$/,
    )
    await photo.scrollIntoViewIfNeeded()
    await expect
      .poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0)
    expect(await photo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeLessThanOrEqual(
      800,
    )
    await expect(first.dish('Chapman').locator('img')).toHaveCount(0)
    await first.close()

    const again = await openItem(page, 'Suya platter')
    await again.getByRole('button', { name: 'Remove photo of Suya platter' }).click()
    await expect(page.getByText('Photo removed')).toBeVisible()
    await expect(again.getByText('No photo yet')).toBeAttached()
    await page.keyboard.press('Escape')

    const after = await asGuest(browser, url)
    await expect(after.dish('Suya platter')).toBeVisible()
    await expect(after.dish('Suya platter').locator('img')).toHaveCount(0)
    await after.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test("a dish's photo added on a phone, and the guest's menu still fits", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`menu-photos-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)
    const url = await guestMenuUrl(page)
    await addPhoto(page)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    const { guest, dish, close } = await asGuest(browser, url, devices['Pixel 7'])
    await expect(dish('Suya platter').locator('img')).toBeAttached()
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await close()
  })
})
