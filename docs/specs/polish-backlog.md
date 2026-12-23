# Polish backlog

The polish pass was done in the **role homes and polish** brick (Stage 5): every polish finding from Stages 1–2 was fixed, found already done, or moved to one of the two lists below. Nothing else is open here. New review findings go straight to one of these lists (or get fixed in their own brick).

## Pre-pilot security and integrity audit

For the **security** agent's audit before the first pilot hotel (owner, 1 Dec 2026). Each needs a careful change, a migration or a threat review, not a polish edit.

- Upload routes (ID photo and the two statement imports) read the 7 MB body before the session is checked: check the session (or rate-limit) first and confirm the limit fires before auth on all three paths. Reason: request-pipeline change across three routes.
- A replayed check-in key is answered (`replayOf`) before the member's hotel scope is checked; check scope first, as `inChangeTransaction` does. Reason: auth ordering on an offline-sync path.
- PNG and WebP ID uploads keep their metadata chunks (only JPEG is stripped). Reason: needs a chunk-level stripper and tests.
- `storage/jpeg-strip.ts` keeps bytes after end-of-image and the ICC (APP2) and Adobe (APP14) segments. Reason: needs byte-level review of what colour handling needs.
- Reveal and View ID photo have no rate limit (or "many in a day" on the owner's report). Reason: NDPA control; needs a limiter design.
- `walk-in-page.tsx` and `registration-form.tsx` were never in a code review. Reason: they handle ID numbers; read them in the audit.
- PIN lock keeps `folios.get`, `payments.options` and other saved data on a shared PC; confirm against decision 0029 or drop them on lock. Reason: privacy decision on device data.
- Paystack: sealed secret key and webhook token kept after disconnect (purge job needed). Reason: secret lifecycle.
- Paystack: `PAYSTACK_WEBHOOK_IPS` reads `x-forwarded-for`, which a client can set; use the trusted proxy's address. Reason: depends on the production proxy setup.
- Paystack: raw webhook payload not stored byte-exact; verify the HMAC over the bytes and keep the original text. Reason: webhook verification path.
- Paystack: sealed secrets aren't bound to their row; pass the connection id as AES-GCM additional data. Reason: needs a re-seal migration of stored secrets.
- Paystack: money arriving on a `failed` request can't be recorded (trigger forbids failed → paid). Reason: trigger and state-machine change.
- Paystack test gaps: previous-key webhook after the 7-day rollover through the job, refund of a Paystack payment on a checked-out stay, seal/open with `PROVIDER_SECRETS_PREVIOUS_KEYS`, a request from a PIN session. Reason: security-relevant tests.
- Cashier shifts: `vento_cashier_shift_forward` leaves the hand-over fields, `terminal_ids`, business dates and idempotency keys unlocked, and count lines can be inserted after a shift leaves `open`. Reason: trigger migration.
- Missing foreign keys: `cashier_shifts.member_id`, its approval ids and `handover_from_shift_id`; `penalties.approval_id` → `approvals`; `payment_references` → `payments` (and it has no `property_id`). Reason: migrations on live-shaped data, each needs a data check first.
- No database check ties a posting's gross sign to its kind (migration 0025). Reason: constraint migration on the ledger.
- Migration 0019's `rooms_housekeeping_status_stored` check has no data guard; add one before any deploy onto data that stores `out_of_order` or `out_of_service`. Reason: deploy safety.
- Payment matching file purge runs daily (files and raw cells can live ~48 hours) and `import_rows.normalized` keeps sender names after it. Reason: NDPA retention.
- `createImport` stores the file before the job row is inserted, with no clean-up if the insert fails. Reason: orphaned guest data in storage.
- Matching race test runs 8 rounds (spec: 200), and the 30-minute "amount and time · another terminal" suggestion has no test or seed case. Reason: money-matching correctness evidence.
- No concurrency test for a settlement racing a company's invoice numbering edit (lock order is consistent). Reason: integrity evidence for the city ledger.

## After go-live, on customer request

Lean core first (owner's rule: no overbuilding before go-live). Each works today; build it when a hotel asks.

- Rate calendar at 1440px: 14 nights at ~80px plus the label column don't fit beside the sidebar; cells are 84px and scroll sideways. Reason: layout rework of the grid.
- Rate plans under All hotels: plan count or "from ₦95,000" per hotel on Pick a hotel. Reason: needs a new summary read.
- Demo seed's rate dates are fixed in Dec 2026 (Festive season 18 Dec–2 Jan); e2e's `outsideFestive` depends on them. Reason: demo-only; move them with the e2e helper when the demo is reseeded after January.
- The owners' email when a live hotel's transfer account changes isn't its own idempotent pg-boss job. Reason: the change is audited and in the morning report already.
- Hotel switch: a custom listbox instead of the native select. Reason: the native select works; only screenshot tools can't show it.
- Demo seed: audit events' and changes' timestamps are the seed's run time, not each booking's business date. Reason: demo-only.
- New reservation and walk-in dates use native date inputs; a design-system date range picker. Reason: new component.
- Approvals' waiting poll reads the whole request every 3 seconds; a slim status read. Reason: small at pilot scale.
- A change, cancel or no-show sent just before the connection dropped isn't retried automatically. Reason: pressing the button again is safe (same idempotency key).
- Copy cancellation ends "Questions? Reply to this message."; quote the hotel's desk WhatsApp number. Reason: needs the number on the reservation detail.
- Modify on a long stay could list new nights in a collapsible list. Reason: "and N more new nights" reads fine.
- Discount approvals on a changed stay can't be continued from the inbox. Reason: new flow.
- An `approvalId` sent with a modify within the saver's own limit is checked and consumed. Reason: kept the same as Book; revisit if desks hit it.
- Tape chart: a compact popover for the move-to-another-type drop. Reason: the Room move dialog works.
- Keep-rate line and the out-of-order refusal name the approvers and the hotel's GM. Reason: the approval prompt already names them.
- Tape chart fetches columns on horizontal scroll. Reason: Previous / Next week is fine for 120 rooms × 30 nights.
- Someone else is staying and Add guest in the check-in sheet and walk-in. Reason: new screens (the API already takes them).
- Correct a registration while in house, and the sync queue's Apply details after it. Reason: new feature with its own guard and screen.
- A check-in into another room type opens Room move then checks in, rather than one transaction. Reason: both steps are safe on their own.
- Live webcam preview for the ID photo. Reason: the device camera picker works.
- Phone bottom navigation bar. Reason: the shell's phone menu covers navigation today (Walk-in sits in the header); a bar is a change to the whole shell, not part of any Home.
- Print list as a PDF. Reason: the browser print layout works.
- Demo seed puts the due-out guest in the first Deluxe King the packing gives (e.g. 403), not 405. Reason: demo-only.
- The saved `frontDesk.list` keeps every variant fetched; keep only today's and tomorrow's and say how old it is after a business date moved offline. Reason: offline cache rework.
- A cash reason chip fills the 5-character minimum with one tap. Reason: chips are meant to be quick; revisit if owners see thin reasons.
- Deposits held shows rows where the design shows a table. Reason: same information.
- Automatic matches record the triggering cashier as the actor and re-run the whole account. Reason: system actor and narrower match are a design change.
- Paystack countdown uses the device clock with no skew correction. Reason: minutes-level drift only.
- `paystack.requests.check` has no per-run time budget (200 requests a run). Reason: fine at pilot volume.
- Corporate exposure is read per account, invoices and receipts page in memory, and `cityLedger.lines` is capped at 200 outside the shared paginated shape. Reason: performance at scale; pilot groups have a handful of accounts.
- Accessibility scans for an account with two companies, Settle with no credit, and the cancelled/no-show "Settle to Acme Energy Ltd" dialog (no e2e either). Reason: needs seed cases first.
- Walkthrough prices outside Acme still add taxes on top instead of all-in (decision 0032). Reason: docs-only; figures need recomputing end to end.
- Corporate account list hides ageing columns at 768–1024px and scrolls sideways at 1024–1440px. Reason: layout rework.
- A hotel's first audit catches up every night since its stays were checked in; importing in-house stays at go-live should bring earlier nights as an opening balance. Reason: belongs to data import of in-house stays.
- `night_audit.run` worker uses pg-boss's default `localConcurrency`. Reason: set it once there are many hotels.
- Arrivals can show the company's name while its credit is used up (the sheet checks credit). Reason: needs credit in the batched list.
- Groups: the night audit preview's own "to group master folios" line, the check-out sheet naming the master folio, the check-in cover block naming it, and per-room Change dates and Room move from the rooming list. Reason: group screens work; these are refinements.
- Late check-out rule settings card (Settings › Hotels): let a GM change the cut-off time and the two percentages as a new dated rule, with a reason and an audit event. Until then a change is a new `late_check_out_rules` row. Reason: owner, 23 Dec 2026, later in polish (test fixes brick 3, steps-to-cut 5).
