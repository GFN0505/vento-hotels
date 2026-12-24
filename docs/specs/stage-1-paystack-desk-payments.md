# Paystack confirms desk payments

- **Status:** built (brick 11b, 2026-11-29; approved by the owner the same day: decisions 1–4 and Open questions 1–3 all as recommended, with Who pays the Paystack fee as a per-company setting defaulting to the guest; the legal checks must be done before a live hotel uses it). Deviations: the per-request `paystack.request.check` and `payment_requests.expire` jobs are one `paystack.requests.check` sweep every minute (each request about 1 minute after it is made, then every 2 minutes; expiry 10 minutes after its time); `DEPLOY_ENV` has no `test` value, so Demo Paystack runs where `DEPLOY_ENV=local` and `NODE_ENV` isn't production (tests included); Demo Paystack is allowed on the demo's live hotels (the seed's hotels are live), a real test key is still refused there; Paystack's key check (an authenticated read) returns no business name, so the company's name is stored as the business name; the opt-in test-mode suite is in `integrations/paystack/client.test.ts`; the settlement-import e2e step is covered by service tests (`paystack.test.ts`), not the browser suite; a Paystack call and its retry share one 6-second budget so the server answers before the desk's 8 seconds; Change key waits for waiting payments as Disconnect does; a Card line falls back to the POS terminal, else a transfer with its reference, else cash; the expired copy no longer promises Paystack's 24-hour return ("If the guest paid late, Vento records it when Paystack confirms.").
- **Stage:** 1 (brick 11b of the plan in [stage-1-plan.md](stage-1-plan.md), straight after brick 11). Depends on brick 3 (owning company, bank accounts, payment methods per hotel, `setup_changed`), brick 9 (shifts; Paystack lines are not counted), brick 10 (Take payment, Take deposit, folio payment rows, check-out gate, refunds, Deposits held, walk-in payment card), brick 11 (matching pool, set aside categories, statement import), Stage 0 (permissions, `recordAudit`, pg-boss, PIN sessions, two-step sign-in), decision 0031's encryption envelope. Reused by Stage 4 (booking engine deposits, guest app folio payments, payment links sent by WhatsApp): same connection, provider interface, webhook and recording service.
- **Module:** Finance (`docs/PRODUCT.md` module 7: "payment methods and reconciliation (… Paystack)") with Reservations & Front Desk (Take payment, check-out).
- **Walkthroughs:** `front-desk-morning.md` steps 9, 11b, 12, "What can go wrong", "Becomes tests"; `going-live.md` (Paystack setup on Day 0); `guest-stay.md` (deposit and check-out); `owner-morning.md` (setup changed lines); demo world in `docs/journeys/README.md`. Listed under "Changes needed in walkthroughs" (this agent writes only under `docs/specs/`).
- **Screens:** no design. Patterns, ui-designer to check: the Paystack step inside Take payment (#31) (transfer account with countdown; card QR), the waiting card on the folio (#7), the Paystack card on Settings › Payments (#27, pattern from the Bank accounts card in `PayMethods.dc.html`), the folio payment row state "Confirmed by Paystack".
- **Decisions:** new record `0034-paystack-confirms-desk-payments.md` (provider per company, verified-only recording, fee off the folio; architect writes it). Uses 0004 (append-only payments), 0006 (business date), 0008/0018 (permissions and audit), 0009 (blocked offline, falls back), 0011 (every outside service behind an interface), 0021 (behind `front_desk`), 0031 (encryption envelope, reused for secret keys).

## Owner decisions (2026-11-29)
1. Provider: **Paystack**.
2. Paystack's fee is **paid by the guest**, added to what they pay (legal check L1 below).
3. It applies to **every desk transfer and card payment** where the hotel's owning company has Paystack connected.
4. It is brick **11b**, now, before brick 12.

## Problem
A guest who pays by transfer and leaves the same day still waits while someone calls the GM to open the bank app, because a transfer screenshot proves nothing and the bank statement only arrives the next morning. Card payments on the hotel's terminals are confirmed only when finance imports the terminal report. The front desk needs the payment to confirm itself: show the guest an account (or a card link) for the exact amount, and seconds after the money lands the folio says paid, with no reference typed and no manager called.

## Persona and job
- **Front desk agent** (Chiamaka Eze, FD-VI-01 PIN session): takes 20–60 transfers and card payments a day, usually with a queue. Needs Take payment → Show account → done.
- **GM** (Tunde Bello): stops being called to confirm transfers; still confirms the old-style transfers (paid before arrival straight to Zenith).
- **Finance** (Kunle Ade, personal sign-in with two-step): connects each company's Paystack account once; checks Paystack's next-day settlement on the bank statement is set aside by itself.
- **Owner** (Mrs Adaeze Okafor): sees "paid means paid"; is emailed the moment anyone connects or changes a Paystack account on a live hotel.

## Success looks like
- Main path: **3 clicks** for a transfer (Take payment → Bank transfer → Show account) and **3** for a card (Take payment → Card → Show QR); then **0** clicks and **0** manager confirmations until the folio reads "Confirmed by Paystack".
- Confirmed on the folio within **10 seconds** of Paystack's `charge.success` (p95, test mode), and within **2 minutes** with no webhook at all (server-side verify; this is also how `pnpm dev` works).
- Webhook answers in under **500 ms** (store and enqueue only).
- **Zero** payments recorded without a successful Verify Transaction call with the same reference, amount in kobo and currency (test).
- **Zero** double postings from duplicate, retried or out-of-order events (unique keys; 200-run replay test).
- **Zero** secret keys in responses, logs, audit events or error reports (test greps logs and responses); **zero** test-mode payments on a live hotel (refused).
- **Zero** Paystack payments in the matching queue's Desk payments; Paystack settlements on the bank statement set aside automatically (test).

## User flow
Kora Victoria Island, business date 25 Nov 2026. Kora Hospitality Ltd's Paystack is connected (live in production; **Demo Paystack** in the seed), paying into Zenith Bank ••••4471, fee paid by the guest. Chiamaka's shift 1 on Desk 1 is open. Fees use Paystack's published local pricing (1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000; checked 29 Nov 2026, see Sources).

**A. Walk-in pays by transfer (Chiamaka, the Okoro family, 3 clicks)**
1. Walk-in sheet's Payment card (or **Take payment** on the folio): **Bank transfer** (click 1). Amount ₦299,900.00* (the balance). Below it: "Paystack fee ₦2,000.00 · paid by the guest" and "Guest transfers ₦301,900.00". Link under it: "Guest already transferred to Zenith ••••4471? Record it with the reference" (brick 10's form).
2. **Check in and show account** (walk-in) / **Show account** (folio) (click 2). Vento asks Paystack for a one-time account. The sheet shows, large: **Transfer exactly ₦301,900.00**, **Account number 9912 345 678** (Copy), **Bank** and **Account name** as Paystack returns them (e.g. "Paystack-Titan · Kora Hospitality Ltd"), "For this payment only · expires in 29:58", "Waiting for the transfer…". **Copy details** puts all four lines on the clipboard for her WhatsApp.
3. Mr Okoro transfers from his bank app. Seconds later the sheet turns emerald: "₦299,900.00 received · Confirmed by Paystack". Toast "₦299,900.00 received by Paystack transfer". Folio row: "Payment · Paystack transfer · Confirmed by Paystack · ₦299,900.00", muted "Guest also paid the ₦2,000.00 Paystack fee". (Click 3 is **Done**, or she closes the sheet earlier and the waiting card on the folio carries on.)

**B. Card at check-out (Chiamaka, Mr Asante's ₦14,500.00, 3 clicks)**
1. Check-out sheet, Settle: **Card** (click 1). "Paystack fee ₦322.34 · paid by the guest · Guest pays ₦14,822.34". (**POS terminal** stays beside it for a guest who wants to use the Moniepoint terminal.)
2. **Show QR** (click 2). A QR code, "Scan with your phone camera to pay ₦14,822.34 by card", **Copy link**, "Expires in 29:58".
3. Mr Asante pays on Paystack's page on his phone (card, OTP). The sheet shows "₦14,500.00 received · Confirmed by Paystack"; the balance reaches ₦0.00 and **Check out Room 405** (click 3) is enabled.

**C. Connect Paystack (Kunle, once per company, 5 clicks after pasting)**
1. Settings › Payments › **Paystack** card: "Kora Hospitality Ltd · Not connected · Guests pay by transfer and card through your own Paystack account; payments confirm themselves." → **Connect Paystack** (click 1).
2. Sheet: **Secret key** (paste `sk_live_…`), **Paystack pays into** (pills of the company's NGN bank accounts: Zenith Bank ••••4471) (click 2), **Who pays the Paystack fee** The guest (default) / The hotel. **Connect** (click 3). Vento checks the key with Paystack and shows "Connected · Live · Kora Hospitality Ltd · key ending 4f2a".
3. **Webhook URL** with **Copy** (click 4) and the steps: "In Paystack › Settings › API keys & webhooks, paste this as the Live webhook URL. Leave 'Pass fees to customers' off: Vento adds the fee itself." **I've added it** (click 5).

**D. Paystack doesn't answer, or the desk is offline (Chiamaka)**
- **Show account** waits up to 8 seconds, then: "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it." → **Record with reference** (brick 10's form, amount kept). Offline, Bank transfer and Card open on brick 10's forms directly with the banner line "Paystack needs a connection. Record the transfer with its reference."

**E. The guest never pays**
- At expiry the sheet (or the folio card) reads "No transfer received by 14:32. If the guest paid late, Vento records it when Paystack confirms." → **Show a new account** / **Take another payment**.

## Acceptance criteria

### Main path
**What this brick delivers**
1. A **Paystack connection** per company (entity): encrypted secret key, live or test mode, Paystack's business name, the bank account it pays into, who pays the fee, versioned fee rates, a webhook URL. Settings › Payments.
2. A **payment request** on a folio (or a reservation's deposit): transfer account or card QR for the amount plus the guest's fee, waiting until paid, expired or stopped.
3. **Recording only after Paystack verifies**: from the webhook (fast) or the server's own checks (fallback); the payment lands on the requester's shift and the folio, confirmed, on the business date it's recorded.
4. **Fallback** to brick 10's manual transfer and POS forms, which stay.
5. Brick 11 tie-in: Paystack payments are never matching candidates; Paystack settlements are fetched and set aside automatically.
6. A `PaymentProvider` interface with `PaystackProvider` and `DemoProvider` (local and test only); demo seed; owner's review steps.

**Connection** (`finance.setup`, personal sign-in, every active hotel of the company within access, as bank accounts)
- One connection per company. **Secret key** required, `sk_live_` or `sk_test_` followed by letters and digits ("Paste the secret key from Paystack › Settings › API keys & webhooks."). On Connect, the server calls Paystack with the key (an authenticated read, e.g. fetch the integration's business details); refused with "Paystack didn't accept this key. Copy it again from your Paystack dashboard." Mode comes from the prefix. Paystack's business name is stored and shown wherever the account appears.
- The key is encrypted at rest with decision 0031's envelope under its own key (`PROVIDER_SECRETS_KEY`), never returned to any client after saving (shown as "key ending 4f2a"), never logged, never in audit events. **Change key** replaces it (the old ciphertext is kept for 7 days to verify late events, then deleted).
- **Paystack pays into:** one of the company's active NGN bank accounts (required; feeds brick 11's settlement rule).
- **Who pays the Paystack fee:** **The guest** (default, owner decision 2) or **The hotel**. The second exists only so the hotel can comply at once if legal check L1 says surcharging isn't allowed; no other setting.
- **Fee rates:** a versioned list per connection: percentage, flat fee, flat fee waived below, cap, effective from (a business date after every hotel's current one), source and checked on. Seeded on connect from Vento's default for Paystack Nigeria local payments (1.5%, ₦100, waived below ₦2,500, cap ₦2,000, source "paystack.com/pricing, checked 29 Nov 2026"); finance adds a version if they negotiated another rate. Never edited in place.
- **Webhook URL:** `{PUBLIC_BASE_URL}/webhooks/paystack/{token}`, a random 32-byte token per connection (so the right secret is chosen before the signature is checked, and one company's URL never accepts another's events). **Make a new URL** rotates it.
- **Test mode on a live hotel:** a request at a live hotel whose company is connected in test mode is refused ("Kora Hospitality Ltd's Paystack is in test mode. Ask finance to connect the live key."). The card shows a "Test mode" badge.
- **Disconnect** (reason): refused while a request is waiting ("1 Paystack payment is still waiting. Try again after 14:32."). Afterwards the desk uses brick 10's forms; history stays.
- On a live hotel, connect, change key, new webhook URL, pays-into, fee payer, fee rate version and disconnect are `setup_changed` exceptions, and connect, change key and disconnect email every owner at once (as the guest transfer account): "Kora Hospitality Ltd's Paystack account was changed by Kunle Ade at 09:14. Guests' transfers now go to the Paystack account of 'Kora Hospitality Ltd'. If you didn't expect this, call Kunle now."

**Where Paystack is offered** (Take payment, Take deposit, walk-in Payment card, check-out Settle)
- When the hotel's owning company has an active connection (live, or test on a hotel not yet live): **Bank transfer** and **Card** use Paystack; **POS terminal** (manual RRN, brick 10) stays as its own method; "Guest already transferred to {account}? Record it with the reference" opens brick 10's manual transfer form. Without a connection, nothing changes from brick 10.
- A Paystack payment is one line on its own: it can't be combined with other lines in one confirm ("Take the other payments first, then show the account for the rest.").
- **Amount:** NGN only, default the balance (or the deposit due), from ₦100.00 (Paystack's minimum, configuration) up; more than the balance leaves credit (brick 10's rule).
- **Fee (shared pure helper `grossUp` in `@vento/shared`, the server recomputes):** with fee rate version in force on the business date, applied amount A, percentage p, flat F, waiver threshold W, cap C: gross G = ceil to the kobo of (A + F) ÷ (1 − p); if p × G + F > C then G = A + C; if G < W then G = ceil to the kobo of A ÷ (1 − p). Guest fee = G − A. When the hotel pays the fee, G = A. Decimal helpers only; integer kobo to Paystack (`toKobo`). Examples: ₦299,900.00 → ₦301,900.00 (₦2,000.00); ₦14,500.00 → ₦14,822.34 (₦322.34); ₦2,000.00 → ₦2,030.46 (₦30.46).
- Shown before anything is created: "Paystack fee ₦2,000.00 · paid by the guest" and "Guest transfers ₦301,900.00" (or "Guest pays ₦14,822.34" for card). With the hotel paying: "Paystack fee about ₦2,000.00 · paid by the hotel".

**Payment request** (`payment.take`, your own open shift at this hotel, online)
- **Show account** / **Show QR** creates a request in one transaction (folio lock as brick 10's take, shift FOR SHARE): hotel, folio (or reservation for a deposit), shift, member, device, business date, connection, kind `transfer` or `card`, applied amount, guest fee, gross, fee rate version, our reference `vh_{requestId}`, status `waiting`, idempotency key. **One waiting request per folio** (partial unique): a second shows the first ("A ₦301,900.00 transfer is already waiting on this folio.").
- After commit, the provider is called (8-second timeout; one retry on a network error with the same reference):
  - **Transfer:** Paystack's Charge API with the `bank_transfer` channel and `account_expires_at` = now + 30 minutes (configuration, within Paystack's 15 minutes to 8 hours). Stores account number, bank, account name and expiry as returned.
  - **Card:** Initialize Transaction with channels `card` only; stores the checkout URL; Vento's expiry 30 minutes. The QR is an SVG made on the server (no QR library in the web bundle).
  - Customer email sent to Paystack: a non-personal address built from the reference on a Vento-owned domain (`PAYSTACK_CUSTOMER_EMAIL_DOMAIN`), mail discarded. Metadata: organization, hotel, company, request ids only; never the guest's name, phone or email (NDPA: Paystack gets only what the guest types on Paystack's own page).
  - Provider error or timeout: request `failed` (no money can arrive on it), the desk falls back (flow D).
- **Waiting:** the sheet and a **waiting card** on the folio (for everyone who reads the folio) show the amount, the account or QR, the countdown, who asked and when. The client polls the request every 3 seconds while visible (a database read; no Paystack call per poll). After 2 minutes **Check now** asks the server to verify (at most once per 15 seconds per request).
- **Stop waiting** (`payment.take` at the hotel, any member, no reason): status `stopped`. For a transfer it says first: "Stop waiting for ₦301,900.00? If the guest transfers before 14:32, it's still recorded on this folio." → **Stop waiting**.
- **Expiry:** a job marks the request `expired` 10 minutes after its expiry, after one last Verify call finds nothing.
- **Check-out** is refused while a request is waiting on any of the stay's folios ("A ₦301,900.00 Paystack transfer is still waiting. Wait for it or stop waiting."). Check-in isn't.
- **Walk-in:** choosing Paystack on the walk-in Payment card checks the guest in and creates the request in the same transaction as the stay (brick 8/10's walk-in transaction). If the request ends `expired` or `stopped` without a payment and the stay's Folio A still owes, the expiry job writes brick 10's walk-in-not-paid exception ("Paystack transfer of ₦301,900.00 not received").

**Recording a payment** (system, from a verified success)
- **Webhook** `POST /webhooks/paystack/{token}` (Hono, raw body up to 1 MB): unknown or rotated-out token → 404; `x-paystack-signature` must equal HMAC-SHA512 of the raw body with the connection's secret key (timing-safe; the previous key also tried for 7 days after a change); otherwise 401, logged with the connection id only. Paystack's published webhook IPs are checked when `PAYSTACK_WEBHOOK_IPS` is set. Valid events are stored in `provider_events` (raw body, type, Paystack event id or reference, received at) unique per (connection, event type, Paystack transaction id), a pg-boss job `paystack.event` enqueued, and 200 returned. A duplicate answers 200 and does nothing.
- **Server checks** (`paystack.request.check`, pg-boss): at 60 seconds, 2 minutes, then every 2 minutes until the request expires plus 10 minutes, and on **Check now**. Webhooks make it fast; these make it certain.
- **Both paths call the same `recordProviderPayment`**: Verify Transaction by our reference with the connection's key; record only when `status` is `success`, currency `NGN`, reference ours, and the transaction belongs to this connection. The webhook body's amount is never used.
- **In one transaction:** reservation lock (`holdStay`), the request's shift FOR SHARE, the folio, the request FOR UPDATE. Request already `paid`: nothing (idempotent). Otherwise a payment row: method `paystack`, channel (`bank_transfer` or `card`, from Verify), applied amount, guest fee, gross paid, Paystack's actual fee (from Verify), card brand and last 4 or the sending bank (display only), provider reference (unique per connection), request id, the request's shift, the requester as taker, business date = the hotel's business date now (not Paystack's timestamp). A payment posting on the folio. Request `paid`. Audit event. A Paystack payment needs no confirmation and is never Not confirmed.
- **Applied amount:** the request's applied amount when Paystack's amount equals the gross asked. If it differs (rare: Paystack returns wrong-amount transfers itself), applied = amount received − Paystack's actual fee, and the payment carries "Different amount" (the desk sees "Paystack received ₦300,000.00, not ₦301,900.00", in amber, with "₦298,000.00 credited after the Paystack fee", "₦1,900.00 short of the ₦299,900.00 asked" and what is left to pay on the stay (the booking's total less everything paid, as the reservation page shows it; more than asked reads "more than", with the extra)). Money that arrived is always recorded.
- **Actual fee vs guest fee:** a difference (a foreign card's higher fee, a kobo of rounding) is stored on the payment and borne by the hotel; it never changes the folio.
- **Late payments:** a verified success on a request that is `stopped` or `expired` (card links can still be paid) is recorded the same way. If the folio is settled because the stay checked out, the payment still posts and the credit appears on **Deposits held** under **Needs a decision** with "Paid after check-out" (Deposits held now also lists checked-out folios with credit), to refund through brick 10.
- **Shift:** the payment lands on the request's shift whatever its status by then; Paystack money is never in the drawer, so it isn't counted and never changes a submitted count (`expectedFor` ignores method `paystack`). It shows on the shift's detail after submit as "Paystack · not counted · ₦…" and in brick 15's shift report.
- **Events we don't act on** (another reference prefix, a charge from the hotel's own website, `refund.*`, transfers out): stored and marked processed `not_ours` or `ignored`; nothing posted; never in the matching queue.

**Matching and settlements (brick 11)**
- Method `paystack` is never a matching candidate and never appears in Desk payments.
- `paystack.settlements.sync` (pg-boss, daily at 06:00 and before `matching.run` for an account a connection pays into) fetches the connection's settlements from Paystack and stores them (`provider_settlements`: settlement id, settled date, net total, status).
- New automatic rule: a bank line on the connection's pays-into account equal to a settlement's net total, dated 0 to window days after its settled date, is set aside as **Paystack settlement** (new category, linked to the settlement, once per settlement). Set aside by hand offers **Paystack settlement** with the settlement's total beside the line; a reason only when they differ.

**Payment row and copy elsewhere**
- Folio payment row: "Payment · Paystack transfer" or "Payment · Paystack card · Visa ••••4081", badge **Confirmed by Paystack** (emerald), muted "Guest also paid the ₦2,000.00 Paystack fee"; "Different amount" in amber when so. Printed folio and receipt: the same line.
- Deposits held "Paid by": "Paystack transfer". Check-out passes for Paystack payments without a confirmation.
- **Void** a Paystack payment is refused ("Paystack payments can't be voided. Refund the guest instead."); refunds follow brick 10 (cash from your drawer or bank transfer to the guest, picking the Paystack payment as the original; the guest's fee isn't refunded: "The ₦2,000.00 Paystack fee isn't returned.").

### Organization isolation
- All new tables carry `organizationId`. The webhook resolves the organization and connection from the URL token only, never from the payload; the payload's metadata must agree or the event is stored with error `metadata_mismatch` and nothing posts. A request, connection or event id from another group answers "not found". Idempotency keys unique per organization.

### Property scoping
- Requests belong to a hotel (composite keys as brick 10). Every procedure takes the hotel and checks access; a PIN session acts only on its device's hotel. The connection belongs to a company: reading it follows Settings › Payments (hotels within access); changing it needs every active hotel of the company within access.
- **Hotel switch:** Take payment and the folio follow brick 10's hotel rule; switching away from a waiting sheet keeps the request waiting on the server ("The ₦301,900.00 transfer keeps waiting on Room 302's folio."). Settings › Payments with **All hotels** lists each company's Paystack card as the page already does.

### Permissions, limits and approvals
| Action | Permission (matrix row) | Limit | Without it |
|---|---|---|---|
| Show a Paystack account or QR, stop waiting, check now | `payment.take` (existing) + your own open shift here | – | "Open a shift to take payments." |
| Connect, change key, new webhook URL, pays-into, fee payer, fee rates, disconnect | `finance.setup` (existing row, renamed below), personal sign-in, all the company's active hotels within access | – | "Only finance or the owner can change taxes and payment setup. Ask your finance team." |
| Read the Paystack card | Settings › Payments readers (`rooms.setup`, `fx.enter`, `finance.setup`) | – | – |
| Demo controls (complete, different amount, expire) | `payment.take`, only on a `demo` connection, only when `DEPLOY_ENV` is `local` or `test` | – | not registered elsewhere |
- No new approval kind: nobody approves a Paystack payment; Paystack's verification replaces the person. Refunds keep brick 10's limits and approvals.
- Showing an account works in a PIN session; connecting is refused there (brick 3's rule for `finance.setup`).
- Behind the `front_desk` switch.
- **Matrix change:** rename "Set up taxes, payment methods, bank accounts and POS terminals (`finance.setup`)" to "Set up taxes, payment methods, bank accounts, POS terminals and Paystack (`finance.setup`)". No new row.

### Audit events
`recordAudit` in the action's transaction; never the secret key.
- `paystack.connected`, `.key_changed`, `.webhook_rotated`, `.settings_changed` (pays-into, fee payer, before/after), `.fee_rate_added`, `.disconnected` (reason): company, mode, Paystack business name, key ending; `exception: 'setup_changed'` and `liveProperty` when any hotel of the company is live.
- `payment_request.created` (folio, kind, applied, guest fee, gross, fee rate version, expiry, shift), `.stopped`, `.expired` (system), `.failed` (provider error code, no payload).
- `payment.not_recorded` (actor Paystack) when money arrives at or below Paystack's fee, so nothing could be posted: gross, actual fee, request id, masked reference, transaction id.
- `payment.taken` with `provider: 'paystack'`, `confirmedBy: 'paystack'`, `actor: 'system'`, `requestedBy` (member), channel, applied, guest fee, gross, actual fee, `amountDiffered`, `late`, request id, masked provider reference.
- `statement_line.set_aside` with category `paystack_settlement` and `how: 'auto'` (not an exception, as terminal settlements).
- Webhook signature failures and `metadata_mismatch` are logged and counted for Sentry alerting, not audit events (no actor).

### Leakage exceptions
- **Setup changed** (existing): every Paystack connection change on a live company's hotels, with who and when; connect, change key and disconnect also email the owners at once. This is the control that matters: whoever controls the key controls where guests' money goes.
- **Walk-in not paid** (existing): a walk-in's Paystack request that ended without a payment, as above. Superseded by brick 13b ([stage-1-stay-covered.md](stage-1-stay-covered.md)): a request that ends unpaid after a check-in or walk-in counted it writes **Not covered** (`stay.not_covered`, cause `paystack_lapsed`) when the stay is still not covered.
- **Refund** (existing): refunds of Paystack payments, unchanged.
- No new type. A Paystack payment removes the "transfer not confirmed" risk instead of reporting it. Owner's daily report (brick 16): cash collected includes Paystack, shown "Paystack ₦…"; differences between guest fees and actual fees are not exceptions.

### Offline behaviour
- Showing an account or QR, stopping and checking need a connection: offline, Bank transfer and Card open brick 10's offline forms (reference, Not confirmed) with "Paystack needs a connection. Record the transfer with its reference." Nothing Paystack-related is queued.
- A request already showing keeps its account number and countdown on screen offline ("You're offline. If the guest transfers, it's recorded when you're back."); the server records the payment regardless of the desk's connection.
- Paystack down or slow: flow D after 8 seconds. Webhooks missing: the server's checks record it within 2 minutes.

### Business date
- The request stores the business date it was made; the payment uses the hotel's business date when it's recorded (a transfer at 23:58 confirmed after night audit rolled the date lands on the new date). Fee rate version: the one in force on the request's business date, stored on it.
- Night audit (brick 13) doesn't wait on requests; they expire in 30 minutes.

### Tax lines
- None. The guest's fee is not a hotel charge and isn't on the folio as a posting: it is stored on the payment and shown as a note (Open question 3, legal check L2). Folio balance, revenue and the tax report are unchanged.

### Foreign currency
- Paystack here is NGN only. A foreign guest pays the naira amount; a foreign card's higher Paystack fee (3.9% + ₦100 for Visa, Mastercard and Verve; 4.5% for Amex, Paystack's published pricing) beyond the guest's fee is borne by the hotel and stored on the payment. Dollars in cash stay brick 10's flow.

### Availability locking
- Not relevant: nothing changes sellable rooms. Lock order for recording: reservation → shift FOR SHARE → folio → request FOR UPDATE (brick 10's order plus the request last).

### Empty, error and edge cases
- **No connection:** Settings card "Not connected" with **Connect Paystack**; the desk sees brick 10's forms, no mention of Paystack.
- **Key rejected / wrong mode:** "Paystack didn't accept this key. Copy it again from your Paystack dashboard." · "This is a test key. Kora Victoria Island is live; connect the live key."
- **Paystack's "Pass fees to customers" left on:** a card payment whose verified amount is above the gross asked is recorded (money arrived) with "Different amount", and the Paystack card shows "A guest paid more than Vento asked on 25 Nov. Turn off 'Pass fees to customers' in Paystack."
- **Two desks, one folio:** one waiting request per folio; the second desk sees the first.
- **Folio paid another way while waiting:** the guest's transfer still records; the folio has credit; refund per brick 10. Check-out is refused until the request is paid, stopped or expired.
- **Room move, Folio B, routing:** the request is bound to the folio, not the room; moving postings between folios doesn't touch it. A payment moved between a stay's folios after recording keeps its provider reference.
- **Deposit then cancellation or no-show:** the Paystack deposit is credit on Folio A like any deposit (brick 6/10 rules).
- **Post-audit:** a payment recorded after the roll is on the new business date; nothing reopens a closed date.
- **Duplicate and out-of-order events:** a second `charge.success` is a no-op; an event for a request not yet committed (impossible by order, still handled) retries with backoff for 10 minutes, then is stored with error.
- **Verify fails or Paystack 5xx during recording:** the job retries with backoff (5 attempts); the request stays waiting; nothing posts until Verify succeeds.
- **Large amounts:** Paystack's per-transaction limit errors read "Paystack can't take ₦25,000,000.00 in one payment. Split it into two payments."
- **Archived hotel or company:** no new requests; history readable.

## Behind the scenes
- **Folio postings:** one payment posting per Paystack payment; no fee posting. Reversals only by refund.
- **Night audit:** none; brick 13 may list waiting requests in its pre-checks.
- **Ledger (Stage 5):** the payment stores applied, guest fee, gross and actual fee, and settlements store net totals, so the ledger can post cash-in-transit at Paystack, Paystack fees (any shortfall as the hotel's expense) and the settlement to the bank.
- **Jobs (pg-boss):** `paystack.event` (per stored event, idempotent), `paystack.request.check` (scheduled per request), `payment_requests.expire`, `paystack.settlements.sync`; retries with backoff on 5xx and network errors only.
- **Notifications:** in app on the waiting sheet and card; owners emailed on connect, change key and disconnect of a live company's Paystack.
- **Provider interface** (`apps/api/src/providers/payments.ts`, like `EmailProvider`): `verifyKey`, `createTransferRequest`, `createCardRequest`, `verify(reference)`, `listSettlements(since)`, `verifyWebhook(rawBody, signature)`. `PaystackProvider` in `apps/api/src/integrations/paystack/` (client, webhook, jobs, mapping, as the `paystack` skill); `DemoProvider` (no network; requests complete only through the demo controls; settles each business date's demo payments at once, net of fees); `MemoryProvider` for unit tests. Domain code never imports `integrations/paystack`. The API refuses to start if a `demo` connection exists and `DEPLOY_ENV` is neither `local` nor `test`.
- **Data import (brick 17) and go-live:** nothing to import; finance connects on Day 0 (`going-live.md`).

### Data model sketch
All with `id` (UUID v7), `organizationId`, `createdAt`, `updatedAt`; money `numeric(14,2)` with currency.

| Table | Columns (beyond the above) | Keys and checks |
|---|---|---|
| `payment_provider_connections` | `entityId`, `provider` (`paystack`, `demo`), `mode` (`live`, `test`), `secretKeySealed`, `previousKeySealed`, `previousKeyUntil`, `keyLast4`, `businessName`, `webhookToken` (hash stored; token shown once per rotation and on the card), `paysIntoBankAccountId`, `feePayer` (`guest`, `hotel`), `status` (`active`, `disconnected`), `connectedBy`, `disconnectedAt`, reason | one active per entity; token hash unique |
| `payment_provider_fee_rates` | `connectionId`, `percent` (`numeric(6,4)`), `flat`, `flatWaivedBelow`, `cap`, `effectiveFrom` (date), `source`, `checkedOn` | unique (`connectionId`, `effectiveFrom`); never updated |
| `payment_requests` | `propertyId`, `folioId`, `reservationId`, `shiftId`, `memberId`, `deviceId`, `connectionId`, `kind` (`transfer`, `card`), `reference`, `applied`, `guestFee`, `gross`, `feeRateId`, `businessDate`, `status` (`waiting`, `paid`, `expired`, `stopped`, `failed`), `expiresAt`, `accountNumber`, `bankName`, `accountName`, `checkoutUrl`, `paymentId`, `idempotencyKey`, `stoppedBy` | partial unique (`folioId`) where `waiting`; unique `reference`; status only forward |
| `provider_events` | `connectionId`, `provider`, `type`, `providerEventKey`, `reference`, `rawBody` (jsonb), `receivedAt`, `processedAt`, `outcome` (`recorded`, `duplicate`, `not_ours`, `ignored`, `error`), `attempts`, `error` | unique (`connectionId`, `type`, `providerEventKey`) |
| `provider_settlements` | `connectionId`, `providerSettlementId`, `settledOn`, `netTotal`, `status` | unique (`connectionId`, `providerSettlementId`) |
| `payments` (brick 10) | method adds `paystack`; adds `providerChannel`, `providerReference`, `paymentRequestId`, `guestFee`, `grossPaid`, `providerFee`, `cardBrand`, `cardLast4`, `senderBank`, `amountDiffered`, `late` | unique (`connectionId`, `providerReference`); shift NOT NULL kept |
| `statement_set_asides` (brick 11) | category adds `paystack_settlement`, `providerSettlementId` | one per settlement |

### API procedures (oRPC, contracts in `@vento/shared`)
| Procedure | Input → output | Permission |
|---|---|---|
| `paystack.connection.get` | company → connection (no key), fee rates, webhook URL, last event received at | Payments readers |
| `paystack.connection.connect` / `.changeKey` / `.update` / `.rotateWebhook` / `.addFeeRate` / `.disconnect` | company; key; pays-into, fee payer; rate fields; reason → connection | `finance.setup`, personal sign-in |
| `paymentRequests.create` | idempotency key, id, hotel, folio or reservation, kind, applied → request (account or QR SVG, fee, gross, expiry) | `payment.take` + own open shift |
| `paymentRequests.get` | request → status, payment when paid | folio readers |
| `paymentRequests.stop` / `.check` | request → request | `payment.take` |
| `paymentRequests.demo` | request, outcome (`pay`, `pay_different`, `expire`) → request | demo connection, local/test only |
| `folios.get` (brick 10) | adds the folio's waiting request | unchanged |
| `POST /webhooks/paystack/:token` | raw body, signature → 200/401/404 | none (signature) |

Error codes: `PAYSTACK_NOT_CONNECTED`, `PAYSTACK_KEY_REJECTED`, `PAYSTACK_TEST_MODE_LIVE_HOTEL`, `PAYSTACK_UNAVAILABLE`, `PAYSTACK_AMOUNT_TOO_SMALL`, `PAYSTACK_AMOUNT_TOO_LARGE`, `PAYSTACK_ONE_LINE_ONLY`, `REQUEST_ALREADY_WAITING`, `REQUEST_NOT_WAITING`, `REQUEST_WAITING` (check-out, disconnect), `PAYSTACK_PAYMENT_NO_VOID`, `CONNECTION_OUT_OF_ACCESS`, brick 10's shift and folio codes, `IDEMPOTENCY_CONFLICT`, `PROPERTY_NOT_FOUND`, `PROPERTY_ARCHIVED`, `FEATURE_OFF`.

### Demo seed
- **Kora Hospitality Ltd:** a **Demo Paystack** connection (mode test, business name "Kora Hospitality Ltd"), pays into Zenith Bank ••••4471, fee paid by the guest, the default fee rates. Kora Victoria Island and Kora Ikeja GRA aren't live in the seed, so test mode is allowed.
- **Kora Hotels Abuja Ltd** and **Kora PH Ltd:** not connected (the connect flow and the no-Paystack desk can be tried).
- **Mr Rasheed Shittu** (402, arriving 26 Nov): a ₦150,000.00 deposit by Paystack transfer on 25 Nov, requested by Chiamaka on her open shift 1 (guest paid ₦152,000.00; fee ₦2,000.00), Confirmed by Paystack, on Deposits held as "Paystack transfer". Brick 9's differences and Chiamaka's open shift are unchanged (Paystack isn't counted).
- One **expired** transfer request on Mrs Dubois' Folio B (Chiamaka, 25 Nov, ₦100,000.00): the expired copy and that nothing posted.
- Demo settlement: ₦150,000.00 for 25 Nov; the seed writes `apps/api/src/seed/files/zenith-4471-paystack-26-nov-2026.csv` (one credit "PAYSTACK SETTLEMENT KORA HOSPITALITY" ₦150,000.00, dated the business date + 1, git-ignored) to import on Cash › Matching.
- Seed test asserts: no Paystack payment in the matching pool; the deposit's payment has a provider reference, guest fee and gross; the expired request has no payment; no secret key in any seeded row unsealed.

### Owner's review (what to try)
1. As Chiamaka on FD-VI-01 (PIN 2948): Front desk › In house › Mr Asante (405) → **Take payment** → **Card**: see "Paystack fee ₦322.34 · paid by the guest". **Show QR**; then in the demo box **Guest pays ₦14,822.34**: the row turns "Confirmed by Paystack" with the fee note, no manager.
2. Walk-in (W) for the Okoro family with **Bank transfer** → **Check in and show account**: the account, the countdown, **Copy details**. Demo **Guest pays a different amount**: see "Paystack received …, not …" and the balance. Try another with **Expire now**: "No transfer received by …".
3. While a transfer waits, try **Check out**: refused with "Wait for it or stop waiting." **Stop waiting**.
4. Turn off the network: Bank transfer opens the reference form with "Paystack needs a connection."; back online, it offers Show account again.
5. Cash › **Shifts** as Tunde (5072): Chiamaka's shift detail lists Paystack as not counted after her count; Cash › **Deposits held**: Mr Shittu's ₦150,000.00 "Paystack transfer".
6. As `kunle@kora.example`: Settings › Payments › **Paystack** for Kora Hotels Abuja Ltd: **Connect demo Paystack** (local only), pick the pays-into account, copy the webhook URL. On Kora Hospitality Ltd try **Change key** with a made-up key: rejected.
7. As Kunle: Cash › Matching › **Import statement** › Zenith ••••4471 › the `zenith-4471-paystack-26-nov-2026.csv` file: "1 Paystack settlement set aside"; it's under **Set aside**, not Bank lines; Mr Shittu's deposit never shows under Desk payments.
8. Optional, real Paystack test mode (no `.env` change: the key goes in the Connect sheet): connect Kora Hotels Abuja Ltd with your own `sk_test_…` key, make a booking at Kora Abuja, take a payment by Card and pay with Paystack's published test card: confirmed within 2 minutes although Paystack can't reach your laptop's webhook (the server's checks find it).
9. Phone (375px): the transfer account sheet, large account number, sticky Copy details.

## Reports
No new reports. From the fixed catalogue:
- **Revenue by department & payment method** (brick 15): method Paystack with its channel.
- **Cashier / shift report** (brick 15): Paystack payments per shift, listed as not counted.
- **Deposits held** (brick 15): Paystack deposits; credit paid after check-out under Needs a decision.
- **Owner's daily report** (brick 16): cash collected includes Paystack; setup changed lines for Paystack changes.
- Manager's flash "cash collected" includes Paystack.

## UI copy
- Methods: "Bank transfer" · "Card" · "POS terminal" · "Guest already transferred to Zenith ••••4471? Record it with the reference"
- Fee: "Paystack fee ₦2,000.00 · paid by the guest" · "Guest transfers ₦301,900.00" · "Guest pays ₦14,822.34" · "Paystack fee about ₦2,000.00 · paid by the hotel"
- Buttons: "Show account" · "Check in and show account" · "Show QR" · "Copy details" · "Copy link" · "Check now" · "Stop waiting" · "Show a new account" · "Take another payment" · "Record with reference" · "Done"
- Transfer sheet: "Transfer exactly ₦301,900.00" · "Account number" · "Bank" · "Account name" · "For this payment only · expires in 29:58" · "Waiting for the transfer…" · copied text "Kora Victoria Island · transfer exactly ₦301,900.00 to 9912345678, Paystack-Titan, Kora Hospitality Ltd. For this payment only, until 14:32."
- Card sheet: "Scan with your phone camera to pay ₦14,822.34 by card" · "Expires in 29:58" · "Waiting for the card payment…"
- Paid: "₦299,900.00 received · Confirmed by Paystack" · toast "₦299,900.00 received by Paystack transfer" / "₦14,500.00 received by Paystack card"
- Folio: "Payment · Paystack transfer" · "Payment · Paystack card · Visa ••••4081" · badge "Confirmed by Paystack" · "Guest also paid the ₦2,000.00 Paystack fee" · "Different amount" · waiting card "Waiting for ₦301,900.00 · Paystack transfer · asked by Chiamaka Eze at 14:02 · expires 14:32"
- Expired / stopped: "No transfer received by 14:32. If the guest paid late, Vento records it when Paystack confirms." · "No card payment by 14:32." · "Stopped waiting · Chiamaka Eze · 14:10"
- Different amount: "Paystack received ₦300,000.00, not ₦301,900.00", in amber, with "₦298,000.00 credited after the Paystack fee", "₦1,900.00 short of the ₦299,900.00 asked" and what is left to pay on the stay (the booking's total less everything paid, as the reservation page shows it; more than asked reads "more than", with the extra)
- Stop confirm: "Stop waiting for ₦301,900.00? If the guest transfers before 14:32, it's still recorded on this folio." → "Stop waiting" / "Keep waiting"
- Fallback: "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it." · offline "Paystack needs a connection. Record the transfer with its reference." · "You're offline. If the guest transfers, it's recorded when you're back."
- Errors: "Take the other payments first, then show the account for the rest." · "A ₦301,900.00 transfer is already waiting on this folio." · "A ₦301,900.00 Paystack transfer is still waiting. Wait for it or stop waiting." · "Paystack can't take ₦25,000,000.00 in one payment. Split it into two payments." · "Enter at least ₦100.00 for Paystack." · "Kora Hospitality Ltd's Paystack is in test mode. Ask finance to connect the live key." · "Paystack payments can't be voided. Refund the guest instead." · "The ₦2,000.00 Paystack fee isn't returned."
- Settings card: "Paystack" · "Guests pay by transfer and card through your own Paystack account; payments confirm themselves." · "Not connected" · "Connect Paystack" · "Connected · Live · Kora Hospitality Ltd · key ending 4f2a" · "Test mode" · "Secret key" (hint "From Paystack › Settings › API keys & webhooks. Shown once; Vento keeps it encrypted.") · "Paystack pays into" · "Who pays the Paystack fee" "The guest" "The hotel" · "Fee rates" "1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000 · from 29 Nov 2026 · paystack.com/pricing" · "Add fee rate" · "Webhook URL" · "In Paystack › Settings › API keys & webhooks, paste this as the Live webhook URL. Leave 'Pass fees to customers' off: Vento adds the fee itself." · "I've added it" · "Last event from Paystack 25 Nov 14:03" · "No events from Paystack yet. Check the webhook URL." · "Change key" · "Make a new URL" · "Disconnect Paystack" · "Paystack didn't accept this key. Copy it again from your Paystack dashboard." · "This is a test key. Kora Victoria Island is live; connect the live key." · "1 Paystack payment is still waiting. Try again after 14:32." · toasts "Paystack connected" · "Key changed" · "Paystack disconnected"
- Disconnect confirm: "Disconnect Kora Hospitality Ltd's Paystack? The desk goes back to recording transfers with a reference, confirmed by a manager or the bank statement." → "Disconnect Paystack"
- Owner email: as under Connection.
- Demo box (local only): "Demo Paystack · local only" · "Guest pays ₦301,900.00" · "Guest pays a different amount" · "Expire now" · Settings "Connect demo Paystack"
- Set aside category: "Paystack settlement" · import result "1 Paystack settlement set aside"

## Out of scope
- **Paystack refunds** through Paystack's Refund API: refunds stay brick 10's cash or bank transfer (Stage 4 adds them with booking engine cancellations).
- **Paystack Terminal** (Paystack's own card terminals with push payment requests): Open question 1; the interface leaves room for it.
- **Payment links sent to guests who aren't at the desk** (WhatsApp deposit requests, longer expiries), booking engine deposits, guest app payments, card tokens for guarantees and no-show charges (Stage 4, reusing this connection).
- **Moniepoint and OPay APIs** (terminal payments confirmed by provider API): statement upload stays (brick 11).
- **Dedicated virtual accounts** per guest or corporate account; city ledger payments by Paystack (brick 12 may reuse the request).
- **Subaccounts and split payments**; Vento never holds or routes money.
- **Ledger postings** for Paystack clearing and fees (Stage 5); the owner's report rendering (brick 16).
- Foreign-currency charges through Paystack; USSD, bank and QR channels on the card link.
- A setting per hotel to turn Paystack off while the company is connected.

## Open questions for the owner
All three answered by the owner on 2026-11-29 as recommended.
1. **Card at the desk: a link the guest pays on their phone, or Paystack's own card terminals?** Recommended: **the link with a QR code on the desk screen now; keep Moniepoint and OPay terminals as the "POS terminal" method for guests who want to tap their card; add Paystack Terminal in a small later brick if a pilot orders Paystack terminals.** Why: the link needs no hardware and works at every hotel on day one; the guest's own phone and bank OTP do the security. Paystack Terminal confirms a tapped card just as well, but each desk needs a new Paystack device and the hotel has to change its terminal provider. Note: decision 3 ("every desk card payment") then holds for Card, not for the hotel's existing terminals, whose payments are still matched from the report (brick 11).
2. **Whose Paystack account?** Recommended: **each company connects its own Paystack account; Paystack settles straight to that company's bank; Vento never touches the money.** Why: the money and the merchant agreement stay the hotel's, Kora's three companies keep their books apart, and Vento needs no payment licence. The alternative (Vento's own Paystack account with a subaccount per company, splitting each payment) gives one setup for every hotel, but makes Vento part of the money flow, with the CBN licensing and liability that brings.
3. **How does the guest's fee show on the bill?** Recommended: **not as a charge on the folio: the payment row and receipt say "Guest also paid the ₦2,000.00 Paystack fee"; the folio, revenue and taxes are unchanged.** Why: the fee is Paystack's charge for moving the money, collected by Paystack, not a hotel service; putting it on the folio would make it hotel revenue with VAT and consumption tax questions, and would inflate ADR and revenue. The alternative (a "Payment fee" charge on the folio with tax lines) only makes sense if finance or legal says the fee must be invoiced by the hotel (legal check L2).

**Legal checks (not owner decisions; before a live hotel uses Paystack):**
- **L1 · Surcharging.** The CBN's Guidelines on Operations of Electronic Payment Channels in Nigeria (2020) are reported to say a merchant shall not "charge a different price, surcharge a cardholder or otherwise discriminate against any member of the public who chooses to pay with a card or by other electronic means" (wording seen in press reports; the clause and its section must be read in the CBN's own PDF and any later circular). Paystack itself offers "Pass fees to customers" to Nigerian businesses. A lawyer confirms whether passing the fee to the guest is allowed for card, for Pay with Transfer, or for neither. If not, finance sets **Who pays the Paystack fee** to **The hotel**; nothing else changes. This could reverse owner decision 2.
- **L2 · Tax on the fee.** Whether a fee passed to the guest is part of the hotel's consideration for VAT and state consumption tax (Nigeria Tax Act 2025, the Lagos consumption tax law), and whether Paystack's fee to the hotel carries VAT the hotel can claim. Until confirmed, the recommended answer to question 3 keeps it off the folio.
- **L3 · NDPA.** Add Paystack to the processor list with what it receives (amount, our reference, ids; card and bank details the guest types on Paystack's page); retention of `provider_events` raw bodies (with card last 4 and sender bank) follows the payment records' retention, to verify.

## Changes needed in `docs/DOMAIN.md`
1. **Payment method** row: replace `card_online` (Paystack, from Stage 4) with "`paystack`: money collected through the owning company's Paystack account (at the desk from brick 11b; booking engine and guest app from Stage 4), recorded only after Paystack verifies it, channel transfer or card. Offered as Bank transfer and Card when the company is connected; not a per-hotel toggle."
2. **Payment** row: add "Paystack payments carry the provider reference, guest fee, gross paid and Paystack's actual fee, are confirmed by Paystack (never Not confirmed), land on the requester's shift whatever its status and are never counted in a blind count, can't be voided (refund instead), and are never matching candidates."
3. New terms (Folios, payments and the night audit): **Paystack connection** ("A company's own Paystack account: encrypted secret key, live or test, the bank account Paystack pays into, who pays the fee, versioned fee rates, a webhook URL. Set up by finance or the owner; changes on a live company are setup changed and email the owners."); **Payment request** ("A one-time Paystack transfer account or card link for one folio amount plus the guest's fee. Status `waiting → paid | expired | stopped | failed`. One waiting per folio; expires after 30 minutes; check-out waits for it."); **Guest fee** ("Paystack's fee added to what the guest pays, from the connection's fee rates; stored on the payment, never on the folio."); **Paystack settlement** ("Paystack's payout of a connection's payments into the bank, net of fees; set aside automatically on the statement.").
4. **Set aside** row: categories add "Paystack settlement".
5. **Deposits held** row: "also checked-out folios with credit (a Paystack payment recorded after check-out), under Needs a decision".
6. **Permissions matrix:** rename the `finance.setup` row to include Paystack; paragraph: "Showing a Paystack account or QR needs `payment.take` and your own open shift, works in a PIN session and needs a connection. Connecting Paystack needs `finance.setup`, a personal sign-in and every active hotel of the company within access."
7. **Exception** list: setup changed adds "Paystack connected, key changed, webhook URL changed, pays-into or fee payer changed, fee rate added, disconnected".
8. **Open questions:** replace "Payments: Paystack for cards and transfers…" with "Paystack at the desk: decided (owner, 29 Nov 2026, brick 11b); card method, account model and the fee's presentation per spec questions 1–3; surcharging and tax on the fee: legal checks L1–L2. Moniepoint and OPay APIs: later."

## Changes needed in walkthroughs (product-manager, same change as the build)
- `front-desk-morning.md` **step 9**: Stage 1 (brick 11b): "She picks Bank transfer, sees 'Paystack fee ₦2,000.00 · paid by the guest · Guest transfers ₦301,900.00', presses Check in and show account; Mr Okoro transfers to the one-time account; seconds later 'Confirmed by Paystack'. No reference typed, no wait for Tunde. *Behind the scenes:* `payment_request.created`, `payment.taken` (`confirmedBy: 'paystack'`) after Verify; the transfer is never in the matching queue."
- **Step 11b**: the ₦14,500.00 is paid by **Card** (QR on his phone) or the POS terminal; his ₦450,000.00 transfer of 24 Nov (recorded the old way) still needs Tunde or the statement.
- **Step 12**: "Paystack payments aren't counted; they're listed after the count as not counted."
- "What can go wrong" adds: **Paystack doesn't answer** (record with reference, confirmed by a manager or the statement); **the guest never pays** (expires, nothing posted, walk-in not paid if a walk-in); **wrong amount** (Paystack returns it, or Vento records what arrived with Different amount).
- "Becomes tests" adds the webhook signature, verify-before-record, idempotency, test-mode-on-live and fallback tests (`apps/api/src/integrations/paystack/**/*.test.ts`, `apps/web/e2e/paystack.spec.ts`).
- `going-live.md` Day 0: Kunle connects each company's Paystack, pastes the webhook URL in Paystack, leaves "Pass fees to customers" off; the owners get the email.
- `guest-stay.md`: deposit and check-out by Paystack transfer or card, with the fee shown before paying.
- `owner-morning.md`: setup changed line "Paystack key changed · Kora Hospitality Ltd · Kunle Ade · 09:14".
- `docs/journeys/README.md` demo world: the Demo Paystack connection, Mr Rasheed Shittu's Paystack deposit, the expired request on Mrs Dubois' Folio B, the Paystack settlement file.

## Changes needed in help, skills, inventory and `docs/ARCHITECTURE.md` (with the build)
- **Help:** new "Take a payment with Paystack", "Connect Paystack", "Why does the guest pay a fee?", "A Paystack payment didn't arrive"; update "Take a payment", "Check out", "Deposits held", "Why isn't this transfer matched".
- **`paystack` skill:** fees: replace "Paystack fees are recorded as an expense, not deducted from the guest's payment" with the guest-fee rule and the hotel's shortfall; credentials per company in the database (drop the global `PAYSTACK_SECRET_KEY`); webhook URL per connection token; the server's verify checks alongside webhooks; desk flows (Pay with Transfer, card link) beside the Stage 4 flows; `DemoProvider`.
- **`offline-sync` skill:** Blocked offline: "Paystack requests (the desk falls back to the reference form)".
- **`nigeria-compliance` skill:** processors list adds what Paystack receives; surcharging is a legal check, not a setting value.
- **`.env.example`:** `PROVIDER_SECRETS_KEY`, `PUBLIC_BASE_URL` (webhook URLs), `PAYSTACK_API_BASE` (default `https://api.paystack.co`), `PAYSTACK_CUSTOMER_EMAIL_DOMAIN`, `PAYSTACK_WEBHOOK_IPS` (optional), `PAYSTACK_TEST_SECRET_KEY` (opt-in test suite only). No values.
- **Screen inventory and `docs/design/CHANGES.md`:** Take payment's Paystack step, the waiting card, the Paystack card on Settings › Payments, the "Confirmed by Paystack" row (patterns, ui-designer to check). Deposits held's "Paystack can't appear until Stage 4" is lifted.
- **ARCHITECTURE:** `providers/payments.ts` and `integrations/paystack/`; the webhook route outside `/rpc` (raw body, no session); `recordProviderPayment` shared by webhook and checks; lock order; the sealed-secret helper shared with guest IDs.

## Tests (tester, with the build)
**API**
- `grossUp`: the three examples, the cap edge (fee exactly ₦2,000.00), the waiver edge (gross either side of ₦2,500.00), hotel pays, kobo conversion integer-only.
- Webhook: valid signature; invalid, tampered body, wrong connection's key, rotated key within and after 7 days; unknown token 404; duplicate event no-op; out-of-order; metadata of another organization stored with error and nothing posted; 200 within budget with the job doing the work.
- Recording: never without Verify success; Verify amount, currency or reference mismatch; different amount recorded with the flag; late after stop and expiry; checked-out folio credit on Deposits held; webhook and check job racing (200 runs: one payment); the payment on the request's shift after that shift is counted and closed, with the count unchanged; business date after a roll.
- Requests: one waiting per folio (race); own open shift required; test mode on a live hotel refused; provider timeout → failed and fallback; check-out refused while waiting; walk-in exception on expiry; void refused; refund of a Paystack payment through brick 10.
- Matching: Paystack payments never in the pool; settlement auto set aside once; manual Paystack settlement set aside.
- Connection: key never in responses, logs or audit (grep); sealed at rest; rejected key; `finance.setup` and access to every hotel of the company; PIN session refused; owner email on live changes; `setup_changed` only when live; demo connection refused to load outside local/test.
- Permissions, organization isolation and property scoping per procedure; feature switch.
- Opt-in suite against Paystack test mode (`PAYSTACK_TEST_SECRET_KEY`): create transfer and card requests, verify, list settlements.

**Web** (Vitest): fee lines and button labels; countdown; the waiting card states; the fallback after 8 seconds; offline opens the reference form.

**E2E** (`apps/web/e2e/paystack.spec.ts`, desktop and phone, `DemoProvider`): transfer paid, different amount, expired, stop waiting; card at check-out then Check out; check-out refused while waiting; offline fallback; Kunle connects demo Paystack; settlement import sets the line aside. `accessibility.spec.ts` gains the fee lines, the transfer sheet (waiting, paid, expired), the card QR sheet, the waiting card, the Paystack card (not connected, connected, connect sheet), light and dark, desktop and phone.

## Sources (checked 29 Nov 2026)
- Paystack, Transactions pricing: https://support.paystack.com/hc/en-us/articles/360009881920 (local 1.5% + ₦100, ₦100 waived under ₦2,500, capped at ₦2,000; international 3.9% + ₦100, Amex 4.5%) and "Can I pass the transaction charges to my customers?": https://support.paystack.com/hc/en-us/articles/360009973579
- Paystack, Pay with Transfer: https://support.paystack.com/en/articles/2128642 (one-time account; wrong amounts and late transfers refunded automatically within 24 hours) and https://paystack.com/docs/v2/payments/channels/pwt (`account_expires_at`, 15 minutes to 8 hours)
- Paystack Terminal, push payment requests: https://paystack.com/docs/v2/payments/in-person/physical-terminal/push-payment-requests
- CBN, Guidelines on Operations of Electronic Payment Channels in Nigeria (2020): https://www.cbn.gov.ng/Out/2020/CCD/Reviewed%20and%20Approved%20Guidelines%20on%20Operations%20of%20Electronic%20Payment%20Channels%20in%20Nigeria%202020.pdf (surcharge clause as reported by Vanguard, https://www.vanguardngr.com/?p=188506; to read in the original)
