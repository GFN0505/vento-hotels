# Outlets, tables and menus

- **Status:** built (Stage 3 brick 1)
- **Stage:** 3
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` (prices restated all-in), `00-golden-thread.md` hops 5, 8, 9 and 12 (restated: table 12 posts ₦27,000.00)
- **Screens:** Menu management (#38: `MenuSetup`, `MenuOutlets`, `MenuItems`, `MenuItemsM`, `MenuItemsDark`, `MenuEmpty`, `MenuError`, `MenuLoading`, `MenuOffline`, `MenuOfflineM`)
- **Decisions:** Stage 3 plan ⚑ 1 (menu prices include taxes and service charge by default, per outlet) and ⚑ 2 (items belong to a hotel with a price per outlet; ordered categories; modifier groups per item), both decided by the owner on 7 Dec 2026. Decision 0021 (the `restaurant_pos` switch), 0009 (offline devices cache what they sell from).

## Problem
Before a waiter can take an order, the hotel has to tell Vento what it sells and where: which restaurants and bars it runs, when each closes, where the tables are, which kitchen makes what, and what each item costs at each outlet. Today that lives on printed menus and in the F&B manager's head, and the same beer costs different amounts at the restaurant and the pool bar.

## Persona and job
Femi Adeyemi, F&B manager at Kora Victoria Island (also Tunde Bello, GM, and the owner), on a laptop at go-live and whenever the menu changes; on the restaurant tablet during service when the kitchen runs out of something.

## Success looks like
- A hotel's two outlets, 28 tables, 3 stations and a short menu are set up in under 30 minutes without help.
- Changing a price is 3 taps (the item's name, the price, Save item) and shows on every tablet the next time it loads the menu.
- Switching an item off when the kitchen runs out is one tap, from the laptop or the tablet.
- Every change says who made it and what it was before (audit log).

## User flow
1. Femi opens **Restaurant & bar** (it opens on **Menu**). With nothing set up, Menu says "No menu yet" and "Add an outlet and a station in Outlets and tables first."
2. **Outlets and tables › Add outlet**: Calabash restaurant, Restaurant, closes 23:00; "Prices include taxes and service charge" is already on (More options shows the switch). Save. The Pool bar the same, closes 00:00.
3. **Add table**: area Terrace, name 12, 2 seats, Round. The tiles show the outlet's tables by area; a tile opens it to change or remove.
4. **Add station**: KITCHEN-1 serves Calabash; BAR-2 serves both.
5. **Menu › Categories**: Mains, Soups, Grills, Drinks, Spirits, moved into order.
6. **Add item**: Grilled tilapia, Mains, KITCHEN-1, Food; Calabash ₦24,000, Pool bar blank (not sold there); group Side · Pick 1 with Fried plantain +₦3,000; group Preparation · Pick any with Extra pepper and No onions at ₦0. Save item (about 12 fields, one save).
7. During service the grill runs out of asun: Femi taps Asun's switch (now **86'd**), later **Bring back**.

## Acceptance criteria

### Main path
- Given Femi on a laptop, when he adds an outlet, then it is all-in unless he turns "Prices include taxes and service charge" off under More options; closes at is HH:MM.
- Given an outlet, when tables are added, then they show by area (in the order areas were first used) and by name in natural order; a name is used once per outlet.
- Given a station, then its name is kept in capitals and it serves at least one outlet.
- Given categories, then they keep their order; Move up/down swaps with the neighbour; one with items can't be archived ("1 item is in Mains. Move it to another category first.").
- Given an item, then it has a category, a station, a tax category (`food`, `beverage`, `exempt`) and a price above ₦0.00 at one outlet at least; up to 6 modifier groups, each 1–12 choices priced ₦0.00 or more; its name is unique among the hotel's live items.
- Saving an item replaces its prices as a set and keeps its groups and choices by id; groups and choices taken off are archived. Saving never changes Available on an existing item (only the Available switch does, with its own audit event); Available in the sheet applies to a new item only.
- An item's save holds its station and outlets (shared locks), so neither can be archived halfway through it.
- An outlet can't be archived while a live item's only live price is there: "2 items are sold only at Pool bar. Move or archive these items first."
- Available off shows the item as 86'd (filter with its count); it stays on the menu and the device menu says it can't be ordered.
- Archived items show under Archived and can be restored while their name, category and station are free and live.
- The list is server-paginated (50 a page), in menu order (category, then name), filterable All, Food, Beverage, 86'd, Archived, searchable by name in the API.

### Organization isolation
- Every query filters by the organization from the session. Another group's member gets "not found" for Kora's hotels, items and outlets, even with their ids (tested).

### Property scoping
- Outlets, tables, stations, categories and items belong to a hotel. A member limited to Victoria Island can't read or change Abuja's. An item can't be priced at another hotel's outlet or sent to another hotel's station (composite keys in the database, and `POS_OUTLET_NOT_FOUND` from the service; tested).

### Permissions, limits and approvals
- New row `pos.setup`: F&B manager, GM, owner and group admin. Setup changes need a personal sign-in (`PERSONAL_SIGN_IN_REQUIRED` in a PIN session); Available on or off also works in a PIN session on the restaurant tablet. No limits, no approvals.
- Reading the setup pages needs `pos.setup`. The device menu (`pos.menu`) is read with `pos.setup`, `pos.post_to_room` or `pos.void_before_send` (`POS_MENU_READERS`), so waiters' and cashiers' tablets can keep it; the front desk can't.
- Refusal: "Only the F&B manager or the GM sets up outlets and the menu. Ask your GM."

### Audit events
- `pos_outlet.created`, `.changed`, `.archived`; `pos_table.created`, `.changed`, `.archived`; `pos_station.created`, `.changed` (outlets by name before and after), `.archived`; `pos_category.created`, `.changed`, `.moved`, `.archived`; `pos_item.created`, `.changed` (the whole item with category, station and outlet names, prices and groups, before and after), `.availability_changed`, `.archived`, `.restored`. Each with the hotel, its business date, the person and the device.

### Leakage exceptions
- None. After go-live a price change, an item archived or restored, or Available off are audit events only (plan brick 1).

### Offline behaviour
- Setup changes need a connection: buttons are disabled offline with "Needs a connection", under the banner "Offline since 17:32. Menu changes need a connection; tablets keep selling from the menu saved on them."
- The pages open read-only offline from the copy saved on the device (`pos.setup`, `pos.items`, `pos.tables`, `pos.menu` are kept queries; no guest data). Nothing is queued.
- `pos.menu` is the whole menu a POS device keeps for selling through a power cut (brick 2 sells from it).

### Business date
- Not relevant to setup; audit events carry the hotel's business date.

### Tax lines
- The item's tax category decides its taxes and department when it's sold (bricks 5 and 6). At an all-in outlet the taxes are backed out of the price; at an exclusive outlet they're added. Whether VAT and consumption tax are on the net or net plus service charge is tax configuration. No tax lines are written in this brick.

### Foreign currency
- Not relevant: menu prices are NGN only (checked in the database).

### Availability locking
- Not relevant (no rooms).

### Empty, error and edge cases
- No outlets or stations: "Add an outlet and a station in Outlets and tables first." No categories: "Add a category first, e.g. Mains or Drinks."
- Names taken: "Grilled tilapia is already on the menu.", "There's already a table 12 at this outlet." (also when two people save at once: the unique indexes keep one).
- A station still used: "1 item goes to KITCHEN-1. Move it to another station first."
- Restore blocked: "Asun's category was archived. Add the item again instead.", or "Asun isn't sold at any outlet now. Add the item again instead." when none of its outlets is live.
- Limits: 12 outlets, 120 tables per outlet, 12 stations, 40 categories, 600 items per hotel.
- Load error: "Couldn't load this page. Nothing you did was lost. Try again in a moment."

## Behind the scenes
- **Folio postings:** none.
- **Night audit:** none yet; brick 8 reads **closes at**.
- **Ledger:** none.
- **Jobs:** none.
- **Notifications:** none.
- **Tables:** migration 0044 (`pos_outlets`, `pos_tables`, `pos_stations`, `pos_station_outlets`, `pos_categories`, `pos_items`, `pos_item_prices`, `pos_modifier_groups`, `pos_modifier_options`); see `docs/ARCHITECTURE.md`.

## UI copy
From the design board, plus: "Prices include taxes and service charge" / "Taxes and service charge are added to the bill"; "Leave an outlet blank if it doesn't sell this."; "Asun is 86'd" / "Asun is back on"; "Nothing is 86'd. Everything on the menu can be ordered."; "Zobo added to the menu"; "Table 17 saved · Terrace".

## Demo seed
Kora Victoria Island, set up by Femi through the services (so audited): **Calabash restaurant** (closes 23:00; main hall 1–10, terrace 11–14, private room 15–16; 2–6 seats) and **Pool bar** (closes 00:00; pool deck 1–8, Bar 1–4), both all-in. Stations KITCHEN-1 (Calabash), GRILL-1 and BAR-2 (both). Categories Mains, Soups, Grills, Drinks, Spirits. Items (all-in): Grilled tilapia ₦24,000 (Side: Fried plantain +₦3,000; Preparation: Extra pepper, No onions), Jollof rice with chicken ₦14,000, Goat meat pepper soup ₦11,000, Suya platter ₦13,000 (GRILL-1), Asun ₦10,000 at both (GRILL-1), Chapman ₦6,000 at both, Star lager ₦4,000 at Calabash and ₦3,500 at the Pool bar, Hennessy VS ₦18,000 at the Pool bar only. No new people.

### Walkthroughs restated (plan ⚑ 1)
- **Golden thread hop 5:** table 12 posts **₦27,000.00** all-in to Folio A (service charge ₦2,204.08, VAT ₦1,653.06*, consumption tax ₦1,102.04*, net ₦22,040.82); the "Posted ₦7,500.00" copy slip is fixed. The e2e fixme is titled for ₦27,000.00.
- **Hop 8:** guest ledger ₦27,000.00; food revenue ₦22,040.82; service charge, VAT, consumption tax ₦2,204.08, ₦1,653.06*, ₦1,102.04*.
- **Hop 9:** Folio A ₦27,000.00 + ₦7,500.00 − ₦30,000.00 = **₦4,500.00**. Hop 12: ₦22,041 food on the day, ₦22,040.82 in the board pack.
- **Dinner service:** table 4's bills are ₦36,000.00 and ₦28,000.00 all-in; takings and the Becomes test follow.

## Out of scope
Orders, tickets, the kitchen display and printers, payments, post to room (bricks 2–6). Opening hours, an outlet's cash drawer and terminals (brick 7). Name on tickets, Duplicate, recipes and food cost (Stage 5). Menu import (brick 10). Free placement of tables on a floor plan, photos, time-of-day menus, combos, happy-hour prices, copying a menu to another hotel.

## Open questions
None.
