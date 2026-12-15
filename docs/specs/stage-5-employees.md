# Employees

- **Status:** approved (15 Dec 2026, Stage 5 plan row 12 with ⚑ 11). Where the build differs, see "As built" at the end.
- **Stage:** 5 (brick 12 of `stage-5-plan.md`; nothing here depends on brick 5, NRS e-invoicing, which is shelved)
- **Module:** HR & Payroll
- **Walkthroughs:** new `docs/journeys/employees.md`: Yetunde (HR) adds a cleaner who never signs in, imports Victoria Island's staff at go-live, and changes Peter's bank account; Adaeze sees the change on her morning report. Golden thread: the "no HR member" gap closes; hop 11 stays for bricks 13 and 15.
- **Screens:** #16 Employees (`Employees`); the employee profile follows the pattern of other record pages. Settings › Payroll for the statutory pay rules. Built as an **Employees** module in the sidebar, behind the `hr_payroll` switch (or the existing HR switch, whichever `features.ts` names).
- **Decisions:** 0040 (Stage 5 choices), 0021 (feature switches).

## Problem
Kora's staff list is a spreadsheet per hotel, bank details travel by WhatsApp, and nobody notices when an account number changes the week before pay day. Payroll (brick 13) needs each person once, with their pay, bank, pension and tax details, and this year's pay and tax so far.

## Persona and job
- **HR** (Yetunde Ogunleye, group, laptop): adds, edits and imports employees; marks leavers. Weekly, and heavily at go-live.
- **Finance** (Kunle): reads pay and bank details; checks the statutory pay rules on Settings › Payroll once a year.
- **Owner** (Adaeze): reads everything; sees bank changes on her morning report.

## Success looks like
- Every employee, member or not, is on one list per group, filterable by hotel, department and company, with the ones missing bank details flagged.
- A go-live import brings ~25 people in with their year-to-date pay and tax in one pass.
- No bank account changes on an active employee without the owner seeing it next morning.

## User flow
1. Employees (hotel switch: Kora Victoria Island): 25 people, name, job, department, hotel, started, status; filters Department, Company, Missing bank details (2). Headcount by hotel underneath.
2. **Add employee** (1 page): name, phone, company, hotels, department, job, start date, Salaried or Casual (daily rate); pay components; bank, account number and name; PFA and pension number; tax ID and state of residence; NHF number; optionally the member they sign in as. **Save** (3 clicks beyond typing).
3. Profile: details; Pay (masked unless `employee.pay_view`); **Change bank account** with a reason; **Mark as left** (date, reason); **Archive**.
4. Import (Data import › Employees): upload, preview with row errors, apply, undo within 24 hours.
5. Settings › Payroll: the statutory pay rules by kind, each dated, "To verify" until finance marks it checked.

## Acceptance criteria

### Main path
- **Employee:** belongs to one company (entity) and works at one or more of its hotels; staff number unique in the group (Vento suggests the next, e.g. `KHG-0026`); full name; phone; optional email (payslips, brick 13); department (DOMAIN departments); job title; start date; engagement `salaried` or `casual`; for casual a daily rate (money, above ₦0.00); state of residence (Nigerian states, for PAYE); tax ID; PFA and pension number (RSA PIN); NHF number; bank, account number (10 digits, NUBAN) and account name. All but name, phone, company, hotel, department, job, start date and engagement may be blank; blank bank details show as **Missing bank details**. BVN is never stored.
- **Pay components** (group-wide list, `payroll.setup`): name, taxable, pensionable; seeded Basic, Housing, Transport (all taxable; Basic, Housing and Transport pensionable, as the Pension Reform Act defines emoluments). A salaried employee has a monthly amount per component (money, above ₦0.00 when set); changes are dated (effective from) and kept, so brick 13 reads the amounts in force for a month.
- **Year to date:** per employee and tax year, gross, PAYE, employee pension and the months they cover, from the import or typed on the profile by HR (`employee.pay_view` and `employee.manage`). Brick 13 adds its runs on top.
- **Status:** `active → left` with a date (not before the start date) and a reason; a leaver can be archived. Never deleted. A leaver stays in history and reports.
- **Member link:** optional, one member per employee and one employee per member, same group. Most staff (cleaners, security, porters) have none (⚑ 11).
- **Statutory pay rules:** kinds PAYE bands, PAYE reliefs, pension (employee and employer rates), NHF, NSITF, ITF; each a dated version (effective from), per state where the law differs; status **To verify** until someone with `payroll.setup` marks it checked (who and when kept). Adding a new version keeps the old. Seeded from current law (Nigeria Tax Act 2025 bands in force from 1 Jan 2026, pension 8%/10%, NHF 2.5% of basic, NSITF 1%, ITF 1%; check the `nigeria-compliance` skill and current law) and all **To verify**. Brick 13 refuses approval while a rule in force is To verify; this brick only stores and shows them.

