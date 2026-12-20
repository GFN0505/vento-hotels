# Leave

- **Status:** approved (Stage 5 plan row 16 with ⚑ 11)
- **Stage:** 5 (brick 16 of `stage-5-plan.md`)
- **Module:** HR & Payroll
- **Walkthroughs:** `leave.md` (new); `rosters-and-attendance.md` (Roster and Attendance show On leave)
- **Screens:** leave request and approval (pattern); #16 `Roster` (On leave cells); #44 Attendance (On leave); #35 report viewer (Leave balances)
- **Decisions:** 0040 (Stage 5 choices), 0041 (the owner's own actions are self-approved), 0021 (`rosters_attendance` switch)

## Problem
Kora's leave lives in a book in the HR office and in WhatsApp messages to supervisors. Nobody knows how many days someone has left, a supervisor rosters a person who is on leave, attendance marks them absent, and unpaid days are taken off pay by hand, if anyone remembers.

## Persona and job
- **Head of department** (Grace, housekeeping supervisor; the F&B manager): enters leave for their staff, a few times a month, on the office PC.
- **HR** (Yetunde): enters leave for anyone, approves what heads of department enter, keeps the company's entitlements.
- **GM** (Tunde): approves leave at his hotel.
- **Staff** never enter their own (⚑ 11): they ask their head of department.

## Success looks like
- Every day of leave is on record with who entered it and who approved it.
- Nobody on approved leave is rostered or marked absent.
- Unpaid days come off pay in the next run without anyone typing them.

## User flow
1. **Leave › Enter leave** (Grace, 4 clicks): the person, the type, first and last day (the balance left shows), a note. **Enter leave**: Waiting for approval.
2. **Leave**, waiting first (Yetunde): **Approve**, or **Decline** with a reason.
3. The roster shows **On leave** on those days; Attendance shows **On leave**; an unpaid day shows on the next payroll run as **Unpaid leave · 1 day**.

## Acceptance criteria

### Main path
- Given Peter has 10 days of annual leave a year and none taken, when Grace enters 24–26 Nov, then it waits for approval with 3 days, and his balance reads 3 waiting, 7 left.
- Given it waits, when Yetunde approves it, then his shifts on those days come off the roster (a published roster counts the change), the roster refuses a shift on them ("Peter Eko is on leave on Tue 24. Leave the day off, or cancel the leave first."), Attendance reads On leave and days worked leave them out.
- Given an approved unpaid day for a salaried employee, when payroll for that month (or the first run not yet approved after it) is prepared, then the line shows **Unpaid leave · 1 day** taking the day's pay (monthly pay × 1 ÷ days in the month) off gross before PAYE and pension.
- Given an unpaid day is approved after the run was prepared, when it's sent or approved, then it asks to recalculate first.

### Organization isolation
- Another group's request, employee or balance answers not found.

### Property scoping
- Leave is listed and entered per hotel, for employees at that hotel; someone limited to Victoria Island can't enter or see Ikeja's staff's leave.

### Permissions, limits and approvals
- `leave.enter` (head of department, HR, GM, owner) enters; `leave.approve` (HR, GM, owner) approves, declines, cancels approved leave and sets entitlements. Nobody enters leave for themselves, approves their own leave, or approves leave they entered; the owner's own is self-approved (decision 0041). Decline and cancel need a reason. No PIN sessions or shared devices.

### Audit events
- `leave.entered`, `leave.approved` (with shifts removed), `leave.declined`, `leave.cancelled` (reason), `leave.entitlements_changed` (before, after), `leave.brought_in` (import); `approval.self_approved` for the owner's own.

### Leakage exceptions
- The owner's self-approved leave shows under **Self-approved by the owner**.

### Offline behaviour
- Leave shows as last loaded; entering and approving need a connection.

### Business date
- Not relevant: leave days are calendar dates.

### Tax lines
- Not relevant; the unpaid deduction reduces gross before PAYE and pension.

### Foreign currency
- Not relevant.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Overlapping leave, too few days left ("Enter the rest as unpaid leave."), casual staff, someone not employed on those days, leave across two years, more than 183 days, cancelling unpaid leave already on an approved run: each refused with a sentence that says why.

## Behind the scenes
- **Payroll:** unpaid days are stored on the run line (`unpaid_leave_dates`, `unpaid_leave`) so a day is never taken twice.
- **Notifications:** none in this brick.

## UI copy
Enter leave, Approve, Decline, Cancel leave, Waiting for approval, On leave, Entitlements, "Unpaid leave · N days".

## Out of scope
Staff self-service, half days, working-day counting with public holidays, carry-over between years, leave accrual by months worked, notifications.

## Open questions
None.

## As built
Built 20 Dec 2026 (migration 0089). Where the build differs from, or settles, the spec above:
- **Days** are calendar days, first to last inclusive, within one year, at most 183. Casual staff have no leave.
- **Permissions:** `leave.enter` (hr, general_manager, housekeeping_supervisor, fnb_manager, owner) and `leave.approve` (hr, general_manager, owner). Whoever entered waiting leave can withdraw it; approved leave is cancelled only by an approver.
- **Statutory minimums** are the dated pay rule `leave_minimums` (Leave minimums: annual 6, sick 12, maternity 84, paternity 0, compassionate 0; Labour Act Cap L1 LFN 2004, ss.16, 18, 54), To verify until checked on Settings › Payroll, where it shows only with Rosters & attendance on. Entitlements per company (Vento's defaults annual 15, sick 12, maternity 84, paternity 10, compassionate 5) can't go below them.
- **Departments:** a head of department (`leave.enter` without `leave.approve`) lists, enters and reads balances only for their departments: housekeeping supervisor Rooms and Laundry, F&B manager Food, Beverage and Events (`HEAD_OF_DEPARTMENT` in `rosters/context.ts`). HR, the GM and the owner see everyone. The Leave balances report follows the same rule.
- **Roster:** approving removes the person's shifts on those days (listed in the `leave.approved` audit as `removedShifts`: date, shift, roster); cancelling doesn't put them back. A roster save and a leave approval on the same week queue behind a per-week lock, so a save that read the leave before the approval can't land a shift on it.
- **Clocked in on leave:** Attendance keeps **On leave** and adds **On leave · clocked in**, for HR to cancel the leave or correct the day.
- **Approving** checks again that the person is employed on all the days and has the balance left.
- **Unpaid leave** is a negative earnings line, not a statutory deduction: it lands on the first run not yet approved up to the days' month, only with Rosters & attendance on, for salaried staff.
- **Opening balances:** the employees import's **Annual leave taken** and **Sick leave taken** columns (this year), stored as days brought in for the import hotel's business year; undoing the import removes them, but keeps anyone who has leave, payroll or roster history since ("Halima Sule has leave").
- **Report:** Leave balances (control group, a date): the date's year, the hotel's active salaried staff.
- **Demo seed** (`seed/leave.ts`, `leave-once.ts` for a database seeded before): Chiamaka's 3 days of annual leave starting next Monday, entered by Grace and approved by Yetunde; Tolu's unpaid day yesterday, entered by Yetunde and approved by Tunde.
- **Idempotency:** a resend of Enter leave returns the first request (also when both arrive at once), and only to someone who reaches that employee.
- **Tests:** `leave/leave.test.ts`, the import case in `employees/employees.test.ts`, `seed/demo.test.ts`.
