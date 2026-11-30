# 0037 · A guest gets a room only when the stay is covered

- **Date:** 2026-11-30
- **Status:** accepted

## Context
Until brick 13b the desk could check in a guest who had paid nothing and wasn't billed to anyone, and a walk-in's Pay later took a reason but no manager. A transfer typed at the desk counted as paid before anyone had seen the money: on 28 Nov 2026 the owner had ruled that a guest may check in, but not check out, on a transfer not confirmed (DOMAIN.md, open question "Can keys be issued before a transfer is confirmed?"). The hotel found out at check-out whether the guest could pay, after the nights were slept. On 30 Nov 2026 the owner ruled that a guest gets a room only when the stay is covered (spec [stage-1-stay-covered.md](../specs/stage-1-stay-covered.md)).

## Decision
1. **One rule, one function.** Amount not covered = stay total − received − Paystack waiting − company cover, never below ₦0.00, computed by the pure `coverOf` in `@vento/shared`. The stay total is the **full stay** (owner, question 1): every night at its sold price with the tax rules in force each night (posted nights as posted), plus every other charge already posted on the stay's folios. Received counts cash, POS, verified Paystack and bank transfers **confirmed or matched**; a transfer only typed at the desk never counts. A Paystack request still waiting counts for its 30 minutes (question 2). A corporate account covers the routed part still owed, up to its credit left for check-in (limit − exposure − the routed nights still to come of its other guests in house).
2. **The server decides, inside the transaction.** Check-in, walk-in and any change that raises an in-house stay's total compute cover in their own transaction (the stay's folios after the reservation; the corporate account row FOR UPDATE when the stay is billed to one, brick 12's lock 2e, so two check-ins can't both spend the last credit). Not covered is refused `NOT_COVERED` with the amount, unless Pay later is given.
3. **Pay later is a manager's yes with a reason.** Permission `stay.pay_later` (GM, finance, owner, group admin) with a reason, or approval kind `pay_later` asked of them (GM, finance, group admin, owner; never the requester), bound to the stay and its version (or the walk-in's booking) and the reason, with the amount not covered as a ceiling. It is used once, in the same transaction, at the moment of check-in; nothing is approved ahead on a reservation (question 3).
4. **Every exception reaches the owner.** `stay.pay_later_used` (`exception: 'pay_later'`) for every Pay later; `stay.not_covered` (`exception: 'not_covered'`) for the three audited fallbacks where a room is already being used and refusing would help nobody: an offline check-in that syncs not covered, a Paystack request that lapses after counting, and night audit's Extend 1 night. Walk-in not paid (`walk_in_unpaid`) is historic.
5. **The fallbacks can't be asked for.** The server, not the request body, decides a fallback applies. An offline check-in counts as a replay only when it comes from a registered shared device (a PIN session, where the outbox runs, decision 0022) and was made at least 2 minutes before the server received it (`OFFLINE_REPLAY_MS`; a dropped request retried at once is still held to the rule); anything else saying `source: 'offline'` is refused like an online check-in. Night audit's Extend is its own procedure (`nightAudit.extend`: `night_audit.run`, the audit open from 23:00, a guest due out still in the room); `reservations.modify` has no audit source.
6. Supersedes the 28 Nov 2026 ruling: a transfer not confirmed doesn't cover a check-in.

## Consequences
- The desk sees the cover before the key is handed over: covered arrivals check in with no extra click; the rest take a payment, ask to confirm a transfer, or ask for Pay later.
- Every check-in, walk-in and in-house extension reads the stay's folios and, for company stays, takes the account lock; extensions and check-ins for one company serialize on it.
- Offline check-in counts only the cover cached at the last load plus cash or POS taken on the device first; the server accepts what syncs and reports what it couldn't cover.
- No exemption for VIPs or regulars and no per-hotel switch; if pilots need either, it is a new decision.

## Alternatives considered
- Cover nights to date only: smaller desk payments, but the guest can leave owing the rest; the owner wants the full stay.
- Count a typed transfer: fast, but it is the very hole the rule closes.
- Pay later approved ahead on the booking: covers a late VIP, but an approval detached from the moment can be forgotten for weeks; the inbox on the GM's phone is seconds away.
- Block the audit's Extend when not covered: correct on paper, but the night is already being slept and the audit can't stop at 02:00.
