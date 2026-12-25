# 0053 · A rate paid at booking is booked only with its payment taken

- **Date:** 2026-12-25
- **Status:** accepted (owner, 2026-12-25, answering the 24 Dec test report's first decision: "Block until paid").

## Context
The Non-refundable plan says "Paid in full at booking", but the desk could confirm VI-2612-0996 with ₦0 paid. Nothing checked a deposit due at booking; unpaid deposits don't release rooms.

## Decision
- A desk booking (`reservations.create`: New reservation, phone and chat bookings) on a plan whose deposit rule is due **at booking** is made only with that deposit taken **in the booking's own transaction**, on the taker's open shift, with `payment.take`.
- **Cash and POS count.** A typed bank transfer doesn't (nobody has seen the money), and Paystack can't (it isn't paid yet). Short of the deposit, the server refuses with `PAYMENT_DUE_AT_BOOKING` and nothing is booked or taken.
- New reservation's Review & book shows a **Paid at booking** card with the deposit filled in, and the button reads **Book · take ₦…**. With no open shift, it says to open one or pick another rate.
- Not affected: a company with credit (it guarantees the booking, no deposit), OTA and channel bookings, the hotel's booking site (its own payment), imports, walk-ins (paid or Pay later at check-in) and group bookings.
- A retry with the same key replays the booking and never takes the payment twice.

## Consequences
- No "pending" or tentative state is needed, and no job to release unpaid bookings.
- A guest who wants to pay by transfer books a rate with a later deposit, or the desk confirms the transfer first and then books.

## Alternatives considered
- Hold the booking as pending until paid: needs a release job and a new state on every list.
- Prompt with a manager override: the owner chose a hard rule.
