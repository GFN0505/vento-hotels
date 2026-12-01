# Guest register and core reports

- **Status:** draft (built for the owner's hands-on review; open questions below)
- **Stage:** 1, brick 15 in [stage-1-plan.md](stage-1-plan.md). Reads what earlier bricks recorded: night audit's day closes (13), folios, payments and Deposits held (10), cashier shifts (9, 13), the city ledger (12), no-shows, cancellations, penalties and discounts (4–6), registrations (8) and groups (14). Brick 16 (owner's daily report, leakage view) follows and reuses the same reads.
- **Module:** Executive Analytics (reports), reading Reservations & Front Desk and Finance data.
- **Walkthroughs:** `night-audit.md` steps 12–13 (reports after the close), `owner-morning.md` (the manager's flash), `front-desk-morning.md` (arrivals list and the guest register on request).
- **Screens:** Report viewer template (#35: `RepCatalogue`, `RepFlash`, `RepRegister`, their phone, loading, empty, error and offline states).
- **Decisions:** none new. Reads decision 0036 (the day close is the frozen record of a closed day) and decision 0031 (ID numbers are encrypted and masked everywhere).

## Problem
Kora Victoria Island's GM wants yesterday's occupancy, ADR and revenue by 8 a.m.; finance wants revenue and taxes for the month, deposits held and who owes on the city ledger; the front desk needs a printed arrivals list and, when the police or immigration ask, the guest register with its foreign nationals. Today each of these means opening several pages and copying numbers. The guest register is the most sensitive: it lists guests' nationalities and ID details, and a copy that leaves the hotel must be traceable.

## Persona and job
- **GM / owner** (Tunde, Adaeze; laptop or phone, every morning): the manager's flash for the last closed day, discounts given and no-shows this month.
- **Finance** (Kunle; laptop, daily and month end): revenue by department and payment method, the tax summary, deposits held, city ledger ageing, cashier shifts.
- **Front desk** (Chiamaka; front desk PC, several times a day): arrivals, departures and in-house lists to print; the guest register when the authorities ask.

## Success looks like
- Any report in two clicks from the menu (Reports → report), each in the same layout: title, hotel and owning company, filters, key figures, table(s), footer with where the figures come from.
- Figures for a closed day are the day close's, to the kobo, before and after any later correction (corrections land on later dates).
- Every guest register print or download writes an audit event with the person, device, date, filter, row count and a reason. No register leaves Vento without one (tests).
- Print (or save as PDF) and download for Excel from every report.

## User flow
1. **Reports** in the sidebar (Front office; anyone who can read at least one report). The catalogue lists the reports this person can open, grouped *Front office* (Arrivals, Departures, In house, Guest register), *Money* (Manager's flash, Revenue by department and payment method, Tax summary, Deposits held, City ledger ageing, Cashier shifts) and *Control* (No-shows and cancellations, Discounts). With All hotels chosen the catalogue still shows; a report asks to pick a hotel (the shared Pick a hotel panel).
2. **Manager's flash** (click 2): opens on the last closed business date (30 Nov 2026 at Kora Victoria Island). Figures: occupancy (rooms sold of available, with the month's), ADR, RevPAR, revenue before taxes. Table: room revenue, food, drinks, other, total revenue, taxes and service charge, payments received, refunds; columns **day** and **month to date** (the closes from the 1st). Footer "Revenue excludes service charge and taxes · From night audit's close of 30 Nov 2026, closed 01:01 by Ibrahim Musa". The date picker goes back through closed dates; the open business date says "1 Dec 2026 is still open. Its flash is ready after night audit." with **See 30 Nov**.
3. **Guest register**: the in-house night of the business date (or an earlier night). Figures: guests registered (in n rooms), foreign nationals (n nationalities), ECOWAS (visa not required), missing details. **Foreign nationals only** toggles the filter. Table: room, guest, nationality, ID (type and masked number), visa or permit (type and valid until, or "ECOWAS · not required"), arrived from, next destination, stay. A stay in house with no registration shows "Not registered" in rose. **Print** and **Excel** first ask "Why are you exporting the register?" (e.g. "Police request, Officer Bello, Bar Beach division"); the export happens only after the server has recorded it.
4. **Other reports** work the same way: pick a date (arrivals, departures, in house) or a period (revenue, tax, no-shows, discounts, shifts; up to 92 days, default the last 30 days), or nothing (deposits held and city ledger ageing are as of now).
5. **Print** opens an A4 print of exactly what's on screen (the browser's Save as PDF gives the PDF); **Excel** downloads a CSV that Excel opens (amounts as plain numbers, dates as YYYY-MM-DD).

## The reports
| Report | Reads | Date | Who can open it |
|---|---|---|---|
| Manager's flash | day closes | a closed business date; month to date | `leakage.view` |
| Arrivals | stays arriving on the date, with status, room, nights, adults, company, rate plan, deposit received | any date (default business date) | reservation readers |
| Departures | stays due out on the date (checked in or out), with balance | any date | reservation readers |
| In house | stays in house that night (checked in on or before it and not checked out by it), with balance | business date or earlier | reservation readers |
| Guest register | registrations of the in-house stays that night | business date or earlier | `guest_register.export` (new) |
| Revenue by department and payment method | day closes in the period: revenue before taxes by department; payments and refunds by method | period of closed dates | `leakage.view` |
| Tax summary | day closes in the period: each tax and service charge by rate, base and amount | period of closed dates | `leakage.view` |
| No-shows and cancellations | stays ended as no-show or cancelled in the period, with reason, penalty and whether it was charged or waived (by whom) | period | `leakage.view` or `rates.edit` |
| Discounts | `stay.discount_applied` audit events in the period: stay, plan, %, amount below the plan price, reason, by, approved by; and a by-staff table | period | `leakage.view` |
| Cashier shifts | shifts opened in the period: drawer, cashier, opened, closed, takings by method, float, difference, closed for someone else (by whom, why) | period | `leakage.view` (every shift) or `cashier_shift.operate` (own shifts) |
| Deposits held | Deposits held's list, whole (brick 10) | now | folio readers |
| City ledger ageing | corporate accounts owing at the hotel, by age 0–30, 31–60, 61–90, 90+ and past terms | now | city ledger readers |

Room status and discrepancy (Stage 2), Exceptions (brick 16's leakage view), POS sales and voids (Stage 3) and Stock and variance (Stage 3) join the catalogue with their bricks.

## Acceptance criteria

### Main path
- Given Kora VI closed 30 Nov, when Tunde opens the manager's flash, then it shows 30 Nov's day close figures and the month-to-date sums of the closes from 1 Nov; occupancy, ADR and RevPAR are the day close's for the day and recomputed from the summed rooms and room-night revenue for the month.
- Given 1 Dec is open, when anyone picks it on the flash, revenue or tax report, then the report says which dates are still open or have no close (before go-live), and the figures cover closed dates only.
- Given 3 guests in house at Kora VI tonight, when Chiamaka opens the guest register, then it lists each registered guest with masked ID and visa numbers and the counts; "Foreign nationals only" leaves the non-Nigerians.
- Given Chiamaka clicks Print on the register, when she types a reason (3 characters or more) and confirms, then `reports.exportRegister` records `guest_register.exported` and only then prints; without a reason nothing is exported.
- Each report's table is complete (not paged) up to 2,000 rows; beyond that the report says "Showing the first 2,000 rows. Narrow the dates." (A report is a document to print, so it isn't paged like a list; its size is bounded by the hotel's rooms and the 92-day period.)

### Organization isolation
- Every read filters by the organization from the auth context; a hotel, shift or date from another group answers "We couldn't find that hotel" (tests).

### Property scoping
- Every report takes one hotel and checks it is within the member's access (`requireListableHotel`-style read; archived hotels stay readable). A member limited to Lekki can't read Victoria Island's reports (tests). With All hotels, the web asks to pick a hotel; the server always needs one.

### Permissions, limits and approvals
- Per report as in the table above, checked on the server (`REPORTS` in `@vento/shared` lists each report's readers; the web hides what the person can't open).
- New permission **`guest_register.export`** ("View and export the guest register"): front desk ✓, GM ✓, owner and group admin ✓. Works in a PIN session. The export needs a reason (3+ characters) and a connection. No limit, no approval.
- Cashier shifts: without `leakage.view`, only the reader's own shifts.

### Audit events
- `guest_register.exported` per print or download: hotel, business date, the night exported, foreign-only or all, format (`print` or `csv`), rows, foreign rows, reason, device. Masked data only.
- Other reports' views, prints and downloads aren't audited (they hold no ID data); the night audit summary keeps its own `day_close.printed`.

### Leakage exceptions
- None new. The register export is in the audit log, not the owner's report (open question 2). The discounts and no-shows reports list the exceptions the owner's report already names (brick 16 reads the same events).

### Offline behaviour
- Reports need a connection. Offline, a report already loaded keeps showing with "Offline since 17:32. Showing the report as loaded at 17:32." and Print and Excel still work for ordinary reports; the register's export is blocked offline ("Exporting the register needs a connection so it can be recorded.").

### Business date
- Day and period controls are business dates. The flash, revenue and tax reports read only day closes (frozen, decision 0036); the other reports read dated, append-only rows (stays' check-in and check-out business dates, penalties, audit events, shifts) and so give the same answer for a past date every time.

### Tax lines
- The tax summary sums the day closes' tax lines by tax and rate (base and amount). The flash's "taxes and service charge" line is their total. Revenue is before taxes, as in the day close.

### Foreign currency
- All amounts are naira as posted (payments in naira applied; foreign cash appears in the day close as tendered by currency, shown on the revenue report under payments).

### Availability locking
- Not relevant (reads only).

### Empty, error and edge cases
- No close in the period: "No day close for 1–30 Nov 2026 at Kora Lekki. Figures come from night audit; run it to close a day." Nothing for a date: "Nothing for 1 Jan 2026 at Kora Lekki." with **Change date**. Error: "Couldn't build the report. Nothing changed. Try again."
- Period longer than 92 days or to before from: refused with the field message. In-house and register for a future date: refused ("Tonight is the latest night the register can show.").
- Archived hotel: reports stay readable.

## Behind the scenes
- **Folio postings / night audit / ledger:** nothing posted. The flash, revenue and tax reports are sums of `day_closes.figures` (schema version 1).
- **Jobs / notifications:** none. Brick 16 sends the owner's report.
- **Code:** `apps/api/src/reports/` (one file per report family, `access.ts` for the hotel and readers, `register.ts` with the export, `service.ts` dispatching); contract `packages/shared/src/contracts/reports.ts` with one generic report view (figures, tables with typed columns, notes, source), `packages/shared/src/reports.ts` (catalogue and readers). Web: `routes/_app/reports/`, `components/reports/` (catalogue, viewer, table, print, CSV, register export dialog).

## UI copy
- Catalogue: "Reports" · groups "Front office", "Money", "Control" · each card the report's name and one line ("Yesterday's rooms, revenue and cash after night audit").
- Register export: title "Export the guest register" · "Recorded with your name, the device and the night exported. ID numbers stay masked." · label "Why are you exporting it?" · placeholder "e.g. Police request, Bar Beach division" · buttons "Print register" / "Download register" · toast "Register exported · recorded".
- Footers: "From night audit's close of 30 Nov 2026 · closed 01:01 by Ibrahim Musa" · "Live: as of 1 Dec 2026 10:42" · "ID numbers are masked in screens and exports (NDPA 2023)."
- Errors: "Pick a period of 92 days or less." · "Exporting the register needs a connection so it can be recorded." · "Couldn't build the report. Nothing changed. Try again."

## Out of scope
- Budget and last-year columns on the flash (budgets come with Finance in Stage 5; last year once a year of day closes exists, Stage 6 analytics), diesel per occupied room (Stage 3 stores).
- An unmasked register (open question 1), emailing or scheduling reports, a native .xlsx file (Excel opens the CSV), group-wide (All hotels) totals, drill-down from a figure (Stage 6, #35 "KPI drill-down").

## Open questions
1. **Do the authorities need full passport and ID numbers in the register?** The design says "Unmasked copies need an owner and are logged." Recommendation: keep exports masked in Stage 1; if a hotel's police or immigration contact insists on full numbers, add an owner-only unmasked print with a reason (as the ID reveal does today) in a small follow-up brick. To confirm with the lawyer (hotel guest register rules in Lagos and the NDPA 2023).
2. **Should every register export appear on the owner's daily report?** Recommendation: no, it stays in the audit log (it's routine when the police visit), unless an unmasked copy is added later, which would be an exception.
3. **Who can see the register?** Built as front desk, GM, owner and group admin (`guest_register.export`). Recommendation: keep finance out (they don't need guests' nationalities and IDs).
