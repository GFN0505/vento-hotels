# Finance for owners: the money at a glance

- **Status:** built (approved by the owner 14 Dec 2026)
- **Stage:** 5 (small brick right after brick 6)
- **Module:** Finance
- **Walkthroughs:** `owner-morning.md` (new step: Finance), `supplier-bills.md` (tabs renamed)
- **Screens:** Finance overview (new, pattern from #15 and ExecHome tiles); Ledger and journals (#15) moves under Accounting
- **Decisions:** 0021 (feature switches)

## Problem
Finance opens straight into the Ledger: journals, a chart of accounts, months. The owner and the GM aren't accountants. They open Finance to find out whether the hotel made money this month, how much cash there is, who owes us and whom we owe. Today they get lost in accounting terms.

## Persona and job
- **Owner (Adaeze), GM:** once a day or a few times a week, on a phone or laptop, "how is the money?" for one hotel or the whole group, then a tap into the page behind any figure.
- **Finance, accountant:** keep the books exactly as today, one click further in (Accounting).

## Success looks like
- The owner reads revenue, expenses, profit, cash and what's owed for the selected hotel in one screen, with no accounting words, in under 2 seconds on a mid-range phone.
- Every figure is one tap from the page behind it.
- Nothing an accountant can do today is lost or more than one extra click away.

## User flow
1. Adaeze opens **Finance** (Kora Victoria Island selected). The overview shows this month so far against last month to the same day: **Sales** (revenue), **Costs** (expenses), **Profit**; then **Cash** (in the bank, in petty cash), **Owed to us** (companies and guests on account, with overdue), **We owe** (supplier bills, with due this week and overdue). 1 click.
2. She taps **Owed to us** → Corporate accounts. Taps **We owe** → Bills (Overdue or Due this week filter). Taps **Profit** → the Profit and loss report for this hotel and month. 1 click each.
3. She switches to **All hotels**: the same figures add up across the hotels she may see.
4. Kunle (finance) opens Finance, picks **Accounting ▾ → Journals**: the Ledger page as today.

## Acceptance criteria

### Main path
- Given a person with `ledger.view` or `pnl.view`, when they open `/finance`, then they see the overview for the selected hotel, or for every hotel they may see when **All hotels** is selected.
- The period is the month of the selected hotel's business date (for All hotels, the latest business date among them), from the 1st through the last closed business date, because the ledger posts after night audit. The header says "December so far, to 13 Dec". Last month is the same days of the previous month (1–13 Nov); each figure shows the change in words ("₦1.2m more than this time last month"). With All hotels the period ends at the latest closed date among them, so a hotel whose night audit is behind adds fewer days than the others (its figures run to its own last close). The Profit and loss report a tile opens covers the whole month, so journals dated after the last closed date (a manual journal, an accrual) show there before they count on the tiles.
- **Sales / Costs / Profit** (API `moneyIn` / `moneyOut` / `profit`): from posted ledger lines (income and expense accounts) tagged with the hotel(s), for every company those hotels belong to, leaving out opening-balance journals (a go-live trial balance can carry the year's income and expenses to date). Lines with no hotel are counted only in All hotels. Profit = sales − costs. They are earned and incurred (accrual), not cash: a line under the card says "Sales and costs are what was earned and incurred, paid or not, before VAT, consumption tax and service charge." Amounts use the decimal helpers, ₦ with no kobo on the tiles (full amount in the tile's accessible name).
- **Not counted yet:** income held in Suspense in the period (the net credit of the period's Suspense lines in scope, charge-code lines and manual journals only; unmapped payment methods, taxes and terminals aren't sales): "₦7,442 of sales not counted yet: in Suspense", with **Map charge codes** (Account mapping, the company holding most of it, unmapped only) for `ledger.setup`.
- **Missing costs**, only when the data shows the gap: "No wages in the books for this period yet, so profit is before wages." when something is posted in the period but nothing on the standard chart's wage accounts (`WAGE_ACCOUNT_NUMBERS`: 6010 Salaries and wages, 6020 Employer pension; payroll isn't built); "No cost of food and drink in the books for this period yet, so profit is before it." when the period has food or beverage income (line or account department) and no food or beverage expense.
- **Opening balances:** when the month has opening-balance journals on income or expense accounts in scope, a note reads "Opening balances from go-live aren't counted here; the P&L includes them." (the P&L report the figures open counts them in its month).
- **Comparison with an empty period:** when nothing is posted in the comparison days (the month before go-live), each figure reads "Nothing in the books for 1–13 Nov to compare" instead of a change.
- **Cash:** in the bank = ledger balance of the accounts the company's bank accounts are mapped to, every posted journal to the company's current business date (bank payments, bank charges and tax remittances post on their own date, not at night audit, so stopping at the last close left a payment made since in the balance), for the hotels' companies (a bank account belongs to a company, so a single hotel shows its company's bank balance, labelled "Kora Hotels Ltd's bank accounts"); each company's balance runs to its own business date, so the line reads "Kora Hospitality Ltd's bank accounts, to 8 Dec" (several companies on different dates: "each to its business date"); under it, "Matched with the statement to 30 Nov" (the last day of the latest month signed off in Finance › Bank for every mapped account the balance reads (active ones, and archived ones whose ledger account still has a balance), the earliest among the companies shown), "Some accounts not matched with the statement yet" or "Not matched with the statement yet"; petty cash = the petty cash balance of the hotel(s) today.
- **Owed to us:** open city ledger balances of the hotel(s) now, total and overdue (past terms).
- **We owe:** open supplier bills of the hotel(s) now (approved and part paid, less paid), total, due in the next 7 days and overdue.
- Each tile links to the page behind it: Sales, Costs and Profit → the `profit_and_loss` report (hotel or company, this month); Cash in bank → Finance › Bank for `bank.reconcile`, else the trial balance for the month the balance runs to; Petty cash → Finance › Petty cash; Owed to us → Corporate accounts; We owe → Finance › Bills with the overdue filter.
- **Tabs:** Overview, Bills, Suppliers, Petty cash, and **Accounting** as a menu button: Journals, Chart of accounts, Account mapping, Months (the Ledger page's tabs, now at `/finance/accounting`), Trial balance and Profit and loss (the report viewer). Each item shows only with its permission. Old `/finance?tab=…` links redirect to `/finance/accounting?tab=…`.
- A person with neither `ledger.view` nor `pnl.view` (a storekeeper, someone limited to bills) lands on their first tab, as today.
- **Owner's menu:** the owner no longer sees the staff "doing" screens My rooms, Inspections, Room checks, Lost and found and Restaurant & bar in the menu (group admins keep everything; the owner still reaches them through Preview as role). Guest inbox stays. Finance's tagline reads "Sales, costs, cash and what's owed".

### Organization isolation
- One read-only summary endpoint; every query filters by the organization from the auth context. A guessed property id from another organization returns not found.

### Property scoping
- A member limited to some hotels sees only those hotels' figures; All hotels sums only them. Bank balances show only for companies all of whose hotels the person may see; otherwise that tile reads "Not available for your hotels".

### Permissions, limits and approvals
- Overview: `ledger.view` or `pnl.view` (`FINANCE_OVERVIEW_READERS`: owner and finance have both; a GM has `pnl.view`, not `ledger.view`, and sees their own hotels). Cash in the bank also needs `ledger.view`. Each tile also needs its own reader: owed to us needs a city ledger reader, we owe needs a bill reader, petty cash needs `petty_cash.spend` or `bill.pay`. A tile the person can't read isn't shown. The `finance` feature switch gates the whole area, as today. Read only: no limits or approvals.

### Audit events
- Not relevant (read only).

### Leakage exceptions
- Not relevant.

### Offline behaviour
- Finance is online only, as today: the offline banner shows and the last loaded figures stay on screen.

### Business date
- See Main path: the period follows the business date, never the wall clock. Before the first night audit of the month the overview shows last month in full, labelled so.

### Tax lines
- Revenue and expenses are the ledger's income and expense accounts, so they exclude VAT, consumption tax and service charge payable (those are liabilities). Not otherwise relevant.

### Foreign currency
- Ledger amounts are already in NGN. Not otherwise relevant.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Finance on but the ledger not posted yet: the first three tiles read "Nothing in the books for this month yet", with a link to Accounting for finance.
- No bills, no city ledger: "Nobody owes us anything" / "We don't owe any suppliers".
- Loss: profit shows as a negative amount in the danger token with "Loss" in words, never colour alone.
- Loading: skeleton tiles; error: a retry panel.

## Behind the scenes
- **Folio postings:** none.
- **Night audit:** none; the overview reads what brick 2 posted.
- **Ledger:** read only; no new tables. One endpoint `finance.overview({ propertyId | null })` returns each section or `null` when not readable.
- **Jobs:** none.
- **Notifications:** none.

## UI copy
- Page title: **Finance**. Header: "{Hotel} · December so far, to 13 Dec".
- Tiles: **Sales**, **Costs**, **Profit** (or **Loss**), **Cash in the bank**, **Petty cash**, **Owed to us**, **We owe**.
- Bar: "Costs were 72% of sales". Hint: "Sales and costs are what was earned and incurred, paid or not, before VAT, consumption tax and service charge."
- Notes: "₦7,442 of sales not counted yet: in Suspense" · **Map charge codes**; "No wages in the books for this period yet, so profit is before wages."; "No cost of food and drink in the books for this period yet, so profit is before it."; "Nothing in the books for 1–13 Nov to compare".
- Bank: "Matched with the statement to 30 Nov" / "Not matched with the statement yet".
- Comparisons: "₦1.2m more than this time last month", "₦300k less than this time last month", "Same as this time last month".
- Under Owed to us: "₦450k overdue". Under We owe: "₦120k due this week · ₦80k overdue".
- Tabs: **Overview**, **Bills**, **Suppliers**, **Petty cash**, **Accounting**.

## Out of scope
- Taxes due (brick 8), charts and trends, budgets, year to date, exports.
- Any new accounting behaviour: the Ledger page, reports and their permissions stay as they are.

## Open questions
None.

## As built: accounting check (15 Dec 2026)
An accountant's reconciliation of the overview against the books on the demo group (business date 8 Dec, last close 7 Dec), as the owner:

| Figure | Agrees with | Notes |
|---|---|---|
| Sales / Costs / Profit, each hotel and All hotels | `profit_and_loss` for the hotel or company and the trial balance's income and expense accounts | Same posted lines. Differences that are by design: the tiles stop at the last close, the report covers the whole month; lines with no hotel only in All hotels (and the company P&L); opening-balance journals are left out of the tiles (they're in the report's month), and the overview says so ("Opening balances from go-live aren't counted here; the P&L includes them.") when the month has any. Draft and pending journals are in neither. Reversals net in both. |
| Cash in the bank | Trial balance, the bank accounts' ledger account | Each company runs to its own business date (shown per company). The reconciliation date reads the same accounts as the balance, archived ones still holding money included. Fixed: it stopped at the last close, so the 8 Dec VAT payment of ₦3,280,000 was still in the balance (₦48,583,410 against the trial balance's ₦45,303,410). It now runs to the company's business date. The link opened the results' month's trial balance; it now opens the month the balance runs to. |
| Petty cash | Finance › Petty cash and the petty cash account | Agrees. |
| Owed to us | Corporate accounts › Owes, same function | Differs from the city ledger control by the receipts and WHT recorded on the open business date (posted at that night's audit) and by demo data written on dates never closed. Fixed (opening checks): the demo closes and posts Kora Victoria Island's D−6 (Mr Okonkwo's check-out and Acme's KHL-000118, ₦540,000.00), so only the open business date differs. Fixed (owner, 15 Dec 2026): every opening invoice names its hotel (the import requires one; migration 0081 gave those of a one-hotel company theirs, and `apps/api/src/seed/opening-invoice-hotels-once.ts` gives the demo's Acme invoices Kora Victoria Island), so each hotel's Owed to us adds up to All hotels. An opening invoice still without a hotel counts only where every hotel of its company is in view, as a credit does; accounts in credit aren't in Owes. |
| We owe | Finance › Bills and What we owe (same open amount: total less gross payments, so WHT withheld counts as paid) | WHT withheld is owed to the tax authority, on the Tax tab, not here. Differed from the payables control: the demo's opening trial balances carried ₦15,950,000.00 of accounts payable with no opening bills behind it, and the import let a trial balance carry AP while opening bills also posted their own. Fixed (opening checks): see below. Due dates count from the Lagos calendar date, as the Bills page does. |

**Opening checks (fixed, 15 Dec 2026).** The subledgers are the detail behind the opening trial balance and never post a second time (DOMAIN "Opening balance", `apps/api/src/ledger/opening.ts`):
- *Accounts payable.* Opening bills from the suppliers import post no journal while the company has no ledger opening balances; the trial balance's accounts payable must then equal the open bills not yet in the ledger, or it is refused ("Accounts payable is ₦… but the company's open bills in Vento come to ₦…"), so a trial balance loaded first can't carry AP with no bills behind it. An opening bill brought in after the trial balance posts once, Dr opening balance equity, Cr accounts payable; voiding an opening bill with no journal after it posts Dr accounts payable, Cr opening balance equity. Migration 0080 lets an approved opening bill have no journal.
- *Stock.* The same gap: the trial balance didn't check stock against opening stock, and opening stock after it could take the stores past the ledger. Now each stock account must carry at least the opening stock already in the stores, and opening stock after the trial balance is refused past the account's balance (`OPENING_OVER_LEDGER`). Not equality, because stores go live hotel by hotel, often after the ledger.
- *City ledger* was already checked when its openings come first. Fixed (owner, 15 Dec 2026): the city ledger control must equal the opening invoices not yet in the ledger, and an opening invoice added after the trial balance posts once, Dr 1220, Cr 3030 (source `opening_invoice`), its undo reversing it, under the company's ledger lock (`apps/api/src/city-ledger/opening.ts`, migration 0081).
- *Demo.* Each hotel's open bills come in with the suppliers import before the trial balances (₦7,450,000.00 / ₦3,900,000.00 / ₦4,600,000.00, `apps/api/src/seed/opening-bills.ts`); Kora Abuja and Kora Port Harcourt get a main store holding their companies' 1310 and 1320; Victoria Island's D−6, the only earlier date with activity, is closed and posted (dates with nothing on them stay unclosed: nothing to post). Every company's city ledger, payables and stock then agree with 1220, 2010 and 1310/1320 except the receipts and WHT on the open business date (`demo.test.ts`). `apps/api/src/seed/opening-checks-once.ts` does the same on a database seeded before, idempotently.
- *Opening invoices name a hotel (15 Dec 2026).* Before: Acme's ₦3,880,000.00 open on its two opening invoices showed at both Kora Victoria Island and Kora Ikeja GRA, so the hotels' Owed to us came to ₦20,250,000.00 against All hotels' ₦16,370,000.00. After `opening-invoice-hotels-once.ts` (and on a fresh seed): Victoria Island ₦4,420,000.00, Ikeja GRA ₦0.00, Abuja ₦0.00, Port Harcourt ₦11,950,000.00, adding up to All hotels' ₦16,370,000.00; 1220 unchanged.
- Tests: `apps/api/src/imports/data/opening-controls.test.ts` (bills and stock first, then the trial balance; the trial balance first, then bills and stock; a later bill, a void and an undo; the same for city ledger opening invoices, with an undo racing the trial balance); `corporate/accounts.test.ts` and `finance-overview/overview.test.ts` (hotels add up to All hotels; a hotel-less opening invoice only in All hotels); `seed/demo.test.ts`.

Regression tests in `apps/api/src/finance-overview/overview.test.ts`: the bank tile equals the trial balance with a payment after the last close; opening balances stay out of sales, with the note; an archived account still holding money keeps the bank "not matched"; Suspense, missing wages and cost of sales, the empty comparison period and the bank reconciliation date.
