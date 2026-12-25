// Inspections (spec: docs/specs/stage-2-inspections.md), on the demo group: Blessing Udo finishes 502
// (an arrival in a dirty room) and another vacant room; Grace Akpan (housekeeping supervisor) opens
// Inspections, passes 502 and sends the other back with a failed item and a note. The board names
// both and counts the failure; Blessing finds the room on top of My rooms with the notes; Start
// again, Done, and Grace passes it with no connection, saved on the phone and synced when it's
// back. On phones: 48px choices, the next room opening, no sideways scrolling.
import { type Browser, expect, type Locator, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function as(browser: Browser | null, page: Page | null, who: string, domain: string) {
  const tab = page ?? (await (browser as Browser).newPage())
  await signIn(tab, `${who}@${domain}`, PASSWORD)
  await tab.getByRole('heading', { name: /^Good/ }).waitFor()
  return tab
}

const myList = (page: Page) => page.getByRole('list', { name: 'Rooms to clean, in order' })
const numberOf = async (item: Locator) =>
  ((await item.textContent())?.match(/Room ([\dA-Z-]+?)(?=[A-Z][a-z]|\s|$)/)?.[1] ?? '') as string

// Blessing starts and finishes a room from My rooms.
async function finish(page: Page, number: string) {
  await page.getByRole('button', { name: `Start ${number}` }).click()
  await page.getByRole('button', { name: `Done ${number}` }).click()
  await expect(page.getByText(`${number} clean · waiting for inspection`)).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('passes 502, sends a room back with notes, the board and My rooms say so, and works offline', async ({
    page,
    browser,
    context,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`hk-inspect-${testInfo.project.name}`, PASSWORD)
    const blessing = await as(browser, null, 'blessing', domain)
    await blessing.goto('/my-rooms')
    await expect(blessing.getByRole('heading', { name: 'My rooms · 8' })).toBeVisible()
    await finish(blessing, '502')
    const other = await numberOf(myList(blessing).getByRole('listitem').first())
    await finish(blessing, other)

    // Grace: 502 first (an arrival today), then the other.
    await as(null, page, 'grace', domain)
    await page.goto('/inspections')
    // 303 and 408 are on her list too: the demo has them marked clean by Grace herself, so they're
    // hers and wait for another inspector ("You cleaned it").
    await expect(page.getByRole('heading', { name: 'Inspections · 4' })).toBeVisible()
    const waiting = page.getByRole('region', { name: 'To inspect' }).getByRole('listitem')
    const room502 = waiting.filter({ hasText: /^Room 502/ })
    await expect(room502).toContainText(
      /502\s*Rush.*Cleaned by Blessing U\. · \d\d:\d\d · arrival today/,
    )
    await room502.getByRole('button').click()
    await expect(page.getByRole('heading', { name: 'Inspect 502' })).toBeVisible()
    await expect(page.getByText('1 of 2')).toBeVisible()
    await page.getByRole('button', { name: 'Pass · 502 inspected' }).click()
    await expect(page.getByText('502 inspected', { exact: true })).toBeVisible()

    // The next room opens: fail one item, add a note, send it back.
    await expect(page.getByRole('heading', { name: `Inspect ${other}` })).toBeVisible()
    await page.getByRole('group', { name: 'Bathroom: clean and restock' }).getByText('Fail').click()
    await page.getByLabel(/Note for Blessing/).fill('Hair in shower drain. Bath mat missing.')
    await page.getByRole('button', { name: 'Send back to Blessing · 1 item' }).click()
    await expect(page.getByText(`${other} sent back to Blessing`)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Inspections · 2' })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Sent back' })).toContainText(
      'Bathroom: clean and restock · Hair in shower drain. Bath mat missing.',
    )
    await expect(page.getByRole('region', { name: 'Inspected' })).toContainText('502')

    // The board: 502 inspected, the other sent back, one failure for Blessing.
    await page.goto('/housekeeping')
    await expect(page.getByRole('button', { name: /^Room 502, Inspected,/ })).toHaveAccessibleName(
      /Inspected · Blessing U\.$/,
    )
    await expect(
      page.getByRole('button', { name: new RegExp(`^Room ${other}, Dirty,`) }),
    ).toHaveAccessibleName(/Sent back · Blessing U\.$/)
    await expect(page.getByText(/1 sent back/)).toBeVisible()

    // Blessing: on top of her list with what was wrong; Start again, Done.
    await blessing.reload()
    await expect(myList(blessing).getByRole('listitem').first()).toContainText(
      new RegExp(`${other}.*Sent back.*Bathroom: clean and restock · Hair in shower drain`),
    )
    await myList(blessing).getByRole('listitem').first().getByRole('button').first().click()
    await expect(blessing.getByRole('region', { name: 'Sent back' })).toContainText(
      'Sent back by Grace A.',
    )
    await blessing.getByRole('button', { name: 'Start again' }).click()
    await blessing.getByRole('button', { name: 'Room clean · send to inspection' }).click()
    await blessing.close()

    // Grace passes it with no connection: saved on the phone, synced when it's back.
    await page.goto('/inspections')
    await expect(page.getByRole('heading', { name: 'Inspections · 3' })).toBeVisible()
    await context.setOffline(true)
    await expect(page.getByText("You're offline.")).toBeVisible()
    await page.getByRole('button', { name: new RegExp(`^Room ${other}`) }).click()
    await expect(page.getByText(/Sent back once today/)).toBeVisible()
    await page.getByRole('button', { name: `Pass · ${other} inspected` }).click()
    await expect(page.getByRole('region', { name: 'Inspected' })).toContainText(
      'Saved on this device',
    )
    await context.setOffline(false)
    await expect(page.getByText("You're offline.")).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Inspected' })).not.toContainText(
      'Saved on this device',
    )
    await page.reload()
    await expect(page.getByRole('region', { name: 'Inspected' })).toContainText(other)
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('inspects on the phone: 48px choices, the note, and no sideways scrolling', async ({
    page,
    browser,
  }, testInfo) => {
    test.setTimeout(150_000)
    const domain = seedDemoGroup(`hk-inspect-${testInfo.project.name}`, PASSWORD)
    const blessing = await as(browser, null, 'blessing', domain)
    await blessing.goto('/my-rooms')
    await finish(blessing, '502')
    await blessing.close()

    await as(null, page, 'grace', domain)
    await page.goto('/inspections')
    await page.getByRole('button', { name: /^Room 502/ }).click()
    await expect(page.getByRole('heading', { name: 'Inspect 502' })).toBeVisible()
    const item = page.getByRole('group', { name: 'Final look' })
    await expect(item.getByText('Fail')).toHaveCSS('height', '48px')
    await item.getByText('Fail').click()
    await expect(page.getByRole('radio', { name: 'Fail' }).last()).toBeChecked()
    const send = page.getByRole('button', { name: 'Send back to Blessing · 1 item' })
    await expect(send).toHaveCSS('height', '56px')
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    // Changing the answer back makes it a pass again.
    await item.getByText('Pass').click()
    await page.getByRole('button', { name: 'Pass · 502 inspected' }).click()
    await expect(page.getByRole('region', { name: 'Inspected' })).toContainText('502')
  })
})
