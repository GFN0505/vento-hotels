# Tax returns and remittances

- **Status:** built (15 Dec 2026; approved 13 Dec 2026, Stage 5 plan row 8; the plan names no ⚑ for this row). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 8 of `stage-5-plan.md`; brick 5, NRS e-invoicing, is shelved and nothing here depends on it)
- **Module:** Finance (tax)
- **Walkthroughs:** Kunle filing and paying VAT in the Stage 5 close walkthrough.
- **Screens:** #15 Tax summary (`TaxSummary`); tax remittances: pattern. Built as a plain **Tax** tab under Finance (beside Bank, not inside the Ledger page); the report catalogue gains **Tax return**.
- **Decisions:** 0040 (Stage 5 choices), 0004 (ledger), 0005 (statutory values are data, To verify), 0021 (feature switches).

## Problem
Every month Kunle adds up VAT, Lagos consumption tax and the WHT he deducted from suppliers in a spreadsheet, pays them at the bank, and files the receipts in a drawer. Nothing ties the figure he paid to what the hotels charged, the payment never reaches the books unless he journals it, and nobody sees a return that is late or still unpaid.

## Persona and job
- **Finance** (Kunle), laptop, monthly per company: reads each return, marks it filed, records the payment with the receipt.
- **Owner** (Adaeze): sees what is due and what is paid; reads the printed return.

## Success looks like
- Each company's VAT, consumption tax (per state) and WHT returns for a month come from figures already in Vento, with nothing typed except for months before go-live.
- Every remittance is in the ledger and joins Matching, so the bank reconciles without a manual journal.
- A return that is due and unpaid shows as overdue.

## User flow
1. Finance › **Tax** › Kora Hospitality Ltd › December: cards for **VAT**, **Consumption tax · Lagos**, **WHT deducted** (per authority) and **WHT suffered**. Each shows its figures, its due date and its state.
2. VAT card: Output VAT ₦… less Input VAT ₦… = **VAT to pay** ₦…. Each figure opens its lines.
3. After the month ends, **Mark filed** (1 click + PIN, optional filing reference). The figures are frozen on the return.
4. **Record payment**: amount, date paid, bank account (Zenith ••••4471), receipt number and receipt file. It posts Dr VAT output, Cr the bank, and the card reads **Paid 14 Jan · receipt …**.

## Acceptance criteria

