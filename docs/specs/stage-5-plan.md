# Stage 5 plan: back office

- **Status:** approved; scope is the owner's MVP pick of 7 Dec 2026 and nothing else. Every ⚑ decided by the owner on 13 Dec 2026 as recommended (lasting choices in decision 0040).
- **Goal (from `docs/PRODUCT.md`):** a pilot group closes its books and pays its staff in Vento. Each company has a ledger built from what its hotels already record, with a trial balance and P&L. Corporate balances are allocated, corrected with credit notes and chased with reminders. Invoices go through NRS e-invoicing. Supplier bills and expenses are entered and paid, and bank accounts are reconciled. VAT, consumption tax, WHT and PAYE are reported and their remittances recorded. Stores are stocked, counted and bought for through purchase orders. Staff are rostered, clock in, take leave and are paid with Nigerian payroll, including the service charge share and casual staff.
- **Rule:** the same as Stages 1 to 4. One brick is one spec and one pull request, built in this order. Each brick ends usable and tested on the demo seed (Kora Hotels Group).
  - **Switches (decision 0021):** the catalogue in `packages/shared/src/features.ts` already has `finance`, `inventory` and `hr_payroll`, none of them used yet. The ledger, collections, bills, bank reconciliation and tax screens sit behind `finance`; stores and purchasing behind `inventory`; employees, payroll, rosters and leave behind `hr_payroll`. The city ledger's settlement and receipts stay behind `front_desk`, as built. E-invoice submission follows the invoice: it runs for every invoice of a company connected to a provider, whatever `finance` says, because an invoice can't skip NRS just because a module is off.
  - **Statutory values** are dated data, seeded To verify (decision 0005, `nigeria-compliance` skill). A payroll run can't be approved and a tax return can't be marked filed while a rule it uses is To verify, the same way the first night audit treats tax rates.
  - **The ledger** is double-entry, balanced per company and append-only (decision 0004). Closed business dates never change (decision 0036).
  - **Go-live data:** every brick that holds master data or balances ships its go-live import on the Stage 1 data import framework.
  - Settings, filters and reports inside a brick are fine; extra bricks and features are not.
- **Left out (owner, 7 Dec 2026):** FX revaluation, intercompany entries, and recipes and food cost. Do not plan or build them. Some things are out because of these three:
  - Stock isn't deducted by POS sales or minibar postings (that needs recipes). Food and beverage cost comes from issues to the kitchen and bar instead.
  - No stock transfers between hotels owned by different companies (that is intercompany).
  - No bills or bank accounts in foreign currency (that needs FX revaluation).

  Not in the pick, so also out: CIT, the development levy and other company tax computations; balance sheet and cash flow statements, and budgets (Stage 6); fixed asset registers (depreciation is a manual journal); paid-outs from a front desk cash drawer; OTA and agent commission tracking (⚑ 8); employee self-service; staff loans and salary advances; linking the power log's diesel deliveries to stock; and moving money from Vento (supplier and salary payments are recorded in Vento and paid at the bank, ⚑ 12).
- **Builds on Stages 0–4:**
  - **Night audit's day closes** (decision 0036, `day_closes` `schemaVersion` 1) and the dated, append-only rows behind them: folio postings with their tax lines, payments by method and shift, deposits, and city ledger invoices (decision 0035) and receipts. Day close v1 reads revenue from folio postings only, so POS bills paid at the outlet (Stage 3 brick 5) aren't in it. Brick 2 settles how the ledger gets them.
  - **Bank and payment matching:** company bank accounts, statement and terminal report import, and the matching queue (Stage 1 brick 11; it imports credits only today). Terminal and Paystack settlements are already set aside automatically with their totals.
  - **Invoicing and tax setup:** the `EInvoiceProvider` interface and the invoice's write-once e-invoice columns (decision 0035); dated tax rates with To verify (Stage 1 brick 3); FX rates.
  - **Controls and reports:** approvals and the inbox (decision 0027); exceptions and the owner's daily report; the report viewer with Tax summary and City ledger ageing (brick 15).
  - **Tools and providers:** the data import framework (brick 17); shared devices with PIN sign-in and the outbox (decisions 0022, 0009); Resend for email (decision 0039).
  - **Records from earlier stages:** the power log's generators (Stage 2 brick 12); travel agents (Stage 4 brick 10).
  - **Roles:** `storekeeper` and `hr` exist with no actions yet. The matrix's only Stage 5 row is "Approve payroll run".

