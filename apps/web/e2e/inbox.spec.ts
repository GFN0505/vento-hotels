// Guest inbox (spec: docs/specs/stage-4-whatsapp-inbox.md), on the demo group at Kora Victoria
// Island (Demo WhatsApp). Desktop: Chiamaka sees Guest inbox with its unread badge, opens Ada
// Okafor's chat, takes it over, starts from a quick reply and sends it, then books from the chat
// and sees "Booked …" in it; Stage 6: sends the details list, books with a deposit link sent back
// into the chat, and Demo Paystack pays it; a demo message arrives; an Instagram demo message arrives (brick 7) and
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

async function sendDemo(page: Page, channel: 'whatsapp' | 'instagram', text = '') {
  await page.getByRole('button', { name: 'Send a demo message' }).click()
  const dialog = page.getByRole('dialog', { name: 'Send a demo message' })
  await dialog.getByLabel('Channel').selectOption(channel)
  await dialog.getByLabel('What the guest writes').fill(text)
  await dialog.getByRole('button', { name: 'Send message' }).click()
  await expect(dialog).toHaveCount(0)
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'Phones have their own test below.')

  test('take over, quick reply, send, book from the chat, and demo messages', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`inbox-${testInfo.project.name}`, PASSWORD)
    await openInbox(page, domain)
    // Ada on WhatsApp, @tolu.travels on Instagram, and the booking assistant's two (brick 8).
    await expect(page.getByRole('link', { name: /Guest inbox\s*4\s*unread/ })).toBeVisible()

    const chats = page.getByRole('region', { name: 'Chats' })
    await chats.getByRole('button', { name: /Ada Okafor/ }).click()
    const chat = page.getByRole('region', { name: 'Chat with Ada Okafor' })
    await expect(
      chat.getByText('Hi, do you have a room for 20–22 Dec?', { exact: false }),
    ).toBeVisible()
    await expect(chat.getByText('New guest', { exact: false })).toBeVisible()
    await expect(page.getByRole('link', { name: /Guest inbox\s*3\s*unread/ })).toBeVisible()

    await chat.getByRole('button', { name: 'Take over' }).click()
    await expect(chat.getByText('You are handling this', { exact: true })).toBeVisible()

    await chat.getByRole('button', { name: 'Quick replies' }).click()
    await chat.getByRole('button', { name: /^Rooms and prices/ }).click()
    const reply = chat.getByLabel('Reply to Ada Okafor')
    await expect(reply).toHaveValue(/^Hello Ada, thank you for writing to Kora Victoria Island\./)
    await reply.fill('Hello Ada, yes: a Deluxe King is free on 20–22 Dec. Shall I book it?')
    // Not "Send details list", also in the composer since Stage 6.
    await chat.getByRole('button', { name: /^Send(?! details list)/ }).click()
    await expect(reply).toHaveValue('')
    await expect(
      chat.getByText('a Deluxe King is free on 20–22 Dec', { exact: false }),
    ).toBeVisible()
    await expect(chat.getByText(/· Sent$/)).toBeVisible()

    // Stage 6: the details list in one click, for a guest who won't open a link.
    await chat.getByRole('button', { name: 'Send details list' }).click()
    await expect(page.getByText('Details list sent')).toBeVisible()
    await expect(chat.getByText('Arrival and departure dates', { exact: false })).toBeVisible()
    await expect(
      chat.getByText("Please don't send card or ID numbers here.", { exact: false }).first(),
    ).toBeVisible()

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
    // From the chat: Ada's WhatsApp name, source WhatsApp.
    await expect(sheet.getByLabel('First name')).toHaveValue('Ada')
    await expect(sheet.getByLabel('Last name')).toHaveValue('Okafor')
    // The number stays on the server (D45): the field is empty and says the chat's is used.
    await expect(sheet.getByRole('textbox', { name: 'Phone', exact: true })).toHaveValue('')
    await expect(
      sheet.getByText("Leave empty to use the chat's number, +234 809 ••• 0423"),
    ).toBeVisible()
    await sheet.getByRole('button', { name: 'Continue to review' }).click()
    // Stage 6: what goes back into the chat; Demo Paystack is connected, so the deposit link.
    const sendBack = sheet.getByRole('group', { name: 'Send in the chat' })
    await expect(sendBack.getByRole('radio', { name: /^Deposit link/ })).toBeChecked()
    await sheet.getByRole('button', { name: /^Book · ₦/ }).click()
    await expect(sheet).toBeHidden()
    await expect(page).toHaveURL(/\/inbox/)
    await expect(chat.getByRole('link', { name: /^Booked VI-/ })).toBeVisible()
    await expect(page.getByText('Sent to Ada in the chat')).toBeVisible()
    await expect(
      chat.getByText('Your booking at Kora Victoria Island is confirmed, Ada.', { exact: false }),
    ).toBeVisible()
    await expect(chat.getByText('deposit here', { exact: false })).toBeVisible()
    await chat.getByRole('button', { name: 'Demo: guest pays the link' }).click()
    await expect(chat.getByText(/^Paid ₦[\d,.]+ · confirmed by Paystack$/)).toBeVisible()

    await sendDemo(page, 'whatsapp')
    await expect(page.getByText('A demo guest wrote to the hotel').first()).toBeVisible()
    await expect(page.getByRole('link', { name: /Guest inbox\s*4\s*unread/ })).toBeVisible()

    // Instagram: a demo DM arrives, shows with its channel, and is answered from the same inbox.
    await sendDemo(page, 'instagram')
    await chats.getByLabel('Channel').selectOption('instagram')
    await expect(chats.getByRole('button', { name: /Ada Okafor/ })).toHaveCount(0)
    await chats.getByRole('listitem').first().getByRole('button').click()
    const dm = page.getByRole('region', { name: /^Chat with / })
    await expect(dm.getByText('Instagram', { exact: true })).toBeVisible()
    await expect(dm.getByText(/^@/)).toBeVisible()
    // Taken first, so the booking assistant leaves it to Chiamaka. The demo guest is picked at random,
    // and @ngozi.eats's chat is hers already (seed/instagram-inbox.ts): no Take over there.
    const handling = dm.getByText('You are handling this', { exact: true })
    const takeOver = dm.getByRole('button', { name: 'Take over' })
    await expect(handling.or(takeOver)).toBeVisible()
    if (await takeOver.isVisible()) await takeOver.click()
    await expect(handling).toBeVisible()
    await dm
      .getByRole('textbox', { name: /^Reply to / })
      .fill('Hello, yes: we have rooms this weekend.')
    await dm.getByRole('button', { name: /^Send(?! details list)/ }).click()
    await expect(dm.getByText('we have rooms this weekend', { exact: false })).toBeVisible()
    await expect(dm.getByText(/· Sent$/).last()).toBeVisible()
  })

  test('the booking assistant answers with a link, hands over, and is taken over and given back', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000)
    const domain = seedDemoGroup(`inbox-assistant-${testInfo.project.name}`, PASSWORD)
    // Tunde turns it off and on again in Rates & channels › Booking assistant.
    await signIn(page, `tunde@${domain}`, PASSWORD)
    await page.getByRole('heading', { name: /^Good/ }).waitFor()
    await page.goto('/rates/assistant')
    await expect(page.getByRole('heading', { name: 'Booking assistant', level: 1 })).toBeVisible()
    const on = page.getByRole('checkbox', { name: /Let the assistant answer guests/ })
    await expect(on).toBeChecked()
    await on.uncheck()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Booking assistant saved. It’s off.')).toBeVisible()
    await page.getByRole('checkbox', { name: /Let the assistant answer guests/ }).check()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Booking assistant saved', { exact: true })).toBeVisible()
    await expect(page.getByText('Chinedu Okeke').first()).toBeVisible()

    // Chinedu's WhatsApp chat: the assistant's quote and link, marked Assistant.
    await page.goto('/inbox')
    const chats = page.getByRole('region', { name: 'Chats' })
    await chats.getByRole('button', { name: /Chinedu Okeke/ }).click()
    const chat = page.getByRole('region', { name: 'Chat with Chinedu Okeke' })
    await expect(chat.getByText('Assistant is answering')).toBeVisible()
    await expect(chat.getByText(/channel=whatsapp/)).toBeVisible()
    await chat.getByRole('button', { name: 'Take over' }).click()
    await expect(chat.getByText('You are handling this', { exact: true })).toBeVisible()
    await expect(chat.getByText('Assistant is answering')).toHaveCount(0)
    await chat.getByRole('button', { name: 'Let the assistant answer' }).click()
    await expect(chat.getByText('Assistant is answering')).toBeVisible()

    // @kemi.weekends asked for a discount for a wedding: handed over.
    await chats.getByRole('button', { name: /Kemi Bankole/ }).click()
    const kemi = page.getByRole('region', { name: 'Chat with Kemi Bankole' })
    await expect(
      kemi.getByText('Handed over by the assistant · discount and group').first(),
    ).toBeVisible()
    await expect(kemi.getByRole('button', { name: 'Let the assistant answer' })).toBeVisible()

    // A demo guest writes: the assistant answers within seconds (the mock model on this server).
    await sendDemo(page, 'whatsapp', 'Do you have a room for this weekend?')
    await expect(page.getByText('A demo guest wrote to the hotel').first()).toBeVisible()
    const guest = /Ifeoma Chukwu|Babatunde Lawal|Zainab Musa|Emeka Obi/
    await chats.getByRole('button', { name: guest }).first().click()
    const demo = page.getByRole('region', { name: guest })
    await expect(demo).toBeVisible()
    await expect(async () => {
      await page.reload()
      await expect(demo.getByText('Assistant', { exact: true }).first()).toBeVisible({
        timeout: 2_000,
      })
    }).toPass({ timeout: 45_000 })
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
