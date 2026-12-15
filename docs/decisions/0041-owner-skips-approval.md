# 0041 · The owner's own actions never wait for a second approver

- **Date:** 2026-12-15
- **Status:** accepted
- **Spec:** `docs/specs/stage-5-owner-skips-approval.md`
- **Supersedes:** the "nobody approves their own" rule (approvals, Stage 1, and every Stage 5 approval kind), for the `owner` role only

## Context
Every approval kind says the person who asks can't be the person who approves. For most people that is the control. For the owner it only adds a wait: there is nobody above them, so a manual journal, a credit note, a bill over its order, their own stock count or a requisition sat until a GM or finance person approved the owner's own decision. The owner asked on 15 Dec 2026 that nothing they do waits for someone else.

## Decision
- **When the actor's role is `owner`, an action that would need approval completes at once.** No approval request is created and nobody is asked.
- **It is self-approved by the owner, on the record.** The action's audit event carries `selfApproved: true` and says "self-approved by the owner".
- **It is listed on the owner's daily report** so the accountant and the GM see each one.
- **One shared helper** in `apps/api/src/approvals/` decides this. Every approval kind, now and later (payroll included), calls it instead of its own check.
- **Only the owner.** A group admin, GM, finance or any other role still needs a second person, exactly as before.

## Consequences
- The owner never waits on staff for their own decisions.
- A wrong owner journal or credit note is no longer caught before it posts; it is visible next morning and corrected by a reversal, as for any other posting.
- New approval kinds get the rule for free by using the helper.

## Alternatives considered
- **Keep the second person for the owner:** the owner rejected it; nobody on staff is in a position to refuse the owner.
- **Extend it to group admins:** a group admin is often an employee or the vendor; they keep the second-person control.
- **Skip the approval without marking it:** the accountant would lose sight of owner-only postings.