### Organization isolation
- Every new table has `organizationId` and composite FKs `(organization_id, …)`; another group's ids answer "not found", reads and mutations alike.

### Property scoping
- A member sees an employee when they have access to at least one of the employee's hotels; changing an employee needs access to all of them. The hotel switch filters the list. Pay components and statutory rules are group-wide.

### Permissions, limits and approvals
- `employee.manage` (`hr`; owner and group admin as every permission): add, edit, import, mark left, archive, link a member.
- `employee.pay_view` (`hr`, `finance`; owner and group admin): see pay components, year to date and bank account. Without it they show masked (account `••••4471`, amounts "Hidden") in the UI **and** the API never returns them.
- Reading Employees: `employee.manage` or `employee.pay_view`.
- `payroll.setup` (`finance`; owner and group admin): pay components and statutory rules.
- All need a personal sign-in (refused in a PIN session and on shared devices) and a connection. No approvals in this brick.

### Audit events
- `employee.created`, `employee.changed` (before/after, personal fields only), `employee.pay_changed` and `employee.bank_changed` (masked: last 4 digits and bank, with the reason for a bank change), `employee.left` (date, reason), `employee.archived`, `employee.member_linked`, `employee.ytd_set`, `pay_component.created/changed`, `payroll_rule.added`, `payroll_rule.verified`. No full account numbers, tax IDs or pension numbers in audit events or logs.

