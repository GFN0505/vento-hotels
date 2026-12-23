# Employees (Stage 5 brick 12)

## Who, goal, device, stage
- **Who:** Yetunde Ogunleye (HR, the whole group), Kunle Ade (finance), Mrs Adaeze Okafor (owner).
- **Goal:** every person on the payroll is in Vento once, member or not, with their pay, bank, pension and tax details and this year's pay and tax so far, ready for payroll (brick 13); and no bank account changes the week before pay day without the owner seeing it next morning.
- **Device:** Yetunde on the HR office laptop; Kunle on the finance office PC; Adaeze on her phone.
- **Stage:** 5, brick 12 (`specs/stage-5-employees.md`).
- **Screens:** #16 Employees, Add employee, the employee; Settings › Data import (Employees); Settings › Payroll; #20 the owner's daily report.
- **Demo seed:** 25 employees of Kora Hospitality Ltd at Kora Victoria Island (KHG-0001 to KHG-0025), loaded at go-live with this year's pay and tax to October. The walkthrough's staff (Tunde, Chiamaka, Ibrahim, Blessing, Peter, Grace, Sani, Emeka, Halima, Femi, Musa) are linked to their members; three are casuals on daily rates, two of them the cleaners Mary Okon and Hauwa Sani, who never sign in; Joy Effiong and Danjuma Audu haven't given their bank details. Yesterday Yetunde changed Peter Eko's account to GTBank ••••2210. Pay components Basic, Housing and Transport; every statutory rule To verify. All made up.

## The walkthrough

1. **Yetunde opens Employees.**
   - *Does:* **Employees** in the menu, hotel switch on Kora Victoria Island.
   - *Sees:* 25 people with their job and department, hotel, start date and status; **Missing bank details 2**; **Headcount by hotel** underneath (Kora Victoria Island 25). Filters Department, Company and Show (Active, Left, Archived); a search by name, staff number, job or phone.
   - *Record:* nothing; `employees.list` reads only employees at a hotel she works at.
   - *If wrong:* offline, "You're offline. Employees need a connection." A member without `employee.manage` or `employee.pay_view` sees "Only HR, finance and the owner see employees."

2. **She adds a cleaner who never signs in.**
   - *Does:* **Add employee** (or N). Esther Bassey, phone, company Kora Hospitality Ltd (from the hotel switch), Kora Victoria Island ticked, Department **Rooms**, Job Cleaner, start date today, **Casual**, daily rate 6,000; no bank yet; Signs in as **Doesn't sign in**. **Save**.
   - *Sees:* "Esther Bassey added" and her profile: KHG-0026 (Vento suggested it), **Casual · ₦6,000.00 a day**, **Missing bank details**.
   - *Record:* an `employees` row and its `employee_hotels` row; audit `employee.created` with the bank and last 4 digits only. Saving twice (a double tap) adds her once: the form's key.
   - *If wrong:* "Staff number KHG-0012 is taken.", "Pick hotels of Kora Hospitality Ltd.", "Account numbers are 10 digits.", a daily rate that rounds to ₦0.00 is refused, "Chiamaka Eze is linked to another employee."

3. **She changes Peter's bank account.**
   - *Does:* Peter Eko's profile, **Change bank account**: GTBank, 9900012210, Peter Eko, reason "Peter opened a salary account; letter from GTBank on file". **Change bank account**.
   - *Sees:* "Bank account changed" and the new account on his profile as **GTBank · ••••2210 · Peter Eko**. **Show** (account number) reads 9900012210 to check it against the letter; his phone is masked the same way (+234 803 ••• 0142) with its own **Show** (fix brief D54).
   - *Record:* each Show writes `employee.bank_viewed` (bank and last 4 digits) or `employee.phone_viewed` (masked phone), never the whole value, and the answer is never cached.
   - *Record:* in one transaction, the employee row (version + 1) and audit `employee.bank_changed` with the reason, the old and new bank and last 4 digits only, and `exception: 'employee_bank_changed'` for Kora Hospitality Ltd (no hotel).
   - *If wrong:* a reason is needed; the same account is refused ("That is the account already on file."); a leaver's bank can't change; someone changed Peter meanwhile: "Someone changed this employee while you were editing. Reload to see their changes."

4. **At go-live she imported Victoria Island's staff.**
   - *Does:* **Employees › Import** (Settings › Data import), kind **Employees**, the hotel Kora Victoria Island, the filled template: one row per person with Basic, Housing and Transport (or a daily rate), bank, PFA and pension number, tax ID and YTD gross, PAYE, pension and months. **Preview**, then **Bring in**.
   - *Sees:* the preview's rows with their pay and "Missing bank details" or the masked account; a staff number already in Vento reads "Already in Vento: KHG-0005 Peter Eko" and is skipped; row errors name the column.
   - *Record:* each row through the same write as Add employee, with its year to date; never a bank change. Undo within 24 hours removes anyone nobody has changed or linked since.
   - *If wrong:* the import needs `employee.manage` and `employee.pay_view` ("Importing employees needs the rights to manage employees and see their pay.").

5. **Kunle checks the pay rules.**
   - *Does:* **Settings › Payroll**.
   - *Sees:* Basic, Housing and Transport; PAYE bands from 1 Jan 2026 (0% up to ₦800,000.00, 15% to ₦3,000,000.00, 18% to ₦12,000,000.00, 21% to ₦25,000,000.00, 23% to ₦50,000,000.00, 25% above), PAYE reliefs, pension 8% and 10%, NHF 2.5%, NSITF 1%, ITF 1%, each **In force** and **To verify**. He checks each against the law and his tax adviser's note, **Mark as checked** with what he checked it against.
   - *Record:* `payroll_rules` verified by Kunle with the source; audit `payroll_rule.verified`. A change in law is **Add a new version** from its date; the old one stays.

6. **Adaeze sees the change next morning.**
   - *Does:* opens the owner's daily report.
   - *Sees:* under Kora Hospitality Ltd, **Employee bank account changed**: "Peter Eko · bank account changed to GTBank ••••2210", by Yetunde Ogunleye, with the reason.
   - *Record:* none; the company section reads `employee_bank_changed` events between the last two day closes.

## Controls
- **Pay is need-to-know:** without `employee.pay_view` the API never returns pay, bank or the statutory numbers: the bank and last 4 digits, "Hidden" and "On file". With it, the account number is still the last 4 digits until Show; without it there is no Show for the account (a GM given `employee.manage` can Show a phone only). Edit details leaves the phone blank: "Leave blank to keep +234 803 ••• 0142".
- **Bank changes are seen:** every bank change on an active employee is an exception on the owner's report, with a reason; audit and logs never hold a full account number, tax ID or pension number.
- **Scoping:** an employee belongs to one company; a member sees them at one of their hotels and changes them only with all of them.

## Targets
- Add employee: one page, Save three clicks beyond typing.
- Go-live import of 25 people with year to date: one file, one pass.

## Becomes tests
- `apps/api/src/employees/employees.test.ts`: add, edit, leave, archive; dated pay; masking and Show (phone for readers, account only with pay rights, audited, uncached, another hotel and group "not found"); the bank exception only for active employees and never at creation; member link; rule versions and Mark as checked; the import with year to date, a skipped duplicate, undo and a replay; property scoping and another group; two bank changes at once.
- `apps/web/e2e/employees.spec.ts`: Yetunde adds a cleaner and changes her bank account; Show reveals the account; a GM given `employee.manage` without `employee.pay_view` sees it masked, with no Show.

## Open questions
- None for this brick. Payroll runs, payslips and the service charge share arrive in bricks 13 and 15.
