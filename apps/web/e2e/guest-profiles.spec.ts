// Guest profiles (spec: docs/specs/stage-4-guest-profiles.md), on the demo group. Desktop: Tunde
// (GM, Victoria Island) merges the Ama Owusu pair, opens Mr Kwame Mensah from a reservation and
// back, blacklists him and sees the banner with Victoria Island's block in New reservation. Phone:
// the list, a profile and the merge, with no sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { lagosDay, outsideFestive, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'
const REASON = 'Damaged room 214, unpaid ₦180,000'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function noSidewaysScroll(page: Page) {
  const wide = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(wide).toBe(false)
}

async function openKwame(page: Page) {
  await page.goto('/guests')
  await expect(page.getByRole('heading', { name: 'Guests', level: 1 })).toBeVisible()
  await page.getByLabel('Search by name, phone or email').fill('Kwame Mensah')
  await page.getByRole('link', { name: /Mr Kwame Mensah/ }).click()
  await expect(page.getByRole('heading', { name: 'Mr Kwame Mensah', level: 1 })).toBeVisible()
}

async function mergeAmas(page: Page) {
  await page.goto('/guests?view=duplicates')
  await page.getByRole('link', { name: 'Compare Ms Ama Owusu and Ms Ama Owusu' }).click()
  await expect(page.getByRole('heading', { name: 'Merge guests', level: 1 })).toBeVisible()
  // D48: the email the kept profile lacks comes from the other, the two same-named profiles are
  // told apart, and nationality is the country's name.
  await expect(page.getByRole('radio', { name: /^a•••@/ })).toBeChecked()
  await expect(page.getByRole('radio', { name: /^Ms Ama Owusu · / })).toHaveCount(2)
  await expect(page.getByText('Ghana').first()).toBeVisible()
  await page.getByRole('button', { name: 'Merge', exact: true }).click()
  const confirm = page.getByRole('dialog', { name: 'Merge into one profile?' })
  await expect(
    confirm.getByText("Stays, notes and chats move to the kept profile. This can't be undone."),
  ).toBeVisible()
  await confirm.getByRole('button', { name: 'Merge', exact: true }).click()
  await expect(page.getByText('Profiles merged')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Ms Ama Owusu', level: 1 })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('open a profile from a reservation, blacklist and see the banner, merge the duplicates', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`profiles-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await mergeAmas(page)

    await openKwame(page)
    await expect(page.getByText('VIP', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('High floor')).toBeVisible()
    await expect(page.getByText(/Flies in from Accra/)).toBeVisible()
    // Tunde works at Victoria Island only: the Ikeja stay isn't his to see.
    const stays = page.getByRole('heading', { name: 'Stays' }).locator('..')
    await expect(stays.getByText(/Kora Victoria Island/)).toBeVisible()
    await expect(stays.getByText(/Kora Ikeja GRA/)).toHaveCount(0)

    // From the reservation back to the profile.
    await stays.getByRole('link', { name: /^VI-/ }).click()
    await page.getByRole('link', { name: 'Mr Kwame Mensah' }).click()
    await expect(page.getByRole('heading', { name: 'Mr Kwame Mensah', level: 1 })).toBeVisible()

    await page.getByRole('button', { name: 'Blacklist', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Blacklist Mr Kwame Mensah?' })
    await dialog.getByLabel('Reason').fill(REASON)
    await dialog.getByRole('button', { name: 'Blacklist' }).click()
    await expect(page.getByText('Guest blacklisted')).toBeVisible()
    await expect(page.getByText(`Blacklisted · ${REASON}`).first()).toBeVisible()

    // New reservation at Victoria Island, which blocks blacklisted guests.
    await page.goto('/reservations')
    await page.getByRole('heading', { name: 'Reservations', level: 1 }).waitFor()
    await page.keyboard.press('n')
    const sheet = page.getByRole('dialog', { name: 'New reservation' })
    const [arrival, departure] = outsideFestive(lagosDay(20), 2)
    await sheet.getByLabel('Arrival').fill(arrival)
    await sheet.getByLabel('Departure').fill(departure)
    await sheet.getByLabel('Adults').fill('1')
    await sheet.getByLabel('Adults').press('Enter')
    const show = sheet.getByRole('button', { name: /plans? for Deluxe King$/ })
    if (await show.isVisible()) await show.click()
    await sheet.getByRole('radio', { name: /^Bed & breakfast/ }).check()
    await sheet.getByRole('button', { name: 'Continue to guest' }).click()
    await sheet.getByLabel('Find a guest').fill('Kwame')
    await sheet.getByRole('option', { name: /Kwame Mensah/ }).click()
    await expect(sheet.getByText(`Blacklisted · ${REASON}`)).toBeVisible()
    await expect(
      sheet.getByText(
        "Blacklisted guests can't be booked at Kora Victoria Island. Ask the GM to lift it.",
      ),
    ).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('the list, a profile and the merge fit a phone', async ({ page }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`profiles-${testInfo.project.name}`, PASSWORD)
    await signedIn(page, 'tunde', domain)
    await openKwame(page)
    await expect(page.getByText('Extra pillows')).toBeVisible()
    await noSidewaysScroll(page)
    await mergeAmas(page)
    await noSidewaysScroll(page)
  })
})
