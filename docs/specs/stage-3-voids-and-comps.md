# Voids after send and comps

- **Status:** built (Stage 3 brick 4)
- **Module:** Restaurant & Bar POS
- **Walkthroughs:** `waiter-dinner-service.md` steps 4 and 9 (comp), `owner-morning.md` step 5, golden thread hop 5 (the Chapman comped by Femi)
- **Screens:** #22 `ApprovalPOS`, `ApprovalPOSDark` (the void or comp sheet on the order screen). #28 `AuditOnPOS` is not built (owner, 7 Dec 2026: audit events only, no panel).
- **Decisions:** Stage 3 plan ⚑ 6, decided by the owner on 7 Dec 2026 as recommended. Decision 0027 (approvals), 0009 and 0024 (outbox).

## Story
As Emeka, a waiter, when a diner changes his mind after the Asun went to the kitchen, I tap it, **Void**, pick a reason, and Femi (F&B manager) enters his PIN on my tablet, so the kitchen gets a VOID ticket and the owner sees who did it. As Femi I void or comp on my own permission with no PIN. It works with no connection.

## Acceptance criteria
- [ ] A line on the check shows **Void** and **Comp**. Void on a line not sent is brick 2's Remove (no manager). Void on a sent line and Comp on any line need `pos.void_after_send` (F&B manager, GM; owner and group admin) and a reason: **Void after send**: Guest changed mind, Wrong item entered, Entered on the wrong table, Other (words required); **Comp**: Service delay, Dish wasn't right, Goodwill, Other. An optional note joins the reason ("Entered on the wrong table: re-rung on table 6").
- [ ] Without the permission, the sheet shows the approving managers (F&B manager, GM, group admin, owner, from `pos.approvers`) and a PIN pad: "Femi, enter your PIN", **Approve void** / **Approve comp**. Nobody approves their own. Only a registered POS tablet of the hotel can ask.
- [ ] Online, the server checks the PIN (`approvals.approveHere`, kinds `pos_void` / `pos_comp`, bound to the line, its menu price and the reason; the lock screen's wrong-try counter) and the command uses that approval once.
- [ ] Offline, the tablet checks the PIN against what it saved from `pos.approvers` (each manager's offline salt and sha256 of their offline approval key; never the sign-in PIN hash; five wrong tries lock that manager on the tablet for 15 minutes), and the command goes in the outbox with the approver and a **proof of PIN**: HMAC-SHA256(offline key, check|line|kind|reason|value|command key). At sync the server accepts it only as a late outbox replay (a POS tablet's PIN session, made at least 2 minutes before it arrives, the check-in rule), recomputes the proof, and re-checks the approver (still allowed at the hotel, has a PIN, not the requester), recording the approval as `pin_offline`. Online, naming an approver is refused ("A manager's PIN checked on the tablet counts only for changes made offline."). A refusal stays in the sync queue under Needs attention in the server's words ("Femi Adeyemi can't approve voids and comps at Kora Victoria Island any more. Ask another manager.").
- [ ] With the permission (⚑ 6): no PIN, "Recorded with your name. The owner sees it in the next report."
- [ ] A void after send removes the line from the check and sends a **VOID ticket** to its station: on the kitchen display ("VOID · Table 4"), printed like any ticket, and printed by the tablet when offline. A comp leaves the line at **₦0.00** with "Comp · ₦6,000.00 · Service delay", no tax lines or service charge, and doesn't change the kitchen.
- [ ] Both are exceptions (`pos_void_after_send`, `pos_comp`) in Leakage and the owner's report: "Pool bar · Table 3 · 1 × Hennessy VS · Rung and voided by Femi · no second person", the reason, the approver and the menu price. Nothing links a re-rung check.
- [ ] Audit: `pos_check.line_voided_after_send`, `pos_check.line_comped` (before/after, reason, approver, device), `approval.granted`.
- [ ] Resends change nothing (the line is already voided or comped); other groups get "not found".

## Edge cases
- **Comp on a line not sent yet** is allowed on purpose: the item still goes to the kitchen at ₦0.00 (a manager comping a dessert before it's sent).
- A resend of the same command is a no-op; a different void or comp of a line already voided or comped is refused, so an online approval is never left unused.
- A line voided or comped already: Void is gone for a voided line; Comp is gone for a comped one; a comped line can still be voided.
- An approval given for one reason or line can't be used for another.
- No manager with a PIN at the hotel: "No F&B manager or GM with a PIN can approve this here. Ask your GM to set one."
- A browser that isn't a POS tablet (a waiter's own sign-in): the sheet says it needs a registered tablet.

## Demo seed
Last night (D−1) at the Pool bar Femi rang table 3 (Hennessy VS ₦18,000.00 and 2 × Asun ₦20,000.00, ₦38,000.00) at 21:40, sent it, voided both lines after send on his own permission ("Entered on the wrong table: re-rung on table 6"), and rang the same items on table 6. Leakage for last night lists both.

## As built
- **Procedures:** `pos.check.voidSent`, `pos.check.comp` (offline allow-list, sync queue "Void after send", "Comp item"), `pos.approvers` (saved on the tablet, cleared on a PIN lock). Code: `apps/api/src/pos/corrections.ts`, `approvals/kinds/pos-kinds.ts`; web `components/pos/orders/correct-dialog.tsx`, `offline-pin.ts`.
- **Migration 0048:** approval kinds and `pin_offline`; `pos_tickets.kind`; void approver and VOID ticket, and comp columns on `pos_check_lines`.
- **Not in the inbox:** POS approvals are only by PIN on the tablet (asking in the inbox is refused); given ones show in the approver's inbox history.
- **Offline wrong tries** count on the tablet only and don't reach the server's counter.
- **Offline approval key:** each PIN gets one (`member_pins.offline_key`, "salt:scrypt(pin, salt)"), set when the PIN is set and filled in the next time the PIN is checked right (sign-in or approval); a manager without one yet isn't offered offline. `pos.approvers` is cleared on a PIN lock (not kept with the menu).
- **Residual risk:** someone with devtools on a signed-in tablet could read the saved verifiers and brute-force a 4-digit PIN from them. The verifiers can't sign anyone in, are cleared on a lock, and every offline approval shows as approved offline (`pin_offline`) on its exception.
- **VOID ticket key:** a void's outbox key is refused if it is a Send key of the check (`IDEMPOTENCY_CONFLICT`); `pos_tickets.send_key` is a uuid, so it isn't prefixed.
- **Seed:** ₦38,000.00 is two voided lines, so the report lists two items.
- **Out:** discounts, reopen, comp cost (recipes, Stage 5), auto-linking the re-rung bill, the AuditOnPOS panel.
