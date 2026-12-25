# Owner's daily report and leakage view

- **Status:** built (Stage 1 brick 16; owner answered the open questions on 1 Dec 2026, each as recommended)
- **Stage:** 1, brick 16 in [stage-1-plan.md](stage-1-plan.md). Reads what earlier bricks recorded: night audit's day closes (13), the exception audit events of bricks 4–14, and the matching state (11, `matching.aged`). Reuses brick 15's day-close reading (`apps/api/src/reports/`). Plan note: the WhatsApp provider isn't chosen, so email first.
- **Module:** Executive Analytics, reading Reservations & Front Desk and Finance data.
- **Walkthroughs:** `owner-morning.md` steps 1–3 and 8, "What can go wrong" and "Who sees what"; `night-audit.md` (the report is queued when a day closes).
- **Screens:** Owner's daily report and Leakage (#20: `OwnerReport`, `OwnerEmail`, `Leakage` with its phone, loading, empty, error and offline states).
- **Decisions:** none new. Reads decision 0036 (a day close is the frozen record of a closed day).

## Problem
Mrs Okafor owns four hotels. Each morning she wants to know, in under two minutes and from her phone, how each hotel did yesterday and whether anything happened that she should look at: a discount, a void, a refund, cash short at a shift, a payment nobody has matched. Today the facts are spread over folios, shifts, matching and the audit log, and only someone who knows where to look finds them. Leakage that nobody sees is leakage that continues.

## Persona and job
- **Owner** (Adaeze; personal Android phone, every morning): read the email, open the report, look at any exception and who was involved.
- **GM** (Tunde; phone or laptop, every morning): the same for his hotel only, so he can answer the owner's questions before she asks.
- **Finance** (Kunle; laptop): the leakage view on any closed day; not emailed in Stage 1 (open question 4).

## Success looks like
- The report arrives by email within 10 minutes of night audit closing the day, one per hotel.
- Every exception of that business date is listed with the person, amount, reason and approver; nothing on the list was invented by the report (each line is an audit event or the matching state).
- No alarm words anywhere ("fraud", "suspicious", "theft", "caught"): tested.
- The in-app report shows the numbers before the exceptions, readable at 375px without sideways scrolling.

## User flow
1. **01:01** Ibrahim closes 25 Nov at Kora Victoria Island. The close commits; the `owner_report.send` job is queued.
2. **Within a minute** the job builds the report for Kora Victoria Island, 25 Nov, and emails each recipient: owners and group admins, and GMs with access to the hotel. Subject: "Kora Victoria Island · 25 Nov 2026: 71% occupied, ₦18.6M revenue, 9 exceptions". The body has the numbers, then the exceptions grouped by type with names and amounts, then "Open the full report: {link}". Recorded as `owner_report.sent`.
3. **07:00** Adaeze taps the link (click 1). `/leakage?hotel=…&date=2026-11-25` opens signed in: the figures (occupancy, ADR, RevPAR, revenue; revenue by department; cash collected by method, plus amounts charged to companies), then the exceptions, one card per type with its count, each line naming what, who, the reason and the approver, with its amount.
4. Tapping a line with a reservation opens it (click 2), where the audit trail is one more tap. Unmatched payments open Cash › Matching at the hotel.
5. **Leakage** in the sidebar (Back office) opens the same view on the hotel's last closed day; the date control goes back through closed days.

## The exceptions
Every audit event of the hotel's business date with `exception` in `after` and `liveProperty: true` (or, for room count changes, `roomCountChange: true` and `liveProperty: true`), plus aged unmatched payments from `matching.aged` as of that date. Group-level setup changes (taxes, corporate credit limits, company details: `propertyId` null) appear in the report of every live hotel they name (`liveHotelIds` or `liveProperties`). Grouped in this order, each with the line the report shows:

