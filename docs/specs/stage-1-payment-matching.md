# Payment matching

- **Status:** built (Stage 1 brick 11, 2026-11-29; owner, 2026-11-29: questions 1–4 decided as recommended; questions 5 and 6 not yet answered, so the build uses their recommended answers (listed in the PR)). As built: imports apply in the request (one transaction, batches of 500) and `matching.run` runs after commit in the request, not in pg-boss (brick 17 moves large imports to jobs); the file goes up with the request (base64, 5 MB) and again with the Columns step instead of a signed upload; `matching.setAside` is `matching.setAsideLine` (`setAside.list` is the segment); `matching.settlements` lists a bank line's terminal days for Set aside; the demo's upload file is written by `pnpm db:seed` (git-ignored, dated from the seed's business date).
- **Stage:** 1 (brick 11 of the plan in [stage-1-plan.md](stage-1-plan.md)). Depends on brick 1b (hotel switch, the shared `PickHotel` panel), brick 3 (bank accounts, the guest transfer account, POS terminals with the account each settles into, FX display helper), brick 9 (Cash page and tabs), brick 10 (bank transfer and POS payments with reference, sender name, terminal and RRN; `payment_references`; `payment_confirmations`; the check-out gate `TRANSFER_NOT_CONFIRMED`; payment void). Stage 0: permissions and limits, `recordAudit`, PIN sessions, pg-boss, the private bucket. **First user of the `data-import` skill's job lifecycle** (`import_jobs`, `import_rows`): this brick builds them with two kinds; brick 17 adds the rest. Feeds brick 12 (company transfers received to the city ledger start as bank lines here), brick 13 (bank reconciliation and ledger use the matches; night audit may list unmatched items), brick 15 (deposits held and shift report show match state), brick 16 (the unmatched payment, line set aside and match undone exceptions).
- **Module:** Finance (`docs/PRODUCT.md` module 7: cash integrity, "transfers and terminal payments matched to the bank") with Reservations & Front Desk (module 1: the check-out gate).
- **Walkthroughs:** `front-desk-morning.md` step 9, "What can go wrong", "Becomes tests"; `going-live.md` step 14 (Day 1); `owner-morning.md` (new exception lines); `guest-stay.md` (deposit matched); `00-golden-thread.md` hop 10 (Stage 1 part); demo world in `docs/journeys/README.md`. All listed under "Changes needed in walkthroughs" (this agent writes only under `docs/specs/`).
- **Screens:** Cash and deposits (#34): **Payment matching** (`Cash.dc.html` view `matching`, shown by `CashMatching.dc.html` and `CashMatchingDark.dc.html`; states `CashEmpty`, `CashError`, `CashLoading`, `CashOffline`, `CashOfflineM`). No design (patterns, ui-designer to check): the import sheet (account, file, columns, preview, result), the match sheets, Set aside, the Matched / Set aside / Imports segments, the Matching card on Settings › Payments, the folio's match state.
- **Decisions:** `0004-money-folios-and-ledger.md` (statement lines and matches are append-only evidence, not postings), `0008-permission-limits-approvals-audit.md`, `0009-offline-first-operations.md` (nothing here is on the offline allow-list), `0021-feature-switches.md` (behind `front_desk`), `0027-approvals.md` (no new approval kind: nothing here has a limit). No new decision record unless Open question 2 is answered against the recommendation.

## Problem
A transfer screenshot proves nothing: alerts are faked and receipts edited, and a POS slip with a typed RRN can be copied from yesterday's. Today the GM confirms each transfer by opening the bank app at the desk while the guest waits, nobody checks terminal payments at all, and money that lands in the account without a booking (a guest who paid directly, a caterer, a bar sale) sits unexplained. Finance needs to load the bank statement and the terminal provider's report, have every desk-recorded transfer and card payment tied to the line that proves it arrived, and see straight away what is left on each side and for how long. A matched transfer should let the guest check out without anyone being called.

## Persona and job
- **Finance** (Kunle Ade, `finance`, all hotels, laptop): downloads the Zenith statement and the Moniepoint report each morning, imports them, works the suggestions and the leftovers. Daily, 10–15 minutes for a 120-room hotel (about 30–80 transfers and 50–150 card payments a day).
- **GM** (Tunde Bello, Kora Victoria Island only): accepts a suggestion so a departing guest can leave, explains a line nobody recognises, sets aside money that isn't a guest payment. A few times a day, sometimes at the desk in a PIN session.
- **Front desk** (Chiamaka Eze): never works the queue; sees on the folio that a transfer is "Matched" and checks the guest out without calling Tunde.
- **Owner** (Mrs Adaeze Okafor): the next morning, payments and bank lines left unmatched for more than 2 days, lines set aside and matches undone, with names (brick 16); here, the counts.

## Success looks like
- **Every** desk transfer whose reference (10+ characters) appears on a statement line of the account it was paid into, with the same amount and within the date window, is matched on import with no click (test). The same for POS payments by terminal + RRN.
- A guest whose transfer is matched checks out with **0** manager confirmations (e2e).
- Import a 200-line statement in **4 clicks** after the first time (Import statement → account → file → Import n lines), result in under 30 seconds.
- Accept a suggestion in **1 click** (Match, with Undo).
- **Zero** statement lines or payments in two active matches (partial unique indexes; 200-run race test of two people matching the same line).
- **Zero** duplicate lines from re-importing the same or an overlapping file (fingerprint test).
- **Zero** card numbers stored: the column mapping has no card field, unmapped columns are dropped at parse, and the uploaded file is purged after the undo window (test).
- Every unmatched payment and line older than the hotel's threshold is counted in the queue and available to brick 16 with names and amounts (test).

## User flow
Kora Victoria Island, business date 25 Nov 2026. Kunle imported the Zenith ••••4471 statement for 22–24 Nov and the Moniepoint report for 24 Nov at 08:30 (seed). Mr Asante (405, due out) transferred ₦450,000.00 for his stay on 24 Nov; Chiamaka recorded it with his reference; it's Not confirmed.

**A. Import this morning's statement (Kunle, 4 clicks)**
1. **Cash › Matching** (tab). Header "Payment matching · Kora Victoria Island · bank and terminal lines and desk payments not tied together yet". Tiles: **Lines to match 3**, **Desk payments not matched 2 · oldest 1 day**, **Over 2 days 1** (rose), **Matched today 2**.
2. **Import statement** (click 1). Sheet "Import a statement": **Bank statement** (default) or **Terminal report**. Account pills: the accounts this hotel uses, "Zenith Bank ••••4471 · NGN · guest transfers, Moniepoint settlements", "Zenith Bank ••••9012 · USD" (click 2).
3. **Choose file** (click 3): `zenith-4471-25-nov-2026.xlsx`. The columns match those remembered for Zenith ••••4471, so the sheet goes straight to the preview (the first time, or when the headers change, a **Columns** step comes first: flow B).
4. Preview: "9 rows · 6 credits to import · 1 debit skipped · 1 line already imported · 1 row to fix". "Row 9: date 31/11/2026 isn't a real date. Fix it in the file or skip the row." Toggle **Skip rows with problems** (on). The first 10 lines as they'll be stored.
5. **Import 6 lines** (click 4). "Importing 6 lines…" then the result: "1 matched automatically · 2 terminal settlements set aside · 2 lines suggested for 1 payment · 1 left to match" → **Review suggestions**. Toast "6 lines imported from Zenith ••••4471".
   - Mr Asante's ₦450,000.00 line carried his reference: matched automatically, which confirms the transfer. On his folio the payment now reads "Matched · Zenith ••••4471 · 25 Nov".

**B. First import from a new layout (Columns step, once per account)**
1. After the file: "Match the columns in your file". For each field a select of the file's headers, guessed from the names: **Date** (required) and **Date format** (DD/MM/YYYY default; ambiguous formats never guessed), **Narration** (required), **Amount in** (required; or one **Amount** column with **Money in is** positive / negative), **Amount out** (optional, only to skip debits), **Reference** (optional), **Balance** (optional, strengthens duplicate detection). Terminal report: **Date and time**, **Terminal ID**, **RRN** (required), **Amount** (required), **Fee** and **Settled amount** (optional), **Status** with **Successful means** (optional; others skipped).
2. **Continue** → preview. "Columns remembered for Zenith ••••4471."

**C. Accept a split suggestion (Tunde, 1 click)**
1. **Bank lines** segment (default), sorted oldest first. Row "25 Nov 10:02 · Transfer · LUMIERE SARL INV 2611 · ₦200,000.00 · Suggested: Mrs Claire Dubois · Folio B · ₦300,000.00 with 1 other line (₦100,000.00) · Medium · 2 transfers from the same sender".
2. **Match** (click 1). Toast "2 lines matched to Mrs Claire Dubois · Undo". Her transfer is confirmed.

**D. Find a payment by hand (Kunle, 3 clicks)**
1. A line with no suggestion: **Find a payment** (click 1). Sheet "Match bank line · ₦45,000.00 · EKO CATERING · 25 Nov": unmatched desk payments of the same account (and method) at the hotels he can access, nearest amount and date first, searchable by guest, booking or reference.
2. Pick one (click 2), **Match** (click 3). Amounts must be equal (transfers) or within the fee band (POS); otherwise the button is disabled with "Amounts differ by ₦5,000.00. Lines and payments are matched only when they agree."

**E. Set a line aside (Tunde, 3 clicks after typing)**
1. Terminal line "24 Nov 21:14 · POS · Moniepoint · Calabash · ₦71,050.00 · no desk payment": **Set aside** (click 1).
2. **Other income** (click 2) (or **Not a hotel payment**, or **Terminal settlement**). **Reason** (required): "Bar sale on the Calabash terminal before the POS module".
3. **Set aside ₦71,050.00** (click 3). Toast "₦71,050.00 set aside as other income".

**F. Undo a match (Kunle, 2 clicks after typing)**
1. **Matched** segment → row → **Unmatch** (click 1). "Unmatch ₦150,000.00 from Mrs Ngozi Okafor's deposit? The bank line and the payment go back to the queue. If nobody confirmed the transfer by hand, it's Not confirmed again." Reason (required).
2. **Unmatch** (click 2). Toast "Unmatched · both back in the queue".

## Acceptance criteria

### Main path
**What this brick delivers**
1. **Statement import** of a bank statement (per bank account) or a terminal report (per provider), CSV or XLSX, with a column mapping remembered per account / provider, a preview with row errors, skip rows with problems, and undo within 24 hours.
2. **Automatic matching** on import and whenever a transfer or POS payment is recorded (including synced offline payments): exact reference or RRN; amount, date and sender name when unique; terminal settlements on the bank side.
3. **Suggestions** a person accepts: amount and date, a split of 2–3 lines from one sender into one payment, a POS payment on another terminal of the hotel.
4. **Manual match and unmatch** (reason), **set aside** a line (reason) and **bring it back** (reason), all audited.
5. **The queue:** Bank lines (bank and terminal lines not matched), Desk payments (not matched), Matched, Set aside, Imports; ageing on both sides, flagged past the hotel's threshold, with the counts.
6. **A match confirms a transfer:** brick 10's check-out gate passes for a matched transfer.
7. **Matching card** on Settings › Payments (three numbers per hotel); demo seed; owner's review steps.

**What's a statement line**
- A **bank line** is a credit on a bank account's statement: date, optional value date, narration, optional reference, amount, currency (the account's), optional balance after. Debits are skipped at import ("1 debit skipped"); refunds by transfer aren't matched in this brick.
- A **terminal line** is one successful card transaction on a provider's report: date and time, terminal ID, RRN, amount (gross), optional fee and settled amount (net). It belongs to the hotel of the registered terminal with that ID (brick 3; IDs are unique in the group).
- Lines are evidence: stored once, never edited. Status `unmatched → matched | set_aside`, back to `unmatched` on unmatch or bring back, `undone` when its import is undone.

**Import** (`payment.match`, personal sign-in)
- **Bank statement:** account pills are the accounts the selected hotel uses: its guest transfer account, the owning company's foreign-currency accounts, and the accounts its POS terminals settle into. **Terminal report:** provider pills from the hotel's active terminals (Moniepoint, OPay).
- **File:** CSV (UTF-8, with or without BOM) or XLSX (first sheet; formulas read as values; macros never run), up to 5 MB and 5,000 rows (configuration, as the `data-import` skill). Stored in the private bucket under `imports/{organizationId}/{jobId}`; its hash recorded. The same hash already applied for the same account: "This file was already imported on 25 Nov 2026 by Kunle Ade." with **Import anyway** (duplicates are still skipped line by line).
- **Columns:** asked the first time for an account or provider, and again when the file's headers differ from those remembered ("These columns don't match what we remembered for Zenith ••••4471. Check them."). Saving the mapping replaces the remembered one (audited). The mapping offers no card number, expiry or cardholder field; every unmapped column is dropped when the file is parsed and never stored.
- **Parsing:** dates as mapped (`25/11/2026`, `2026-11-25`, `25-Nov-2026`); a date that isn't real, or in the future past the hotel's business date + 1, is a row error. Money as the `data-import` skill (`125000`, `125,000.00`, `₦125,000.00`; more than 2 decimals is an error; Excel numeric cells read from their text, never via float).
- **Terminal rows:** unknown terminal ID: "Row 40: terminal 2KMN0042 isn't registered at any of your hotels. Add it on Settings › Payments or skip the row." A terminal at a hotel the importer can't access: "Row 41: terminal 2MPT5101 is at Kora Ikeja GRA, which you don't have access to. Skip the row." A terminal of another provider than the one picked: row error. Status not successful: skipped and counted ("12 declined or reversed skipped").
- **Duplicates:** each line has a fingerprint: account (or terminal), date, amount, normalised narration, reference (or RRN), balance after, and its position among identical lines on the same date in the file. A fingerprint already stored (not undone) is skipped and counted ("14 lines already imported"), so overlapping statements are safe. Terminal lines also dedupe on terminal + RRN.
- **Preview:** counts (credits to import, debits skipped, declined skipped, already imported, rows to fix), the first 10 lines as stored, every error by row with field and fix; **Download errors** (the file with an `errors` column). Nothing is applied while a row has a problem unless **Skip rows with problems** is on (logged with the row numbers).
- **Apply** runs in pg-boss (`import.validate`, `import.apply`), in batches of 500, idempotent per (job, row); the sheet shows progress and can be left. After apply, `matching.run` runs for the account or provider in the same job.
- **Undo import** (Imports segment, `payment.match`, reason, within 24 hours): refused while any of its lines has a match or set aside made by a person, or a match of its lines let a guest check out ("2 lines can't be undone: Mrs Claire Dubois' match was accepted by Tunde Bello. Unmatch it first."). Otherwise, in one transaction, its automatic matches and automatic set asides are released and its lines become `undone`. Then the file is purged with the others.

**Automatic matching** (`matching.run`, a pg-boss job per account or terminal; idempotent; enqueued after an import is applied and after commit of every `payments.take` with a transfer or POS line, including offline syncs)
- **Candidates for a bank line:** desk payments `in`, method `bank_transfer`, not voided, not in an active match, paid into the line's account (`bankAccountId`), same currency, business date within ±window of the line's date.
- **Candidates for a terminal line:** desk payments `in`, method `pos_terminal`, not voided, not matched, same terminal, business date within ±window of the line's date.
- **Rule 1 · reference (transfers):** the payment's reference (10 characters or more, letters and digits only) appears whole in the line's reference or narration (normalised: upper case, letters and digits), and the amounts are equal.
- **Rule 2 · RRN (POS):** same terminal and RRN; the amount agrees: the line's gross equals the payment, or, without a gross column, the settled amount is between the payment less the hotel's maximum fee % and the payment.
- **Rule 3 · name, amount and date (transfers):** no reference hit, amounts equal, and the payment's sender name (else the guest's name) has at least two words (one if it has only one), ignoring titles and company suffixes, in the line's narration; and it is the **only** such pairing both ways (one line for the payment and one payment for the line).
- **Terminal settlement (bank side):** a bank line equal to the settled total of one terminal's report lines for one transaction date, on an account that terminal settles into, dated 0 to window days after it, is set aside as **Terminal settlement** automatically (once per terminal and date).
- **Never automatic:** amount differences, splits, another terminal, a payment taken by the person who imported the line (shown as a suggestion "needs another manager: Tunde Bello took this transfer and imported the statement"), anything with two or more candidates.
- An automatic match is written with `how: 'auto'`, the rule, the import job and the member who triggered it; it confirms the transfer for check-out.

