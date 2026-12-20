# Rosters and attendance

- **Status:** approved (13 Dec 2026, Stage 5 plan row 14 with ⚑ 11; own switch by the owner on 15 Dec 2026)
- **Stage:** 5 (brick 14 of `stage-5-plan.md`)
- **Module:** HR & Payroll
- **Walkthroughs:** new `docs/journeys/rosters-and-attendance.md`: Grace plans and publishes the Rooms week, Yetunde sets shift times and a clock-in PIN, staff clock in at the staff entrance (offline too), Yetunde checks attendance and corrects a forgotten clock-out, Adaeze reads it on her report.
- **Screens:** #16 Roster (`Roster`); #44 Clock in with PIN and Clock in offline (`BOHClock`, `BOHClockOffline`, `BOHPhone view="clock"`), Attendance (`Attendance*`); the employee page (Clock-in PIN card, pattern).
- **Decisions:** 0042 (clock-in PINs online and offline), 0021 (feature switches; this brick adds `rosters_attendance` inside `hr_payroll`), 0009 (offline allow-list: clock times), 0040 (Stage 5 choices). No approvals, so decision 0041 doesn't apply.

## Problem
Kora's departments plan shifts on paper or WhatsApp, and attendance is a signing book at the gate that nobody adds up. HR can't tell who was late or absent without asking each supervisor, days worked for casual staff are counted by hand, and a "corrected" register leaves no trace of who corrected it or why. Half the staff (cleaners, security, porters) never sign in to Vento, so they need a way to clock in that doesn't need an account, and the staff entrance often has no signal.

## Persona and job
- **Head of department** (Grace Akpan, housekeeping supervisor, office PC): plans next week's shifts for her team and publishes them, weekly; changes a day when someone swaps.
- **HR** (Yetunde Ogunleye, the group, laptop): sets each hotel's shift times and grace, sets clock-in PINs for new staff, checks attendance daily and corrects mistakes.
- **GM** (Tunde Bello): reads attendance, corrects when HR isn't there.
- **Staff** (the Rooms team, many without a Vento sign-in): clock in and out at the staff entrance on a shared phone, twice a day, in seconds.
- **Owner** (Adaeze): sees every correction on her morning report.

## Success looks like
- A department's week is planned in under 2 minutes (Copy last week, then a few changes) and published in 1 click.
- Clocking in takes 3 taps and 4 digits, and works with no signal.
- HR sees late, absent and on duty for today without asking anyone; every correction names who, when and why.
- Days worked per person per month are ready for payroll (brick 15) with nothing counted by hand.

## User flow
1. **Roster** (hotel switch: Kora Victoria Island), Department **Rooms**, next week. **Copy last week** (1 click), change a few days in place, **Publish to staff** (1 click).
2. A change after publishing: pick the new shift, **Save changes**; recorded per change.
3. **Shift times** (HR, GM): three shifts' times and **Late after**; **Save shift times**.
4. Clock-in PIN: **Employees**, the person, **Clock-in PIN › Set PIN** (4 digits), tell them in person.
5. **/clock** on a registered device of the hotel: tap your name, 4 digits, **Clock in** (3 taps). Offline: the same, saved on the device and sent later.
6. **Attendance**: today at the hotel, late and absent first, with filters; any day with **Day**.
7. **Correct** a day (HR, GM): times and a reason; on the owner's report.

## Acceptance criteria

### Main path
- Given the Rooms roster for a week, when Grace saves it, then it is a draft; when she publishes it, attendance is checked against it from then on.
- Given a published week, when she saves a change, then each changed day is recorded (name, day, before, after) and the roster counts its changes.
- Given last week has shifts and this week none, when she presses **Copy last week**, then each person's shifts move 7 days on (people who left are skipped).
- Given Mary's clock-in PIN, when she types it on HR-VI-01 and presses **Clock in**, then a clock time is saved with Vento's time and the device's, once, however often it is sent.
- Given Peter rostered 07:00–15:00 with a 15-minute grace, when he clocks in at 07:22, then attendance shows **Late** "22 min late"; at 07:15 **On time**; with no clock-in by 07:16 **Absent**; before that **Not in yet**.
- Given a clock-in at 00:20 by someone on the 23:00 night shift that started the evening before, then it counts for the night shift's day.
- Given HR corrects Peter's clock-out to 15:00 with a reason, then attendance and days worked use the correction and the owner's report lists it.
- Given November's payroll run for Peter's company is approved or paid, when HR corrects a November day, then it is refused: "November's payroll is approved; correct it in December's run."

