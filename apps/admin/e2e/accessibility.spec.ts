// Every admin page and dialog, scanned for accessibility problems in light and dark mode, on desktop
// and phone (docs/UX-STANDARD.md, section 5). New admin pages get a line here.
import { expect, type Page, test } from '@playwright/test'
import {
  expectAccessible,
  PASSWORD,
  seedGroup,
  seedStaff,
  signIn,
  switchToDarkMode,
} from './support'

test.describe.configure({ mode: 'parallel' })

const PUBLIC_PAGES = ['/sign-in', '/join/an-invite-link-that-does-not-work']

async function openGroup(page: Page, slug: string) {
  await page.goto('/')
  await page.getByPlaceholder("Name, link name or owner's email").fill(slug)
  await page.getByRole('button', { name: 'Search' }).click()
  await page.getByRole('link', { name: 'Kora Hotels Group' }).click()
  await page.getByRole('heading', { name: 'Modules and add-ons' }).waitFor()
}

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} mode`, () => {
    for (const path of PUBLIC_PAGES) {
      test(`${path} has no accessibility problems`, async ({ page }) => {
        await page.goto(path)
        if (theme === 'dark') await switchToDarkMode(page)
        await expectAccessible(page)
      })
    }

    test('the code step and setting up two-step have no accessibility problems', async ({
      page,
    }, testInfo) => {
      const ready = seedStaff(`a11y-code-${theme}-${testInfo.project.name}`)
      await page.goto('/sign-in')
      if (theme === 'dark') await switchToDarkMode(page)
      await page.getByLabel('Email').fill(ready)
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await page.getByLabel('Code').waitFor()
      await expectAccessible(page)

      await page.context().clearCookies()
      const fresh = seedStaff(`a11y-setup-${theme}-${testInfo.project.name}`, { twoStep: false })
      await page.goto('/sign-in')
      await page.getByLabel('Email').fill(fresh)
      await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
      await page.getByRole('button', { name: 'Sign in' }).click()
      await expect(page).toHaveURL(/set-up-two-step/)
      await expectAccessible(page)
    })

    test('staff pages and dialogs have no accessibility problems', async ({ page }, testInfo) => {
      test.setTimeout(120_000)
      const slug = seedGroup(`${theme}-${testInfo.project.name}`)
      await signIn(page, seedStaff(`a11y-${theme}-${testInfo.project.name}`))
      if (theme === 'dark') await switchToDarkMode(page)
      await expectAccessible(page)

      await openGroup(page, slug)
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Switch on Finance' }).click()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // Bulk selection: everything chosen, then the one-reason dialog for all of them.
      await page.getByLabel('Select all').check()
      await expect(page.getByText('13 modules selected')).toBeVisible()
      await expectAccessible(page)
      await page.getByRole('button', { name: 'Switch off', exact: true }).click()
      await expect(page.getByRole('dialog')).toContainText('Switch off 13 modules')
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      // Group status and owners (decision 0052): the suspend and change-email dialogs.
      await page.getByRole('button', { name: 'Suspend group' }).click()
      await expect(page.getByRole('dialog')).toContainText('Nothing is deleted')
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page
        .getByRole('button', { name: /^Change email for/ })
        .first()
        .click()
      await expect(page.getByLabel('New sign-in email')).toBeVisible()
      await expectAccessible(page)
      await page.keyboard.press('Escape')
      await page
        .getByRole('button', { name: /^Change SMS sender for/ })
        .first()
        .click()
      await expectAccessible(page)
      await page.keyboard.press('Escape')

      // The group's Ask Vento usage, over 30 days so the demo's busiest people show.
      await page.getByRole('main').getByRole('link', { name: 'Ask Vento usage' }).click()
      await page.getByText('30 days').click()
      await expect(page.getByRole('table', { name: 'Busiest people' })).toBeVisible()
      await expectAccessible(page)
      await page.goBack()
      await page.goBack()

      await page.getByRole('button', { name: 'Open support view' }).click()
      await expectAccessible(page)
      await page.getByLabel('Reason').fill('Accessibility check')
      await page.getByRole('button', { name: 'Open read-only view' }).click()
      for (const tab of ['Home', 'Reservations', 'Rooms', 'Bills', 'Settings']) {
        await page
          .getByRole('navigation', { name: 'Support view' })
          .getByRole('link', { name: tab })
          .click()
        await page.getByRole('button', { name: 'Leave' }).waitFor()
        await page.waitForLoadState('networkidle')
        await expectAccessible(page)
      }

      for (const path of ['/ask-vento?period=30d', '/problems', '/activity', '/team']) {
        await page.goto(path)
        await page.waitForLoadState('networkidle')
        await expectAccessible(page)
      }
      await page.getByRole('button', { name: 'Invite' }).click()
      await expectAccessible(page)
    })
  })
}