**Suggestions** (computed when the queue loads, never stored; the action re-checks)
- **Medium · amount and date:** amounts equal (POS: within the fee band), date within the window, no name or reference hit; or several candidates (all listed in the sheet).
- **Medium · 2 transfers from the same sender:** 2 or 3 unmatched bank lines on the same account, within the window, whose narrations name the same sender as the payment, summing exactly to the payment.
- **Medium · amount and time · another terminal:** a terminal line and a POS payment of the same hotel on different terminals, equal amounts, within 30 minutes.
- **High · needs another manager:** a rule 1–3 hit held back by the self rule.
- **None:** "No desk payment matches this amount and date." A reference or RRN hit with a different amount shows the facts, never a button: "RRN 412038877191 matches a ₦183,750.00 payment on Mr Kola Shittu's booking, but this line is ₦18,375.00. Amounts must agree."
- One suggestion per row (the best); the sheet shows the rest.

**Manual match and accept** (`payment.match`)
- One payment with 1–3 lines of the same kind (bank lines of its account, or terminal lines of its hotel). Transfers: the lines' total equals the payment amount exactly, in its currency. POS: gross equal, or settled amount within the fee band. Lines within the window of the payment's business date, or outside it with a reason ("Line is 6 days from the payment. Add a reason.").
- **In one transaction:** the payment's reservation lock (as brick 10's confirm: `holdStay`), then the payment, then the lines in id order, `FOR UPDATE`; each must still be unmatched and not undone, the payment not voided or matched; the match and its line rows inserted; lines `matched`. `how: 'accepted'` (a suggestion) or `'manual'`.
- **Nobody matches a payment they took** (`SELF_MATCH`): "You took this transfer. Ask another manager to match it." Automatic matching has no person to check, except the importer rule above.
- **Undo** for 8 seconds after Match or Accept (same person, no reason, not an exception), as brick 10's posting undo.