| # | Brick | Afterwards a hotel can… | Designs | Plan notes | Lead |
|---|---|---|---|---|---|
| 1 | Chart of accounts, opening balances and journals | give each company a ledger: Vento's hotel chart of accounts, which its accountant can rename and extend; departments, charge codes, taxes, payment methods, bank accounts and terminals mapped to accounts; opening balances from the old system's trial balance; manual journals approved by a second person; and months that finance locks | #15 Ledger and journals (`Journals`); chart of accounts and period close: pattern | ⚑ 1, ⚑ 2. Everything is per company (entity). **Account:** number, name, type (asset, liability, equity, income or expense), optional USALI department, archived (never deleted). **Journal:** numbered per company (`JE-KH-26-11-0001`, as in the design), with a date, a source and lines (account, optional hotel, department, debit or credit); a database check keeps it balanced. Posted journals are append-only, and a correction is a reversing journal. **Month:** `open → locked`; only the owner reopens a month, with a reason. **Opening balances:** new import kind `ledger_opening_balances` (one company, as of its go-live, must balance); the city ledger, deposits and stock totals must agree with their control accounts. Trial balance per company and month in the report viewer. New rows `ledger.setup`, `journal.post` and `period.lock` | finance |
| 2 | The ledger posts itself | see each hotel's day land in its company's ledger after night audit with nothing typed: revenue by department; service charge, VAT and consumption tax payable; payments into cash, bank, terminal and Paystack clearing; deposits; city ledger settlements and receipts. Then read a trial balance and a P&L by hotel and department for any month | #15 `Journals` (lines "created by night audit"); P&L on #35 report viewer | ⚑ 3, ⚑ 4. **One journal per hotel per business date,** built by a job after night audit rolls the date. It is built from the day close and that date's rows, so it balances by construction. It is idempotent per hotel and date. **Backfill:** when `finance` is first switched on, every date since the company's go-live is posted. **Suspense:** a line with no mapped account goes to Suspense, and the Ledger page says "₦84,000.00 in suspense · map 2 charge codes". **POS bills paid at the outlet:** this brick either reads them from their payments or adds them to a day close `schemaVersion` 2, and must say which. **Corrections:** post-audit corrections land on the current date, as on folios. **Reports:** Trial balance, P&L (hotel and USALI department, month and year to date) and account detail. Golden-thread hops 8–10's ledger lines pass | finance |
| 3 | Allocation and credit notes | apply a company's payment to the invoices its remittance names, record the WHT it deducted, and correct a past invoice with a numbered credit note that finance approves | #45 Invoices and credit notes (`ARAP`, `ARM`); #15 City ledger (`CityLedger`, Allocate); #21 A4 invoice | **Allocation:** stored allocations replace oldest-first at read time. A receipt is applied to named invoices in the Allocate panel, and what's left shows as **Unallocated** on the account. Receipts made before this brick are frozen as oldest-first allocations when the migration runs. **WHT deducted on an invoice:** the amount and the company's WHT credit note number, or **Awaited**; posts Dr WHT receivable, Cr city ledger. **Credit note:** against one invoice, for part or all of it. It has its own gapless number per company (`KHL-CN-000001`), its tax lines reversed in proportion, and is frozen with a content hash like an invoice. Drafted with a reason, approved by someone else (⚑ 9), and every credit note is an exception `credit_note`. Ledger: Dr revenue and tax payables, Cr city ledger. This ends "later corrections wait for credit notes" (decision 0035). Travel agents ⚑ 7 | payments |
| 4 | Statements and reminders | email each corporate account its monthly statement and polite reminders before and after an invoice is due, with a log of what went and whether it arrived | #15 City ledger (Send statements); #43 message log pattern | Sent through Resend (decision 0039), PDF attached, to the account's billing email. **Fixed schedule, no editor:** statement on the 1st of the month; a reminder per invoice 3 days before it's due, on the due date, and 7 and 30 days past terms, each once. **On/off:** **Send reminders** per account (on by default) and per company (finance). **Send now** on the account page. Delivered or failed comes back from Resend's webhook. The text is fixed, in the company's name with how to pay, and never lists a guest's extras. Needs `finance` | backend |
| 5 | NRS e-invoicing | send every invoice and credit note to NRS through an accredited provider, and print the IRN and QR code NRS returns | #21 A4 invoice (IRN and QR space); e-invoicing card on Settings › Companies: pattern | ⚑ 6. One real `EInvoiceProvider` adapter for the chosen provider, plus a `mock`. **Per company:** on or off, the start date, and encrypted credentials. **Submission:** after an invoice or credit note commits, a pg-boss job submits it, retries, and fills the e-invoice columns once. **Rejection:** shows on the document as "Not accepted by NRS · {reason}" and under Needs attention for finance; the fix is a credit note and a new invoice, never an edit. Nothing fiscal is shown until NRS returns it. Reprints carry the IRN and QR. Documents issued since the start date are submitted once when a company is connected. If NRS requires validation before an invoice may be issued, the call moves into issue and decision 0035 is superseded | backend |
| 6 | Suppliers, bills and expenses | keep suppliers once for the group; enter each hotel's supplier bills and petty cash expenses against accounts and departments; approve them within limits; deduct WHT; record payments; see what is owed and when | #45 Bills, expenses, payment run (`APMain`) | **Supplier:** name, TIN, RC number, bank account, WHT category and payee type; archived, never deleted. A changed supplier bank account is a `setup_changed` exception and emails the owners. **Bill:** supplier, company, hotel, the supplier's invoice number (unique per supplier), date, due date, lines (expense account and department), and input VAT where charged. `draft → approved → part paid → paid`, or `void` with a reason before any payment. Over the person's limit it needs approval (kind `bill`, ⚑ 10), and nobody approves their own. **Payment:** from a bank account or petty cash, with date, reference, and WHT withheld from the rule in force (To verify). **Petty cash:** one cash account per hotel, with a float, expenses with a receipt photo (private bucket), top-ups from the bank, and a count whose difference is an exception `petty_cash_variance`. Import `suppliers` with open bills as opening balances. AP ageing report | finance |
| 7 | Bank reconciliation | reconcile each bank account to its statement month by month: import money out as well as money in, match bill and salary payments, post bank charges and card fees, and sign off a reconciliation that shows the ledger balance, the statement balance and every item between them | #15 `Reconciliation` and #34 matching layout; reconciliation statement on #35 | **Import and matching:** extends brick 11's import with debits and each statement's closing balance, and extends its matching queue rather than adding a second one. Debits match bill payments, payroll payments and petty cash top-ups by amount, date and reference. A bank charge or stamp duty line posts to its expense account from the line (a person picks the account). The fees inside terminal and Paystack settlements post to card fees. **Reconciliation:** per account per month, statement closing balance − money in not yet on the statement + money out not yet on the statement = ledger balance. **Sign off:** `bank.reconcile`, only with no difference; locked once signed. **Unexplained debit:** money out of the bank with no record in Vento after the hotel's flag-after days is an exception `bank_debit_unexplained` | payments |
| 8 | Tax returns and remittances | see each company's VAT for a month (output less input), each state's consumption tax and the WHT deducted and suffered; mark returns filed and paid with the receipt; have the payment post to the ledger | #15 Tax summary (`TaxSummary`); tax remittances: pattern | **Returns:** the existing Tax summary becomes a monthly return per company (VAT) and per company and state (consumption tax), read from the ledger and the stored tax lines, never recomputed. WHT payable comes from brick 6, by authority (To verify). WHT receivable still awaiting credit notes comes from brick 3. **Remittance:** tax, authority, period, amount, date paid, bank account and the receipt number and file. Posts Dr tax payable, Cr bank, and is matched in brick 7. Due dates are data (To verify). Brick 13 adds PAYE per state and pension, NHF, NSITF and ITF to this page. Nothing is filed with NRS or a state from Vento | finance |
| 9 | Stores, items and stock counts | set up each hotel's stores and the group's items (units, par and reorder levels), load opening stock, and count a store on a phone, with the difference approved above a limit | #14 Stores and requisitions (`Stores`), Stock count and transfers (`StockCount`) | **Stores:** per hotel, of the kinds in DOMAIN (main, kitchen, bar, housekeeping, engineering, fuel). **Items:** group-wide: name, category, purchase unit, issue unit and conversion, account. **Per store:** par level, reorder level, quantity on hand and average cost (average cost only, per PRODUCT). **Movements:** append-only, each with quantity, unit cost and value. **Count:** blind (the counter never sees the expected quantity, as with cash) and needs a connection. A difference above the hotel's threshold needs approval (kind `stock_count`, ⚑ 10). The adjustment posts to stock variance and is the `stock_variance` exception DOMAIN already lists. Items below their reorder level show on the store page; no automatic purchase order. Import `stock_items` with opening quantities and costs. Stock & variance report (already in the catalogue) | backend |
| 10 | Purchase orders and receiving | raise a purchase order, approve it within limits, receive it at the gate on a phone against the order with a photo of the delivery note, and have stock, average cost and the supplier's bill follow | #14 Purchase order and receiving; #44 Receive at the gate (`Receiving`, `ReceivingBefore`, `ReceivingAfter`) | **Purchase order:** statuses from DOMAIN, `draft → approved → sent → partially_received → received → closed`. Over the raiser's limit it needs approval (kind `purchase_order`, ⚑ 10), and nobody approves their own. Emailed to the supplier as a PDF or printed. **Receiving:** quantity per line and a photo of the delivery note (private bucket); needs a connection. Receiving more than ordered needs a reason and is an exception `received_over_order`. Receipt raises stock and average cost: Dr inventory, Cr goods received not invoiced. **Bill:** entered against the order and receipt (brick 6). A bill above what was received at the ordered price is an exception `bill_over_order` and needs the bill approver. Diesel is an item of the fuel store bought this way. Golden-thread hop 6 is restated without recipes | frontend |
| 11 | Requisitions and transfers | let a department ask its store for items, have the storekeeper issue them, and move stock between stores and between hotels of the same company | #14 Stores and requisitions, Stock count and transfers | **Requisition:** `draft → submitted → approved → issued` (DOMAIN). Raised by heads of department, approved by the GM (the F&B manager for kitchen and bar), and issued by the storekeeper, never by the requester; part issues allowed. **Issue:** Dr department cost, Cr inventory. Kitchen and bar issues are F&B cost of sales, which gives the P&L a food and beverage cost while recipes are out. **Transfers:** store to store in a hotel, or to a hotel of the same company: sent, then received with quantities; a shortfall is an exception `transfer_short`. A transfer to another company is refused ("Transfers between companies aren't in Vento yet") | backend |
| 12 | Employees | keep every employee once, under their company: hotels, department, job, start date, pay components, bank account, PFA and pension number, tax ID and state of residence, NHF number, or casual on a daily rate; import them at go-live with this year's pay and tax to date | #16 Employees (`Employees`); employee profile: pattern | ⚑ 11. **Employees and members:** an employee isn't a member, since most staff never sign in; an employee can optionally be linked to a member. **Who sees pay:** pay and bank details only with `employee.pay_view` (HR, finance, owner); masked for everyone else. BVN is never stored. **Status** `active → left` (date, reason); archived, never deleted. **Pay components:** with taxable and pensionable flags. **Statutory pay rules** (PAYE bands and reliefs, pension, NHF, NSITF, ITF): dated, per state where relevant, seeded To verify on Settings › Payroll (`payroll.setup`). **Audit:** pay and bank changes are audited, masked. A bank account change on an active employee is an exception `employee_bank_changed`, the classic payroll leak. Import `employees` with year-to-date gross, PAYE and pension, so PAYE is right mid-year | backend |
| 13 | Payroll run and payslips | run each company's monthly payroll (gross, PAYE by state of residence, pension, NHF, NSITF, ITF and other deductions, net), review it, have it approved by finance or the owner (not the preparer), export the bank schedule and remittance schedules, mark it paid and send payslips | #16 Payroll run review (`PayrollRun`), Payslip A4 (`Payslip`); #29 approvals inbox | `draft → reviewed → approved → paid`, per company and month. **Locking:** approved runs are locked, and corrections go to the next run. Each deduction line names its rule version and rate. Approval is refused while a rule in force is To verify. **Review:** shows what changed since last month (joiners, leavers, pay changes); this is the ghost-worker check. **Exports:** a bank schedule file (⚑ 12) and remittance schedules (PAYE per state, pension per PFA, NHF, NSITF, ITF), listed on brick 8's Remittances. **Payslips:** A4 PDF, emailed through Resend where the employee has an email, else printed. **Ledger:** Dr salaries by hotel and department and employer costs; Cr PAYE, pension, NHF, NSITF, ITF and net pay payable; paid: Dr net pay payable, Cr bank | finance |
| 14 | Rosters and attendance | plan each department's week of shifts, let staff clock in and out with a PIN on the hotel's shared device (offline too), and see who is late, absent or on duty, with corrections made with a reason | #16 Roster (`Roster`); #44 Clock in with PIN, Clock in offline, Attendance from clock-ins (`Attendance*`) | **Shifts:** per hotel (Morning, Afternoon, Night with times, a setting). **Roster:** per department per week, drafted by the head of department or HR, then published; changes after publishing are audited. **Clock in and out:** on a registered device of the hotel with the employee's clock-in PIN (⚑ 11), through the outbox with the device's time, held to the room-check limits, idempotent. **Attendance:** on time, late (after a 15-minute grace, a setting), absent, or not rostered. **Corrections:** by HR or the GM with a reason, never their own; an exception `attendance_corrected`. Days worked feed brick 15. Night audit's roster check stays out **Switch:** behind **Rosters & attendance** (off by default; this brick adds it). | frontend |
| 15 | Service charge sharing and casual staff | share each hotel's service charge collected in the month among eligible staff, and pay casual staff for the days they worked, both inside the payroll run | #16 `PayrollRun` (service charge line; partial) | ⚑ 13. **Pool:** per hotel per month, the service charge payable posted to the ledger that month (so corrections count), less a retained % (per hotel, default 0%). **Share:** points × days worked (from attendance, or typed in the run where attendance isn't used), per eligible employee. It is the "service charge share" pay component, taxable per configuration (To verify). Ledger: Dr service charge payable, Cr salaries payable. **Casual staff:** daily rate × days worked, in the same run states. Days worked are typed in the run when **Rosters & attendance** is off. PAYE applies; pension and the rest follow each person's engagement terms (`nigeria-compliance` skill). Golden-thread hop 11's ₦47,393.88 passes | finance |
| 16 | Leave | give employees yearly entitlements (annual, sick, maternity, paternity, compassionate, unpaid), record and approve leave, show it on the roster, and pass unpaid days to payroll | leave request and approval: pattern; #16 `Roster` | **Entitlements:** company defaults per leave type, with statutory minimums as dated rules To verify (Labour Act). **Requests:** entered by the head of department or HR for the employee (no self-service, ⚑ 11), approved by HR or the GM, never by the person who entered it. **Effects:** approved leave blocks rostering on those days; unpaid days become a named line in the next run. Opening balances come with the employee import. Leave balance report **Switch:** behind **Rosters & attendance**, like brick 14. | backend |

