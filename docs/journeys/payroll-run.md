# Payroll run (Stage 5 brick 13)

## Who, goal, device, stage
- **Who:** Yetunde Ogunleye (HR, the whole group), Kunle Ade (finance), Mrs Adaeze Okafor (owner).
- **Goal:** Kora Hospitality Ltd's staff are paid the right net each month with no figure typed; every joiner, leaver, pay change and bank change is seen before anyone approves; nobody approves a run they prepared; the books, the remittances and the payslips follow by themselves.
- **Device:** Yetunde on the HR office laptop; Kunle on the finance office PC (approvals also on his phone); Adaeze on her phone.
- **Stage:** 5, brick 13 (`specs/stage-5-payroll-run.md`).
- **Screens:** #16 Payroll and the run review (`PayrollRun`), the payslip (`Payslip`); #29 approvals inbox; Finance › Tax (remittances); Cash › Matching; #20 the owner's daily report.
- **Demo seed:** the 25 employees of Kora Hospitality Ltd from brick 12 (22 salaried, 3 casual; Joy Effiong and Danjuma Audu without bank details), the 2026 pay rules marked checked by Kunle for the demo only, and the current month left to prepare. All made up.

## The walkthrough

1. **Yetunde opens Payroll.**
   - *Does:* **Employees › Payroll**, hotel switch on Kora Victoria Island.
   - *Sees:* Kora Hospitality Ltd's runs by month with status and net, and **Prepare November** (the month after the last run, never after this one).
   - *Record:* nothing.
   - *If wrong:* offline, "You're offline. Payroll needs a connection."; without `employee.pay_view` and a payroll permission, "Only HR, finance and the owner see payroll runs."; a member without every hotel of the company is refused ("Payroll for Kora Hospitality Ltd needs every one of its hotels. Ask someone who works at all of them.").

2. **She prepares November in one click.**
   - *Does:* **Prepare November**.
   - *Sees:* the draft: totals (gross, additions, PAYE, pension, NHF, other deductions, net, employer pension, NSITF and ITF) beside last month's; **Checks** ("2 people aren't on the bank schedule (missing bank details or nothing to pay): ₦… held."; any pay rule To verify, linked to Settings › Payroll); **Service charge** (brick 15: each hotel's pool, "Kora Victoria Island: ₦… collected, ₦… shared by 19", days from attendance or typed); the three casuals at daily rate × days worked, with PAYE and no pension or NHF; **What changed since October** (Joined, Left, Pay changed with old and new gross, Bank changed, Missing bank details); one line per employee with gross, PAYE, pension, NHF and net, "20 of 30 days" for a joiner, and days worked and the service charge share ("18 days worked · from attendance · 2 points · Service charge ₦…"). Where Rosters & attendance is off she presses **Days worked** on a line and types them.
   - *Record:* a `payroll_runs` row (draft) and one `payroll_run_lines` row per person, each deduction naming its rule version, state and rate; audit `payroll_run.prepared` with totals only. Two clicks at once give one run.
   - *If wrong:* service charge would be shared on days worked far short of the roster (or, with no roster, of the days so far): **Attendance looks incomplete** ("Days worked cover 12 of 230 rostered days for the people sharing service charge…", the ten furthest short by name); she checks Attendance or gives a reason, kept on `payroll_run.prepared` with the figures. The same on **Recalculate**. A draft prepared before (or whose attendance changed since) shows it in **Checks** with **Open Attendance** and **Acknowledge**; **Send for approval** says "Attendance looks incomplete … acknowledge the warning with a reason, before sending for approval." until she does. "November is already prepared." (opens it), "Kora Hospitality Ltd has no salaried employees for November.", "November is locked in the ledger.", "Net pay for Peter Eko would be below zero."

3. **She adds overtime and sends it.**
   - *Does:* **Add a one-off line**: Peter Eko, Addition, "Overtime", ₦15,000, PAYE applies, reason "Covered 3 night shifts". Then **Send for approval**.
   - *Sees:* the line under **One-off lines** and Peter's net up; then **Reviewed** "With Kunle Ade".
   - *Record:* `payroll_run_adjustments` and the recalculated line; audits `payroll_run.line_added` (label, amount, reason) and `payroll_run.submitted`; an approval request of kind `payroll_run` to Kunle, who covers every hotel of the company and neither prepared nor changed it.
   - *If wrong:* an amount that rounds to ₦0.00 is refused; someone changed the run meanwhile: reload.

