# Bank reconciliation

## Who, goal, device, stage
- **Who:** Kunle Ade (finance, every hotel), Adaeze Okafor (owner).
- **Goal:** every debit on Zenith ••••4471 is explained (a supplier payment, a petty cash top-up or a bank charge), card fees reach the books, and each month is signed off with a ₦0.00 difference; the owner sees money out nobody explained.
- **Device:** Kunle on the finance office PC.
- **Stage:** 5, brick 7 (`specs/stage-5-bank-reconciliation.md`). Payroll payments join Money out with brick 13.
- **Screens:** Cash › Matching › Money out, Finance › Bank, a month's reconciliation, Reports › Bank reconciliation, the owner's daily report.
- **Demo seed:** Zenith ••••4471's statement carries money out: the Victoria Island petty cash top-up (₦100,000.00, ref ZEN/TRF/88190, waiting with "Reference found"), Bariga's INV-2041 payment (₦416,500.00 net of WHT, matched), an SMS alert charge and a transfer levy (posted to 6130 Bank charges) and a ₦25,000.00 POS web purchase nobody has explained. The month is the go-live month, still running, with the closing balance typed so the difference reaches ₦0.00 once the lines still waiting are explained.

## The walkthrough

1. **Kunle imports the statement.**
   - *Does:* **Cash › Matching** › **Import statement**, Zenith ••••4471, the bank's file.
   - *Sees:* the preview counts the debits as "Money out · n" beside the credits.
   - *Record:* statement lines with direction `out`; the month's closing balance from the balance column.

2. **Kunle accepts the top-up.**
   - *Does:* **Money out**; on "NIP TRF KORA VI PETTY CASH" (Reference found, the Victoria Island top-up), **Accept**.
   - *Sees:* "Matched ₦100,000.00"; the line moves to **Matched or posted**.
   - *Record:* a `bank_line_links` row; audit `bank_line.matched`.

3. **Kunle posts the POS web purchase as a bank charge** (after checking with the bank that it's their charge).
   - *Does:* **Bank charge**; Expense account 6130 Bank charges, Hotel Kora Victoria Island; **Post bank charge**.
   - *Sees:* "Bank charge posted · JE-KHL-…"; on Matched or posted, "Bank charge · 6130 Bank charges · Kora Victoria Island".
   - *Record:* a `bank_charge` journal dated the line's date, Dr 6130, Cr 1110; audit `bank_charge.posted`.
   - *If wrong:* **Reverse** with a reason posts the reversing journal (`bank_charge.reversed`) while the month is open.

4. **Kunle reads the month.**
   - *Does:* **Finance › Bank** › Zenith Bank ••••4471.
   - *Sees:* Statement closing balance, money in and out not yet on the statement, Ledger balance, Difference; "Statement lines not yet in Vento" lists what still waits (two guest transfers and a company payment in Money in), and the difference equals them. Sign off waits: "December isn't over yet. Sign it off from 1 Jan 2027."
   - *Record:* nothing; the figures are read from the ledger and the statement.

5. **At month end, Kunle signs off.**
   - *Does:* **Sign off**, his PIN.
   - *Sees:* "Signed by Kunle Ade, 1 Jan 2027"; the month's lines can no longer be unmatched or reversed.
   - *Record:* a `bank_reconciliations` row with the figures as they were; audit `bank_reconciliation.signed`.

6. **Adaeze sees money out nobody explained.**
   - *Does:* opens the daily report.
   - *Sees:* under **Money out not explained**, any debit older than the hotel's flag-after days, opening Matching › Money out.

## Protected by
- *Permission:* `bank.reconcile` (finance, owner, group admin), personal sign-in, Finance on, access to every hotel of the account's company.
- *Money:* one record per line; equal amounts; charges and fees post balanced journals; corrections are reversals with a reason; a signed month is locked.
- *Audit:* every match, unmatch, charge, reversal, typed closing balance and sign off.
