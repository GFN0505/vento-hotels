# Reconcile a bank account

Each month, check every bank account's statement against the books and sign it off. Money in is matched as it arrives (see [Import a bank statement](import-a-bank-statement.md)); this covers money out and the month's sign off. You need Finance turned on, access to every hotel of the company that owns the account, and your own password (not a PIN at a shared desk). NGN accounts only for now.

## Import the statement
Import the month's statement on **Cash › Matching** as usual. With Finance on, the debits come in too, as **money out**, and Vento keeps each month's closing balance from the balance column. A row dated in a month that's already signed off is refused ("date … is in a month that is signed off. Skip the row.").

## Explain the money out
**Cash › Matching** › **Money out** lists each debit still to explain, oldest first.

- **Accept**, when Vento found the record: a supplier bill payment (its net paid, after WHT) or a petty cash top-up from the same account, with the same amount. "Reference found" means the bank reference matched too.
- **Match to…** to pick the record yourself. A record dated outside the matching window needs a reason.
- **Bank charge** for charges, stamp duty and levies: pick the expense account (6130 Bank charges is suggested) and the hotel. Vento posts it to the company's books on the line's date.

**Matched or posted** shows what's done. **Unmatch** or **Reverse** (a bank charge) needs a reason, and isn't possible once the month is signed off. A supplier payment matched to a line can't be reversed on its bill until you unmatch it.

A debit left unexplained past the hotel's flag-after days (Settings › Payments › Matching) shows on the owner's daily report as **Money out not explained**.

## Card fees
When a terminal or Paystack settlement line is set aside (automatically or by you), Vento posts it: the bank gets what arrived, **card fees** get what the provider kept, and the terminal's clearing account is cleared. Nothing to do.

## Read the month
**Finance › Bank** lists the accounts, with the last month signed and lines still to explain. Open one and pick the month:

- **Statement closing balance**: from the statement, or **Type closing balance** if the file had no balance column.
- **Plus money in not yet on the statement**: desk transfers in the books the bank hasn't shown yet.
- **Less money out not yet on the statement**: bill payments and top-ups the bank hasn't shown yet.
- **Less lines Vento records after the month**, when a line is matched to a payment dated later.
- **Ledger balance**: the bank's ledger account at the month's end.
- **Difference**: ₦0.00 when everything is explained.

**Statement lines not yet in Vento** lists what's still to explain, with **Open Matching**. Each item opens its bill, petty cash or folio.

## Sign off
**Sign off**, then your PIN. It's possible once the month is over, the month before is signed, the closing balance is set, no line is waiting and the difference is ₦0.00; otherwise the page says what's in the way ("Sign off November first."). It then reads "Signed by Kunle Ade, 2 Dec 2026", and the month's lines are locked. A signed month can't be reopened.

Sign off freezes the statement side and the figures as signed. A journal or payment dated in that month afterwards still changes the ledger, and shows in the next month's reconciliation; to stop that, lock the month in **Finance › Ledger › Months**.

**Reports › Bank reconciliation** prints the month on A4, signed or not.
