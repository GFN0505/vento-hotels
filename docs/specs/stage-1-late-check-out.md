# Past check-out on Departures

- **Status:** approved (owner, 2026-11-30: "by evening everyone due out should have left").
- **Stage:** 1, brick 13c in [stage-1-plan.md](stage-1-plan.md), after Check-in needs the stay covered (13b). Depends on Front desk lists (8), Check-out (10), Hotels (the check-out time on Settings › Hotels), Modify and extend (6) and the post-charge dialog (10).
- **Module:** Reservations & Front Desk.
- **Walkthroughs:** `front-desk-morning.md` (Departures after 12:00).
- **Screens:** Front desk lists (#30), Departures tab and the Tonight strip. No new screen.
- **Decisions:** none new.

## Problem
Kora Victoria Island's check-out time is 12:00. At 15:00 Mr Asante is still in 504, and the Departures tab shows him exactly as it did at 09:00: "Leaves today". Nobody notices until night audit's checks stop on him at 01:00, when the desk can't call him, can't charge the late check-out by daylight and housekeeping has lost the afternoon to turn the room. Late check-out exists only as a desk charge that someone has to remember to post.

## Persona and job
- **Front desk** (Chiamaka, front desk PC or phone, several times an afternoon): see who is still in the room after the hotel's check-out time, then check them out, extend the stay, or charge late check-out.
- **Duty manager / GM** (Tunde): glance at the Front desk page and see how many guests are past check-out.

## Success looks like
- From the minute after the hotel's check-out time, every guest due out today and still checked in is marked **Past 12:00** (the hotel's own time) on Departures within 30 seconds (the list's refresh).
- The desk resolves each one from the row in one click: Check out, Extend, or Charge late check-out.
- Nothing is charged automatically; no new permission.

## Behaviour
1. **Overdue rule (server, hotel's time zone, business date):** a stay is *past check-out* when it is checked in and
   - its departure is before the hotel's business date (night audit hasn't let it through yet), or
   - its departure is the business date and the hotel's local time is after its check-out time on that date: either the hotel's calendar date is the business date and the local clock is later than the check-out time (12:01 onwards for 12:00), or the calendar date is already past the business date (after midnight, before night audit closes the day).
   A business date ahead of the calendar (an early audit) never makes anyone overdue early. The browser clock plays no part.
2. **Departures row:** an amber **Past 12:00** badge (the hotel's check-out time, e.g. "Past 11:00") beside the balance, on the table and the phone cards; the Leaving column reads in amber.
3. **Row actions (overdue rows):** **Extend** (who may modify reservations), **Charge late check-out** (who may post to folios) and **Check out** (as before). Rows not yet overdue keep Folio and Check out.
   - **Extend** opens brick 6's Modify dialog at one more night (business date + 1), the same as night audit's Extend; brick 13b's cover rule decides whether the extra night needs a payment or Pay later.
   - **Charge late check-out** opens the existing Post charge dialog with **Late check-out** chosen, on the folio desk charges go to (Folio B when it pays everything); the desk types the hotel's fee.
4. **Counts:** the Departures heading reads "Departures · 3 due · 2 past check-out", and the Tonight strip adds "**2** past check-out" with an amber dot, only when n > 0. The tab count stays the number due.
5. **Offline:** the flag comes from the last copy of the list; Extend and Charge need a connection (disabled with the reason, as Check out is today).
6. **Phones:** the badge wraps with the other flags; the three actions stack full width at 375px.

## Acceptance criteria

### Main path
- Given Mr Asante is due out today at Kora Victoria Island (check-out 12:00, Africa/Lagos) and still checked in, when the hotel's clock reads 11:30, then Departures shows "Leaves today" and no badge; at 12:30 it shows "Past 12:00", the heading and Tonight strip say "1 past check-out" (plus anyone else overdue).
- Given the hotel's check-out time is changed to 11:00 on Settings › Hotels, then the badge reads "Past 11:00" from 11:01.
- Given it is 00:30 on the next calendar day and night audit hasn't run, then guests due out on the business date are past check-out.
- Given night audit ran early and the business date is ahead of the calendar date, then nobody due out on the new business date is past check-out until its check-out time.

### Organization isolation
- Unchanged: `frontDesk.list` reads only the signed-in organization's stays.

### Property scoping
- Unchanged: the list is for one hotel in the member's scope; the rule uses that hotel's time zone and check-out time.

### Permissions, limits and approvals
- No new permission. Extend needs `reservation.manage`, Charge late check-out `folio.post`, Check out `stay.check_out`; the server checks each as before. The list gains `can.post` so the button only shows to those who may post.

### Audit events
- Nothing new: the modify, charge and check-out write their existing events.

### Leakage exceptions
- Not relevant in this brick (a late check-out not charged stays visible on Departures until the guest leaves).

### Offline behaviour
- See Behaviour 5.

### Business date
- The rule uses the business date, so the flag stays true after midnight until night audit closes the day; after night audit the stay is the audit's to resolve first.

### Tax lines
- The late check-out charge uses its existing rooms / accommodation tax category.

### Foreign currency
- Not relevant.

### Availability locking
- Extend runs brick 6's modify, which locks the inventory as before.

### Empty, error and edge cases
- No overdue departures: no badge, no count, Tonight strip unchanged.
- An archived hotel: actions hidden as today.

## Behind the scenes
- **Folio postings:** only when the desk posts the late check-out charge.
- **Night audit:** unchanged; it still blocks on guests due out and still in house.
- **Jobs / notifications:** none.

## API
`frontDesk.list` rows gain `pastCheckOut: boolean`; `counts.pastCheckOut`; `hotel.checkOutTime` ("12:00"); `can.post`. The rule is `pastCheckOut()` in `apps/api/src/front-desk/past-check-out.ts`.

## UI copy
- Badge: "Past 12:00". Heading: "Departures · 3 due · 2 past check-out". Tonight strip: "2 past check-out".
- Buttons: "Extend", "Charge late check-out", "Check out".
- Offline reason: "Extending and charging need a connection."

## Out of scope
- Automatic late check-out charges, a late check-out price on the hotel, and a guest message.
- The owner's or GM's Home count (with the role homes).

## Open questions
None.
