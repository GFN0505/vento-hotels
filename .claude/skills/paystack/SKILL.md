---
name: paystack
description: How this project integrates Paystack — booking engine deposits and prepayments, guest app folio payments, bank transfers, card tokens for guarantees, webhooks, verification, kobo conversion, reconciliation queue, refunds on cancellation, and testing. Use for any code that talks to Paystack or records online payments.
---

# Paystack integration

Always confirm endpoints, payloads, event names and limits against the current docs at https://paystack.com/docs before writing code. This file describes *our* rules; Paystack's docs are the source of truth for *their* API.

## Architecture
```
apps/api/src/integrations/paystack/
  client.ts        PaystackProvider: typed fetch wrapper for one connection's key (8 s timeout, one retry on network errors and 5xx)
  webhook.ts       Hono route /webhooks/paystack/:token: token → connection → signature → store raw event → enqueue → 200
  mapping.ts       kobo <-> decimal naira, Paystack's transaction and settlement payloads -> ours, HMAC-SHA512
apps/api/src/paystack/   domain: connection, requests, recordProviderPayment, events, checks, settlements, demo box
apps/api/src/providers/payments.ts   the PaymentProvider interface; demo-payments.ts (DemoProvider), memory-payments.ts (tests)
```
Provider code stays behind the `PaymentProvider` interface (`verifyKey`, `createTransferRequest`, `createCardRequest`, `verify`, `listSettlements`, `verifyWebhook`). Domain code (reservations, folios, `paystack/`) never imports from `integrations/paystack` directly.

