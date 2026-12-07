# Stage 2 brick 12: Power and diesel log

Plan row 12 in `stage-2-plan.md`, ⚑ 2 as recommended. Design: #13 `MaintPower` (Assets & power tab of the maintenance board). Owner: backend, with frontend.

## Story
As the maintenance technician or GM of a hotel, I log each business day's grid hours, generator hours, solar kWh and the diesel added and used, so the GM sees what power costs per occupied room against a target and how many days of diesel are left.

## Scope
- **Generators** (minimal asset, ⚑ 2): name (e.g. "Generator 1 · 500 kVA diesel") and tank size in litres, per hotel. Add, rename, change tank size, archive. Nothing else: no meters, services, preventive schedule or other assets (after go-live / Stage 5).
- **One reading per hotel per business date** (`power_log_days`): grid hours, generator hours (total across generators), solar kWh, diesel used (L), diesel added (L), tank dip (L, optional, the measured level at the end of the day), note. All 0 or more; hours at most 24 per kind (generator hours at most 24 × active generators). When diesel is added: price per litre (₦, `numeric(14,2)`, currency NGN) and supplier (optional text). Saving again for the same date replaces the reading (audited with before and after). Dates: the hotel's current business date and up to 6 business days back; never a future date.
- **Cost of a day** = diesel used × the price per litre of the latest delivery on or before that date (decimal helpers, rounded once). No delivery yet: cost shows "–".
- **Per occupied room** = day cost ÷ occupied rooms from night audit's day close for that date. No day close yet: "– at night audit". MTD figure = MTD cost ÷ MTD occupied rooms (closed days only).
- **Target per occupied room** (₦, per hotel, optional): set by the GM or owner on the tab, audited. Above target shows in the warning colour, never red-alert.
- **Tiles** (design): Diesel per occupied room MTD vs target; Diesel used · 7 days (L and ₦); Grid supply h/day over 7 days vs the 7 before; Tank level = latest dip ÷ sum of active generators' tanks, with "about N days" from the 7-day average use. No dip or no generators: the tile says what's missing.
- **Header line:** "19–25 Nov 2026 · diesel at ₦1,150.00 per litre (last delivery)".
- **Grid:** the last 7 business dates, newest last as in the design; today's row says "To now" until saved; a delivery line under the grid for each delivery in the window ("Delivery 22 Nov: 4,000 L from {supplier} · ₦4,600,000.00 · logged by Sani B.").
- **Log today's readings** (button, and a row's Edit): a sheet with the fields above, date picker limited to the editable window. Online only on desktop; on phones through the outbox like Report a fault (idempotent client key, kind `powerLog.save`, "Power log" in KIND_NAMES), since the plant room often has no signal. The latest write per date wins (review fixes, 7 Dec 2026):
  - **Who wins:** an online save is timed by the server when it is applied; only an outbox command carries the phone's time, kept to at most its arrival time. A write older than the reading in force changes nothing: "Power log 25 Nov not changed: Sani B. saved a later reading, so it was kept." (the Sync queue keeps it to read and discard).
  - **Keys:** every key's answer is kept, append-only, in `power_log_saves` (key, request hash, hotel, date, outcome), so a late retry of an old key gets the same answer even after its reading was replaced. The same key with other figures, another date or another hotel is `IDEMPOTENCY_CONFLICT`.
  - **Changing a closed day:** changing diesel used, diesel added, its price or the dip of a saved date night audit has already closed needs a reason (3 characters or more; the sheet shows **Reason for the change**) and is an exception on the owner's report and Leakage: "Power log 19 Nov changed after night audit · diesel used 840 → 880 L", by whom and why (`power_log_changed_after_audit`). Grid, solar, generator hours and the note change freely; a first reading of a closed date needs no reason.
  - **Generator archived:** a day already holding generator or diesel figures keeps showing them in the sheet, and the server accepts them back unchanged with no active generator; changing them needs a generator (`POWER_LOG_NO_GENERATOR`).
  - **Dip:** at most the active generators' tanks together (`POWER_LOG_DIP`, "The tanks hold 30,000 L in all. Check the dip."); the tank tile never shows over 100%.
  - **Date switch:** changing the date in the sheet loads that day's figures only while nothing has been typed; after that the typed figures stay.
  - **Power-only roles:** a role with the power log but not the board lands on Assets & power from the menu and from `/maintenance`.
- **Where:** `/maintenance/power`, a tab "Assets & power" beside "Board" on `/maintenance` (the design's List tab stays out). Lazy-loaded, reuse existing styles; first-page CSS must not grow. Phone: tiles stack, the grid becomes day cards.
- **Permissions:** `power_log.manage` (log readings, generators): maintenance and GM. `power_log.view`: also owner. Target: GM and owner. Needs the `housekeeping` feature switch, like work orders. Server-side, property-scoped, every write audited.
- **Out (Stage 5 / later):** diesel purchases in stock and the ledger, supplier records, waybill matching, per-generator meters, asset list, preventive schedule, Create WO from an asset, charts.

## Edge cases
- Hotel with no generators: the grid works (grid and solar only); diesel fields hidden until a generator exists.
- Diesel used more than the last dip plus additions: allowed, no check (dips are rough).
- Day close reopened or missing: per-room shows "–".
- Another hotel's member or a member not assigned to the hotel: 403 / not found.
- Business date moves at night audit while the sheet is open: the save uses the date chosen; if it fell out of the window, `POWER_LOG_DATE_CLOSED`.

## Seed
Kora Victoria Island: Generator 1 and Generator 2 · 500 kVA diesel, 15,000 L tanks each; the 7 business dates ending the seed's current business date with the design's figures (grid, generator, solar, used), a 4,000 L delivery at ₦1,150.00 from "Total Energies depot, Apapa" logged by Sani Bello, an earlier delivery at ₦1,150.00 so every day has a price, a dip on the last day, target ₦11,000.00. Occupied rooms come from whatever day closes the seed already has. A `seedPowerLog` export usable from a one-off script on an already-seeded DB.
