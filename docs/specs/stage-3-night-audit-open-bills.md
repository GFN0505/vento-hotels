# Stage 3 brick 8: open bills at night audit

Plan row 8 of [stage-3-plan.md](stage-3-plan.md). Night audit won't post while a POS bill is still open, and the owner's report shows bills closed after their outlet's closing time. Lean: one check row and one exception, no new screen, no migration.

**Decided (plan ⚑ 7, as recommended):** no carry-over. Every bill is paid or posted to a room before Run. Night audit itself never closes a bill.

## Rules
- **Open bill** = a POS check at the hotel with status `open` or `billed` and at least one line that isn't voided and isn't comped to ₦0.00. `paid`, `merged` and `posted_to_room` are closed. A check with nothing owing on it (a table seated and left, every line voided, or every item comped) isn't a bill: it has nothing to pay or post and there is no way to close it, so it doesn't block. A closing time before 06:00 is read as after midnight. The exception uses the time the tablet says the bill closed (an offline close keeps its real time).
- **The check** (`kind: open_bills`, rose, step 1, blocks Run and the server's re-check under the hotel lock, like the other blocking checks): title "2 POS bills still open"; detail lists each as `Pool bar · 2 · ₦31,500.00 · open since 23:15 · Femi` (outlet, table, total of live lines at the outlet's all-in prices, when the tablet opened it in the hotel's time zone, the server's first name), oldest first.
- **Fix link:** a person with `pos.order` gets **Open the POS**; everyone else (the night auditor) reads "Ask the server or the F&B manager to close it." The row clears on its own when the page next reads (it already polls).
- **Exception `pos_bill_open_past_closing`:** when a bill is closed (paid in full, or posted to a room) after its outlet's **closes at** on the day it was opened (a closing time before 06:00 means after midnight, the next day), one audit event `pos_check.closed_past_closing` is written on the bill's business date with outlet, check number, closing time, when and how it closed. The owner's report and Leakage list it as "Bill open past closing: Calabash · Check 42 · closes 23:00 · paid by Halima". It is written at close because Run can't happen while a bill is open, so a bill that never closes never reaches a report.

## Data
None. No migration.

## Not built (needs the owner's OK)
- A way to close an empty check, or to void a whole bill from the floor.
- A notification when an outlet passes its closing time with bills open.
- Carry-over of a bill to the next business date.

## Demo seed
Pool bar table 2, Femi, ₦31,500.00 (Hennessy VS, Asun, Star lager), rung at 23:15 (or when the seed runs, if that is earlier) and still open. The plan said ₦31,200.00, which the bar's prices can't make. Calabash tables 7, 8 and 14 and the Pool bar's table 6 from last night are the seed's other open orders and show in the same row.

## Tests
`apps/api/src/pos/open-bills.test.ts` (open and billed are listed and block, an empty check isn't a bill, posting to a room clears it and leaves one exception once), `night-audit.spec.ts` (Ibrahim sees the Pool bar bill and who to ask), owner-report words for the new type.
