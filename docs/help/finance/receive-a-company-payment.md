# Receive a company payment

When a company pays its invoices by transfer, receive the money to its corporate account from the line on your bank statement. The company then owes that much less. GMs, finance and the owner can do it, signed in with their own password, if they work at every hotel of the company that was paid.

Every receipt comes from a bank line, so every naira that lowers a company's balance has the bank's own record behind it. Import the statement first: see [Import a bank statement](import-a-bank-statement.md).

## Receive it
1. **Cash › Matching** › **Money in**. A company's transfer often says "Suggested: City ledger · Acme Energy Ltd" with why (its account number, an invoice number, or its name in the narration). Vento never receives a line by itself.
2. Click **Receive to city ledger** on the line (or press **R**). The sheet shows the line ("Receive ₦540,000.00 to city ledger · Zenith ••••4471 · 24 Nov · ACME ENERGY LTD PYT KHL-000118") and the suggested account. Confirm it, or pick another **Corporate account**.
3. Check the preview: "Acme Energy Ltd owes Kora Hospitality Ltd ₦4,420,000.00 · after this ₦3,880,000.00", and **Allocate**: each open invoice with what is open and the amount this payment puts on it, filled in oldest first, unless the bank narration names an open invoice ("ACME ENERGY LTD PYT KHL-000118"): then that invoice comes first and says **Named in the bank narration**. Change the amounts to the invoices the company's remittance names; tick **WHT deducted** on a row the company paid short by withholding tax. The line under it says "Allocated ₦… · Unallocated ₦…".
4. **Receive ₦540,000.00**. The toast says "₦540,000.00 received from Acme Energy Ltd · Undo", and the line moves to **Matched** as "City ledger · Acme Energy Ltd · CL-0001 · received by Kunle Ade".

You can also start from the account: **Corporate accounts** › the company › **Receive payment** lists unmatched bank lines, suggested ones first.

## Which invoices it pays
The Allocate panel starts with an invoice the narration names, then oldest first, and you can change it to match the remittance. What isn't put on an invoice stays **Unallocated** on the account: it lowers what the company owes but doesn't age. Place it later with **Allocate** on the payment under **Payments received**. See [Allocate payments, WHT and credit notes](allocate-payments-wht-and-credit-notes.md).

## A mistake
- **Undo** in the toast works for 8 seconds, for you.
- After that, **Reverse receipt** from the Matched line or the account's **Payments received**, with a reason. The line goes back to Money in and the company owes that much again. It's in the owner's daily report the next morning.

## Good to know
- One bank line is one receipt; it isn't split between companies. A remittance paid in several transfers is several receipts.
- The city ledger is in naira: "City ledger is in naira. Receive naira transfers only."
- A cash or cheque payment handed in at the desk isn't received here: a guest's company folio is paid at check-out like any other, and a cheque lodged at the bank is received from the statement line when it clears.
- If someone took the line first: "This line was just matched by Tunde Bello."
- A statement import can't be undone while one of its lines holds a receipt; reverse the receipt first.
- Receiving needs a connection.

## Related
- [Import a bank statement](import-a-bank-statement.md)
- [Allocate payments, WHT and credit notes](allocate-payments-wht-and-credit-notes.md)
- [Print a statement](print-a-statement.md)
- [Set up a corporate account](set-up-a-corporate-account.md)