**Order notes.**
- **Ledger first (1, 2):** every later finance brick posts to it. Brick 1 alone lets an accountant load opening balances and post journals; brick 2 makes the ledger fill itself.
- **Collections next (3, 4, 5):** corporate receivables are the biggest balance a Nigerian hotel carries. Brick 5 comes after 3 because credit notes must be e-invoiced too. If a pilot company is already under an NRS deadline, brick 5 can move up to follow brick 1.
- **Bills, bank and tax (6, 7, 8):** bank reconciliation needs bill payments to match money out against. Tax needs WHT from bills (6) and from credit notes (3).
- **Inventory (9, 10, 11):** independent of 3–8, except that receiving creates bills (6). Bricks 9–11 can swap with 6–8 if a pilot cares more about stores.
- **HR (12 to 16):** payroll (13) comes right after employees, because paying salaried staff doesn't need rosters. Attendance (14) comes before service charge and casual staff (15), which use days worked. Leave (16) is the smallest value. **Own switch (owner, 15 Dec 2026):** rosters, attendance and leave (14, 16) sit behind a second switch, **Rosters & attendance**, off by default, so a small hotel can run Employees and payroll alone under `hr_payroll`; brick 14 adds the switch, and brick 15 lets days worked be typed in the run when it's off.
- **If the owner has to cut again,** the first to go are 16, then 4, then 14 (days worked are typed in the run instead).

