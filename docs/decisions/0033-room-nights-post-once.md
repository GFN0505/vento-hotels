# 0033 · Room nights post once per stay night

- **Date:** 2026-11-28
- **Status:** accepted
- **Spec:** [stage-1-folios-and-payments.md](../specs/stage-1-folios-and-payments.md) (brick 10)

## Context
A room night is the biggest charge on every folio. Until night audit exists (brick 13) nobody posts it, so check-out has to; from brick 13 the audit posts each night on its own business date. Two posters of the same charge is how hotels double-charge a guest: a check-out at 07:00 and an audit run late the same night, a check-out reversed and done again, a retry after a timeout. Postings are append-only (decision 0004), so "this night is already charged" can't be a flag set on a posting, and a check made before posting races with the other poster.

## Decision
- Every room-night charge writes one row in **`room_night_charges`** (stay night, generation, the room posting, the meals posting when the plan includes meals, and the reversal once corrected). A **partial unique index on `stay_night_id` where `reversal_posting_id is null`** allows exactly one unreversed charge per stay night. A second charge for the night fails in the database, whoever tries, and its transaction rolls back.
- The row is insert-only; a correction sets `reversal_posting_id` once (a trigger refuses any other update and every delete), so a corrected night can be charged again as generation 2.
- One function posts a night: `postRoomNight` (`apps/api/src/folios/room-nights.ts`): the room part as accommodation and the meals included as food (brick 2), gross = the night's sold price on an inclusive plan or the price plus its tax lines on an exclusive one (decision 0032), tax lines from the rules in force **on that night**, `serviceDate` = the night.
- **Until brick 13**, check-out posts every night not yet posted, on the check-out's business date. Brick 13's audit posts each night on its business date through the same function; check-out then finds nothing left to post. A night is never posted ahead: money paid in advance is credit.

## Consequences
- Check-out and night audit can't both charge a night, and neither can a retry, a race or a hand-written query.
- Before brick 13, room revenue lands on the check-out's business date rather than each night's. Nothing goes live before brick 17, so no live report reads it.
- Folios show "Plus 3 room nights to post at check-out" and **Due at check-out** until the audit exists.

## Alternatives considered
- **A `posted` flag on `stay_nights`:** a mutable flag beside append-only money, set in a second write that can drift from the postings.
- **Check before posting:** races with the other poster unless every poster takes the same lock; the index can't be forgotten.
- **Charge the whole stay at check-in:** the bill would then be wrong for every early departure, extension and move, and fixed by reversals.
