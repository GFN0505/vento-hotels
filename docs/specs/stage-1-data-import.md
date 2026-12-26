# Data import

- **Status:** built (Stage 1 brick 17; the owner answered the three open questions on 1 Dec 2026, each as recommended)
- **Stage:** 1, brick 17 in [stage-1-plan.md](stage-1-plan.md), the last Stage 1 brick. Reuses brick 11's import job lifecycle (`apps/api/src/imports/`: the file reader, `import_jobs`/`import_rows`, the 24-hour undo window and the daily file purge) and every service before it: rooms (brick 1), bookings and the inventory lock (brick 3), corporate accounts and city ledger opening balances (brick 12).
- **Module:** Platform (onboarding), writing Reservations & Front Desk, Guests & Sales and Finance data.
- **Walkthroughs:** `going-live.md` steps 3 (rooms from a file), 5–9 and 12, "What can go wrong".
- **Screens:** Data import (#23: `ImportPick`, `ImportValidate`, `ImportDone`, `ImportUndo`, `ImportStates` with its loading, empty, error and offline states, and their phone and dark versions). Duplicates (#41) as far as an import needs them: the import shows which rows match a guest already in Vento and why; merging two profiles stays with the guest list in Stage 4.
- **Decisions:** none new. Follows decision 0036 (opening balances are as of the start of the first business date and are the first day close's brought forward).

## Problem
Kora Victoria Island goes live with 120 rooms, about 3,400 guests, 18 companies, 418 future bookings with ₦24.8M of deposits and ₦5.9M of company debts on its old system and in Excel. Typing that in takes weeks and gets things wrong; a careless bulk load double-books rooms, loses deposits or counts a company's debt twice. Tunde and Mrs Okafor need to move it in an afternoon, see every problem before anything changes, and take it back if the file was wrong.

## Persona and job
- **GM** (Tunde; laptop, a few times in go-live week): rooms, guests, companies, future reservations.
- **Owner or finance** (Mrs Okafor, Kunle; laptop): city ledger opening balances, and company credit limits.
- Once per hotel at go-live, then a top-up of bookings taken since; rarely after.

## Success looks like
- Template download to preview in under 3 minutes for a 3,000-row file (journey metric).
- Nothing changes until the person presses Import; every problem names its row and column in plain words; a fixed file re-uploads without creating anything twice.
- Zero overbooked dates and zero double-counted balances at go-live: imports go through the same services and locks as the screens.
- Anything an import created can be taken back for 24 hours, except what someone has since used, which is kept and listed.

## Kinds
One import per kind, each from our own template (CSV, or the first sheet of an `.xlsx`). Headers are matched by name, ignoring case, spaces and punctuation; extra columns are ignored, a missing required column refuses the file. Dates: `25/11/2026` (day first), `2026-11-25`, `25-Nov-2026` or an Excel date cell. Money: `125000`, `125,000.00` or `₦125,000.00`; more than 2 decimals is an error. Room types and rate plans come from the hotel's setup by **code** (`EXK`, `BB-FLEX`); companies by account number (`CL-0042`) or exact name.

| Kind | Scope | Columns (required in bold) | Already in Vento (skipped, never changed) | Applied through | Permission (with Import data) |
|---|---|---|---|---|---|
| Rooms | the hotel | **Room number**, **Room type code**, **Floor**, Features (`;`-separated), Accessible (yes/no) | the room number exists at the hotel | the room builder's batch insert (`createTypesAndRooms`) | `rooms.setup` |
| Guests | the group | Title, **First name**, **Last name**, Phone, Email (one of the two), Nationality (ISO code; empty is Not given, asked at check-in) | same phone or email as a guest in Vento or an earlier row | the booking service's guest insert | `reservation.manage` |
| Companies | the group | **Name**, TIN, RC number, Billing address, Contact name, Contact phone, Billing email, **Pays for** (room nights, everything, nothing), Credit limit, Payment terms (days, default 30) | same name or TIN | `corporate.create`'s insert and number counter, then `corporate.setCredit`'s rules (credit needs a TIN) | `corporate.manage`; `corporate.credit` when a row has a credit limit |
| Future reservations | the hotel | **Booking reference** (the old system's), **First name**, **Last name**, Phone, Email, **Arrival**, **Departure**, **Room type code**, **Rate plan code**, Adults (default 1), Children, Rate per night, Company, Deposit, Deposit date, Deposit method, Deposit reference, Notes | the booking reference was imported at the hotel | `bookInTx` (inventory lock per type and night, the plan's price, restrictions, corporate guarantee), then a deposit on Folio A | `reservation.manage`, and `stay.rate_override` within its limit for a lower rate |
| City ledger opening balances | the hotel's company | **Company**, **Hotel** (required since 15 Dec 2026: a hotel of the company, in the importer's access, by its name in Vento), **Old invoice number**, **Invoice date**, **Amount outstanding** (not the invoice total; NGN) | the company already has that old invoice number | `cityLedger.addOpeningBalance` (kind `opening`, old number and date kept) | `corporate.credit` |
| Past figures (Stage 6 brick 1b, `stage-6-past-figures.md`) | the hotel | **Date** (before go-live), **Rooms available**, **Rooms occupied**, **Room revenue**, Food and drink revenue, Other revenue (NGN, net; empty is ₦0.00) | the date already has past figures (undo that import to replace it) | an insert into `past_figures` with the job id | none beyond Import data; behind the Analytics switch |

**Import data** (`data.import`) is a new permission: owner, group admin, GM and finance by default. Every import also needs the kind's own permission, a personal sign-in and a connection. Room types, rate plans, corporate plan links, stock, employees and ledger balances aren't imported in Stage 1 (see Out of scope and Open questions).

### Future reservations, row by row
- Arrival on or after the business date, departure after arrival, at most 60 nights.
- The plan prices the stay as the desk would. **Rate per night**, when given, is the old system's agreed room price: equal to the plan's, nothing changes; lower, it's a rate override within the importer's limit (reason "Rate from the old system", shown in the owner's report like any discount once the hotel is live); higher, or over the limit, the row has a problem ("Row 12: ₦160,000.00 is above BB-FLEX's ₦150,000.00 for Deluxe King. Use a plan at that price.").
- A restriction the plan has (minimum stay, closed to arrival) doesn't stop an import: the booking already exists on the old system. It is booked with the override reason "Booked on the old system" and audited like any restriction override.
- **Company** links the booking to the account (guarantee Company when it has credit, routing from its Pays for). The plan must be one the company may book.
- **Availability:** the preview counts the file's rooms per type and night on top of what is booked and marks rows that don't fit as problems ("Row 147 · Junior Suite is full on 4 Dec 2026 (8 of 8)"). At import each row books under the inventory lock; a row that no longer fits (the desk sold the room meanwhile) is a **conflict**: not imported, listed with type and date, the rest continue. Never over the overbooking limit, never moved to another type, never given a room number (rooms are assigned on the tape chart).
- **Guest:** an existing profile with the same phone or email is used; otherwise a new one.
- **Deposit:** what the guest already paid on the old system, in naira. Posted as a payment of method **Brought forward** on Folio A, on the hotel's business date at import, with the original date, method and reference kept; no cashier shift, no matching (the money was received and banked before Vento). It shows in Deposits held and on the folio as "Deposit brought forward · Transfer · ref FT2611…". Refused once the hotel is live ("Kora Victoria Island is live. Take deposits at the desk."), so a deposit never enters the books without a shift after go-live.

## User flow
1. Settings › **Data import** at Kora Victoria Island (click 1). On All hotels the page asks to pick a hotel first. The page lists the kinds in the order to import them, each with **Template (.xlsx)** and **Template (.csv)**, and Recent imports at this hotel.
2. Choose **Future reservations** (click 2), then the file (click 3). The file is read and checked: rows read, ready, already in Vento, problems; the first 10 rows as they will be created; every problem with row, column, value and what to do. **Download problems** gives the rows with an `errors` column to fix in Excel.
3. Fix and choose the file again, or turn on **Skip rows with problems** (logged with their row numbers). **Import 417 reservations** (click 4). The page shows progress and the result: created, already in Vento, skipped, conflicts, deposits brought forward and the dates covered, with **Open tape chart**.
4. **Undo** is offered for 24 hours on the result and in Recent imports. The dialog says what will be removed and what is kept because someone has used it since; a reason is required.

## Acceptance criteria

### Main path
- Given Tunde (GM) at Kora Victoria Island with the rooms template filled with 3 rows, when he uploads it, then the preview shows 3 ready, and Import creates rooms 701–703 with their types and floors.
- Given a guests file with a row whose phone matches Ngozi Okafor's profile, when previewed, then that row is "Already in Vento: Ngozi Okafor (same phone)" and isn't created; a row with only the same name is created and listed under "Check: same name as a guest in Vento".
- Given a reservations file whose row 3 needs a Junior Suite on a night with none left, when previewed, then row 3 is a problem naming the type and date; with Skip on, Import creates the others and their deposits, and Deposits held lists them with "Brought forward".
- Given an opening balances file with Acme's two old invoices, when imported by Mrs Okafor, then Acme's ageing shows them by their original dates, and a second upload of the same file creates nothing ("already in Vento").
- Uploading the same file twice: the second says "This file was imported on 14 Nov 2026 by Tunde Bello" and every row is already in Vento.
- Pressing Import twice, or retrying after a timeout, imports each row once (idempotent on the job and row).

### Organization isolation
- Jobs, rows and templates are read and written in the member's organization only; another organization's job id is "We couldn't find that import". The organization, hotel and company come from the job and the signed-in member, never from a column.

### Property scoping
- A job belongs to the hotel it was started at; a member without access to it can't see, apply or undo it. Rooms and reservations are created at that hotel only; opening balances for the company that owns it. Guests and companies are group-wide (one profile, one account) as on the screens. A room type or rate plan code of another hotel is "no such code here".

### Permissions, limits and approvals
- `data.import` and the kind's permission, both checked on the server for upload, import and undo; a personal sign-in (not a PIN session); a connection. Over the rate override limit a row is a problem (no approvals during an import). Undo needs a reason.

### Audit events
- `data_import.uploaded` (kind, file hash, rows), `data_import.applied` (kind, counts, skipped row numbers, conflicts), `data_import.undone` (reason, removed and kept counts), each with the hotel and business date. Every record created writes the event its service writes (`room.created`, `guest.created`, `corporate_account.created` and `credit_changed`, `reservation.created`, `payment.taken`, `city_ledger.opening_balance_added`), carrying `importJobId`. Undo writes `room.deleted`, `guest.deleted`, `corporate_account.archived`, `reservation.cancelled`, `payment.reversed` and `invoice.voided` with the reason.

### Leakage exceptions
- Before go-live none (the owner's report reads live hotels only). After go-live a lower rate in a reservations import is a discount exception and a credit limit is a setup change, as on the screens.

### Offline behaviour
- Imports need a connection: offline, the page shows the offline banner and the upload is disabled ("Imports need a connection to check rows against your rooms and rates."). Nothing is queued.

### Business date
- Deposits post on the hotel's business date at import (before go-live the calendar date, decision 0036), so the first night audit's day close brings them forward; reservations are booked on it. Opening invoices keep their own date for ageing.

### Tax lines
- Reservations are priced with the hotel's tax rules as at the desk. Opening invoices have no tax lines (taxed on the old system). Deposits are payments: no tax.

### Foreign currency
- Deposits and opening balances are in naira only in Stage 1; a row in another currency is a problem ("Enter naira amounts. Foreign deposits are entered at the desk.").

### Availability locking
- Each reservation books through `bookInTx` in a savepoint of its batch's transaction, under the room type and night lock: a desk booking taking the last room during an import wins or loses under the same lock; the import never exceeds the overbooking limit (tested).

### Empty, error and edge cases
- Wrong file type, empty file, over 5 MB or 5,000 rows, a missing required column: the file is refused with what to do. Duplicate keys within the file: the later row is a problem. Archived room type, plan or company: a problem. A hotel being closed by night audit: arrivals on the business date wait for the audit as at the desk.
- Undo after 24 hours: "Imports can be undone for 24 hours." An undone import can't be imported again; upload the file again.

## Behind the scenes
- **Lifecycle:** `uploaded → previewed → applied → undone` on `import_jobs`; rows on `import_rows` (`valid`, `invalid`, `duplicate`, `skipped`, `applied`, `conflict`, `undone`) with what each created (`created`). Upload reads and checks the file in the request (5,000 rows at most). Import runs in the request in batches of 200 rows (50 for reservations, so the desk waits less on the inventory locks), one transaction each, with the job row locked and the hotel read afresh (a long import that crosses a night audit posts each batch's deposits on that batch's business date): rows already applied are skipped, so a retry resumes; the job becomes `applied` after the last batch. A row whose service refuses it, or that fails in any other way, is a conflict and the rest go on; only a lost database connection fails the batch. A deposit above the stay's quoted total is refused. Progress is on the job and the page polls it.
- **Undo** (one transaction): each created record is removed only if nothing has used it since, otherwise kept and listed: a room with no history and not edited since is deleted; a guest not edited since and with no stay is deleted; (NDPA: no reason to keep their data); a company with no booking, invoice or change since is archived; a reservation still confirmed and unchanged, with no payment but its deposit and no room assigned, has its deposit reversed and is cancelled without penalty, its nights released (the guest profile it added stays, since the cancelled booking names them, and its Folio A stays open at ₦0.00); an opening invoice with no receipt applied is voided. Nothing is deleted from the money tables.
- **Folio postings:** a deposit is a payment posting on Folio A ("Deposit brought forward"), reversed by an opposite posting on undo.
- **Night audit:** imported deposits and opening invoices are part of the first close's brought forward when imported before go-live (decision 0036).
- **Files (NDPA):** in the private bucket under `imports/{organizationId}/{jobId}`; the file and the rows' cells are purged after the undo window by the existing daily job; logs carry job ids and row numbers, never cells.
- **Jobs and notifications:** none new. No ARI push (no channel manager until Stage 4).

## UI copy
- Page: "Data import" · "Kora Victoria Island · bring records from your old system or spreadsheets". Order hint: "Start with rooms, then guests and companies, then future reservations and opening balances. Each import can be undone for 24 hours."
- Preview: "Import future reservations" · "future-reservations.xlsx · 420 rows". Tiles: Rows read, Ready, Already in Vento, Problems. Button "Import 417 reservations"; toggle "Skip rows with problems"; "Download problems".
- Result: "417 reservations created" · "future-reservations.xlsx · by Tunde Bello · 14 Nov 15:02" · summary tiles (Reservations created, Room nights added, Deposits brought forward) · "Undo · 23 h 54 min left" · **Undo this import** · **Open tape chart** · **Import another file**.
- Undo dialog: "Undo this import?" · Removed / "Kept, used since" (and Deposits reversed or Opening balances voided) · "Kept because someone used them" · "Reason (required)" · "Undo 417 reservations". Toast: "Import undone. 417 reservations removed, 1 kept."
- Errors: "Upload a CSV or Excel (.xlsx) file." · "This file has no Arrival column. Use the template." · "Row 58: room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?"

## Out of scope
- Mapping another system's export (Opera, eZee, Hotelogix) and a column mapping step: Owner decision 1.
- Rate plans and room types: set up by hand (Owner decision 2). Corporate plan links: Settings › Companies.
- Merging duplicate guest profiles (#41's merge): Stage 4 with the guest list.
- In-house guests on go-live morning: booked as arrivals of the go-live day and checked in at the desk.
- Stock, employees and ledger opening balances: with their modules (Stages 3, 5, 6).
- pg-boss for imports: 5,000 rows apply in the request; a job comes when files grow.

## Owner decisions
Answered by the owner on 1 Dec 2026, each as recommended. The build already follows them.
1. **First legacy PMS format:** our Excel/CSV templates only in Stage 1. A PMS format comes later as a mapper that turns its export into our template rows, once a pilot hotel sends a real file.
2. **Rate plan import:** rate plans aren't imported; they're set up by hand with the plan builder (under 10 minutes, and it gets prices, taxes, deposits and cancellation right). The reservations import refers to plans by code. This settles the rate plans spec's Open question 17 the other way.
3. **Opening balances as-of date:** the go-live business date (decision 0036). Import before the first night audit; deposits post on the business date at import and the first close brings them forward; after go-live, deposits are refused (taken at the desk) while opening invoices can still be added.

## Open questions
None.
