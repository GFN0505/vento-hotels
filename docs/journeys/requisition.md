# Requisitions, issues and transfers (Stage 5 brick 11)

## Who, goal, device, stage
- **Who:** Tunde Bello (GM, Kora Victoria Island), Femi Adeyemi (F&B manager), Musa Danladi (storekeeper), Adaeze Okafor (owner, at Kora Ikeja GRA), Kunle Ade (finance).
- **Goal:** nothing leaves a store without three people (one asks, one approves, one issues), food cost comes from what the kitchen is given, and stock sent to another hotel arrives in full or the shortfall is explained to the owner.
- **The owner (decision 0041):** a requisition Adaeze raises is approved when she presses Submit, self-approved by the owner, and listed on the next owner's report; the store still issues it.
- **Device:** Tunde and Femi on their phones; Musa on his phone at the store; Adaeze on her phone at Ikeja; Kunle on the finance office PC.
- **Stage:** 5, brick 11 (`specs/stage-5-requisitions.md`).
- **Screens:** Stores › Requisitions, New requisition, the requisition, Issue; Stores › Transfers, New transfer, the transfer, Receive; Stores (Stores and the ledger).
- **Demo seed:** RQ-VI-0001: Tunde asked the Kitchen store for 4 kg of tilapia for the Kitchen, Femi approved it and Musa issued it (Dr 5110 Cost of food ₦19,200.00, Cr 1310 Stock · food), so tilapia is at 8 kg against a reorder level of 12. Kora Ikeja GRA has a Main store, set up by Adaeze with no opening stock. TR-VI-0001 sent 2 bags of rice and 48 cans of malt from Victoria Island's Main store to it; Adaeze received 2 and 46 ("Two cans crushed in the bus"), a transfer short of ₦800.00.

## The walkthrough

1. **Tunde asks the store for fish.**
   - *Does:* **Stores › Requisitions › New requisition** (or N). Store **Kitchen store**, For **Kitchen**, a note "Pepper soup for the Saturday wedding lunch", tilapia, 4 kg. Under the line he sees what the store holds ("12 kg on hand"); had he typed 40 it would read "More than the Kitchen store has: 12 kg on hand." **Submit**.
   - *Sees:* "RQ-VI-0001 sent for approval" and the requisition reading **To approve**. There is no Approve button for him: he raised it, and the page says "Raised by you, so someone else approves it: the GM, or the F&B manager for kitchen and bar."
   - *Record:* a `requisitions` row numbered on submit with its lines; audit `requisition.created`, `requisition.submitted`.
   - *If wrong:* **Save draft** keeps it to finish later; only Tunde changes or submits his draft. **Cancel** with a reason before it is approved.

2. **Femi approves.**
   - *Does:* **Stores › Requisitions**, Status **To approve**, RQ-VI-0001, **Approve**, his PIN.
   - *Sees:* "RQ-VI-0001 approved: the storekeeper can issue it"; it reads **To issue**, "Approved by Femi Adeyemi".
   - *Record:* the requisition is `approved`; audit `requisition.approved` with Femi as approver.
   - *If wrong:* Femi approves kitchen and bar requisitions only ("The F&B manager approves kitchen and bar requisitions. The GM approves housekeeping ones."). **Decline** with a comment sends it back to Tunde as a draft. A PIN session on a shared device can't approve: sign in with your own email and password.

3. **Musa issues it on his phone.**
   - *Does:* **Stores › Requisitions**, Status **To issue**, RQ-VI-0001, **Issue**. The line reads "Asked 4 kg · issued 0" with an empty **Issue now** box; he taps **All 4**, then **Issue** and his PIN.
   - *Sees:* "RQ-VI-0001 issued" and the issue under **Issued** (Kunle also sees its value, ₦19,200.00, and the journal number; Musa doesn't).
   - *Record:* in one transaction: a `stock_issues` row with its lines, an `issue` movement (−4 kg at the average cost of ₦4,800.0000), and the issue journal (source `stock_issue`, the business date): Dr 5110 Cost of food ₦19,200.00, Cr 1310 Stock · food ₦19,200.00, by hotel and the food department; audit `stock.issued`. Tilapia falls to 8 kg and reads **Below reorder level** on the Kitchen store.
   - *If wrong:* more than is still to issue is refused ("Issue up to what is still to issue … Ask for a new requisition for more."); more than the store holds is refused without saying how much is there ("Not enough Tilapia (whole) in the Kitchen store. Issue less, or count the store first."). He can issue part now and the rest later; **Nothing more to come** closes it as Issued with less. Whoever raised a requisition can't issue it. What he typed stays on the phone until he issues.

4. **Musa sends rice and malt to Ikeja.**
   - *Does:* **Stores › Transfers › New transfer**. From **Main store**, To **Kora Ikeja GRA · Main store**, 2 bags of rice and 48 cans of malt. **Send** and his PIN.
   - *Sees:* "TR-VI-0001 sent" and the transfer reading **On the way**. Kunle's **Stores and the ledger** reads "Stores ₦… (₦175,200.00 on the way) · ledger ₦…" and still agrees.
   - *Record:* `transfer_out` movements (−2 bags at ₦78,000.0000, −48 cans at ₦400.0000) and, between hotels, the Send journal (source `stock_transfer`): Dr 1310 by Ikeja ₦156,000.00, Cr 1310 by Victoria Island; Dr 1320 by Ikeja ₦19,200.00, Cr 1320 by Victoria Island; audit `transfer.sent`.
   - *If wrong:* Musa counts blind, so nothing is checked before his PIN (an answer there would tell him what the store holds); after it, too much is refused ("Not enough Rice (50kg bag) in the Main store. Send less, or count the store first."). For Tunde, who sees stock, too much is said on the line before any PIN is asked ("More than the store has. Send less, or count the store first."). Another company's stores aren't offered ("Transfers between companies aren't in Vento yet"). **Cancel transfer** at Victoria Island with a reason, before it is received, puts the stock back and reverses the journal.

5. **Adaeze receives it at Ikeja, two cans short.**
   - *Does:* **Stores › Transfers**, Show **To receive here**, TR-VI-0001, **Receive**. Rice: **All 2**. Malt: types 46, and **Reason for the difference** appears: "Two cans crushed in the bus". **Receive** and her PIN.
   - *Sees:* "TR-VI-0001 received · 2 short" and the transfer reading **Received · 2 short**.
   - *Record:* `transfer_in` movements into Ikeja's Main store at Victoria Island's cost (an item new to the store is added to it), the average cost recomputed as for a receipt, and the short journal: Dr 5120 Cost of beverage ₦800.00, Cr 1320 Stock · beverage ₦800.00, by Ikeja and the beverage department; audit `transfer.received` with the reason, the exception **Transfer short** on Ikeja's owner's report: "TR-VI-0001 · Main store → Kora Ikeja GRA · 2 short · received by Adaeze Okafor", ₦800.00.
   - *If wrong:* every line needs a number ("Enter what arrived on every line."), never more than was sent ("Receive up to what was sent. Count the store if more came."), and a reason when short. Only someone at the receiving hotel receives.

## Controls
- **Three people:** raiser, approver and issuer differ; the approver uses a PIN and a personal sign-in.
- **Blind on hand:** the storekeeper and heads of department never see quantities on hand, cost or values; only the GM, finance and the owner do. A blind raiser sees only that a line of a raised requisition is more than the store has; blind counters get no stock check as they type or before their PIN.
- **Exception:** `transfer_short`; the books move with the stock (issue, send and short journals with `finance` on), so Stores and the ledger keep agreeing.
