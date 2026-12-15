# Stores, items and stock counts

- **Status:** approved (13 Dec 2026, Stage 5 plan row 9; the plan names no ⚑ for this row). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 9 of `stage-5-plan.md`; nothing here depends on brick 5, NRS e-invoicing, which is shelved)
- **Module:** Inventory & Procurement
- **Walkthroughs:** new `docs/journeys/stock-count.md`: Musa (storekeeper) counts the Victoria Island kitchen store on his phone and the GM approves the difference.
- **Screens:** #14 Stores and requisitions (`Stores`), Stock count and transfers (`StockCount`); only the store, item and count parts. Built as a **Stores** module in the sidebar, behind the `inventory` switch.
- **Decisions:** 0040 (Stage 5 choices), 0004 (ledger), 0021 (feature switches), 0027 (approvals).

## Problem
Kora's stores are an exercise book and an Excel sheet. Nobody knows what the kitchen holds until month end, counts are done by the same person who keeps the store, and a missing carton of tilapia only shows up as a high food cost weeks later.

## Persona and job
- **Storekeeper** (Musa), phone in the store, weekly: counts a store without seeing what the system expects.
- **F&B manager / GM** (Halima / Tunde), laptop or phone: sets up stores and items, reads what is below its reorder level, approves a count difference above the limit.
- **Finance** (Kunle): sees stock value per company agree with the ledger; the difference is in the ledger without a journal.

## Success looks like
- Every store's quantities and value are on one page, with items below their reorder level at the top.
- A count takes one pass on a phone and the counter never sees the expected quantity.
- A count difference reaches the ledger and, above the limit, waits for someone else's approval.

## User flow
1. Stores › Kora Victoria Island › **Kitchen**: items with quantity on hand, unit, par, reorder level, average cost and value; "3 items below reorder level" on top (tilapia first).
2. **Count** (phone): pick the store; every item listed with an empty box (issue unit); type what is on the shelf; **Submit count** (PIN). No expected quantities on this screen.
3. Result: per item expected, counted, difference and value; total difference ₦… . Within the hotel's limit it posts at once; above it, it reads "Waiting for approval" and goes to the GM's or finance's approvals inbox.
4. Tunde approves in the inbox (PIN). Quantities change, the ledger gets the difference, and the owner's report shows **Stock variance**.

## Acceptance criteria

