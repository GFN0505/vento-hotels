# Stock count (Stage 5 brick 9)

## Who, goal, device, stage
- **Who:** Musa Danladi (storekeeper, Kora Victoria Island), Tunde Bello (GM), Kunle Ade (finance).
- **Goal:** the kitchen store is counted blind in one pass on a phone, a difference above the hotel's limit is approved by someone other than the counter, and the ledger gets the difference without a journal by hand.
- **The owner (decision 0041):** a count Adaeze submits above the limit posts at once, self-approved by the owner, and is listed on the next owner's report; anyone else's waits for another person as below.
- **Device:** Musa on his phone in the store; Tunde on his phone or laptop; Kunle on the finance office PC.
- **Stage:** 5, brick 9 (`specs/stage-5-stores.md`). Receiving and purchase orders (brick 10) and requisitions, issues and transfers (brick 11) come next.
- **Screens:** Stores, a store, Count, Items, Approvals, Reports › Stock & variance.
- **Demo seed:** Kora Victoria Island's main, kitchen, bar, housekeeping and fuel stores with 32 items. Food and beverage opening stock equals Kora Hospitality Ltd's opening balances on 1310 (₦2,400,000.00) and 1320 (₦3,100,000.00); housekeeping and fuel start at zero. The kitchen's first count is posted (₦13,100.00 short, within the ₦50,000.00 limit), so tilapia is at its reorder level (12 kg). A bar count, ₦85,600.00 short, waits for Tunde. Kora Ikeja GRA has no stores.

## The walkthrough

1. **Musa opens the kitchen store.**
   - *Does:* **Stores** (Kora Victoria Island is his only hotel), **Kitchen store**.
   - *Sees:* the items with tilapia first: "Below reorder level", par 40 kg, reorder at 12 kg. No quantity on hand, cost or value: the count is blind to him too (only the GM, finance and the owner see them; for them the same line reads 12 kg on hand, average cost ₦4,800.00, ₦57,600.00).
   - *Record:* nothing.

2. **Musa counts the store.**
   - *Does:* **Count**. Every item has an empty box in its unit (kg, crate, basket), by category. He types what is on the shelf: beef 30 kg, tilapia 12 kg; he leaves the rest empty. **Submit count**, his PIN.
   - *Sees:* no expected quantity anywhere, before or after he submits. The result reads "Waiting for Tunde Bello", "Counted 30 kg" for beef, and the items not counted. His request in Approvals shows no figures and can't be withdrawn.
   - *Record:* a `stock_counts` row waiting for approval, its lines with expected, counted, difference and value (each rounded once; items left out keep what they held), the request to Tunde (approval kind `stock_count`); audit `stock_count.submitted` with the figures, the shortages and overages, and the items not counted with their value. Nothing moves yet.
   - *If wrong:* only Tunde (or anyone else who approves counts) can **Cancel count**, with a reason; a cancelled count with a shortage is still a Stock variance on the owner's report ("Kitchen store count · cancelled"). Within the limit the count posts at once instead. The limit is checked against the shortages or the net, whichever is larger, so overages can't hide a shortage. A request nobody answers in 30 days expires and the count is cancelled ("Approval expired").

3. **Tunde approves.**
   - *Does:* **Approvals**, "Stock count ₦60,000.00 short · Kitchen store · Musa Danladi" (the differing lines, and what nobody counted with its value), **Approve count**, his PIN.
   - *Sees:* "Approved ₦60,000.00 for Kitchen store".
   - *Record:* in Tunde's transaction: a `count` movement for beef (−10 kg at ₦6,000.0000, recorded as Musa's count), a `stock_count` journal dated the business date, Dr 5110 Cost of food ₦60,000.00, Cr 1310 Stock · food ₦60,000.00, by Kora Victoria Island and the food department; audit `stock_count.posted` with Tunde as approver. Because it is a shortage above the limit, it is a **Stock variance** on the owner's daily report: "Kitchen store count · ₦60,000.00 short · approved by Tunde".
   - *If wrong:* Tunde declines with a comment: the count is cancelled with his words. Musa can never approve his own count, and Tunde's approval limit is checked again when he approves.

4. **Kunle checks the books.**
   - *Does:* **Stores** at Kora Victoria Island.
   - *Sees:* "Stores and the ledger": 1310 Stock · food, "Stores ₦… · ledger ₦…", Agrees; the same for 1320, 1330 and 1340.
   - *If wrong:* a difference is corrected by a count or a journal.

5. **Tunde reads the period.**
   - *Does:* **Reports › Stock & variance**.
   - *Sees:* each store's items with on hand, average cost and value; the period's counts with short, over, difference, who counted and who approved.