### Leakage exceptions
- `employee_bank_changed`: a bank account changed on an active employee (not at creation or by an import's first load). Owner's daily report: "Peter Eko · bank account changed to GTBank ••••2210 · by Yetunde · reason".

### Offline behaviour
- Needs a connection; "You're offline. Employees need a connection."

### Business date
- Not relevant: employees belong to a company (⚑ 3). Dates are calendar dates.

### Tax lines
- Not relevant (rules only stored here; brick 13 applies them).

### Foreign currency
- NGN only.

### Availability locking
- Not relevant. Two edits at once: the employee row is locked for the write; the second sees the first's result.

### Empty, error and edge cases
- No employees: "Add your first employee, or import your staff list." Duplicate staff number: "Staff number KHG-0012 is taken." A hotel not owned by the company: "Pick hotels of Kora Hospitality Ltd." Account number not 10 digits: "Account numbers are 10 digits." Left date before start: "Leaving date can't be before the start date." Linking a member already linked: "Chiamaka Eze is linked to another employee." Amounts that round to ₦0.00 are refused.

## Behind the scenes
- **Ledger:** none (brick 13).
- **Jobs:** none.
- **Import:** kind `employees` (staff number, name, phone, email, company, hotels, department, job, start date, engagement, daily rate, state, tax ID, PFA, pension number, NHF, bank, account number, account name, Basic, Housing, Transport, YTD gross, YTD PAYE, YTD pension, YTD months) with preview, row errors and undo within 24 hours, like the other kinds. A row whose staff number exists is skipped ("Already in Vento"). Applying needs `employee.manage` and `employee.pay_view`.
- **Notifications:** none beyond the owner's report.

## UI copy
**Employees**, **Add employee**, **Import**, **Change bank account**, **Mark as left**, **Archive**, "Missing bank details", "Salaried", "Casual · ₦… a day", "Hidden", "Year to date", "Left on …", "To verify", **Mark as checked**, **Add a new version**.

## Out of scope
- Payroll runs and payslips (13), clock-in PINs, rosters and attendance (14), service charge points (15), leave and probation (16), employee self-service, documents and photos, loans and advances, BVN.

## Tests
- Service: create, edit, leave, archive; pay components dated; masking (API returns no pay or bank fields without `employee.pay_view`); `employee_bank_changed` only for active employees and not on creation; member link uniqueness; statutory rules versions and verify; import with YTD, skip, undo, idempotent replay; property scoping (same-org other hotel, 404 on reads and mutations by id) and other organization (404); two edits racing with `Promise.all`; audit events with masked values.
- e2e (desktop and phone): Yetunde adds a cleaner and changes a bank account; a member without `employee.pay_view` sees masked pay.
- Accessibility lines for Employees, an employee, Add employee and Settings › Payroll, light and dark.

## Demo seed
- **Yetunde Ogunleye** (`yetunde@kora.example`, role `hr`, all hotels, PIN 5814), the group's HR member.
- About 25 employees at Kora Victoria Island under Kora Hospitality Ltd, imported at go-live with year to date to October: the walkthrough's staff linked to their members (Tunde, Chiamaka, Ibrahim, Blessing, Peter, Grace, Sani, Emeka, Halima, Femi, Musa), others who don't sign in, **three casuals** on daily rates, and **two cleaners who never sign in**. Two have missing bank details. Peter's bank account was changed by Yetunde with a reason, so `employee_bank_changed` shows on Adaeze's report.
- Pay components Basic, Housing, Transport; statutory rules seeded To verify.
- `apps/api/src/seed/employees-once.ts` does the same on an already-seeded database, idempotently.

## Open questions
None.

## As built
Built 15 Dec 2026 (migration 0084). Where the build differs from, or settles, the spec above:
- **Switch:** `hr_payroll` stays `released: false` like every earlier brick's module; the pages sit behind `FeatureGate` and the API behind `requireFeature('hr_payroll')`, so the Vento team switches it on per group (decision 0021; on locally with `VENTO_ALL_FEATURES`).
- **Menu:** the sidebar's **HR & payroll** entry is now **Employees** at `/employees`, shown to anyone with `employee.manage` or `employee.pay_view` (the GM no longer sees it by role). The HR role's Home tiles point to it until payroll and rosters arrive.
- **Departments** are DOMAIN's (the ledger's) departments: Rooms, Food, Beverage, Events, Laundry, Spa, Admin, Sales & marketing, Maintenance and the rest, so payroll posts salaries by department without a mapping.
- **Statutory numbers are pay details:** tax ID, PFA, pension and NHF numbers travel only to `employee.pay_view` and change only with it ("On file" otherwise). Adding an employee with any pay, bank or statutory field needs `employee.pay_view` too.
- **Bank and statutory numbers are encrypted at rest** (CLAUDE.md rule 14): the account number, tax ID, pension number and NHF number are sealed with the guest ID number key (`GUEST_DATA_KEY`, AES-256-GCM, decision 0031) in `*_cipher` columns, with `account_last4` in the clear for the list and the masked bank. They are opened only for `employee.pay_view` readers and to tell a real bank change from the same account. The PFA name is not sealed. Import rows keep the file's cells only until the undo window ends (`purgeImportFiles`). Bank and pay are masked in the API, audit events and logs (bank and last 4 digits; pay changes name the components and date, never the amounts).
- **Pay changes** can't start before the start date (`PAY_BEFORE_START`), and one from before today (Lagos calendar date: pay is monthly, not by a hotel's business date) needs a reason (`REASON_NEEDED`), kept on `employee.pay_changed` with `backdated: true`. **Year to date** takes the employee's version, moves it, and is refused on a leaver.
- **Member links:** `employees.member_id` and `payroll_rules.verified_by_member_id` reference `members(id)` (`restrict`); `members` has no `(organization_id, id)` key to make them composite, so the services check the group. Removing a member unlinks their employee (audited as `employee.member_linked`, reason "Removed from the group"); a member named on records that keep them (a verified pay rule) can't be removed (`HAS_HISTORY`, 409), as with other restricting records.
- **Basic, Housing and Transport** keep their names (`COMPONENT_FIXED`): the import fills those columns by name. Their taxable and pensionable flags can still change. `employee_pay` rows are never updated by the service; an import's undo deletes them with the employee.
- **Changing an employee** needs access to every one of their hotels (`ALL_HOTELS_NEEDED`, 403); another hotel's or another group's employee is "not found" (404) for reads and changes alike. A member of another group named in Signs in as reads "We couldn't find that member in your group." A leaver's record is read-only (`EMPLOYEE_NOT_ACTIVE`), so a bank change, and its exception, happens only on an active employee.
- **Pay components and pay rules** are written for a group the first time any employee or payroll screen needs them (Basic, Housing, Transport and `PAYROLL_RULE_DEFAULTS`, all To verify, audited as by Vento). Mark as checked records the source it was checked against. Version In force is the latest effective on or before today.
- **Import:** company empty is the import hotel's company; hotels empty is the import hotel; several hotels are separated by `;`. A casual row with Basic, Housing or Transport is a row error. A taken staff number names its employee only when they work at one of the importer's hotels (otherwise "Staff number KHG-0007 is taken."). The company and hotels are checked again when a row is written; a refusal is that row's conflict. Undo removes an employee whose version hasn't changed and who hasn't been linked to a member since (and their hotels, pay and year to date), and keeps anyone changed. The employees kind needs `employee.pay_view` as well as `employee.manage` (`alsoNeeds` on the kind); `hr` has `data.import`, and **Settings › Data import** is open with HR & payroll on even when the front desk is off.
- **Seed:** the 25 employees are written through the import's own writes (`insertEmployee`, `writeYtd`) rather than an import job; their year-to-date PAYE is worked out from the 2026 bands for plausible figures only. Peter's bank change is dated during the day the latest day close ended, so it is on Adaeze's latest report.
- **Screens:** Employees, Add employee and the employee are lazy-loaded pages; the profile also has **Edit details** (personal details and hotels) and **Signs in as**. Design departures are in `design/CHANGES.md`.
- **Not built:** a command-palette entry; documents and photos; leave, probation and rosters (later bricks).
