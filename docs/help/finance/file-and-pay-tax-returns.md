# File and pay tax returns

Each month, **Finance › Tax** shows every company's tax returns for the month: VAT, consumption tax for each state its hotels are in, and the WHT you deducted from suppliers, per authority. The figures come from the company's books, so there is nothing to add up. You need Finance turned on and access to every hotel of the company. Filing and payments need **File tax returns and record tax payments** (finance and the owner have it), your own password (not a PIN at a shared desk) and a connection.

Vento doesn't file with NRS or the state for you: you file and pay as you do today, then record it here.

## Read a return
Pick the hotel (its company shows) or, on All hotels, the company, and the month.

- **VAT**: Output VAT (VAT you charged) less Input VAT (VAT on supplier bills and petty cash) is **VAT to pay**. When input is more than output, the card reads "VAT credit ₦… · not carried forward yet": take it up with your accountant.
- **Consumption tax · Lagos** (and each other state): what the state's hotels charged.
- **WHT deducted · NRS** and **WHT deducted · Lagos State IRS**: WHT you kept back from supplier payments, by who it is paid to (companies' WHT to NRS, individuals' to the state).
- **WHT suffered**: WHT customers deducted from what they paid you, with the credit note number or **Awaited**, and the total still awaiting credit notes from every month. Nothing to pay.

Tap a figure to see the lines behind it: each night audit, bill, petty cash expense or journal, with its number. If a figure differs from the tax lines Vento stored when it charged the guest, the card says "The ledger differs from the tax lines by ₦…": look for manual journals or Suspense. It doesn't stop you filing.

Each card shows its due date ("Due 21 Jan"). "(to verify)" means Vento's due day hasn't been checked against the law yet: someone with Settings access taps **Verify** and names the source.

## Mark filed
Once the month is over and you've filed with the authority, **Mark filed**, add the filing reference if there is one, then your PIN. The figures are kept as they were; if a journal dated in the month changes them later, the card says "Changed since filed by ₦…": include it in next month's return or amend it with your accountant.

Mark filed waits until the month is over ("You can file after 31 Dec.") and until the tax rates the month used are verified in **Settings › Taxes** ("Verify VAT 7.5% in Settings › Taxes first."). For WHT, the rule each supplier payment used must be verified too: tap **Verify WHT rule** on the card and name the regulation. A tax not mapped to an account, or mapped to more than one, needs one account in **Accounting › Account mapping** first.

For a month **from before go-live** there are no lines in Vento: Mark filed asks for the amount from your old system, at most the account's opening balance not yet on a return.

**Unfile** with a reason, while the return has no payment.

## Record payment
On a filed return, **Record payment**: the amount (at most what's still to pay), the date paid, the bank account it was paid from, the receipt number and, if you have it, a photo or PDF of the receipt. Then your PIN. Vento posts it to the company's books (the tax account down, the bank down) on the date paid, and the card reads "Paid 14 Jan · receipt …". Part payments read "Filed · ₦… of ₦… paid".

The payment then waits in **Cash › Matching › Money out** for the bank's debit, like a supplier payment: **Accept** when Vento suggests it.

The date paid can't be before the month the return is for.

**Reverse** a payment with a reason if it was recorded wrongly. A payment matched to the bank can't be reversed until you **Unmatch** it in Money out, and a payment in a locked month can't be reversed.

## Print
**Reports › Tax return** prints a return on A4, as filed or as it stands, with its lines and payments.
