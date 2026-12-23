// Analytics (spec: docs/specs/stage-6-analytics.md), on the demo group, whose days since go-live are
// closed at all four hotels. Adaeze (owner) reads All hotels, switches to Year to date (compared with
// last year only) and back, then chooses a hotel and sees it alone. Tunde (GM at one hotel) sees his
// hotel only. A new group shows the empty state. The demo's dates move with today, so no exact
// figures are asserted. Past figures fill last year before go-live. Desktop and phone.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn, signUpOwnerWithGroup } from './support'

const PASSWORD = 'Demo-pass-42!'

async function openAnalytics(page: Page) {
  await page.goto('/analytics')
  await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible()
}

async function pickPeriod(page: Page, phone: boolean, period: string) {
  if (phone) await page.getByRole('combobox', { name: 'Period' }).selectOption({ label: period })
  else {
    // The period lives in the URL: the radio turns checked once the page has moved there.
    await page.getByRole('radio', { name: period }).click()
    await expect(page.getByRole('radio', { name: period })).toBeChecked()
  }
}

for (const phone of [false, true]) {
  test.describe(phone ? 'phone' : 'desktop', () => {
    test.skip(({ isMobile }) => isMobile !== phone, 'Each screen size has its own run.')

    test('the owner reads the group, changes the period and opens one hotel', async ({
      page,
    }, testInfo) => {
      test.setTimeout(180_000)
      const domain = seedDemoGroup(`analytics-owner-${testInfo.project.name}`, PASSWORD, {
        analyticsHistory: true,
      })
      await signIn(page, `adaeze@${domain}`, PASSWORD)
      await page.getByRole('heading', { name: /^Good/ }).waitFor()
      await openAnalytics(page)

      await expect(page.getByText(/^All hotels · .+ · vs .+$/)).toBeVisible()
      await expect(page.getByText("Figures run to last night's audit.")).toBeVisible()
      const tiles = page.getByRole('list', { name: 'Key figures' })
      await expect(tiles.getByRole('listitem')).toHaveCount(5)
      for (const label of [
        'Occupancy',
        'Average room price',
        'Room revenue per room',
        'Total revenue per room',
        'Revenue',
      ]) {
        await expect(tiles.getByText(label, { exact: true })).toBeVisible()
      }
      for (const code of ['ADR', 'RevPAR', 'TRevPAR']) {
        await expect(tiles.getByText(code, { exact: true })).toBeVisible()
      }
      await expect(tiles.getByText(/^₦[\d,.]+[mk]?$/).first()).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Hotels', level: 2 })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Revenue by channel' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'On the books' })).toBeVisible()
      await expect(page.getByText(/^From tonight, \d+ \w{3}$/)).toBeVisible()

      // Year to date has no previous period: it reads against last year only.
      await pickPeriod(page, phone, 'Year to date')
      await expect(page).toHaveURL(/period=year_to_date/)
      if (phone) {
        const compare = page.getByRole('combobox', { name: 'Compare with' })
        await expect(compare).toHaveValue('last_year')
        await expect(compare.locator('option')).toHaveCount(1)
      } else {
        await expect(page.getByRole('radio', { name: 'Last year' })).toBeChecked()
        await expect(page.getByRole('radio', { name: 'Previous period' })).toHaveCount(0)
      }
      await expect(page.getByText(/^All hotels · \d{4} so far, to .+$/)).toBeVisible()
      // Past figures from the old system fill last year (stage-6-past-figures.md): no empty
      // comparison on the key figures, food and drink as one line, and channels from go-live only.
      await expect(tiles.getByText(/^No figures for/)).toHaveCount(0)
      await expect(tiles.getByText(/ on 20\d\d$/).first()).toBeAttached()
      await expect(page.getByText('Food and drink', { exact: true })).toBeVisible()
      await expect(page.getByText("Channels from each hotel's go-live.")).toBeVisible()

      await pickPeriod(page, phone, 'This month')
      await expect(page).not.toHaveURL(/period=/)
      await page.reload()
      await expect(page.getByText(/^All hotels · .+ · vs .+$/)).toBeVisible()

      await page
        .getByRole('button', { name: /^Show Kora Victoria Island/ })
        .filter({ visible: true })
        .click()
      await expect(page.getByText(/^Kora Victoria Island · .+ · vs .+$/)).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Hotels', level: 2 })).toHaveCount(0)
      await expect(page.getByRole('list', { name: 'Key figures' })).toBeVisible()

      if (phone) {
        const wide = await page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        )
        expect(wide).toBe(false)
      }
    })
  })
}

test('a GM sees his own hotel only, with no Hotels section', async ({ page }, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`analytics-gm-${testInfo.project.name}`, PASSWORD, {
    analyticsHistory: true,
  })
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await openAnalytics(page)

  await expect(page.getByText(/^Kora Victoria Island · .+ · vs .+$/)).toBeVisible()
  await expect(page.getByRole('list', { name: 'Key figures' }).getByRole('listitem')).toHaveCount(5)
  await expect(page.getByRole('heading', { name: 'On the books' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Hotels', level: 2 })).toHaveCount(0)
  await expect(page.getByRole('option', { name: 'All hotels' })).toHaveCount(0)
})

test('a new group sees what fills Analytics, and the way to night audit', async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000)
  await signUpOwnerWithGroup(page, `analytics-empty-${testInfo.project.name}`)
  await openAnalytics(page)

  await expect(
    page.getByText('No figures yet. Analytics fills in after each night audit.'),
  ).toBeVisible()
  await expect(page.getByRole('list', { name: 'Key figures' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Open night audit' }).click()
  await expect(page).toHaveURL(/\/night-audit/)
})
