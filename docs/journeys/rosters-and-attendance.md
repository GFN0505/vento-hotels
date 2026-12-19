# Rosters and attendance (Stage 5 brick 14)

## Who, goal, device, stage
- **Who:** Grace Akpan (housekeeping supervisor, Kora Victoria Island), Yetunde Ogunleye (HR, the whole group), the Rooms team (some never sign in to Vento), Tunde Bello (GM), Mrs Adaeze Okafor (owner).
- **Goal:** every department knows who works which shift this week; staff clock in and out at the staff entrance in seconds, through power and network cuts; HR sees who is late, absent or on duty without a paper register; every change after publishing and every correction is on record.
- **Device:** Grace on the housekeeping office PC; Yetunde on the HR office laptop; staff on HR-VI-01, the shared phone at the staff entrance; Adaeze on her phone.
- **Stage:** 5, brick 14 (`specs/stage-5-rosters.md`), behind **Rosters & attendance** (inside HR & payroll, off by default).
- **Screens:** #16 Roster (`Roster`); #44 Clock in with PIN, Clock in offline (`BOHClock`, `BOHClockOffline`), Attendance (`Attendance*`); the employee page; #20 the owner's daily report.
- **Demo seed:** the switch on for Kora; Victoria Island's Rooms roster for last week and this week published by Grace; clock-in PINs for nine of the Rooms team (printed by `pnpm db:seed`); yesterday's and today's clock times from HR-VI-01 with one 22 minutes late; Yetunde's correction of a forgotten clock-out yesterday. All made up.

## The walkthrough

1. **Grace plans next week.**
   - *Does:* **Roster**, Department **Rooms**, the next-week arrow. The week is empty: **Copy last week**, then changes Peter's Wednesday to **Off** and Hauwa's Thursday to **15–23**.
   - *Sees:* staff down the side, Mon–Sun across, each day a coloured chip (07–15 blue, 15–23 amber, 23–07 violet, Off dashed), the cover row per day, the changed chips outlined, "Unsaved changes" with **Save draft**.
   - *Record:* `rosters` (draft) and `roster_shifts`; audits `roster.copied`, `roster.saved`.
   - *If wrong:* "This week already has shifts. Clear them to copy last week."; someone saved meanwhile: "Someone changed this roster while you were editing. Reload to see their changes."; no staff in the department: "No active staff in Rooms at Kora Victoria Island. HR adds them on Employees…".

2. **She publishes it.**
   - *Does:* **Publish to staff**.
   - *Sees:* **Published**, "Published by Grace Akpan on 18 Dec. Changes from now on are recorded in the audit trail."
   - *Record:* status `published`, who and when; audit `roster.published`.

3. **She changes a published day.**
   - *Does:* Chiamaka's Saturday to **Off**, **Save changes**.
   - *Sees:* "Changes saved. Staff see the new shifts."; "Changed 1 time since".
   - *Record:* audit `roster.changed_after_publish` listing Chiamaka Eze, the date, 15–23 → Off.

4. **Yetunde sets the shift times.**
   - *Does:* **Roster › Shift times**: Morning 07:00–15:00, Afternoon 15:00–23:00, Night 23:00–07:00, **Late after** 15 minutes. **Save shift times**.
   - *Record:* audit `roster.shift_times_changed` (only when something changed).
   - *If wrong:* "Start and end must differ."; "Use 120 minutes or fewer."; Grace has no **Shift times** button.

5. **Yetunde sets Mary's clock-in PIN.**
   - *Does:* **Employees**, Mary Okon (a cleaner who never signs in), **Clock-in PIN › Set PIN**, 4 digits, **Set PIN**; tells Mary in person.
   - *Sees:* "Clock-in PIN set. Tell Mary in person."; the card reads **Set** "Set by Yetunde Ogunleye on …".
   - *Record:* `clock_pins` (the hash and the offline salt and key), audit `employee.clock_pin_set` without the PIN.
   - *If wrong:* "Too easy to guess…" for 1234, 0000, 1212, a year or a repeat.

6. **Mary clocks in at the staff entrance.**
   - *Does:* on HR-VI-01 at **/clock**, finds **Mary Okon** ("Rooms · rostered 07:00–15:00"), types her PIN, **Clock in · 06:48**.
   - *Sees:* "Mary clocked in at 06:48" and **Next person**.
   - *Record:* the PIN checked by Vento under the lockout, then `clock_events` (Vento's time and the device's), audit `attendance.clocked_in` by Mary on HR-VI-01 with the business date. A second press of the same clock time never makes a second one.
   - *If wrong:* "Wrong PIN. 4 tries left."; after five, "Too many wrong PINs. Try again in 15 minutes, or ask HR."; after three lockouts, "Your PIN is locked. Ask HR to set a new one."; an unregistered browser: "This browser isn't a hotel device".

7. **The network drops; Hauwa clocks in anyway.**
   - *Does:* same steps with no signal.
   - *Sees:* "Offline. Clock times save on this device and send when there's signal."; "Hauwa clocked in at 14:58 · Saved on this device · sends when it's back online"; later "Sending 1 clock time…".
   - *Record:* when the signal is back, the same clock time with the device's time 14:58, marked offline (Attendance shows **Offline**, and **Synced late** if it arrived over 10 minutes later). A device clock far ahead is replaced by Vento's; a clock time over 24 hours old is refused and listed on the screen for HR. A PIN locked meanwhile isn't accepted.

8. **Yetunde checks attendance.**
   - *Does:* **Attendance**, yesterday.
   - *Sees:* tiles **Rostered** (clocked in), **Late** "over 15 minutes", **Absent**, **On duty**; late and absent first: the late arrival "22 min late"; others **On time**; filters Everyone, Late, Absent, On duty, Not rostered.

9. **She corrects a forgotten clock-out.**
   - *Does:* **Correct** beside the person with no clock-out, **Clocked out** 15:00, reason "Forgot to clock out; Grace saw them leave at the end of the shift", **Save correction**.
   - *Sees:* the row's out time 15:00 and "Corrected by Yetunde Ogunleye: …".
   - *Record:* `attendance_corrections` (append-only), audit `attendance.corrected` with before, after and the reason, exception `attendance_corrected`.
   - *If wrong:* her own row has no **Correct** (and the API refuses: "You can't correct your own attendance. Ask HR or the GM."); a future day is refused; Grace (no `attendance.correct`) sees no **Correct**.

10. **Adaeze reads it in the morning.**
    - *Sees:* on the owner's daily report, **Attendance corrected**: "Peter Eko · 18 Dec · out — → 15:00", by Yetunde, with the reason.

## What this feeds
Days worked per employee per month (`daysWorked`) for brick 15's service charge share and casual pay.