**Stage 5 is done when** the golden thread's Stage 5 hops pass on the demo seed:
- **Hop 6, restated:** without recipes, tilapia in the kitchen store falls below its reorder level from issues and a count. A requisition, then a purchase order to the fish supplier, is approved and received at the gate with a photo. Stock and average cost update, and the bill follows. The test `6 · recipe deducts stock…` is renamed to match.
- **Hop 8:** the 25 Nov journal for Kora Victoria Island, posted to Kora Hospitality Ltd, balances and holds the hop's lines.
- **Hop 9:** settlement Dr city ledger, Cr guest ledger ₦540,000.00.
- **Hop 10:** Acme's ₦2,260,000.00 is allocated to the 12 Oct balance and KHL-000120 as the remittance names them, and KHL-000120 reads Paid.
- **Hop 11:** November's Victoria Island service charge pool includes the stay's ₦47,393.88 and reaches the payroll run.

Also:
- The trial balance balances for each Kora company for November.
- The November VAT return for Kora Hospitality Ltd equals its output VAT lines less input VAT.
- Zenith ••••4471 reconciles for November.
- Kora Hospitality Ltd's November payroll is approved by Kunle (prepared by HR) with payslips.
- A blind stock count posts its difference.
- A clock-in made offline syncs once.
- A mock NRS provider returns an IRN that prints on the invoice.

