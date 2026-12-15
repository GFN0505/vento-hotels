# Tax returns (Stage 5 close)

## Who, goal, device, stage
- **Who:** Kunle Ade (finance, every hotel), Adaeze Okafor (owner).
- **Goal:** each month's VAT, Lagos consumption tax and WHT for Kora Hospitality Ltd come from the books, are filed, paid and in the ledger, and the payment reconciles at the bank without a journal by hand.
- **Device:** Kunle on the finance office PC.
- **Stage:** 5, brick 8 (`specs/stage-5-tax-returns.md`). PAYE and payroll remittances join this page with brick 13.
- **Screens:** Finance › Tax, Cash › Matching › Money out, Reports › Tax return.
- **Demo seed:** November VAT, from before go-live (the ledger opens 3 Dec), filed at ₦3,280,000.00 (the VAT opening balance) and paid from Zenith ••••4471 on the business date with receipt NRS-VAT-2026-118842, matched to the statement's debit. December's VAT and Lagos consumption tax are open; WHT deducted shows Bariga's payment under NRS; WHT suffered shows Halden's WHT Awaited.

## The walkthrough

1. **Kunle reads December's returns.**
   - *Does:* **Finance › Tax** (Kora Victoria Island picked, so Kora Hospitality Ltd).
   - *Sees:* **VAT**: Output VAT, Less input VAT, VAT to pay, "Due 21 Jan (to verify)", Open. **Consumption tax · Lagos**, **WHT deducted · NRS**, **WHT suffered** with Halden's WHT Awaited.
   - *Record:* nothing; figures read from posted ledger lines in the month (opening and tax payment journals left out).

2. **Kunle checks the lines.**
   - *Does:* taps Output VAT.
   - *Sees:* each night audit by hotel and date, with its journal number; the total equals the card.

3. **In January, Kunle files December's VAT.**
   - *Does:* files with NRS, then **Mark filed**, the acknowledgement number, his PIN.
   - *Sees:* "Filed", "Filed by Kunle Ade on 2 Jan". Before the month ends: "You can file after 31 Dec."; with VAT 7.5% To verify: "Verify VAT 7.5% in Settings › Taxes first."
   - *Record:* a `tax_returns` row with the figures as they were; audit `tax_return.filed`.

4. **Kunle records the payment.**
   - *Does:* pays at the bank, then **Record payment**: amount, date paid, Zenith ••••4471, receipt number, the receipt photo, his PIN.
   - *Sees:* "Payment recorded · JE-KHL-…"; the card reads "Paid 14 Jan · receipt …".
   - *Record:* a `tax_remittance` journal dated the date paid, Dr 2320 VAT output, Cr 1110 Zenith; a `tax_remittances` row; audit `tax_remittance.recorded`.

5. **The bank's debit matches it.**
   - *Does:* imports Zenith's statement; **Money out** suggests "Tax payment · VAT · Dec 2026"; **Accept**.
   - *Sees:* the payment reads "matched to the bank"; Finance › Bank's difference doesn't move.
   - *If wrong:* **Unmatch** with a reason in Money out, then **Reverse** the payment on Tax with a reason (a reversing journal; the return goes back to filed).

6. **Adaeze reads the return.**
   - *Does:* **Reports › Tax return**, the month, the return; **Print or PDF**.
   - *Sees:* the return as filed, its lines and its payments on A4.

## Protected by
- *Permission:* `tax.remit` to file, unfile and record or reverse payments (finance, owner, group admin), with a personal sign-in and the PIN; `ledger.view` reads. Access to every hotel of the company.
- *Money:* figures from posted ledger lines only; payments post balanced journals; corrections are reversals with a reason; no payment above what's left, after the business date or in a locked month.
- *Audit:* every filing, unfiling, payment, reversal and due day verified.
