# Pay on the booking site

- **Status:** built
- **Stage:** 4 (brick 2 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager, with Finance (Paystack)
- **Walkthroughs:** `docs/journeys/direct-booking.md` (adds the deposit at Kora Victoria Island)
- **Screens:** Booking engine (public) #9 `BookingCheckout` (payment step), `BookingDone`; Booking site settings (payment choice). Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0039 (per hotel: pay at the hotel, a deposit or full prepayment; unpaid holds released after 30 minutes), 0034 (Paystack per owning company, verified-only recording, fee per company setting, webhooks by connection token), 0004 (append-only payments), 0037 (stay covered).

## Problem
Pay-at-the-hotel bookings (brick 1) are free to make and free to skip: a no-show costs the hotel the room. Nigerian hotels ask for a deposit or full payment up front, today by a transfer the desk has to chase. The site should take it by card or transfer through the hotel's own Paystack, and confirm the booking only when Paystack says the money arrived.

## Persona and job
- **Guest** on a phone: pays in the same minute as booking, by card, bank transfer or USSD, without leaving for WhatsApp.
- **GM** (Tunde Bello): picks what the site asks for, once.
- **Finance** (Kunle Ade): sees each site payment on the reservation and in Paystack's settlement, set aside by the existing rule; refunds the few cancellations from the existing refund path.

## Success looks like
- Zero site payments recorded without a successful Verify Transaction for our reference, amount in kobo and currency (as brick 11b).
- Zero rooms held by unpaid bookings after 30 minutes (+ one job interval).
- Zero double payments from duplicate webhooks, the callback and the job racing (unique reference).
- A guest pays in under 90 seconds from Confirm.

## User flow
1. Tunde opens **Rates & channels › Booking site › Payment**: **Pay at the hotel**, **Deposit** (first night, or a percentage 10–100%) or **Full payment**. Choosing Deposit or Full needs the hotel's owning company connected to Paystack (live, or test on a hotel that isn't live); otherwise the choice is disabled with "Connect Paystack in Settings › Payments first."
2. A guest books on the site as in brick 1. The details step shows "Pay ₦81,000 now (deposit) · ₦189,000 at the hotel" and the fee line when the company's setting passes it on ("Paystack fee ₦1,315"). The button reads **Confirm and pay ₦82,315**.
3. Confirm creates the reservation **awaiting payment** (rooms held) and a Paystack transaction; the guest goes to Paystack's checkout (card, bank transfer, USSD).
4. Back on the site (Paystack's callback): "Checking your payment…" then `BookingDone` with "Paid ₦81,000 · ₦189,000 due at the hotel". If the payment isn't confirmed yet: "We're waiting for Paystack. Keep this page open, or check your booking link later."; if it failed: **Try again** (a new transaction, same booking, while the hold lasts).
5. If nothing is paid within 30 minutes, the booking is cancelled ("Payment not completed"), its rooms are released and the manage link says so with **Book again**.

## Acceptance criteria

### Main path
- Given Deposit or Full, then the amount comes from the server's quote: first night's all-in price × rooms, a percentage of the total (rounded half-up to the kobo once, `toAmount`), or the total; NGN only; never below Paystack's minimum (configuration). The fee is the existing `grossUp` with the rate version in force on the business date, and only when the company passes the fee to the guest; it is not part of the booking's total.
- Given Confirm, then in one transaction: the brick 1 booking (locks, restrictions, no overbooking) with status `confirmed`, a `payment_hold_until` of now + 30 minutes (configuration), a guarantee of `deposit` pending, and a site payment request (reference from the existing `requestReference`, amount, fee, connection) with no shift and no member. After commit, Paystack Initialize Transaction (8 seconds, one retry) returns the checkout URL; a provider error answers "Paystack isn't answering. Try again in a minute." and keeps the hold for a retry.
- Given a webhook (existing `/webhooks/paystack/{token}` with signature check), the callback, or the check job (at 1, 2, 5, 10, 20 and 30 minutes), then all call the existing `recordProviderPayment` path: Verify Transaction, record only on success with matching reference, kobo and currency, once per reference. The payment is recorded on the reservation as a deposit with method `paystack`, actor "Booking site", the hotel's business date, outside any cashier shift; the hold is cleared and the desk gets a notification "Paid on the site · ₦81,000 · Ada Okafor".
- Given the hold passes unpaid, then the job (one last Verify first) cancels the reservation through the existing cancel service with reason "Payment not completed", no penalty, nights released. A payment that arrives after that is still recorded (money is never refused) on the cancelled reservation as credit and listed under **Needs attention** "Paid after the booking was released · refund or rebook", for the desk.
- Given the guest cancels on the manage link while free (brick 1 rule) on a paid booking, then the booking is cancelled, the payment stays as credit, and Needs attention lists "Refund ₦81,000 to Ada Okafor · cancelled online". Refunds go through the existing refund path and its limits; no automatic Paystack refund in this brick.
- Given a non-refundable plan, then the site shows "Non-refundable · paid now" and asks for full payment whatever the setting; such a plan can't be booked when the setting is Pay at the hotel (it isn't shown).
- Given the reservation in the app, then the desk sees "Awaiting payment · held until 14:32" during the hold, then the paid amount like any deposit; Stay covered (0037) counts it.

### Organization isolation
- The webhook picks the connection by its token, the payment request by our reference; the callback page reads only by the booking's manage token. Another group's references or tokens give "not found" (tested).

### Property scoping
- The payment setting needs the Edit rates and restrictions row at that hotel (tested with a member limited to Ikeja). A request carries the hotel and uses the hotel's owning company's connection only.

### Permissions, limits and approvals
- Settings as brick 1. The guest needs nothing. Refunds: the existing `refund` row and limits.

### Audit events
- `booking_site.payment_settings_changed`; `payment_request.created`, `payment.recorded` and `reservation.cancelled` (reason "Payment not completed") with actor "Booking site" or "System", the reference, amounts and business date; no card data, ever.

### Leakage exceptions
- None new. A refund keeps its existing exception rules.

### Offline behaviour
- Public pages need a connection (brick 1). The desk sees the hold and payments online; nothing new offline.

### Business date
- Payments and the cancellation carry the hotel's business date; the fee rate version is the one in force on it.

### Security
- No card data touches our servers (Paystack checkout). Secret keys never in responses, logs or audits. Test mode refused on a live hotel (existing check). Callback URL carries only the manage token; amounts are never read from the URL.

## UI copy
`ux-writing`. **Confirm and pay ₦82,315**, **Try again**, **Book again**. Settings options: "Pay at the hotel", "Deposit", "Full payment"; helper "Unpaid bookings are released after 30 minutes."

## Out of scope
Automatic Paystack refunds, saved cards and card guarantees, payment links for the desk to send (the assistant's link is brick 8), part payments after booking, other currencies, OTA payments.

## Tests
- Service: amount rules (first night, percentage rounding, full, non-refundable), fee on and off, verified-only recording, duplicate webhook/callback/job (one payment), hold expiry cancels and releases, payment after release recorded as credit with Needs attention, paid cancel leaves credit, cross-organization and Ikeja scoping, test mode on a live hotel refused.
- e2e (desktop and phone) with the mock Paystack provider: deposit paid → done page; unpaid → released. Accessibility lines for the payment states, light and dark.

## Demo seed
Kora Victoria Island takes a 30% deposit (Paystack test mode, test keys only); one paid site booking and one released unpaid one. Kora Ikeja stays Pay at the hotel.
