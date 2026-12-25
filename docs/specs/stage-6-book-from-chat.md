# Book from a chat: details list and booking sent back

- **Status:** built (Stage 6, 25 Dec 2026)
- **Stage:** 6 (a small brick on top of Stage 4 bricks 6–8)
- **Module:** Booking Engine & Channel Manager, with Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/direct-booking.md` (new section "A guest who won't click a link")
- **Screens:** none designed. The Guest inbox composer gains **Send details list**; the Quick replies sheet gains the hotel's **Details list**; the New reservation sheet opened from a chat gains **Send in the chat**. ui-designer checks them.
- **Decisions:** 0039 (Meta WhatsApp and Instagram, the assistant never books), 0030 (inventory locks), 0032 (all-in prices). Payment links reuse brick 11b's Paystack requests and the booking site's `checkout` kind.

## Problem
The booking link stays the main way to book from a chat. Some guests won't open a link: they want to send their details and pay by transfer. Today staff type the questions by hand, book in the sheet, then retype the booking number, the total and the hotel's account into the chat. Some guests also send a card or ID number in the chat, which the hotel must not keep (NDPA).

## Persona and job
- **Front desk / reservations** (Chiamaka Eze), on the desk PC or a phone, several times a day: asks for the details in one click, books from the guest's answer, and sends the confirmation and a way to pay without retyping anything.
- **GM** (Tunde Bello), once: edits the hotel's details list.

## Success looks like
- From "ok book me" to a confirmation and pay link in the chat in under a minute, with no retyping.
- No message from Vento asks for a card or ID number. Every details list says not to send them.
- Payments from the link confirm themselves through Paystack (brick 11b).

## User flow
1. Ada writes on WhatsApp: "I want to book but I don't do links." Chiamaka clicks **Send details list** in the composer (click 1). The hotel's details list goes out at once (no editing step) inside the 24-hour window.
2. Ada answers with her name, 20–22 Dec, 2 adults, Deluxe, and her email.
3. Chiamaka clicks **New reservation** (click 2). The booking sheet opens with Ada's WhatsApp name and number, source WhatsApp, linked to the chat. She enters the dates, guests and room from Ada's reply. Prices are all-in, locks and permissions as any desk booking.
4. Under **Send in the chat** she leaves **Deposit link** picked (or **Full amount link**, or **Confirmation only**) and clicks **Book** (click 3).
5. Vento books, then posts one message into the chat: the confirmation summary, a Paystack link for the deposit or the full amount, and the hotel's transfer account with the booking number as the reference, when the hotel takes transfers. The chat shows "Booked VI-2612-0041".
6. Ada pays through the link. Paystack confirms it, the payment lands on Folio A, and the chat shows "Paid ₦… · confirmed by Paystack".

## Acceptance criteria

### Main path
- **Details list:** one per hotel, apart from the 30 quick replies. Until a GM edits it, the hotel uses Vento's default text. It asks for the full name, arrival and departure dates, adults and children, room type preference and email (optional). Its text may use `{guest_first_name}` and `{hotel_name}`, up to 1,000 characters, and must keep the sentence "Please don't send card or ID numbers here." The server refuses a text without it. **Reset to Vento's text** puts the default back.
- **Send details list:** one click sends the filled text through the same send path as a typed reply: the idempotency key, the hotel's number, statuses, Try again, the 24-hour window (WhatsApp) and Instagram's 24 hours plus a person's reply up to 7 days. Outside the window the button isn't offered. The follow-up template is the only way back in.
- **Create booking from this chat:** **New reservation** in a chat (Stage 4 brick 6) opens the booking sheet with the chat's profile, or the WhatsApp or Instagram name and the chat's number. The source is the chat's channel and the reservation links to the chat. The booking goes through the existing booking service with the same locks, prices and permissions.
- **Send in the chat:** a choice in the sheet opened from a chat: **Deposit link**, **Full amount link** or **Confirmation only**. Deposit link is the default when the hotel's company has Paystack, otherwise Confirmation only. When the chat's window is closed, the section says the guest gets the hotel's usual confirmation and nothing is posted.
- **The message sent back** (one text, the chat's channel): "Your booking at {hotel} is confirmed, {first name}." Then the number, the room types, the dates and nights, the guests, and the all-in total ("taxes included"). Then:
  - with a link, "Pay the ₦… deposit (or the ₦… total) here: {Paystack link}", plus the Paystack fee when the guest pays it;
  - when the hotel takes transfers (bank transfer on and a guest transfer account set), "Or transfer ₦… to {bank} {account number} ({account name}). Use VI-2612-0041 as the reference.";
  - always, "Please don't send card or ID numbers here."
- **The payment link** is a Paystack request of the booking site's kind `checkout` (no cashier shift, no person taking it), with the chat's id, on the first stay's Folio A. The amount is the booking's deposit due, else the first night of each stay, at least ₦100, at most the total. The Paystack fee follows the company's fee payer. The link waits 24 hours. The server checks it every 2 minutes for the first 30 minutes, then every 15 minutes; the webhook usually confirms it first. Sending again stops the chat's earlier waiting link. A desk request already waiting on the folio is refused with its own message. Paid, the payment is recorded through `recordProviderPayment` like every Paystack payment, and the chat gets a system line "Paid ₦… · confirmed by Paystack".
- **Failures:** the booking is saved even when the chat message isn't. If Paystack doesn't answer, nothing is posted and the toast offers **Send again**. If the send fails, the chat shows Failed and **Try again**, as for any reply.
- **Demo:** on local and test servers the chat's menu has **Demo: guest pays the link**. It pays the waiting link through Demo Paystack's event path. It never runs on production.

### Organization isolation
- The chat, the reservation and the payment request are read in the member's group. Another group's ids give "not found" (tested).

### Property scoping
- The reservation must be at the chat's hotel and booked from this chat (its "Booked" line is in the chat). A member limited to Ikeja can't send Victoria Island's details list or booking (tested).

### Permissions, limits and approvals
- Send details list: **Answer guest chats** (`inbox.answer`). Editing the details list: **Set up guest messages** (`guest_messages.setup`). Send in the chat: `inbox.answer` and **Create, modify or cancel a reservation** (`reservation.manage`). A payment link isn't taking a payment, so it needs no cashier shift and no `payment.take`. No approvals.

### Audit events
- `quick_reply.changed` for the details list (entity `details_list`, before and after text).
- `conversation.booking_sent`: the reservation number, what was asked (deposit, full or none), the amount, the link's request id, and whether transfer details went. Message text stays in the chat.
- `payment_request.created`, by the person who sent it, with `channel: 'Guest inbox'`.
- The payment's own events are as for any Paystack payment.

### Leakage exceptions
- None. Payments are confirmed by Paystack, and transfers to the hotel account match through brick 11 like any transfer with a reference.

### Offline behaviour
- The inbox needs a connection (brick 6). The buttons are disabled offline.

### Business date
- The request's fee rate and business date are the hotel's business date now.

### Tax lines
- Not relevant. The total is the booking's all-in quoted total.

### Foreign currency
- NGN only, like every Paystack request.

### Availability locking
- The booking uses the existing booking service and locks. Sending back changes no inventory.

### Empty, error and edge cases
- No Paystack for the hotel's company: Deposit and Full links are disabled with "Connect Paystack in Settings › Payments to send a payment link", and Confirmation only still works. No transfer account: the transfer line is left out. A booking total under ₦100: no link. A cancelled booking: "This booking is cancelled. Nothing was sent." A reservation from another chat: not found.

## Behind the scenes
- **Folio postings:** only the Paystack payment when it lands (brick 11b).
- **Night audit / ledger:** a waiting chat link isn't counted in night audit's waiting checks or the desk's cover (kind `checkout`).
- **Jobs:** the existing `paystack.requests.check` sweep.
- **Notifications:** none. The chat line shows the payment.

## UI copy
`ux-writing`. **Send details list**, **Details list**, **Reset to Vento's text**, **Send in the chat**, **Deposit link**, **Full amount link**, **Confirmation only**, **Send again**, **Demo: guest pays the link**. Toasts: "Details list sent", "Sent to Ada in the chat", "Booked VI-2612-0041. Couldn't send it in the chat: …".

## Out of scope
The assistant collecting details or booking (it still only sends a link). Reading the guest's reply into the form automatically. Card or ID numbers in any form. More than one details list per hotel. A manage-booking page for chat bookings.

## Tests
- Service: details list default and saved text, the safety sentence required, placeholders, send inside and outside the window, idempotent; booking sent with deposit, full and none; amounts; transfer lines only with an account; window closed; Paystack missing; earlier link stopped; paid line in the chat; permissions (`inbox.answer` and `reservation.manage`); cross-organization and Ikeja scoping; a reservation from another chat refused; no message asks for card or ID numbers.
- e2e (desktop and phone): Send details list, book from the chat with a deposit link, the message in the chat; the accessibility line for the inbox with the Quick replies sheet open.
