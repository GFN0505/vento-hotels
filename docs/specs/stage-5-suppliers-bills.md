# Suppliers, bills and expenses

- **Status:** built (Stage 5 brick 6, 14 Dec 2026; approved in the Stage 5 plan row 6, owner 13 Dec 2026; ⚑ 10 and ⚑ 12 as recommended)
- **Stage:** 5 (brick 6 of `stage-5-plan.md`; brick 5, NRS e-invoicing, is shelved and nothing here depends on it)
- **Module:** Finance (payables)
- **Walkthroughs:** a new `docs/journeys/` walkthrough for Kunle entering, approving and paying a supplier bill and Tunde's petty cash at Victoria Island; the golden thread's supplier hop if it names one.
- **Screens:** #45 Bills, expenses, payment run (`APMain`), built as plain pages under Finance: **Suppliers**, **Bills**, **Petty cash**, and the **What we owe** report (AP ageing). Not inside the Ledger page.
- **Decisions:** 0040 (Stage 5 choices), 0027 (approvals inbox), 0004 (ledger), 0036 (closed days never change), 0021 (feature switches), 0005 (statutory rules are data), 0016 (private bucket).

## Problem
Supplier invoices arrive on paper and live in a drawer until someone pays them. The GM pays the fish man from petty cash with no receipt, nobody knows what is owed or what is overdue, WHT is forgotten, and a supplier's bank account can be changed quietly before a payment.

## Persona and job
- **Finance** (Kunle), laptop: keeps suppliers, enters and approves bills up to ₦5,000,000, records payments made at the bank, reads What we owe.
- **GM** (Tunde, Victoria Island), laptop or phone: enters bills, approves up to ₦500,000, spends and counts petty cash.
- **Owner** (Adaeze): approves any bill; gets the email when a supplier's bank account changes; sees petty cash differences on the daily report.
- **Storekeeper:** keeps suppliers and enters bills, which always need a GM or above.

## Success looks like
- Every supplier bill is in Vento with its due date; What we owe shows by supplier what is due and overdue in one look.
- No bill is approved by the person who entered it above their limit, and no payment is recorded on an unapproved bill.
- WHT is deducted at payment from the supplier's category, and the ledger balances without a manual journal.

