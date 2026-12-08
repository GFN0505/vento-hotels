// Outlets, tables and menus (spec: docs/specs/stage-3-outlets-and-menus.md), on the demo group: Femi
// Adeyemi (F&B manager) opens Restaurant & bar › Menu with a price per outlet, 86's Asun and brings
// it back, changes Grilled tilapia's price and adds an item; Outlets and tables shows Calabash's
// tables by area, a table is added, and the stations are listed. A waiter has no setup. On phones:
// item cards with no sideways scroll, and the page reads offline with changes waiting for a
// connection.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function openMenu(page: Page) {
  await page.goto('/restaurant')
  await expect(page).toHaveURL(/\/restaurant\/menu$/)
  await expect(page.getByRole('heading', { name: 'Menu', level: 1 })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('prices per outlet, 86 and bring back, an item changed and added; tables and stations', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`menu-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)
    await openMenu(page)
    await expect(
      page.getByText('Kora Victoria Island · 3 outlets · 8 items · prices incl. taxes'),
    ).toBeVisible()
    const row = (name: string) => page.getByRole('row').filter({ hasText: name })
    await expect(page.getByRole('columnheader', { name: 'Calabash restaurant' })).toBeVisible()
    await expect(row('Star lager')).toContainText('₦4,000')
    await expect(row('Star lager')).toContainText('₦3,500')
    await expect(row('Hennessy VS')).toContainText('–')
    await expect(row('Grilled tilapia')).toContainText('2 groups')

    // The grill runs out of asun: 86'd, then back.
    await page.getByRole('switch', { name: 'Asun available' }).click()
    await expect(page.getByText("Asun is 86'd")).toBeVisible()
    await page.getByRole('button', { name: /^86'd/ }).click()
    await expect(page.getByRole('row')).toHaveCount(2)
    await page.getByRole('button', { name: 'Bring back Asun' }).click()
    await expect(page.getByText('Asun is back on')).toBeVisible()
    await expect(
      page.getByText("Nothing is 86'd. Everything on the menu can be ordered."),
    ).toBeVisible()
    await page.getByRole('button', { name: 'All', exact: true }).click()

    // A price change, with the item's modifier groups as they were.
    await page.getByRole('button', { name: 'Grilled tilapia' }).click()
    const sheet = page.getByRole('dialog', { name: 'Grilled tilapia' })
    await expect(sheet.getByLabel('Group 1 name')).toHaveValue('Side')
    await expect(sheet.getByLabel('Group 1 choice 1', { exact: true })).toHaveValue(
      'Fried plantain',
    )
    await expect(sheet.getByLabel('Group 1 choice 1 price')).toHaveValue('3000')
    await expect(sheet.getByLabel('Group 2 name')).toHaveValue('Preparation')
    await sheet.getByLabel('Calabash restaurant').fill('25,000')
    await sheet.getByRole('button', { name: 'Save item' }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText('Grilled tilapia saved')).toBeVisible()
    await expect(row('Grilled tilapia')).toContainText('₦25,000')

    // A new item: what's wrong first, then saved at the Pool bar only.
    await page.getByRole('button', { name: 'Add item' }).click()
    const add = page.getByRole('dialog', { name: 'Add item' })
    await add.getByRole('button', { name: 'Save item' }).click()
    await expect(add.getByText('Give the item a name.')).toBeVisible()
    await expect(add.getByText('Give it a price at one outlet at least.')).toBeVisible()
    await add.getByLabel('Name').fill('Zobo')
    await add.getByLabel('Category').selectOption({ label: 'Drinks' })
    await add.getByLabel('Station').selectOption({ label: 'BAR-2' })
    await add.getByRole('radio', { name: 'Beverage' }).check()
    await add.getByLabel('Pool bar').fill('2500')
    await add.getByRole('button', { name: 'Save item' }).click()
    await expect(page.getByText('Zobo added to the menu')).toBeVisible()
    await expect(row('Zobo')).toContainText('₦2,500')
    await expect(page.getByText('· 9 items ·')).toBeVisible()

    // Outlets and tables: Calabash's tables by area; a table added to the terrace.
    await page
      .getByRole('navigation', { name: 'Restaurant & bar' })
      .getByRole('link', { name: 'Outlets and tables' })
      .click()
    await expect(page.getByRole('heading', { name: 'Outlets and tables', level: 1 })).toBeVisible()
    await expect(
      page.getByRole('heading', { name: 'Calabash restaurant · Main hall' }),
    ).toBeVisible()
    const tables = page.getByRole('list', { name: 'Calabash restaurant tables' })
    await expect(tables.getByRole('listitem')).toHaveCount(10)
    await page.getByRole('radio', { name: 'Terrace' }).check()
    await expect(tables.getByRole('listitem')).toHaveCount(4)
    await page.getByRole('button', { name: 'Add table' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add a table to Calabash restaurant' })
    await expect(dialog.getByLabel('Area')).toHaveValue('Terrace')
    await dialog.getByLabel('Name').fill('17')
    await dialog.getByLabel('Seats').fill('2')
    await dialog.getByRole('radio', { name: 'Round' }).check()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByText('Table 17 saved · Terrace')).toBeVisible()
    await expect(tables.getByRole('listitem')).toHaveCount(5)
    const outlets = page.getByRole('region', { name: 'Outlets' })
    await expect(outlets.getByRole('row').filter({ hasText: 'Calabash restaurant' })).toContainText(
      '23:00',
    )
    await expect(outlets.getByRole('row').filter({ hasText: 'Pool bar' })).toContainText('Midnight')
    await expect(page.getByRole('button', { name: 'Edit KITCHEN-1' })).toBeVisible()
    await expect(page.getByText('Calabash restaurant, Pool bar').first()).toBeVisible()

    // Emeka (waiter) has no setup: Restaurant & bar opens at the table map (Stage 3 brick 2).
    const context = await browser.newContext()
    const emeka = await context.newPage()
    await signedIn(emeka, 'emeka', domain)
    await emeka.goto('/restaurant/menu')
    await expect(emeka.getByText("You don't have access to the menu")).toBeVisible()
    await emeka.goto('/restaurant')
    await expect(emeka).toHaveURL(/\/pos/)
    await expect(emeka.getByRole('heading', { name: 'Choose an outlet' })).toBeVisible()
    await context.close()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'The phone layout.')

  test('item cards with no sideways scroll, and read-only offline', async ({
    page,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`menu-phone-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'femi', domain)
    await openMenu(page)
    const card = page.getByRole('listitem').filter({ hasText: 'Star lager' })
    await expect(card).toContainText('Calabash restaurant')
    await expect(card).toContainText('₦3,500')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await page.getByRole('link', { name: 'Outlets and tables' }).click()
    await expect(
      page.getByRole('heading', { name: 'Calabash restaurant · Main hall' }),
    ).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)

    await page.getByRole('link', { name: 'Menu', exact: true }).click()
    await expect(card).toBeVisible()
    await context.setOffline(true)
    await expect(
      page.getByText(
        'Menu changes need a connection; tablets keep selling from the menu saved on them.',
      ),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add item' })).toBeDisabled()
    await expect(page.getByRole('switch', { name: 'Asun available' })).toBeDisabled()
    await expect(card).toContainText('₦4,000')
    await context.setOffline(false)
    await expect(page.getByRole('button', { name: 'Add item' })).toBeEnabled()
  })
})
