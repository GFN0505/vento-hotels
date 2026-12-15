# Night audit journals, Suspense and the P&L

Once **Finance** is on for your group, every hotel's closed day goes into its company's ledger by itself. Nobody types it.

## The Ledger in plain words
**Finance › Accounting** (the Accounting menu on Finance's tabs) is the company's books. Each tab says what it is, on one line under the tabs:
- **Journals:** the company's books. Each hotel's day is written here automatically after night audit; finance adds the rest as manual journals.
- **Chart of accounts:** the list of headings money is recorded under, like Cash, Room revenue or VAT owed. Each group says what it means: Assets (what the company owns or is owed), Liabilities (what it owes others), Equity (the owners' stake and past profits), Income (money earned) and Costs and expenses (what it costs to run the hotels).
- **Mapping:** tells Vento which heading each charge, tax and payment goes to. Anything not mapped waits in Suspense.
- **Months:** lock a month once it's checked so nothing changes it.

An open journal, and the New journal sheet, have **What do debit and credit mean?**: every entry has two sides that add up to the same amount. For cash and bank, a debit is money in and a credit is money out. Income, and what the company owes (like VAT), go up with a credit; costs go up with a debit.

## What night audit posts
A few minutes after night audit closes a business date, Vento posts one journal for that hotel and date in the company that owned the hotel that day. Find them in **Finance › Accounting › Journals** under **Night audit**. Open one to see its lines and "Created by night audit".

- **Revenue** by charge code, at the price before taxes, in its department (Rooms, Food, Beverage…).
- **Taxes and service charge** to their payable accounts, from the tax lines stored on each posting.
- **Guest ledger** for what was charged to folios and paid off them.
- **Payments** by method: cash, bank transfers to the bank account they named, each POS terminal, Paystack. Settlements to a company go to the city ledger.
- **Deposits** held for stays not yet arrived, moved between the guest ledger and Guest deposits.
- **City ledger receipts** from your bank lines.
- **Restaurant and bar bills paid at the outlet**, with their taxes and payments. Bills posted to a room are already on the folio.

Night audit journals need no approval, because the day close has already balanced. They can't be edited or reversed. A mistake found later is corrected on the folio, and the correction goes into that day's journal.

## Suspense
Some things your hotels record may have no account yet, such as a new charge code. Their amounts go to **Suspense**, so night audit never stops for a missing account. The Ledger page then says, for example, "₦84,000.00 in suspense · map 2 charge codes", with "Money Vento couldn't put under a heading yet. It's waiting for a home, not lost." under it.

1. Click **Map**. Mapping opens showing only what has no account.
2. Pick an account for each item. Later days post there.
3. To move what already sits in Suspense, draft a manual journal from Suspense to the right account.

## When a month is locked
A closed date in a locked month isn't posted. The owner's report shows "Day not posted to the ledger" with the hotel and date. Ask the owner to reopen the month, and the missing days post by themselves.

## P&L and account detail
- **Reports › P&L** answers "did the hotel make money?" in its first sentence ("Kora Victoria Island made a ₦1,250,000.00 profit in November 2026 (₦9,800,000.00 profit year to date)."; a loss says loss). Below it, a month and the year to date: revenue and costs by department, departmental profit, then undistributed and fixed costs, and net profit. A GM sees their own hotel. Finance and the owner can also choose **Show › every hotel of the company**.
- **Reports › Account detail** (finance and the owner) shows every entry under one account for a month: opening balance, each line with its journal and hotel, a running balance, and the closing balance.

## Related
- [Open a report, print it or take it to Excel](../reports/open-a-report.md)
- [Read the owner's daily report](../reports/read-the-owners-daily-report.md)
