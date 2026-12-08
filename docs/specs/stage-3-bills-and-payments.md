# Stage 3 brick 5: bills, splits and payments

Plan row 5 of [stage-3-plan.md](stage-3-plan.md). A waiter bills a table, splits it by seat or by moving items, merges two checks and prints the bill; a cashier takes cash, POS terminal or transfer on her open shift, offline too, and prints the receipt. Post to room is brick 6.

**Decided (owner, 8 Dec 2026):** ⚑ 4, as recommended: a transfer works offline with its reference and shows **Not confirmed** until it is matched.

## Rules
- Status: `open → billed → paid`, or `merged`. A paid or merged check leaves the table map. A billed check still occupies its table.
- **Bill** (`pos.check.bill`, `pos.order`): the first print makes the check billed and freezes what the total includes (net + each tax line + rounding = the all-in total, backed out by the rules in force). Every later print is a reprint: counted, audited, printed "REPRINT · copy n", and a `pos_bill_reprinted` exception. Changing a billed check (add, remove, comp, split, merge) takes the bill back to open, so the next print is a new bill, not a reprint. An empty check has nothing to bill. Outlets whose prices exclude taxes can't be billed yet (see Not built).
- **Split** (`pos.check.split`): each part is a new check on the same table, made on the tablet, with the chosen lines moved onto it whole (nothing is repriced, so the checks add up to the original to the kobo). Something must stay on the original. Not allowed once a payment is on the check. Split by seat is the same command with one part per seat but the first.
- **Merge** (`pos.check.merge`): all lines of one check move to another at the same outlet, which keeps its table; the first becomes `merged`. Covers add up (max 20). An audit event.
- **Pay** (`pos.check.pay`, `payment.take`; a waiter can't): cash, POS terminal (12-digit RRN, a terminal of the hotel) or bank transfer (session reference), naira only, on the taker's own open shift at the hotel. The payment's id is the tablet's. Part payments are fine; amounts above what is owed are refused; the check closes when nothing is left. Change on cash is worked out on the screen, not recorded (the payment is what was applied). References are unique per method across the group, as at the desk. Paystack stays off at the outlet.
- A transfer is **Not confirmed** until matched; POS terminal payments and transfers go into the matching queue (restaurant checks show as "Calabash restaurant · Table 7", "Check 42"). Matching works without a folio.
- Two offline checks for one table are both kept (they were separate commands).
- Replays: bill, split and merge record their key in `pos_check_commands`; a payment is found by its id.

## Data (migration 0049)
`pos_checks`: status `billed/paid/merged`, `billed_at`, `bill_copies`, `taxes` (jsonb), `paid_at`, `split_from_id`, `merged_into_id`. `payments`: `folio_id` nullable, `pos_check_id`, a check that exactly one of them is set. `pos_check_lines`: tickets are referenced through the hotel (`property_id`), so a sent line can move to another check. New `pos_check_commands`.

## Screens
On the order screen, **Bill** opens the bill sheet (lines, what the total includes, payments so far): Print bill / Print again, Split, Merge, Take payment (cashier, F&B manager, GM). Split, Merge and Pay are dialogs. 80mm bill and receipt are built from the check on the tablet, so they print offline. Lazy-loaded.

## Not built (needs the owner's OK)
- Outlets with prices **excluding** taxes: Bill is refused with a message; the all-in outlets (the demo's) work.
- A mistaken payment can't be undone from the outlet yet; a manager can't confirm a check's transfer directly (matching only).
- No history panel, no outlet drawers or shifts (brick 9, later), no ledger posting (brick 8).

## Tests
`apps/api/src/pos/bills.test.ts` (bill/reprint, split, merge, pay by each method, shift, isolation), `order-model.test.ts`, e2e `bills-and-payments.spec.ts` (desktop with offline, phone), accessibility lines light and dark.
