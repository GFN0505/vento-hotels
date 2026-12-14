# Statements and reminders

- **Status:** built (Stage 5 brick 4, 14 Dec 2026; approved in the Stage 5 plan row 4, owner 13 Dec 2026)
- **Stage:** 5 (brick 4 of `stage-5-plan.md`)
- **Module:** Finance (city ledger collections)
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 10 (Acme's statement and reminders arrive before Kunle chases by phone); the city ledger journey that covers Send statements.
- **Screens:** #10 corporate account (Send reminders, **Send now**, the log); #15 `CityLedger` (Send statements); #43 message log pattern; company settings (finance).
- **Decisions:** 0039 (Resend for email), 0035 (frozen invoices), 0040 (Stage 5 choices), 0021 (feature switches).

## Problem
Kunle prints a statement and emails it by hand when he remembers, and chases overdue invoices by phone. Companies say they never got the invoice. Nobody can tell what was sent, when, or whether it arrived.

## Persona and job
- **Finance** (Kunle), on a laptop: turns reminders on for a company and its accounts, sends a statement on demand, checks the log when a company says it got nothing.
- **Owner** (Adaeze): the same rights; sees the log.
- **The corporate account's accounts payable** (outside Vento): receives the email with the PDF.

## Success looks like
- Every corporate account with a balance gets its statement on the 1st and each open invoice gets its reminders, with no one clicking.
- For any account, finance can say in one look what was sent, to whom, and whether Resend delivered it.

## User flow
1. Kunle opens Settings › Companies › Kora Hospitality Ltd and turns **Send reminders** on (1 click). Every account's own **Send reminders** is already on.
2. On 1 January Acme's billing email receives "Statement from Kora Hospitality Ltd · December 2026" with the statement PDF and how to pay. Three days before KHL-000120 is due, a reminder for that invoice, its PDF attached.
3. On Acme's account page, **Statements and reminders** lists each email: when, what, to whom, and **Delivered** or **Failed** (with Resend's reason).
4. Acme asks for a statement today: **Send now** › pick the company if the account has several › **Send statement** (2 clicks).

## Acceptance criteria

### Main path
- **What is sent.** Per corporate account and company (entity), never mixing companies:
  - **Monthly statement** on the 1st: the previous calendar month, built by the existing statement (Stage 1 brick 12, with brick 3's stored allocations, WHT, credit notes and Unallocated). Sent when the account has a non-zero closing balance or any line in the month with that company.
  - **Invoice reminders**, per issued invoice (stay or opening balance, not voided) while its open amount (amount − allocations − WHT − its credit notes) is above zero: **3 days before due**, **on the due date**, **7 days past due**, **30 days past due**. Each once per invoice (unique per invoice and step). An invoice paid off before a step gets no more.
  - Days are calendar dates in the company's hotels' time zone (`Africa/Lagos`), not the business date: these are letters, not postings. A step missed because the job didn't run is sent up to 3 days late, then skipped.
- **The email.** Fixed text, no editor: from the company's legal name ("Kora Hospitality Ltd" as `fromName`, the hotel's email as reply-to), to the account's **billing email**. It names the account, the invoice number(s), amount, due date and amount open, and **how to pay**: the company's bank account(s) for collections (bank, account name, number) and "use {invoice number} as the reference". It never lists folio lines or a guest's extras. Attachment: the statement PDF, or for a reminder the invoice PDF rendered from its frozen snapshot marked "Copy" (an automatic copy is not a reprint and raises no exception).
- **Switches.** **Send reminders** per company (finance settings; off until finance turns it on) and per account (on by default). Both must be on, and the group's `finance` feature on, for anything automatic. Statements and reminders follow the same switches.
- **Send now** on the account page sends the statement for one company, from the 1st of the previous month to today, whatever the switches say. Refused within 5 minutes of the last Send now for the same account and company ("Sent at 10:42. Try again in a few minutes.").
- **Log.** Every email is a row: account, company, kind (statement, before due, due, 7 days past, 30 days past), invoice or period, to, sent by (or Automatic), status `queued → sent → delivered | failed`, Resend's id, failure reason, times. Resend's webhook (the existing `/webhooks/messages/resend`, decision 0039) moves `sent` to `delivered` or `failed` (bounced, failed, complained); a 4xx from Resend fails the row at send. Shown newest first, server-paginated, on the account page.
- **No billing email:** nothing is sent; the account page says "Add a billing email to send statements and reminders" and the log gets no row.

