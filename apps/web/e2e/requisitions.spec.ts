// Requisitions and transfers (spec: docs/specs/stage-5-requisitions.md, "Tests"), on the demo group,
// on a phone (the demo already has RQ-VI-0001 to 0003). Tunde asks the Kitchen store for 2 kg of tilapia for the Kitchen; Femi approves it
// with his PIN; Musa issues it on the phone with his. Then Musa sends a bag of rice to Kora Ikeja
// GRA's Main store and Adaeze receives it there with hers. Each screen is checked for
// accessibility problems on the way.
import { expect, type Locator, type Page, test } from '@playwright/test'
import { expectAccessible, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

// One phone, passed between people: each signs in afresh.
async function signedIn(page: Page, who: string, domain: string) {
  await page.context().clearCookies()
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

async function digits(scope: Locator, pin: string) {
  for (const digit of pin) await scope.getByRole('button', { name: digit, exact: true }).click()
}

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Issuing and receiving are phone screens.')

  test('Tunde raises, Femi approves and Musa issues a requisition, each with their own PIN', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`requisitions-${testInfo.project.name}`, PASSWORD)

    const tunde = page
    await signedIn(tunde, 'tunde', domain)
    // D39: Tunde sees what stores hold, so sending more than that is said before any PIN is asked.
    // (Musa counts blind: his store is checked after his PIN, so trying quantities tells him nothing.)
    await tunde.goto('/stores/transfers/new')
    await expect(tunde.getByRole('heading', { name: 'New transfer', level: 1 })).toBeVisible()
    await tunde.getByLabel('From').selectOption({ label: 'Main store' })
    await tunde.getByLabel('To', { exact: true }).selectOption({ label: 'Kitchen store' })
    await tunde.getByLabel('Item').selectOption({ label: 'Rice (50kg bag)' })
    await tunde.getByLabel('Quantity').fill('9999')
    await tunde.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(
      tunde.getByText('More than the store has. Send less, or count the store first.'),
    ).toBeVisible()
    await expect(tunde.getByRole('dialog', { name: 'Send' })).toHaveCount(0)
    await tunde.goto('/stores/requisitions/new')
    await expect(tunde.getByRole('heading', { name: 'New requisition', level: 1 })).toBeVisible()
    await expectAccessible(tunde)
    await tunde.getByLabel('Store').selectOption({ label: 'Kitchen store' })
    await tunde.getByLabel('For', { exact: true }).selectOption({ label: 'Kitchen' })
    await tunde.getByLabel('Item').selectOption({ label: 'Tilapia (whole)' })
    // D35: what the store holds, and a warning when the ask is more than that.
    await tunde.getByLabel('Quantity').fill('999')
    await expect(tunde.getByText(/^More than the Kitchen store has: .* on hand\.$/)).toBeVisible()
    await tunde.getByLabel('Quantity').fill('2')
    await expect(tunde.getByText(/ on hand$/).first()).toBeVisible()
    await tunde.getByRole('button', { name: 'Submit' }).click()
    await expect(tunde.getByText('RQ-VI-0004 sent for approval')).toBeVisible()
    const url = tunde.url()
    // Tunde raised it: he can't approve it.
    await expect(tunde.getByRole('button', { name: 'Approve' })).toHaveCount(0)
    await expect(tunde.getByText(/^Raised by you, so someone else approves it/)).toBeVisible()

    const femi = page
    await signedIn(femi, 'femi', domain)
    await femi.goto(url)
    await expect(femi.getByText('To approve').first()).toBeVisible()
    await femi.getByRole('button', { name: 'Approve' }).click()
    const approve = femi.getByRole('dialog', { name: 'Approve RQ-VI-0004' })
    await digits(approve, '7430')
    await approve.getByRole('button', { name: 'Approve' }).click()
    await expect(femi.getByText('RQ-VI-0004 approved: the storekeeper can issue it')).toBeVisible()

    const musa = page
    await signedIn(musa, 'musa', domain)
    await musa.goto('/stores')
    await musa.getByRole('button', { name: 'Requisitions' }).click()
    await musa.getByLabel('Status').selectOption({ label: 'To issue' })
    await musa.getByRole('link', { name: /RQ-VI-0004 · Kitchen/ }).click()
    await musa.getByRole('button', { name: 'Issue' }).click()
    await expect(musa.getByRole('heading', { name: 'Issue RQ-VI-0004', level: 1 })).toBeVisible()
    await expectAccessible(musa)
    await musa.getByRole('button', { name: 'Issue', exact: true }).click()
    await expect(musa.getByText("Enter what you're issuing on at least one line.")).toBeVisible()
    await musa.getByRole('button', { name: 'All 2' }).click()
    // What was typed stays on the phone through a reload.
    await musa.reload()
    await expect(musa.getByLabel(/^Issue now/)).toHaveValue('2')
    await musa.getByRole('button', { name: 'Issue', exact: true }).click()
    const pin = musa.getByRole('dialog', { name: 'Issue' })
    await digits(pin, '3164')
    await pin.getByRole('button', { name: 'Issue' }).click()
    await expect(musa.getByText('RQ-VI-0004 issued')).toBeVisible()
    await expect(musa.getByText('Issued', { exact: true }).first()).toBeVisible()
    expect(
      await musa.evaluate(() =>
        Object.keys(sessionStorage).filter((k) => k.startsWith('vento:issue:')),
      ),
    ).toEqual([])
  })

  test('Musa sends a bag of rice to Ikeja and Adaeze receives it there with her PIN', async ({
    page,
  }, testInfo) => {
    test.setTimeout(240_000)
    const domain = seedDemoGroup(`transfers-${testInfo.project.name}`, PASSWORD)

    const musa = page
    await signedIn(musa, 'musa', domain)
    await musa.goto('/stores/transfers/new')
    await expect(musa.getByRole('heading', { name: 'New transfer', level: 1 })).toBeVisible()
    await expectAccessible(musa)
    await musa.getByLabel('From').selectOption({ label: 'Main store' })
    await musa
      .getByLabel('To', { exact: true })
      .selectOption({ label: 'Kora Ikeja GRA · Main store' })
    await musa.getByLabel('Item').selectOption({ label: 'Rice (50kg bag)' })
    await musa.getByLabel('Quantity').fill('1')
    await musa.getByRole('button', { name: 'Send', exact: true }).click()
    const send = musa.getByRole('dialog', { name: 'Send' })
    await digits(send, '3164')
    await send.getByRole('button', { name: 'Send' }).click()
    await expect(musa.getByText('TR-VI-0002 sent')).toBeVisible()
    await expect(musa.getByText('On the way').first()).toBeVisible()
    const url = musa.url()
    // Musa works at Victoria Island: someone at Ikeja receives it.
    await expect(musa.getByRole('button', { name: 'Receive' })).toHaveCount(0)

    const adaeze = page
    await signedIn(adaeze, 'adaeze', domain)
    await adaeze.goto(`${url}/receive`)
    await expect(
      adaeze.getByRole('heading', { name: 'Receive TR-VI-0002', level: 1 }),
    ).toBeVisible()
    await expectAccessible(adaeze)
    await adaeze.getByRole('button', { name: 'All 1' }).click()
    await adaeze.getByRole('button', { name: 'Receive', exact: true }).click()
    const pin = adaeze.getByRole('dialog', { name: 'Receive' })
    await digits(pin, '8391')
    await pin.getByRole('button', { name: 'Receive' }).click()
    await expect(adaeze.getByText('TR-VI-0002 received')).toBeVisible()
    await expect(adaeze.getByText('Received', { exact: true }).first()).toBeVisible()
  })
})
