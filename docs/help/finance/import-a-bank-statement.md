# Import a bank statement

Load the bank's statement and the terminal provider's report each morning, and Vento ties every desk transfer and card payment to the line that proves it arrived. Open **Cash › Matching** at the hotel (with All hotels chosen, it asks which). GMs, finance and the owner can import, signed in with their own password (not a PIN at a shared desk).

## Import
1. **Import statement**.
2. Pick **Bank statement** and the account ("Zenith Bank ••••4471 · NGN · guest transfers, Moniepoint settlements"), or **Terminal report** and the provider (Moniepoint, OPay).
3. **Choose file**: the CSV or Excel (.xlsx) file you downloaded from the bank or provider, up to 5,000 rows.
4. The first time for an account or provider, or when the file's columns change, **Match the columns in your file**: which column is the date (and how dates are written), the narration, money in (and money out), the reference and the balance; for a terminal report, the date and time, terminal ID, RRN, amount, fee, settled amount and status. Vento remembers them for next time. There's no card number field: card columns are never read.
5. The preview counts the rows: credits to import, debits skipped (with Finance on, an NGN statement's debits come in too, as **money out**, and each month's closing balance is kept for the bank reconciliation; see [Reconcile a bank account](reconcile-a-bank-account.md)), declined card payments skipped, lines already imported (an overlapping statement is safe) and rows to fix, each with what's wrong ("Row 9: date 31/11/2026 isn't a real date. Fix it in the file or skip the row."). Leave **Skip rows with problems** on to import the rest, or fix the file and import it again. **Download errors** gives you those rows.
6. **Import n lines**. The result says what happened: matched automatically, terminal settlements set aside, lines with a suggestion, and lines left to match. **Review suggestions** takes you to them.

## What matches by itself
- A transfer whose session reference is on the line, with the same amount, within ±2 days. The transfer counts as confirmed, so the guest can check out without a manager.
- A card payment whose terminal and RRN are on the report, with the same amount (or the settled amount within the hotel's fee).
- A transfer whose sender's name, amount and date match only one line, and the other way round.
- The provider's payout of a terminal's day into the bank, set aside as a terminal settlement.

Nothing matches by itself when the amounts differ, when it takes two lines, or when the person who took the payment imported the statement.

## Company transfers
A transfer from a corporate account ("ACME ENERGY LTD PYT KHL-000118") isn't a desk payment: it pays what the company owes. When its narration or reference has the account number (CL-0001), one of the company's invoice numbers or its name, the line says **Suggested: City ledger · Acme Energy Ltd**. It's never received by itself, because a receipt changes what the company owes: someone presses **Receive to city ledger**. See [Receive a company payment](receive-a-company-payment.md).

## Undo an import
On **Imports**, **Undo import** with a reason, within 24 hours. It's refused while one of its lines was matched, set aside or received to the city ledger by a person, or a guest checked out on one of its matches; unmatch it (or reverse the receipt) first. The uploaded file is deleted after 24 hours; the lines stay as accounting records.

Importing needs a connection.

## Related
- [Match a payment by hand](match-a-payment-by-hand.md)
- [Receive a company payment](receive-a-company-payment.md)
- [Set a line aside](set-a-line-aside.md)
- [Why isn't this transfer matched?](why-isnt-this-transfer-matched.md)
