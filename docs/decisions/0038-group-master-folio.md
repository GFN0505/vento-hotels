# 0038 · A group's master folio is Folio M of its first stay

- **Date:** 2026-11-30
- **Status:** accepted

## Context
Brick 14 books a group as one reservation with many stays, and the group's room nights go to one bill, the master folio (spec [stage-1-group-reservations.md](../specs/stage-1-group-reservations.md)). Until now every folio belonged to one stay (Folio A, Folio B), and every folio command, lock, view, print, Paystack request and city ledger settlement finds its folio by stay and letter, and takes the reservation row lock through the stay (brick 10's lock 2b).

## Decision
1. The master folio is a folio with letter **M**, stored on the group's **first stay** (the lowest stay id, which never changes: stays are never deleted). There is at most one per reservation: `folios_stay_letter_unique` (stay, letter) holds it, since it always sits on the first stay (a partial index on the letter can't be added in the migration that adds the enum value). Its number is `{reservation number}-M`; its payer is the group name, or the corporate account it is linked to (as a company folio).
2. Every folio command reaches it as `{ stayId: first stay, letter: 'M' }` and holds the **reservation** row first, which is the whole group: two rooms of one group can't post to it at once in a way that breaks the order of locks.
3. It belongs to the group, not to the first stay: that stay's cover, check-out, check-out reversal and lists leave Folio M out, and its status ("open while any room is confirmed or in house") comes from the group. It is settled from the group page.
4. Routing keeps its meaning (none, room nights, everything); in a reservation with a master folio the routed charges go to Folio M instead of the stay's Folio B.

## Consequences
- The folio page, posting, payments, Paystack, refunds, voids, printing and the city ledger work on the master folio with no second set of procedures.
- Code that reads "a stay's folios" must leave out letter M (`stayFolioLetters`); tests cover the first stay's check-out, cover and reversal.
- Moving postings between a guest's folio and the master folio isn't possible yet (moves stay within one stay's own folios).

## Alternatives considered
- A folio with no stay: cleaner data, but every folio command, view and lock is keyed by stay; it would need a second path through all of them.
- A pseudo-room stay for the master (as some PMSs do): a stay with no room type or nights breaks the inventory and night rules.
- Aggregating each room's Folio B on the group page: no single bill, one invoice per room at the city ledger.
