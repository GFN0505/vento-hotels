# 0034 · Paystack confirms desk payments: one account per company, recorded only after Verify, fee off the folio

- **Date:** 2026-11-29
- **Status:** accepted

## Context
A transfer screenshot proves nothing, and the bank statement only arrives the next morning, so a guest paying by transfer waits while someone calls the GM; card payments on the hotel's terminals are confirmed only when finance imports the terminal report. The owner decided (29 Nov 2026) that Paystack confirms every desk transfer and card payment where the hotel's company has Paystack connected, with Paystack's fee paid by the guest (spec `stage-1-paystack-desk-payments.md`). Three things needed settling: whose Paystack account the money goes through, what counts as "paid", and where the guest's fee appears.

## Decision
1. **Each company connects its own Paystack account.** Paystack settles straight to that company's bank; Vento never holds or routes money and needs no payment licence. The secret key is sealed with decision 0031's envelope under its own key (`PROVIDER_SECRETS_KEY`), never returned, logged or audited; a webhook URL carries a per-connection token so the right key is chosen before the signature is checked and one company's URL never accepts another's events. On a live company every change is a setup changed exception, and connect, change key and disconnect email the owners at once: whoever controls the key controls where guests' money goes.
2. **Recorded only after Paystack verifies.** The webhook (fast) and the server's own checks every 2 minutes (certain, and how a laptop without a public URL works) both call one `recordProviderPayment`, which calls Verify Transaction by our reference and records only `success`, NGN, our reference; the webhook body's amount is never used. Unique keys on the event and the payment's provider reference make duplicates and races no-ops. The payment lands on the requester's shift as Confirmed by Paystack, never counted in the drawer, never a matching candidate, never voided (refunded instead). Money that arrives is always recorded: a different amount pays what reached the hotel and is flagged; a payment after Stop waiting or expiry is recorded as late.
3. **The guest's fee stays off the folio.** It is stored on the payment and shown on the payment row and receipt ("Guest also paid the ₦2,000.00 Paystack fee"); the folio balance, revenue, ADR and the tax report are unchanged. Paystack's actual fee may differ (a foreign card); the difference is the hotel's. Fee rates are versioned configuration per connection, seeded from Paystack's published local pricing. "Who pays the Paystack fee" is a per-company setting (default the guest) so the hotel can comply at once if the surcharging legal check (spec L1) says it must pay.
4. Every provider sits behind `PaymentProvider` (decision 0011): `PaystackProvider` over fetch in `integrations/paystack/`, `DemoProvider` with no network for local servers and tests (the API refuses to start with a demo connection elsewhere), and an in-memory stand-in for unit tests.

## Consequences
- Paid means paid: no manager confirmation, no reference typed, and no Paystack money in the matching queue's Desk payments; Paystack's settlement on the statement is set aside by itself.
- Check-out waits while a request is waiting; disconnecting waits until none is.
- Desks still need brick 10's reference forms: Paystack down, offline, or a guest who paid the old way.
- Stage 4 (booking engine deposits, guest app payments, WhatsApp payment links) reuses the connection, the provider interface, the webhook and the recording service; Paystack refunds through its Refund API come with it.
- Before a live hotel uses Paystack: the surcharging (L1), tax-on-the-fee (L2) and NDPA processor (L3) checks.

## Alternatives considered
- Vento's own Paystack account with a subaccount per company: one setup, but Vento joins the money flow with the licensing and liability that brings.
- Trusting the webhook body: one call fewer, but a forged or replayed body would post money; Verify with the connection's key is the proof.
- A "Payment fee" charge on the folio: makes Paystack's fee hotel revenue with VAT and consumption tax questions, and inflates ADR; only if legal check L2 says the hotel must invoice it.
- Paystack Terminal for cards at the desk: needs new devices at every desk; the QR link works on day one (a later brick if a pilot orders terminals).
