# Enter and pay supplier bills, and keep petty cash

**Finance › Bills** holds what your hotels owe suppliers: each invoice entered, approved within each person's limit, and paid at the bank. **Finance › Petty cash** keeps each hotel's cash tin. Vento records the payments you make at the bank; it never sends money.

## Add a supplier
1. **Finance › Suppliers** › **New supplier** (or press N).
2. Name, TIN and RC number, contact, address and bank (bank, 10-digit account number, account name).
3. **WHT category** (for example Supply of goods) and **Payee type** (company or individual). Without a TIN, WHT is at the higher rate.
4. **Add supplier**.

Suppliers are shared by every hotel in the group. Changing a supplier's bank once it has bills is shown on the owner's daily report and emailed to the owners ("Bank details changed for Bariga Fresh Fish Ltd"), so a redirected payment never goes unnoticed.

The list shows a supplier's phone masked (`+234 802 ••• 0199`) and only the last 4 digits of their account number. Click **Show** to see it in full: anyone who sees suppliers can show a phone; only finance and people who record bill payments can show an account number. Each Show is recorded with your name. When you edit a supplier, the phone and account number start blank: leave them blank to keep the ones on file, or type new ones. To remove a supplier's bank, clear the bank and the account name too. **Archive supplier** (with a reason) stops new bills; what's owed can still be paid.

## Enter a bill
1. Pick the hotel in the top bar, then **Finance › Bills** › **New bill** (N).
2. **Supplier**, **Hotel** (its company's books are named under it), the **Supplier's invoice number**, **Bill date** and **Due date** (30 days later unless you change it).
3. One line per thing bought: **Account** (for example 5110 Cost of food), **Department**, **Description**, **Amount**. **Add line** for more. **Input VAT** only if the supplier charged VAT.
4. Then:
   - **Submit for approval**: "You raised this bill, so someone else approves it." Pick the **Approver**, someone whose limit covers the total (GM ₦500,000.00, finance ₦5,000,000.00, the owner any); they approve in their approvals inbox with their PIN. Nobody approves a bill they entered, even within their own limit.
   - As the owner, **Approve**: "As the owner, you approve it yourself. It's marked self-approved on your daily report." It posts to the company's books straight away, even above what was received, and is listed on the next owner's report.
   - A bill someone else entered, within your limit: open it and **Approve**; it posts straight away.
   - **Save draft**, to finish later. A draft can be edited or discarded.

The same supplier can't have two bills with one invoice number, whatever the capitals and spaces ("INV 2041" is "inv2041"). Vento says so as you type it: "Bariga Fresh Fish Ltd already has bill INV-2041. Check it isn't the same invoice before you go on.", and refuses to save the second one.

## Record a payment
When you've paid at the bank:
1. Open the bill › **Record payment**.
2. **Paid from** (a bank account of the bill's company, or the hotel's petty cash), **Payment date**, **Bank reference** and the **Amount** (what's still to pay, unless you paid part).
3. Vento works out the WHT from the supplier's category and the rate in force that day, before you save: "WHT ₦8,500.00 (2%, supply of goods) · Net paid ₦416,500.00". **Change WHT** lowers it, down to ₦0.00, with a reason.
4. **Record payment**. The bill moves to **Part paid** or **Paid**.

A wrong payment is reversed with a reason (**Reverse payment**), never deleted. A bill with a payment can't be voided: reverse the payment first.

**WHT rate to verify**: Vento's starting WHT rates are waiting for your accountant to confirm against current law. Payments still go through.

## Petty cash
Finance sets it up once per hotel: **Finance › Petty cash** › the cash account and the **Float**, then **Top up** from the bank.
- **New expense**: amount, what it was for, account, department, an optional supplier and a photo of the receipt. Vento refuses an expense that would take the tin below ₦0.00.
- **Top up** (finance): from a company bank account, with the bank reference.
- **Count cash**: count the tin and type what's there. Vento compares it with the balance on the page (the balance stays in view, so this isn't a blind count). Then: "Counted ₦95,500.00 · Expected ₦96,000.00 · Short ₦500.00". A difference is posted to cash over and short and shows on the owner's daily report with your name.

## What we owe
**Reports › What we owe** shows, as of a date, what each hotel owes each supplier: not yet due, 1–30, 31–60, 61–90 and over 90 days past due, with the open bills underneath. Bills shows **Due this week** and **Overdue** at the top.

## Who can do this
- Suppliers and bills: finance, GMs and the storekeeper (**Add and change suppliers** and **Enter supplier bills** in Settings › Permissions).
- Approve: within the limit on **Approve supplier bills**.
- Record payments and top up petty cash: finance and the owner (**Record bill payments and top up petty cash**).
- Spend and count petty cash: GMs and finance (**Spend and count petty cash**).
- Bring suppliers in from a spreadsheet: **Settings › Data import** › Suppliers. Rows with an open bill come in approved, so only the owner or a group admin (no limit on **Approve supplier bills**) can bring those; for anyone else they show as row problems and the other suppliers still come in. Bring open bills in before the company's ledger opening balances: they're the detail behind its accounts payable, so they post nothing of their own and the trial balance must carry exactly them. An open bill brought in after the trial balance posts on its own, against opening balance equity ([Import your data](../getting-started/import-your-data.md#opening-balances-and-the-trial-balance)).
- Accounts payable, input VAT and WHT payable can't be used in a manual journal: they move only with bills, payments and petty cash, so the ledger always agrees with **What we owe**.
- You need to sign in as yourself (not with a PIN on a shared device), a connection, and the Finance module.
