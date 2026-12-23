# 0049 · Email on ZeptoMail

- **Date:** 2026-12-23
- **Status:** accepted
- **Supersedes:** the email line of 0039 (Resend). Everything else in 0039 stands.

## Context
The owner already sends Vento ERP's email through Zoho ZeptoMail and wants one email provider across Vento products. Vento Hotels sends every email (sign-in links, guest messages, statements and invoices with PDF attachments) through `EmailProvider` (decision 0011), so the switch is a new adapter.

## Decision
- **ZeptoMail** behind `EmailProvider` on servers, set by `ZEPTOMAIL_API_KEY`, `ZEPTOMAIL_API_URL`, `ZEPTOMAIL_FROM_ADDRESS` and `ZEPTOMAIL_FROM_NAME` (the same names Vento ERP uses). The key lives only in the server's `.env` or secret store, never in the repo.
- Vento Hotels may share Vento ERP's ZeptoMail key and sending domain (the owner's choice). Then the two products share one sender reputation and one monthly quota, and a key rotated for one must be updated in both.
- Guest messages keep the hotel's name as sender name and its email as reply-to.
- Every hotel sends from its own address, booking site or not (owner, 23 Dec 2026): its **email sender** (`properties.email_sender`) on the sending domain, with the hotel's name as sender name (Kora Victoria Island <kora-victoria-island@ventohotels.com>), the domain being that of `ZEPTOMAIL_FROM_ADDRESS`. The sender has a booking-site slug's shape and is unique across every group, so two hotels never share an address. Migration 0099 gave existing hotels their booking-site slug, or else their name as a slug with -2, -3… on a collision (oldest first); a new hotel gets its name the same way when it's added. Renaming the hotel or setting or changing its booking-site link later keeps the sender, so the address guests and suppliers know never moves. Role and shared addresses (no-reply, bookings, postmaster, support…) are never a hotel's: such a name gets -hotel. Not shown in the app for now.
- **White-label sender** (owner, 23 Dec 2026): a hotel can send from its own domain instead, e.g. Kora Victoria Island <reservations@korahotels.com>, stored as `properties.email_from_address`. Only the Vento team sets it, with `pnpm features email-sender <group> <hotel> <address|default> --reason "…"` (the same lookup as `sms-sender`: the hotel's id, booking prefix or name; audited `property.email_sender_changed` as the Vento team, with before, after and reason; `default` clears it), after ZeptoMail has verified that domain. Every hotel email then goes from it with the hotel's name (`EmailMessage.fromAddress`, used by the ZeptoMail and Resend adapters when it is a plain valid address); reply-to doesn't change. Nothing checks the domain when it's set: if ZeptoMail refuses it, each email fails with ZeptoMail's reason like any refusal, never falling back to the shared domain silently. Without it the hotel sends from its email sender on the shared domain.
- Hotel emails: guest messages and their tests, purchase orders, and the owners' alerts about one hotel (guest transfer account changed, night audit stopped). Company letters (city ledger statements and reminders, payslips), the Paystack and supplier bank-detail alerts (a company's or the group's), sign-in, invites and the owner's group report keep the shared address (`no-reply@…`) and their names. Queued emails carry the sender name, sender and reply-to through the `email.send` job.
- Delivery updates (delivered, bounced, complaints) come from ZeptoMail's webhooks, verified, into the same message ledger Resend's webhook fed.
- The Resend adapter stays in the code as a fallback. ZeptoMail wins when both keys are set; neither set means the console or folder locally, and a refusal on servers, as before.

## Consequences
- ZeptoMail has no idempotency key, so a retried job must not send twice: the message ledger's own status guards the retry. Guest messages, city ledger letters and payslips mark a row as sending just before the call; a retry that finds a stale mark, or a send whose outcome is unknown, fails it "Check before sending again" for a person to decide.
- A timeout, a dropped connection and a 502, 503 or 504 (a gateway answering for ZeptoMail) count as unknown outcomes, never retried. A 429 and any other 5xx are retried. A 4xx is a refusal.
- The webhook signature (`producer-signature`: `ts`, `s`, `s-algorithm`) and its `ts` in milliseconds follow the docs, which show no full sample; check both against the first real ZeptoMail webhook on staging.
- ZeptoMail's current API docs are the source of truth for the request shape, attachments and webhook signing when the adapter is built.
