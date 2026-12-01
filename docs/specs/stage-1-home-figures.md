# Home figures (front desk, GM, owner's group)

- **Status:** built (Stage 1 close-out, after the journey tests brick; owner decided 1 Dec 2026)
- **Stage:** 1, the small brick in [stage-1-plan.md](stage-1-plan.md) "Stage 1 close-out" › "Pending, by plan" › "World-class role homes". It is step 1 of the build order in [research/role-homes.md](../research/role-homes.md) §6.
- **Module:** Executive Analytics (Home), reading Reservations & Front Desk, Night audit, Approvals, Cash and the owner's report.
- **Walkthroughs:** `front-desk-morning.md` step 3 ("Read the day"), `owner-morning.md` (opens Vento to the group).
- **Screens:** GMHome (#1) and ExecHome's "Exceptions yesterday" strip. The figures reuse Home's tiles. Nothing new is designed.
- **Decisions:** none new.

## Problem
Home shows placeholder tiles ("Arrives with Front desk") for front desk and the GM. A pilot hotel would open Vento every morning on placeholders, though the data behind them has existed since bricks 8–16.

## What each role sees
Each figure says what it's based on (the business date, or live "as of 17:50"), and each one opens the screen it comes from.

| Role | Figures (one hotel) | Opens |
|---|---|---|
| Front desk | **Arrivals** (n · "12 checked in · 26 to come"), **Departures** ("19 checked out · 12 due"), **In house** (rooms · guests), **Rooms left tonight** (sellable, as Room & rate counts them), **Your shift** (open with its drawer, open at another hotel, or "Not open") | Front desk tabs, Tape chart, Cash |
| GM, owner, group admin, viewer (one hotel) | **Arrivals**, **Departures**, **Occupancy tonight** ("101 of 120 rooms"), **Night audit** (last closed business date, who closed it, or "Not run yet"), **Approvals waiting**, **Exceptions yesterday** (count on the last closed day; only for people with *View leakage*) | Front desk, Tape chart, Night audit, Approvals, Leakage |
| Owner, group admin (All hotels) | **Occupancy tonight** across the group ("280 of 382 rooms · month 72.0%"), **ADR** and **RevPAR** on the last closed day with the month to date, **Revenue this month** before taxes with the last closed day's; then the **Exceptions yesterday** strip: one cell per exception type with its count and naira total. Every hotel the person can see, each on its own last closed day | Tape chart, Reports, Leakage |

ADR, RevPAR and revenue come only from closed days (night audit's frozen day closes, decision 0036), added up across hotels as the Manager's flash adds them: occupancy and RevPAR over rooms available, ADR over rooms sold, revenue before taxes and service charge. The month runs from the 1st to each hotel's last closed day. Nothing is estimated for a day still open; before any close the tiles say "Not yet". Added at the owner's request on 1 Dec 2026 (the group tiles were still placeholders).

Occupancy tonight is rooms sold tonight (the room-type inventory) over the rooms that can be sold tonight (active rooms, less those out of order). Rooms left tonight is the same count Room & rate shows. They're never below 0, and the overbooking allowance isn't counted in either.

## Endpoints (read-only, no new tables)
- `home.desk({ propertyId })` is for front desk. It needs reservation read. The shift part is null without *Operate a cashier shift*.
- `home.hotel({ propertyId })` is for the GM, and for the owner, group admin and viewer on one hotel. It needs reservation read. Night audit is null without night-audit read, and exceptions are null without *View leakage*.
- `home.group()` is the owner's group view: the figures and the strip. It needs *View leakage* (the owner's report shows the same money) and reads every hotel in the person's access (the hotel switch's All hotels), four at a time.

All three are scoped by organization from the session and by the person's hotels. The hotel switch decides which one Home calls. They reuse `frontDeskList`, the inventory readers (`capacityOf`, `bookedFor`), the night-audit run and last close, `countWaiting`, `myOpenShift`, `buildOwnerReport` and the Manager's flash sums (`closesIn`, `sumCloses`). Nothing is a list long enough to page: the strip holds at most one row per exception type. Each answer carries `asOf`, and Home keeps the last copy on the device (`saved-data.ts`), so it opens through a power cut under the offline banner. The copy holds counts only, never names.

## States
- **Loading:** tiles keep their shape with a pulse.
- **Error:** "We couldn't load today's figures." with Try again. The rest of Home still works.
- **No hotel closed yet:** Night audit shows "Not run yet". The exceptions tile and strip say "No day closed yet".
- **No exceptions:** the strip says "No exceptions on the last closed day."
- **Offline:** the last copy, with "as of" its time.

## Acceptance
- Signed in as Chiamaka (front desk, Kora Victoria Island), Home shows real Arrivals, Departures, In house, Rooms left tonight and Your shift. Each opens its screen.
- Signed in as Tunde (GM), Home shows occupancy tonight, the last night audit with its business date, approvals waiting and exceptions yesterday. Each opens its screen.
- Adaeze (owner) on All hotels sees occupancy tonight, ADR, RevPAR and revenue this month from the closed days, then the Exceptions yesterday strip with counts and naira totals. Opening one hotel shows the GM figures for that hotel.
- A person limited to some hotels can't read another hotel's summary (tested), and another organization's hotel is never found (tested).
- No new table, setting or customisable widget.

## Out of scope (post go-live, from customer requests)
A live "revenue today" before the day closes, revenue against budget, comparisons ("vs budget", "vs last year"), the needs-attention list from live data, housekeeping/maintenance/discrepancy figures (Stage 2's last brick), the finance and other roles' homes, charts, customisable widgets, and the full world-class Home pass (near the end).
