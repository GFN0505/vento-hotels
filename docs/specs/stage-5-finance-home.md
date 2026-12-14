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
1. Adaeze opens **Finance** (Kora Victoria Island selected). The overview shows this month so far against last month to the same day: **Money in** (revenue), **Money out** (expenses), **Profit**; then **Cash** (in the bank, in petty cash), **Owed to us** (companies and guests on account, with overdue), **We owe** (supplier bills, with due this week and overdue). 1 click.
2. She taps **Owed to us** → Corporate accounts. Taps **We owe** → Bills (Overdue or Due this week filter). Taps **Profit** → the Profit and loss report for this hotel and month. 1 click each.
3. She switches to **All hotels**: the same figures add up across the hotels she may see.
4. Kunle (finance) opens Finance, picks **Accounting ▾ → Journals**: the Ledger page as today.

## Acceptance criteria

### Main path
- Given a person with `ledger.view` or `pnl.view`, when they open `/finance`, then they see the overview for the selected hotel, or for every hotel they may see when **All hotels** is selected.
- The period is the month of the selected hotel's business date (for All hotels, the latest business date among them), from the 1st through the last closed business date, because the ledger posts after night audit. The header says "December so far, to 13 Dec". Last month is the same days of the previous month (1–13 Nov); each figure shows the change in words ("₦1.2m more than this time last month"). With All hotels the period ends at the latest closed date among them, so a hotel whose night audit is behind adds fewer days than the others (its figures run to its own last close). The Profit and loss report a tile opens covers the whole month, so journals dated after the last closed date (a manual journal, an accrual) show there before they count on the tiles.
- **Money in / Money out / Profit:** from posted ledger lines (income and expense accounts) tagged with the hotel(s), for every company those hotels belong to. Lines with no hotel are counted only in All hotels. Profit = money in − money out. Amounts use the decimal helpers, ₦ with no kobo on the tiles (full amount in the tile's accessible name).
- **Cash:** in the bank = ledger balance of the bank accounts (account role bank) as of the last closed date, for the hotels' companies (a bank account belongs to a company, so a single hotel shows its company's bank balance, labelled "Kora Hotels Ltd's bank accounts"); petty cash = the petty cash balance of the hotel(s) today.
- **Owed to us:** open city ledger balances of the hotel(s) now, total and overdue (past terms).
- **We owe:** open supplier bills of the hotel(s) now (approved and part paid, less paid), total, due in the next 7 days and overdue.
- Each tile links to the page behind it: Money in, Money out and Profit → the `profit_and_loss` report (hotel or company, this month); Cash in bank → Accounting journals filtered to bank (or the trial balance); Petty cash → Finance › Petty cash; Owed to us → Corporate accounts; We owe → Finance › Bills with the overdue filter.
- **Tabs:** Overview, Bills, Suppliers, Petty cash, and **Accounting** as a menu button: Journals, Chart of accounts, Account mapping, Months (the Ledger page's tabs, now at `/finance/accounting`), Trial balance and Profit and loss (the report viewer). Each item shows only with its permission. Old `/finance?tab=…` links redirect to `/finance/accounting?tab=…`.
- A person with neither `ledger.view` nor `pnl.view` (a storekeeper, someone limited to bills) lands on their first tab, as today.
- **Owner's menu:** the owner no longer sees the staff "doing" screens My rooms, Inspections, Room checks, Lost and found and Restaurant & bar in the menu (group admins keep everything; the owner still reaches them through Preview as role). Guest inbox stays. Finance's tagline reads "Money in, money out and what's owed".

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
- Tiles: **Money in**, **Money out**, **Profit** (or **Loss**), **Cash in the bank**, **Petty cash**, **Owed to us**, **We owe**.
- Comparisons: "₦1.2m more than this time last month", "₦300k less than this time last month", "Same as this time last month".
- Under Owed to us: "₦450k overdue". Under We owe: "₦120k due this week · ₦80k overdue".
- Tabs: **Overview**, **Bills**, **Suppliers**, **Petty cash**, **Accounting**.

## Out of scope
- Taxes due (brick 8), bank reconciliation status (brick 7), charts and trends, budgets, year to date, exports.
- Any new accounting behaviour: the Ledger page, reports and their permissions stay as they are.

## Open questions
None.
