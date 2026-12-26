# Certifying Vento with Channex

*Checked against Channex's docs on 26 Dec 2026. Read [their test page](https://docs.channex.io/api-v.1-documentation/pms-certification-tests) again before starting: it is the source of truth.*

Channex gives production access after a form with a task ID for each test, then a live screen share. The calls must come from Vento's real screens. Scripts, Postman and pages built for the tests fail.

## Ask Channex first (support@channex.io)
1. Can we certify in naira? Their test hotel is in USD. Vento sends naira only, and puts a channel booking in another currency under **Needs a look**.
2. Are whole-number prices fine? Tests 3 and 4 use 456.23 and 312.66. Vento takes whole naira only.
3. What does production cost?
4. Would they add Hotels.ng? It isn't on their channel list.

## Set up
1. Sign up at https://staging.channex.io and make an API key in the user profile. Keep it out of chat, email and the repo.
2. Create "Test Property - Vento Hotels" with a property type and time zone, a **Twin Room** and a **Double Room** (2 guests each), and **Best Available Rate** and **Bed & Breakfast Rate** on both. Copy its property id.
3. In Vento, use a hotel with the same two room types and rate plans, with believable room counts and prices. Channex starts Best Available at 100 and Bed & Breakfast at 120.
4. Connect at least one test channel to the property in Channex. Vento maps rates per channel. If you add one after connecting Vento, press **Refresh from Channex** on the Channels page.
5. Keep `CHANNEX_BASE_URL` on staging. In **Rates & channels › Channels**, connect Channex and save the mapping.
6. Set the property's webhook to the address shown on that page. Without a public address, bookings are pulled every 5 minutes.

## The tests
The task ID for each is in **Channels › Sync log**, under **Channex reference**.

| Test | What to do in Vento | Calls |
|---|---|---|
| 1. Full sync | **Full resync** (500 days) | 2 |
| 2. One price | Rate calendar: change one night | 1 |
| 3–4. Several prices | Make every edit with under 45 seconds between them and within 3 minutes. They go together | 1 |
| 5. Minimum stay | Same, with Minimum stay | 1 |
| 6. Stop sell | Same, with Closed | 1 |
| 7. Several restrictions | Closed to arrival and Minimum stay only | 1 |
| 8. Half-year | One edit per plan over the range. The Rate calendar takes dates up to a year ahead | 1 |
| 9–10. Availability | Book rooms or put them out of order | 1–2 |
| 11. Bookings | Book, change and cancel on a Booking.com test hotel, or with Channex's Booking CRS app | – |
| 12. Rate limits | Explain: 10 calls a minute per hotel and endpoint, a queue, and retries | – |
| 13. Update logic | Explain: only changes are sent. Vento has no timed full sync | – |

## What to declare
- Not supported: maximum stay and closed to departure.
- Minimum stay is on arrival, not through.
- Card details: not needed. Vento drops them before storing a booking, so no PCI certificate is involved.
- Several room types and several rate plans per type: supported.

## After it passes
Channex sends production credentials. Set `CHANNEX_BASE_URL` to production and follow `stage-4-go-live.md` for each hotel.
