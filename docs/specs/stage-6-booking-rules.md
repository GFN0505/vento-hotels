# Booking rules: reserve free or guarantee

- **Status:** built
- **Stage:** 6 (owner, 25 Dec 2026). First of three bricks on the booking site; the redesign and the hotel app fixes follow.
- **Module:** Booking engine (with Reservations & front desk and Payments)
- **Decision:** 0056. Builds on 0037, 0039 and 0055.
- **Walkthrough:** `docs/journeys/direct-booking.md` steps 8b–8h.
- **Help:** `docs/help/guests-and-sales/choose-how-guests-book-online.md`.

## The rules
| | Reserve free | Guarantee my room |
|---|---|---|
| Pay now | Nothing | The site's deposit (first night by default) |
| Room held | Until 18:00 on the arrival day | All night |
| Cancel | Free | Full refund until 48 hours before check-in, then the deposit is kept |
| No-show | No charge; the room goes back on sale | The deposit is kept; other nights are released |

The rest is paid at check-in (0037).

## What it is
- **Rates & channels › Booking site › Payment › Holding rooms:** Also let guests reserve free; Hold unpaid rooms until (15:00–22:00); Refund a paid booking in full until (24 hours, 48 hours, 3 days, 7 days before); Busy dates that need the guarantee (up to 12 periods).
- **On the site:** two choices on the details step, each with its price now and its terms. Busy dates show only the guarantee and say why. A site that can't take money shows only Reserve free.
- **Arrival day:** one message asks whether the guest is still coming, with a link. **I'm still coming** asks for a time and holds the room an hour past it. An unclaimed room is released and the guest told once.
- **Manage booking:** until when the room is held, what cancelling costs before it happens, and where a refund stands.
- **The desk:** a free reservation shows "Held until 18:00" with **Keep the room** (audited). Changing the arrival date moves the hold.
- **Paystack off** (`PAYSTACK_ENABLED`, false unless set): no Paystack card in Settings, no payment links, no Paystack on the site.

## Acceptance criteria
- The late-cancellation charge equals the deposit for the first night, a percentage and full payment (first night), across several rooms.
- A stay touching a busy date can't be booked free, whatever the page sends (`GUARANTEE_NEEDED`).
- The release job is idempotent; a room kept, checked in, cancelled or claimed late is never released.
- Cancelling with a charge other than the one shown is refused (`CHARGE_CHANGED`) and nothing changes.
- A late cancellation posts one penalty with its tax lines, leaves the rest as credit due back, and shows "refunded" once the refund is recorded.
- Every hold, release, extension and keep writes an audit event.

## Demo seed
Kora Victoria Island and Kora Abuja offer both choices. Kora Abuja asks for the guarantee from 24 Dec to 1 Jan, and Halima Yusuf has a room reserved free there. For an existing database: `node --env-file=../../.env src/seed/booking-rules-once.ts` from `apps/api` (after `pay-by-transfer-once.ts` if Kora Abuja has no site).

## Not in this brick
- The site's new look, the price calendar and fix-brief items B2, B3, B6, B7 and B9: the redesign.
- Sending refunds from Vento: the hotel sends them from its bank.
