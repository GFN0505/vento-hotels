# Pay by transfer on the booking site

- **Status:** built, waiting for the owner's review
- **Stage:** 6, small brick (owner, 25 Dec 2026: guests pay by bank transfer to the hotel's preferred account).
- **Module:** Booking engine (with Reservations & front desk and Payments)
- **Decision:** 0053. Builds on 0037 (desk transfers), 0039 (booking site) and the site's Paystack hold (`stage-4-site-payments.md`).
- **Walkthrough:** `docs/journeys/direct-booking.md` steps 6b–6e.
- **Help:** `docs/help/front-desk/confirm-a-guests-transfer.md`.

## Problem
A hotel whose company has no Paystack could only take site bookings as "Pay at the hotel on arrival", with no deposit. Its guests already pay by transfer, but the hotel had no way to hold the booking until the money arrived, tell the guest where to pay, or confirm it once seen.

## What it is
- **Settings › Booking site › Payment** (used only when Paystack isn't connected):
  - **Let guests pay by bank transfer** on/off.
  - **Account guests transfer to:** the hotel's guest transfer account (Settings › Payments) or another NGN account of the same company.
  - **Hold unpaid bookings for:** 1, 2 (default), 4, 6 or 12 hours, or 24 hours.
  - **Deposit or full payment:** the existing choices.
  - Changing the account shown is audited and, at a live hotel, emails the owners and is a setup change on their daily report.
- **On the site** the summary reads "Pay ₦X now by bank transfer (deposit) · ₦Y at the hotel", "We hold your booking for 2 hours" and **Confirm booking · Pay by transfer**. Booking creates a hold, **Awaiting transfer**. The reservation is booked through the normal inventory locks, never past rooms left.
- **The done page and Manage booking** show "Almost done": the account (bank, number, name) with copy buttons, the amount, "Use <booking number> as your transfer description", and the time the booking is held until.
- **"I've paid"** opens the hotel's WhatsApp (wa.me) with the booking number, name, dates and amount, so the guest can attach their receipt there. It also tells the desk at once, by the bell, on the first press only. It keeps the booking one hour past its time, counted from the first press; pressing again never extends it. Presses within two minutes count once, and an address gets five an hour.
- **Messages** (on by default, editable in Guests › Messages › Templates):
  - **How to pay by transfer**, on booking.
  - **Booking released**, on release.
  - The normal confirmation, on confirm.
- **Front desk › Transfers to confirm** lists the hotel's holds, guests who said they paid first, then by time left (amber under 30 minutes). Front desk's header shows the count.
- **Confirm payment** needs **Take payment** and the person's open shift. The dialog asks for:
  - the bank's session reference, which must be new in the group
  - the sender's name (optional)
  - a tick: "I've seen this in the bank account"

  The dialog says "Never confirm from a screenshot." Confirming records a transfer on Folio A for the hold's amount into the hold's account (a deposit, shown as Not confirmed until a GM confirms it or a bank line matches, as any desk transfer). It also confirms the booking, sends the confirmation, and is listed on the owner's daily report under **Booking transfers confirmed by hand**.
- **Release:** a job every minute releases a hold whose time (plus the hour after "I've paid") has passed and that no money on the folio covers. It cancels through the cancel service ("Transfer not received in time", no penalty), frees the nights, and sends "Booking released". A hold ends quietly when the guest cancels online, the booking is cancelled or checked in, or the folio is paid another way.
- **With Paystack connected** the site keeps using Paystack, exactly as before.

## Acceptance criteria
- Concurrent bookings for the last rooms never sell more than are left; each winner has one hold.
- Confirm is refused when the folio already holds the hold's amount (paid at the desk), so no booking is credited twice.
- Release is idempotent, and a confirm racing a release leaves exactly one: confirmed with the payment, or released with no payment.
- Confirm is refused without `payment.take` (403), without an open shift (409), at a hotel the person doesn't work at or in another group (not found), and with a reference already used (409). A second confirm says "already confirmed"; a confirm after release says it was released.
- Audit events: `transfer_hold.created`, `.guest_said_paid`, `.confirmed`, `.released`, `.ended`, and `booking_site.transfer_account_set`.
- The money: one `bank_transfer` payment for the hold's amount, the hold's account, a deposit, posted on Folio A. A double tap with the same key records it once.

## Demo seed
Kora Abuja (Kora Hotels Abuja Ltd, no Paystack) takes guest transfers into Access Bank ••••1122 and its site `/book/kora-abuja` asks the first night by transfer, held 2 hours. On Transfers to confirm at Kora Abuja:
- Chidi Nwosu said he's paid.
- Funke Bello hasn't paid yet.

Both are held for two days in the demo, so they're still there whenever someone tries it. Emeka Obi's unpaid booking was released. For an existing database: `node --env-file=../../.env src/seed/pay-by-transfer-once.ts` from `apps/api`.

## Not in this brick
- Matching the bank statement to holds automatically (the existing bank matching confirms the transfer payment afterwards).
- Staff bookings from chats calling the hold service (the WhatsApp details brick).
- Partial transfers: the desk takes the rest as a normal payment.
