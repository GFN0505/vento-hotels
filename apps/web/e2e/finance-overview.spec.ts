// Finance for owners (spec: docs/specs/stage-5-finance-home.md), on the demo group. Adaeze (owner)
// opens Finance on the overview, reads the month and what's owed, opens Owed to us and We owe, and
// reaches the journals through the Accounting menu. Her menu leaves out the staff screens. Desktop
// and phone, with no sideways scroll on the phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function owner(page: Page, tag: string) {
  const domain = seedDemoGroup(tag, PASSWORD)
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function openMenu(page: Page) {
  const menu = page.getByRole('button', { name: 'Open menu' })
  if (await menu.isVisible()) await menu.click()
  return page.getByRole('navigation', { name: 'Main' }).filter({ visible: true })
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('the owner reads the money at a glance and opens the page behind each figure', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      await owner(page, `finance-home-${testInfo.project.name}`)

      const nav = await openMenu(page)
      await expect(nav.getByRole('link', { name: 'Finance' })).toBeVisible()
      await expect(nav.getByRole('link', { name: 'Guest inbox' })).toBeVisible()
      for (const staff of ['My rooms', 'Inspections', 'Room checks', 'Lost and found']) {
        await expect(nav.getByRole('link', { name: staff })).toHaveCount(0)
      }
      await expect(nav.getByRole('link', { name: 'Restaurant & bar' })).toHaveCount(0)
      await nav.getByRole('link', { name: 'Finance' }).click()

      await expect(page.getByRole('heading', { name: 'Finance', level: 1 })).toBeVisible()
      await expect(
        page.getByText(/(so far, to \d+ \w{3}| in full) · Compared with [\w–\s]+$/),
      ).toBeVisible()
      await expect(
        page.getByText(/^Money in$|^Nothing in the books for this month yet$/).first(),
      ).toBeVisible()
      await expect(page.getByRole('link', { name: /^Cash in the bank/ })).toBeVisible()
      await expect(page.getByRole('link', { name: /^Petty cash ₦/ })).toBeVisible()
      await expect(page.getByRole('link', { name: /^We owe ₦/ })).toBeVisible()
      if (phone) {
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        )
        expect(wide).toBe(false)
      }

      await page.getByRole('link', { name: /^Owed to us ₦/ }).click()
      await expect(page).toHaveURL(/\/corporate\?segment=owes/)
      await page.goBack()
      await page.getByRole('link', { name: /^We owe ₦/ }).click()
      await expect(page.getByRole('heading', { name: 'Bills', level: 1 })).toBeVisible()
    })
  })
}

test('the Accounting menu reaches the journals, and old ledger links still land there', async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000)
  await owner(page, `finance-accounting-${testInfo.project.name}`)
  await page.goto('/finance')
  await page.getByRole('heading', { name: 'Finance', level: 1 }).waitFor()

  const accounting = page.getByRole('button', { name: 'Accounting' })
  await accounting.focus()
  await page.keyboard.press('ArrowDown')
  const menu = page.getByRole('menu', { name: 'Accounting' })
  await expect(menu.getByRole('menuitem', { name: 'Journals' })).toBeFocused()
  await expect(menu.getByRole('menuitem', { name: 'Profit and loss' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(accounting).toBeFocused()

  await accounting.click()
  await menu.getByRole('menuitem', { name: 'Journals' }).click()
  await expect(page).toHaveURL(/\/finance\/accounting$/)
  await expect(page.getByRole('heading', { name: 'General ledger', level: 1 })).toBeVisible()

  await page.goto('/finance?tab=months')
  await expect(page).toHaveURL(/\/finance\/accounting\?tab=months$/)
  await expect(page.getByText('Locked', { exact: true }).first()).toBeVisible()
})

// A screen opened from Finance stays in Finance (docs/UX-STANDARD.md, "Navigation"): the menu keeps
// Finance highlighted, the Finance tabs sit above the report, and the back link returns to Finance.
// The P&L's sections share their figure columns, so Month sits at the same place in each.
for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('Profit and loss opened from Finance reads as a Finance page', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      await owner(page, `finance-via-${testInfo.project.name}`)
      await page.goto('/finance')
      await page.getByRole('heading', { name: 'Finance', level: 1 }).waitFor()
      await page
        .getByLabel('Hotel', { exact: true })
        .selectOption({ label: 'Kora Victoria Island' })
      await page.getByRole('button', { name: 'Accounting' }).click()
      await page.getByRole('menuitem', { name: 'Profit and loss' }).click()

      await expect(page.getByRole('heading', { name: 'P&L', level: 1 })).toBeVisible()
      const main = page.getByRole('main')
      await expect(main.getByRole('navigation', { name: 'Finance' })).toBeVisible()
      await expect(main.getByRole('button', { name: 'Accounting' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      await expect(main.getByRole('link', { name: 'Reports', exact: true })).toHaveCount(0)

      const month = main.getByRole('columnheader', { name: 'Month', exact: true })
      await expect(month.nth(1)).toBeVisible()
      const first = await month.nth(0).boundingBox()
      const second = await month.nth(1).boundingBox()
      expect(first && second && Math.abs(first.x - second.x)).toBeLessThan(1)
      expect(first && second && Math.abs(first.width - second.width)).toBeLessThan(1)

      const nav = await openMenu(page)
      await expect(nav.getByRole('link', { name: 'Finance' })).toHaveAttribute(
        'aria-current',
        'page',
      )
      await expect(nav.getByRole('link', { name: 'Reports' })).not.toHaveAttribute(
        'aria-current',
        'page',
      )
      if (phone) await page.getByRole('button', { name: 'Close menu' }).click()

      // A refresh keeps it; the back link returns to the overview.
      await page.reload()
      await expect(main.getByRole('navigation', { name: 'Finance' })).toBeVisible()
      await main.getByRole('link', { name: 'Finance', exact: true }).click()
      await expect(page).toHaveURL(/\/finance(\?|$)/)
      await expect(page.getByRole('heading', { name: 'Finance', level: 1 })).toBeVisible()
    })
  })
}
