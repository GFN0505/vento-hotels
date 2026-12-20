# Role homes and polish

- **Status:** draft
- **Stage:** 5 (close-out brick, before go-live)
- **Module:** Platform (Home), reading every built module
- **Walkthroughs:** `owner-morning.md` (Home), `front-desk-morning.md` (Home), `room-attendant-shift.md` (Home), `waiter-dinner-service.md` (Home); any other walkthrough step that opens on Home
- **Screens:** Home: ExecHome (group), GMHome (one hotel), their Mobile and Dark exports in `docs/design/export/`
- **Decisions:** none new. Research: `docs/research/role-homes.md`

## Problem
Staff open Vento on Home, and the owner judges the product by it. Today only front desk, the GM, housekeeping, the attendant and maintenance see real figures. Every other role sees tiles that say which module will bring them, even though those modules have now shipped: restaurant and bar, stores, purchase orders, requisitions, finance, employees, payroll, rosters and leave. The owner's Home also leads with month-to-date money and room performance, which belong to Finance and Analytics.

## Persona and job
Every role opens Home at the start of a shift and through the day to see what needs doing now and how today is going. Managers use a desk PC or a phone. Floor staff (attendants, waiters, maintenance) use a shared Android phone or tablet.

## Success looks like
- Every role's Home shows real figures from the modules that are built and switched on. No placeholder tile is left.
- The most important figure or the next task is readable in under 3 seconds, top left, with a comparison or a progress line.
- Every figure opens the list behind it.
- Home shows today's work and the day's figures. Money totals and room performance stay in Finance and Analytics. A manager's Home may link to them, but doesn't copy their figures.

## The homes
Each Home answers one question (research §2). Figures follow the selected hotel; group-wide roles (owner, group admin, viewer, and finance or HR at more than one hotel) also get **All hotels**, which sums or lists per hotel.

