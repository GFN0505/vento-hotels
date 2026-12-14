# Bank reconciliation

- **Status:** built (Stage 5 brick 7, 15 Dec 2026; approved 13 Dec 2026, Stage 5 plan row 7). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 7 of `stage-5-plan.md`; brick 5, NRS e-invoicing, is shelved and nothing here depends on it)
- **Module:** Finance (bank)
- **Walkthroughs:** Kunle reconciling Zenith ••••4471 for November in the Stage 5 close walkthrough; Stage 1's bank matching walkthrough gains money out.
- **Screens:** #15 `Reconciliation` and #34 matching layout; reconciliation statement on #35. Built as a plain **Bank** tab under Finance (not inside the Ledger page), and money out joins the existing **Matching** queue.
- **Decisions:** 0040 (Stage 5 choices), 0004 (ledger), 0036 (closed days never change), 0021 (feature switches).

## Problem
Kunle gets the Zenith statement at month end and ticks it against Vento by hand. Money in is already matched (Stage 1 brick 11), but money out isn't: supplier payments recorded in Vento (brick 6) are never confirmed against the bank, bank charges and stamp duty never reach the ledger, and a debit nobody can explain sits unnoticed.

## Persona and job
- **Finance** (Kunle), laptop, monthly per bank account (and weekly for matching): imports the statement, matches money out, posts charges, signs off the month.
- **Owner** (Adaeze): sees unexplained money out on the daily report; reads the signed reconciliation.

## Success looks like
- Every bank account has a signed reconciliation per month whose difference is ₦0.00.
- Every debit on the statement is matched to a Vento record, posted as a bank charge, or flagged to the owner within the hotel's flag-after days.
- Bank charges and card fees are in the ledger without a manual journal.

## User flow
1. Kunle imports Zenith ••••4471's November statement in Finance › Matching (as today); debits come in too, and the import takes the statement's closing balance from the last line's balance (or he types it).
2. Matching › **Money out**: each debit shows its suggestion (a bill payment or petty cash top-up from that account with the same amount, a date within the window and the reference). **Accept**, **Match to…** (pick a record), or **Bank charge** (pick the expense account: bank charges, stamp duty).
3. Finance › **Bank** › Zenith ••••4471 › November: statement closing balance, plus money in not yet on the statement, less money out not yet on the statement, equals the ledger balance (corrected 15 Dec 2026: the signs were the wrong way round). Difference ₦0.00 → **Sign off** (1 click + PIN). It reads **Signed by Kunle Bello, 2 Dec**.

## Acceptance criteria

### Main path
- **Import debits:** brick 11's bank statement import accepts money out (a debit column, or negative amounts) as statement lines with direction `out`; credits behave as today. Duplicate lines are refused by fingerprint as today. Each import stores the statement's closing balance and its date (last line's running balance, else typed at mapping); a later import for the same account replaces the closing balance only for a later date.
- **Matching money out** (same queue, a Money in / Money out filter): a debit matches one record from the same bank account: a supplier bill payment (brick 6) or a petty cash top-up. Suggestion = same amount (net paid for a bill payment), within the matching window, reference hint. Accept or pick manually; unmatch with a reason (not in a signed month). One record matches one line. Payroll payments join the same list when brick 13 builds them.
- **Bank charge:** an unmatched debit can be posted as a bank charge: the person picks an expense account of the account's company (bank charges, stamp duty, …) and a hotel; Vento posts Dr that account, Cr the bank account, dated the line's date. Reversible with a reason while the month isn't signed or locked.
- **Card fees:** where a terminal or Paystack settlement credit matches with a fee (gross − settled), the fee posts Dr card fees, Cr the bank (or clearing) account so the bank ledger moves by the settled amount. Card fees is a mapped system account.
- **Reconciliation** per bank account per month (Finance › **Bank**): ledger balance of the account's ledger account at month end; statement closing balance at month end; **money in not yet on the statement** (ledger debits to the bank account dated in or before the month with no statement line matched by month end); **money out not yet on the statement** (likewise, credits); **statement lines not yet in Vento** (unmatched, not posted); **difference** = statement closing + money in not yet on statement − money out not yet on statement − ledger balance (corrected 15 Dec 2026; as built, lines Vento records after the month are subtracted too, so the difference equals the statement lines not yet in Vento). Each item links to its record or line.
- **Sign off:** `bank.reconcile`, personal sign-in, PIN; only when the difference is ₦0.00, there are no unexplained statement lines in the month and the closing balance is set. Signing stores the figures and items as they were. A signed month is locked: its lines can't be unmatched, posted charges can't be reversed, and the months before it must be signed first (in order).
- **Unexplained money out:** a debit neither matched nor posted after the hotel's flag-after days (the existing matching setting) is an exception `bank_debit_unexplained` on the owner's daily report, like unmatched money in.
- **Report:** **Bank reconciliation** in the report catalogue: the signed (or current) statement for an account and month, printable A4.

### Organization isolation
- Every new table has `organizationId`; another group's ids give "not found".

### Property scoping
- Bank accounts belong to a company; a member sees an account's reconciliation only with access to every hotel the account serves (else the account isn't listed). Matching follows brick 11's scoping.

