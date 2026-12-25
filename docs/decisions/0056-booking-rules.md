# 0056 · Booking site guests reserve free or guarantee their room, and Paystack stays off until the owner has it

- **Date:** 2026-12-25
- **Status:** accepted (owner, 25 Dec 2026). Builds on 0037 (paid before check-in), 0039 (booking site) and 0055 (pay by transfer).

## Context
The booking site asked every guest for the same thing: nothing, a deposit or full payment. Asking for money up front turns away guests who don't yet trust the site; asking for nothing leaves the hotel with empty rooms when they don't come. The deposit and the cancellation rule were also set in two places, so a site could take 30% and charge "the first night" (fix brief B1). The company has no Paystack account yet, so every payment is a bank transfer the hotel sees in its own account.

## Decision
- **The guest chooses.** *Reserve free*: nothing to pay, held until 18:00 on the arrival day, free to cancel, no charge for not coming. *Guarantee my room*: the site's deposit (the first night by default) now, held all night, refunded in full until 48 hours before check-in; after that, or on a no-show, the deposit is kept and the other nights are released. Hotels change both times, turn Reserve free off, or list up to 12 busy periods that always need the guarantee.
- **The guarantee's charge is its deposit, always.** A site booking stores its own cancellation terms, built from the site's deposit, instead of its rate plan's. With full payment only the first night is kept: a guest may cancel any advance booking for a reasonable charge (FCCPA 2018, s.120). A GM can still waive it for illness or a death.
- **A free hold is a time on the site booking** (`site_bookings.release_at`, `release_status`), not a new reservation status, as in 0055. The every-minute job cancels it through the cancel service with no charge. Booked close to the cut-off, it is held at least two hours.
- **"I'm still coming."** On the arrival day the guest gets one message with a link to say when they'll arrive; the room is held an hour past that time, to midnight at the latest. The desk can also press **Keep the room**.
- **Guests cancel online after the deadline too.** The page shows the charge and the refund first, and the server refuses if the charge changed since. That charge is posted by the booking site, with no staff member; `folio_postings` allows this for a cancellation penalty only.
- **Refunds are sent by the hotel, by transfer.** The guest's page says what is due, aims for 24 hours, and offers to send their account details on the hotel's WhatsApp. It reads "refunded" once the desk records the refund.
- **`PAYSTACK_ENABLED` switches Paystack off for a whole server**, and is off unless set. Its screens are hidden and sites use bank transfer. Payments already recorded stay.
- **Non-refundable rates stay off the site** while Paystack is off (fix brief B8).

## Consequences
- The site's terms can differ from the rate plan's. Desk, phone and OTA bookings keep the plan's own terms.
- A hotel with neither Paystack nor transfers can only offer Reserve free, so its busy dates have no effect until it can take money.
- Bookings made before this keep the terms they were made on.

## Alternatives considered
- A deposit from everyone: safer for the hotel, but loses guests who would have come.
- Holding a card: needs Paystack, and many Nigerian guests pay by transfer.
- Removing Paystack's code: it works and is tested; a switch brings it back in one step.