| Type | From | Line (example) |
|---|---|---|
| Discount | `stay.discount_applied` | "VI-2611-0412 · Ngozi Okafor · 15% off BAR · Repeat guest · Chiamaka Eze · approved by Tunde Bello" |
| Rate lowered for tonight | rate plan and room type events with `rate_lowered_tonight` | "BAR · Deluxe King · ₦150,000.00 → ₦120,000.00 · Tunde Bello" |
| Void / Correction | `posting.reversed`, `payment.voided` | "Room 204 · Minibar · ₦6,500.00 · posted by Chiamaka Eze · voided by Tunde Bello · Reason: posted to wrong room" |
| Refund | `payment.refunded` | "VI-2611-0419 · ₦45,000.00 by transfer · Tunde Bello · approved by Kunle Ade" |
| Penalty waived | `reservation.penalty_waived` | "VI-2611-0420 · No-show penalty ₦120,000.00 · requested by Chiamaka Eze · approved by Tunde Bello" |
| Pay later / Not covered | `stay.pay_later_used`, `stay.not_covered` | "Room 404 · Ngozi Okafor · ₦186,000.00 not covered at check-in · Chiamaka Eze · approved by Tunde Bello" |
| Check-in reversed / Check-out reversed | `stay.check_in_reversed`, `stay.check_out_reversed` | "Room 405 · Kwame Asante · checked in by Chiamaka Eze · reversed by Tunde Bello" |
| Credit limit exceeded | `folio.settled_to_city_ledger` | "Acme Energy Ltd · ₦390,000.00 · now ₦4,810,000.00 of ₦4,500,000.00" |
| Market FX rate | `payment.taken` | "$100.00 at ₦1,655 (CBN ₦1,620) · Chiamaka Eze" |
| Cash variance / Shift closed for someone else | `cashier_shift.closed`, `cashier_shift.opened` | "Shift 3 · Desk 1 · Halima Bello · Cash ₦1,000.00 short" |
| Unmatched payment | `matching.aged` (state) | "Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · 22 Nov · 3 days" |
| Line set aside / Match undone | `statement_line.set_aside`, `payment.match_undone`, `statement_line.brought_back`, `city_ledger.receipt_reversed` | "₦71,050.00 · Moniepoint · set aside as other income · Tunde Bello" |
| Out of order / Room count changed | `room.out_of_order`, room events | "Room 503 · 25–27 Nov · 2 nights · AC" |
| Setup changed | events with `setup_changed` | "Paystack key changed · Kunle Ade" |

Not listed: Undo within 8 seconds, imports' undo, automatic set asides and settlements, a Pay later undone within 8 seconds (`payLaterUndone`), the historic Walk-in not paid (brick 10, before brick 13b: shown if present, under Pay later). A cash variance and a shift closed for someone else are one event; it is listed once, under Shift closed for someone else, with the difference.

## Acceptance criteria

### Main path
- Given night audit closes 25 Nov at Kora Victoria Island, when the close commits, then one `owner_report.send` job is queued for that hotel and date; the job emails each recipient once, and running it again sends nothing (`owner_report.sent` already recorded for that day close).
- Given 25 Nov had a discount, a void and a cash variance at Kora VI, when Adaeze opens the report for 25 Nov, then the figures equal the day close's and the exceptions show three types, each line with the person, reason, approver (when there was one) and amount.
- Given Kora Abuja had no exceptions on 25 Nov, then the email and the page say "No exceptions for 25 Nov 2026." and nothing else under the figures.
- Given 1 Dec is the open business date, when anyone picks it, then "1 Dec 2026 is still open. Its report comes after night audit." with **See 30 Nov**. A date before the hotel's first close says "No day close for 10 Nov 2026."
- An exception recorded after the close lands on the next business date (the date it was recorded on), never in a closed day's report.

### Organization isolation
- Every read filters by the organization from the auth context; another group's hotel answers "We couldn't find that hotel" (tests). The job reads only the day close's own organization.

### Property scoping
- The page is a hotel page: with All hotels it asks to pick a hotel (the shared Pick a hotel panel). The server checks the hotel is within the member's access. Tunde (Kora VI only) can't read Kora Abuja's report and isn't emailed for it (tests).

### Permissions, limits and approvals
- `leakage.view` (existing: GM, finance, owner and group admin) reads the page; others see "Only the owner, GMs and finance see the owner's report." The email goes to members whose role is owner, group admin or GM, who have `leakage.view` (overrides respected) and access to the hotel. No limits or approvals.

