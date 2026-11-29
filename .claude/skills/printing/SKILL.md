---
name: printing
description: How we print — A4 PDFs with @react-pdf/renderer on the API (registration card, invoice/folio with tax lines, city ledger statement), 80mm thermal receipts and kitchen/bar tickets as browser print layouts, ESC/POS through an optional local print bridge for network kitchen printers (open question), printing while offline from local data, reprints as audit events and a leakage signal, black-and-white friendly layouts, tabular numbers, ₦ money formatting, and testing with PDF snapshots and visual checks. Use for any document, receipt, ticket or report that gets printed.
---

# Printing

Two families of output, built differently:
- **A4 documents** (registration card, invoice/folio, city ledger statement, printable reports) are PDFs rendered on the API with `@react-pdf/renderer`. The server has the full, authoritative data and the PDF is the same everywhere.
- **80mm thermal output** (POS receipts, kitchen/bar tickets, cashier shift slips) are print layouts rendered in the browser and printed with `window.print()` and an 80mm print stylesheet. They must work offline, so they can't depend on the API.

Printer support is **not settled**. Which thermal printers we certify, and whether network kitchen printers need a local print bridge or the OS/Android print service is enough, is an open question in `docs/DOMAIN.md` (*Printing*). Don't claim support for a specific printer model in code, docs or UI copy until it has been tested and recorded there.

## Architecture
```
packages/shared/src/printing/
  format.ts          formatMoney, formatDate, formatStay — shared by PDFs and print layouts
  documents.ts       zod schemas for each document's data (RegistrationCardData, FolioDocData, StatementData, ReceiptData, TicketData)
apps/api/src/modules/documents/
  pdf/
    theme.ts         fonts (registered once, with tabular figures), sizes, greys; no colour that carries meaning
    components/      Header (property, entity RC/TIN, logo), MoneyTable, TaxSummary, Footer (page x of y, printed at/by)
    registration-card.tsx
    folio.tsx        invoice and folio share this component; `kind` changes title and numbering
    statement.tsx    city ledger statement with ageing
  service.ts         loads data (org + property scoped), checks permission, renders, writes audit event
  router.ts          oRPC: returns a short-lived signed URL or streams the PDF
apps/web/src/printing/
  print.css          @page 80mm rules, hides app chrome
  ReceiptLayout.tsx  80mm receipt
  TicketLayout.tsx   kitchen/bar ticket
  printThermal.ts    renders a layout into a hidden iframe and calls print(); or hands off to the bridge
  bridge.ts          optional client for the local print bridge (feature-flagged, see below)
```
Document builders take a typed data object (from `documents.ts`) and render it; they never query the database themselves. That keeps them pure and snapshot-testable.