Paystack is per **entity** (the legal company that owns the property), decision 0034: each company connects its own Paystack account in Settings › Payments (`payment_provider_connections`, one active per company). The secret key is checked with Paystack, **sealed in the database** with `PROVIDER_SECRETS_KEY` (decision 0031's envelope), never returned to a client, logged or put in an audit event ("key ending 4f2a" only). There is no global `PAYSTACK_SECRET_KEY`. Never mix settlements across entities. **DemoProvider** (no network; payments only through the demo box) is allowed on local servers and tests only; the API refuses to start with a demo connection elsewhere.

## Money conversion
- Paystack amounts are **integer kobo**. `₦125,000.00` ⇄ `12500000`.
- Convert with the decimal library only: `toKobo(d) = d.times(100).toFixed(0)` and assert it's an integer. Never `Math.round(x * 100)` on a float.
- Paystack here is **NGN only**. A USD rate plan paid by card is charged in NGN at a recorded FX rate (rate, source, date stored on the payment), or not offered online. Confirm current multi-currency support in Paystack's docs before changing this.

## Flows
Every transaction is initialized with our own `reference` and `metadata` (`organizationId`, `propertyId`, `entityId`, plus the target ids below; ids only, never the guest's name, phone or email, and the customer email is `{reference}@{PAYSTACK_CUSTOMER_EMAIL_DOMAIN}`). The reference prefix tells the job what the money is for.

0. **At the desk (brick 11b, `vh_<requestId>`):** a payment request on a folio for the applied amount plus the guest's fee. **Bank transfer** uses Pay with Transfer (Charge API, `bank_transfer` channel, `account_expires_at` 30 minutes): a one-time account shown on the sheet. **Card** uses Initialize Transaction with `channels: ['card']`: the link as a QR code (an SVG made on the server) the guest scans and pays on their phone. One waiting request per folio; check-out waits for it. The payment lands on the requester's shift as Confirmed by Paystack, never counted, never voided, never a matching candidate.

1. **Booking engine deposit or prepayment** (`bkg_<reservationId>_<nonce>`): the amount comes from the rate plan's deposit rule (first night, % of stay, full prepayment), computed on the server, never from the client. The reservation is held `tentative` with its inventory locked for a short hold window; on verified success it becomes `confirmed` and the money is recorded as a **deposit** on the reservation. If the hold expires before payment, release the inventory; a late success for an expired hold goes to the reconciliation queue (re-book if availability allows, otherwise refund).
2. **Guest app folio payment** (`fol_<folioId>_<nonce>`): the guest pays the current folio balance or a part of it. On verified success, post a `card_online` **payment** to that folio. Re-check the balance at posting time; an overpayment stays as a credit on the folio, it is not silently refunded.
3. **Bank transfer**: use Paystack's transfer/bank-transfer payment channel on the same checkout (or a dedicated virtual account per corporate account if we adopt it; check current product availability). Transfers are matched by reference; anything without a reference we can trust goes to the reconciliation queue.
4. **Card on file for guarantees**: a successful charge returns a reusable `authorization` (authorization code, last 4, card type, bank, expiry). Store **only** that token and display fields on the guarantee. Use it later for no-show or late-cancellation penalties per the policy the guest accepted, via Charge Authorization, with its own reference (`pen_<reservationId>_<nonce>`). We never see, log or store a PAN, CVV or expiry from the card form; Paystack's hosted checkout or inline popup collects it. Check current Paystack rules on reusable authorizations and minimum verification charges.
5. **Verification:** never trust the redirect, the client callback or the webhook alone. `recordProviderPayment` calls Verify Transaction and records only `status === 'success'`, currency `NGN` and our reference; the webhook body's amount is never used. At the desk, an amount different from what we asked is recorded as what arrived (applied = received − Paystack's fee) and flagged "Different amount"; money that arrived is always recorded. The **server's own checks** (`paystack.requests.check`, every minute: about 1 minute after the request, then every 2 minutes until 10 minutes after expiry) call the same function, so a payment is confirmed within 2 minutes with no webhook at all (how `pnpm dev` works).

## Webhooks
- The webhook URL is per connection: `{PUBLIC_BASE_URL}/webhooks/paystack/{token}` (a random 32-byte token; its SHA-256 is the lookup). The token picks the connection, so the right key is chosen before the signature is checked and the organization never comes from the payload; metadata naming another organization is stored with `metadata_mismatch` and nothing posts. **Make a new URL** rotates it.
- Verify `x-paystack-signature` = HMAC-SHA512 of the **raw body** with the connection's secret key (and the previous key for 7 days after Change key), using a timing-safe compare. Read the raw body before any JSON parsing. Reject otherwise (401, logged with the connection id only).
- Optionally allow-list Paystack's published webhook IPs (check the docs for the current list).
- Store every event first (`provider_events`: id, provider, type, reference, raw JSON, received_at, processed_at, error, attempts).
- Unique on `(connection, event type, Paystack transaction id)` so duplicates are no-ops. Handle events arriving out of order (e.g. a refund event before the charge was processed: retry later, don't fail).
- Respond 200 quickly, do the work in a background job with retries and backoff.
- Recording is idempotent: the payment posting has a unique `(provider, providerReference)`; re-processing the same event never posts twice.
- The job runs in one transaction: verify → post payment / record deposit → update reservation status → mark event processed.

## Reconciliation
- Anything that can't be matched with certainty (unknown reference, amount mismatch, expired hold, closed folio, missing metadata) goes to the **Unmatched payments** review queue with the raw event: the payment matching queue (Cash › Matching, brick 11, `apps/api/src/matching/`), whose lines Paystack's settlement feed will add to (Stage 4). Never guess and never post to "a likely folio".
- `paystack.settlements.sync` fetches each connection's settlements daily (and before matching runs for the account it pays into); a bank line on the pays-into account equal to a settlement's net total, 0 to window days after it, is set aside as **Paystack settlement** automatically (brick 11).
- **Fees (decision 0034):** Paystack's fee is added to what the guest pays (the **guest fee**, from the connection's versioned fee rates and the shared `grossUp` helper; the server recomputes) unless the company's "Who pays the Paystack fee" is The hotel. The guest fee is stored on the payment and shown on the payment row and receipt, **never posted to the folio** (not hotel revenue; folio balance, ADR and taxes unchanged). Paystack's actual fee is stored too; any shortfall (a foreign card's higher fee, rounding) is the hotel's expense in the ledger (Stage 5). Surcharging is a legal check (`nigeria-compliance`), not a code constant.
- Deposits paid online are recorded against the **business date** of the property when posted, not the Paystack timestamp.

## Refunds
- Refunds follow the reservation's **cancellation policy** as accepted at booking (stored on the reservation, not looked up from the current plan). The service computes refundable = paid − penalty; the penalty posts as a charge with its tax lines; the refund amount is shown to the agent before confirming.
- A refund needs the `refund` permission **and** a reason, and is logged.
- Create the refund through Paystack's Refund API with our own reference, then record a reversing payment posting linked to the original when Paystack confirms (`refund.processed` or verify). Pending/failed refunds stay visible on the folio.
- Never edit or delete the original payment. Partial refunds are allowed; the sum of refunds can never exceed the original amount (checked in the DB and the service).

## Testing
- Use test secret keys and Paystack's published test cards and test bank details only. Never a real card.
- Unit-test kobo conversion, signature verification (valid, invalid, tampered body), duplicate and out-of-order events, amount and currency mismatches, expired holds, overpayment, refund caps.
- Webhook tests post a recorded fixture body with a signature computed from the test secret.
- Service tests use `MemoryPaystack` (harness): keys the test adds are accepted, Verify returns what the test says the guest paid. E2E uses Demo Paystack (`paymentRequests.demo`: pay, pay a different amount, expire). One opt-in suite runs against Paystack test mode with `PAYSTACK_TEST_SECRET_KEY`.

## Env vars (document in `.env.example`, no values)
`PROVIDER_SECRETS_KEY` (seals the per-company keys), `PUBLIC_BASE_URL` (webhook URLs), `PAYSTACK_API_BASE` (default `https://api.paystack.co`), `PAYSTACK_CUSTOMER_EMAIL_DOMAIN`, `PAYSTACK_WEBHOOK_IPS` (optional), `PAYSTACK_TEST_SECRET_KEY` (opt-in test-mode suite only). Secret keys live per company in the database, sealed; never in env.
