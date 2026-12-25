# Booking site redesign

- **Status:** built
- **Stage:** 6 (owner, 25 Dec 2026). Second of three bricks on the booking site, after the booking rules (0056).
- **Module:** Booking engine
- **Decision:** 0057. Builds on 0037, 0055 and 0056; the rules, holds and money are unchanged.
- **Walkthrough:** `docs/journeys/direct-booking.md`.

## Story
A guest opening the hotel's link sees the hotel, what a night costs on every date, and the rooms, on one page. They book in three taps and one short form, and always know what they pay and when.

## What it is
- **One first page.** The cover photo with the hotel's name and "Rooms from ₦… a night in January, taxes included", the price calendar beside it, and every room under it.
- **The price calendar.** Each night shows its lowest price ("120k"), green when it's the month's lowest, struck through and "Full" when nothing is left. The first pick is the arrival, the second the leaving day. A full day can be the leaving day. A stay that's too short says so, with **Make it 3 nights**.
- **Rooms.** Up to six photos each with arrows, the total for the stay, and one button that says the next useful thing: **Choose**, **Other dates**, **Make it 2 nights**, **Make it 1 room**, **Change guests**. **Add breakfast** is one tick when the site sells room only and breakfast.
- **Who's coming?** Full name, phone and an optional email. **Reserve free** or **Guarantee my room**, each with a line of three steps: what's paid now, until when, and what's left at check-in.
- **Transfer.** The account, amount and description with **Copy**, **I've paid**, then "The hotel is checking for your transfer". The page changes by itself when the hotel confirms.
- **The booking's page.** Booking takes the guest straight to it (its address is the private link): what they've paid, how long the room is held, **I'm still coming** as time buttons, and cancelling with what it costs.
- **Photos are the hotel's.** Rates & channels › Booking site takes a cover and up to six photos per room type, several at a time, with **First** to choose the one guests see first.

## Acceptance criteria
- A calendar price equals the cheapest bookable total See rooms gives for that one night, taxes included.
- A night is Full when every room type on the site is sold out or closed; the overbooking limit is never counted.
- Nothing on the page does money maths: every amount is the server's words.
- The page works with a keyboard (arrow keys move between days), in light and dark, at 375px, and with reduced motion.
- The page stays within 15 KB of JavaScript and 8 KB of CSS (gzip). Words show before the fonts arrive.
- A guest who said they paid and then cancels is told how to get their money back.

## Edge cases
- A month with no room left still opens; the rooms say "Full" and the next month is one press away.
- A room taken while the guest types: back to the rooms with the reason, and fresh prices.
- Several rates with the same meals (say Best available and Non-refundable): the room lists them; the one that can be cancelled is picked first.
- More guests in one room than any room takes: "No room takes 6 adults. Put fewer in each room and add another room.", never a calendar of Full nights.
- A hotel with no photos: a plain colour in place of each.

## Not in this brick (owner, 25 Dec 2026)
- A page per room, a map, and guest reviews: not now.
- Hold rules per hotel: fixed for every hotel.
- Hotel app fixes from the second test report (N1, N6, N12, N13, D34): the third brick.

## Demo seed
Free stock photos (CC0, sources in `apps/api/src/seed/booking-photos/README.md`) stand in for a hotel's own. For an existing database: `node --env-file=../../.env src/seed/booking-photos-once.ts` from `apps/api`.

## Retest of 25 Dec 2026, as built (`stage-6/booking-site-retest`)

- **B10: fixed.** `transfer.ifSent` says what the hotel keeps and sends back of a transfer it hasn't confirmed, by the terms the guest booked on (at the time of cancelling once cancelled). The cancel question and the cancelled page both use it. The footer's **Cancelling** line is written from the hotel's settings (`cancelRules`: Reserve free, then the guarantee), and the booking assistant reads the same words. The hotel's own text follows it and is now **Anything to add about cancelling**.
- **B11: answered and shown.** "I've paid" never held a room for good: it keeps it until the hold's own time or an hour after the first press, whichever is later, then the room goes back on sale. The page now says until when, and what happens then.
- **B8: intended.** No Non-refundable option while Paystack is off (decision 0056).
