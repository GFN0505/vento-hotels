# Import your data from your old system

Bring your rooms, guests, companies, future bookings with their deposits, and what companies still owe you into Vento from a spreadsheet, instead of typing them in. Nothing changes until you've seen what will be created, and every import can be undone for 24 hours. The owner, group admins, GMs and finance can import; each kind also needs its own right (rooms: set up rooms; guests and bookings: make reservations; companies: manage corporate accounts; credit limits and opening balances: set credit limits).

## Import in this order
1. **Rooms**, once your room types are set up (Rates & channels › Rooms).
2. **Guests** and **Companies**.
3. **Future reservations**, once your rate plans are set up.
4. **Opening balances**: what each company still owes on your old system's invoices.

Room types and rate plans aren't imported: set them up on their own pages first, so the codes in your files (DLK, BAR) exist.

## Import a file
1. Go to **Settings** › **Data import**. If you see all your hotels, pick the one you're importing into: everything goes into that hotel.
2. Choose what you're importing, then **Template (.xlsx)** (or .csv). The example row uses this hotel's own codes, and the Notes sheet says what each column takes. Keep the header row as it is; extra columns are ignored.
3. Paste your rows from the old system into the template, save it, and drop it on **Upload** (or **Choose file**).
4. Vento checks every row. You see how many are ready, how many are **already in Vento** (skipped, never changed), and every problem with its row, column and value, like "Row 58 · Room type code · EXEC: Room type EXEC doesn't exist at Kora Victoria Island. Did you mean EXK?".
5. Fix the file and choose it again, or leave **Skip rows with problems** on. **Download problems** gives you those rows with an errors column to fix in Excel.
6. Click **Import** (the button says how many). You can leave the page while it runs.

Dates are day first (25/12/2026) or 2026-12-25. Money is in naira, like 150000 or ₦150,000.00, with at most 2 decimals.

## What counts as already in Vento
- **Rooms:** the same room number at the hotel.
- **Guests:** the same phone or email as a guest you have. That guest is kept as they are. A guest with only the same name is imported and listed under **Check**, so you can look later.
- **Companies:** the same name or TIN.
- **Future reservations:** the same booking reference from your old system. Import the same file again after fixing one row and only that row is added.
- **Opening balances:** the same old invoice number for that company.

## Future reservations and deposits
Each booking is priced by its rate plan, as at the desk. If your old system agreed a lower price, put it in **Rate per night**: it's kept as a discount within your limit, with the reason "Rate from the old system". A night that's already full is a problem in the preview ("Junior Suite is full on 4 Dec 2026 (8 of 8)"): Vento never overbooks or moves a guest to another room type. Rooms are assigned later on the tape chart.

A **Deposit** is money the guest already paid on your old system. It's shown on the folio and in **Deposits held** as **Brought forward**, with the date and method from your file. It isn't in anyone's cash drawer. Once your hotel is live (after its first night audit), take deposits at the desk instead.

## Undo an import
For 24 hours, the result of an import (and **Recent imports**) has **Undo this import**. The window shows what will be removed and what is kept because someone has used it since: a booking checked in, changed or paid against, a company with a booking, an opening balance with a payment received since. Give a reason; it's recorded with your name. Bookings are cancelled without a penalty and their deposits reversed; opening balances are voided.

## Offline
Imports need a connection. Offline, the page says so and your file waits until you're back.

## Related
- [Set up your rooms](set-up-rooms.md)
- [Set up your rates](set-up-rates.md)
- [Set up a corporate account](../finance/set-up-a-corporate-account.md)
