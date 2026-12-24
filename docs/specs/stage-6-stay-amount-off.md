# Amount off the stay

- **Status:** built
- **Stage:** 6, small brick (owner, 24 Dec 2026: "Can the discount be also in amount?").
- **Module:** Reservations & front desk
- **Walkthroughs:** none change (`front-desk-morning.md` still gives a % discount).
- **Screens:** none new: **Change rate** in New reservation (Room & rate) and in Modify gets an **Amount off stay** field.

## Problem
Guests and managers often agree a discount as naira ("₦20,000 off"), not as a % or a rate per night. The desk had to work out the % by hand, and the record showed the % rather than what was agreed.

## What it is
A third kind of stay discount, `amount`, beside `percent` (% off every night) and `rate` (one rate per night). It is naira off that stay's total plan price, on the same price basis as **Rate per night** (all-in by default, decision 0032), not touching the extra adult charge. In a booking with several rooms it applies per stay, like the other kinds.

- **Spread:** each night takes off `amount × night's plan price ÷ stay's plan total`, rounded once, half-up, to the kobo; the last night takes the remainder, so the nights add up to exactly the plan total less the amount (`spreadAmount` in `@vento/shared`).
- **Refused:** ₦0 or less ("Enter an amount above ₦0"); the whole stay or more ("That's the whole stay or more. A free stay is a comp. Comps come with folios."); a night pushed to ₦0 or below its meal allocation (the existing messages).
- **The limit stays a %:** the % is the amount ÷ the stay's plan total × 100, rounded up to 4 places for approvals (as before). The `stay.rate_override` limit, the over-limit message, approvals (`stay_discount`, `modify_discount`) and PIN approval work unchanged. The prompt reads "₦20,000.00 off Deluxe King · Bed & breakfast (11.91%)" with "Discount 11.91%: ₦20,000.00 off the stay" and the stay total before → after.
- **Stored:** `stays.discount_amount` (`numeric(14,2)`, in the stay's currency), with `discount_percent` as above; a check keeps it positive, never with `discount_rate`, and only with a discount. The client sends only the kind and value; the server prices it.
- **Shown:** the summary under Change rate and Review ("₦20,000.00 off the stay (11.91%) on Bed & breakfast"), the reservation's rate card, its activity ("₦20,000.00 off the stay (11.91%)"), the audit trail, the approval prompt, inbox row and detail. `stay.discount_applied` carries `kind` and `amountOff`.

## Linked fields (Change rate)
Typing in one field fills the others:
- **Discount %** ↔ **Amount off stay**: through the stay's plan total.
- **Rate per night** → **Amount off stay**: plan total − rate × nights.
- **Amount off stay** → **Rate per night**: only when every night has the same plan price (plan − amount ÷ nights); with uneven nights it is left blank, since no one rate gives what the amount does.
What goes to the server is the field typed last.

## Modify
**Change rate** has **Discount on every night** (%) and **Amount off stay**, linked through the changed stay's plan total. An amount set in Modify is spread over every night of the changed stay. When new nights are added to a stay discounted by an amount, they carry the stay's % (as a rate per night does), and the stored amount becomes what is now off over all the nights.

## Out of scope
Amount-based role limits, discounts on the folio after check-in, POS discounts, coupons and promo codes, one amount across a whole multi-room booking, and imports (the reservations import takes a rate per night only).

## Tests
`packages/shared/src/reservations.test.ts` (spread, remainder, uneven nights, one night, the whole stay, below breakfast, the schema), `apps/api/src/reservations/reservations.test.ts` (within the limit books and stores; over it asks; the whole stay refused), `apps/api/src/reservations/change/change.test.ts` (set in Modify, approval over the limit, extending), `apps/web/src/components/reservations/new/booking-model.test.ts` and `apps/web/src/components/approvals/format.test.ts`.
