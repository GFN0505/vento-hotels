# Payroll run and payslips

- **Status:** approved (15 Dec 2026, Stage 5 plan row 13 with ⚑ 3 and ⚑ 12, and the owner-skips-approval rule of the same day).
- **Stage:** 5 (brick 13 of `stage-5-plan.md`; nothing here depends on brick 5, NRS e-invoicing, which is shelved)
- **Module:** HR & Payroll
- **Walkthroughs:** new `docs/journeys/payroll-run.md`: Yetunde (HR) prepares Kora Hospitality Ltd's November run, Kunle approves it, exports the bank schedule, marks it paid and the payslips go out. Golden thread hop 11: the November run is prepared by HR and approved by Kunle with payslips and its ledger lines; the service charge share (the ₦47,393.88) stays for brick 15.
- **Screens:** #16 Payroll run review (`PayrollRun`), Payslip A4 (`Payslip`); #29 approvals inbox. Built as **Payroll** under the Employees area of the sidebar, behind the `hr_payroll` switch.
- **Decisions:** 0040 (Stage 5 choices), 0027 (approvals), 0021 (feature switches); the owner-skips-approval decision record when that brick lands.

## Problem
Kora works its payroll out in a spreadsheet each month: PAYE by hand, pension and NHF from last year's rates, a bank upload typed from the staff list. Nobody checks who was added since last month, and the person who prepares it is often the person who approves it. Brick 12 put every employee in Vento once; this brick pays the salaried ones.

## Persona and job
- **HR** (Yetunde Ogunleye, group, laptop): prepares the month's run per company, checks what changed, sends it for approval. Monthly.
- **Finance** (Kunle Ade): approves, exports the bank schedule and remittance schedules, marks it paid. Monthly.
- **Owner** (Adaeze): may approve; an owner who prepares a run approves it themself (self-approved, on her report).

## Success looks like
- A 25-person run is prepared, reviewed and sent for approval in under 5 minutes, with no figure typed.
- Every new joiner, leaver, pay change and bank change since last month is on the review before anyone approves (the ghost-worker check).
- Nobody but the owner approves a run they prepared; approved runs never change.

## User flow
1. Payroll (hotel switch: Kora Victoria Island → its company, Kora Hospitality Ltd): runs by month with status and net total. **Prepare November** (1 click: company and month prefilled).
2. The run (draft): totals (gross, PAYE, pension, NHF, net, employer costs); **What changed since October** (joiners, leavers, pay changes, bank changes); one line per employee with gross, each deduction and net; flags (Missing bank details). **Add a one-off line** to a person (label, addition or deduction, amount, reason). **Recalculate** after an employee changes.
3. **Send for approval** → `reviewed`, in Kunle's approvals inbox.
4. Kunle opens it from the inbox, reads the same review, **Approve** (or **Send back** with a reason). It locks and posts to the ledger.
5. **Download bank schedule** (Excel) and the remittance schedules; he uploads the file at the bank.
6. **Mark as paid** (date, bank account) → `paid`; payslips are emailed to those with an email; **Print payslips** for the rest.

## Acceptance criteria

### Main path
- **Run:** one per company and month, `draft → reviewed → approved → paid`; a draft can be discarded. Its document date is the month's last day, in an open month (⚑ 3). A month after the current one can't be prepared.
- **Who is in:** the company's salaried employees who were employed during the month (started on or before its last day; no leaving date, or one on or after its first day), at their pay components in force on the month's last day. A joiner or leaver in the month is paid for their calendar days in it. Casual staff come with brick 15 ("Casual staff are paid with brick 15" on the run).
- **Deductions, per employee, each line naming its rule version and rate:**
  - **PAYE** by the employee's state of residence (rule for that state, else the all-states rule), Nigeria Tax Act 2025 bands and reliefs, on the cumulative method: taxable pay to date this tax year (year to date from brick 12 plus earlier runs plus this month) less reliefs, the bands scaled to the months covered, less PAYE already deducted; never below ₦0.00. Check the `nigeria-compliance` skill and current law.
  - **Pension:** employee 8% and employer 10% of pensionable pay (components flagged pensionable).
  - **NHF:** 2.5% of Basic, employee.
  - **NSITF** 1% and **ITF** 1%: employer costs, not deducted from pay.
  - **One-off lines** (other deductions or additions): typed in the draft with a label and reason; taxable flag for additions.
  - **Net** = gross + additions − PAYE − employee pension − NHF − other deductions; a net below ₦0.00 is refused for that person ("Net pay for Peter Eko would be below zero").
