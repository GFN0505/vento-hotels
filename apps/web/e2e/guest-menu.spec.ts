// Menu on guests' phones (spec: docs/specs/stage-3-qr-menu.md), on the demo group: Femi Adeyemi
// (F&B manager) finds Calabash's menu on and the Pool bar's off in Outlets and tables, copies and
// opens the link; the guest's page shows the menu with all-in prices and options, and an 86'd dish
// isn't on it. New link stops the old one; Print QR draws the cards, one per table too. On phones the
// guest's page fits with no sideways scroll and the category links jump.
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

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function openOutlets(page: Page) {
  await page.goto('/restaurant/outlets')
  await expect(page.getByRole('heading', { name: "Menu on guests' phones" })).toBeVisible()
}

const menuSwitch = (page: Page, outlet: string) =>
  page.getByRole('switch', { name: `${outlet}: menu on guests' phones` })
const openLink = (page: Page, outlet: string) =>
  page.getByRole('link', { name: `Open ${outlet}'s guest menu` })

// A guest who has never seen the menu: a fresh browser, so nothing comes from an earlier visit.
async function asGuest(browser: Browser, url: string, options: BrowserContextOptions = {}) {
  const context = await browser.newContext(options)
  const guest = await context.newPage()
  await guest.goto(url)
  return { guest, close: () => context.close() }
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test("on and off, copy and open the link, the guest's menu, New link and Print QR", async ({
    page,
    context,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`guest-menu-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)

    // The grill has run out of asun before the first guest scans.
    await page.goto('/restaurant/menu')
    await page.getByRole('switch', { name: 'Asun available' }).click()
    await expect(page.getByText("Asun is 86'd")).toBeVisible()

    await openOutlets(page)
    await expect(menuSwitch(page, 'Calabash restaurant')).toHaveAttribute('aria-checked', 'true')
    await expect(menuSwitch(page, 'Pool bar')).toHaveAttribute('aria-checked', 'false')
    // The Pool bar's and Room service's (brick 6b) are off.
    await expect(page.getByText("Off. Guests can't open this menu.")).toHaveCount(2)
    const url = await openLink(page, 'Calabash restaurant').getAttribute('href')
    expect(url).toMatch(/\/m\/[A-Za-z0-9_-]{16}$/)

    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: 'Copy link for Calabash restaurant' }).click()
    await expect(page.getByText('Link copied')).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url)

    const [menu] = await Promise.all([
      context.waitForEvent('page'),
      openLink(page, 'Calabash restaurant').click(),
    ])
    await expect(menu.getByRole('heading', { name: 'Calabash restaurant', level: 1 })).toBeVisible()
    await expect(menu).toHaveTitle('Calabash restaurant · Menu')
    await expect(menu.getByText('Kora Victoria Island')).toBeVisible()
    const item = (name: string) => menu.getByRole('listitem').filter({ hasText: name })
    await expect(item('Star lager')).toContainText('₦4,000')
    await expect(item('Grilled tilapia')).toContainText('₦24,000')
    await expect(item('Grilled tilapia')).toContainText('Fried plantain +₦3,000')
    await expect(item('Grilled tilapia')).toContainText('Extra pepper')
    await expect(menu.getByText('Prices include service charge and taxes.')).toBeVisible()
    await expect(menu.getByText('Asun')).toHaveCount(0)
    await expect(menu.getByText('Hennessy VS')).toHaveCount(0)
    await expect(menu.getByRole('navigation', { name: 'Categories' }).getByRole('link')).toHaveText(
      ['Mains', 'Soups', 'Grills', 'Drinks'],
    )
    await menu.close()

    // The Pool bar goes on too.
    await menuSwitch(page, 'Pool bar').click()
    await expect(page.getByText("Pool bar's menu is on guests' phones")).toBeVisible()
    await expect(openLink(page, 'Pool bar')).toBeVisible()

    // A card left the hotel: New link, and the old one stops working.
    await page.getByRole('button', { name: 'New link for Calabash restaurant' }).click()
    const confirm = page.getByRole('dialog', { name: 'New link for Calabash restaurant?' })
    await expect(confirm).toContainText('every QR card printed with it')
    await confirm.getByRole('button', { name: 'New link' }).click()
    await expect(
      page.getByText('Calabash restaurant has a new link. Print new QR cards.'),
    ).toBeVisible()
    await expect(openLink(page, 'Calabash restaurant')).not.toHaveAttribute('href', url ?? '')
    const renewed = await openLink(page, 'Calabash restaurant').getAttribute('href')
    const old = await asGuest(browser, url ?? '')
    await expect(
      old.guest.getByRole('heading', { name: "This menu isn't available" }),
    ).toBeVisible()
    await old.close()
    const fresh = await asGuest(browser, renewed ?? '')
    await expect(
      fresh.guest.getByRole('heading', { name: 'Calabash restaurant', level: 1 }),
    ).toBeVisible()
    await fresh.close()

    // Print QR: one card for the outlet, then one per table.
    await page.getByRole('link', { name: 'Print QR for Calabash restaurant' }).click()
    await expect(page.getByRole('heading', { name: 'QR menu cards', level: 1 })).toBeVisible()
    const sheet = page.getByRole('region', { name: 'Cards for Calabash restaurant' })
    await expect(sheet.getByRole('article')).toHaveCount(1)
    await expect(
      sheet.getByRole('img', { name: "QR code for Calabash restaurant's menu" }),
    ).toBeVisible()
    await expect(sheet).toContainText('Kora Victoria Island')
    await expect(sheet).toContainText('Scan for our menu')
    await expect(sheet).toContainText((renewed ?? '').replace(/^https?:\/\//, ''))
    await expect(
      page.getByText(`Cards link to ${(renewed ?? '').replace(/^https?:\/\//, '')}`),
    ).toBeVisible()
    await page.getByRole('radio', { name: 'One per table' }).click()
    await expect(sheet.getByRole('article')).toHaveCount(16)
    await expect(sheet.getByText('Table 12', { exact: true })).toBeVisible()
    await page.getByRole('radio', { name: 'Pool bar' }).click()
    const pool = page.getByRole('region', { name: 'Cards for Pool bar' })
    await expect(pool.getByText('Bar 1', { exact: true })).toBeVisible()
    await page.evaluate(() => {
      window.print = () => document.body.setAttribute('data-printed', 'yes')
    })
    await page.getByRole('button', { name: 'Print' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-printed', 'yes')
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test("the guest's menu fits a phone and its categories jump", async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`guest-menu-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)
    await openOutlets(page)
    const url = await openLink(page, 'Calabash restaurant').getAttribute('href')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    const phone = devices['Pixel 7']
    const { guest, close } = await asGuest(browser, url ?? '', phone)
    await expect(
      guest.getByRole('heading', { name: 'Calabash restaurant', level: 1 }),
    ).toBeVisible()
    expect(
      await guest.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await guest
      .getByRole('navigation', { name: 'Categories' })
      .getByRole('link', { name: 'Drinks' })
      .click()
    await expect(guest).toHaveURL(/#c4$/)
    await expect(guest.getByRole('heading', { name: 'Drinks', level: 2 })).toBeInViewport()
    await close()

    // Off: the guest's page says so, the same as any unknown link.
    await menuSwitch(page, 'Calabash restaurant').click()
    await expect(page.getByText("Calabash restaurant's menu is off guests' phones")).toBeVisible()
    const off = await asGuest(browser, url ?? '', phone)
    await expect(
      off.guest.getByRole('heading', { name: "This menu isn't available" }),
    ).toBeVisible()
    await off.close()
  })
})