4. **Kunle approves it.**
   - *Does:* the bell or **Approvals**, the row "November 2026 payroll ₦… net · 22 staff · Kora Hospitality Ltd", **Approve with PIN** (or **Decline** with a comment to send it back).
   - *Sees:* the run **Approved**, "Approved by Kunle Ade".
   - *Record:* in one transaction, the run locked, one journal dated 30 Nov (Dr salaries and wages by hotel and department, employer pension, NSITF and ITF; Cr PAYE, pension, NHF, NSITF, ITF, other deductions and net pay payable) and one remittance row each on Finance › Tax (PAYE Lagos, pension per PFA, NHF, NSITF, ITF); audit `payroll_run.approved` with totals.
   - *If wrong:* "Check the pay rules first: PAYE bands for Lagos are To verify." (approval waits); "Approve October first." while an earlier month is open; "Recalculate first: an earlier run or year to date changed." or "…the pay rules changed." (send it back to be recalculated); "Someone else approves a run you prepared."; two approvals at once approve once.

5. **He pays it at the bank.**
   - *Does:* **Download bank schedule** (Excel: employee, bank, account number, account name, net, "Salary Nov 2026"; people without bank details listed under it) and **Remittance schedules** (PAYE per state, pension per PFA with RSA PINs, NHF, NSITF, ITF). He uploads the schedule at Zenith; Vento never moves money. Then **Mark as paid**: the date and Zenith ••••4471.
   - *Sees:* **Paid**, "Paid on 30 Nov 2026"; **Print payslips**.
   - *Record:* the paid journal (Dr net pay payable, Cr Zenith ••••4471 for everyone on the schedule), waiting on Cash › Matching for the bank's debit; one payslip email per person with an email, sent by a `payroll.send-payslip` job (once each, delivery logged); audits `payroll_run.exported`, `payroll_run.paid` (date, bank last 4), `payslip.sent`.
   - *If wrong:* a date before the approval or after today, or in a locked month, is refused.

6. **The staff get their payslips; the rest are printed.**
   - *Does:* **Print payslips** for those without an email; or open any person's payslip from the run and **Download PDF**.
   - *Sees:* an A4 payslip: company, month, earnings, each deduction with its rate, employer pension, NSITF and ITF, net, year to date and the bank's last 4 digits.
   - *Record:* audit `payslip.printed`.

7. **The owner's own run.**
   - *Does:* Adaeze prepares Kora PH Ltd's run herself and presses **Send for approval**.
   - *Sees:* **Approved**, "Approved by you (owner)"; next morning, under Kora PH Ltd on her report, under **Self-approved by the owner**, "Payroll run · November 2026 · Kora PH Ltd" with the net pay.
   - *Record:* `payroll_run.approved` with `selfApproved: true`, and `approval.self_approved` (`exception: 'owner_self_approved'`, kind `payroll_run`, the company's `entityId`, no hotel), the line every self-approved kind writes (decision 0041).

## Controls
- **Ghost-worker check:** joiners, leavers, pay and bank changes since the last run are on the review before approval.
- **Two people:** never approved by the preparer or the last changer; the owner's own run is on her report.
- **Locks:** approved and paid runs never change (service and database trigger); corrections go into the next run as one-off lines.
- **Need-to-know:** runs and payslips need `employee.pay_view`; audit events and logs carry totals only, never a person's pay or account number.

## Targets
- A 25-person run prepared, reviewed and sent in under 5 minutes, with no figure typed.

## Becomes tests
- `apps/api/src/payroll/calc.test.ts`: PAYE bands at their edges, the cumulative method, proration and splits.
- `apps/api/src/payroll/payroll.test.ts`: prepare, one-off lines, approval rules, locks, the journal, remittances, the bank schedule, Mark as paid and payslip emails, owner self-approval, scoping and another group, races and replays.
- `apps/web/e2e/payroll.spec.ts`: Yetunde prepares and sends a run; Kunle approves it and marks it paid.

## Open questions
- Rent relief needs a rent figure per employee. Whether the service charge share is taxed as pay is To verify with the accountant (brick 15).