### Permissions, limits and approvals
- `bank.reconcile` (finance; owner and group admin) for the Bank tab, money-out matching, bank charges and sign off. Behind the `finance` switch, personal sign-in (refused in a PIN session), a connection. Unmatch and charge reversal need a reason. No approval kind.

### Audit events
- `bank_line.matched` / `bank_line.unmatched` (reason) for money out, `bank_charge.posted`, `bank_charge.reversed` (reason), `bank_statement.closing_set`, `bank_reconciliation.signed` (figures).

### Leakage exceptions
- `bank_debit_unexplained` (owner's daily report).

### Offline behaviour
- Needs a connection; nothing queues.

### Business date
- Charges post on the statement line's date into a separate journal, refused in a locked month; closed days never change. Months are calendar months in `Africa/Lagos`.

### Tax lines
- None (stamp duty is an expense line here).

### Foreign currency
- NGN accounts only; a foreign-currency account shows "Reconciliation is NGN only for now."

### Availability locking
- Not relevant.

### Empty, error and edge cases
- No statement for the month: "Import November's statement first." Closing balance missing: "Type the statement's closing balance." Difference not zero: Sign off disabled with "Difference ₦… — match or post the items first." Earlier month unsigned: "Sign off October first." Unmatch in a signed month: refused. Account not mapped to a ledger account: "Map Zenith ••••4471 to a ledger account first."

## Behind the scenes
- **Ledger:** bank charge journal (source `bank_charge`): Dr expense by hotel, Cr bank account. Card fee: Dr card fees, Cr bank/clearing, with the settlement's match. Reversals are reversing journals. Balanced per company, append-only.
- **Jobs:** the existing daily matching check raises `bank_debit_unexplained`.
- **Import:** extends the bank statement kind; no new go-live import (opening balance comes from the first statement's opening running balance).

## UI copy
**Bank**, **Money in**, **Money out**, **Accept**, **Match to…**, **Bank charge**, **Sign off**, "Statement closing balance", "Money in not yet on the statement", "Money out not yet on the statement", "Statement lines not yet in Vento", "Ledger balance", "Difference", "Signed by {name}, {date}", "Not signed".

## Out of scope
- Bank feeds or API connections; payroll matching until brick 13; foreign-currency reconciliation; reopening a signed month; paying from Vento.

## Tests
- Service: import with debits and closing balance; suggestion and accept/match/unmatch for bill payments and top-ups; one record one line; bank charge post and reverse with journals balanced; card fee on settlement match; reconciliation figures and difference; sign off refused with difference, unexplained lines, earlier month unsigned; locked after sign off; `bank_debit_unexplained` after flag-after days; key replays; property scoping and cross-organization.
- e2e (desktop and phone): Kunle matches a debit, posts a bank charge and signs off a month.
- Accessibility lines for Bank and a reconciliation, light and dark.

## Demo seed
Zenith ••••4471's November statement carries money out: the Paid Bariga bill payment, the Victoria Island petty cash top-up, a bank charge and stamp duty (both posted), and the closing balance, so November reconciles to ₦0.00 and is ready for Kunle to sign off. One unexplained debit lands in December for the owner's report. A one-off `apps/api/src/seed/bank-reconciliation-once.ts` does the same on an already-seeded database, idempotently.

## As built (15 Dec 2026)
Choices made where the spec was silent or couldn't be met as written:
- **Demo month.** The demo's ledger opens the day before go-live, so there is no finished November to sign. The seed builds the go-live month in progress instead: the top-up waits with "Reference found", Bariga's payment is matched, the SMS charge and transfer levy are posted to 6130, a ₦25,000.00 POS web purchase is unexplained, and the closing balance is typed so that the difference equals the lines still waiting (Money in's unmatched transfers, the top-up, the POS purchase) and reaches ₦0.00 once they are explained. Sign off waits for the month to end. The e2e test therefore matches, posts and reads the month but doesn't sign; signing is covered by the service tests.
- **The month must be over to sign** (the company's latest business date is after the month's end), so a month isn't signed while lines can still arrive.
- **Lines Vento records after the month.** A statement line in the month matched to a payment dated after it is its own section ("Less lines Vento records after the month") rather than an unexplained line; the difference formula subtracts it.
- **Closing balance.** Taken per month from the import (the last line's running balance in that month, newest-first files handled) and typed on the Bank page (Type closing balance, dated the month's end), not at the import's mapping step. Append-only; the newest wins.
- **Access.** An account is listed only to members with access to every hotel of its company (the spec says every hotel it serves; a company account serves them all).
- **Money out in Matching** per hotel lists the debits of the hotel's company's NGN accounts. Statement import for those accounts is offered to anyone with `bank.reconcile`.
- **Bill payments matched to a line** can't be reversed on the bill until unmatched ("This payment is matched to a bank line. Unmatch it in Matching › Money out first.").
- **Card fees** post when a terminal or Paystack settlement line is set aside (automatically at import or by hand): Dr bank (arrived), Dr card fees (terminal gross − arrived), Cr the provider's clearing account (Suspense when none is mapped); reversed when brought back. Card fees maps to 6130 on first use (audited `ledger_mapping.card_fees_added`). Lines on or before the opening date post nothing. `apps/api/src/seed/bank-reconciliation-once.ts` backfills these journals on an already-seeded database.
- **What sign off freezes.** Sign off locks the statement side (the month's lines can't be unmatched, reversed, brought back, imported or undone) and stores the figures and items as they were. It doesn't stop ledger postings dated in that month (a manual journal or a late bill payment from the account): they change the ledger balance, so they appear in the next month's reconciliation as a difference or a timing item. To stop them, lock the month with `period.lock` (Finance › Ledger › Months).
- **The difference formula** was corrected after review (15 Dec 2026): statement closing + money in not yet on the statement − money out not yet on the statement − lines recorded after the month − ledger balance. The demo's typed closing balance is computed the same way; `bank-reconciliation-once.ts` retypes it on a database seeded with the first cut.
- **Set-asides as other income or not a hotel payment** post no journal; until finance journals them they appear under Statement lines not yet in Vento and in the difference.

Open questions (also in `DOMAIN.md`):
1. Paystack's fee: the settlement doesn't store the gross, so Paystack settlements post no fee. Fetch the gross from Paystack, or post fees from the settlement report?
2. Refunds by transfer and transfers between the group's own accounts have no record to match. Add them to Money out's candidates, or keep them as manual journals?
3. Should other income and not-a-hotel-payment set-asides post a journal (to which account)?
4. Credits on an account used only for suppliers aren't listed under money in; acceptable?
5. Should a month be signable before it ends (e.g. a statement dated the 30th)?
