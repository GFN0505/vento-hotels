# Supplier bills and petty cash

## Who, goal, device, stage
- **Who:** Kunle Ade (finance, every hotel, bill limit ₦5,000,000.00), Tunde Bello (GM at Victoria Island and Ikeja, bill limit ₦500,000.00), Adaeze Okafor (owner).
- **Goal:** every supplier invoice entered once, approved by someone within their limit (never the person who entered it), paid at the bank with the right WHT, and the hotel's petty cash counted honestly; the owner sees what is owed and any bank change or cash difference.
- **The owner (decision 0041):** a bill Adaeze enters above what was received is approved by her at once, self-approved by the owner; its line on the next owner's report ends "· self-approved by the owner"; everyone else's still goes to someone else.
- **Device:** Kunle on the finance office PC, Tunde on his laptop and phone.
- **Stage:** 5, brick 6 (`specs/stage-5-suppliers-bills.md`). Purchase orders and receiving come with brick 10; matching the payments to the bank's debits is in `bank-reconciliation.md` (brick 7).
- **Screens:** Finance › Suppliers, Bills, a bill, Petty cash (built as plain pages under Finance from #45's pattern; Finance's tabs are Overview, Bills, Suppliers, Petty cash and the Accounting menu since the finance home brick), the approvals inbox, Reports › What we owe. Adaeze sees the totals on Finance › Overview (**We owe**, `owner-morning.md` step 7b).
- **Demo seed:** Bariga Fresh Fish Ltd (TIN, supply of goods) and Mainland Diesel Supply Ltd (no TIN yet). At Victoria Island: Bariga's INV-2041 for ₦425,000.00 entered by Tunde, approved by Kunle and **Paid** from Zenith with ₦8,500.00 WHT, Bariga's INV-2033 for ₦180,000.00 entered by Kunle, approved by Tunde and now **Overdue** (nobody approves a bill they entered), and Mainland's MDS-0412 for ₦850,000.00 **Waiting for approval** (Tunde entered it, over his limit, and asked Kunle). Victoria Island's petty cash: a ₦100,000.00 float topped up from Zenith, a ₦12,000.00 plumber and ₦8,500.00 of printer paper paid by Tunde (₦79,500.00 in the tin).

## The walkthrough

1. **Kunle adds a supplier.**
   - *Does:* **Finance › Suppliers** › **New supplier**: Bariga Fresh Fish Ltd, TIN 20394857-0001, RC 1184402, Bisi Adeyemi, Access Bank 0011223344, WHT category **Supply of goods**, payee type **Company**.
   - *Sees:* "Bariga Fresh Fish Ltd added"; the list shows "Nothing owed".
   - *Behind the scenes:* `supplier.created`. Suppliers are group-wide.

2. **Kunle starts a bill; Adaeze enters and approves one.**
   - *Does:* Kunle picks Kora Victoria Island in the top bar, **Finance › Bills** › **New bill**: Bariga, one line 5110 Cost of food · ₦200,000.00, within his ₦5,000,000.00 limit. He types invoice **inv-2041**.
   - *Sees:* "You raised this bill, so someone else approves it." and **Submit for approval**, no **Approve**. Under the invoice number: "Bariga Fresh Fish Ltd already has bill INV-2041. Check it isn't the same invoice before you go on."
   - *Does:* Adaeze (owner) enters the same bill as INV-3001, the bill date (today's business date), due 30 days later, one line 5110 Cost of food · Food · "Catfish for the pepper soup" · ₦200,000.00. **Approve**.
   - *Sees:* "As the owner, you approve it yourself. It's marked self-approved on your daily report." Then "Bill approved and posted", the bill's page with **Approved**, "Still to pay ₦200,000.00" and its journal number.
   - *Behind the scenes:* one journal, source `bill`, in Kora Hospitality Ltd's ledger dated the bill date: Dr 5110 (Victoria Island, Food) ₦200,000.00, Cr 2010 Accounts payable. `bill.created`, `bill.approved` (`selfApproved: true`) and `approval.self_approved` for the owner's daily report. Kunle's Approve would be refused on the server too (`OWN_BILL_NEEDS_ANOTHER`).

3. **Tunde's diesel bill goes to Kunle.**
   - *Does:* Tunde enters Mainland's MDS-0412 for ₦850,000.00 (6430 Diesel · Utilities). The sheet says "Over your ₦500,000.00 limit. A GM, finance or the owner approves it." He picks Kunle and **Submit for approval**.
   - *Sees:* "Sent to Kunle Ade"; the bill reads **Waiting for approval**. Kunle's approvals inbox: "Bill ₦850,000.00 · MDS-0412 · Mainland Diesel Supply Ltd · Tunde Bello". Kunle approves with his PIN.
   - *Behind the scenes:* approval kind `bill`, never asked of Tunde himself; the limit and the bill are checked again when Kunle says yes, and the journal posts in his transaction. A decline returns it to draft with Kunle's comment.

4. **Kunle records the payment.**
   - *Does:* after paying at Zenith, opens INV-3001 › **Record payment**: Zenith Bank, today, reference ZEN/TRF/90001, ₦200,000.00.
   - *Sees:* before saving, "WHT ₦4,000.00 (2%, supply of goods) · Net paid ₦196,000.00" and "WHT rate to verify". Saved: "Payment recorded. The bill is paid." and **Paid**.
   - *Behind the scenes:* journal source `bill_payment`: Dr 2010 ₦200,000.00, Cr Zenith (1110) ₦196,000.00, Cr 2110 WHT payable ₦4,000.00. The payment keeps the WHT rule and rate it used. Vento moved no money.

5. **Tunde pays a plumber from petty cash.**
   - *Does:* **Finance › Petty cash** (Victoria Island) › **New expense**: ₦4,500.00, "Bulbs for the corridor", 6310 Repairs and maintenance, photo of the receipt.
   - *Sees:* "Expense recorded. ₦75,000.00 left in the tin." and the movement in the list.
   - *Behind the scenes:* journal source `petty_cash`: Dr 6310 (Victoria Island, Maintenance), Cr 1020 Petty cash. The receipt sits in the private bucket, opened by a short-lived link.

6. **Tunde counts the tin.**
   - *Does:* **Count cash**, types what he counted, **Save count**.
   - *Sees:* "Counted ₦74,500.00 · Expected ₦75,000.00 · Short ₦500.00".
   - *Behind the scenes:* Dr 6160 Cash over and short, Cr 1020; `petty_cash.counted` with `exception: 'petty_cash_variance'`, on tomorrow morning's owner's report with Tunde's name.

7. **Adaeze reads what is owed.**
   - *Does:* **Reports › What we owe**.
   - *Sees:* Victoria Island's suppliers by how overdue: Bariga's INV-2033 in 1–30 days, Mainland's diesel not yet due once approved.

## Edge cases
- The same invoice number twice for a supplier, whatever the capitals and spaces ("INV 2041" is "inv2041"): warned as it is typed and refused on save, "Bariga Fresh Fish Ltd already has bill INV-2041."
- A payment above what's still to pay, before the bill date or in a locked month: refused with the reason. A bill with a payment can't be voided: "Reverse the payment first".
- A supplier's bank changed once it has bills: a `setup_changed` exception on every live hotel's report and an email to the owners, "Bank details changed for Bariga Fresh Fish Ltd".
- An expense that would take the tin below ₦0.00 is refused. Petty cash not set up: finance sees **Set up petty cash for this hotel**, others "Ask finance to set it up".
- Offline: the pages show what was loaded; nothing queues.

## Becomes tests
- `apps/api/src/payables/payables.test.ts`: suppliers (unique name, archive, the bank change exception and email only with bills), bills (invoice number per supplier, approve within the limit, the inbox above it, never your own, re-checked at approval, decline, void rules), balanced journals for bill, payment with WHT, reversal, void, expense, top up and count, WHT with and without TIN and the override, caps and locked months, What we owe buckets, the count variance exception, races on one float and one bill, key replays, the control accounts refused in manual journals, the suppliers import with open bills and undo, Ikeja scoping and another group.
- `apps/web/e2e/suppliers-bills.spec.ts`: steps 2, 4 and 5 on desktop and phone; `accessibility.spec.ts` covers Suppliers, Bills, a bill, Record payment, Petty cash, Count cash and What we owe, light and dark.