`docs/journeys/` gets one short walkthrough of Kunle closing November (ledger, allocation, bank, VAT, payroll), and the golden thread's hops 6, 8–11 and its Stage table are updated as the bricks land.

## Controls this stage adds
New permission rows for `docs/DOMAIN.md`, as seed defaults. Owner and group admin hold every row. Every row needs a personal sign-in unless it says otherwise.
- **Ledger and journals:**
  - `ledger.view` (finance; the GM for the P&L of their own hotels only).
  - `ledger.setup` (chart and mapping: finance).
  - `journal.post` (finance; approved by another finance member or the owner, kind `manual_journal`).
  - `period.lock` (finance locks; only the owner reopens, with a reason).
- **City ledger:**
  - Allocation and WHT deducted use the existing `city_ledger.receive`.
  - `city_ledger.credit_note`: drafted by the GM or finance, approved by finance or the owner who didn't draft it, kind `credit_note`.
  - Reminders on or off: `corporate.credit`.
  - E-invoicing setup: `finance.setup`.
- **Suppliers, bills and expenses:**
  - `supplier.manage` (finance, GM; also `storekeeper`).
  - `bill.enter` (finance, GM; also `storekeeper` against a receipt).
  - `bill.approve` with limits: GM ≤ ₦500,000, finance ≤ ₦5,000,000, owner any.
  - `bill.pay` (finance).
  - `petty_cash.spend` (GM, finance; also the person who holds the float).
- **Bank and tax:**
  - `bank.reconcile` (finance).
  - `tax.remit` (finance).
- **Stores and purchasing:**
  - `stock.setup` (GM, F&B manager; also `storekeeper`).
  - `stock.count` (F&B manager; also `storekeeper`, `housekeeping_supervisor`); a difference over the hotel's threshold needs the GM or finance.
  - `purchase_order.raise` (F&B manager, GM; also `storekeeper`).
  - `purchase_order.approve` with the same limits as bills.
  - `goods.receive` (also `storekeeper`; a PIN session on the gate phone).
  - `requisition.raise` (F&B manager, GM; also `housekeeping_supervisor`, `maintenance`).
  - `requisition.approve` (GM; F&B manager for kitchen and bar).
  - `stock.issue` and `stock.transfer` (also `storekeeper`).
