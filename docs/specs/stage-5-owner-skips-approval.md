# Owner skips approval

- **Status:** approved (owner, 15 Dec 2026)
- **Stage:** 5 (small brick after brick 12)
- **Module:** Platform (approvals), touching Finance, Inventory & Procurement, Front Desk and POS
- **Walkthroughs:** `owner-morning.md` (the report line); any walkthrough where the owner waits for an approval
- **Screens:** no new screen; existing approval prompts and the owner's daily report
- **Decisions:** `docs/decisions/0041-owner-skips-approval.md`

## Problem
Adaeze owns Kora Hotels Group. When she posts a manual journal, issues a credit note, enters a bill above its order, closes her own stock count or raises a requisition, Vento holds it until a GM or finance person approves. Nobody on staff will refuse the owner, so the wait only slows her down.

## Persona and job
The owner, on a laptop or phone, a few times a week, doing back-office work herself and expecting it done when she presses the button.

## Success looks like
- Zero owner actions waiting in anyone's approvals inbox.
- Every owner self-approval visible on the next owner's daily report.

## User flow
1. Adaeze posts a manual journal at Kora Victoria Island and presses **Post**.
2. It posts at once. The toast says it's posted, not that it's waiting.
3. Next morning the owner's daily report lists "Self-approved by the owner: manual journal MJ-…, ₦…".

## Acceptance criteria

### Main path
- Given the actor's role is `owner`, when they do any action that would otherwise create an approval request or need a second person (manual journal, credit note, bill over order, purchase order over limit, own stock count, requisition, front-desk and POS kinds, and any later kind such as payroll), then it completes at once and no approval request is created.
- Given the actor is a group admin, GM, finance or any other role, the existing rules are unchanged: nobody approves their own.
- One shared helper in `apps/api/src/approvals/` makes the decision; every kind calls it.

### Organization isolation
- The role comes from the auth context for the actor's own organization; an owner of another group is a stranger here.

### Property scoping
- Unchanged: the owner acts only at hotels they can reach.

### Permissions, limits and approvals
- The owner still needs the permission for the action and still gives any reason the action requires. Only the second person is skipped.

### Audit events
- The action's audit event carries `selfApproved: true` and the words "self-approved by the owner", with who, what, amount and reason as usual.

### Leakage exceptions
- A new line on the owner's daily report lists each owner self-approval for the day (kind, reference, hotel, amount).

### Offline behaviour
- Unchanged: back-office kinds need a connection; offline front-desk/POS replays complete the same way when the actor is the owner.

### Business date
- The report line uses the hotel's business date of the action.

### Tax lines
- Not relevant.

### Foreign currency
- Not relevant.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- No owner self-approvals that day: no report line.
- A request already pending before this change can still be answered as before.
- Replaying the same action (idempotency key) does not self-approve twice.

## Behind the scenes
- No new table. The helper returns "self-approved by the owner" or "needs a second person"; each kind records `selfApproved` on its audit event.

## UI copy
- Toasts and buttons for the owner say the action is done ("Journal posted"), never "Sent for approval".
- Report line: "Self-approved by the owner".

## Out of scope
- Group admins and any other role.
- A setting to turn the rule off.

## Open questions
- None.

## As built
- **The helper:** `apps/api/src/approvals/owner-self-approval.ts`: `ownerSelfApproves(access)` (true only for `access.role === 'owner'`), `selfApprovedMark` (`{ selfApproved: true, approval: 'self-approved by the owner' }`, spread into the action's own audit event) and `recordSelfApproval(tx, access, { kind, kindLabel, entityType, entityId, reference, amount, hotel, company?, reason? })`, which writes `approval.self_approved` with `exception: 'owner_self_approved'` in the action's transaction. Payroll adopts the same three.
- **Kinds covered:** manual journal and reversal (`ledger.submitJournal` / `reverseJournal` post at once through `postOwnJournal`; one still waiting from before is posted and its request cancelled), credit note (`cityLedger.draftCreditNote` numbers and approves it in the same transaction), bill above what was received (the owner's own shows **Approve**; `bills.approve` no longer refuses it), stock count above the hotel's limit (`stores.submitCount` posts it), requisition (`requisitions.submit` approves it) and transfer confirmation (the owner confirms a transfer they took). All but the bill write the report line. The approvals service refuses any request from the owner (`APPROVAL_NOT_NEEDED`), so nothing of the owner's ever sits in an inbox. Purchase orders, discounts, refunds, voids, comps, waivers, credit limit, cash variance and Pay later already completed at once for the owner (every permission, no limit); they are unchanged and not listed as self-approvals.
- **Not covered (not approvals):** the storekeeper issuing a requisition, matching a payment the owner took, reversing one's own check-in or check-out, inspecting one's own room, and approving from the inbox a journal the owner drafted but finance submitted keep their "someone else" rule.
- **Already waiting:** only journals change: a journal the owner sent for approval before this brick is posted when she presses Post, and its request cancelled. A credit note or stock count she sent for approval before stays with its approver (the approver answers it as before; nothing is cancelled).
- **Bills:** the owner's bill above what was received writes no `approval.self_approved` event; its `bill_over_order` line already names the bill and reads "… above what was received · self-approved by the owner".
- **Owner limits:** `effectiveRules` returns the default owner matrix (every permission, no limit) and ignores any override for the owner role, so the early `APPROVAL_NOT_NEEDED` in the approvals service can never leave the owner over a limit with nobody to ask.
- **Screens:** no new screen; the line shows on Leakage (#20) like any exception, listed in `docs/design/screen-inventory.md`.
- **Idempotency:** each path is guarded by its document's state under its lock (posted, approved, the count's or note's idempotency key, the payment's one confirmation), and `recordSelfApproval` runs only where the action happened, so a replay lists nothing twice.
- **Report:** hotel actions are listed on that hotel's report for the business date they happened (live hotels, like every exception); a journal's in the company section. `approverMemberId` stays empty on these events.
- **Web:** journal detail shows **Post** (no approver) for the owner, the credit note sheet **Issue credit note**, the receipt bill sheet **Approve**; toasts say "Journal … posted", "Credit note … issued", "RQ-… approved".
