// Group reservations and the rooming list (spec: docs/specs/stage-1-group-reservations.md), on the
// demo group: Chiamaka opens the Ibekwe–Okoli wedding (10 rooms, 7 named), pastes the last three
// names, opens the master folio, then books a new group of two rooms. Desktop and phone.
import { expect, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

test('names a group’s rooms from a pasted list, opens its master folio and books a new group', async ({
  page,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`groups-${testInfo.project.name}`, PASSWORD)
  await signIn(page, `chiamaka@${domain}`, PASSWORD)
  await expect(page.getByRole('heading', { name: /^Good/ })).toBeVisible()

  await page.goto('/reservations?view=all&q=ibekwe')
  await page
    .getByRole('link', { name: /Ibekwe–Okoli wedding/ })
    .first()
    .click()
  await expect(page.getByRole('heading', { name: 'Ibekwe–Okoli wedding', level: 1 })).toBeVisible()
  await expect(page.getByText('7 of 10', { exact: true })).toBeVisible()

  // Unnamed rooms first, then the list pasted.
  await page.getByRole('button', { name: /^Unnamed/ }).click()
  await expect(page.getByText('Name to come')).toHaveCount(3)
  await page.getByRole('button', { name: 'Add names' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add names · rooming list' })
  await sheet
    .getByLabel('The list')
    .fill(
      'Mrs Halima Garba, 0803 555 0201, Deluxe King\nOscar Mbeki, oscar@example.com, Executive\nIdris Lawan, 0803 555 0203',
    )
  await expect(sheet.getByText('“Executive” → Executive King')).toBeVisible()
  await sheet.getByRole('button', { name: 'Add 3 names' }).click()
  await expect(page.getByText('3 names added')).toBeVisible()
  await expect(page.getByText('10 of 10', { exact: true })).toBeVisible()
  await expect(page.getByText('Every room has its guest’s name.')).toBeVisible()

  // The master folio: the group's one bill.
  await page.getByRole('link', { name: 'Open master folio' }).click()
  await expect(page.getByRole('heading', { name: 'Ibekwe–Okoli wedding', level: 1 })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Master folio · Ibekwe–Okoli wedding' })).toBeVisible()

  // A new group of two rooms.
  await page.goto('/reservations?sheet=group')
  const book = page.getByRole('dialog', { name: 'New group booking' })
  await book.getByLabel('Group name').fill('Lagos Tech Week speakers')
  await book.getByLabel('First name').fill('Musa')
  await book.getByLabel('Last name').fill('Abdullahi')
  await book.getByRole('textbox', { name: 'Phone' }).fill('0803 555 0301')
  await book.getByLabel('Standard Queen rooms').fill('2')
  await book.getByRole('button', { name: 'Book 2 rooms' }).click()
  await expect(
    page.getByRole('heading', { name: 'Lagos Tech Week speakers', level: 1 }),
  ).toBeVisible()
  await expect(page.getByText('0 of 2', { exact: true })).toBeVisible()
})
