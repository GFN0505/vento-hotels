---
name: design-system
description: The app's visual language — tokens, colours, typography, spacing, layout shells, component usage, status colours, tape chart, room status tiles, folios, POS touch layouts, states, responsive and accessibility rules. Use when building or reviewing any UI in apps/web.
---

# Design system

The quality bar is Linear, Stripe Dashboard, Mercury and Mews: calm, fast, precise. The approved designs are in `docs/design/export/` (Claude Design export, 25 Nov 2026: all 46 screens with dark, 390px and state variants). They are the source of truth: when this file and the designs disagree, follow the designs and fix this file. `docs/design/export/vento.css` holds the exact token values below. The `.dc.html` files need the Claude Design runtime to render, so read them as reference (layout, copy, values) or view them in Claude Design.

## UX principles (apply to every screen)
1. **One job per screen, one primary action.** The most important number or status is the first thing seen (today's arrivals, the folio balance, rooms left to clean).
2. **≤ 3 clicks** for common tasks (check in, post a charge, take a payment, mark a room clean, send to kitchen). Every action is also in the ⌘K command palette. A walk-in check-in takes under 60 seconds.
3. **Defaults over settings.** Pre-fill from property defaults and the last-used values (e.g. arrival = business date, departure = +1 night, the guest's last room type and rate plan, payment method = last used at this desk).
4. **Progressive disclosure.** Show the essentials, and put advanced fields behind "More options" (routing, foreign national details for Nigerian guests).
5. **Undo over confirm.** Reversible actions run immediately with an undo toast. Confirm only for money movements, voids, comps, cancellations and permanent deletes, and the confirm button says exactly what happens ("Take ₦185,000 by transfer").
6. **Inline over modal.** Edit simple fields in place. Use a side sheet for multi-field edits (reservation, guest), and a stepped sheet for flows (check-in, check-out, night audit).
7. **Speak the user's language.** Domain terms from `docs/DOMAIN.md`, plain English, no jargon or codes. Errors say what to do next.
8. **Keyboard and touch.** Front desk and back office are keyboard-first (`?` shows shortcuts). POS, housekeeping and maintenance are touch-first on phones and tablets: bottom navigation, sticky primary action, large targets.
9. **Feels instant, even offline.** Route preloading on hover, skeletons that match the final layout, optimistic UI for safe toggles, no layout shift. Offline actions apply immediately and show a "Will sync" mark.
10. **Nothing extra.** Remove any element that doesn't help a user decide or act.

## Tokens (defined in `apps/web/src/styles.css`, consumed via Tailwind)
| Purpose | Token / class |
|---|---|
| Brand / primary action | `bg-primary text-primary-foreground` (brand `#7677FB`; primary button `#6364F0`, hover `#5354DE`; soft tint for selected states: a chosen tab or segmented option is `bg-pri-soft text-pri-ink shadow-card ring-1 ring-pri-line`, never only a white pill) |
| Page background | `bg-background` (light `#F5F6F8`, dark `#0A0F1E`); surfaces light `#FFFFFF` / dark `#111729` |
| Text | primary, secondary and tertiary text tokens (light `#101828` / `#475467` / `#667085`) |
| Card / surface | `bg-card text-card-foreground border` |
| Secondary text | `text-muted-foreground` |
| Destructive | `bg-destructive`, `text-destructive` |
| Sidebar | `bg-sidebar text-sidebar-foreground` (dark navy in both themes: light `#0E1630`, dark `#070B17`) |
| Focus ring | `ring-ring` (brand) |
| Room status | `bg-status-clean`, `bg-status-dirty`, `bg-status-occupied`, `bg-status-ooo` (+ `-foreground`, `-muted` tints), defined for both themes |
| Status | emerald, amber, blue, rose and slate each with a tinted background, text and dot token, light and dark (values in `vento.css`: `--em*`, `--am*`, `--bl*`, `--ro*`, `--sl*`) |
| Radius | 8px for controls (`rounded-md`), 10px for cards and tiles (`rounded-lg`), `rounded-full` for badges and avatars |
| Shadow | almost none: 1px shadow on cards in light mode, borders do the work; a larger shadow only for overlays. No shadows in dark mode. |

**Product name:** this is *Vento Hotels*, one of several Vento products. Wherever the product is introduced (sign-in panel, phone header, sidebar, tab title, emails), use the `Logo` lockup with `product` ("Vento | Hotels"), never "Vento" alone. Logo, lockup and colour-role rules are in the `brand` skill.

**Light mode is the default** (owner's decision, 25 Nov 2026): Vento opens light whatever the device setting. Dark mode is opt-in per person (`vento.theme` = `dark` or `system`, set from their profile), applied by the script in `apps/web/index.html` through the `.dark` class. Every screen must still work in dark mode.

The hex values here are for defining tokens in `styles.css` only. Port them from `docs/design/export/vento.css`, light and dark, and keep the two files in step.

**Never** write hex, rgb or arbitrary colour values in components. If a colour is missing, add a token in `styles.css` with a dark-mode value.

## Typography
**Fraunces** (`font-display`) is for brand headlines on front-door and marketing surfaces only; see the `brand` skill. Everything in the app is **Inter** (self-hosted via `@fontsource-variable/inter`, with `cv11` and `ss01` features), chosen in the design over Poppins because it stays readable in dense tables, grids and folios. Base size is **13px / 20px**, set on `body`, never on `html` (rem sizes must stay 16px-based, or every spacing and field shrinks); the app is dense like Linear and Stripe, not marketing-sized. Scale (from `vento.css`):
- Display 28/36 semibold (stat headlines), page title 22/30 semibold, section title 16/24 semibold, card title 14/20 semibold
- Body 13/20, small 12/16, label 11/16 semibold uppercase with letter spacing (table headers, field labels)
- Secondary text uses the secondary text token, captions the tertiary one
- POS, PIN pad and housekeeping phone screens scale up (body 15–16px) for touch
- Numbers in tables, folios, tiles and stats use `tabular-nums`. Room numbers in tiles `text-base font-semibold`.

## Spacing and layout
- 4px grid. Page padding `p-4 sm:p-6`, gaps between sections `gap-6`, inside cards `p-4 sm:p-6`, form fields `gap-4`.
- App shell: fixed sidebar (`w-64`, collapsible to icons) on `lg+`, Sheet drawer below `lg`, top bar with property switcher (hidden for single-property members), business date, search, notifications, connection status, theme toggle and user menu.
- The **business date** is always visible in the top bar ("Business date 25 Nov 2026") and turns amber when it differs from the calendar date after midnight.
- Max content width `max-w-7xl` for forms and detail pages. Lists, the tape chart and the room board use the full width.
- Forms: one column on mobile, two columns from `md`, using container queries inside dialogs.
- POS and housekeeping use their own full-screen touch shells (no sidebar).
- **Staying in the menu you came from (via):** a link that opens a screen in another menu passes `state={viaState('/finance')}` (`lib/via.ts`; `StatTile` takes `via`). The sidebar highlights that menu, the shell shows "← Finance" (`ViaBack`, history back when the menu's page is the previous entry), and pages with their own back link hide it (`useVia()`); a report opened from Finance shows `FinanceTabs`. Same-page navigations keep it with `state: true`. Within-menu links don't carry it.
- **Reports in several tables:** figure columns share one width (`figureWidth` in `components/reports/format.ts`, a colgroup with fixed table layout as inline styles), so sections line up; one-table reports size themselves.

## Form fields
Use `Field` (and `EmailField` for email) from `@/components/ui`; never a bare `<input>` in a form. They give every form the same behaviour:
- Checked when the person moves on to another field (`validate`; a field left empty and never typed in waits for submit), re-checked live once a message shows, cleared the moment it's fixed. Never on tapping a button: a message appearing then pushes the button away mid-tap.
- Submit errors show until the field is edited; on submit, focus moves to the first field with a problem (`focusFirstProblem`).
- Password fields (`revealable`): show/hide button (44px on phones) and a Caps Lock warning; new passwords show the live rule checklist once typing starts, and confirm fields show "Passwords match".
- Email fields: `inputMode="email"`, no auto-capitalise or autocorrect, `autoComplete="username"` on sign-in and `"email"` on sign-up, and a "Did you mean …?" fix for mistyped providers.
- 16px text on phones (iPhones zoom into smaller fields), labels above, never placeholder-only.
- Buttons that start an action take `loading` (spinner + disabled).

## Components (shadcn only, from `@/components/ui`)
Button (`default`, `secondary`, `outline`, `ghost`, `destructive`; sizes `sm`, `default`, `lg`, `icon`), Input, Select, Combobox (Command + Popover), DatePicker and DateRangePicker (Calendar + Popover), Dialog, Sheet, DropdownMenu, Tabs, Table, Badge, Card, Skeleton, Tooltip, Sonner.
App-level: PageHeader, DataTable, DataTableToolbar, StatusBadge, EmptyState, ConfirmDialog, MoneyInput, EntityCombobox, StatCard, TapeChart, RoomTile, Folio, PosKeypad, OfflineBanner, PinPad, ApprovalPrompt, ExceptionRow.
Don't create a second version of any of these. Extend with `variant`s via `cva`.

## Status colours (StatusBadge, RoomTile)
| Meaning | Colour | Examples |
|---|---|---|
| Ready / done | emerald | `clean`, `inspected`, checked out & settled, paid, `resolved`, `definite` event, received |
| Waiting / attention | amber | `dirty`, `tentative`, deposit due, arriving today not checked in, `pending` assignment, licence expiring, credit limit near |
| In use / in progress | blue | `occupied`, `checked_in`, `in_progress`, check `sent`, `assigned` |
| Problem / blocked | rose | `out_of_order`, `no_show`, `cancelled`, overdue city ledger, blacklisted, void, cash variance, `sleeper` / `skipper` discrepancy, unmatched payment |
| Neutral | slate | `vacant` (no other status), `out_of_service`, `draft`, `closed`, archived |
`inspected` and `clean` share emerald; `inspected` adds a check icon. A badge is a dot plus a label on a tinted background. Never rely on colour alone.

## Hotel patterns
- **Tape chart:** rooms as rows (grouped by room type, then floor), dates as columns (7, 14 by default, or 30 days) starting two nights before the business date (past nights for context, read-only); the business date column highlighted. Built in `components/tape-chart/` (brick 7): only bars, blocks and labels are elements (column lines are one background), rows windowed above 150 rooms. Each stay is a bar from arrival to departure with guest name, nights and a status colour (`confirmed` brand, `checked_in` solid blue `bg-house` (the `--house` token, 7:1 with white in both themes; legend "In house"), `tentative` amber; an in-house guest who moved shows the nights before the move greyed out in the old room with a move marker (brick 8); unassigned stays in an **Unassigned** lane at the top of each room type, counts per night that expand to bars). OOO periods are rose hatched blocks. Drag a bar onto a room to move it (same type: at once with Undo; another type: the Room move dialog with the rate choice), drag its right end to extend (a popover shows the price first); click opens a small card (Open reservation, Room move M, Modify E), a room number opens the room menu (Mark clean / dirty, out of order, History), an empty night books that room. Sticky room column and date header; an **Available** row per room type (rose at 0). Keyboard: arrows move the focus cell, Enter opens, M and E on a bar, Escape cancels a drag. Below `md`, switch to a one-day list by room type.
- **Room status tile (room board):** one tile per room, grouped by floor, showing room number, room type, housekeeping status (colour + label), front office status (`vacant` / `occupied` icon), guest name or "Arriving 14:00", and flags (VIP, do not disturb, late check-out). Tile min 88×88px. Tap opens actions (mark clean, inspect, report issue). Legend with counts at the top ("12 dirty · 31 clean · 4 OOO").
- **Folio:** header with guest, room, stay dates and balance (large, `tabular-nums`, rose if owed, emerald when settled). Postings in business-date order: date, description, department, amount, with tax lines (VAT, consumption tax, service charge) expandable under each charge. Voids show struck through with the reversing line, reason and user beneath. Payments are visually distinct (indented, `text-muted-foreground` label "Payment · Transfer · Ref 2026112512"). Multiple folios as tabs (Guest, Company). Sticky footer: Post charge, Take payment, Settle. Built in brick 10 (`components/folio/`): tabs **Folio A · Guest** / **Folio B · {payer}**; amounts are the gross incl. taxes with **Includes** expandable (net, each tax line, rounding when not ₦0.00); payments indented and muted with their method, masked reference, taker and shift number, and a transfer's **Not confirmed** / **Confirmed by …** badge; reversed pairs hidden behind a **Show voids** pill with a count; a header line "Plus 3 room nights to post at check-out · Due at check-out" until night audit; footer totals over every posting (Charges, Includes per tax, Payments, Balance). Check-out is a stepped sheet (Room nights · Settle · Check out); the payment dialog's button names what it takes ("Take ₦14,500.00 by POS", "Take $10.00 · give ₦1,700.00 change").
- **POS:** menu grid of category tabs and item buttons, check on the right (bottom sheet on phones). **Every touch target ≥ 48px** (item buttons ≥ 72px tall), 8px minimum gap, no hover-only affordances. Keypad for quantities and amounts. Primary actions (Send, Pay, Post to room) fixed at the bottom. Offline status always visible.
- **PIN pad (shared devices):** full-screen on POS and housekeeping shells: staff avatars or names for the device's property (most recent first), then a 3×4 keypad with keys ≥ 64px, dots for entered digits (never the digits), works offline on a registered device. Wrong PIN shakes the dots (respecting reduced motion) and clears; lockout shows when it ends. After sign-in, the top bar shows "Signed in as Blessing · Sign out", and an inactivity timer signs out with a 10-second warning. Large, one-handed, no keyboard needed.
- **Approval prompt:** a Sheet (bottom sheet on phones) that opens when an action is over the member's limit. States the action, amount and limit plainly ("Discount of 15% is over your 10% limit"), shows the reason already entered, and lets an approver with a higher limit pick their name and enter their PIN (or password on a personal device) right there. Primary button repeats the action ("Approve 15% discount"). The current member can't select themselves. Cancel leaves the record unchanged.
- **Exception row:** used in the exceptions list, the discrepancy report and the owner's daily report. One row per exception: type badge (rose or amber), what happened in one line ("Room 214 found vacant, shown occupied"), staff name, time and business date, amount (`tabular-nums`) where relevant, reason if given, and one action (Resolve with a reason, or View). Resolved rows go muted with who resolved them and why. Never red-highlight a person's name; the facts carry it.
- **Blind count:** the shift-close form shows denomination or total fields only; the expected total and variance appear after "Submit count", not before. The open shift shows the float only; expected figures appear after Submit count (a confirm with every figure first), then a reason for any difference, an approval over the limit, the float kept and the safe drop with its bag number.
- **Matching row (brick 11, `components/matching/`):** a bank or terminal line (or a desk payment) as one list row, a card on phones: who it's from and the account ("Transfer · OKAFOR NGOZI C", "POS · Moniepoint · Calabash", "Shared with Kora Ikeja GRA" as a slate badge), date, time and reference muted; the suggested match in a line under it with its confidence as a badge (emerald for High, amber for High · needs another manager, blue for Medium, slate for None) and any fact in amber; the amount right-aligned in `tabular-nums`; the age in muted text, rose past the hotel's threshold ("3 days · over 2 days"), and an unmatched payment stays rose as an exception; then Match (the suggestion, one click with Undo), Find a payment and Set aside. The rows take focus for the queue's keys (↑↓, ↵, F, S). A folio's payment row reads Not confirmed (amber), Confirmed by … · not matched yet (slate) or Matched · Zenith ••••4471 · 25 Nov (emerald).
- **Credit meter (brick 12, `CreditMeter` in `components/corporate/`):** one meter for a corporate account's credit wherever it appears (the account list, the account header, the company folio header, the check-out Settle step), showing **exposure ÷ credit limit** (exposure is always group-wide). A thin horizontal bar with the figures beside it ("Credit used ₦4,420,000.00 of ₦15,000,000.00", "₦10,580,000.00 left"), `tabular-nums`. Fill is **brand** (`bg-primary`) below 80%; **amber** with the words **Near the limit** from 80% (a fixed rule, not a setting); **rose** with **Over limit** above 100%, the bar full and the amount over stated ("₦13,450,000.00 of ₦10,000,000.00"). Always with words, never colour alone; the bar has `role="meter"` with `aria-valuenow`/`aria-valuemax` and a label naming the account. An account without credit shows no bar, just "Rates only" (slate badge). Members without city ledger figures see only the status badge (**Within limit**, **Near the limit**, **Over limit**, **Rates only**). Offline it adds "as of 17:32".
- **Night audit (brick 13, `components/night-audit/`):** five steps (Checks · No-shows · Post room & tax · Reports · Roll business date) on the left, a progress bar at the top on phones. Each check is one row with its icon, count, names and one fix link that opens the record in place: **rose** blocks, **amber** is a note that doesn't block, **emerald** is done; never colour alone. The aside previews what step 3 will post; its primary button follows the step (Continue to no-shows, Continue to posting, Run night audit for {date}), sticky on phones, and when nothing blocks the Checks step's primary is Run at once. One Run with a confirm that states what will happen and that it can't be undone; progress and the interrupted state (with **Resume**) come from the server's run, polled, never from the browser, so closing the tab changes nothing. Offline: shown as last loaded, every action disabled with "Night audit needs a connection."
- **Stay covered block (brick 13b, `CoverBlock` in `components/front-desk/stay-cover.tsx`):** at the top of the check-in sheet's aside. Emerald (`bg-em-bg`, `text-em`, a check) "Stay covered" with "Covered by Acme Energy Ltd · room nights"; amber (`bg-am-bg`, `text-am`) "₦186,000.00 not covered yet" or, once approved, emerald "Pay later approved by Tunde Bello · ₦186,000.00". Under it, muted `num` lines: "Stay ₦336,000.00 incl. taxes", each payment counted ("Deposit ₦150,000.00 · transfer · matched"), a Paystack request waiting with its minutes left, a company short of credit in amber, and each typed transfer in amber with **Ask to confirm**. **Ask for Pay later** (or **Pay later and check in** for a GM or finance) sits in the block; "Waiting for Tunde…" in blue while an inbox request is out. The Room step's primary becomes **Take ₦186,000.00** until covered. The walk-in's Payment card and the Modify footer use the same amber line; Arrivals show **Covered** / the company (emerald badge) or "₦… to cover" (amber), In house **Pay later** (amber) or **Not covered** (rose). Reuses existing tokens only (CSS budget).
- **Money with currency:** `₦125,000.00`, `$85.00`. Foreign amounts show the NGN equivalent and FX rate in muted text (`≈ ₦131,750 at ₦1,550/$, CBN`). Compact form in stat cards (`₦12.5M`). Right-aligned, `tabular-nums`. Show whether a rate is tax-inclusive.
- **Dates:** `25 Nov 2026`; stays as `25–28 Nov 2026 · 3 nights`. Times in the property's time zone. Relative time for arrivals and ageing ("arriving in 2 hours", "45 days overdue").
- **Room and property photos:** lazy-loaded, `srcset`, with a meaningful `alt` ("Deluxe King room with city view").

## States
Every data view needs loading (skeleton), empty (illustration + action), filtered-empty (clear filters), error (message + retry), offline (cached data + "Last updated 14:32" + pending-sync count), and long content (truncate with a tooltip, or wrap).

## Accessibility (WCAG 2.2 AA)
- Text contrast ≥ 4.5:1 (≥ 3:1 for large text and UI parts), checked in both themes, including text on status-coloured tiles.
- Visible focus on everything interactive: the global `:focus-visible` rule draws a 2px `--ring` outline; don't remove it. Field borders use `--input` (3:1 against the surface). Full keyboard use (tape chart included), and focus is trapped in dialogs.
- Labels on every input. `aria-label` on icon-only buttons and tiles ("Room 204, dirty, vacant"). Errors linked with `aria-describedby`.
- Touch targets ≥ 44px on mobile, ≥ 48px on POS and housekeeping screens. Respect `prefers-reduced-motion`.

## Responsive
Design mobile-first. Test at 375px, 768px and 1280px (POS also at tablet landscape 1024px). No horizontal page scroll (the tape chart scrolls inside its own container). Tables hide secondary columns or switch to cards below `md`. Works in dark mode everywhere.
