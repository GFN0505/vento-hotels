# Improvements

Ideas the owner has agreed are worth building, not yet scheduled. Nothing here is in a stage until the owner picks it; each one gets a spec in `specs/` when it is. Keep each line short, with the date it was noted.

## To wow owners and guests (23 Dec 2026)
- **The guest's bill on WhatsApp before checkout.** An hour before departure, the itemised bill and a Paystack pay link, so there's no queue and no argument at the desk.
- **"Money we saved you" report.** One page a month per group: leakage caught (discounts, voids, comps with names), fake transfer alerts refused, sleepers and skippers found, no-shows charged. It shows Vento paying for itself.
- **The owner's week as a voice note.** Every Monday, about 60 seconds on WhatsApp: best and worst hotel, money owed, the staff with the most voids, read by Ask Vento.
- **Live on day one.** A new hotel uploads its Excel files (rooms, rates, guests, staff, open bills) and sees its own Home and Ask Vento answers the same afternoon.

## Less stress for staff (23 Dec 2026)
- **Shift handover note.** The outgoing front desk or cashier leaves a short note ("Room 304 owes ₦20k, promised by noon"); the next person sees it first on their Home.
- **No-show protection.** An unpaid booking gets a WhatsApp deposit link automatically, and a reminder the day before arrival.

## Email (23 Dec 2026)
- **White-label sender.** A hotel sends from its own domain (e.g. `reservations@korahotels.com`) instead of ventohotels.com. The Vento team adds and verifies the hotel's domain in ZeptoMail (the hotel adds the DNS records), then sets that hotel's sender with a team-only command like `pnpm features sms-sender`. Hotels without a verified domain keep `<booking-site slug>@ventohotels.com` (decision 0049). Build when the first hotel asks.

## Ask Vento (23 Dec 2026)
- **Four more lookups:** deposits due or kept from no-shows; WhatsApp and Instagram chats waiting for a reply; channel sync failures; minibar charges and lost-and-found items not yet claimed. Ask Vento sends at most 16 strict tools a request (decision 0046's follow-up, PR 142), so these join existing tools as parts.
- **Booking assistant on Haiku.** Test the guest booking assistant on Haiku 5.5 the way Ask Vento was tested (decision 0046) before changing its default from Sonnet 5.5.

## Demo script (not features: show these in every sales demo)
Ask Vento live with the owner's own question; the 7am WhatsApp message; a fake transfer alert refused next to a confirmed Paystack payment; front desk and POS working with the internet off, then syncing; a room check catching a sleeper.