- **HR and payroll:**
  - `employee.manage` and `employee.pay_view` (also `hr`; finance views pay).
  - `payroll.setup` (finance).
  - `payroll.prepare` (also `hr`; finance).
  - "Approve payroll run" stays finance and owner, never the preparer.
  - `payroll.pay` (finance).
  - `roster.manage` (GM, F&B manager; also `hr`, `housekeeping_supervisor`).
  - `attendance.correct` (GM; also `hr`).
  - `leave.manage` (heads of department enter, HR or the GM approve).
  - Clocking in needs no permission: an employee's clock-in PIN on a registered device.

**New approval kinds:** `manual_journal`, `credit_note`, `bill`, `purchase_order`, `stock_count`. Nobody approves their own, and limits are re-checked when used (decision 0027).

**New exceptions for the owner's daily report:** `manual_journal`, `period_reopened`, `credit_note`, `petty_cash_variance`, `bank_debit_unexplained`, `received_over_order`, `bill_over_order`, `transfer_short`, `employee_bank_changed` and `attendance_corrected`. Supplier bank changes are `setup_changed`. `stock_variance` already exists.

**Reports:** the catalogue grows only by reports inside these bricks:
- Trial balance and P&L (brick 2)
- AP ageing (brick 6)
- Bank reconciliation (brick 7)
- VAT, consumption tax and WHT returns, extending the Tax report (brick 8)
- Payroll summary and remittance schedules (brick 13)
- Attendance (brick 14)
- Leave balances (brick 16)

City ledger ageing gains Unallocated (brick 3), and Stock & variance comes with brick 9.

**Doc changes this plan needs once approved:**
- `docs/PRODUCT.md`: Stage 5 row reads "City ledger allocation, credit notes, reminders and NRS e-invoicing, ledger per entity with trial balance and P&L, bank reconciliation, tax returns and remittances, supplier bills and expenses, stores, purchasing, requisitions and transfers, employees, payroll, service charge and casual staff, rosters, attendance and leave ([plan](specs/stage-5-plan.md)); FX revaluation, intercompany and recipes later". Recipes move out of the Stage 5 scope.
- `docs/DOMAIN.md`: the rows above, plus new terms and statuses added with each brick (ledger account, journal, month, allocation, credit note, WHT deducted, reminder, e-invoice status, supplier bill, petty cash, bank reconciliation, remittance, stock movement, goods receipt, transfer, pay rule, payroll run states, service charge pool, clock-in PIN, attendance, leave). The Open questions get ⚑ 5's and ⚑ 6's checks.

## ⚑ Owner decisions
*Decided (owner, 13 Dec 2026):* all as recommended. ⚑ 5's values stay To verify until the pilot's accountant records each source; ⚑ 6's provider is chosen from NRS's directory before brick 5's spec.

1. **Chart of accounts (blocks brick 1).** Each group's accountant has their own chart, often from Sage, QuickBooks or Excel. *Recommended:* Vento seeds a short hotel chart per company, about 60 accounts, numbered by type and following USALI departments. The accountant renames, adds and archives accounts, and maps each charge code, tax, payment method, bank account and terminal once. Opening balances come in as the old system's trial balance on our template. No import of another chart's structure until a pilot sends one.
2. **Manual journals and month lock (brick 1).** The pick names "postings from folios, POS and night audit; trial balance; P&L", not manual journals. But depreciation, accruals and loan entries have nowhere else to go, and without them the trial balance is never complete. *Recommended:* keep both inside brick 1, kept small. Every manual journal needs a second person (finance or the owner) and is on the owner's report. Finance locks a month after review, and only the owner reopens one, with a reason (an exception). No recurring journals, no budgets, no year-end close wizard.
3. **Back-office dates, and where company exceptions show (bricks 1, 6, 13).** Bills, payroll and bank lines belong to a company, not a hotel, so they have no business date (golden thread, open question). *Recommended:*
   - Hotel events keep the hotel's business date.
   - Company documents (journals, bills, payments, payroll, remittances) carry their own document date, which must fall in an open month.
   - Exceptions with a hotel go on that hotel's report.
   - Company-only exceptions (a manual journal, a supplier or employee bank change) go in a short "Kora Hospitality Ltd" section of the next owner's report. It goes only to readers who can see every hotel of the company, once per reader.
4. **When the ledger posts, and who sees the P&L (brick 2).** The golden thread says the date moves only after the journal balances. *Recommended:*
   - Post from a job right after the roll, not inside it, so a missing account mapping never stops a hotel's night audit.
   - The journal always balances because the day close already reconciles, and unmapped lines go to Suspense, shown to finance.
   - GMs see the P&L of their own hotels; the trial balance, journals and other companies stay with finance and the owner. Hop 8's "Protected by" line changes to say so.
