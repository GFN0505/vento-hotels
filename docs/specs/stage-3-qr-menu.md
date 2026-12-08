# QR menu (menu on guests' phones)

- **Status:** built (Stage 3 brick 2b)
- **Stage:** 3
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` (step 0: guests at table 4 scan the card while Emeka brings water)
- **Screens:** none in the designs. Built from the menu's own look and recorded in `docs/design/CHANGES.md`; ui-designer to check. Screen inventory: "Menu on guests' phones", "QR menu cards", "Guest menu".
- **Decisions:** Stage 3 plan row 2b (owner, 7 Dec 2026). Decision 0019 (one origin for the web app and the API), 0021 (the `restaurant_pos` switch).

## Problem
Guests at a Nigerian hotel restaurant wait for a laminated menu, often stained and out of date, while the waiter is busy. The menu Vento already keeps (brick 1) is right to the minute: it knows the all-in price at this outlet and what the kitchen has run out of. Guests should be able to read it on their own phone by scanning a card on the table.

## Persona and job
Femi Adeyemi, F&B manager at Kora Victoria Island: turns it on for Calabash restaurant, prints the cards and puts them on the tables. Then any guest at a table, on their own phone, often on weak 3G: scans and reads the menu without signing in or installing anything.

## Success looks like
- Femi turns it on and prints a sheet of table cards in under 2 minutes, from Outlets and tables.
- A guest's phone shows the menu in about a second on a weak connection: the page is a few KB, not the app.
- A dish 86'd on the tablet disappears from guests' phones within a minute.
- A card that leaves the hotel can be killed with one tap (New link).

## User flow
1. Femi opens **Restaurant & bar › Outlets and tables**. The card **Menu on guests' phones** lists each outlet with a switch, off by default.
2. He turns Calabash's on. The row shows the link with **Copy link**, **Open**, **Print QR** and **New link**.
3. Calabash's **Print QR** opens the A4 sheet: Calabash's card (hotel, outlet, the code, "Scan for our menu"); **One per table** gives 16 cards with each table's name. **Print**.
4. A guest scans the card at table 12: Calabash restaurant's menu, Mains to Drinks, with jump links; Grilled tilapia ₦24,000 with "Side (optional) Fried plantain +₦3,000".
5. A card goes missing: **New link** (confirm) and print new cards; the old code says "This menu isn't available".

## Acceptance criteria

### Main path
- Given an outlet, then "Menu on guests' phones" is off until someone with `pos.setup` turns it on.
- Given it's turned on the first time, then the outlet gets a link `/m/<slug>`: 12 random bytes from the server's secure random source as base64url (16 characters), unique, never the outlet's id or anything derived from it. Turning it off keeps the slug, so cards already printed work again when it's turned back on. The same answer twice changes nothing and records nothing.
- Given **New link** (confirm: "The old link stops working within a minute, and so does every QR card printed with it."), then the outlet gets a new slug; the server answers "not found" for the old one straight away, and a phone that loaded the menu in the last minute may still show its copy until its minute is up. Waiters' tablets never hold the link (the device menu leaves it out for anyone without `pos.setup`), so only people who set it up could have copied it.
- Given the guest's page, then it shows the hotel's name, the outlet's name, the categories in menu order with jump links (when there's more than one), and each item that can be ordered at that outlet now with its price there and its option groups with their choices and prices ("+₦3,000"; nothing for a free one). Items 86'd, archived or not sold at this outlet are left out, and so is a category with nothing left in it.
- Given an outlet whose prices exclude taxes, then "Prices exclude service charge and taxes" shows at the top; an all-in outlet says "Prices include service charge and taxes." at the foot.
- Given **Print QR**, then an A4 sheet of cards, four to a page with dashed lines to cut, black on white: hotel name, outlet, the code, "Scan for our menu", the short address in small type, and with **One per table** each table's name under the outlet ("Table 12", "Bar 1"). The toolbar says "Cards link to <address>". The address is the build's public origin (`VITE_PUBLIC_ORIGIN`) when set, otherwise the address the page was opened on. Outlet and card choices are in the address (`/qr-cards?outlet=…&per=table`).

### Organization isolation
- The guest's read is by slug alone and returns only that outlet's menu. The switch and New link find the outlet by the organization from the session and the hotel in access; another group gets "not found" with Kora's ids (tested).

### Property scoping
- Turning it on, off and New link hold the hotel and lock the outlet like every outlet change; a member limited to another hotel can't (tested).

### Permissions, limits and approvals
- `pos.setup` (F&B manager, GM, owner, group admin), a personal sign-in and a connection, behind `restaurant_pos`. No limits, no approvals. Refusal: "Only the F&B manager or the GM sets up outlets and the menu. Ask your GM."
- The guest's page needs nothing: the link is the permission.

### Audit events
- `pos_outlet.guest_menu_changed` (before and after: outlet, on, slug) and `pos_outlet.guest_menu_link_changed` (the old slug and the new), with the hotel, its business date, the person and the device.

### Leakage exceptions
- None.

### Offline behaviour
- The switch and New link need a connection (disabled offline with "Needs a connection"). The guest's page needs one; offline it says "Couldn't load the menu" with Try again. The staff app's service worker never answers for `/m/`.

### Business date
- Not relevant; audit events carry the hotel's business date.

### Tax lines
- None. The price shown is the outlet's price as stored (all-in, or before taxes at an exclusive outlet, which the page says).

### Foreign currency
- Not relevant: menu prices are NGN.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Unknown, malformed, replaced or switched-off link, an archived outlet or hotel, or the group's `restaurant_pos` switch off: the same 404 and "This menu isn't available. The link may be old. Ask your waiter for the menu, or scan the card on your table again."
- On with nothing to order: "The menu is being updated. Ask your waiter what's on today."
- Print QR with no outlet on: "No menu on guests' phones yet. Turn it on for an outlet in Outlets and tables, then print its cards." One per table at an outlet without tables: "Calabash restaurant has no tables yet. Add them in Outlets and tables, or print one card for the outlet."
- Copy link fails: "Couldn't copy the link. Open the menu and copy its address instead."
- Too many reads from one network address: 240 a minute (a full restaurant can share one Wi-Fi address), then 429 "Too many tries. Wait a minute, then try again." The address is the one Caddy puts in `X-Forwarded-For` (tested).

## Behind the scenes
- **Folio postings, ledger, night audit, jobs, notifications:** none.
- **Tables:** migration 0046 adds `pos_outlets.guest_menu_on` (default false) and `guest_menu_slug` (unique; checked as 16 base64url characters; on needs a slug).
- **Public read:** `GET /api/guest-menu/:slug` (Hono, `app.ts`; `apps/api/src/pos/guest-menu.ts`), no session, `Cache-Control: public, max-age=60` on a menu and `no-store` on 404 and 429, `X-Robots-Tag: noindex`. The body is `guestMenuSchema` (`packages/shared/src/guest-menu.ts`): names, prices as decimal strings with their ₦ words made on the server, and option rules. No ids, station, tax category, cost, archived rows or other outlets' prices.
- **The page:** `apps/web/menu.html`, a second Vite entry (`src/guest-menu/`), served at `/m/*` by Caddy and the dev and preview servers (a rewrite to `/menu.html`). It starts fetching the menu in an inline script while its own script downloads, and draws HTML strings (escaped) rather than React: about 2 KB of JavaScript and 4 KB of CSS, gzipped, with system fonts. Budgets `guestMenuJsKb` and `guestMenuCssKb` in `apps/web/bundle-budget.json`. Dark when the phone is dark. The category in view is marked in the jump links (`aria-current`). Caddy sends a Content-Security-Policy for `/m/*` that allows only the page's own files, the API, and its one inline script by hash (`pnpm --filter @vento/web size` fails if the script changes without the hash).

### QR generation
`uqr` (already in the web app for two-step sign-in: small, no dependencies, maintained by the unjs team), drawn in the browser as SVG on the Print QR page only, so it's in that page's lazy chunk and costs the guest's page and the app's first page nothing. Server-side SVG would add a dependency and an endpoint for no gain; the guest's page never draws a code. Error correction M, black on white whatever the theme.

## UI copy
"Menu on guests' phones"; "Guests scan a QR card on the table to see the menu: prices as charged, sold-out dishes hidden, no sign-in."; "On. Guests see all-in prices." / "On. The menu says prices exclude service charge and taxes." / "Off. Guests can't open this menu."; "Copy link", "Open", "Print QR", "New link"; toasts "Calabash restaurant's menu is on guests' phones" / "… is off guests' phones", "Link copied", "Calabash restaurant has a new link. Print new QR cards."; "New link for Calabash restaurant?" with "The old link stops working within a minute, and so does every QR card printed with it. Print new cards straight after."; "Cards link to …"; "QR menu cards", "One for the outlet" / "One per table", "Print"; on the card "Scan for our menu"; on the guest's page "Menu", "(choose one)", "(optional)", "(add any)", "Ready to order? Ask your waiter."

## Demo seed
Calabash restaurant's menu is on (turned on by Femi through the service, so audited) at a random link the seed prints in its try-it list; the Pool bar's is off.

## As built
- Print QR is its own full-screen page (`/qr-cards`, like `/pos`), so the browser prints the cards and nothing else; its print stylesheet loads with it, keeping the app's first-page CSS within budget.
- Per-table cards carry the outlet's one link (no `?t=`): a guessable table hint now would be untrustworthy later. Ordering from the table (guest app, Stage 4) will give each table its own link and the cards get reprinted then.
- Since brick 2c ([stage-3-menu-photos.md](stage-3-menu-photos.md)) an item can carry a photo (`photo` in `guestMenuSchema`, its address or null), drawn as an 80px square beside the dish, lazy-loaded; a dish without one is drawn as before.
- The guest's page uses the phone's light or dark setting (there's no account menu to choose), and system fonts so nothing waits on a download.

## Out of scope
Ordering, calling the waiter or paying from the phone (guest app, Stage 4); descriptions and allergens (not in brick 1's menu); photos came later with brick 2c ([stage-3-menu-photos.md](stage-3-menu-photos.md)); languages; time-of-day menus; analytics of scans; a custom domain or short link.

## Open questions
None.
