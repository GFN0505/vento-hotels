# Count a store

**Stores** shows the hotel's stores (main, kitchen, bar, housekeeping, engineering, fuel) with items at or below their reorder level on top. What each item holds, its average cost and the store's value are shown only to the GM, finance and the owner: the storekeeper and the F&B manager see the items, their levels and the **Below reorder level** flag, so counts stay blind. Counting needs **Count a store** (the storekeeper, the F&B manager and housekeeping supervisors have it), your PIN and a connection. It works on a shared device too.

## Count
1. Open **Stores**, the store, then **Count**.
2. Every item in the store has an empty box in the unit you count it in (kg, bottle, crate). Type what is on the shelf. Leave an item empty to skip it: it isn't counted as zero.
3. **Submit count** and enter your PIN.

The count is blind: you never see what Vento expects, before or after you submit. The result shows what you counted and where the count stands (posted, or who it waits for). The GM, finance and the owner see, for each item, what was expected, what was counted, the difference and its value at average cost, the total, and the items left out with what they held.

## Within the limit, or waiting for approval
- When the count's size is no more than the hotel's **count approval limit** (₦50,000.00 unless the owner changed it), the count posts at once: the quantities change and the difference goes to the ledger (a shortage to the category's cost account, an overage back to stock). The size is the shortages or the net, whichever is larger, so overages on some items can't hide a shortage on others.
- Above it, the count reads **Waiting for approval** and goes to the GM's (or finance's) approvals inbox. Nothing moves until they approve with their PIN. You can never approve your own count, unless you're the owner: the owner's count posts at once, self-approved by the owner, and is listed on the next owner's report.
- While a count waits, the store can't be counted again. Only the approver (or anyone else who approves counts) can **Cancel count**, with a reason; the person who counted can't. A request nobody answers in 30 days expires and the count is cancelled.

A shortage above the limit, or a cancelled count with a shortage, shows on the owner's daily report as a **Stock variance**.

## Set up a store
Whoever sets up stores (the storekeeper, the F&B manager and the GM) can:
- **Add store** on the Stores page.
- **Items** (the group's list, shared by every hotel): **New item** with its category, the unit you buy it in, the unit you count it in and how many are in one.
- On a store, **Add item** with its **Par** (what the store should hold) and **Reorder at** (at or below this it's flagged). **Levels** changes them; changing a level never moves stock.
- **Opening stock**: what's on the shelf at go-live and its cost per unit, before the item is counted. It's already in the ledger's opening balances, so no journal is posted. Once those are loaded, opening stock can't take a stock account's stores past what the ledger holds for it ("The stores would hold ₦… on 1310 Food stock, more than the ledger's ₦…"). Once the hotel is live, opening stock needs a reason and shows on the owner's daily report. Once an item has been counted: "Opening stock is set. Count the store to correct it." You can also bring items and opening stock in from Excel with **Settings › Data import › Stock items**; an item already in the store is skipped.

## Stores and the ledger
Finance sees, for the hotel's company, each stock account's value in the stores (quantity × average cost) against its balance in the ledger. A difference is corrected with a count or a journal. **Reports › Stock & variance** shows each store's items and value and the period's counts.

## Related
- [Get a discount approved by a manager](../reservations/get-a-discount-approved.md) (how approvals reach a manager)
- [See how the money is doing](../finance/see-how-the-money-is-doing.md)