5. **Statutory values to confirm (block brick 8's first filed return and brick 13's first approved run; for finance or legal, not the owner).** Checked on 13 Dec 2026 as far as public sources allow; none is settled until an accountant records the source. The values below are seeded To verify.
   - **Nigeria Tax Act 2025:** in force from 1 Jan 2026, so a 2026 payroll uses its bands, not the old PITA ones.
   - **PAYE:** reported bands are 0% on the first ₦800,000 of taxable income, then 15%, 18%, 21%, 23% and 25% above ₦50m. The consolidated relief allowance is gone. Rent relief is 20% of rent, at most ₦500,000. Pension stays deductible. Whether NHF is still compulsory is reported both ways.
   - **VAT:** reported unchanged at 7.5%. Which hotel and food supplies are exempt or zero-rated needs checking.
   - **Lagos consumption tax:** 5% and still collected in 2026. Courts have disagreed on it alongside VAT, and the Act doesn't settle it.
   - **WHT:** Deduction of Tax at Source (Withholding) Regulations 2024, effective 1 Jan 2025. Rates per payment type, the higher rate for payees without a TIN, and whether WHT applies to hotel bills paid by companies and to commissions are not confirmed.
   - **Other payroll levies:** pension 8% employee and 10% employer, NHF 2.5% of basic, NSITF 1% and ITF 1% with its threshold. These come from other acts; seed defaults only.
   - **Due dates and statutory leave minimums:** not confirmed.

   *Recommended:* the owner asks the pilot's accountant to confirm each value and record its source before brick 8's first filed return and brick 13's first approved run.
6. **NRS e-invoicing: provider and scope (blocks brick 5).** NRS's Merchant Buyer Solution takes invoices through accredited System Integrators (SIs) and Access Point Providers (APPs). Large taxpayers (₦5bn turnover and up) had to be live by 31 Jul 2026. Medium taxpayers (₦1–5bn) are reported as phased in from July 2026, and smaller ones from January 2027 (one source; to verify against NRS's notice). *Recommended:*
   - Connect through one accredited provider that is both SI and APP, behind `EInvoiceProvider`, chosen for a public API sandbox, per-invoice pricing that suits small companies, and credit note support.
   - Don't integrate with NRS directly: Vento would need its own accreditation and security audit, for no gain to a hotel.
   - Check the shortlist against NRS's published directory before the spec, then record the choice in a decision.
   - The pilot's accountant confirms which Kora companies are in scope, from when, and whether an invoice must be validated before it's issued. If it must, decision 0035 is superseded.
7. **Travel agents on the city ledger (Stage 4 deferral).** Brick 10 left out the agent's "optional city ledger account". *Recommended:* fold a small piece into brick 3 and don't build an agent ledger:
   - A travel agent can be linked to a corporate account it pays through (Settings: "Bills to corporate account").
   - Booking for that agent sets the stay's bill-to to that account, so credit limits, invoices, allocation, credit notes, reminders and e-invoicing all work unchanged.
   - Agents with no link pay as guests do.
   - Agent logins and netting commission off the invoice stay out.
8. **Commission for OTAs and travel agents (Stage 4 deferral).** *Recommended:* stays out as a feature, with no commission report or accrual. The OTA's monthly commission invoice and an agent's commission invoice are entered as supplier bills (brick 6) against a "Commission" expense account, with WHT where it applies (⚑ 5). The P&L then shows commission cost by hotel. The commission % on the reservation stays "for your records". If a pilot wants commission per booking checked against the OTA's invoice, that is a new request.
9. **Credit notes: who and how far (brick 3).** *Recommended:*
   - A GM or finance drafts, with a reason; finance or the owner approves, never the drafter; no amount limit. Every credit note is a credit against an invoice, so it needs a second person at any size.
   - A credit note can't exceed the invoice's open amount plus what was already paid on it, and can't be raised on a voided invoice.
   - Every one is on the owner's report.
10. **Limits for bills, purchase orders and stock counts (bricks 6, 9, 10).** The matrix has no procurement rows (golden thread, open question). *Recommended seed defaults, owner-editable as all limits are:*
    - Bills and purchase orders: GM up to ₦500,000, finance up to ₦5,000,000, owner any; a storekeeper or F&B manager raises but always needs a GM or above.
    - A stock count difference over ₦50,000 needs the GM or finance.
    - Nobody approves their own; every approval names who and why.
11. **Staff who never sign in (bricks 12, 14, 16).** Cleaners, security and kitchen porters aren't members. *Recommended:*
    - HR gives each employee a 4-digit **clock-in PIN** that works only on the hotel's registered devices, only to clock in and out, with the same lockout as sign-in PINs. It opens nothing else.
    - Leave is entered by the head of department or HR for them.
    - No photo at clock-in and no employee app in Stage 5. If buddy clocking shows up in the attendance corrections, add a photo later.
