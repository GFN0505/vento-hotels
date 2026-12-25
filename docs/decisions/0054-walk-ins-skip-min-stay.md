# 0054 · Walk-ins skip the minimum stay

- **Date:** 2026-12-25
- **Status:** accepted (owner, 2026-12-25, answering the 24 Dec test report's second decision: "Skip minimum stay").

## Context
In the Festive season Best available has a 2-night minimum. A one-night walk-in at the desk had to type a reason for "booking through the min stay" every time, though a guest standing at the desk for one night is the hotel's business, not a rule break.

## Decision
- A booking with source `walk_in` ignores `min_stay` restrictions: the walk-in page asks no reason, the server books it, and no `stay.restriction_overridden` event is written for it.
- `closed` and `closed_to_arrival` still apply to walk-ins and still need a reason.
- New reservation, the booking site and channels keep the minimum stay as before.
- The rule lives in one helper, `breaksFor` in `@vento/shared`, used by the server and the walk-in page.

## Consequences
- The quote still reports the minimum stay (so prices and rate screens stay the same); only walk-ins drop it.
- Revenue managers who want a two-night floor at the desk can't enforce it on walk-ins. The owner accepted that.

## Alternatives considered
- Pick a rate that fits one night automatically: hides the price the guest pays and needs a "walk-in rate" on every hotel.
- Keep the reason: one more box on every Festive walk-in.