| Role | Question | Lead with | Then | Needs you now |
|---|---|---|---|---|
| Owner, viewer | Is every hotel running today, and is anyone slipping? | Per hotel today: arrivals and departures with progress, in house tonight, rooms out of order | Exceptions yesterday by type (the owner's report), approvals waiting | Approvals waiting on the owner, hotels whose night audit didn't run, unbalanced shifts |
| Group admin | Is the group set up and running? | Setup health: invites pending, devices offline or not synced, hotels not live, switches | The owner's day figures | Same as owner, plus setup steps |
| General manager | Will today go smoothly at my hotel? | Arrivals, departures, in house (progress), rooms ready vs arrivals to come | House status, open bills, staff on duty vs roster, requisitions waiting | Arrivals without a room, departures with a balance, urgent work orders, discrepancies, approvals |
| Revenue manager, sales | Bookings picture today | Arrivals and in house tonight, bookings made today, cancellations today | Rooms left per type tonight | Rate pushes failed, waiting OTA bookings |
| Front desk | Is every arrival going into a ready room, every departure settled? | Arrivals left, departures left (progress) | Rooms ready vs arrivals to come, in house tonight, balance due on departures | Arrivals without a room, ID still to capture, deposits not received |
| Housekeeping supervisor | Will rooms be ready for arrivals? | (built, Stage 2 brick 13) | | |
| Room attendant | Which room next? | (built) | | |
| Maintenance | What's broken that costs a room or a guest? | (built), plus diesel and preventive due where the data exists | | |
| F&B manager (also the kitchen and bar lead) | Is service running clean today? | Open bills and covers today, per outlet | Tickets at the pass and oldest ticket age, 86'd items, kitchen and bar requisitions | Bills open past closing, voids and comps today with names, approvals waiting |
| Waiter (and bar staff) | What do my tables need? | My open checks / tables | Tickets sent and not bumped, checks waiting for the bill | A check open over 90 minutes |
| Cashier | What's left before my shift closes? | Shift status (open since), open bills to settle | Payments taken by method by **count**, transfers to confirm | Never the expected drawer total (blind count) |
| Storekeeper | What must I issue, receive or count today? | Requisitions to issue, deliveries due today | Items below reorder level, counts waiting | Urgent requisitions, deliveries short |
| Finance | Did yesterday close cleanly? | Night audit status per hotel, unmatched payments by age | Unbalanced shifts, bills to approve or pay, statements to send | Items waiting on finance (inbox count) |
| HR | Is every shift staffed and payroll on time? | Staff on duty vs roster today, next payroll with a countdown | Leave waiting, absences today, contracts ending in 30 days | Staff missing bank or pension details before payroll |

The kitchen has no sign-in role: the kitchen display is its screen (Stage 3 brick 3). Bar staff sign in as waiters or cashiers. No new roles.

## Rules
- **Switched-off modules don't show.** A tile, attention line or quick action whose module is off for the group (decision 0021) isn't rendered; rosters stay behind their own switch.
- **Permissions decide tiles.** A tile only shows when the person can open the list behind it; the server checks every read.
- **No money totals or room performance on Home.** Counts, progress and today's work only; the owner's exceptions strip keeps its naira totals (it's the leakage view, not Finance). No ADR, RevPAR, revenue month-to-date or occupancy trends.
- **Honest time.** Every block says its basis ("Business date 25 Nov", "Live", "As of 07:42") and keeps the last good copy on the device, as the Stage 1 home reads do.
- **Phone first for floor staff:** one column, 48px targets, no charts.
- **Looks:** rich and classy (the owner's "simple" means simple flows, never plainer screens): the designs' hero tiles, progress bars, status colour only for exceptions, light and dark, 375px up.
- **Speed:** first-page CSS is at its 17.5 KB limit, so Home's new styling lives in lazily loaded role components, or the budget is raised with the owner's OK in the PR.

## Acceptance criteria
### Main path
- Given Adaeze (owner) on All hotels, when she opens Home, then she sees each hotel's day, approvals waiting and yesterday's exceptions, and choosing Kora Victoria Island narrows every figure to it.
- Given each demo role, when they sign in, then their Home shows only real figures from built, switched-on modules, each opening its list.
### Organization isolation
- Every home read filters by the organization from the session.
### Property scoping
- A member limited to one hotel gets that hotel's figures only; All hotels shows only their hotels.
### Permissions, limits and approvals
- Reads only. Each home read requires the permission of the module it summarises; missing permissions drop the tile, never error the page.
### Audit events
- Not relevant (reads only).
### Leakage exceptions
- The owner's and GM's exceptions come from the owner's daily report (no second calculation).
### Offline behaviour
- Home shows the last good copy with its time; floor homes keep the outbox count.
### Business date
- "Today" is the hotel's business date; "yesterday" is the last closed business date.
### Tax lines / Foreign currency / Availability locking
- Not relevant.
### Empty, error and edge cases
- A hotel not live yet shows its setup checklist. A role with nothing waiting shows a calm "Nothing needs you" line, not an empty box. A failed read shows that block's retry, not a broken page.

## Polish
`docs/specs/polish-backlog.md` is cleared in this brick: each item is fixed, marked done, or moved out with a one-line reason (security items to the pre-pilot security audit, larger features to after go-live per the lean-core rule).

## Built
One read, `home.work` (parts per role; tiles a person can't open come back empty and drop), lazy-loaded with its own stylesheet; housekeeping, attendant and maintenance Homes keep their own reads and attention card. Every other Home is one shape: a hero with its basis ("Business date … · as of …"), **Needs you now** (the only attention list, with one calm line when nothing waits; on a phone right under the hero), at most four tiles, one list. No "Your workspace" tiles (the sidebar does that job). No Home shows ADR, RevPAR, revenue or occupancy trends; the owner's exceptions strip keeps its naira totals. Demo person in brackets (password `DEMO_PASSWORD`).
- **Owner and viewer, All hotels** (`adaeze`): arrivals, departures, in house, rooms out of order and approvals summed across the group; Needs you now: approvals, hotels whose night audit didn't close yesterday, cashier shifts with a difference in the last 7 days, setup still to do (invites, hotels without shared devices); "Each hotel today" cards in a 2-column grid (a click opens that hotel); exceptions strip. One hotel: the GM's Home. No viewer in the demo.
- **Group admin, All hotels** (`tolani`): the owner's view, with Setup health tiles (invites pending, devices quiet for a day, hotels not live, modules off).
- **GM and the owner at one hotel** (`tunde`): hero arrivals, departures and in house, each with its progress; Needs you now: arrivals without a room, departures with a balance, bills past closing, overbooked or blacklisted bookings, discrepancies, urgent work orders, approvals, setup, a business date behind the calendar; tiles: night audit, exceptions yesterday, open bills, staff on duty (rooms ready for arrivals when rosters are off).
- **Front desk** (`chiamaka`, `ibrahim`; `ifeoma` at Ikeja): hero arrivals to come with check-in progress and departures due; Needs you now: arrivals without a room or not paid for, ID photos to capture, balances, guests past check-out, overbooked or blacklisted bookings; tiles: rooms ready for arrivals, departures with a balance, rooms left tonight, your shift.
- **Revenue manager and sales** (`sade`; no sales demo person): heading "Bookings at …"; hero bookings made today (cancellations beside it); arrivals, in house tonight, rooms left; rooms left by type; Needs you now: failed rate pushes, OTA bookings waiting.
- **F&B manager** (`femi`): hero open bills (covers, billed); tickets at the pass (oldest age as "1 h 10 min", amber after 20 min), 86'd items, voids and comps today, kitchen and bar requisitions; by outlet; Needs you now: bills past closing, who voided or comped, approvals. Voids, comps and names come back only with `leakage.view` or `pos.void_after_send`.
- **Waiter** (`emeka`, phone): compact banner, no hotel card; hero your open tables; open checks ("Table 7", or "Table 7 · Check 41" when a table has two checks); sent not ready yet and waiting for the bill in one row; Needs you now: a table open over 90 minutes.
- **Cashier** (`halima`): banner action Open shift; hero your shift (open since, open elsewhere, or not open with an Open shift button); bills to settle, payments taken by count and method, never the expected drawer total; Needs you now: "Open your shift. Count your float to start taking payments."
- **Storekeeper** (`musa`): hero requisitions to issue (RQ-VI-0002 in the demo; RQ-VI-0003 waits for Femi); deliveries due today, below reorder level, counts waiting; Needs you now: requisitions from earlier days, overdue or short deliveries.
- **Finance** (`kunle`, All hotels or one): hero night audit closed x of n; payments not matched, shifts with a difference, bills to approve, approvals; night audit by hotel; Needs you now: an audit that didn't run, payments unmatched too long, overdue supplier bills.
- **HR** (`yetunde`, All hotels or one): hero staff on duty against the roster (staff count when rosters are off); payroll countdown per company ("11 days to go"), leave waiting, staff (an employee at two hotels counts once on All hotels); Needs you now: payroll near its date and not approved, missing bank or pension details, people absent.
