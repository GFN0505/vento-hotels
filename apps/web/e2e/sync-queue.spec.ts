// The sync queue (spec: docs/specs/stage-2-sync-queue.md), on the demo group as Grace Akpan
// (housekeeping supervisor, Kora Victoria Island): empty when nothing waits; offline, a mark waits
// on the device and the top bar's chip opens the queue; a refused check-in reads in Vento's words
// with Open check-in and a confirmed Discard that leaves nothing of it on the device; another
// person's change is only counted; back online the mark syncs, and when someone else changed the
// room meanwhile it reads as a fact with OK. Desktop and phone (375px wide, no sideways scroll).
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'
import {
  addToOutbox,
  othersChange,
  readOutbox,
  refusedCheckIn,
  savedForOffline,
} from './sync-queue-support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

const tile = (page: Page, number: string) =>
  page.getByRole('button', { name: new RegExp(`^Room ${number}, `) })

async function markOnBoard(page: Page, number: string, mark: 'Mark clean' | 'Mark dirty') {
  await tile(page, number).click()
  await page
    .getByRole('dialog', { name: `Room ${number}` })
    .getByRole('button', { name: mark })
    .click()
}

test('shows what waits and what needs you, discards with a confirm, and clears when synced', async ({
  page,
  context,
  browser,
  isMobile,
}, testInfo) => {
  test.setTimeout(180_000)
  const domain = seedDemoGroup(`sync-queue-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'grace', domain)

  // Nothing on the device yet.
  await page.getByRole('link', { name: 'Sync queue: Online' }).click()
  await expect(page.getByRole('heading', { name: 'Sync queue', level: 1 })).toBeVisible()
  await expect(page.getByText('Everything is synced')).toBeVisible()

  // Offline, a mark waits on the device; the chip counts it and opens the queue.
  await page.goto('/housekeeping')
  await expect(page.getByRole('heading', { name: 'Floor 5' })).toBeVisible()
  // The app is kept on the device, so the queue opens again after a reload offline.
  await savedForOffline(page)
  await context.setOffline(true)
  await markOnBoard(page, '1102', 'Mark clean')
  await expect(page.getByText('1102 marked clean · Will sync')).toBeVisible()
  await page.getByRole('link', { name: "See what's waiting" }).click()
  await expect(page.getByRole('heading', { name: 'Sync queue', level: 1 })).toBeVisible()
  const waiting = page.getByRole('region', { name: 'Waiting to sync · nothing to do' })
  await expect(waiting.getByRole('listitem')).toHaveCount(1)
  await expect(waiting).toContainText('1102 marked clean')
  await expect(waiting).toContainText('Room status')
  await expect(page.getByText("You're offline.", { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeDisabled()

  // A check-in Vento refused, and a change someone else left on this device.
  await expect.poll(async () => (await readOutbox(page)).length).toBe(1)
  const [mark] = (await readOutbox(page)) as { memberId: string; input: { propertyId: string } }[]
  if (!mark) throw new Error('The mark should be waiting on the device.')
  const { memberId } = mark
  const { propertyId } = mark.input
  await addToOutbox(page, [refusedCheckIn(memberId, propertyId), othersChange(propertyId)])
  await page.reload()
  await expect(
    page.getByRole('link', { name: 'Sync queue: Offline 2 saved here, 1 needs you' }),
  ).toBeVisible()
  const card = page.getByRole('listitem', { name: 'Daniel Mensah checked in to 502' })
  await expect(card).toContainText("couldn't sync: 502 went out of order at 11:40.")
  await expect(card).toContainText(/Check-in · saved \d\d:\d\d/)
  await expect(card.getByRole('button', { name: 'Open check-in' })).toBeVisible()
  await expect(
    page.getByText('1 more change is saved here by someone else. It syncs when they sign in.'),
  ).toBeVisible()
  await expect(page.getByText('1104 marked dirty')).toHaveCount(0)
  if (isMobile) {
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    const box = await card.getByRole('button', { name: 'Discard…' }).boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(48)
  }

  // Discard asks first, then nothing of the check-in is left on the device.
  await card.getByRole('button', { name: 'Discard…' }).click()
  const confirm = page.getByRole('dialog', { name: "Discard Daniel Mensah's check-in to 502?" })
  await expect(confirm).toContainText('The ID details typed for it were already deleted.')
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(card).toBeVisible()
  await card.getByRole('button', { name: 'Discard…' }).click()
  await confirm.getByRole('button', { name: 'Discard check-in' }).click()
  await expect(card).toHaveCount(0)
  expect(JSON.stringify(await readOutbox(page))).not.toContain('Daniel Mensah')

  if (!isMobile) {
    // Meanwhile the owner marks 1102 clean too, later than Grace did.
    const owner = await browser.newContext()
    const ownerPage = await owner.newPage()
    await signedIn(ownerPage, 'adaeze', domain)
    await ownerPage.goto('/housekeeping')
    await ownerPage.getByRole('button', { name: /^Kora Victoria Island/ }).click()
    await markOnBoard(ownerPage, '1102', 'Mark clean')
    await expect(ownerPage.getByText('1102 marked clean')).toBeVisible()
    await owner.close()
  }

  // Back online: the mark syncs. Kept out by the later change, it reads as a fact with OK.
  await context.setOffline(false)
  await expect(waiting).toHaveCount(0, { timeout: 40_000 })
  if (!isMobile) {
    const kept = page.getByRole('listitem', { name: '1102 marked clean' })
    await expect(kept).toContainText('Changed meanwhile')
    await expect(kept).toContainText(/Kept as clean\./)
    await expect(kept.getByRole('button', { name: 'Discard…' })).toHaveCount(0)
    await kept.getByRole('button', { name: 'OK' }).click()
  }
  await expect(page.getByText('Everything is synced')).toBeVisible()
  await expect(page.getByText(/^This device · last synced \d\d:\d\d$/)).toBeVisible()
  // Someone else's change stays for them.
  await expect(page.getByText('1 more change is saved here by someone else.')).toBeVisible()
})
