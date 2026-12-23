# 0048 · An expired passport stops check-in unless a GM accepts it

- **Date:** 2026-12-23
- **Status:** accepted

## Context
The stage 1 check-in spec said registration checks warn and never block: "The hotel records; it doesn't enforce immigration law." In testing a guest checked in on a passport that had expired before they arrived (fix brief D53), which the hotel would have to explain if an inspector asked for the register. The owner asked for the expired passport to stop the desk, with a manager able to go ahead for a reason.

## Decision
- A passport whose expiry date is before the stay's arrival stops **Continue** at check-in and walk-in. The message reads "Passport expired 1 Jan 2026, before arrival. A manager can accept it with a reason. Otherwise, ask for a valid passport."
- A new permission, **Check in a guest whose passport expired before arrival** (`guest.expired_passport`), is held by GMs and the owner or group admin. The owner also wants duty and night managers to hold it. Vento has no such roles (a duty manager is usually a GM or a senior front desk member), so the owner or a group admin grants it in Settings › Permissions and limits to the role those people hold. Someone holding it sees a **Why accept an expired passport** field and can go ahead with a reason of at least 3 characters.
- The server applies the same rule. With no reason the check-in is refused (`PASSPORT_EXPIRED`), and with a reason but without the permission it is refused too (`EXPIRED_PASSPORT_NOT_ALLOWED`). An accepted one writes `guest.expired_passport_accepted` with the reason, the guest, the expiry and the arrival.
- Every other registration check still only warns, including a passport or visa that ends during the stay.

## Consequences
- The register no longer holds an expired passport without a named manager and a reason behind it.
- A returning guest's reused passport counts too: the server reads its type and expiry from the earlier registration when the desk leaves them out.
- On a night with no GM on site, the desk has to call one or ask the guest for another document.
- Both the warnings and this block run in the shared `registrationWarnings` and `passportExpiredBeforeArrival` code, so the desk and the server can't disagree.

## Alternatives considered
- Keep warning only: this is what failed in testing.
- Block with no override: one bad date typed at the desk would leave a guest stranded at night.
- Let the front desk override with a reason: the owner wanted a manager to answer for it.
