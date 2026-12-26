# 0055 · Pay by transfer holds the booking on a transfer hold, and the desk confirms what it sees in the bank

- **Date:** 2026-12-25
- **Status:** proposed (owner review with `docs/specs/stage-6-pay-by-transfer.md`). Extends 0037 (desk transfers) and the booking site's Paystack hold (stage 4 brick 2).

## Context
Many Nigerian hotels have no Paystack account, and their guests already pay by bank transfer. Before this, the booking site at such a hotel could only confirm at once with "Pay at the hotel on arrival", which leaves the hotel with no deposit. Hotels want the guest to transfer to the hotel's own account and the desk to confirm it once the money is seen, without Vento touching the money and without a WhatsApp API.

## Decision
- **"Awaiting transfer" is the status of a `transfer_holds` row, not a new reservation status.** The reservation stays `confirmed`, so inventory, the tape chart, night audit and every report keep holding the rooms with no new branch. This is the same shape as the Paystack hold, which keeps the reservation confirmed and tracks `site_bookings.paymentStatus`. A hold is `awaiting`, then `confirmed`, `released`, or `ended` (cancelled, checked in, or paid on the folio another way).
- **The hold is a service.** `holdForTransferInTx` takes the source (`booking_site` or `chat`) and the actor, so staff bookings from chats can call it later.
- **The hold snapshots the account** (bank, number, name) the guest was told, so a later change in settings never changes what an earlier guest sees.
- **Release goes through the cancel service** (`deposit_not_paid`, no penalty) from a pg-boss job every minute. The job is idempotent. Under the reservation's lock it re-checks that the hold is still awaiting, due, and not covered by money on the folio; if not, it rolls back.
- **Confirm and release take the same locks in the same order:** the hotel, then the reservation, then the hold. Whichever comes first wins; the other sees the new status and stops.
- **Confirming is a desk transfer payment through `takeInTx`.** It needs `payment.take`, the confirmer's own open shift, and a session reference that is unique in the group. It is recorded against the hold's account, marked as a deposit, and is "Not confirmed" until a GM confirms it or a bank line matches it (0037), like any desk transfer. When the owner confirms, the payment is confirmed in the same step, self-approved (0041). The confirmer ticks "I've seen this in the bank account". It is an owner's-report exception (`booking_transfer_confirmed`). Never from a screenshot.
- **"I've paid" opens wa.me with a prefilled message and tells the desk.** It needs no WhatsApp API; the guest attaches a receipt in their own WhatsApp. Pressing it keeps the booking one hour past its time, from the first press only, so repeated presses can't keep unpaid rooms off sale. Presses within two minutes count once, and an address gets five an hour. The desk is told on the first press only.
- **With Paystack connected, the site keeps using Paystack.** Transfers are only for hotels whose company has no usable Paystack.

## Consequences
- Nothing else in Vento needs to know about transfer holds. Front desk shows a link with the count, and guests see their state on the done and Manage pages.
- Confirming needs an open shift. A GM without one is told to open one, like any payment.
- Check-in coverage (13b) still needs the transfer confirmed by a GM or a bank match, so a desk confirm alone doesn't let a stay in on credit it hasn't proven.

## Alternatives considered
- A new `awaiting_transfer` reservation status: every availability, chart, audit and report query would need to treat it as booked.
- Releasing by changing the reservation directly: would skip the cancel service's inventory, audit and messages.
- Confirming from the guest's receipt: receipts are easy to fake.