### Organization isolation
- Every table has `organizationId`; every query filters by the organization from the auth context (or, on /clock, from the device). Another group's member gets 403 on rosters and attendance, a guessed employee id gives 404, and a device of another group can't clock in anyone of this one.

### Property scoping
- Rosters, shift times, attendance and corrections are per hotel; a member limited to one hotel can't read or change another's (404). The clock-in screen lists only active employees of its device's hotel with a clock-in PIN, and a clock time is for that hotel. Clock-in PINs belong to the employee (group-wide) and work at each of their hotels.

### Permissions, limits and approvals
- `roster.manage` (GM, F&B manager, housekeeping supervisor, HR, owner): draft, save, publish, change rosters and Copy last week, for any department at the hotels they work at.
- `attendance.correct` (GM, HR, owner): correct attendance (never their own record, never a future day) and set shift times and grace.
- Reading Roster and Attendance needs either. All of these need a personal sign-in (refused in a PIN session or on a shared device).
- Setting a clock-in PIN needs `employee.manage`. Clocking in needs no permission: the employee's own clock-in PIN on a registered device of their hotel (not a kitchen display). Five wrong PINs lock it for 15 minutes; three lockouts need a new PIN from HR.
- A correction needs a reason (3–200 characters). No approvals.

### Audit events
- `roster.saved`, `roster.copied`, `roster.published`, `roster.changed_after_publish` (the changes), `roster.shift_times_changed` (before and after).
- `employee.clock_pin_set` (never the PIN), `clock_pin.locked` (system, "Clock-in screen").
- `attendance.clocked_in`, `attendance.clocked_out` by the employee's name on the device, with the hotel's business date (device id, device time, whether replaced, offline, late sync).
- `attendance.corrected` (before, after, reason).

### Leakage exceptions
- `attendance_corrected`: "Peter Eko · 25 Nov · out — → 15:00" (only the times that changed), with who and why, on the hotel's report for the business date it was made.

### Offline behaviour
- Online, a clock time carries the PIN and Vento checks it under the lockout before recording anything (decision 0042).
- The clock-in screen works offline: the last list of names and PIN checks (salt and a hash of a key, never the PIN) is kept on the device; the PIN is checked there (five wrong tries lock that person on the device for 15 minutes) and proven per clock time with an HMAC of the clock time. Clock times wait in the device's own outbox and are sent oldest first with their idempotency key. Vento takes an offline proof only for a clock time marked offline, and never while that PIN is locked or waits for HR; it shows **Offline** on the Attendance row, and **Synced late** when it arrived over 10 minutes after it was made.
- A time more than 5 minutes ahead of Vento is replaced by Vento's time and marked; a time over 24 hours old is refused ("This clock time is over 24 hours old. Ask HR to correct the day.").
- The outbox keeps a clock time waiting on no connection or "too many requests", and on anything that may clear (a locked PIN, a removed device, the switch off); it refuses only a wrong PIN ("the clock-in PIN was changed before it was sent"), an unknown employee, a reused key, no PIN set or a time too old, listed on the screen until dismissed.
- Roster, Shift times, Attendance and Correct need a connection (buttons off, "Offline. …" note).

### Privacy
- The clock-in screen lists the hotel's active staff who have a clock-in PIN, with their department, today's shift and last clock time, to any registered device of that hotel (not a kitchen display). No phone numbers, pay or IDs.

### Business date
- Attendance uses the hotel's calendar date in its time zone (shifts are wall-clock times), not the business date. A correction's exception lands on the hotel's open business date when it's made.

### Tax lines
- Not relevant.