## User flow
1. Kunle opens Finance › Suppliers › **New supplier**: Bariga Fresh Fish Ltd, TIN, RC number, bank, account number, WHT category "Supply of goods", payee type company (1 form).
2. Finance › Bills › **New bill**: supplier, company (Kora Hospitality Ltd), hotel (Victoria Island), supplier's invoice number, bill date, due date, lines (expense account, department, amount), input VAT if charged. **Save draft** or **Approve** (within his limit) or **Submit for approval** (above it).
3. Tunde enters a ₦850,000 diesel bill; it is over his ₦500,000, so it goes to the approvals inbox; Kunle approves with his PIN.
4. When paid at the bank, Kunle opens the bill › **Record payment**: from (bank account or the hotel's petty cash), date, reference, amount. WHT is worked out from the supplier's category and the rule in force and shown; net paid = amount − WHT. The bill moves to **Part paid** or **Paid**.
5. Tunde opens Finance › Petty cash (Victoria Island): float ₦100,000.00, balance, **New expense** (amount, account, department, note, receipt photo), **Top up** from the bank, **Count**.

## Acceptance criteria

### Main path
- **Supplier** (group-wide): name (unique among active, case-insensitive), TIN, RC number, contact (name, phone, email), address, bank (name, account number 10 digits, account name), WHT category (from the WHT rules) and payee type (company or individual). Archived with a reason, restored with a reason; never deleted. An archived supplier can't get new bills; its bills stay.
- **Supplier bank change:** changing the bank or account number of a supplier that has any bill raises a `setup_changed` exception (before/after masked to the last 4 digits) and emails the group's owners through Resend. A brand-new supplier doesn't.
- **Bill:** supplier, company, hotel (of that company), supplier's invoice number (unique per supplier, case-insensitive, among bills not void), bill date, due date (≥ bill date; default bill date + 30 days), lines (expense or asset account of that company, department, description, amount > 0), input VAT amount (optional, ≥ 0), total = lines + VAT. NGN only.
- **Statuses:** `draft → pending_approval → approved → part_paid → paid`, or `void` with a reason from draft, pending or approved with no payment. Drafts can be edited or discarded; nothing else is edited (void and re-enter).
- **Approval (⚑ 10):** limits live in the permission limits configuration: `bill.approve` GM ₦500,000, finance ₦5,000,000, owner and group admin any; storekeeper has none. The person who enters a bill approves it directly only if it is within their own limit. Otherwise **Submit for approval** creates an approval of kind `bill` in the inbox; the approver needs `bill.approve` with a limit covering the total and access to the hotel, never the person who entered it, with their PIN; the limit and the bill's state are re-checked when approved. Decline returns it to draft with the reason. A pending approval waits 30 days like a journal.
- **Payment (⚑ 12):** Vento records a payment made at the bank; it never moves money. From a company bank account of the bill's company or the hotel's petty cash; payment date (not before the bill date, not in a locked month), reference, gross amount ≤ open amount. **WHT** = gross × the rate of the supplier's WHT category in force on the payment date (the TIN-less rate when the supplier has no TIN), rounded half-up; shown before saving and editable down to ₦0.00 with a reason. Open amount = total − payments (gross). A payment can be reversed with a reason (a reversal, never a delete) and the status recomputes.
- **WHT rules:** dated configuration per category (e.g. supply of goods, contracts, services, rent, commission), rate with and without TIN, seeded **To verify** (⚑ 5). Payment isn't blocked by To verify; the bill and What we owe show "WHT rate to verify".
- **Petty cash:** one float per hotel, set up by finance (company, cash ledger account, float amount). Balance = top-ups − expenses − payments of bills from it ± count adjustments. **Expense:** date, amount, account, department, note, optional supplier, receipt photo (private bucket, short-lived link); refused if it would take the balance below ₦0.00. **Top up:** from a company bank account, amount, date, reference. **Count:** the counter types what's in the tin and Vento compares it with the balance, which stays on screen because the people who spend from the tin need it (the count isn't blind); a difference posts to cash over/short and, when not ₦0.00, is an exception `petty_cash_variance`.
- **Control accounts:** the accounts mapped as accounts payable, input VAT and WHT payable move only through bills, payments and petty cash. A manual journal (draft, edit or the approver's yes) that uses one is refused: "2010 Accounts payable moves only with supplier bills and payments. Enter a bill, or record or reverse a payment, instead." So AP in the ledger always agrees with What we owe. Bill, payment and petty cash journals are reversed from their own screens, never from the ledger.
- **Month locked while waiting:** if the bill's month is locked between the request and the approver's yes, the yes is refused with "Month is locked. Decline and re-date the bill."
- **What we owe** (report catalogue, AP ageing): per company and hotel, per supplier: not yet due, 1–30, 31–60, 61–90, over 90 days past due, total; open bills underneath; as of a date. Also on Finance › Bills as Due this week / Overdue counts.

### Organization isolation
- Every new table has `organizationId`; another group's ids give "not found". Suppliers are group-wide; bills, payments and petty cash belong to a company and a hotel.

### Property scoping
- Bills, payments and petty cash need access to their hotel; lists and What we owe show only the member's hotels. Suppliers are visible to anyone with `supplier.manage` or `bill.enter`.

### Permissions, limits and approvals
- New actions (plan's Controls): `supplier.manage` (finance, GM, storekeeper), `bill.enter` (finance, GM, storekeeper), `bill.approve` with limits (GM ≤ ₦500,000, finance ≤ ₦5,000,000, owner and group admin any), `bill.pay` (finance; owner and group admin), `petty_cash.spend` (GM, finance; owner and group admin). Petty cash setup and top-ups use `bill.pay`. All behind the `finance` switch, a personal sign-in (refused in a PIN session) and a connection. Void and payment reversal need a reason.

### Audit events
- `supplier.created`, `supplier.updated` (before/after, bank masked), `supplier.archived` / `supplier.restored` (reason); `bill.created`, `bill.updated`, `bill.discarded`, `bill.submitted`, `bill.approved` (approver), `bill.declined`, `bill.voided` (reason); `bill.payment_recorded`, `bill.payment_reversed` (reason; WHT override reason); `petty_cash.set_up`, `petty_cash.expense`, `petty_cash.topped_up`, `petty_cash.counted` (expected, counted, difference).

### Leakage exceptions
- `setup_changed` for a supplier bank change (with the owners' email); `petty_cash_variance` for a count difference. Both on the owner's daily report.

### Offline behaviour
- Needs a connection (standard offline state); nothing queues.

### Business date
- Bills and payments post on their own dates (bill date, payment date, expense date), refused in a locked month (brick 1) and never into a day already in a closed night audit journal: they are separate journals, so closed days never change. Due dates and ageing use calendar dates in `Africa/Lagos`.

### Tax lines
- Input VAT on the bill posts to an input VAT account (a new system account in the chart if brick 1's chart has none). WHT payable from payments. No output tax.

### Foreign currency
- NGN only (no foreign bills, plan's Left out).

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Duplicate invoice number for the supplier: "Bariga Fresh Fish Ltd already has bill INV-2041." Payment above the open amount, before the bill date, in a locked month: refused with the reason. Void after a payment: refused ("Reverse the payment first"). Archived supplier, archived hotel: can't be picked. Petty cash not set up: "Set up petty cash for this hotel" (finance). Empty lists with a **New** action.

## Behind the scenes
- **Ledger (one journal per event, source `bill` / `bill_payment` / `petty_cash`, balanced per company, append-only, like brick 3):** approved bill: Dr each line's account by hotel and department, Dr input VAT, Cr accounts payable. Payment: Dr accounts payable (gross), Cr bank or petty cash (net), Cr WHT payable. Petty cash expense: Dr account, Dr input VAT if any, Cr petty cash. Top up: Dr petty cash, Cr bank. Count difference: Dr/Cr cash over and short, Cr/Dr petty cash. Void of an approved bill and payment reversal post reversing journals. Accounts are the company's mapped system accounts (accounts payable, input VAT, WHT payable, cash over and short); missing mapping refuses with "Map {account} in the chart of accounts first".
- **Night audit:** nothing new.
- **Jobs:** the owners' email on a supplier bank change goes through the existing message send job.
- **Import:** `suppliers` kind on the data import framework, with optional open bill columns (invoice number, company, hotel, bill date, due date, open amount); each open bill comes in approved as an opening balance (one line to opening balance equity; no journal before the company's ledger opening balances, whose accounts payable must equal the open bills; Dr opening balance equity, Cr accounts payable after them: changed by the opening checks, 15 Dec 2026, see `stage-5-finance-home.md`), idempotent, undoable within 24 hours. Because it posts with no second person, only someone whose `bill.approve` has no limit (the owner or a group admin by default) may bring rows with an open bill; for anyone else those rows are row errors ("Only the owner or a group admin brings in open bills…") and suppliers without a bill still come in.

## UI copy
Follow `ux-writing`. **Suppliers**, **New supplier**, **Bills**, **New bill**, **Save draft**, **Approve**, **Submit for approval**, "Over your ₦500,000.00 limit. A GM, finance or the owner approves it.", **Record payment**, "WHT ₦… (5%, supply of goods) · Net paid ₦…", **Void bill**, **Petty cash**, **New expense**, **Top up**, **Count cash**, "Counted ₦… · Expected ₦… · Short ₦…", **What we owe**, Due this week, Overdue, Draft, Waiting for approval, Approved, Part paid, Paid, Void. Email subject: "Bank details changed for Bariga Fresh Fish Ltd".

## Out of scope
- Paying from Vento (bank transfers, Paystack Transfers) or a payment run file for suppliers
- Purchase orders, receiving and `bill_over_order` (brick 10); bank statement matching of debits (brick 7)
- Remittances and WHT credit notes for suppliers (brick 8); recurring bills; supplier portal; foreign-currency bills; NRS e-invoicing

## Tests
- Service: supplier CRUD, archive, unique name, bank change raises `setup_changed` and an email only when the supplier has bills; bill invoice number unique per supplier; approve within limit; above limit goes to the inbox; nobody approves their own; limit and state re-checked at approval; decline; void rules; ledger journals balance for bill, payment with WHT, reversal, void, petty cash expense, top up, count; WHT with and without TIN and override with reason; payment caps and locked month; status recompute; What we owe buckets; petty cash below zero refused and count variance exception; parallel expenses against one float and parallel payments against one bill; key replays for payments, reversals, expenses, top ups and counts; approver limit lowered after the request; manual journals refused on the payables control accounts; open bills in the import refused below an unlimited `bill.approve`; import of suppliers with open bills and undo; property scoping and cross-organization.
- e2e (desktop and phone): Kunle enters a bill and approves it, records a payment with WHT and sees it Paid; Tunde records a petty cash expense.
- Accessibility lines for Suppliers, Bills, a bill, Petty cash and What we owe, light and dark.

## Demo seed
Suppliers Bariga Fresh Fish Ltd and Mainland Diesel Supply Ltd (fictitious), with three bills at Victoria Island: one **Paid** with WHT deducted, one **Waiting for approval** (Tunde entered it above his limit), one **Overdue**. Victoria Island petty cash with a ₦100,000.00 float and a couple of expenses. A one-off `apps/api/src/seed/suppliers-bills-once.ts` does the same on an already-seeded database, idempotently.
