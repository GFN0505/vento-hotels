// Guest inbox (spec: docs/specs/stage-4-whatsapp-inbox.md), on the demo group at Kora Victoria
// Island (Demo WhatsApp). Desktop: Chiamaka sees Guest inbox with its unread badge, opens Ada
// Okafor's chat, takes it over, starts from a quick reply and sends it, then books from the chat
// and sees "Booked …" in it; a demo message arrives; an Instagram demo message arrives (brick 7) and
// is answered. Phone: the list, a chat on its own, Mr Mensah's follow-up template state, and back
// to the list, with no sideways scroll.
import { expect, type Page, test } from '@playwright/test'
import { lagosDay, outsideFestive, seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

async function openInbox(page: Page, domain: string) {
  await signIn(page, `chiamaka@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()
  await page.goto('/inbox')
  await expect(page.getByRole('heading', { name: 'Guest inbox', level: 1 })).toBeVisible()
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('take over, quick reply, send, book from the chat, and demo messages', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`inbox-${testInfo.project.name}`, PASSWORD)
    await openInbox(page, domain)
    // Ada on WhatsApp and @tolu.travels on Instagram.
    await expect(page.getByRole('link', { name: /Guest inbox\s*2\s*unread/ })).toBeVisible()

    const chats = page.getByRole('region', { name: 'Chats' })
    await chats.getByRole('button', { name: /Ada Okafor/ }).click()
    const chat = page.getByRole('region', { name: 'Chat with Ada Okafor' })
    await expect(
      chat.getByText('Hi, do you have a room for 20–22 Dec?', { exact: false }),
    ).toBeVisible()
    await expect(chat.getByText('New guest', { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: /Guest inbox\s*1\s*unread/ })).toBeVisible()

    await chat.getByRole('button', { name: 'Take over' }).click()
    await expect(chat.getByText('You are handling this', { exact: true })).toBeVisible()

    await chat.getByRole('button', { name: 'Quick replies' }).click()
    await chat.getByRole('button', { name: /^Rooms and prices/ }).click()
    const reply = chat.getByLabel('Reply to Ada Okafor')
    await expect(reply).toHaveValue(/^Hello Ada, thank you for writing to Kora Victoria Island\./)
    await reply.fill('Hello Ada, yes: a Deluxe King is free on 20–22 Dec. Shall I book it?')
    await chat.getByRole('button', { name: /^Send/ }).click()
    await expect(reply).toHaveValue('')
    await expect(
      chat.getByText('a Deluxe King is free on 20–22 Dec', { exact: false }),
    ).toBeVisible()
    await expect(chat.getByText(/· Sent$/)).toBeVisible()

    await chat.getByRole('button', { name: 'New reservation' }).click()
    const sheet = page.getByRole('dialog', { name: 'New reservation' })
    const [arrival, departure] = outsideFestive(lagosDay(20), 2)
    await sheet.getByLabel('Arrival').fill(arrival)
    await sheet.getByLabel('Departure').fill(departure)
    await sheet.getByLabel('Adults').fill('2')
    await sheet.getByLabel('Adults').press('Enter')
    await expect(sheet.getByText('Left per night').first()).toBeVisible()
    const show = sheet.getByRole('button', { name: /plans? for Deluxe King$/ })
    if (await show.isVisible()) await show.click()
    await sheet.getByRole('radio', { name: /^Bed & breakfast/ }).check()
    await expect(sheet.getByText(/total for the stay/).first()).toBeVisible()
    await expect(async () => {
      await sheet.getByRole('button', { name: 'Continue to guest' }).click()
      await expect(sheet.getByLabel('First name')).toBeVisible({ timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    // From the chat: Ada's WhatsApp name and number, source WhatsApp.
    await expect(sheet.getByLabel('First name')).toHaveValue('Ada')
    await expect(sheet.getByLabel('Last name')).toHaveValue('Okafor')
    await expect(sheet.getByRole('textbox', { name: 'Phone', exact: true })).toHaveValue(
      /8095510423$/,
    )
    await sheet.getByRole('button', { name: 'Continue to review' }).click()
    await sheet.getByRole('button', { name: /^Book · ₦/ }).click()
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(/\/inbox/)
    await expect(chat.getByRole('link', { name: /^Booked VI-/ })).toBeVisible()

    await page.getByLabel('Demo message channel').selectOption('whatsapp')
    await page.getByRole('button', { name: 'Send a demo message' }).click()
    await expect(page.getByText('A demo guest wrote to the hotel').first()).toBeVisible()
    await expect(page.getByRole('link', { name: /Guest inbox\s*2\s*unread/ })).toBeVisible()

    // Instagram: a demo DM arrives, shows with its channel, and is answered from the same inbox.
    await page.getByLabel('Demo message channel').selectOption('instagram')
    await page.getByRole('button', { name: 'Send a demo message' }).click()
    await chats.getByLabel('Channel').selectOption('instagram')
    await expect(chats.getByRole('button', { name: /Ada Okafor/ })).toHaveCount(0)
    await chats.getByRole('listitem').first().getByRole('button').click()
    const dm = page.getByRole('region', { name: /^Chat with / })
    await expect(dm.getByText('Instagram', { exact: true })).toBeVisible()
    await expect(dm.getByText(/^@/)).toBeVisible()
    await dm
      .getByRole('textbox', { name: /^Reply to / })
      .fill('Hello, yes: we have rooms this weekend.')
    await dm.getByRole('button', { name: /^Send/ }).click()
    await expect(dm.getByText('we have rooms this weekend', { exact: false })).toBeVisible()
    await expect(dm.getByText(/· Sent$/)).toBeVisible()
  })
})

test.describe('phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'Desktop has its own test above.')

  test('the list, a chat on its own with the follow-up template, and back', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`inbox-${testInfo.project.name}`, PASSWORD)
    await openInbox(page, domain)
    const chats = page.getByRole('region', { name: 'Chats' })
    await chats.getByRole('tab', { name: /^Mine/ }).click()
    await chats.getByRole('button', { name: /Daniel Mensah/ }).click()
    const chat = page.getByRole('region', { name: 'Chat with Daniel Mensah' })
    await expect(chat.getByText("Over 24 hours since Daniel's last message.")).toBeVisible()
    await expect(chat.getByRole('button', { name: 'Send follow-up template' })).toBeVisible()
    await expect(chats).toBeHidden()
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    expect(width).toBeLessThanOrEqual(page.viewportSize()?.width ?? 0)
    await chat.getByRole('button', { name: 'All chats' }).click()
    await expect(chats).toBeVisible()
  })
})
