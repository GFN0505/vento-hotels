# Service charge sharing and casual staff

- **Status:** approved (Stage 5 plan row 15 with ⚑ 13, owner 13 Dec 2026)
- **Stage:** 5 (brick 15 of `stage-5-plan.md`)
- **Module:** HR & Payroll, with Finance
- **Walkthroughs:** `payroll-run.md` steps 2–3 (changed); `00-golden-thread.md` hop 11 (built)
- **Screens:** #16 Payroll run (`PayrollRun`, the service charge line, partial); the employee page (Service charge card, pattern); Settings › Payroll (Service charge kept back, pattern)
- **Decisions:** 0040 (Stage 5 choices), 0041 (the owner's own run is self-approved; unchanged here), 0021 (`rosters_attendance` decides where days worked come from)

## Problem
Kora charges guests 10% service charge and the staff expect it back. Today finance adds up the month's service charge from the night audit sheets, HR counts each person's days from the signing book, a spreadsheet splits the pot, and the share is paid outside payroll with no PAYE taken. Casual cleaners and banquet helpers are paid in cash from a list. Nobody can show that what was shared equals what was collected.

## Persona and job
- **HR** (Yetunde, laptop): once a month, prepares payroll with the share and the casuals in it; types days worked where attendance isn't used.
- **Finance** (Kunle): sets each hotel's kept-back %, marks the share's tax rule checked, approves the run.
- **Staff:** see "Service charge share" on their payslip, taxed like the rest of their pay.

## Success looks like
- The share and the casuals are in the same run, with nothing added up by hand.
- What was shared plus what was kept back equals the service charge payable posted for the hotel that month, to the kobo.
- With attendance on, nobody types a day.

## User flow
1. **Employees ›** a person **› Service charge › Change**: Shares service charge, Points (1 by default), Pension and NHF apply (off for casuals by default). Save.
2. **Settings › Payroll › Service charge kept back**: Edit a hotel's % with a reason (0% by default).
3. **Employees › Payroll › Prepare November** (1 click): the run now has **Service charge** (each hotel's pool: collected, kept back, shared among N people) and each line's days worked and share; casuals are on it at daily rate × days.
4. Attendance off: **Days worked** on a line (draft only), type the days, Save.
5. Send for approval, approve and pay as in brick 13.

## Acceptance criteria

### Main path
- Given Victoria Island's service charge payable posted in November is ₦47,393.88 and nothing is kept back, when Yetunde prepares November, then ₦47,393.88 is shared among the eligible staff at the hotel by points × days worked, each share rounded half-up to the kobo and the kobo left over going to the first sharer, so the shares add up to the pool exactly.
- Given a correction posted to service charge payable in November (a reversal), then the pool counts it; a pool of ₦0.00 or below is not shared.
- Given 5% kept back, then ₦2,369.69 is kept and ₦45,024.19 shared; the kept part stays in service charge payable.
- Given a casual with a daily rate of ₦6,000.00 and 10 days worked, then their pay is ₦60,000.00 ("Daily pay") plus any share, with PAYE and no pension or NHF.
- Given the service charge or days changed since the lines were worked, when the run is sent or approved, then it asks to recalculate first.

### Organization isolation
- Another group's run, hotel or employee answers "not found"; the pool reads only the company's own journals.

### Property scoping
- Each hotel's pool is shared only among staff whose first hotel is that hotel. Setting a hotel's kept-back % needs work at that hotel; the run needs all the company's hotels, as in brick 13.

### Permissions, limits and approvals
- Share terms: `employee.manage` with `employee.pay_view`. Kept-back %: `payroll.setup`, with a reason. Days worked: `payroll.prepare` on a draft. Approval as in brick 13 (decision 0041 for the owner's own run).

### Audit events
- `employee.share_terms_changed` (before/after), `service_charge.retained_changed` (before/after, reason), `payroll_run.days_set` (employee and days, run totals only).

### Leakage exceptions
- Not relevant: the share follows from the ledger; the kept-back % change is audited with its reason.

### Offline behaviour
- Needs a connection, like the rest of payroll.

### Business date
- The pool is the journals dated in the month (night audit journals carry the business date).

### Tax lines
- The pool is read from the service charge payable account the hotel's service charge tax is mapped to (or Suspense lines left unmapped for that tax), so it equals what the tax lines put there.

### Foreign currency
- Not relevant: the ledger is in naira.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Nobody eligible worked: "Nobody eligible worked, so it stays in service charge payable." Days for a salaried person who doesn't share: refused. Days typed with attendance on: refused. A locked or approved run: unchanged (brick 13's locks and database triggers cover the new rows).

## Behind the scenes
- **Ledger:** the approval journal debits service charge payable per hotel for what was shared (Suspense if unmapped) instead of salaries and wages, so the share isn't counted as a cost twice; net pay and statutory payables are credited as before.
- **Jobs and notifications:** none new.

## UI copy
- Run: **Service charge**, "Kora Victoria Island: ₦47,393.88 collected, 5% kept (₦2,369.69), ₦45,024.19 shared by 19"; "Shared by points × days worked. Days come from attendance; correct them there, then Recalculate." / "… Days are typed here: press Days worked on a line."; Totals "Service charge shared (in gross)"; line: "30 days worked · from attendance · 2 points · Service charge ₦4,825.02"; **Days worked** dialog.
- Employee: **Service charge** card, "Shares service charge · 2 points" / "Doesn't share service charge"; **Pension and NHF** Apply / Don't apply; dialog **Service charge and deductions**.
- Settings: **Service charge kept back**, "All shared" / "5% kept back"; toast "Saved. Draft runs show it when recalculated."

## Out of scope
- Splitting the share by department or outlet, paying the share weekly, paying casuals weekly or per event, sharing a hotel's pool with staff of another company.

## Open questions
- None for the owner. To verify with the accountant before the pilot: that the share is taxed as employment income (the dated rule `service_charge` says so and is To verify until checked).

## As built
Built 20 Dec 2026 (migration 0088). Where the build differs from, or settles, the spec above:
- **Rule kind:** the share's tax treatment is a dated pay rule (`service_charge`, "Taxed as pay (PAYE)", source the Nigeria Tax Act 2025, To verify); a run that shares anything uses it, so approval waits until it's checked like the other rules. Existing groups get it when payroll next runs.
- **Share hotel:** someone at several hotels shares in one pool: the first of their hotels, by name, that is in the run's company and has a service charge. A sharer with none shows **No pool** on their line and gets no share.
- **Days worked:** with Rosters & attendance on, from attendance (days with a clock-in or a corrected one). Off: typed per line on a draft; until typed, a salaried sharer counts their days employed in the month and a casual 0 ("not typed").
- **Pension and NHF** became a flag on the employee (`pensionAndNhf`, off for casuals, on for salaried), rather than following engagement alone. NSITF and ITF follow it too: ₦0.00 when it's off. When it's on, their base is gross, the service charge share included.
- **ITF headcount:** casuals count toward the ITF Act's employee threshold, since they're employees of the company; To verify with the accountant with the other rules.
- **Days typed** can't exceed the month's days ("February has 28 days, so Mary Okon can't have worked more than 28.", `DAYS_TOO_MANY`).
- **Recalculate first** names the hotel whose pool or days changed ("Recalculate first: the service charge or days worked at Kora Victoria Island changed.").
- **Suspense:** service charge night audit left in Suspense (its tax not mapped yet) counts from its Suspense line; a journal that clears Suspense into the payable account isn't counted again.
- **The pool needs the ledger:** without the Finance switch's journals a hotel's pool reads ₦0.00 collected and nothing is shared. Only hotels with a service charge configured have a pool.
- **Kept back** stays in service charge payable; Vento doesn't move it.
- **Demo seed** (`seed/service-charge.ts`, `service-charge-once.ts` for a database seeded before): Victoria Island's staff share except the GM, F&B manager and sales; Grace and Bola have 2 points; the casuals share too; the rule is marked checked by Kunle for the demo. November is the demo's current month, so the pool is what the seeded night audits posted; Mr Mensah's ₦47,393.88 joins it as the golden thread runs his stay through night audit (the hop 11 test reads the stay's own service charge lines and checks they're inside the pool, ₦44,693.88 until hop 5's dinner lands with POS).
