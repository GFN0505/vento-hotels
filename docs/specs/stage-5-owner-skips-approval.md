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