### Audit events
- `owner_report.sent` per hotel and business date: the day close, recipients count, channels (`email`), exceptions count. Not `report.viewed`: like brick 15's reports, viewing isn't audited (the journey's `report.viewed` is dropped; open question 5).

### Leakage exceptions
- None new. This brick lists the ones earlier bricks record.

### Offline behaviour
- The page needs a connection. Offline, a report already loaded stays with "Offline since 07:02. Showing the report as loaded at 07:02."

### Business date
- The report is for one closed business date of one hotel. Figures are the frozen day close; exceptions are the audit events dated that business date; unmatched payments are the matching state aged as of that date (it may have changed since: the line says how many days, as of the report's date).

### Tax lines
- Revenue is before taxes, as in the day close and the manager's flash.

### Foreign currency
- Amounts are naira as recorded; a market-rate payment shows the foreign amount, the rate used and the CBN rate.

### Availability locking
- Not relevant (reads only).

### Empty, error and edge cases
- No exceptions: "No exceptions for 25 Nov 2026." Hotel never closed: "No day close at Kora Lekki yet. The report comes after its first night audit." Error: "Couldn't build the report. Nothing changed. Try again."
- An event whose details are incomplete still shows its type, who, when and the reason.
- No recipients (no owner or GM with access): nothing sent, recorded with 0 recipients.

## Behind the scenes
- **Folio postings / ledger:** nothing posted.
- **Night audit:** after the run completes (`roll` commits), `owner_report.send` is queued with the day close. Its failure never affects the close.
- **Jobs:** `owner_report.send` `{ dayCloseId }`: retried 3 times from 30 s. Under a row lock on the day close it checks `owner_report.sent`, builds the report and records `owner_report.sent`; after that commits it queues one `email.send` per recipient (at most once each). `owner_report.sweep` every 15 minutes queues any day close of the last two days with no report recorded, in case the audit couldn't queue it. Without a web address configured the email says "Open Leakage in Vento" instead of a link.
- **Email design** (decision 0049, 25 Dec 2026): in the hotel's look, the headline figures as big numbers (occupancy, average room price, revenue, collected, short like ₦18.6M with the exact amount under each), the exceptions in a compact list by type (what, who and the reason on the left, the amount on the right), and an **Open the full report** button. The text version starts at "Kora Victoria Island · Business date 25 Nov 2026": the one-line summary is WhatsApp's, and the subject already says it.
- **Notifications:** email through `EmailProvider`. WhatsApp sits behind a new `WhatsAppProvider` with no provider (`NoWhatsAppProvider`): nothing is sent until one is chosen.
- **Code:** `apps/api/src/owner-report/` (`exceptions.ts` reads and words the events, `figures.ts` reads the day close, `read.ts` the page, `send.ts` the job and email text); contract `packages/shared/src/contracts/owner-report.ts`. Web: `routes/_app/leakage.tsx`, `components/leakage/`. WhatsApp: `providers/whatsapp.ts` (`NoWhatsAppProvider`); the one-line summary is the email's preview line meanwhile. An index on `audit_events (organization_id, property_id, business_date)` for the date read.

## UI copy
- Page: eyebrow the hotel · title "Leakage" · subtitle "Owner's daily report · 25 Nov 2026 · closed 01:01 by Ibrahim Musa".
- Figures: "Occupancy" ("85 of 119 rooms") · "ADR" · "RevPAR" · "Revenue" ("Before taxes"). Cards "Revenue" and "Cash collected" ("Plus ₦… charged to company accounts").
- Exceptions header: "9 exceptions" / "No exceptions for 25 Nov 2026." Each line: what · who · "Reason: …" · "approved by …" · amount.
- Email subject: "Kora Victoria Island · 25 Nov 2026: 71% occupied, ₦18.6M revenue, 9 exceptions". Footer: "Sent by Vento after night audit closed 25 Nov 2026 at 01:01."

## Out of scope
- Notes, "Mark reviewed" and resolving exceptions (notes, Ask and Mark reviewed built in Stage 2 brick 9, [stage-2-quick-turns.md](stage-2-quick-turns.md)); the 30-day leakage trends, by-staff rates and weekly chart in the design; quick turns (built in Stage 2 brick 9), comps, POS voids and room discrepancies (they come with their modules); a PDF attachment; recipient and time settings (Settings › Reports); a "night audit hasn't run" message at a fixed send time; group (All hotels) totals.

## Open questions
None blocking. Answered by the owner on 1 Dec 2026, each as recommended (as built):
1. **Send time:** right after each hotel's night audit closes the day. No fixed morning time, so no "night audit hasn't run" message.
2. **One email per hotel**, not one for the group.
3. **Stage 1 contents:** the day close's figures and the exceptions listed above. Quick turns, comps, POS voids and room discrepancies join with their modules (stages 2–3).
4. **Recipients:** owners, group admins and the hotel's GM. Finance reads the Leakage page but isn't emailed.
5. **Opening the report isn't audited**, like brick 15's reports (the journey's `report.viewed` is dropped).

Still to choose, not blocking this brick: the **WhatsApp provider** and its approved template (an open question in `docs/DOMAIN.md`); until then the report goes by email only.
