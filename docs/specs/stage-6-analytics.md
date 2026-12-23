# Analytics: the group's KPIs at a glance

- **Status:** draft
- **Stage:** 6, brick 1 (group dashboards and KPIs). Depends on night audit's day closes (Stage 1 brick 13), reservation sources and OTA bookings (Stage 4 brick 5), the hotel switch.
- **Module:** Executive Analytics
- **Walkthroughs:** `owner-morning.md` (new step after Finance: Analytics); `going-live.md` (past figures step: brick 1b)
- **Screens:** Analytics (`/analytics`, replaces "Coming soon"; no design of its own: tiles, figure rows and hotel rows from Group executive home #1 `ExecHome*.dc.html`, charts in the same tokens)
- **Decisions:** 0021 (feature switches)

## Problem
The owner runs four hotels and wants to know, without opening four reports, whether rooms are filling at a good price, which hotel is pulling its weight, where the bookings come from and whether next month looks better or worse than this time last year. Today she gets one hotel's closed day at a time (Manager's flash, Leakage) and Home's month-to-date figures. Nothing shows a trend, a hotel-by-hotel comparison, the channel mix or what's on the books.

## Persona and job
- **Owner / MD (Adaeze):** a few times a week, phone or laptop: "how is the group doing against last month and last year, which hotel is behind?" 1–2 minutes.
- **GM (Tunde, Kora Victoria Island):** daily or weekly: his hotel's occupancy, ADR and RevPAR this month, and next 30 days on the books.
- **Revenue manager:** daily: channel mix (how much comes through Booking.com against the booking site) and pace, to decide rates and where to push.
- **Finance (Kunle):** monthly: revenue by department per hotel against last month, agreeing with the Manager's flash and the P&L.

## Success looks like
- The owner reads occupancy, ADR, RevPAR, TRevPAR and revenue for the group and each hotel, with the change against the comparison period, in one screen, in under 2 seconds on a mid-range phone (one request per section, ≤ 300 ms server time for year to date across 4 hotels).
- Every figure equals the Manager's flash and the Revenue report for the same hotel and dates, to the kobo (tested).
- Zero settings: 4 period presets, 2 comparisons, nothing to configure.

## User flow
1. Adaeze opens **Analytics** (All hotels selected). Default: **This month** vs **Previous period**. Header: "All hotels · December so far, to 21 Dec · vs 1–21 Nov". 1 click.
2. She reads five tiles (Occupancy, ADR, RevPAR, TRevPAR, Revenue) each with its change, then the trend chart (daily occupancy and RevPAR, this period solid, comparison dotted).
3. Below: **Hotels** (one row per hotel with the same five figures and changes), **Revenue by department**, **Revenue by channel**, **On the books** (next 30 and 90 days against the same time last year). She taps a hotel row: the hotel switch moves to that hotel and the page shows that hotel only. 1 click.
4. She picks **Year to date** and **Last year** (2 clicks): every figure compares with 1 Jan–21 Dec last year.
5. Tunde (GM, one hotel) opens Analytics: the same page for Kora Victoria Island, no Hotels section.

## Acceptance criteria

