# 0042 · Clock-in PINs are checked by Vento online, and by the device only offline

- **Date:** 2026-12-20
- **Status:** accepted
- **Spec:** `docs/specs/stage-5-rosters.md`

## Context
Staff clock in on a shared phone at the staff entrance with a 4-digit clock-in PIN, and it must work through network cuts (decision 0009). To check a PIN with no connection, the device needs something to check it against. A 4-digit PIN has 10,000 values, so anything the device holds can be tried against all of them by someone who copies it off the device: no derivation cost stops that for long.

## Decision
- **Online, the PIN travels with the clock time and Vento checks it** against its hash under the sign-in PIN's lockout (5 wrong tries lock it for 15 minutes, 3 lockouts need HR to set a new one). Nothing is recorded on a wrong or locked PIN.
- **Offline, the device checks it** against what Vento gave registered devices of the hotel: per person, a salt and a hash of a key derived from the PIN (scrypt), never the PIN or the key. The device proves the PIN for that one clock time (an HMAC of the clock time with the key). The PIN is never stored on the device.
- **Vento accepts an offline proof only for a clock time the device marks as made offline, and never while that PIN is locked or waits for HR.** Such clock times show **Offline** on Attendance; those that arrive over 10 minutes after they were made show **Synced late**. A clock time over 24 hours old is refused (HR corrects the day); one ahead of Vento's clock takes Vento's time.
- Verifiers go only to registered devices of the hotel, the same devices that already hold POS approvers' verifiers.

## Consequences
- **Residual risk:** someone with a registered device's data (or its device cookie) can find a person's clock-in PIN by trying all 10,000 values against the verifier, then clock that person in or out offline. The lockout doesn't apply to those tries. What limits the harm: clock-in PINs open nothing but clock times; offline clock times are marked and capped at 24 hours; a locked PIN can't be used; HR can change a PIN, which stops it at once; removing the device stops its screen and its sends. Longer PINs or a second factor at clock-in were judged too slow for the staff entrance.
- A wrong try on someone else's name counts against their PIN, as with sign-in PINs; a colleague can lock someone out for 15 minutes. Accepted as the same trade-off as sign-in PINs.