### Main path
All figures are per company (entity) and calendar month in `Africa/Lagos`, in NGN, read from posted ledger lines dated in the month, never recomputed from rates. Opening journals and tax remittance journals are left out of every figure below.
- **VAT:** **Output VAT** = credits − debits on the company's account mapped to VAT. **Input VAT** = debits − credits on its input VAT account. **Net VAT** = Output VAT − Input VAT. **VAT to pay** = Net VAT when above zero, else ₦0.00 and the card reads "VAT credit ₦{−Net VAT} · not carried forward yet" (open question 1).
- **Consumption tax**, one return per company and state: credits − debits on the accounts mapped to the company's state taxes of that state, on lines whose hotel is in that state. **To pay** = that amount when above zero. (No input side.)
- **WHT deducted** (from suppliers, brick 6), one return per company and authority: credits − debits on the company's WHT payable account; each line's authority is the authority of the WHT rule its payment used. WHT rules gain an **authority** (data, To verify): NRS for payees that are companies, the state's IRS for individuals (the paying hotel's state). Lines show supplier, TIN, payment date, gross, rate and WHT.
- **WHT suffered** (deducted by corporate customers, brick 3): a list, not a return: WHT recorded on invoices in the month, with credit note number or **Awaited**, and the total still awaited for the company. Nothing is paid.
- **Source lines and check:** each figure opens its lines (day journals by hotel, credit notes, bills, petty cash, manual journals), each linked to its journal. Beside the VAT and consumption tax figures, the same sum from the stored tax lines (folio postings and credit notes of the company's hotels by business date in the month; input VAT on the company's approved, not void, bills dated in the month). When they differ, the card says "The ledger differs from the tax lines by ₦… · check manual journals and Suspense". This never blocks filing.
- **Return states:** `open → filed → paid`. A return row exists once someone files it; before that the card is live and reads Open (or **Overdue** after the due date).
  - **Mark filed** (`tax.remit`): only when the month is over (the company's latest business date is after the month's end), and refused while a rule the month used is To verify (the VAT or state tax rate in force; the WHT rules of the month's payments): "Verify VAT 7.5% in Settings › Taxes first." Stores the figures and the source-line totals as they were, the filing date, who filed and an optional reference. A return with nothing to pay reads **Nothing to pay** and needs no payment.
  - **Unfile** with a reason, only while it has no payment.
  - **Paid** when the payments recorded equal **To pay**; in between it reads "Filed · ₦… of ₦… paid".
  - **Changed since filed:** if the live figure later differs from the stored one (a journal dated back), the card says "Changed since filed by ₦… · include it in next month or amend with your accountant". Filing locks nothing in the ledger; `period.lock` does.
- **Months before go-live:** for a month that ends before the company's opening date there are no Vento lines; **Mark filed** asks for the amount to pay from the old system (labelled "From before go-live"), at most the payable account's opening balance less what is already recorded for earlier pre-go-live returns. No To verify check (Vento used no rule).
- **Record payment** (`tax.remit`), on a filed return: amount (above zero, at most what is still to pay), date paid (not after the company's latest business date, not in a locked month), the company's NGN bank account, receipt number (required) and receipt file (image or PDF, optional, private bucket, short-lived link). Posts journal source `tax_remittance` dated the date paid: Dr the return's payable account (VAT: the VAT account; consumption tax: the state's mapped account; WHT: WHT payable), Cr the bank account's ledger account. Idempotent by key.
- **Reverse payment** with a reason, while it isn't matched to a bank line and its month isn't locked: a reversing journal; the return goes back to filed.
- **Matching:** a remittance is a money-out candidate in Matching (brick 7) like a bill payment: same bank account, net amount, the date window, receipt number as reference hint.
- **Due dates** are data: dated rules per tax kind (and state for consumption tax), "day N of the following month", seeded To verify (VAT 21, WHT 21, consumption tax 21) and verified the way tax rates are. A card shows "Due 21 Jan" and, unverified, "(to verify)".
- **Report:** **Tax return** in the report catalogue (company, month, tax): the return as filed (or live), with its lines and payments, printable A4. Tax summary keeps its by-hotel view from closed days.

### Organization isolation
- Every new table has `organizationId`; another group's ids give "not found".

### Property scoping
- A company's returns are listed only to members with access to every hotel of the company (as Bank).

### Permissions, limits and approvals
- Viewing the Tax tab: `tax.remit` or `ledger.view`. Filing, unfiling and recording or reversing payments: `tax.remit` (finance; owner and group admin hold every row), personal sign-in (refused in a PIN session), PIN for Mark filed and Record payment, a connection. Unfile and reversal need a reason. No approval kind.

### Audit events
- `tax_return.filed` (figures), `tax_return.unfiled` (reason), `tax_remittance.recorded`, `tax_remittance.reversed` (reason), `tax_due_rule.verified`, `wht_rule.authority_set` if changed.

### Leakage exceptions
- None new.

### Offline behaviour
- Needs a connection; nothing queues.

### Business date
- Months are calendar months of journal dates (business dates for day journals). Payments post on the date paid; closed days never change.

### Tax lines
- Read only: the stored folio and credit note tax lines and bills' input VAT, as above. Service charge isn't a tax return (it goes to staff, brick 15).

### Foreign currency
- NGN only, from the ledger.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- No lines in the month: the card reads ₦0.00 with "Nothing posted in December". Month not over: Mark filed disabled with "You can file after 31 Dec." A tax's account not mapped: "Map VAT to an account in Accounting › Account mapping first." No NGN bank account: "Add a bank account in Settings › Companies first." Payment above what's left: "That's more than the ₦… still to pay." Reversing a matched payment: "Unmatch it in Matching › Money out first."

## Behind the scenes
- **Ledger:** remittance journal (source `tax_remittance`): Dr tax payable, Cr bank; reversals are reversing journals. Balanced per company, append-only.
- **Jobs:** none.
- **Import:** none.

## UI copy
**Tax**, **VAT**, **Consumption tax · Lagos**, **WHT deducted**, **WHT suffered**, **Mark filed**, **Unfile**, **Record payment**, **Reverse payment**, "Output VAT", "Input VAT", "VAT to pay", "VAT credit", "To pay", "Due 21 Jan", "Overdue", "Open", "Filed", "Paid", "Nothing to pay", "From before go-live", "Awaited", "Changed since filed by ₦…".

## Out of scope
- Filing with NRS or a state from Vento; VAT credit carried forward; penalties and interest; PAYE and payroll remittances (brick 13 adds them to this page); WHT credit notes issued to suppliers; paying from Vento; CIT.

## Tests
- Service: VAT figures equal output VAT tax lines less input VAT on a seeded month, credit notes and manual journals included, opening and remittance journals excluded; consumption tax split by state; WHT by authority; file refused before month end and while a rule is To verify; frozen figures and Changed since filed; before-go-live amount capped; payment posts balanced Dr payable Cr bank, refused above what's left, in a locked month and after the business date; reverse, refused when matched; key replay; matching suggestion; property scoping and cross-organization.
- e2e (desktop and phone): Kunle opens Tax, reads the VAT card, records a payment on the filed November return.
- Accessibility lines for Tax, light and dark.

## Demo seed
The demo's ledger opens on 3 Dec 2026 (go-live 4 Dec), so November has no Vento lines.
- **November VAT for Kora Hospitality Ltd** is a before-go-live return: filed with ₦3,280,000.00 (its VAT opening balance) and marked paid from Zenith ••••4471 on 14 Dec with a receipt number; the payment is a debit on Zenith's statement, matched, and the statement's closing balance retyped so the bank page still reaches ₦0.00 once its waiting lines are explained.
- **December VAT and Lagos consumption tax for Kora Hospitality Ltd** are open, in progress; the test asserts the VAT return equals its output VAT lines less input VAT (the plan's "November" line, moved to the first month Vento has lines).
- WHT deducted shows Bariga's payment under NRS; WHT suffered shows Halden's **Awaited** credit note.
- A one-off `apps/api/src/seed/tax-returns-once.ts` does the same on an already-seeded database, idempotently.

## Open questions
1. Carry a VAT credit (input above output) into the next month's return automatically, or leave it to the accountant?
2. Lagos consumption tax and WHT due days are seeded at the 21st To verify; the pilot's accountant confirms them.

## As built (15 Dec 2026)
Choices made where the spec was silent or couldn't be met as written:
- **Due days differ from the spec's "21 for all".** Checked against current sources before seeding (all To verify, dated rules in `tax_due_rule_templates`, migration 0077): VAT the 21st (Nigeria Tax Administration Act 2025, per the KPMG and Banwo & Ighodalo summaries); WHT to NRS the 21st and WHT to a state IRS the 30th (Deduction of Tax at Source (Withholding) Regulations 2024, reg. 7, per the PwC and EY summaries); Lagos consumption tax the 20th (Hotel Occupancy and Restaurant Consumption Law, per Templars and LIRS statements). A day beyond the month's length falls on its last day. Each is verified per group with a source (`finance.setup`).
- **WHT authority** is a new column on WHT rule templates and the group's rules (migration 0077 sets individuals to `state_irs`, companies to `nrs`, To verify). A state IRS return goes to the paying hotel's state, a stand-in for the payee's state of residence. A WHT payable line with no payment behind it (a manual journal) counts under NRS.
- **Verify WHT rule** (added after review): filing checks the WHT rules the month's payments used are verified, so a WHT card with an unverified rule names it ("Verify the WHT rule for supply of goods (company, 2%) first.") and, for `finance.setup`, shows **Verify WHT rule**: a source is required (not "Vento default" or one ending "to verify"), the rate is unchanged, audited `wht_rule.verified`.
- **The tax-lines check** counts folio postings and credit notes on business dates whose night audit journal is posted (so a day not yet in the ledger doesn't show as a difference), plus POS bills paid at the outlet (they post to VAT too); input VAT from approved, part-paid and paid bills (not opening ones) and petty cash expenses.
- **Which returns show:** VAT for a VAT-registered company or one with a filed VAT return; consumption tax for each state of the company's hotels with a state tax; WHT deducted for NRS always, and for any other authority with lines or a filed return.
- **A tax mapped to more than one account** (two state taxes of one state on different accounts, or VAT): the figure sums them all, but a payment clears one account, so Mark filed is refused: "Consumption tax · Ogun is mapped to more than one account (…). Map it to one account in Accounting › Account mapping first." (`TAX_MANY_ACCOUNTS`).
- **Consumption tax lines with no hotel** are in no state's return; each state card of the company says "₦… on the tax account has no hotel, so it is in no state's return · check manual journals".
- **Filing date** is the company's latest business date (as Bank's sign off), not the wall clock.
- **Date paid** can't be before the first day of the return's month, before-go-live returns too ("A payment for October 2026 can't be dated before 1 Oct 2026.").
- **Audit events** carry the company's first hotel and its latest business date (as Bank's); due-day and WHT rule verification are group-level and carry neither.
- **Payment reversal** is dated the payment's date paid, so it's refused if that month is locked; record a new payment instead.
- **Overdue** also shows on a filed return with nothing paid after its due date.
- **Receipt files** are JPEG, PNG or PDF up to 5 MB (JPEG metadata stripped), in the private bucket under a fresh random id per attempt (stored on the payment row), opened by a 60-second link. The file's SHA-256 is part of the request's fingerprint, so the same key with another file is a conflict, and a replay of a recorded payment uploads nothing; a file whose attempt didn't become the payment is deleted.
- **WHT suffered**'s total is every month's WHT still awaiting a credit note ("awaiting credit notes, all months"); the list is the month's.
- **Demo seed:** the demo's dates are relative to the day it's seeded, so "14 Dec" is the business date on the day; November VAT's receipt is NRS-VAT-2026-118842. The e2e test unmatches the seeded payment in Money out and reverses it before recording a new one (the spec's own rules forbid reversing a matched payment).
- **Report:** Reports › Tax return is per hotel like every report (its company's returns), with a Return pick; the month is the report's month.

Open questions (also in `DOMAIN.md`):
1. Carry a VAT credit into the next month automatically, or leave it to the accountant?
2. The due days above, and WHT to a state IRS going to the paying hotel's state, for the pilot's accountant to confirm.
