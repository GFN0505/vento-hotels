// Employees (spec: docs/specs/stage-5-employees.md, "Tests"), on the demo group, desktop and phone.
// Yetunde (HR) adds a cleaner who never signs in, then changes her bank account with a reason; a
// GM given employee.manage without employee.pay_view sees the cleaner with her pay Hidden and her
// account masked. Each screen is checked for accessibility problems on the way.
import { expect, type Page, test } from '@playwright/test'
import { expectAccessible, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await page.context().clearCookies()
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

test('Yetunde adds a cleaner and changes her bank account; a GM without pay rights sees it masked', async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000)
  const domain = seedDemoGroup(`employees-${testInfo.project.name}`, PASSWORD)

  await signedIn(page, 'yetunde', domain)
  await page.goto('/employees')
  await expect(page.getByRole('heading', { name: 'Employees', level: 1 })).toBeVisible()
  // Yetunde isn't group-wide, so the top bar starts on the first hotel: the staff are at Victoria Island.
  await page.getByLabel('Hotel', { exact: true }).selectOption({ label: 'Kora Victoria Island' })
  await page.getByRole('link', { name: /Peter Eko/ }).waitFor()
  await expectAccessible(page)

  await page.getByRole('button', { name: /Add employee/ }).click()
  await expect(page.getByRole('heading', { name: 'Add employee', level: 1 })).toBeVisible()
  await expect(page.getByLabel('Staff number')).toHaveValue('KHG-0026')
  await page.getByLabel('Full name').fill('Esther Bassey')
  await page.getByLabel('Phone').fill('0803 555 0199')
  await page.getByLabel('Department').selectOption({ label: 'Rooms' })
  await page.getByLabel('Kora Victoria Island').check()
  await page.getByLabel('Job').fill('Cleaner')
  await page.getByRole('radio', { name: 'Casual' }).check()
  await page.getByLabel('Daily rate').fill('6,000')
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Esther Bassey added')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Esther Bassey', level: 1 })).toBeVisible()
  await expect(page.getByText('Missing bank details').first()).toBeVisible()
  await expect(page.getByText('Casual · ₦6,000.00 a day')).toBeVisible()
  await expectAccessible(page)

  await page.getByRole('button', { name: 'Change bank account' }).click()
  const bank = page.getByRole('dialog', { name: 'Change bank account' })
  await bank.getByLabel('Bank').fill('Opay')
  await bank.getByLabel('Account number').fill('9900077441')
  await bank.getByLabel('Reason').fill('Gave her Opay account on day one')
  await expectAccessible(page)
  await bank.getByRole('button', { name: 'Change bank account' }).click()
  await expect(page.getByText('Bank account changed')).toBeVisible()
  // Masked even for HR (D54); Show asks the API, which checks and audits it.
  await expect(page.getByText('Opay · ••••7441 · Esther Bassey')).toBeVisible()
  await expect(page.getByText('9900077441')).toHaveCount(0)
  await page.getByRole('button', { name: 'Show account number' }).click()
  await expect(page.getByText('Opay · 9900077441 · Esther Bassey')).toBeVisible()
  const profile = page.url()

  // The owner lets GMs keep employees, without their pay.
  await signedIn(page, 'adaeze', domain)
  const granted = await page.request.post('/rpc/permissions/set', {
    data: {
      json: {
        role: 'general_manager',
        permission: 'employee.manage',
        allowed: true,
        reason: 'GMs keep their staff list',
      },
    },
  })
  expect(granted.ok()).toBe(true)

  await signedIn(page, 'tunde', domain)
  await page.goto(profile)
  await expect(page.getByRole('heading', { name: 'Esther Bassey', level: 1 })).toBeVisible()
  await expect(page.getByText('Opay ••••7441')).toBeVisible()
  await expect(page.getByText('Hidden').first()).toBeVisible()
  await expect(page.getByText('9900077441')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show account number' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Change bank account' })).toHaveCount(0)
  await expectAccessible(page)
})
