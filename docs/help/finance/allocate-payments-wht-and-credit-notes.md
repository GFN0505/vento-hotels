# Allocate payments, WHT and credit notes

A company's payment pays the invoices its remittance names, not just the oldest ones. You choose them when you receive the payment, and you can change them later. A company that pays short because it withheld tax gets its **WHT** recorded, so the invoice reads Paid. If an invoice was wrong, a **credit note** corrects it once finance or the owner approves.

## Allocate a payment
1. **Corporate accounts** › the company › **Payments received**.
2. On a payment with money left, click **Allocate**. If the payment is already on invoices, the button reads **Change allocation**.
3. Each open invoice shows what is open and the amount this payment puts on it. Type the amounts the remittance names. The line underneath says "Allocated ₦1,800,000.00 · Unallocated ₦100,000.00".
4. **Allocate**. Changing an allocation that's already saved asks for a **Reason for the change**, which is recorded with your name.

Money you don't put on an invoice stays **Unallocated** on the account. It lowers what the company owes, but it doesn't age.

## Record WHT
Halden Oil Services pays ₦1,425,000.00 against a ₦1,500,000.00 invoice because it withheld ₦75,000.00.
1. In Allocate (or while receiving), put ₦1,425,000.00 on the invoice.
2. Tick **WHT deducted** on that row and type the **WHT amount**, ₦75,000.00.
3. Type the **Certificate number**, or tick **Awaited** if it hasn't come yet.

The invoice reads Paid, with "WHT ₦75,000.00 · Awaited" under it. When the certificate arrives, click **Add certificate** under the invoice and type its number. You can add it once.

Two checks stop WHT being used to write off a balance:
- WHT goes on an invoice only beside money from the same payment: "Allocate this payment's money to PH/2611/0251 to record WHT on it."
- WHT can be at most 10% of what the row settles (the payment's money plus the WHT). This is a guard, not a tax rate. Type the amount from the company's remittance advice.

WHT goes into the ledger on the business date of the hotel where the payment was received.

## Correct an invoice with a credit note
1. On the company's **Invoices**, open the invoice and click **New credit note**.
2. Type the **Amount, all-in** (up to the limit shown), or use **Whole invoice**. Add the **Reason** and pick the **Approver** (finance or the owner, never yourself).
3. Check the lines: the room, each tax and the total, all taken from the invoice in proportion.
4. **Submit for approval**. It waits in the approver's inbox for up to 30 days. As the owner there's no approver to pick: **Issue credit note** numbers it at once, self-approved by the owner, and it's listed on the next owner's report.

Once approved, it gets its number (KHL-CN-000001), its **PDF** opens from the invoice row, and it lowers what the company owes. If it's for more than is still open on the invoice, the rest is **Unallocated**: use **Allocate** on the credit note's row to put it on another invoice. What it gave its own invoice always stays there: "This credit note keeps ₦50,000.00 on KHL-000118, the invoice it corrects. Only what is above that can move." Every approved credit note is in the owner's daily report.

While a credit note is waiting, you can **Withdraw** it. It then keeps no number.

## Who can do it
- Allocate, Change allocation, WHT and Add certificate: GMs, finance and the owner who work at every hotel of the company: "Receipts cover every Kora Hospitality Ltd hotel. Only someone who works at all of them can receive one. Ask finance."
- Drafting a credit note: GMs and finance at the invoice's hotel. Approving one: finance or the owner, with their PIN, never the person who drafted it (the owner's own is approved as it's drafted).

## Good to know
- A check-out can't be reversed while its invoice has a credit note: "KHL-000118 has a credit note (waiting for approval). Withdraw or settle it with finance before reversing this check-out."
- Opening balances and voided invoices can't take a credit note.
- Reversing a payment takes its allocations and WHT off the invoices, which are open again.
- All of this needs a connection.

## Related
- [Receive a company payment](receive-a-company-payment.md)
- [Print a statement](print-a-statement.md)
- [Set up a corporate account](set-up-a-corporate-account.md)