12. **Paying salaries and suppliers (bricks 6, 13).** *Recommended:* Vento records payments and never moves money. Payroll exports a bank schedule (Excel, one generic layout with account number, bank and amount) for upload to the company's bank. The bank statement then confirms each payment in brick 7. Paying through Paystack Transfers or a bank API waits until a pilot asks, because it would need a second approval path and our own money controls.
13. **How the service charge is shared (brick 15).** Golden-thread hop 11 left the basis open. *Recommended:*
    - Points × days worked per eligible employee: equal shares when everyone has 1 point, and grades when HR gives supervisors more.
    - The pool is the month's service charge in the ledger, less an optional retained % per hotel (default 0%) for breakages.
    - The share is a taxable pay component unless the accountant confirms otherwise (⚑ 5).

**Demo-world items to settle in the bricks that seed them:**
- **Brick 1:** the hotel chart for each of Kora Hospitality Ltd, Kora Hotels Abuja Ltd and Kora PH Ltd, mapped; opening balances as of each company's go-live; one manual journal ("Accrue November security contract ₦3,250,000.00") waiting for Adaeze's approval; November open, October locked.
- **Brick 2:** journals posted for every closed date since go-live, with one charge code left unmapped so Suspense shows.
- **Brick 3:** Acme's 15 Dec ₦2,260,000.00 receipt allocated per hop 10; Halden Oil Services short-paid by WHT with the credit note **Awaited**; one credit note in draft for Kunle's approval (the design's ₦73,500.00 rate correction).
- **Brick 4:** reminders on for Acme; one sent and delivered, one failed.
- **Brick 5:** the `mock` provider connected for Kora Hospitality Ltd, with one invoice accepted (mock IRN, marked as mock) and one rejected.
- **Brick 6:** suppliers Bariga Fresh Fish Ltd and Mainland Diesel Supply Ltd (fictitious), with three bills (one paid with WHT, one waiting for approval, one overdue); Victoria Island petty cash with a ₦100,000.00 float.
- **Brick 7:** November statement for Zenith ••••4471 with debits, a bank charge and one unexplained debit.
- **Brick 8:** November VAT and Lagos consumption tax returns for Kora Hospitality Ltd, VAT marked paid.
- **Brick 9:** stores at Victoria Island (main, kitchen, bar, housekeeping, fuel) with about 30 items; tilapia near its reorder level.
- **Brick 10:** one purchase order to Bariga Fresh Fish approved and part received.
- **Brick 11:** a kitchen requisition issued, and a transfer from Victoria Island to Kora Ikeja (same company).
- **Brick 12:** about 25 employees at Victoria Island, including the walkthrough's staff (Chiamaka, Blessing, Emeka, Halima…), three casuals, and two cleaners who never sign in.
- **Brick 13:** the November run, prepared by HR and approved by Kunle.
- **Brick 14:** a published roster for the week of 23 Nov; one late clock-in and one correction.
- **Brick 15:** November's pool with the hop 11 figure.
- **Brick 16:** one annual leave approved and one unpaid day.
- **People:** two new people, a **storekeeper** at Kora Victoria Island and an **HR** member for the group (names settled in brick 9 and brick 12), which closes the golden thread's "no storekeeper or HR member" gap. Kunle (finance) and Adaeze (owner) approve; Tunde (GM) approves bills, purchase orders and requisitions within his limits. Mock providers and test keys keep everything runnable on `pnpm dev` with no outside account.

**Sources checked (13 Dec 2026), for the accountant:**
- [Nigeria Tax Act 2025, gazette (LIRS copy)](https://www.lirs.gov.ng/assets/docs/Gazette%20-%20NIGERIA%20TAX%20ACT,%202025.pdf)
- [PAYE under the NTA 2025 (Safeguard Global)](https://www.safeguardglobal.com/resources/blog/nigeria-tax-act-2025/)
- [Rent relief (Bettapay)](https://bettapay.ng/guides/rent-relief-nigeria)
- [Lagos consumption tax and VAT (Mondaq)](https://www.mondaq.com/nigeria/tax-authorities/1646430/understanding-the-hotel-occupancy-and-restaurant-consumption-tax-law-of-lagos-state)
- [Lagos consumption tax and VAT (BusinessDay)](https://businessday.ng/news/article/lagos-diners-hit-by-double-taxation-confusion-over-vat-consumption-tax-charges/)
- [WHT Regulations 2024 (KPMG)](https://kpmg.com/ng/en/insights/2024/07/the-federal-ministry-of-finance-issues-the-deduction-of-tax-at-source-withholding-regulations-20241.html)
- [NRS e-invoicing deadline (Nairametrics, Jul 2026)](http://nairametrics.com/2026/07/19/nrs-sets-july-31-deadline-for-large-taxpayers-e-invoicing-adoption/)
- [NITDA e-invoicing guideline](https://nitda.gov.ng/wp-content/uploads/2026/03/NATIONAL-REGULATORY-GUIDELINE-FOR-ELECTRONIC-INVOICING-IN-NIGERIA-2025-Updated.pdf)
- [Accredited providers, e.g. Duplo (TechCabal)](https://techcabal.com/2026/03/16/duplo-secures-nrs-licence/)

Most of these are secondary sources; the gazette and NRS's own notices are what count.
