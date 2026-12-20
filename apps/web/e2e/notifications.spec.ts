// Notifications (spec: docs/specs/stage-2-notifications.md), on the demo group: last night's
// "Night audit finished" waits for Adaeze (owner, one per hotel) and Tunde (GM, Victoria Island);
// the bell counts it, the page lists it with the table of who gets what, opening it goes to Night
// audit and marks it read, Mark all read clears the rest. Chiamaka (front desk) has only the
// booking site's. Phones:
// the same from the bell at 375px with no sideways scrolling.
import { expect, type Page, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function signedIn(page: Page, who: string, domain: string) {
  await signIn(page, `${who}@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
}

const bell = (page: Page) => page.getByRole('button', { name: /^Notifications, / })

test("the owner reads, opens and clears alerts; the GM has his; the desk has only the site's", async ({
  page,
  browser,
  isMobile,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`notif-${testInfo.project.name}`, PASSWORD)
  await signedIn(page, 'adaeze', domain)
  await page.goto('/notifications?hotel=all')
  await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible()
  await expect(page.getByText('Adaeze Okafor · Owner · All hotels')).toBeVisible()
  const alerts = page.getByRole('region', { name: 'Alerts' })
  // One close per hotel, newest first, each naming its hotel; and Victoria Island's D−6 close
  // (Mr Okonkwo's check-out), read that morning.
  await expect(alerts.getByText('Night audit finished')).toHaveCount(5)
  await expect(alerts.getByText(/^Business date \d+ \w{3} · Kora Victoria Island$/)).toHaveCount(2)
  // And this morning's room check difference in 406 (or last night's, seeded before 10:00).
  await expect(bell(page)).toHaveAccessibleName(/5 unread alerts$/)
  // The table of who gets what (read only).
  const table = page.getByRole('region', { name: 'What each role is alerted about' })
  await expect(table.getByRole('row', { name: /Night audit stopped GM and owner/ })).toBeVisible()
  // Needs action: only the room check difference.
  await page.getByRole('tab', { name: /^Needs action/ }).click()
  await expect(page).toHaveURL(/filter=action/)
  await expect(
    page.getByText(/Room 406 · shown vacant, found used at \d\d:00/).first(),
  ).toBeVisible()
  await expect(alerts.getByText('Night audit finished')).toHaveCount(0)
  await page.getByRole('tab', { name: 'All' }).click()

  // From the bell: open Victoria Island's, which marks it read and selects its hotel.
  await bell(page).click()
  const panel = page.getByRole('region', { name: 'Notifications' })
  const vi = panel
    .getByRole('listitem')
    .filter({ hasText: 'Kora Victoria Island' })
    .filter({ hasText: 'Night audit finished' })
  await vi.getByRole('link', { name: 'Open night audit' }).click()
  await expect(page).toHaveURL(/\/night-audit/)
  await expect(page.getByRole('heading', { name: 'Night audit', level: 1 })).toBeVisible()
  // Now at Victoria Island alone: its close is read; the room check difference waits.
  await expect(bell(page)).toHaveAccessibleName(/1 unread alert$/)

  // Back to every hotel: four left, then Mark all read clears them.
  await page.goto('/notifications?hotel=all')
  await expect(bell(page)).toHaveAccessibleName(/4 unread alerts$/)
  await page.getByRole('button', { name: 'Mark all read' }).click()
  await expect(bell(page)).not.toHaveAccessibleName(/unread/)
  await expect(page.getByRole('button', { name: 'Mark all read' })).toBeDisabled()
  if (isMobile) {
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 375)
  }

  // Tunde (GM at Victoria Island) has his own, unread: the owner reading hers changed nothing.
  const gm = await (await browser.newContext()).newPage()
  await signedIn(gm, 'tunde', domain)
  // Last night's close, the seed's three faults he didn't report himself (702, 905, the lift), the
  // room check difference in 406, and the booking site's: three bookings (Ada Okafor, Ngozi Eze and
  // Bayo Adeyemi) and Ngozi Eze's deposit paid on the site; and the channels' (Stage 4 brick 5): three
  // OTA bookings and the overbooked one.
  await expect(bell(gm)).toHaveAccessibleName(/13 unread alerts$/)
  // The bell's panel shows the newest; the page has last night's close too.
  await gm.goto('/notifications')
  await expect(
    gm.getByRole('region', { name: 'Alerts' }).getByText('Night audit finished').first(),
  ).toBeVisible()

  // Chiamaka (front desk) isn't sent night audit alerts: only the booking site's three bookings and
  // the deposit paid on it, and the channels' three OTA bookings and the overbooked one.
  const desk = await (await browser.newContext()).newPage()
  await signedIn(desk, 'chiamaka', domain)
  await expect(bell(desk)).toHaveAccessibleName(/8 unread alerts$/)
  await desk.goto('/notifications')
  await expect(desk.getByText(/Paid on the site · ₦[\d,.]+ · Ngozi Eze$/)).toBeVisible()
  await expect(
    desk.getByRole('region', { name: 'Alerts' }).getByText('Night audit finished'),
  ).toHaveCount(0)
})