### Main path
- **Stores:** per hotel, kind `main`, `kitchen`, `bar`, `housekeeping`, `engineering` or `fuel` (DOMAIN), with a name ("Kitchen store"); archived, never deleted.
- **Items** (group-wide): name (unique in the group), category (`food`, `beverage`, `guest_supplies`, `cleaning`, `engineering`, `fuel`), purchase unit, issue unit and how many issue units are in one purchase unit (e.g. carton = 24 bottles); archived, never deleted. Quantities are in issue units, `numeric(14,3)`.
- **Per store and item:** par level, reorder level, quantity on hand and average cost per issue unit. Average cost is a rate, stored `numeric(14,4)`; every value (quantity × cost) is money, rounded once half-up to `numeric(14,2)`. An item is stocked in a store once it is added to it.
- **Below reorder level:** quantity on hand at or below the reorder level; shown on top of the store page and on the hotel's Stores list as a count. No automatic purchase order.
- **Movements:** append-only, each with store, item, kind, quantity (signed), unit cost and value, date (the hotel's business date) and who. Kinds in this brick: `opening` and `count`. Bricks 10–11 add receipts, issues and transfers; quantity on hand is the sum of movements, and average cost only changes on receipts (brick 10).
- **Opening stock:** quantity and unit cost per store and item, through the import `stock_items` (see Import) or typed on the store page before the item has any other movement. It posts no journal: stock is already in the company's ledger opening balances (brick 1). The Stores page shows per company and stock account "Stores ₦… · ledger ₦… · difference ₦…" so finance can correct one or the other.
- **Count:** started on a store, needs a connection, `stock.count`. The counter sees items and empty boxes only (blind, like cash). Uncounted items are left out (not counted as zero); the result lists them. On submit: expected = quantity on hand at submit; difference = counted − expected; value = difference × average cost, rounded per line; total = sum of line values. If |total| is at or below the hotel's **count approval limit** (a hotel setting, default ₦50,000.00), it posts at once; above it, it waits for approval (kind `stock_count`), and nobody approves a count they submitted. The limit is re-checked when approved (decision 0027). A count can be cancelled with a reason while waiting.
- **Posting a count:** a `count` movement per line with a difference, at average cost; one journal (source `stock_count`, dated the business date): for a shortage Dr the category's cost account, Cr its stock account; for an overage the reverse; by hotel and the category's department. Lines with no difference post nothing.
- **Accounts:** each item category maps to a stock account and a cost account per company in Accounting › Account mapping, with defaults: food 1310/5110, beverage 1320/5120, guest supplies 1330/5210, cleaning 1330/5210, engineering 1330/6310, fuel 1340/6430. An unmapped category goes to Suspense, as brick 2 does.
- **Exception:** a posted count whose total is a shortage above the hotel's limit is `stock_variance` (DOMAIN already lists it) on the owner's daily report: "Kitchen store count · ₦… short · approved by Tunde".
- **Report:** Stock & variance (already in the catalogue): per hotel and store, items with quantity, average cost and value; counts in the period with their differences.

### Organization isolation
- Every new table has `organizationId`; another group's ids give "not found".

### Property scoping
- Stores, stock and counts belong to a hotel; a member sees only their hotels'. Items are group-wide.

### Permissions, limits and approvals
- `stock.setup` (GM, F&B manager; also `storekeeper`): stores, items, levels, opening stock.
- `stock.count` (F&B manager; also `storekeeper`, `housekeeping_supervisor`): count; allowed in a PIN session on a shared device.
- Approving a count above the limit: GM or finance (approval kind `stock_count`), never the counter.
- Viewing stores: any of the above, plus `ledger.view`.

### Audit events
- `store.created/changed/archived`, `stock_item.created/changed/archived`, `stock_levels.changed`, `opening_stock.set`, `stock_count.submitted` (figures), `stock_count.posted`, `stock_count.cancelled` (reason), with the approver when approved.

### Leakage exceptions
- `stock_variance` as above.

### Offline behaviour
- Needs a connection (counts too: the plan says so). The count screen keeps typed quantities on the device until submitted, so a dropped connection doesn't lose them.

### Business date
- Movements and journals use the hotel's business date.

### Tax lines
- Not relevant (input VAT is on bills).

### Foreign currency
- NGN only.

### Availability locking
- Not relevant. A store and item row is locked while a count posts, so two counts can't double the adjustment.

### Empty, error and edge cases
- No stores: "Add the hotel's first store." No items in a store: "Add items to this store." Count with nothing typed: "Count at least one item." Archived item or store: kept in history, not counted. Changing a level never moves stock. Opening stock refused once the item has other movements: "Opening stock is set. Count the store to correct it."

## Behind the scenes
- **Ledger:** count journal (source `stock_count`) as above, balanced, append-only; no journal for opening stock.
- **Jobs:** none.
- **Import:** new kind `stock_items` (hotel, store, item, category, purchase unit, issue unit, conversion, par, reorder, opening quantity, unit cost) with preview, errors by row and undo within 24 hours, like the other kinds.
- **Notifications:** approvals go to the inbox as today.

## UI copy
**Stores**, **Count**, **Submit count**, **Add store**, **Add item**, "Below reorder level", "On hand", "Par", "Reorder at", "Average cost", "Value", "Expected", "Counted", "Difference", "Waiting for approval", "Not counted", "Stores ₦… · ledger ₦…".

## Out of scope
- Purchase orders, receiving and average cost changes (brick 10); requisitions, issues and transfers (brick 11); recipes and food cost; automatic reordering; barcode scanning; counting offline.

## Tests
- Service: stores and items with levels; opening stock and the refusal after other movements; below reorder level; count is blind (the counter's API never returns expected quantities before submit); difference and value rounding; post within limit; above limit waits, approval by another, re-checked limit, refused for the counter; journal Dr/Cr both ways by category and department, balanced; `stock_variance`; two counts at once; import `stock_items` with undo; property scoping and cross-organization.
- e2e (desktop and phone): Musa counts the kitchen on a phone; the GM approves.
- Accessibility lines for Stores, a store and the count screen, light and dark.

## Demo seed
Kora Victoria Island gets stores main, kitchen, bar, housekeeping and fuel with about 30 items (tilapia near its reorder level). Its food and beverage opening stock equals Kora Hospitality Ltd's stock accounts in the opening balances (₦2,400,000.00 and ₦3,100,000.00), so the Stores page agrees with the ledger; housekeeping and fuel items start at zero. One kitchen count is posted within the limit and one bar count waits for the GM's approval. A one-off `apps/api/src/seed/stores-once.ts` does the same on an already-seeded database, idempotently. Added by the opening checks (15 Dec 2026, `stage-5-finance-home.md`): Kora Abuja and Kora Port Harcourt each get a main store set up by Adaeze whose food and beverage opening stock equals their companies' 1310 and 1320 (₦1,150,000.00 and ₦1,400,000.00; ₦1,300,000.00 and ₦1,700,000.00), and opening stock written after the company's ledger opening balances can't take a stock account's stores past the ledger.

## Open questions
None.

## As built (15 Dec 2026)
Choices made where the spec was silent or couldn't be met as written:
- **Migration 0078** (`stores`, `store_items`, `stock_items`, `stock_movements`, `stock_counts`, `stock_count_lines`, `stock_settings`): movements and count lines carry `vento_forbid_update_delete()`; `store_items.removed_at` lets an import's Undo take an item off a store without deleting history.
- **`stock.approve_count`** is a new permission (GM and finance by default, an `amount_ngn` limit with no cap seeded, configurable per group), so approving a count is a matrix row like `bill.approve` and the approver's own limit is re-checked at the yes. It and `stock.setup` are refused on shared devices; `stock.count` is allowed in a PIN session.
- **The count approval limit** is a row per hotel in `stock_settings` (₦50,000.00 when there's none), changed on the Stores page by whoever has `permissions.manage` (the owner and group admin), with a reason (`stock_settings.changed`, a `setup_changed` exception after go-live).
- **Submit needs the counter's PIN**, like a cashier's blind count, also in a personal session.
- **The approver is picked by Vento**, not by the counter: the first person at the hotel with `stock.approve_count` covering the total, GMs before finance (`NO_COUNT_APPROVER` when there's none). The request waits 30 days.
- **One count waits per store at a time** ("Bar store has a count waiting for approval. It needs an answer, or cancelling, before the next count."). If any item in the store moved while it waited, the approval is refused (`COUNT_STOCK_MOVED`), since its expected quantities are no longer true; "… has moved since this count. Cancel it and count the store again."
- **The journal posts only when the `finance` switch is on** too; with Inventory alone the quantities move and no journal is written.
- **Quantities, costs and values are for the GM, finance and the owner only** (`stock.approve_count` or `ledger.view`; review decision 15 Dec 2026). The storekeeper and F&B manager set up stores and count, so they see items, units, levels and the Below reorder level flag, only their own counts, and on a count what they typed and its outcome (never the expected quantity or the difference, also while it waits). Their own request in Approvals shows no figures and can't be withdrawn. The Stock & variance report follows the same rule.
- **Only the approver cancels a waiting count** (anyone with `stock.approve_count` other than the counter), with a reason; a counter who could cancel would see the result and count again to match. A cancelled count with any shortage is a `stock_variance` ("… · cancelled").
- **The limit is checked against the shortages or the net, whichever is larger** (`countSizes`), not the net alone, so overages can't hide a shortage; the approver's limit and `stock_variance` use the same size, the owner's report shows the shortages, and the audit events carry `short` and `over`.
- **Items left out** keep their expected quantity and cost (migration 0079 relaxes the count lines' check), so the approver and the posted count show them with their value, and the audit events carry how many and their value.
- **An expired request cancels its count** in the expiry job's transaction ("Approval expired"); the job takes the count's lock before the approval's, skipping any an approver holds.
- **Opening stock on a live hotel** needs a reason and is a `setup_changed` exception (an import's rows are recorded with "Stock items import"). The demo seed writes its go-live opening stock without one (`atGoLive`, seed only).
- **Movements of an approved count** name the person who counted (`by_name`); the approver is kept on the count and its audit event. The journal uses the count's company.
- **Stock & variance** lists a count under the date it posted, like its journal.
- **Re-applying `stock_items`** with an item already in the store skips the row ("Already in Vento: …") instead of refusing it.
- **The `stock_items` import** needs the store to exist already (rows naming an unknown store are row errors); Undo removes the item from the store if it has no other movement.
- **The storekeeper in the demo is Musa Danladi** (Victoria Island only, PIN 3164): Halima is already the cashier.
- **Add item** lists the group's first 100 items; enough for the MVP, a search comes when a group has more.
- **Stores are a sidebar module** with an **Items** page under it, not a tab.
