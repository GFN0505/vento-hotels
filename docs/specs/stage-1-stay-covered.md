# Check-in needs the stay covered

- **Status:** built (brick 13b, 2026-11-30; approved by the owner the same day: the three open questions settled as recommended, see Decisions). Deviations: Mrs Lawal's full-stay Paystack deposit is taken on D after the day's settlement was fetched (not on her D−1 shift), so D−1's close and brick 9–13 figures stay as they were, and D's Paystack settlement becomes ₦366,000.00; the extend popover shows the cover line and, when not covered, sends to Modify at the dragged departure, where Pay later is asked (Take payment is on the folio); a reservation with several stays counts each stay's own folios (no check-in-order sharing yet); a Paystack request that paid less than asked isn't re-checked (expired, stopped and failed are); the offline sheet says "As of the last load" without the time; the check-in sheet doesn't withdraw an inbox request when it closes (it expires); the demo's check-ins dated before D are seeded as history, recorded with their cover but not held to the rule. Fixed after review: the offline and night-audit fallbacks are decided by the server (decision 0037, point 5), not by a `source` in the body; Arrivals reads the cover for all of today's arrivals in one batched read per table (`reservations/cover/list.ts`) and only for those who may read folios; the requester is excluded from a Pay later's approvers; a walk-in on a Paystack request that lapses writes Not covered (tested), and a waiting request counts only for its own stay. Small items are in `polish-backlog.md`.
- **Stage:** 1, brick 13b in [stage-1-plan.md](stage-1-plan.md), right after Night audit (13). Depends on Check-in and walk-in (8), Approvals (5), Modify (6), Folios and payments (10), Payment matching (11), Paystack (11b), Corporate accounts and credit (12).
- **Module:** Reservations & Front Desk
- **Walkthroughs:** `front-desk-morning.md` steps 6e, 7, 9, 10 and "What can go wrong"; `night-audit.md` (Extend at the audit); `owner-morning.md` (two exception lines); demo world in `docs/journeys/README.md`. Listed under "Docs to update" (this brick's spec writer only writes under `docs/specs/`).
- **Screens:** no new screen. Check-in sheet and walk-in (#6), Front desk lists (#30), approval prompt (#22), approvals inbox (#29), extend popover and Modify (#3, #31). Pattern additions for the ui-designer: the **Stay covered** block.
- **Decisions:** [0037](../decisions/0037-check-in-needs-the-stay-covered.md): supersedes the owner's 28 Nov 2026 ruling that a guest may check in on a transfer not confirmed.

## Problem
Today Chiamaka can check in a booked guest who has paid nothing and isn't billed to anyone, and nothing asks why. The hotel finds out at check-out whether the guest can pay; by then the nights are slept. A walk-in's Pay later takes a reason but no manager, and a typed transfer reference counts as paid before anyone has seen the money. The owner's rule (30 Nov 2026): a guest gets a room only when the stay is covered.

## Persona and job
- **Front desk** (Chiamaka, FD-VI-01, PIN session, queue at 14:00): check guests in fast, and know before the key is handed over that the stay is paid, on a company, or approved. Dozens of times a day.
- **GM or finance** (Tunde, Kunle; desk PIN or phone inbox): say yes, by name and with a reason, when a guest is let in without cover. A few times a week.
- **Owner** (Adaeze): see every one of those next morning with names and amounts.

## Success looks like
- No guest is checked in, walked in or extended with an amount not covered unless a GM or finance approved Pay later with a reason; every such case is in the owner's daily report (server test: no `stay.checked_in` without `cover.notCovered = 0` or a `stay.pay_later_used` event, except the two audited fallbacks below).
- A covered arrival checks in with **no extra click** (2 clicks, as brick 8).
- A part-paid arrival is covered and checked in in **4 clicks** (Take payment, take, Check in), a walk-in still **under 60 seconds** with cash, POS or Paystack.
- A typed transfer the hotel hasn't confirmed never counts as cover.

## The rule
**Amount not covered** = stay total − received − Paystack waiting − company cover, never below ₦0.00. Covered means ₦0.00. Computed by one pure function in `@vento/shared` (`coverOf`), used by the sheet, the lists and the server; the server's figure, computed inside the transaction, decides.

1. **Stay total** (the guest's figure, incl. taxes): every night of the stay at its sold price with its tax lines (posted nights as posted; nights not yet posted priced as brick 10's Due at check-out does, with the tax rules in force each night), plus every other charge already posted on the stay's folios (e.g. a late-change penalty). **The full stay**, not nights to date (owner: "normally the full stay"; Decision 1).
2. **Received:** payments less refunds on the stay's folios (A and B) that the hotel has: cash (foreign cash at its NGN applied), POS terminal, Paystack (verified), and bank transfers **confirmed or matched**. A deposit is received money and counts. A transfer only typed at the desk (Not confirmed) is listed but **doesn't count**.
3. **Paystack waiting:** the applied amount of a `waiting` payment request on the stay's folios (brick 11b). It counts while it waits (Decision 2); if it ends without covering the stay, see Not covered below.
4. **Company cover:** only when the stay is billed to a corporate account whose Pays for isn't `nothing`: the routed part still owed (room nights with their meal allocation, or everything) up to the account's **credit left for check-in** = limit − brick 12's exposure (leaving out this stay) − the routed nights still to come of the account's other guests in house. A rates-only account, an archived account, or Folio B named for a payer (Lumière SARL) covers nothing until paid. An account short of credit covers what it has; the rest is not covered.
5. Applied in that order: received, Paystack, company. Credit over the total is credit, as today.

**Where it applies:** check-in of a booked arrival (Arrivals, reservation detail, tape chart, night audit's arrivals step), the walk-in, and any change to an **in-house** stay that raises its total (extend by Modify or tape-chart drag, in-house move to another type that re-prices). Changes before arrival aren't checked (check-in will be). Same-type room moves, shortening and upgrades at the booked price don't raise the total and aren't checked.

**Ways to cover** (shown on the block, in this order): **Take payment** (brick 10/11b's Take payment on Folio A, Paystack included, saved on its own before the check-in), **Ask to confirm** an unconfirmed transfer (brick 10's `transfer_confirmation`), the company (already on the booking), or **Pay later**: a GM or finance (`stay.pay_later`) approves with a reason, on the same screen with their PIN or from the inbox; holders use their own permission with a reason. No automatic exemption for VIPs or regulars: Pay later is the route, and it's named in the report.

## User flow (Kora Victoria Island, business date 25 Nov 2026)
**A. Covered arrival (unchanged, 2 clicks).** Mr Daniel Mensah, Acme Energy, 502. The check-in sheet's aside shows emerald **Stay covered · Acme Energy Ltd · room nights · ₦360,000.00**. **Check in to 502**.

**B. Part paid (4 clicks).** Mrs Ngozi Okafor, Deluxe King B&B 25–27 Nov, ₦336,000.00*; her ₦150,000.00 transfer deposit was matched this morning.
1. **Check in** (click 1). The Room step's primary reads **Take ₦186,000.00**; the aside: amber "₦186,000.00 not covered yet", under it "Stay ₦336,000.00 incl. taxes · Deposit ₦150,000.00 · transfer · matched".
2. **Take ₦186,000.00** (click 2) opens Take payment on Folio A, amount prefilled. POS terminal, RRN from the slip, **Take ₦186,000.00 by POS** (click 3).
3. The block turns emerald "Stay covered"; the primary is **Check in to 404** (click 4).

**C. Pay later (6 clicks).** Same guest; she'll pay at check-out and Tunde knows her.
1. **Ask for Pay later** (click 2) → reason pill **Pays at check-out** (click 3) → Tunde taps his name (4), enters his PIN, **Approve Pay later** (5).
2. The block reads "Pay later approved by Tunde Bello · ₦186,000.00"; the primary is **Check in to 404** (click 6). Without Tunde at the desk: **Send to Tunde** → his phone inbox; the sheet waits ("Waiting for Tunde…") and continues when he approves.

**D. Walk-in.** The Payment card's amount defaults to the stay total. Cash, POS or Paystack for the total → **Check in to 302 · take ₦295,800.00** as today. A smaller amount or a typed transfer shows "₦… not covered yet" under the card, and the button becomes **Ask for Pay later** (same prompt); after approval, **Check in to 302 · Pay later approved**.

**E. Extension.** Mr Mensah drags 502 to 30 Nov: "+₦360,000.00 · Covered by Acme Energy Ltd" → **Extend stay**. A guest on Pay later dragging one more night sees "₦… not covered yet" with **Take payment** and **Ask for Pay later**; Extend stay is disabled until one is done.

## Acceptance criteria

### Main path
- Given an arrival whose amount not covered is ₦0.00, when the desk checks in, then nothing extra is asked and `stay.checked_in` carries `cover`.
- Given an amount not covered > ₦0.00 and no Pay later, when `checkIn.checkIn` is called (even crafted), then it is refused `NOT_COVERED` with the amount and nothing is saved.
- Given a confirmed or matched transfer, it counts; given a Not confirmed one, it doesn't, and the block lists it with **Ask to confirm**; once Tunde confirms it, the block turns covered without reopening the sheet (refetch on focus and after the approval).
- Given a Paystack request waiting on Folio A for the shortfall, the stay is covered and checks in.
- Given a stay billed to Acme with credit left ≥ its routed part, it's covered by Acme; given less credit, the block reads "Acme Energy Ltd has ₦120,000.00 credit left" and the rest is not covered.
- Given an approved Pay later for ₦186,000.00, when check-in runs and the amount is now ₦100,000.00 (a part payment arrived), then the approval is used for ₦100,000.00; when the amount is higher than approved, `PAY_LATER_APPROVAL_STALE` asks again.
- Walk-in: payment lines that leave an amount not covered need Pay later (`NOT_COVERED` otherwise); the existing reason-only Pay later is refused without approval or the permission.
- Extension of an in-house stay: the change service computes cover after the change; amount not covered > ₦0.00 needs Pay later for the new amount (a stay already on Pay later asks again).

### Organization isolation
- Cover reads only the organization's folios, payments, requests and account; a guessed stay, approval or account id from another group is `not found`.

### Property scoping
- Check-in and walk-in at a hotel outside the member's access are refused as today. Company credit is group-wide (brick 12), so the credit left reads every hotel's exposure whatever the switch shows; nothing else from another hotel is shown.

### Permissions, limits and approvals
- New permission **`stay.pay_later`** (Pay later: check in or extend with an amount not covered): GM ✓, finance ✓, owner / group admin ✓; front desk, cashier, revenue manager –. No limit (any amount).
- Without it: approval kind **`pay_later`**, value = the amount not covered, bound to the action (the stay and its version for a check-in or change; the walk-in's priced booking for a walk-in), the amount (a ceiling) and the reason. Approvers ordered GM, finance, group admin, owner (brick 12's credit order); must work at the hotel. Same screen (PIN on the registered device) or inbox. Expires per brick 5 (30 minutes, or when night audit closes the date). Used once, inside the check-in, walk-in or change transaction, re-checked there.
- Nobody approves their own. A holder checking in uses their own permission with a reason (no approver; still an exception).
- Reason required: pills **Pays at check-out**, **Company will pay**, **Guest paying by transfer shortly**, **Other** (text, 3–200 characters).
- Take payment needs `payment.take` and an open shift (as brick 10); Ask to confirm needs nothing new.

### Audit events
- `stay.checked_in` gains `cover`: `{ total, received, unconfirmedTransfers, paystackWaiting, company: { accountId, name, amount } | null, notCovered, payLater: { amount, reason, approvalId, approverName, own } | null }`.
- **`stay.pay_later_used`**: stay, reservation number, guest, room, `when` (`check_in`, `walk_in`, `change`), amount not covered, the cover breakdown, reason, requester, approver (or `own: true`), device, business date, `exception: 'pay_later'`, `liveProperty`.
- **`stay.not_covered`** (the audited fallbacks): `cause` `offline_sync`, `paystack_lapsed` or `night_audit_extend`, amount, who, `exception: 'not_covered'`, `liveProperty`.
- Brick 5's `approval.requested / approved / declined / used` for kind `pay_later`. `reservation.created` for walk-ins stops writing `walk_in_unpaid` (historic events keep it).
- Undo within 8 seconds: `stay.check_in_undone` (existing) also marks the Pay later as undone; the report leaves it out.

### Leakage exceptions
- **Pay later** (`pay_later`): every one, at a live hotel. "Pay later · Room 404 · Ngozi Okafor · ₦186,000.00 not covered at check-in · Chiamaka Eze · Reason: Pays at check-out · Approved by Tunde Bello".
- **Not covered** (`not_covered`): cover that fell through. "Not covered · Room 302 · Emeka Okoro · Paystack transfer of ₦295,800.00 not received · Chiamaka Eze"; "… checked in offline at 13:05, ₦186,000.00 not covered when it synced"; "… extended 1 night at night audit · ₦147,000.00 · Ibrahim Musa".
- Replaces **Walk-in not paid**: brick 11b's expiry job writes `stay.not_covered` (`paystack_lapsed`) for any stay whose check-in counted a request that ended `expired`, `stopped`, `failed` or paid less, if the stay is still not covered.
- Before go-live the rule applies the same; events carry `liveProperty: false` and stay out of the report.

### Offline behaviour
- Check-in still works offline for an arrival already in a room. **Covered offline** = the cached cover (as of the folio's last load, "as of 13:02") plus cash or POS payments taken offline on this device for the stay (queued before the check-in in the outbox, so they sync first). A company cover cached at last load counts.
- Not covered offline: the sheet says so and offers only **Take payment** (cash or POS); Paystack, Ask to confirm and Pay later need a connection. Nothing else is queued.
- On sync the server recomputes. Covered: as online. Not covered (a cached deposit voided, Acme's credit used meanwhile): **the check-in is accepted** if it is a genuine replay (a PIN session on a registered device, made at least 2 minutes before the server got it; otherwise refused as online, decision 0037) (the guest is in the room) and `stay.not_covered` (`offline_sync`) is written; the In house row shows **Not covered**. Idempotent by the check-in key as today.
- Walk-ins and extensions stay online only.

### Business date
- Nights and their tax rules follow the business date (brick 10). Pay later approvals expire when night audit closes the date. During night audit posting, check-ins wait (brick 13).
- **Night audit's Extend 1 night** (a departure still in the room; `nightAudit.extend`, never a source on `reservations.modify`) isn't refused: the night is already being slept. It saves, and if not covered writes `stay.not_covered` (`night_audit_extend`) so the audit is never blocked at 02:00.

### Tax lines
- No new tax lines. The stay total uses each night's tax lines in force (posted lines as posted); inclusive plans count the price as sold (decision 0032).

### Foreign currency
- All naira. Foreign cash counts at its NGN applied (rate, source and date already on the payment). The aside's foreign equivalent for foreign nationals stays display-only.

### Availability locking
- Not changed. Check-in changes no inventory; extensions keep brick 6's per-date locks. The cover check runs after them in the same transaction: the stay's folios FOR SHARE after the reservation (brick 10's order), the corporate account row FOR UPDATE (brick 12's lock 2e) only for a stay billed to an account, so two check-ins for Acme can't both spend the last credit.

### Empty, error and edge cases
- **Deposit larger than the stay:** covered; the rest is credit.
- **Several stays on one reservation** (server only in Stage 1): payments on the reservation's folios count toward its stays in check-in order. Group master folios: brick 14 applies this rule.
- **Room move at check-in to another type** (Room move dialog): cover is recomputed for the stay as saved.
- **Company limit lowered or account archived since booking:** covers only the credit left; the block says how much.
- **No open shift:** "Open a shift to take payments." Pay later and Ask to confirm still work.
- **Paystack paid a different amount:** recorded (brick 11b); if a shortfall remains when the request ends, `stay.not_covered`.
- **Payment voided after check-in:** no re-check; check-out settles everything.
- **Approval declined or expired:** the block says so and offers Ask again.
- **Stay total ₦0.00** (a 100% comp later): covered.
- **Business date moved while the sheet was open:** brick 8's `BUSINESS_DATE_MOVED`, unchanged.

## Behind the scenes
- **Folio postings:** none new. Take payment from the sheet is brick 10/11b's payment on Folio A (opened on first use), committed on its own.
- **Night audit:** no new check; the Extend fallback above.
- **Ledger:** nothing new; Pay later moves no money.
- **Jobs:** brick 11b's request expiry job gains the `paystack_lapsed` check.
- **Notifications:** in app (approval prompt, inbox) as brick 5.
- **Data:** stays gain `cover` (jsonb snapshot at check-in or last change, for the lists) and keep `payLaterReason` for old rows. Inputs: `checkIn.checkIn`, `walkIn.checkIn` and `reservations.modify` gain `payLater?: { reason, approvalId? }`. `checkIn.prepare` and the change quote gain `cover`. Errors `NOT_COVERED` (with `amount`), `PAY_LATER_APPROVAL_REQUIRED`, `PAY_LATER_APPROVAL_STALE`.
- **Lists:** Arrivals gain a cover cell ("Covered", "Acme Energy", or amber "₦186,000.00 to cover"; company credit is checked when the sheet opens); In house shows **Pay later** (amber) or **Not covered** (rose) instead of "Not paid".

## UI copy
- Block (aside and Room step): "Stay covered" · "Covered by Acme Energy Ltd · room nights" · "₦186,000.00 not covered yet" · "Stay ₦336,000.00 incl. taxes" · "Deposit ₦150,000.00 · transfer · matched" · "Paid today ₦186,000.00 · POS" · "Paystack transfer ₦186,000.00 waiting · 28 min left" · "Transfer ₦150,000.00 not confirmed yet · doesn't count until a GM or finance confirms it" · "Acme Energy Ltd has ₦120,000.00 credit left" · "Pay later approved by Tunde Bello · ₦186,000.00"
- Buttons: "Take ₦186,000.00" · "Ask to confirm" · "Ask for Pay later" · "Pay later and check in" (holders) · "Check in to 404" · "Check in to 302 · Pay later approved"
- Pay later sheet: "Pay later ₦186,000.00?" · "Reason the stay isn't covered" · pills "Pays at check-out" · "Company will pay" · "Guest paying by transfer shortly" · "Other" · "Recorded with your name and shown in the owner's report."
- Approval prompt: "Approve Pay later ₦186,000.00 for Ngozi Okafor? Room 404 · 25–27 Nov 2026 · 2 nights · Deposit ₦150,000.00 received. Requested by Chiamaka · Reason: Pays at check-out" → "Approve Pay later" · "Send to Tunde" · "Waiting for Tunde…"
- Inbox row: "Pay later · ₦186,000.00 · Ngozi Okafor · Room 404 · Chiamaka Eze"
- Errors: "₦186,000.00 not covered yet. Take a payment, or ask a GM or finance for Pay later." · "Only a GM or finance can approve Pay later. Ask Tunde." · "You can't approve your own Pay later. Ask another manager." · "₦210,000.00 is now not covered, more than the ₦186,000.00 approved. Ask again." · "Tunde declined: Ask the guest for a deposit."
- Walk-in: "₦95,800.00 not covered yet" · "A transfer typed here isn't confirmed. Use Paystack, or ask for Pay later."
- Extend: "+₦168,000.00 · Covered by Acme Energy Ltd" · "₦168,000.00 not covered yet"
- Offline: "You're offline. Take cash or POS to cover ₦186,000.00. Pay later needs a connection." · "Covered as of 13:02"
- Toasts: "Ngozi Okafor checked in to 404 · Undo" (unchanged) · "Pay later approved by Tunde Bello"
- Lists: "Covered" · "₦186,000.00 to cover" · "Pay later" · "Not covered"

## Demo seed (dates relative to the seed's business date D)
- **Not covered:** Mrs Funmilayo Adebayo (Deluxe King, Best available, D → D+2, unassigned, deposit due and not received): "₦300,000.00* not covered yet".
- **Part covered:** Mrs Ngozi Okafor (existing: ₦150,000.00 matched deposit, ₦336,000.00* stay): "₦186,000.00 not covered yet".
- **Covered by Acme:** Mr Daniel Mensah (existing, guarantee Company, room nights).
- **Covered by deposit:** new **Mrs Bisi Lawal**, Standard Queen, Non-refundable, D → D+2, booked D−1 by Chiamaka, full-stay deposit ₦216,000.00* by Paystack transfer on her D−1 shift (Paystack isn't counted, so brick 9's differences don't change).
- Seed test: the four cover figures above; no `walk_in_unpaid` written by new code; brick 9–13 figures unchanged.

### For the owner to try
1. As Chiamaka on FD-VI-01: Arrivals shows the cover cell for the four guests. Check in Mrs Lawal and Mr Mensah (2 clicks each).
2. Mrs Okafor: **Take ₦186,000.00** by POS, then check in. Undo, then try again with **Ask for Pay later** and Tunde's PIN.
3. Mrs Adebayo: **Send to Tunde**; as Tunde on the phone, approve in the inbox; watch the sheet continue.
4. Walk-in with a typed transfer: see "not covered", then Paystack instead.
5. Offline (DevTools), on a fresh seed: open Mrs Okafor (already in 404) and try to check her in without a payment (refused, cash or POS offered), then take ₦186,000.00 cash and check in; back online, both sync.

## Tests
- **Service:** `coverOf` maths (each part, order, floors, rounding, foreign cash, unconfirmed transfer excluded, waiting request, company short of credit, rates-only account); check-in refused `NOT_COVERED` / succeeds with payment, request, company, Pay later (approval and own permission); self-approval refused; stale amount asks again, lower amount uses it; walk-in Pay later without approval refused; extension and in-house type change checked, shortening and same-type move not; night audit Extend writes `not_covered`; offline sync not covered accepted with `not_covered`; Paystack lapse job; isolation and hotel access; Undo hides the exception.
- **Concurrency:** two check-ins billed to one account with credit for one: exactly one is covered by the company.
- **E2E (desktop and phone):** flows B, C (same-screen PIN), D and E; offline check-in with cash; accessibility scan of the sheet with the block in both states.

## Out of scope
- A per-hotel switch to turn the rule off, or VIP and regular exemptions.
- Pay later set ahead on a reservation (Decision 3).
- Card pre-authorisation or card guarantees (Stage 4).
- Re-checking cover after check-in when charges grow (check-out settles them) or blocking POS posts to rooms.
- Corporate accounts on the walk-in screen (book with New reservation, then check in).

## Docs to update
- **DOMAIN.md:** new terms **Stay covered** / **Amount not covered** (the rule above) and **Pay later** (approved, with reason, `stay.pay_later` or kind `pay_later`); **Check-in** row: "needs the stay covered (brick 13b)"; **Walk-in** row: payment, Paystack or approved Pay later; **Transfer confirmation** row and Open question "Can keys be issued before a transfer is confirmed?": a Not confirmed transfer doesn't cover a check-in (owner, 30 Nov 2026, supersedes 28 Nov); permissions matrix row "Check in or extend with an amount not covered (`stay.pay_later`)": GM ✓, finance ✓, owner ✓, others –, plus the matrix note (works in a PIN session, needs a connection, nobody approves their own); Approval kinds: `pay_later`; Exceptions: **Pay later** and **Not covered**, **Walk-in not paid** marked historic. Keep `packages/shared/src/permissions.ts` in step.
- `stage-1-plan.md` row 13b links here; `stage-1-folios-and-payments.md` and `stage-1-paystack-desk-payments.md` note that 13b supersedes the walk-in's reason-only Pay later and walk-in-not-paid.
- Walkthroughs: `front-desk-morning.md` (step 7/9 walk-in: typed transfer no longer covers; step 10 Mr Mensah covered by Acme; a new step for Mrs Okafor's part payment; step 6e; "What can go wrong" and "Becomes tests"), `night-audit.md` (Extend fallback), `owner-morning.md` (two lines), `README.md` demo world (Mrs Lawal, Mrs Adebayo).
- Help: `check-in-a-guest.md`, `do-a-walk-in.md`, `take-a-payment.md`, `get-a-discount-approved.md` (Pay later approvals), `run-the-night-audit.md`, `change-or-cancel-a-booking.md` (extending in house).
- Skills: `offline-sync` (check-in covered offline only by cached cover or cash/POS queued first). `design-system`: the Stay covered block.
- `docs/design/screen-inventory.md`, `CHANGELOG.md`, decision 0037.

## Decisions
Settled by the owner on 30 Nov 2026, all three as recommended.
1. **Full stay, no setting.** The whole stay must be covered at check-in, however long. A long-stay guest paying weekly goes on Pay later with "Guest paying by transfer shortly", approved and visible in the owner's report. A per-hotel "nights to cover" can come later if pilots ask.
2. **A Paystack payment still waiting counts, for its 30 minutes.** Paystack, not the desk, confirms it, and the queue keeps moving. If it ends without covering the stay, the owner sees "Not covered · Paystack transfer of ₦… not received" next morning (`stay.not_covered`, cause `paystack_lapsed`).
3. **No Pay later approved ahead on the reservation.** A GM approves at check-in, on the desk with their PIN or from the inbox on their phone; an approval tied to the moment of check-in can't be forgotten on a booking for weeks.
