# Receiving at the gate (Stage 5 brick 10)

## Who, goal, device, stage
- **Who:** Musa Danladi (storekeeper, Kora Victoria Island), Tunde Bello (GM), Kunle Ade (finance).
- **Goal:** fish ordered from Bariga Fresh Fish is approved before it is ordered, received at the back gate in one pass with a photo of the delivery note, moves stock and average cost at once, and the supplier's invoice is checked against what came in.
- **Device:** Musa on his phone at the back gate; Tunde on his phone; Kunle on the finance office PC.
- **Stage:** 5, brick 10 (`specs/stage-5-purchase-orders.md`). Requisitions, issues and transfers are brick 11 ([requisition](requisition.md)).
- **Screens:** Stores › Purchase orders, New order, the order, Receive, Approvals, Finance › Bills › Against a receipt.
- **Demo seed:** PO-VI-0001 to Bariga Fresh Fish Ltd for the Kitchen store: 3 cartons of tilapia at ₦50,000.00 and 2 cartons of croaker at ₦55,000.00 (₦260,000.00), raised by Musa, approved by Tunde from his inbox, printed and marked sent. The croaker came in on GRN-VI-0001 (20 kg, ₦110,000.00, average cost ₦5,500.00 a kg; Dr 1310 Stock · food, Cr 2030 Goods received not invoiced). The tilapia is still to come and the receipt isn't billed yet.

## The walkthrough

1. **Musa raises an order when tilapia is low.**
   - *Does:* **Stores › Kitchen store**: tilapia reads "Below reorder level" with **Order tilapia** beside it. That opens **New order** with the Kitchen store and tilapia filled. He picks the supplier, types the quantity in cartons and the price per carton, adds croaker, and taps **Submit**.
   - *Sees:* the total, and "When you submit, the GM, finance or the owner approves it." (he has no approval limit). Then "PO-VI-0002 sent to Tunde Bello" and the order reading "Waiting for approval · Tunde".
   - *Record:* a `purchase_orders` row numbered on submit, its lines (value = quantity × price, rounded once), an approval request of kind `purchase_order` to Tunde; audit `purchase_order.created`, `purchase_order.submitted`.
   - *If wrong:* nobody approves their own order, even within their own limit (Tunde's ₦500,000.00, Kunle's ₦5,000,000.00): "You raised this order, so someone else approves it: the GM, finance or the owner." Only the owner's own order within her limit is approved on Submit, self-approved and on her daily report. A quantity below 0, with more than 3 decimal places or a price with more than 2 is said on its field at Submit, every one at once. **Save draft** keeps it to finish later; only Musa can change or submit his draft. **Cancel order** with a reason, before anything is received.

2. **Tunde approves.**
   - *Does:* **Approvals**, "Purchase order ₦… · PO-VI-0002 · Bariga Fresh Fish Ltd · Musa Danladi" (the lines in words), **Approve order**, his PIN.
   - *Record:* the order is `approved`; audit `purchase_order.approved` with Tunde. His limit and the order are checked again at the yes.
   - *If wrong:* **Decline** with a comment returns the order to Musa as a draft with the comment; a request nobody answers in 30 days expires back to draft.

3. **The order goes to the supplier.**
   - *Does:* on the order, **Send**: **Email the PDF to …** when the supplier has an email, or **Print** and **Mark as sent**.
   - *Record:* the order is `sent`; audit `purchase_order.sent` with how (never the address). Sending again doesn't change the order.

4. **Musa receives at the gate** (the demo's PO-VI-0001).
   - *Does:* on his phone, **Stores › Purchase orders › PO-VI-0001 › Receive**. Each line shows "Ordered 3 cartons · received 0 · 3 to come" and an empty **Received now** box; he taps **All 3** for tilapia, **Take photo** of the delivery note, types the supplier's delivery note number, then **Receive** and his PIN.
   - *If wrong:* pressing **Receive** with nothing typed and no photo marks both at once ("Check the 2 things marked in red.").
   - *Sees:* "Received value ₦150,000.00" before he receives, then "GRN-VI-0002 received. PO-VI-0001 is complete" and the order reading **Received** with both receipts.
   - *Record:* in one transaction: a `goods_receipts` row (GRN-VI-0002) with its lines at the ordered price, the photo in the private bucket, a `receipt` movement (+30 kg tilapia at ₦5,000.0000 a kg), the item's average cost from (Q₀ × A₀ + V) ÷ (Q₀ + q), and the receipt journal (source `goods_receipt`, the business date): Dr 1310 Stock · food ₦150,000.00, Cr 2030 Goods received not invoiced ₦150,000.00, by hotel and the food department; audit `goods.received`.
   - *If wrong:* "Enter what arrived on at least one line." / "Take a photo of the delivery note." More than is still to come shows "2 cartons over order" and asks why; it is the exception **Received over order** on the owner's daily report. A short delivery leaves the rest open ("Part received"); **Close order** with a reason when the rest won't come. The price isn't changed at the gate. What he typed and the photo stay on the phone through a reload or a dropped connection until he receives.

5. **Kunle enters the supplier's bill against the receipt.**
   - *Does:* **Finance › Bills › Against a receipt**, picks GRN-VI-0001; the croaker line comes filled with ₦110,000.00. The invoice says ₦122,000.00, so he types that and the invoice number BFF-2211.
   - *Sees:* "₦12,000.00 above what was received at the ordered price. Someone else approves it." and an approver to pick, even though ₦122,000.00 is within his own limit.
   - *Record:* a bill with one line per receipt line on 2030; when approved it posts Dr 2030 ₦110,000.00, Dr 5110 Cost of food ₦12,000.00, Cr 2010 Trade payables ₦122,000.00, so 2030 clears for that receipt; audit `bill.approved` with the exception **Bill over order** ("Bariga Fresh Fish · BFF-2211 · ₦12,000.00 above what was received"). When every receipt on an order is billed, a received order closes itself.
   - *If wrong:* one bill per receipt; a receipt already billed isn't offered again.
