# Leave (Stage 5 brick 16)

## Who, goal, device, stage
- **Who:** Grace Akpan (housekeeping supervisor, Kora Victoria Island), Yetunde Ogunleye (HR), Tunde Bello (GM), Mrs Adaeze Okafor (owner).
- **Goal:** leave is entered for staff, approved by someone else, kept off the roster and attendance, and unpaid days come off pay without anyone typing them.
- **Device:** office PCs and laptops; leave needs a connection.
- **Stage:** 5, brick 16 (`specs/stage-5-leave.md`), behind **Rosters & attendance**.
- **Screens:** Leave (pattern), #16 Roster, #44 Attendance, #35 Leave balances.
- **Demo seed:** Chiamaka's annual leave next Monday to Wednesday, entered by Grace and approved by Yetunde; Tolu's unpaid day yesterday, entered by Yetunde and approved by Tunde. All made up.

## The walkthrough
1. **Chiamaka asks Grace for three days off.**
   - *Does:* Grace: **Leave › Enter leave**, Chiamaka Eze, Annual leave, Monday to Wednesday, note "Family visit in Enugu", **Enter leave**.
   - *Sees:* "15 days of annual leave left in 2026." under the dates before saving; then the row **Waiting for approval**, "Entered by Grace Akpan". No **Approve** on her own entry.
   - *Record:* `leave_requests` pending; audit `leave.entered`.
   - *If wrong:* overlapping leave, too few days left ("Enter the rest as unpaid leave."), leave for herself: refused.

2. **Yetunde approves it.**
   - *Does:* **Leave**, waiting first, **Approve**.
   - *Sees:* Approved, "Approved by Yetunde Ogunleye".
   - *Record:* audit `leave.approved` with the shifts removed; Chiamaka's shifts on those days come off the roster.

3. **Grace plans next week.**
   - *Sees:* **Roster** shows **On leave** in Chiamaka's three days; picking a shift there is refused ("Chiamaka Eze is on leave on Mon 21. Leave the day off, or cancel the leave first.").

4. **Tolu takes a day without pay.**
   - *Does:* Yetunde enters Unpaid leave for yesterday; Tunde approves it (Yetunde can't approve what she entered).
   - *Sees:* **Attendance**, yesterday: Tolu **On leave** (Unpaid leave), not Absent.

5. **Payroll.**
   - *Does:* Yetunde: **Employees › Payroll › Prepare** this month.
   - *Sees:* Tolu's line: "Unpaid leave · 1 day −₦10,000.00" (₦310,000 a month ÷ 31 days in December), gross, PAYE and pension worked on what's left.
   - *If wrong:* a day approved after preparing: **Recalculate first**.

6. **Balances.**
   - *Does:* **Reports › Leave balances**.
   - *Sees:* each person's annual leave entitled, taken, waiting and left, other leave taken, unpaid days, and who is on leave that day.

7. **The owner's own leave.** Adaeze enters and approves leave herself: it's self-approved and shows on her report under **Self-approved by the owner**.

## What can go wrong
- Casual staff: "… is casual staff, paid by the day: leave isn't recorded for them."
- Leave across 31 Dec: split it in two.
- Cancelling unpaid leave already paid: refused, naming the month.

## Targets
- Enter leave in under 30 seconds, 4 clicks after opening Leave; approve in 1.

## Becomes tests
- `apps/api/src/leave/leave.test.ts`: switch, entitlements and minimums, enter and approve rules, roster block, attendance and days worked, unpaid payroll line and Recalculate first, report, isolation.
- `apps/api/src/seed/demo.test.ts`: the demo's two leave requests and Tolu's unpaid line.

## Open questions
None.
