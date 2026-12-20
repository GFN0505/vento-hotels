// Data import (spec: docs/specs/stage-1-data-import.md), on the demo group: Tunde imports two rooms
// at Kora Victoria Island from a file with one wrong room type code, sees the problem on its row,
// skips it, imports, then undoes the import with a reason. Desktop and phone.
import { expect, test } from '@playwright/test'
import { openImport, roomsFile } from './data-import-files'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

test('imports rooms with a problem skipped, then undoes the import', async ({ page }, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`import-${testInfo.project.name}`, PASSWORD)
  await signIn(page, `tunde@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await openImport(page)
  await expect(page.getByRole('radio', { name: /^Rooms/ })).toBeChecked()
  // The seed's own go-live imports (opening balances, suppliers' open bills) are listed already.
  await page.getByRole('list', { name: 'Recent imports' }).waitFor()
  await page.locator('input[type="file"]').setInputFiles(roomsFile(['A901', 'A902']))

  await expect(page.getByRole('heading', { name: 'Import rooms', level: 1 })).toBeVisible()
  const fix = page.getByRole('list', { name: 'Rows to fix' })
  await expect(
    fix.getByText("Room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?"),
  ).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Skip rows with problems' })).toBeChecked()
  await page.getByRole('button', { name: 'Import 2 rooms' }).click()
  await expect(page.getByRole('heading', { name: '2 rooms created' })).toBeVisible()
  await expect(page.getByText(/left$/).first()).toBeVisible()

  await page.getByRole('button', { name: 'Undo this import' }).click()
  const dialog = page.getByRole('dialog', { name: 'Undo this import?' })
  await dialog.getByLabel('Reason (required)').fill('Test file, wrong floor')
  await dialog.getByRole('button', { name: 'Undo 2 rooms' }).click()
  await expect(page.getByRole('heading', { name: 'Import undone' })).toBeVisible()
  await expect(page.getByText('Reason: Test file, wrong floor')).toBeVisible()

  await page.getByRole('button', { name: 'Import another file' }).click()
  await expect(page.getByRole('list', { name: 'Recent imports' }).getByText('Undone')).toBeVisible()
})