### Main path
- **Where the figures come from.** Every period figure is read from closed days only (`day_closes.figures`), per hotel, per business date, plus, from brick 1b, past figures from the old system for dates before go-live (⚑ 1). The open business date isn't in them. The header always says the end: "to 21 Dec" with the hint "Figures run to last night's audit."
- **Periods** (selected hotel's business date B; All hotels: the latest B among them):
  - **This month:** the 1st of B's month to the last closed date. Before the month's first close: last month in full, labelled "November (this month starts after tonight's audit)".
  - **Last month:** the whole previous month.
  - **Last 30 days:** the 30 business dates ending at the last closed date.
  - **Year to date:** 1 Jan of B's year to the last closed date.
  - With All hotels each hotel runs to its own last close; a hotel behind is named under the header: "Kora Abuja to 19 Dec".
- **Comparisons:** **Previous period** (This month: the same days of last month, clamped to its length, e.g. 1–21 Nov; Last month: the month before; Last 30 days: the 30 days before; Year to date: none, so Previous period is hidden and Last year is used) and **Last year** (the same calendar dates a year earlier; 29 Feb drops out) (⚑ 5).
- **KPI definitions** (sums over every hotel-day in scope first, then one division, Decimal throughout, rounded once with `toAmount`; never an average of daily ratios):
  - Room revenue = Σ room revenue of the closes (room-night charges, net of taxes and service charge, by service date, as each close froze it; see Behind the scenes).
  - Occupancy = Σ occupied ÷ Σ available × 100, 1 decimal. Available = active rooms − out of order that night (as `day_closes` and DOMAIN "Room night": OOO excluded).
  - ADR = room revenue ÷ Σ occupied. RevPAR = room revenue ÷ Σ available.
  - Revenue = Σ `revenueNet` (all departments, net of taxes and service charge, corrections included). TRevPAR = revenue ÷ Σ available.
  - Change: occupancy in points ("4.2 pts up"), money in percent and naira ("12% up · ₦1.2m more"). No comparison figures: "No figures for 1–21 Nov".
- **Trend chart:** one point per business date (Year to date: per week, Monday-based); occupancy % and RevPAR, current solid, comparison dotted, aligned by day of the period. Days without a close are gaps, not zeros. Tooltip lists both values with dates. The chart has a table alternative for screen readers.
- **Hotels** (All hotels only, every hotel in view): one row per hotel with occupancy, ADR, RevPAR, TRevPAR, revenue and each change, sorted by revenue, total row last. Selecting a row switches the hotel. One response, not paged (a group has few hotels).
- **Revenue by department:** Rooms, Food, Drinks, Laundry, Other from the closes' `revenue` lines (department labels as `DEPARTMENT_LABELS`), plus **Corrections** when not ₦0.00, so the lines add up to Revenue. Each with amount, share and change.
- **Revenue by channel** (room revenue only, ⚑ 4): by reservation source (`SOURCE_LABELS`), OTA bookings split by `channelName` ("Booking.com", "Expedia"): room nights, room revenue, ADR, share, change. Top 8 by revenue, the rest as "Other channels". Sums to room revenue.
- **On the books** (doesn't follow the period picker; always "from tonight"): for the next 30 and next 90 nights starting at the business date: room nights on the books, occupancy on the books (÷ available nights: active rooms × nights − out of order already scheduled), room revenue on the books (net, as each night was priced at booking or last change), ADR. Counts stays `confirmed` and `checked_in` (tentative left out, ⚑ 3). Against **same time last year** (⚑ 2): the books as frozen by the close of the date one year and one day earlier, for the same nights a year earlier. A bar chart of occupancy on the books per night for the next 90 nights (weekends marked).
- **Hotel switch:** one hotel = that hotel only, no Hotels section; All hotels = summed figures plus Hotels. A member with one hotel never sees All hotels.

### Organization isolation
- Two read-only procedures; every query filters by the organization from the auth context. A guessed hotel id from another organization returns not found.

### Property scoping
- A member limited to some hotels sees only those; All hotels sums only them. Hotels not live yet (no close) are left out with a line: "Kora Lekki isn't live yet." Archived hotels are left out (their closes stay in Reports).

### Permissions, limits and approvals
- New permission **`analytics.view`** ("View analytics for your hotels", ⚑ 6), group Back office. Defaults: owner, group admin, general manager, revenue manager, finance, viewer (the roles the navigation already lists). The `analytics` feature switch gates the page and the procedures (`FEATURE_OFF`). Read only: no limits, no approvals.

### Audit events
- Not relevant (read only, as Reports and Finance overview).

### Leakage exceptions
- Not relevant. Analytics shows no names. Past figures imported (⚑ 1) are audited by the import job as every import is.

### Offline behaviour
- Online only. Offline: the last loaded figures stay with "You're offline. Figures as of 07:42." and the period controls disabled.

### Business date
- See Main path: periods follow business dates and closed days, never the wall clock. On the books starts at the business date.

### Tax lines
- Every revenue figure is net of VAT, consumption tax and service charge, as the day closes hold it. A hint under Revenue says so.

### Foreign currency
- Day closes are in NGN (foreign payments posted at their NGN equivalent). Not otherwise relevant.

### Availability locking
- Not relevant (reads only).

### Empty, error and edge cases
- **New group, no closed day:** empty state with what Analytics is and when it fills: "Figures appear after the first night audit." with **Open night audit** for `night_audit.run`.
- **Comparison period empty** (before go-live, no past figures): each change reads "No figures for 1–21 Nov"; the dotted line is absent.
- **Last year for on the books before a year of history:** "Kept from 12 Dec 2026. Same time last year shows from 12 Dec 2027."
- **Zero available rooms** on a day (all out of order): the day adds 0 to the sums, so the period's figures stay right; its trend point is a gap; a period whose available sum is 0 shows "—" for occupancy, ADR, RevPAR and TRevPAR.
- **Room moves, split folios, post-audit corrections, no-shows, OTA modifications:** handled upstream by the day close (each close froze its own figures; a later correction lands in its own business date's `corrections`; a no-show penalty is revenue of the date charged; an OTA modification changes on the books live, and only future snapshots).
- **Hotel's audit days behind:** its figures stop at its own last close (named under the header).
- **Loading:** skeleton tiles, chart and rows matching the final layout. **Error:** a retry panel per section ("Couldn't load the channel mix. Try again.").
- **Phone (375px):** tiles 2 per row with Revenue full width, chart full width with 7-day labels, Hotels as cards (name, occupancy, RevPAR, revenue, change), department and channel as bar lists, period and comparison as two compact selects in a sticky bar. Works in dark mode.

## Behind the scenes
- **Day close figures, schemaVersion 2** (written by night audit from this brick; `dayCloseFiguresSchema` accepts 1 and 2):
  - `rooms.roomRevenue`: the room revenue already computed for ADR, now stored.
  - `channels`: `[{ source, channelName | null, nights, roomRevenue }]`, the day's occupied nights and room revenue by the stay's reservation source; sums to `rooms.occupied` and `rooms.roomRevenue`.
  - `onTheBooks`: `{ next30: { nights, available, roomRevenue }, next90: {…} }` for the nights after the closed date, as booked at the close.
  - A once script backfills `roomRevenue` and `channels` on version 1 closes from dated rows as each close saw them (postings and reversals with business date ≤ the close's date), so old and new agree; `onTheBooks` can't be rebuilt and stays null on old closes.
- **Past figures (⚑ 1): not in this brick; built in brick 1b (`stage-6-past-figures.md`).** The owner moved them to brick 1b, built right after this one: one table, one row per hotel per date before its go-live: available, occupied, room revenue, food and drink revenue, other revenue (NGN, net). A `past_figures` import kind in Settings › Data import (`data.import`, the hotel's company), refused for dates on or after go-live; undo within 24 hours as every import. Analytics treats a past day like a close without channels or on the books. This brick reads closes only, so the code that sums periods takes a list of daily figures from any source, ready for brick 1b to add past days.
- **Procedures** (contract in `packages/shared/src/contracts/analytics.ts`):
  - `analytics.overview({ propertyId: id | null, period: 'this_month' | 'last_month' | 'last_30_days' | 'year_to_date', compare: 'previous_period' | 'last_year' })` → `{ period: { from, to, label, hotelsBehind[] }, comparison: { from, to } | null, kpis: { occupancy, adr, revpar, trevpar, revenue } each { value, compared | null }, trend[], departments[], channels[], hotels[] | null, notes[] }`. Amounts as strings.
  - `analytics.onTheBooks({ propertyId: id | null })` → `{ from, windows: [{ nights: 30 | 90, booked, available, occupancy, roomRevenue, adr, lastYear | null }], nightly[] }`. Live read of stays and nights.
- **Home:** none. Home dropped its month figures (ADR, RevPAR, revenue) with the role Homes polish; money and room performance live in Analytics and Finance.
- **Ledger, folio postings, jobs, notifications:** none.

## Demo seed
The Kora demo must look like a real group on day one:
- **Every business date since go-live closed** at all four hotels (not only dates with activity), with checked-out stays across them so occupancy sits between 55% and 85% with weekend peaks and a different ADR per hotel (Victoria Island highest, Port Harcourt lowest), F&B and laundry revenue on most days, and a channel mix of Booking.com, Expedia, the booking site, walk-ins, corporate (Acme Energy), WhatsApp and phone. Finance's accounting check (`demo.test.ts`) must still agree after.
- **Past figures:** none in this brick. Brick 1b adds them from 1 January last year (13 months at least) to go-live, so Last year and the Year to date comparison show figures in the demo (`stage-6-past-figures.md`).
- **On the books:** confirmed reservations across the next 90 days (more in the next 2 weeks, Christmas and New Year strong, a corporate group in January), so the 30- and 90-day windows and the nightly bars are rich. Same time last year stays empty in the demo (honest: no snapshot exists).

## Tests
- API: KPI maths over hand-built closes (sums then divide, rounding once); figures equal the Manager's flash and Revenue report for the same hotel and dates; All hotels = Σ hotels; each period's dates incl. month clamping, 29 Feb, a hotel behind; scoping (a GM limited to one hotel, a viewer); feature off; another organization's hotel id; channels sum to room revenue; backfill gives a version 1 close the same channels as a fresh version 2 close; on the books counts confirmed and in-house only; past figures refused on or after go-live.
- Web e2e: owner switches period and comparison, taps a hotel row; GM sees one hotel; empty group; accessibility scan light, dark, desktop and phone (`accessibility.spec.ts` gets `/analytics`).

## UI copy
- Page title **Analytics**. Header "{All hotels | Hotel} · December so far, to 21 Dec · vs 1–21 Nov". Hint: "Figures run to last night's audit."
- Periods: **This month**, **Last month**, **Last 30 days**, **Year to date**. Compare: **Previous period**, **Last year**.
- Tiles: **Occupancy** "78.4%", **ADR** "₦92,400", **RevPAR** "₦72,440", **TRevPAR** "₦96,100", **Revenue** "₦48.2m". Changes: "4.2 pts up on Nov", "3% down on Dec 2025", "Same as Nov". Under Revenue: "Before VAT, consumption tax and service charge."
- Sections: **Hotels**, **Revenue by department**, **Revenue by channel** ("Room revenue by where the booking came from"), **On the books** ("From tonight, 21 Dec").
- On the books: "Next 30 nights · 1,412 room nights · 62% · ₦128.6m · ADR ₦91,100", "Same time last year: 54% · ₦101.2m".
- Notes: "Kora Abuja to 19 Dec", "Kora Lekki isn't live yet.", "No figures for 1–21 Nov", "Kept from 12 Dec 2026. Same time last year shows from 12 Dec 2027."
- Empty: "No figures yet. Analytics fills in after each night audit." → **Open night audit**.
- Error: "Couldn't load {section}. Try again." → **Try again**. Offline: "You're offline. Figures as of 07:42."

## Out of scope
- Restaurant and bar KPIs (covers, average check), cost KPIs (payroll %, diesel per occupied room, GOPPAR), OTA commission, budgets and variance, board pack, PDF or Excel export (later Stage 6 bricks).
- Custom date ranges, settings, configurable widgets, saved views, drill-down to records (the Hotels row switches hotel; Reports stay the place for detail).
- Pick-up (bookings made per day), forecasts, market segments beyond the reservation source.

## Decisions (owner, 22 Dec 2026)
All as recommended, except ⚑ 1: the past figures import is its own brick 1b, right after this one.
- ⚑ 1 **Past figures from the old system.** Without them every pilot's "Last year" and Year to date comparisons are blank for 12 months, and the demo can't show them. Recommendation: include the minimal daily `past_figures` import in this brick (one table, one template, no new screen). It widens the owner's scope slightly; the alternative is a small brick 1b right after, with "No figures for …" until then.
- ⚑ 2 **Same time last year for on the books.** Recommendation: freeze the next 30 and 90 nights' totals in each day close from this brick (exact, tiny); shown once a year of closes exists. Rebuilding from reservation created and cancelled times is inexact (later date or rate changes overwrite the past) and also needs a year of history, so it gains nothing.
- ⚑ 3 **Tentative reservations.** Recommendation: leave them out of on the books (they hold no rooms for sure), so the figure is what's confirmed.
- ⚑ 4 **Channels.** Recommendation: room revenue only, by reservation source, OTAs by name; WhatsApp and Instagram include bookings made by staff in the inbox and by the assistant together (no separate assistant flag exists); Phone, Email and In person stay separate rows. F&B by channel isn't meaningful.
- ⚑ 5 **Last year alignment.** Recommendation: same calendar dates (December against December), not the hotel industry's 364-day same-weekday shift; simpler to read for an owner.
- ⚑ 6 **Permission.** Recommendation: a new `analytics.view`, because the revenue manager and viewer hold neither `leakage.view` nor `pnl.view` and shouldn't get the exceptions or the P&L to see KPIs.

## Docs to change with the build
- **DOMAIN.md:** new terms **TRevPAR** (revenue net ÷ available room nights), **On the books** (confirmed and in-house room nights and room revenue for future nights, frozen per day close for the same time last year), **Channel** (reservation source, OTAs by name), **Past figures** (⚑ 1, under Data import); "ADR / RevPAR" row: period figures are sums then one division; permissions: `analytics.view` row with its default roles; Reports catalogue unchanged (Analytics is a screen, not a report); day close figures schemaVersion 2.
- **Journeys:** `owner-morning.md` new step after Finance (Analytics with All hotels, tap a hotel row, Year to date vs Last year); `going-live.md` past figures step comes with brick 1b.
- **screen-inventory.md:** Analytics row; Group executive home note that its month figures share Analytics' functions.