## A4 documents (@react-pdf/renderer)
- **Registration card:** property and entity details, guest name, nationality, address, phone, ID type and **masked** ID number (last 4 only, never decrypted for print unless the law requires the full number on the guest register export, which is a separate permissioned export), stay dates, room, rate, guarantee, foreign national section (passport, visa/permit with its masked number, occupation, arrival from/next destination) when applicable, other guests in the room by name, signature line. Printed at check-in and signed on paper (a counter tablet later). Built in Stage 1 brick 8: `apps/api/src/documents/` (data loader, `createElement` builder in Inter with the ₦ glyph from Inter's latin-ext file, `registrationCardText` for snapshots), served through a 5-minute signed link and never stored; the ID photo never prints.
- **Invoice / folio:** header with entity name, RC number, TIN and VAT status; folio number; guest or company; stay dates. Lines show business date, description, department, amount. Below the lines a **tax summary** grouped by tax line (VAT, consumption tax, service charge) using the rate, base and amount **stored on each posting** — never recompute taxes at print time. Inclusive pricing still shows the breakdown. Voids/corrections show as their own negative lines, not hidden. Totals: charges, payments, balance. Foreign-currency folios show the currency and FX rate, source and date as stored.
- **Guest folio (brick 10, owner's answer to question 4):** the folio prints (still, after brick 12: the company's bill is the invoice below) as an A4 **browser** print layout (`apps/web/src/components/folio/folio-print.ts`), from `folios.print` (which records `folio.printed`): hotel, owning company with RC and TIN, guest, room, stay, folio letter and payer, every posting with the tax lines stored on it, payments with masked references and foreign tender with its rate, source and date, totals per tax, balance, and "Printed 25 Nov 2026 07:41 by Chiamaka Eze · FD-VI-01". Titled **Guest folio**, never "invoice" or "receipt", no number sequence, "This is not a tax invoice." Black and white, CSS keyword colours only. Offline: "Print available when you're back online."
- **City ledger invoice (as built, Stage 1 brick 12, decision 0034):** `apps/api/src/documents/invoice.ts` (+ `invoiceText` for snapshots), A4 in Inter. Issued only when a company folio is settled to the city ledger, inside the check-out transaction: `issueInvoice()` builds the `InvoiceData` snapshot (`packages/shared/src/printing/documents.ts`) from the folio's postings and **stored** tax lines, the hotel, the owning company as on the issue date (legal name, RC, TIN, VAT registration) and the account (name, billing address, TIN, RC, contact), stores it on the invoice row with its **SHA-256 content hash** over canonical JSON, and the row is frozen by a trigger. The PDF is **always rendered from the frozen snapshot**, never from live data, so every print is the same document; the PDF itself isn't stored. Number `{prefix}-{000000}` per company (KHL-000119), issue and due dates, Bill to, guest, room, stay, booking, folio (**Folio B · Acme Energy Ltd**), account number, LPO; lines in business-date order with voids as their own negative lines and moves in as "Moved from Folio A"; **Total** with **Includes** (service charge, VAT, state taxes summed from the stored lines) and "Prices include service charge, VAT and consumption tax." (exclusive plans show them added); **Total due** with the amount in words ("Three hundred and ninety thousand naira only"); Pay by transfer from the hotel's guest transfer account with "Use reference KHL-000119"; "If you deduct withholding tax, send us the WHT credit note." (no rate); footer "Issued by Chiamaka Eze · 25 Nov 2026 07:41 · Page 1 of 1". The first print is the original; later ones carry **"REPRINT · copy n"** (copy number from the `invoice.printed` events). A voided invoice keeps its number and prints with a **VOID** stamp. No QR code, IRN or fiscal number until an e-invoicing provider is chosen (`nigeria-compliance`).
- **City ledger statement (as built, brick 12):** `apps/api/src/documents/statement.ts` with `statement-data.ts`. Per corporate account per company, **built at print time** from the invoices and receipts as they are then (it's a view, not a frozen record; `statement.printed` records the period and closing balance): the company owed as issuer (legal name, RC, TIN), "Statement of account", period, the account (name, CL-0001, billing address, contact), credit limit, terms, **Balance due**; Date · Reference · Detail · Charges ₦ · Payments ₦ · Balance ₦ from the opening balance (before From), invoices (opening balances with their old numbers), voids as reversing lines, receipts ("Transfer received · Zenith ••••4471"; a reversed receipt stays on its date and its reversal is its own line, "Transfer reversed", on the business date it was reversed, so a statement already sent never changes; an 8-second Undo never shows); closing balance; ageing as of To (invoices voided and receipts reversed after To still count) with the total; "Payments are applied to the oldest invoice first."; Pay by transfer (one block per distinct guest transfer account of the company's hotels) and Reference CL-0001; footer "Generated by Vento · {date time} · {name} · Page x of y". Capped at **500 lines** (`STATEMENT_TOO_LONG`), so it renders in the request; no job.
- Both are served through 5-minute signed links (`documents.invoiceLink`, `documents.statementLink`), never stored, never emailed in Stage 1 (needs an email provider with attachments).
- Any document carrying tax lines must follow `nigeria-compliance` (e-invoicing requirements are an open question; don't fake a fiscal number).
- Renders run on the API. Something bigger than a statement's 500 lines (a long report) is generated in a pg-boss job, stored in the private bucket, and the user gets a signed URL when it's ready.
- Financial records that are issued (invoices) are frozen as a data snapshot with a content hash and rendered from it, so a reprint is the same document, not a regenerated one with newer data. A wrong invoice is voided the same business date (keeping its number) or, later, corrected with a credit note (Stage 5) that references it; never edited.

## 80mm thermal (browser print)
- Layout width is the printable area of an 80mm roll (commonly ~72mm; don't assume, keep it a CSS variable). `@page { size: 80mm auto; margin: 0 }`, monospace or a narrow sans with tabular figures, 1 column, no images except an optional monochrome logo.
- **Receipt:** outlet and property, entity TIN, check number, table/room, server, date/time and business date, items with qty and amount, discounts and comps as visible lines, tax summary, total, payment method(s) and reference, change. "Posted to room 214" for room charges, with the guest's signature line.
- **Kitchen/bar ticket:** large item names and quantities, modifiers indented, table, server, time sent, course, and **no prices**. Routed by the menu item's station. Voids after send print a clear "VOID" ticket to the same station.
- `printThermal.ts` renders into a hidden iframe so the app's CSS and chrome never leak into the print; it waits for fonts before calling `print()`.
- Browser print shows the print dialog unless the device/browser is set up for silent printing (kiosk mode or a managed policy). Document setup per device in the device registration flow; don't promise one-tap printing in UI copy until it's confirmed on the target devices.

### Local print bridge (optional, open question)
For network kitchen/bar printers that the browser can't reach well, a small local app on the property LAN can accept print jobs and send **ESC/POS** to the printer.
- Behind a feature flag per outlet, with `bridge.ts` as the only client. The default path is always browser print.
- The bridge receives a typed `TicketData`/`ReceiptData` payload (not HTML) and renders ESC/POS itself.
- It is paired to a registered device and property; it never talks to our API with credentials of its own beyond that pairing.
- If the bridge is unreachable, fall back to browser print or on-screen ticket and tell the user.
- Whether we build this or rely on OS/Android print services is unresolved in `docs/DOMAIN.md`. Don't build it out beyond a spike until that is decided.

## Printing while offline
- Receipts and tickets print from **local data** (the check in IndexedDB), so POS keeps printing during power and internet cuts (see `offline-sync`).
- Anything printed from a record that isn't synced yet shows a clear line: **"Not yet synced — provisional"**, plus the client-generated check id. Totals are as computed on the device.
- The print itself is queued as an audit command in the outbox (`print.receipt`, `print.ticket`) so the server learns about every offline print, including reprints.
- A4 PDFs need the API. Offline, the folio screen shows "Print available when you're back online"; the last-synced folio view is on screen only, marked with its as-of time.

## Reprints are audit events
- Every print records an audit event: document type, record id, copy number, member, device, property, business date. The first print is `original`; every later one is a **reprint** and the document says "REPRINT · copy 2" in the header.
- City ledger invoice reprints are audited with their copy number but aren't exceptions: they're rendered from the frozen snapshot and can't change money (brick 12).
- Reprinting a closed POS bill is a **leakage signal** ("bills reprinted" in `PRODUCT.md`): it feeds the exception list and the owner's daily report with staff names. Thresholds are configuration.
- Reprinting a bill after it was paid needs no extra permission, but it is always logged; it never reopens or changes the bill.
- Never print a bill that differs from the posted record. A "pro forma" or "preview" before payment is labelled as such.

## Layout rules (all printed output)
- **Black-and-white friendly:** most hotels print on mono lasers and thermal printers. No meaning carried by colour; use weight, borders, labels. Greys only for rules and backgrounds that survive photocopying.
- **Tabular numbers** everywhere amounts appear (`font-variant-numeric: tabular-nums` on the web; a font with tabular figures registered for react-pdf). Amounts right-aligned in their column.
- **Money** through `formatMoney` from `packages/shared`: `₦125,000.00`, `$85.00`; negatives as `−₦5,000.00` (true minus sign) or in a credit column, consistently per document. Use the decimal library; never format a float. Check the chosen PDF font includes the `₦` glyph (U+20A6); a missing glyph renders as a box.
- Dates as `25 Nov 2026`, stays as `25–28 Nov 2026 · 3 nights`, times in the property's time zone. Print both the business date and the printed-at timestamp on financial documents.
- Footer: printed by, printed at, page x of y. No guest personal data beyond what the document needs (NDPA).
- Copy follows `ux-writing`.

## Testing
- **PDF snapshots:** render each document from a fixture data object (from factories, seeded in `pnpm db:seed` data) and snapshot the extracted text and structure, not raw bytes (bytes change with timestamps/metadata; fix the clock and the document id in tests). Cases: inclusive vs exclusive pricing, multiple tax lines, voids/corrections, foreign currency with FX, multi-page folio, foreign national registration card, statement with all ageing buckets, reprint marker. Invoices (`documents/invoice.test.ts`): a moved-in charge, a payment already on the folio, amount in words up to ₦999,999,999,999.99 and with kobo, LPO, REPRINT copy 2, VOID, no IRN or QR; the snapshot hash is stable. Statements: an opening balance, a void, a receipt, a credit balance, two hotels sharing one transfer account and two with different ones.
- **Visual checks:** render PDFs to PNG in CI for the main documents and compare against approved images with a small tolerance; review diffs by eye. For 80mm layouts, a Playwright test opens the print layout with `page.emulateMedia({ media: 'print' })` at an 80mm-wide viewport and screenshots it.
- **Unit:** `formatMoney` (₦, $, negatives, large amounts, rounding with decimals), tax summary grouping, masked ID output.
- **Audit:** printing twice writes `original` then `reprint`; the reprint shows in the exception feed.
- **Offline:** Playwright with `context.setOffline(true)`: print a receipt for an unsynced check, assert the "Not yet synced" line and that a print command is queued; go online and assert the audit event lands.
- **Scoping:** a member can't fetch a PDF for another organization or a property they're not allowed (signed URL bound to org and property, short expiry).
- Real-printer checks are manual, on the devices pilot hotels actually use; record results under the printing open question in `docs/DOMAIN.md` before claiming support.