### Organization isolation
- The new table has `organizationId`; another group's ids give "not found". The webhook finds the row by Resend's id only, and changes only its status.

### Property scoping
- Send now and the account switch need access to every active hotel of the company (as receive). The company switch needs access to every hotel of that company. The log shows only companies whose hotels the member can see.

### Permissions, limits and approvals
- New action `city_ledger.remind` (finance, owner): the switches and Send now. Reading the log uses the account page's existing read. No limits or approvals. Everything needs the `finance` feature.

### Audit events
- `city_ledger.reminders_switched` (company or account, before/after), `city_ledger.statement_sent` (Send now, member), `city_ledger.message_sent` (automatic, system actor). Delivery updates are not audit events; they live on the log row.

### Leakage exceptions
- Not relevant.

### Offline behaviour
- Needs a connection (standard offline state); nothing queues on the device.

### Business date
- Not used for scheduling (see Main path). The statement's period is calendar dates as Stage 1 built it.

### Tax lines
- Not relevant: the PDFs are the existing ones.

### Foreign currency
- NGN only, like the city ledger.

### Availability locking
- Not relevant.

### Empty, error and edge cases
- Archived account or company with no hotels: nothing sent.
- Resend not configured (local/dev): the email goes to the console or file provider and the row is marked `sent`; never `delivered` without a webhook.
- Billing email changed after a send: the log keeps the address it went to.
- A job retried after a crash never sends twice (Resend idempotency key = the log row's id; unique per invoice and step, and per account, company and month for statements).

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none.
- **Jobs:** pg-boss schedule `city-ledger.reminders`, daily at 08:00 `Africa/Lagos`: finds due statements and steps, inserts the log rows (`queued`, unique keys make it idempotent) and enqueues one `city-ledger.send-message` each. That job renders the PDF, sends through `EmailProvider` with the attachment, stores Resend's id and `sent`; retries 3 times with backoff on 5xx and network errors.
- **Email provider:** `EmailMessage` gains optional attachments (filename, content); Resend sends them; console and file providers note the filename.
- **Notifications:** none in app.

## UI copy
Follow `ux-writing`. **Send reminders**, "Statements on the 1st and reminders 3 days before an invoice is due, on the day, and 7 and 30 days after.", **Send now**, **Send statement**, "Statement sent to {email}", **Statements and reminders**, "Statement · December 2026", "Reminder · KHL-000120 · 3 days before due", **Delivered**, **Failed**, **Sent**, **Queued**, "Automatic", "Add a billing email to send statements and reminders". Subjects: "Statement from Kora Hospitality Ltd · December 2026", "KHL-000120 is due on 18 December", "KHL-000120 is due today", "KHL-000120 is overdue".

## Out of scope
- Editable templates, other schedules, SMS or WhatsApp reminders, reminders for guests
- NRS e-invoicing and anything from brick 5 onward
- interest or late fees, dunning letters, collection tasks

## Tests
- Service: steps due on each day (3 before, due, +7, +30) and each once; paid-off invoice gets none; the 3-day catch-up then skip; statement only with a balance or activity, one per account and company and month; switches (company off, account off, feature off) block automatic and not Send now; Send now 5-minute refusal; no billing email; Resend 4xx fails the row; webhook delivered and bounced; retried job sends once; statement attachment reflects allocations, WHT and credit notes; access to every hotel of the company; cross-organization.
- e2e (desktop and phone): Kunle turns the company switch on, sends a statement now from Acme's page and sees it in the log.
- Accessibility lines for the account page's new section, light and dark.

## Demo seed
Kora Hospitality Ltd's **Send reminders** on, Acme's on. Acme's log: the November statement sent on 1 December and **Delivered**; one invoice reminder **Failed** (Resend's bounce reason). A one-off `apps/api/src/seed/statements-reminders-once.ts` does the same on an already-seeded database, idempotently.
