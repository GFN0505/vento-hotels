# 0047 · Nobody approves their own bill or order, within their limit too

- **Date:** 2026-12-23
- **Status:** accepted
- **Spec:** `docs/specs/stage-6-test-fixes.md` (D42, D35; brick 2)
- **Refines:** Stage 5 bricks 6 and 10 (`specs/stage-5-suppliers-bills.md`, `specs/stage-5-purchase-orders.md`), where a bill or order within the enterer's own limit was approved by them at once. Keeps decision 0041 (the owner self-approves) as it is.

## Context
Testing found three rules for one kind of control. A GM or finance person approved their own bill or purchase order at once when it was within their limit; a requisition always went to someone else; the owner's bill form said "You can't approve bills" although her limit is unlimited. A person approving the spending they raised is the classic purchasing fraud, and the limit doesn't change that.

## Decision
- **Bills, purchase orders and requisitions follow one rule:** whoever entered or raised one never approves it, at any amount. Within their limit or not, it is asked of someone else whose limit covers it and who works at its hotel.
- **The owner is the only exception** (decision 0041): her own bill or order within her limit is approved on Approve or Submit, its audit event marked `selfApproved: true`, and an `approval.self_approved` event lists it on the next owner's daily report.
- **Enforced on the server:** Approve on one's own bill is refused with `OWN_BILL_NEEDS_ANOTHER`; Submit always asks an approver for a non-owner's own order or bill; the approvals service no longer refuses those requests as "within your limit".
- **Someone else's** bill within your limit you still approve directly.
- Each form says which rule applies to the person in front of it ("You raised this bill, so someone else approves it." / "As the owner, you approve it yourself. It's marked self-approved on your daily report.").

## Consequences
- Every bill and order has two people on it unless the owner raised it, and every owner self-approval is on her report.
- A GM's small order now waits for finance or the owner (or another GM at the hotel). Hotels with one GM and no finance person depend on the owner answering in the approvals inbox.
- Seed data and tests were changed so the person who enters a bill is not the one who approves it.

## Alternatives considered
- **Keep self-approval within the limit:** faster for small orders, but it leaves one person able to raise, approve and (for finance) pay a bill; rejected.
- **Remove the owner exception too:** asked about on 23 Dec 2026; the owner kept decision 0041.
