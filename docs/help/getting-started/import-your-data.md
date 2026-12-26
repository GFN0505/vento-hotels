# Import your data from your old system

Bring your rooms, guests, companies, future bookings with their deposits, and what companies still owe you into Vento from a spreadsheet, instead of typing them in. Nothing changes until you've seen what will be created, and every import can be undone for 24 hours. The owner, group admins, GMs and finance can import; each kind also needs its own right (rooms: set up rooms; guests and bookings: make reservations; companies: manage corporate accounts; credit limits and opening balances: set credit limits).

## Import in this order
1. **Rooms**, once your room types are set up (Rates & channels › Rooms).
2. **Guests** and **Companies**.
3. **Future reservations**, once your rate plans are set up.
4. **Opening balances**: what each company still owes on your old system's invoices, each with the **Hotel** it's owed at. Use the hotel's name as in Vento; it must be one of the company's hotels that you work at. Import from any hotel of that company. A row without a hotel, or with a hotel of another company, is a problem on its row ("Enter the hotel it's owed at", "Kora Abuja belongs to Kora Hotels Abuja Ltd, not Kora Hospitality Ltd. Import it from Kora Abuja."). Each hotel's **Owed to us** then adds up to All hotels.
5. **Suppliers** with their open bills, at each hotel: what each hotel still owes on the old system.
6. **Ledger opening balances** (finance): the old system's trial balance for each company.
7. **Stock items** with their opening stock, whenever each hotel's stores are ready (before or after step 6).
8. **Past figures**, any time (with Analytics on): each day before go-live from your old system or spreadsheet, so Analytics can compare with last year from your first day. See below.

Room types and rate plans aren't imported: set them up on their own pages first, so the codes in your files (DLK, BAR) exist.

## Opening balances and the trial balance
The trial balance from your old system already holds what companies owe you, what you owe suppliers and the stock on your shelves. The company invoices, open bills and opening stock you import are the detail behind those figures, so they don't go into the ledger a second time. That's why the order matters:
- **Before the trial balance**, bring in every hotel's open bills and the company opening balances. The trial balance is then checked against them: its city ledger control must equal the companies' opening balances, its accounts payable must equal the open bills ("Accounts payable is ₦7,000,000.00 but the company's open bills in Vento come to ₦7,450,000.00: ₦450,000.00 apart."), and each stock account must hold at least the opening stock already in the stores. If they differ, fix whichever is wrong and import again.
- **An open bill or a company's opening balance you find after the trial balance** is posted to the ledger on its own, against opening balance equity, because the trial balance didn't count it. Voiding an opening bill, or undoing the import of an opening balance, takes it back out the same way.
- **Opening stock after the trial balance** fills in the stock account up to what the trial balance holds for it, and no further: "The stores would hold ₦… on 1310 Food stock, more than the ledger's ₦… from the opening balances." Check the quantity and cost; if the stock is really there, ask finance about the opening balances.

When everything is in, Bills and What we owe agree with accounts payable, Corporate accounts agree with the city ledger control, and Stores agrees with each stock account.

## Import a file
1. Go to **Settings** › **Data import**. If you see all your hotels, pick the one you're importing into: everything goes into that hotel.
2. Choose what you're importing, then **Template (.xlsx)** (or .csv). The example row uses this hotel's own codes, and the Notes sheet says what each column takes. Keep the header row as it is; extra columns are ignored.
3. Paste your rows from the old system into the template, save it, and drop it on **Upload** (or **Choose file**).
4. Vento checks every row. You see how many are ready, how many are **already in Vento** (skipped, never changed), and every problem with its row, column and value, like "Row 58 · Room type code · EXEC: Room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?".
5. Fix the file and choose it again, or leave **Skip rows with problems** on. **Download problems** gives you those rows with an errors column to fix in Excel.
6. Click **Import** (the button says how many). You can leave the page while it runs.

Dates are day first (25/12/2026) or 2026-12-25. Money is in naira, like 150000 or ₦150,000.00, with at most 2 decimals.

A guest with no nationality comes in as **Not given**, and so do new guests on imported bookings, which have no nationality column. The front desk chooses it at check-in.

## What counts as already in Vento
- **Rooms:** the same room number at the hotel.
- **Guests:** the same phone or email as a guest you have. That guest is kept as they are. A guest with only the same name is imported and listed under **Check**, so you can look later.
- **Companies:** the same name or TIN.
- **Future reservations:** the same booking reference from your old system. Import the same file again after fixing one row and only that row is added.
- **Opening balances:** the same old invoice number for that company.
- **Open bills:** the same invoice number for that supplier.
- **Past figures:** a date that already has past figures. They're kept as they are: to replace them, undo that import first (within 24 hours) and import again.

## Past figures
One row per day before your hotel went live on Vento: **Date**, **Rooms available**, **Rooms occupied**, **Room revenue**, and **Food and drink revenue** and **Other revenue** if you have them (empty is ₦0.00). Amounts are naira, net of VAT and other taxes. A day from go-live on is refused ("Past figures are for dates before 16 Nov 2026, when Kora Victoria Island went live"), and so are more rooms occupied than available, a negative amount and the same date twice. Analytics then counts these days in its figures, Hotels and Last year. They have no channels, so Revenue by channel starts at go-live and says so, and while a period includes them, food and drinks show as one line, **Food and drink**, with laundry in **Other**.

## Future reservations and deposits
Each booking is priced by its rate plan, as at the desk. If your old system agreed a lower price, put it in **Rate per night**: it's kept as a discount within your limit, with the reason "Rate from the old system". A night that's already full is a problem in the preview ("Junior Suite is full on 4 Dec 2026 (8 of 8)"): Vento never overbooks or moves a guest to another room type. Rooms are assigned later on the tape chart.

A **Deposit** is money the guest already paid on your old system. It's shown on the folio and in **Deposits held** as **Brought forward**, with the date and method from your file. It isn't in anyone's cash drawer. Once your hotel is live (after its first night audit), take deposits at the desk instead.

## Undo an import
For 24 hours, the result of an import (and **Recent imports**) has **Undo this import**. The window shows what will be removed and what is kept because someone has used it since: a booking checked in, changed or paid against, a company with a booking, an opening balance with a payment received since. Give a reason; it's recorded with your name. Bookings are cancelled without a penalty and their deposits reversed; opening balances are voided; past figures are taken out of Analytics.

## Offline
Imports need a connection. Offline, the page says so and your file waits until you're back.

## Related
- [Set up your rooms](set-up-rooms.md)
- [Set up your rates](set-up-rates.md)
- [Set up a corporate account](../finance/set-up-a-corporate-account.md)
- [Pay suppliers and keep petty cash](../finance/pay-suppliers-and-petty-cash.md)
- [Count a store](../inventory/count-a-store.md)