**Unmatch** (`payment.match`, reason 5–200 characters)
- Releases the match (`unmatchedAt`, by, reason set once; rows kept), lines back to `unmatched`, the payment back to the Desk payments list. If the payment has no person's confirmation (`payment_confirmations`) and its stay isn't checked out, it is **Not confirmed** again and the check-out gate returns. A guest already checked out stays checked out; the payment ages again and is reported.
- Refused for an automatic terminal settlement (use Bring back on Set aside).

**Set aside and bring back** (`payment.match`)
- Categories: **Other income** (money for the hotel that isn't a guest folio payment: hall hire, a bar sale before POS, a caterer's rent), **Not a hotel payment** (owner's transfer, a loan, a transfer between the group's accounts, a returned refund), **Terminal settlement** (pick the terminal and date; the report's settled total is shown beside the line; a reason only when they differ). Reason required for the first two (5–200 characters). The hotel is the selected hotel (recorded on the set aside).
- **Bring back** (reason): the line returns to Bank lines.

**The queue** (`Cash › Matching`, hotel page)
- **Tiles:** **Lines to match** (bank and terminal lines unmatched at this hotel), **Desk payments not matched** (with "oldest n days"), **Over n days** (both sides, past the hotel's threshold; rose when above 0), **Matched today** (active matches on the business date).
- **Bank lines:** Received · From ("Transfer · OKAFOR NGOZI C", "POS · Moniepoint · Calabash") · Account or terminal · Amount · Suggested match · Confidence · Age · action (**Match**, **Find a payment**, **Set aside**). A line on an account another hotel also uses shows "Shared with Kora Ikeja GRA".
- **Desk payments:** Taken · Booking and guest · Method and reference (masked) · Amount · Taken by · Confirmation ("Not confirmed", "Confirmed by Tunde Bello") · Age · Suggested line · action (**Match**, **Find a line**).
- **Matched:** business date range (default the business date); How (Automatic · reference / RRN / name, Accepted, By hand), by, when; **Unmatch**.
- **Set aside:** category, reason, by, automatic or not; **Bring back**.
- **Imports:** account or provider, dates covered, lines imported, matched automatically, by, when, status; **Undo import** while allowed; **Download errors** for skipped rows.
- Server-paginated `{ items, page, pageSize, total }`, 50 a page; search by guest, booking, amount, reference or sender. Keyboard: ↑↓ move, ↵ Match (the suggestion), F find, S set aside.
- **Age** = the hotel's business date − the payment's business date (or the line's date), in days: "today", "1 day", "3 days". Past the hotel's **Flag unmatched after** (default 2): rose with "over 2 days". Payments confirmed by a person still age until matched.

**On the folio and elsewhere (changes to brick 10's screens)**
- Transfer payment row: **Not confirmed** (amber) → **Confirmed by Tunde Bello · not matched yet** (slate) → **Matched · Zenith ••••4471 · 25 Nov** (emerald). POS payment row: **Matched · Moniepoint report 24 Nov** once matched; nothing before (POS isn't gated).
- Check-out (`checkOut.prepare` and `.checkOut`): a transfer passes the gate with an active match or a confirmation. Deposits held's "Transfer · not confirmed" follows the same states.
- **Void a matched payment** is refused (`PAYMENT_MATCHED`): "This transfer is matched to a bank line. Ask finance or your GM to unmatch it first." A voided payment is never a candidate; its reference stays freed as brick 10 says.
- A **moved** payment (Folio A → B) keeps its match: matches are on the payment, not the posting.

**Matching card** (Settings › Payments, `finance.setup`; readable as the rest of the page)
- Per hotel: **Date window** ±2 days (0–7), **POS fee up to** 0.50% (0.00–5.00, 2 decimals), **Flag unmatched after** 2 days (1–30). Seeded on every hotel by migration and on hotel creation. A change on a live hotel is a `setup_changed` exception (wider tolerances match more automatically).

### Organization isolation
- `import_jobs`, `import_rows`, `statement_mappings`, `statement_lines`, `payment_matches`, `payment_match_lines`, `statement_line_set_asides`, `matching_settings` carry `organizationId`; every read and write filters by the organization from the auth context. Another group's line, payment, match, job or account id answers "not found". Fingerprints, idempotency keys and file hashes are unique per organization.

### Property scoping
- **Terminal lines** belong to their terminal's hotel. **Bank lines** belong to their account; the account's hotels are those using it (guest transfer account, a terminal settling into it, the owning company's foreign-currency account). Unmatched and set-aside bank lines show at every hotel that uses the account, to members with `payment.match` or `leakage.view` at that hotel ⚑ (Open question 5); a matched line shows only at its payment's hotel.
- A match needs access to the payment's hotel; candidates and suggestions only come from hotels the member can access. A set aside records the selected hotel. Composite keys keep a match's payment and lines in the same organization, and a terminal line's hotel equal to its terminal's.
- Every procedure takes the hotel and checks access (`PROPERTY_NOT_FOUND`; archived: read-only "This hotel was archived."). A PIN session acts only on its device's hotel.
- **Matching is a hotel page:** with **All hotels**, "Payment matching is per hotel. Pick a hotel." Links carry `?hotel=`. The hotel switch closes an open sheet through the leave guard ("Discard this import? Nothing was imported." while in the preview), returns lists to page 1, keeps the segment and filters, focuses the `h1` and announces "Showing Kora Ikeja GRA". An import already applying carries on in the background.

### Permissions, limits and approvals
| Action | Permission (matrix row) | Limit | Without it |
|---|---|---|---|
| Read the queue, matched, set aside and imports | `payment.match` or `leakage.view` | – | the Matching tab isn't shown; direct link: "Only a GM, finance or the owner can see payment matching." |
| Import a statement or terminal report; undo an import | `payment.match` (new): GM, finance, owner / group admin; personal sign-in | – | "Only a GM, finance or the owner can import statements. Ask your GM." / "Importing a statement needs your own sign-in, not a PIN." |
| Match, accept, unmatch, set aside, bring back | `payment.match`; never a payment you took (match, accept) | – | as above; `SELF_MATCH` |
| Change the Matching card | `finance.setup` | – | brick 3's message |
- **Why a new permission, not `payment.confirm_transfer`:** confirming one transfer you checked in the bank app is a desk-side act; matching decides what counts as proof for every payment (importing a file, setting money aside as "not ours", undoing a match), which an owner may want only finance to do. Seed roles are the same as `payment.confirm_transfer` today, so nobody loses anything; the owner can split them in Permissions and limits.
- **No limits and no approval kind:** a match moves no money and changes no balance; the controls are the self rule, the reason, the audit and the exceptions. Unmatch and set aside are exceptions with names, not approvals.
- Matching, accepting, unmatching and setting aside work in a PIN session (a GM at the desk letting a guest go). Import, undo import and the Matching card need a personal sign-in.
- Behind the `front_desk` switch.
- **Proposed matrix row** (`docs/DOMAIN.md` and `packages/shared/src/permissions.ts`, Front office group, after "Confirm a transfer was received"): **"Import statements and match payments (`payment.match`)"**: general_manager ✓, finance ✓, owner / group_admin ✓.

### Audit events
All with `recordAudit` in the action's transaction: actor, device, property, business date, before/after, reason. Sender names and guest names as stored; references masked (`maskReference`); account numbers last 4; no card data exists.
- `statement_import.uploaded` (kind, account or provider, file hash, rows), `.applied` (lines imported, skipped by reason, rows skipped with problems, matched automatically, set aside automatically), `.undone` (reason, lines, matches released).
- `statement_mapping.saved` (account or provider, fields before/after).
- `payment.matched` (payment, booking and guest, amount and currency, lines with dates and amounts, `how` `auto` / `accepted` / `manual`, rule, confidence, import job, out-of-window reason).
- `payment.match_undone` (match, payment, lines, how it was made, reason; or `undo: true` within 8 seconds, no exception); `exception: 'match_undone'` and `liveProperty` except for the 8-second undo and import undo of automatic matches.
- `statement_line.set_aside` (line, category, terminal and date for settlements, settled total, reason, `auto`); `exception: 'line_set_aside'` and `liveProperty` when made by a person. `statement_line.brought_back` (reason; `exception: 'match_undone'`).
- `matching_settings.changed` (before/after; `exception: 'setup_changed'` on a live hotel).
- `payment.voided` refusals write nothing.

### Leakage exceptions
At a live hotel (`liveProperty: true`), on the business date; owner's daily report lines (brick 16):
- **Unmatched payment** (existing type, now defined): a desk transfer or POS payment not matched past the hotel's threshold, or a bank or terminal line not matched or set aside past it. **Derived from state** at the report's business date, not from an audit event (ageing is a state; the matches and set asides that end it are audited). `matching.agedUnmatched(hotel, businessDate)` returns them for brick 16:
  - "Unmatched payment · Transfer ₦450,000.00 · ref 1000…1235 · Kwame Asante · Room 405 · taken by Chiamaka Eze 24 Nov · not matched for 3 days · Confirmed by Tunde Bello"
  - "Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · 22 Nov · 3 days"
- **Line set aside** (new): "Set aside as other income · ₦71,050.00 · Moniepoint · Calabash · 24 Nov · Tunde Bello · Reason: bar sale on the Calabash terminal before the POS module". Automatic terminal settlements aren't exceptions.
- **Match undone** (new): "Match undone · ₦150,000.00 transfer · Ngozi Okafor's deposit · matched automatically 25 Nov, unmatched by Kunle Ade · Reason: wrong account".
- Facts, not exceptions: imports, automatic and accepted matches, manual matches, the 8-second undo.

### Offline behaviour
- **Readable offline:** the queue as last loaded, under the banner "Offline since 17:32. Showing matching as of 17:32. Importing and matching need a connection." Nothing is queued.
- **Blocked offline:** import, match, accept, unmatch, set aside, bring back, undo import, the Matching card. Buttons disabled with "Matching needs a connection."
- Payments taken offline (brick 10) are matched when they sync: `matching.run` is enqueued after the synced payment commits.
- An import applying when the connection drops carries on on the server; the sheet shows "Checking your import…" on return.

### Business date
- Ageing and the exception use the hotel's business date; payments age from their business date, lines from their statement date (a bank's date is a calendar date). The date window compares the line's date with the payment's business date.
- Matches, set asides and unmatches record the hotel's business date when made; "Matched today" means the business date.
- Night audit (brick 13) changes nothing here; when the date rolls, items age by a day.

### Tax lines
- Not relevant: no charges or postings. POS fees are only a tolerance here; recording them as an expense is Stage 5.

### Foreign currency
- A USD, GBP or EUR account's lines are in its currency; they match transfers paid into that account in the same currency, on the foreign amount, exactly. The NGN applied and FX rate on the payment are untouched. Display "$300.00" with "≈ ₦486,000.00 at ₦1,620/$, CBN, 24 Nov 2026" (the payment's own rate, brick 3's helper).
- Terminal lines are NGN only (brick 10: POS payments are naira).

### Availability locking
- Not relevant: nothing here changes sellable rooms.
- **Matching locks (new):** match, accept, unmatch: the payment's reservation row (`holdStay`, as brick 10's confirm and check-out, so a check-out and an unmatch never interleave) → payment → statement lines in id order, `FOR UPDATE`. `matching.run` uses the same order and `SKIP LOCKED` on lines a person is matching. Partial unique indexes back it: one active match per payment, one per line.

### Empty, error and edge cases
- **Never imported:** "No statements imported yet. Import your bank statement and terminal report to check that desk transfers and card payments reached the hotel's accounts." → **Import statement** (for `payment.match`). Desk payments still list and age.
- **Nothing to match:** "Nothing to match. Every bank and terminal line is tied to a payment or set aside." → **See matched today**. Desk payments empty: "Every desk transfer and card payment is matched."
- **Filtered empty:** "No lines match these filters." → **Clear filters**. **Loading:** skeleton of the tiles and rows. **Error:** "Matching didn't load. Nothing changed. Try again." → **Try again**.
- **Import errors:** empty file ("This file has no rows."), missing required columns ("Choose the column for Amount in."), too large ("This file has 7,200 rows. Split it into files of up to 5,000 rows."), wrong type ("Upload a CSV or Excel (.xlsx) file."), every row a duplicate ("Every line in this file was already imported. Nothing new to add.").
- **Duplicates across imports:** skipped by fingerprint; two genuine identical credits on one day (no balance column) are kept as two lines by their position in the file, and a later overlapping file with the same two adds none.
- **Raced:** a line matched meanwhile: `LINE_ALREADY_MATCHED` "This line was just matched by Kunle Ade to Mrs Claire Dubois' payment." A payment matched meanwhile: `PAYMENT_ALREADY_MATCHED`. A payment voided meanwhile: `PAYMENT_VOIDED` "This payment was voided at 10:14. Pick another."
- **Amounts differ:** `AMOUNTS_DIFFER` (button disabled first). A transfer the desk recorded for the wrong amount stays unmatched: while the shift is open the taker voids and records it again; after that it ages and is reported ⚑ (Open question 6).
- **Split:** up to 3 lines to one payment. One line to several payments is out (brick 10: one transfer pays one folio; company payments for several invoices are brick 12).
- **Check-out relied on a match then unmatched:** allowed; the guest stays checked out; the payment ages and the exception names it.
- **Payment refunded or moved after matching:** the match stands.
- **Shared account line set aside at one hotel:** gone from the other's queue; the set aside names the hotel and person.
- **Company transfer to the city ledger** (Acme): stays on Bank lines until brick 12 adds "Receive to city ledger".
- **Archived terminal or account:** past lines stay; new imports for an archived account aren't offered; terminal rows for an archived terminal still import (the money arrived) and match its past payments.
- **Idempotency key reused with a different request:** `IDEMPOTENCY_CONFLICT`.

## Behind the scenes
- **Folio postings:** none. Matches and set asides are evidence beside the payments, not postings.
- **Night audit (brick 13):** may list "Transfers not matched" as information; never blocks. Bank reconciliation of the books uses matches and set asides.
- **Ledger (Stage 5):** each match ties a payment to the bank line that cleared it; terminal settlements and fees, other income and "not a hotel payment" get their accounts then. Nothing is posted here.
- **Jobs:** `import.validate`, `import.apply` (retries, idempotent per row), `import.purgeFile` (deletes the file after 24 hours and clears `import_rows.raw`, keeping row numbers, status and error codes), `matching.run` (per account or terminal, debounced 5 seconds, idempotent: re-running finds nothing new).
- **Notifications:** none new. The folio's match state updates through brick 10's `folios.watch`.
- **Data import and go-live (brick 17):** nothing to bring from the old system: statements are imported from the go-live date. Desk payments imported as opening deposits (brick 17) are candidates like any other.
- **Code layout:** `apps/api/src/imports/` (job lifecycle, `parse.ts` CSV/XLSX streaming, `jobs.ts`; shared with brick 17), `apps/api/src/matching/` (`statements.ts` kinds and appliers, `fingerprint.ts`, `rules.ts` pure rules with tests, `run.ts`, `match.ts`, `unmatch.ts`, `set-aside.ts`, `suggest.ts`, `read.ts`, `aged.ts`, `settings.ts`); changes in `payments/void.ts` (`PAYMENT_MATCHED`), `folios/views.ts` (match state), `reservations/check-out/` (gate), `payments/take.ts` (enqueue `matching.run` after commit). Shared `packages/shared/src/matching.ts` (contracts, `normaliseReference`, `nameTokens`, `withinFeeBand`) and `imports/` (job and row schemas). Web: `routes/_app/cash/matching.tsx`, `components/matching/` (`MatchingTiles`, `BankLinesTable`, `DeskPaymentsTable`, `MatchSheet`, `SetAsideDialog`, `ImportSheet` with `ColumnsStep`, `PreviewStep`, `ResultStep`), the Matching card in `components/settings/payments/`, the folio payment row's state.

### Data model sketch
All with `id` (UUID v7), `organizationId`, `createdAt`, `updatedAt`; money `numeric(14,2)` with a currency column. Lines, matches, match lines and set asides carry `vento_forbid_update_delete()` except the release columns named (set once, by trigger rule, as brick 10's `room_night_charges`).

| Table | Columns (beyond the above) | Keys and checks |
|---|---|---|
| `import_jobs` | `propertyId`, `kind` (`bank_statement`, `terminal_report`; brick 17 adds more), `bankAccountId`, `provider`, `status` (`uploaded`, `validated`, `previewed`, `applied`, `undone`, `failed`), `fileKey`, `fileHash`, `rowCount`, `validCount`, `errorCount`, `skippedRows`, `progress`, `appliedAt`, `undoneAt`, `undoReason`, `createdBy…` | index (`organizationId`, `kind`, `fileHash`) |
| `import_rows` | `jobId`, `rowNumber`, `raw` (mapped fields only; cleared at purge), `normalized`, `status` (`valid`, `invalid`, `skipped`, `duplicate`, `applied`, `undone`), `errors` | unique (`jobId`, `rowNumber`) |
| `statement_mappings` | `kind`, `bankAccountId` or `provider`, `headers`, `fields` (jsonb), `dateFormat`, `amountMode`, `successValues` | unique (`organizationId`, `kind`, `bankAccountId`, `provider`) |
| `statement_lines` | `kind` (`bank`, `terminal`), `bankAccountId`, `posTerminalId`, `propertyId` (terminal lines), `importJobId`, `rowNumber`, `lineDate`, `lineTime`, `valueDate`, `currency`, `amount`, `fee`, `settledAmount`, `narration`, `reference`, `rrn`, `balanceAfter`, `fingerprint`, `status` (`unmatched`, `matched`, `set_aside`, `undone`) | unique (`organizationId`, `fingerprint`) where `status <> 'undone'`; unique (`posTerminalId`, `rrn`) where terminal and not undone; only `status` changes (trigger) |
| `payment_matches` | `propertyId`, `paymentId`, `kind` (`transfer`, `pos`), `how` (`auto`, `accepted`, `manual`), `rule`, `importJobId`, `byMemberId`, `byName`, `businessDate`, `outOfWindowReason`, `unmatchedAt`, `unmatchedBy…`, `unmatchReason`, `unmatchBusinessDate` | partial unique (`paymentId`) where `unmatchedAt` is null; FK (`propertyId`, `paymentId`) |
| `payment_match_lines` | `matchId`, `statementLineId`, `releasedAt` | partial unique (`statementLineId`) where `releasedAt` is null; 1–3 per match |
| `statement_line_set_asides` | `statementLineId`, `propertyId`, `category` (`other_income`, `not_hotel`, `terminal_settlement`), `posTerminalId`, `settlementDate`, `settledTotal`, `reason`, `auto`, `importJobId`, `by…`, `businessDate`, `releasedAt`, `releasedBy…`, `releaseReason` | partial unique (`statementLineId`) where `releasedAt` is null; partial unique (`posTerminalId`, `settlementDate`) for terminal settlements not released |
| `matching_settings` | `propertyId`, `dateWindowDays` (2), `posFeeMaxPercent` (`numeric(5,2)`, 0.50), `flagAfterDays` (2) | unique (`propertyId`); checks on ranges |
| `payments` (brick 10) | unchanged; matched state is derived from `payment_matches` | |

### API procedures (oRPC, contracts in `@vento/shared`)
| Procedure | Input → output | Permission |
|---|---|---|
| `matching.summary` | hotel → tiles (lines to match, desk payments not matched and oldest age, over threshold by side, matched today) | `payment.match` or `leakage.view` |
| `matching.lines.list` | hotel, page, search → `{ items, page, pageSize, total }` with best suggestion | same |
| `matching.payments.list` | hotel, page, search → items with confirmation state and best suggestion | same |
| `matching.candidates` | line or payment → candidates ranked, with confidence | same |
| `matching.matched.list` / `.setAside.list` / `.imports.list` | hotel, from, to, page → paged | same |
| `matching.match` | idempotency key, payment, lines, how, reason? → match | `payment.match` |
| `matching.undo` | match (8 s, same person) → released | `payment.match` |
| `matching.unmatch` | idempotency key, match, reason → released | `payment.match` |
| `matching.setAside` / `.bringBack` | idempotency key, line, category, terminal?, date?, reason? → set aside | `payment.match` |
| `matching.aged` | hotel, business date → aged items (brick 16) | `leakage.view` |
| `imports.statement.create` | hotel, kind, account or provider, file → job (signed upload) | `payment.match`, personal |
| `imports.statement.mapping` | job, fields → job previewed | same |
| `imports.get` / `.rows` | job, page → status, progress, counts, errors | same |
| `imports.apply` | idempotency key, job, skipProblems → job | same |
| `imports.undo` | idempotency key, job, reason → job or blockers | same |
| `matchingSettings.get` / `.update` | hotel; values → settings | read with Payments readers / `finance.setup` |
| Changed: `payments.void` (`PAYMENT_MATCHED`), `folios.get` and `folios.watch` (match state), `checkOut.prepare` / `.checkOut` (gate), `deposits.list` (state) | | as before |

Error codes: `LINE_ALREADY_MATCHED`, `PAYMENT_ALREADY_MATCHED`, `PAYMENT_VOIDED`, `PAYMENT_MATCHED`, `SELF_MATCH`, `AMOUNTS_DIFFER`, `WRONG_ACCOUNT` (line not on the payment's account or terminal), `TOO_MANY_LINES`, `OUT_OF_WINDOW_REASON_REQUIRED`, `REASON_REQUIRED`, `NOT_MATCHED`, `UNDO_EXPIRED`, `SETTLEMENT_TAKEN`, `IMPORT_FILE_TYPE`, `IMPORT_TOO_LARGE`, `IMPORT_EMPTY`, `IMPORT_COLUMNS_REQUIRED`, `IMPORT_HAS_PROBLEMS`, `IMPORT_UNDO_BLOCKED`, `IMPORT_UNDO_EXPIRED`, `PIN_SESSION_NOT_ALLOWED`, `IDEMPOTENCY_CONFLICT`, `PROPERTY_NOT_FOUND`, `PROPERTY_ARCHIVED`, `FEATURE_OFF`.

### Demo seed
Through the services, after brick 10's folio seed, at Kora Victoria Island (D = 25 Nov 2026). Brick 10's payments are unchanged; only Mrs Okafor's deposit and Mr Shittu's POS deposit become matched.
- **Matching settings:** defaults on every hotel (±2 days, 0.50%, 2 days).
- **Pre-imported by Kunle Ade on D at 08:30** (mappings saved):
  - **Zenith ••••4471 statement, 22–24 Nov** (CSV layout "Date · Narration · Reference · Withdrawals · Lodgements · Balance"): ₦150,000.00 on 24 Nov "NIP FRM OKAFOR NGOZI C" with her reference → **matched automatically** to Mrs Ngozi Okafor's deposit (taken by Tunde; imported by Kunle); ₦92,000.00 on 22 Nov "TRF FROM A.B. TRADING" → **unmatched, 3 days, over 2 days**; ₦85,000.00 on 23 Nov "TRF FROM BALOGUN T" → unmatched, **shared with Kora Ikeja GRA**; 2 debits skipped.
  - **Moniepoint report, 24 Nov:** Desk 1 (2MPT4471) ₦183,750.00, fee ₦100.00, settled ₦183,650.00, RRN = Mr Shittu's → **matched automatically**; Calabash (2MPT4472) 21:14 ₦71,050.00, fee ₦100.00, settled ₦70,950.00 → **unmatched**, no desk payment.
- **File for the owner to upload:** `apps/api/src/seed/files/zenith-4471-25-nov-2026.xlsx` (path printed by the seed), in Zenith's other export layout ("Trans. Date · Value Date · Description · Debit · Credit · Balance") so the Columns step shows. Rows: Mrs Okafor's ₦150,000.00 again (already imported); **₦450,000.00 "NIP FRM KWAME ASANTE"** with his reference (→ automatic, confirms his transfer); **₦200,000.00 and ₦100,000.00 "LUMIERE SARL"** without reference (→ suggested split for Mrs Dubois' ₦300,000.00 transfer, taken by Chiamaka); **₦183,650.00 "MONIEPOINT SETTLEMENT 2MPT4471"** and **₦70,950.00 "MONIEPOINT SETTLEMENT 2MPT4472"** (→ terminal settlements, automatic); **₦45,000.00 "TRF FROM EKO CATERING"** (→ left to match); a row dated 31/11/2026 (row error); an SMS alert charge debit (skipped).
- Other hotels: no imports (Kora Ikeja GRA sees the Balogun line through the shared account).
- **Seed test asserts:** two automatic matches and their audit events; the A.B. Trading line in `matching.aged` for D; Mr Asante's transfer still Not confirmed; uploading the fixture through the services gives exactly "1 matched automatically · 2 terminal settlements · 2 lines suggested for 1 payment · 1 left to match", 1 duplicate, 1 debit, 1 row error; no card field in any stored row.

### Owner's review (what to try)
1. As `kunle@kora.example`: **Cash › Matching** at Kora Victoria Island. Tiles, A.B. Trading rose "over 2 days", the Balogun line "Shared with Kora Ikeja GRA", Mrs Okafor's and Mr Shittu's automatic matches under **Matched**.
2. Still Kunle: **Import statement** → Zenith ••••4471 → the seed's `.xlsx`. See the Columns step (layout changed), the preview with "1 line already imported", "1 debit skipped", "Row 9: date 31/11/2026 isn't a real date…"; **Import 6 lines**; read the result.
3. As Chiamaka on FD-VI-01 (PIN 2948): **Departures** → Mr Asante: his transfer reads "Matched · Zenith ••••4471 · 25 Nov"; check him out with no manager (pay the ₦14,500.00 extras first).
4. As `tunde@kora.example`: **Bank lines** → the Lumière ₦200,000.00 line → **Match** (2 lines to Mrs Dubois); Undo within 8 seconds, then Match again.
5. Tunde: the Calabash ₦71,050.00 terminal line → **Set aside** → Other income with a reason; see it under **Set aside**; **Bring back** it with a reason.
6. Kunle: **Matched** → Mrs Okafor's deposit → **Unmatch** with a reason; on her reservation the deposit is "Not confirmed" again. As Tunde, try **Find a payment** on that line and pick her deposit: "You took this transfer. Ask another manager to match it." As Kunle, match it.
7. Kunle: **Imports** → try **Undo import** on this morning's import (blocked by Tunde's accepted match, named); then on the Moniepoint report after unmatching nothing (allowed).
8. As `kunle@kora.example` at Kora Ikeja GRA: the Balogun line is there too. As `ifeoma@kora.example` (front desk, Ikeja): no Matching tab.
9. Settings › Payments › **Matching** as Kunle: change the window to ±3 days.
10. Turn off the network on Matching: banner, every action disabled with "Matching needs a connection."
11. Phone (375px): the queue as cards with the suggestion and Match.
12. As `adaeze@kora.example` with **All hotels**: "Payment matching is per hotel. Pick a hotel."

## Reports
No new reports. From the fixed catalogue:
- **Owner's daily report** (brick 16): unmatched payment (both sides, from `matching.aged`), line set aside, match undone.
- **Deposits held** (brick 15): "Paid by" shows Not confirmed / Confirmed / Matched.
- **Cashier / shift report** (brick 15): transfers and POS per shift with how many are matched (read-only).
- **Revenue by department & payment method:** unchanged (matching moves no money).

## UI copy
- Tab and page: "Matching" · "Payment matching" · "Kora Victoria Island · bank and terminal lines and desk payments not tied together yet" · tab title "Matching · Kora Victoria Island" · "Import statement"
- Tiles: "Lines to match" · "Desk payments not matched" · "oldest 3 days" · "Over 2 days" · "Matched today"
- Segments: "Bank lines" "Desk payments" "Matched" "Set aside" "Imports" · keys "↑↓ move · ↵ match · F find · S set aside"
- Bank lines: "Received" "From" "Account" "Amount" "Suggested match" "Confidence" "Age" · "Transfer · OKAFOR NGOZI C" · "POS · Moniepoint · Calabash" · "Shared with Kora Ikeja GRA" · "Mrs Claire Dubois · Folio B · ₦300,000.00 with 1 other line (₦100,000.00)" · "No desk payment matches this amount and date." · confidence "High · reference" "High · RRN" "High · name, amount and date" "Medium · amount and date" "Medium · 2 transfers from the same sender" "Medium · amount and time · another terminal" "High · needs another manager" "None" · "Match" "Find a payment" "Set aside" · age "today" "1 day" "3 days · over 2 days"
- Desk payments: "Taken" "Booking and guest" "Method" "Amount" "Taken by" "Confirmation" "Age" "Suggested line" · "Not confirmed" · "Confirmed by Tunde Bello" · "Find a line"
- Match sheet: "Match bank line · ₦45,000.00 · EKO CATERING · 25 Nov" / "Match payment · ₦300,000.00 · Mrs Claire Dubois" · "Pick up to 3 lines" · "Selected ₦200,000.00 of ₦300,000.00" · "Amounts differ by ₦5,000.00. Lines and payments are matched only when they agree." · "Line is 6 days from the payment. Add a reason." · "Match" / "Match 2 lines"
- Set aside: "Set aside ₦71,050.00?" · "Other income" ("Money for the hotel that isn't a guest's bill") · "Not a hotel payment" ("Owner's transfer, loan, between our accounts, returned refund") · "Terminal settlement" ("Pick the terminal and day it settles") · "Report settled ₦183,650.00 · line ₦183,650.00 · agree" · "Reason" · "Recorded with your name." · "Set aside ₦71,050.00" · "Bring back" · "Reason for bringing it back"
- Unmatch: "Unmatch ₦150,000.00 from Mrs Ngozi Okafor's deposit?" · "The bank line and the payment go back to the queue. If nobody confirmed the transfer by hand, it's Not confirmed again." · "Reason for unmatching" · "Unmatch"
- Import sheet: "Import a statement" · "Bank statement" "Terminal report" · "Zenith Bank ••••4471 · NGN · guest transfers, Moniepoint settlements" · "Choose file" · "CSV or Excel (.xlsx), up to 5,000 rows" · "Match the columns in your file" · "Date" "Date format" "Narration" "Amount in" "Amount out" "Amount" "Money in is" "Reference" "Balance" "Date and time" "Terminal ID" "RRN" "Fee" "Settled amount" "Status" "Successful means" · "These columns don't match what we remembered for Zenith ••••4471. Check them." · "Columns remembered for Zenith ••••4471." · "Continue" · preview "9 rows · 6 credits to import · 1 debit skipped · 1 line already imported · 1 row to fix" · "Skip rows with problems" · "Download errors" · "Import 6 lines" · "Importing 6 lines…" · result "1 matched automatically · 2 terminal settlements set aside · 2 lines suggested for 1 payment · 1 left to match" · "Review suggestions" · "Checking your import…"
- Imports: "Imported" "Account" "Dates" "Lines" "Matched automatically" "By" · "Undo import" · "Undo this import? Its 6 lines and 1 automatic match are removed. The file was imported by Kunle Ade at 08:30." · "Reason for undoing" · "Undo import"
- Matching card: "Matching" · "How close a bank or terminal line must be to a desk payment." · "Date window" "± 2 days" · "POS fee up to" "0.50%" · "Flag unmatched after" "2 days" · "Save matching"
- Folio and check-out: "Not confirmed" · "Confirmed by Tunde Bello · not matched yet" · "Matched · Zenith ••••4471 · 25 Nov" · "Matched · Moniepoint report 24 Nov"
- Toasts: "6 lines imported from Zenith ••••4471" · "Matched to Mrs Claire Dubois · Undo" · "2 lines matched to Mrs Claire Dubois · Undo" · "Match undone" · "Unmatched · both back in the queue" · "₦71,050.00 set aside as other income" · "Line brought back" · "Import undone" · "Matching saved"
- Field errors: "Add a reason." · "Choose the column for Amount in." · "Pick the terminal and day it settles."
- Errors: "You took this transfer. Ask another manager to match it." · "This line was just matched by Kunle Ade to Mrs Claire Dubois' payment." · "This payment was just matched by Kunle Ade." · "This payment was voided at 10:14. Pick another." · "This transfer is matched to a bank line. Ask finance or your GM to unmatch it first." · "RRN 412038877191 matches a ₦183,750.00 payment on Mr Kola Shittu's booking, but this line is ₦18,375.00. Amounts must agree." · "Upload a CSV or Excel (.xlsx) file." · "This file has no rows." · "This file has 7,200 rows. Split it into files of up to 5,000 rows." · "Every line in this file was already imported. Nothing new to add." · "This file was already imported on 25 Nov 2026 by Kunle Ade." → "Import anyway" · "Row 9: date 31/11/2026 isn't a real date. Fix it in the file or skip the row." · "Row 22: amount 1,250.505 has more than 2 decimals." · "Row 40: terminal 2KMN0042 isn't registered at any of your hotels. Add it on Settings › Payments or skip the row." · "Row 41: terminal 2MPT5101 is at Kora Ikeja GRA, which you don't have access to. Skip the row." · "2 lines can't be undone: Mrs Claire Dubois' match was accepted by Tunde Bello. Unmatch it first." · "Imports can be undone for 24 hours. This one was at 08:30 yesterday." · "Importing a statement needs your own sign-in, not a PIN." · "Matching didn't load. Nothing changed. Try again."
- Empty: "No statements imported yet. Import your bank statement and terminal report to check that desk transfers and card payments reached the hotel's accounts." → "Import statement" · "Nothing to match. Every bank and terminal line is tied to a payment or set aside." → "See matched today" · "Every desk transfer and card payment is matched." · "No lines match these filters." → "Clear filters" · All hotels: "Payment matching is per hotel. Pick a hotel."
- Offline: "Offline since 17:32. Showing matching as of 17:32. Importing and matching need a connection." · "Matching needs a connection."
- Permission denied: "Only a GM, finance or the owner can see payment matching." · "Only a GM, finance or the owner can import statements. Ask your GM."
- Owner's daily report lines (brick 16): as under Leakage exceptions.

## Out of scope
- **Provider APIs and webhooks** (Moniepoint, OPay, bank open-banking feeds, Paystack's settlement API): later, behind a statement-source interface, producing the same lines (owner, 2026-11-29, Open question 1). Paystack's own reconciliation queue (Stage 4) reuses this queue.
- **Creating a payment from a bank line** (a guest paid directly and the desk never recorded it): the desk records it on the booking with Take payment (on a shift, as brick 10), then it matches. A prefilled "Record on this booking" may come later.
- **Company payments to the city ledger** and allocation to invoices (brick 12; golden thread hop 10 is Stage 5).
- **One line to several payments**; partial matches (the design's "Match part"); matching debits or refunds by transfer.
- **Correcting the amount of a payment** whose shift is closed (Open question 6; brick 13 or Stage 5).
- **Ledger postings**, bank reconciliation in the books, POS fees as an expense, statement balances (brick 13, Stage 5); night audit checks (brick 13).
- The owner's morning report itself (brick 16); the printable reports (brick 15).
- A "For review" status (the design's **Mark for review**): an unexplained line stays on Bank lines and ages, which is what puts it in front of the owner.
- POS outlet payments (Stage 3); per-provider or per-terminal tolerances; a rules editor; export.

## Open questions for the owner
**Decided by the owner on 2026-11-29: questions 1–4, each as recommended.** Questions 5 and 6 are still open; the build follows their recommendations until answered.

1. **Decided (owner, 2026-11-29, as recommended): how do bank and terminal lines get in?** **Upload the bank's statement and the terminal provider's settlement report (CSV or Excel), with the columns matched once per account or provider and remembered; provider APIs (Moniepoint, OPay, Paystack, bank feeds) later.** Why: every Nigerian bank and provider exports a statement today, and an upload works for all of them in week one; each API is its own contract, keys and certification, and can feed the same lines later without changing the queue.
2. **Decided (owner, 2026-11-29, as recommended): does a match confirm a transfer by itself?** **Yes: an automatic match (exact reference or RRN, or amount, date and sender name when it's the only pairing) confirms the transfer, so the guest can check out without a manager; a suggested match needs a GM, finance or the owner to accept it. Nobody matches a payment they took, and a payment taken by the person who imported the statement is never matched automatically.** Why: the bank line is better proof than a manager glancing at an app; the self rules stop one person both recording and "proving" a transfer with an edited file.
3. **Decided (owner, 2026-11-29, as recommended): how close must a line and a payment be?** **Transfers: the exact amount. POS: the exact amount where the report shows the gross, otherwise the settled amount within the hotel's maximum fee (0.50%). Dates within ±2 days of the payment's business date. All three numbers are settings per hotel on Settings › Payments, not fixed in the code.** Why: a transfer that differs by any amount means the bill or the record is wrong, so it shouldn't disappear into a match; provider fees vary and are capped, so a maximum percentage covers them.
4. **Decided (owner, 2026-11-29, as recommended): who works the queue, and when is an unmatched item an exception?** **GMs, finance and the owner, with a new "Import statements and match payments" permission (same people as confirming transfers today, so you can later give it to finance only); a desk payment or bank line not matched for more than 2 days is flagged in the queue and counted for your morning report (brick 16).** Why: matching decides what counts as proof and lets money be set aside as "not ours", which is more than confirming one transfer; 2 days covers weekend and inter-bank delays without letting a missing transfer go stale.
5. **⚑ pending owner, recommended: who sees lines on an account two hotels share?** (Zenith ••••4471 takes guest transfers for Victoria Island and Ikeja GRA.) **Unmatched and set-aside lines show at both hotels, to their GMs, finance and you; once matched, a line shows only at its payment's hotel.** Why: an unmatched credit could be either hotel's guest, so both GMs must be able to claim it; whoever downloads the statement already sees every line on it.
6. **⚑ pending owner, recommended: what happens when the desk recorded the wrong amount?** **It's never matched. While the shift is open the taker voids and records it again; after the shift closes it stays unmatched, ages and is in your morning report, until a correction for payments arrives with night audit (brick 13).** Why: matching a ₦1,560,000.00 record to a ₦1,500,000.00 line would hide ₦60,000.00 the guest still owes.

**Legal checks (not owner decisions, finance or legal to confirm before the pilot):** how long bank statement lines and matches must be kept as accounting records (retention: configuration, verify against current law under the 2025 tax acts and CAMA); that sender names in statements are personal data under the NDPA 2023 (the uploaded file is purged after 24 hours, mapped lines kept as accounting records; lawful basis: legal obligation and contract); that providers' reports may carry masked card numbers, which are never mapped or stored (PCI DSS scope stays nil).

## Changes needed in `docs/DOMAIN.md`
1. New terms (Folios, payments and the night audit): **Statement line** ("A credit on a bank account's statement, or a successful transaction on a terminal provider's report, imported from a file. Evidence: stored once, never edited. Status `unmatched → matched | set_aside`, back to `unmatched` when unmatched or brought back, `undone` with its import. Duplicates skipped by fingerprint."); **Match** ("A desk transfer or POS payment tied to the 1–3 statement lines that prove it arrived: automatic (reference, RRN, or name, amount and date when unique), accepted (a suggestion) or by hand. A matched transfer is confirmed. Nobody matches a payment they took. Unmatching needs a reason."); **Set aside** ("A statement line that isn't a desk payment: other income, not a hotel payment, or a terminal settlement, with a reason, by a person or automatically for settlements."); **Terminal settlement** ("The provider's payout of one terminal's day into the bank, net of fees."); **Matching settings** ("Per hotel: date window (±2 days), maximum POS fee (0.50%), flag unmatched after (2 days)."); **Age (matching)** ("Business date minus the payment's business date or the line's date, in days.").
2. **Payment** row: confirmation state "Not confirmed, Confirmed by a person, or Matched (brick 11). A matched payment can't be voided until unmatched."
3. **Transfer confirmation** row: replace "replaced by matching in brick 11" with "or a match (brick 11); unmatching takes the match's confirmation back unless a person confirmed it".
4. **Permissions matrix:** new row "Import statements and match payments (`payment.match`)": general_manager ✓, finance ✓, owner / group_admin ✓. Paragraph: "The matching queue is readable with `payment.match` or `leakage.view`. Importing and undoing an import need a personal sign-in; matching, unmatching and setting aside work in a PIN session and need a connection. Nobody matches a payment they took; a payment taken by the importer is never matched automatically. Unmatched and set-aside lines on an account several hotels use show at each of them ⚑; matched lines at the payment's hotel. The Matching card is `finance.setup`."
5. **Exception** list: define **unmatched payment** ("a desk transfer or POS payment, or a bank or terminal line, not matched or set aside past the hotel's flag-after days, at a live hotel; derived from state at the report's business date, not from an audit event"); add **line set aside** (`statement_line.set_aside` by a person, `exception: 'line_set_aside'`) and **match undone** (`payment.match_undone` and `statement_line.brought_back`, `exception: 'match_undone'`); add "matching settings changed" to **setup changed**. Change the paragraph's "Generated from audit events" to "Generated from audit events (unmatched payment from the matching state)".
6. **Import job** row (Data import): kinds now include `bank_statement` and `terminal_report` (brick 11); add **Column mapping** ("The file's columns matched to our fields, remembered per bank account or terminal provider; card number columns are never offered or stored").
7. **POS terminal** row: "Terminal report lines are routed to the hotel by terminal ID."
8. **Open questions:** "Which POS terminal providers … and how (statement import vs API)?" becomes "Settled (owner, 29 Nov 2026): statement and report upload in Stage 1 (brick 11); provider APIs later: which first (Moniepoint, OPay, Paystack)." Add "Retention of bank statement lines and matches: to verify."

## Changes needed in walkthroughs (product-manager, same change as the build)
- `front-desk-morning.md` **step 9**: "Transfer ₦299,900.00 · awaiting bank match" becomes "Transfer ₦299,900.00 · Not confirmed"; *Behind the scenes:* "Kunle's next statement import matches it by its reference and confirms it (brick 11); until then Tunde can confirm it by hand." "What can go wrong": "Transfer not yet in the bank: Not confirmed until the statement import matches it, or Tunde confirms it; the guest can't check out before." Adds "Transfer recorded for the wrong amount: never matched; Chiamaka voids and re-records it while her shift is open." "Becomes tests" adds "a transfer whose reference is on the imported statement is matched and passes check-out without a manager; nobody matches their own; a matched payment can't be voided (`apps/api/src/matching/*.test.ts`, `apps/web/e2e/matching.spec.ts`)."
- `going-live.md` **step 14**, Day 1: "14 transfers waiting in the matching queue; they import the first Zenith statement together, see 11 matched automatically and accept the other 3."
- `owner-morning.md`: the exceptions step gains "Unmatched payment · Bank line not matched · Zenith ••••4471 · ₦92,000.00 from A.B. TRADING · 22 Nov · 3 days" and a set-aside line, with what tapping it opens (Cash › Matching at the hotel).
- `guest-stay.md`: the deposit by transfer shows "Matched · Zenith ••••4471" once the statement is imported.
- `00-golden-thread.md` hop 10: "Stage 1 (brick 11): the Acme transfer arrives as a bank line and stays unmatched; receiving it to the city ledger is brick 12, allocation to invoices Stage 5." Audit event `payment.matched` is defined for desk payments only.
- `docs/journeys/README.md` demo world: "Statements (brick 11): Zenith ••••4471 22–24 Nov and the Moniepoint report for 24 Nov imported by Kunle on 25 Nov at 08:30; Mrs Okafor's deposit and Mr Shittu's card deposit matched automatically; A.B. Trading ₦92,000.00 (22 Nov) unmatched over 2 days; Balogun ₦85,000.00 shared with Ikeja GRA; Calabash ₦71,050.00 card sale with no desk payment. The 25 Nov statement to upload is `apps/api/src/seed/files/zenith-4471-25-nov-2026.xlsx`."

## Changes needed in `docs/design/screen-inventory.md`, `docs/design/CHANGES.md`, help, skills and `docs/ARCHITECTURE.md` (with the build)
- **Inventory:** "Payment matching queue" → built (Stage 1 brick 11: statement and terminal report import, automatic matching, suggestions, set aside, ageing). The Stage 1 dependency row "statement import vs live matching" → decided: import.
- **CHANGES (Payment matching, #34):** the subtitle becomes "bank and terminal lines and desk payments not tied together yet"; tiles "Needs matching / For review / Matched today" become "Lines to match / Desk payments not matched / Over 2 days / Matched today"; segments added (Bank lines, Desk payments, Matched, Set aside, Imports) and an **Import statement** button; rows match lines to **desk payments**, not to bookings' balances (the "VI-2611-0455 · balance ₦183,750.00" suggestion becomes the recorded payment); **Match part** removed (no partial matches); **Mark for review** becomes **Set aside** with a reason; "Pool bar check · recorded on another terminal" becomes "Medium · amount and time · another terminal" for desk payments (POS outlets are Stage 3); the "Settlement · Moniepoint Desk 1 … less 0.5% fee" row becomes an automatic terminal settlement under Set aside; an Age column; keys "↑↓ move · ↵ match · F find · S set aside". States: the error "Payments keep arriving and are matched automatically where possible" becomes "Matching didn't load. Nothing changed. Try again."; the offline line "cash counts save on this computer" becomes "Importing and matching need a connection" (counts need one since brick 9); "Every transfer and terminal settlement is tied to a booking or bill" becomes "Every bank and terminal line is tied to a payment or set aside." **Deposits held:** "See matched today" now links here. **Shift close step 2:** Source "Matched to bank alerts" stays "Your transfer log" (the count is blind and per shift; matching is per line). New patterns for the ui-designer: the import sheet's four steps, the match sheet, Set aside, the Matching card, the folio's match states.
- **Help:** "Import a bank statement", "Match a payment by hand", "Set a line aside", "Why isn't this transfer matched?".
- **Skills:** `data-import` names `bank_statement` and `terminal_report` as the first kinds and `apps/api/src/imports/` as the path; `paystack`'s "Unmatched payments review queue" points at this queue; `design-system` gains the matching row (suggestion, confidence, age) and "unmatched payment" stays rose.
- **ARCHITECTURE:** `imports/` and `matching/`; lock order (reservation → payment → lines); `matching.run` after payments commit; match state derived, never stored on payments.

## Tests (tester, with the build)
**API** (against the test database)
- Rules (pure, `rules.ts`): reference normalisation and the 10-character minimum; name tokens without titles and suffixes; fee band rounding with decimals; unique-both-ways for rule 3; split sums; window edges (±2 days inclusive).
- Import: CSV with BOM and XLSX with numeric cells; mapping saved and re-asked on changed headers; card-like columns never stored; debits and declined skipped; row errors (bad date, 3 decimals, unknown terminal, terminal at an inaccessible hotel); duplicates within and across files (overlapping statements, two identical lines with and without a balance column); same hash warning; apply idempotent per row and resumable; undo within 24 hours, blocked by a person's match or a check-out, refused after; file purged and raw cleared.
- Matching: automatic by reference, RRN and name; never for amount differences, splits, two candidates or the importer's own payment; terminal settlements once per terminal and date; `matching.run` after an offline payment syncs; re-running adds nothing.
- Match, accept, unmatch, set aside, bring back: self rule; amounts exactly (transfers) and fee band (POS); 1–3 lines; out-of-window reason; 200-run race of two people on one line and of a run against a person; unmatch returns the check-out gate only without a person's confirmation; void refused while matched; a moved payment keeps its match; foreign-currency account matched on the foreign amount.
- Check-out: a matched transfer passes `TRANSFER_NOT_CONFIRMED` with no confirmation; unmatched again blocks it.
- Ageing: `matching.aged` on both sides past the threshold, by business date, live hotels only; threshold from settings.
- Permissions: front desk, cashier and revenue manager refused; `leakage.view` read-only; import refused in a PIN session, match allowed; shared-account visibility at both hotels, matched lines only at the payment's; candidates only from accessible hotels; organization isolation; feature switch.
- Audit events in the same transaction (a failed match writes none); exceptions `line_set_aside` and `match_undone` only where defined; `setup_changed` for settings on a live hotel.

**Web** (Vitest): preview counts and error rows; column guesses; selected-total arithmetic in the match sheet and the disabled Match with the difference; age labels.

**E2E** (`apps/web/e2e/matching.spec.ts`, desktop and phone): import the seed's `.xlsx` through Columns and preview with a skipped row; Mr Asante matched and checked out by Chiamaka with no confirmation; accept the Lumière split and undo; set aside and bring back; unmatch with a reason; self rule message; offline disables actions; All hotels shows Pick a hotel. `accessibility.spec.ts` gains the queue (each segment), the import sheet's steps, the match sheet, Set aside, Unmatch, the Matching card and the folio match states, light and dark, desktop and phone.