- **Money:** every amount with the decimal helpers, rounded once per line, half-up; NGN only.
- **Review:** what changed since the company's previous run (joiners, leavers, pay changes with old and new gross, bank changes, employees with missing bank details) and the totals beside last month's.
- **Approval refused** while a rule in force for the month is To verify: "Check the pay rules first: PAYE bands for Lagos are To verify." (link to Settings › Payroll).
- **Locking:** an approved or paid run never changes; corrections go into the next run as one-off lines.
- **Bank schedule (⚑ 12):** an Excel file, one generic layout: employee, bank, account number, account name, net amount, narration ("Salary Nov 2026"). People with missing bank details aren't on it and are listed under it. Vento never moves money.
- **Remittance schedules:** PAYE per state, pension per PFA (with RSA PINs, employee and employer parts), NHF, NSITF and ITF, each a file and a row on brick 8's **Remittances** (tax, authority, period, amount) to be marked paid there.
- **Mark as paid:** date (not before approval, in an open month) and the company bank account.
- **Payslips:** A4 PDF per employee (company, month, earnings, each deduction with its rate, employer pension, net, year to date, bank last 4), emailed through Resend on Mark as paid where the employee has an email; **Print payslips** gives one PDF of the others. A payslip can be reprinted.

### Organization isolation
- Every new table has `organizationId` and composite FKs `(organization_id, …)`; another group's run, line or employee id answers "not found" for reads and mutations alike.

### Property scoping
- A run is a company's. Seeing or acting on it needs access to every hotel of that company (`ALL_HOTELS_NEEDED`, 403); same-group runs of a company out of reach are "not found" by id. The hotel switch shows the selected hotel's company; All hotels lists every company's runs.

### Permissions, limits and approvals
- `payroll.prepare` (`hr`, `finance`): prepare, recalculate, one-off lines, discard, send for approval.
- `payroll.approve` ("Approve payroll run": `finance`, owner): approve or send back, never a run they prepared or last changed. Approval kind `payroll_run` in the inbox.
- **Owner skips approval:** when the owner sends a run they prepared, it is approved at once, recorded as self-approved by the owner in the audit event and listed on the owner's daily report. Use the owner-skips-approval brick's helper if it has merged; otherwise the merging second adopts it.
- `payroll.pay` (`finance`): bank schedule, remittance schedules, mark as paid. Reading runs and payslips needs `employee.pay_view` too.
- All need a personal sign-in (refused in a PIN session and on shared devices) and a connection.

### Audit events
- `payroll_run.prepared`, `payroll_run.recalculated`, `payroll_run.line_added/removed` (label, amount, reason), `payroll_run.discarded`, `payroll_run.submitted`, `payroll_run.sent_back` (reason), `payroll_run.approved` (totals; `selfApproved` for the owner), `payroll_run.paid` (date, bank account last 4), `payroll_run.exported` (which file), `payslip.sent` / `payslip.printed`. Totals only; no per-person amounts or account numbers in audit events or logs.

### Leakage exceptions
- No new kind. The review is the ghost-worker check; the owner's self-approved run is on her daily report ("November payroll · Kora Hospitality Ltd · approved by you · net ₦…").

### Offline behaviour
- Needs a connection: "You're offline. Payroll needs a connection."