### Foreign currency
- Not relevant.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- No staff in the department: "No active staff in Rooms at Kora Victoria Island. HR adds them on Employees, with this hotel and department."
- Copy last week into a week with shifts, or from an empty week: refused with words.
- Two people saving the same roster: the second is told to reload.
- A shift for someone who isn't in the department at the hotel, or a day outside the week: refused.
- Clock-in screen on an unregistered, removed or kitchen display browser, or with the switch off: a plain notice.
- No one with a clock-in PIN: "No one can clock in here yet".
- Clocked in twice: the first clock-in and the last clock-out of the day count.

## Behind the scenes
- **Folio postings:** none.
- **Night audit:** no check (the plan's roster check stays out).
- **Ledger:** none.
- **Jobs:** none.
- **Notifications:** none (the roster isn't sent to staff yet).

## UI copy
From the designs where they exist: "Roster · Housekeeping", "Copy last week", "Publish to staff", "Clock in · 06:54", "Clock out", "Works offline. Times are taken from this device and checked when it syncs.", "Offline since 17:32. … clock times save on this phone and send when there's signal." Others in the walkthrough.

## Out of scope
Suggested cover and **Offer shift**, swap requests, leave (brick 16), Export for payroll (days worked go straight to brick 15), notifying staff of their shifts, geofencing or photos at clock-in, the night audit's roster check.

## Open questions
None.

## As built
Built 18–19 Dec 2026 (migration 0086). Where the build differs from, or settles, the spec above:
- **Switch:** `rosters_attendance` ("Rosters & attendance", module `hr_payroll`, not released, off by default). Roster and Attendance are sidebar entries under Back office, shown when it's on to roles with `roster.manage` or `attendance.correct`. Every procedure checks the switch; the clock-in screen says "Clock-in is not switched on".
- **Who rosters what:** any `roster.manage` holder rosters any department at the hotels they work at (no "own department" limit, since employees aren't tied to a head of department yet). Departments are the ledger's departments (not Utilities).
- **Shift times** live on the Roster page (a **Shift times** dialog for `attendance.correct` holders), not a separate settings page.
- **Clock-in screen:** `/clock`, sessionless like the kitchen display, on any registered device of the hotel except a kitchen display. Online, the clock time goes straight to Vento with the PIN; offline, the device's proof goes through **its own outbox** (`components/rosters/clock-queue.ts`, same IndexedDB store and reachability signal as the app's outbox). It isn't in the app's outbox because that one sends a signed-in person's commands and the clock screen has no one signed in. Decision 0042 records the offline check and its residual risk: a 4-digit PIN's verifier on a registered device can be tried exhaustively by someone holding the device's data.
- **Colleague lockout:** a wrong PIN typed against someone else's name counts against their PIN, so a colleague can lock them out for 15 minutes; kept as the same trade-off as sign-in PINs.
- **Clock times:** capped at 24 hours old (not the room checks' 7 days); offline ones marked (`clock_events.offline`, migration 0087).
- **Corrections and payroll:** a correction on a day in a month whose payroll run for the employee's company is approved or paid is refused, pointing to the next month's run.
- **Clock-in PINs** are set on the employee page (a card shown with the switch on and `employee.manage`), through their own procedures (`clockPins.get`, `clockPins.set`), separate from sign-in PINs.
- **Attendance status** "Not in yet" (`due`) is added for rostered people still within the grace; "On leave" came with brick 16 (`stage-5-leave.md`).
- **Days worked** for brick 15: `daysWorked(db, organizationId, 'YYYY-MM', employeeIds?)` in `apps/api/src/rosters/work-days.ts`, counting days with a clock-in or corrected clock-in.
- **Not built from the boards:** suggested cover and Offer shift, swap and leave requests (Roster); Export for payroll and On leave (Attendance).
- **Styles:** these screens have their own stylesheet (`components/rosters/rosters.css`, left out of Tailwind like the kitchen display's), so the first page's CSS is unchanged at its budget.
- **Demo seed** (`seed/rosters.ts`, `rosters-once.ts` for a database seeded before): the plan's "week of 23 Nov" is the demo's current week, since every demo date follows today; Rooms at Victoria Island for last week and this week, published by Grace; nine clock-in PINs printed; yesterday's and today's clock times from a new device HR-VI-01, the first morning person yesterday 22 minutes late and the second's forgotten clock-out corrected by Yetunde (on Adaeze's report for yesterday).
