// Files and steps the data import e2e and accessibility scans share.
import { expect, type Page } from '@playwright/test'

export function roomsFile(numbers: [string, string]) {
  const csv = [
    'Room number,Room type code,Floor,Features,Accessible',
    `${numbers[0]},DLK,9,Sea view,No`,
    `${numbers[1]},EXK,9,,Yes`,
    `${numbers[1]}X,EXEC,9,,No`,
  ].join('\n')
  return { name: 'rooms.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') }
}

export async function openImport(page: Page) {
  await page.goto('/settings/import')
  await page.getByRole('heading', { name: 'Data import', level: 1 }).waitFor()
  const pick = page.getByRole('button', { name: /^Kora Victoria Island/ })
  if (await pick.isVisible()) await pick.click()
  await expect(page.getByText(/^Kora Victoria Island · bring records/)).toBeVisible()
}