### Business date
- Not relevant: a run is a company document dated the month's last day (⚑ 3); approve and mark paid need that month (and the paid date's month) open.

### Tax lines
- Not relevant (pay deductions from the statutory pay rules, not tax lines on postings).

### Foreign currency
- NGN only.

### Availability locking
- Not relevant. Two prepares of the same company and month at once: one run (unique key), the second gets it. Status changes lock the run row and check its version; two approvals racing approve once.

### Empty, error and edge cases
- No salaried employees: "Kora Hospitality Ltd has no salaried employees for November." Run exists: "November is already prepared." Month locked: "November is locked in the ledger." Preparer approving: "Someone else approves a run you prepared." Amounts that round to ₦0.00 are refused.

## Behind the scenes
- **Ledger** (on approval, journal dated the month's last day): Dr salaries and wages by hotel and department (gross; someone at several hotels split equally, remainder to the first), Dr employer pension, NSITF and ITF; Cr PAYE payable, pension payable (both parts), NHF payable, NSITF payable, ITF payable, other deductions payable and net pay payable. **Paid:** Dr net pay payable, Cr bank, matched in brick 7. Remittances paid on brick 8's page clear the payables. Unmapped accounts go to Suspense as in brick 2.
- **Jobs:** payslip emails in a pg-boss job, idempotent per payslip, with delivery logged.
- **Notifications:** approval request in the inbox; payslip emails.

## UI copy
**Payroll**, **Prepare November**, **Recalculate**, **Add a one-off line**, **Send for approval**, **Approve**, **Send back**, **Download bank schedule**, **Remittance schedules**, **Mark as paid**, **Print payslips**, **Discard draft**, "What changed since October", "Joined", "Left", "Pay changed", "Bank changed", "Missing bank details", "Approved by you (owner)", "Paid on …".

## Out of scope
- Service charge share and casual staff (15), attendance and leave effects (14, 16), loans and advances, off-cycle or bonus runs, paying from Vento (⚑ 12), filing returns with any authority, payslips by WhatsApp.

## Tests
- Service: PAYE cumulative with year to date (mid-year import) and per state; pension, NHF, NSITF, ITF with rule versions named; proration for a joiner and a leaver; net below zero refused; To verify blocks approval; preparer can't approve; owner self-approves with the flag; approved run locked; send back; bank schedule leaves out missing bank details; remittance rows; ledger journal balances; mark paid posts Dr net pay payable Cr bank; payslip job idempotent; property scoping and other organization 404s on reads and mutations by id; racing prepares and approvals with `Promise.all`; idempotent replays; audit events without per-person amounts.
- e2e (desktop and phone): Yetunde prepares and sends a run; Kunle approves and marks it paid.
- Accessibility lines for Payroll, a run and a payslip view, light and dark.

## Demo seed
- Pay rules in force for 2026 marked checked by Kunle.
- Kora Hospitality Ltd's **November 2026 run**: prepared by Yetunde, approved by Kunle, paid on 30 Nov from Zenith ••••4471, payslips sent; its journal in the ledger and its remittance rows on Remittances.
- December left to prepare, so the owner can try it as Yetunde (prepare, send) and Kunle (approve, mark paid).
- `apps/api/src/seed/payroll-run-once.ts` does the same on an already-seeded database, idempotently.

## Open questions
None.

## As built
Built 15 Dec 2026 (migration 0085). Where the build differs from, or settles, the spec above:
- **Where it lives:** **Payroll** is a button on the Employees page (`/employees/payroll`), with the run at `/employees/payroll/$runId` and a payslip at `/employees/payroll/$runId/payslips/$lineId`, all behind `FeatureGate` for `hr_payroll` and lazy-loaded. No new sidebar item: the Employees entry stays the module's door. Under All hotels, **Prepare** offers the one company with salaried staff; with several, pick a hotel first.
- **Owner skips approval:** the shared helper of the owner-skips-approval brick was not on `main`, so payroll does it on its own (`ownerApproves` in `apps/api/src/payroll/approve.ts`): an owner's Send for approval approves at once, `payroll_run.approved` carries `selfApproved: true` and `exception: 'self_approved'` with the company's `entityId`, and the owner's daily report lists it under the company ("November payroll · Kora Hospitality Ltd · approved by you · net ₦…"). Switch to the shared helper when it merges.
- **Who approves:** finance first, then the owner, who covers every hotel of the company, never the preparer nor the member who last changed the run (Recalculate, a one-off line). If nobody else can, "Someone else approves a run you prepared."
- **Approval wait:** 30 days like a journal; an expired request returns the run to draft. Send back (decline) returns it to draft with the comment, shown on the run.
- **PAYE details:** no rent relief is applied, because Vento holds no rent figure per employee yet (the rule is kept with the reliefs; needs confirmation). Year-to-date gross from before Vento is treated as all taxable, and year to date holds no NHF. Bands are scaled by months covered ÷ 12.
- **ITF** is charged by headcount only (the rule's minimum employees); turnover isn't known to payroll.
- **Journal:** dated the month's last day before that day has come (posted ahead of the business date, the month must be open). Unmapped payroll accounts fall to Suspense like brick 2. Five accounts were added to the default chart (2150 NSITF payable, 2160 ITF payable, 2170 Net pay payable, 2180 Other payroll deductions payable, 6040 NSITF and ITF) and the payroll mapping kinds `payroll_cost` and `payroll_payable`.
- **Missing bank details or nothing to pay:** both are left off the bank schedule ("Not on this schedule") and listed as held on the run; a missing-bank net stays in 2170 Net pay payable after Mark as paid, until paid by hand and journalled.
- **Months in order (review):** cumulative PAYE reads the company's earlier approved runs this tax year, so Send for approval and the approval are refused while an earlier month of the same company and tax year is a draft or waiting ("Approve October first."), or a later month is already approved ("November is already approved. Put corrections in the next run."). At the yes the run must still rest on what its lines were worked from: each person's earlier pay this year (earlier runs and year to date) as stored on the line, and no pay rule version added since the lines were worked ("Recalculate first: an earlier run or year to date changed." / "Recalculate first: the pay rules changed."); the approver sends it back to be recalculated.
- **Paid journal** follows the approval's: posted on Mark as paid only when the approval posted one (the run's journal), whatever the finance switch says at the moment of paying.
- **Payslip emails** are queued after Mark as paid commits. A payslip still queued 10 minutes later (the process stopped before the job was queued) reads **Payslip not sent** on the run, and **Print payslips** includes it with everyone without an email.
- **Payslips** (screen, PDF and print) exist only for approved or paid runs; a draft's lines don't open one.
- **Approver:** the approval is asked only of someone who can also see pay (`employee.pay_view`), and the yes re-checks the switch, a personal sign-in, `payroll.approve` and `employee.pay_view`.
- **Remittance rows** on Finance › Tax are written only with the `finance` switch on. They carry the run's figures, can be paid there, never filed or unfiled ("From payroll"). Their due dates aren't seeded (no rule checked yet).
- **Mark as paid:** the paid date can't be after today as well as not before approval; the month must be open.
- **Print payslips:** the people without an email; when everyone was emailed it prints everyone.
- **Casual staff** aren't on the run; the run says "Casual staff aren't on this run. They are paid separately for now." (brick 15 pays them).
- **Demo seed:** the month before go-live is locked by the ledger seed and already in the opening balances, so a paid November run can't be posted without counting it twice. The seed marks the pay rules in force checked by Kunle ("Demo only: marked checked for the walkthrough, not checked against the law") and leaves the current month to prepare; the November run of the walkthrough is done by hand in the demo (`payroll-run-once.ts` does the same on a seeded database, idempotently).
- **Statutory values** are only those seeded by brick 12 as dated pay rules, every one To verify until finance checks it; payroll reads nothing from code.
