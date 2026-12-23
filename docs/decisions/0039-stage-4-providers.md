# 0039 · Stage 4 providers: Channex, Meta, Resend, Termii, Claude

- **Date:** 2026-12-08
- **Status:** accepted; email superseded by 0049 (ZeptoMail)

## Context
Stage 4 needs a channel manager (decision 0010 left it open), a WhatsApp and Instagram messaging provider, email and SMS providers, and a model for the booking assistant. The Stage 4 plan (`docs/specs/stage-4-plan.md`, ⚑ 1–8) compared them; the owner took every recommendation on 8 Dec 2026.

## Decision
- **Channel manager:** Channex, behind `ChannelProvider`, with the `mock` provider for tests and demos.
- **WhatsApp and Instagram:** Meta's WhatsApp Business Cloud API and Instagram messaging directly, through one Vento Meta app; each hotel links its own number and professional account.
- **Email:** Resend behind `EmailProvider`. **SMS:** Termii behind `SmsProvider`.
- **Booking assistant:** a Claude model through the Anthropic API behind an `AssistantModel` interface (Sonnet first, Haiku if cost per conversation matters); conversations kept 12 months, deleted on request.
- **Booking site:** one link per hotel on our domain; per hotel, pay at the hotel, a deposit or full prepayment through Paystack, with unpaid holds released after 30 minutes. Restrictions online and on channels are `closed`, `closed_to_arrival` and `min_stay` only. OTA virtual cards stay out.

## Consequences
- Each provider's current docs are the source of truth when its brick is built; prices, Nigerian OTA coverage (Hotels.ng) and certification are verified then.
- Switching any of them later is a new adapter, not a domain change.
- If Meta business verification is too slow for a pilot, a hosted WhatsApp provider (Termii, Twilio, 360dialog) is the fallback, behind the same interface.

## Alternatives considered
- SiteMinder: safer name, slower and costlier partner onboarding.
- A reseller for WhatsApp: faster to start, adds a markup and a second account per hotel, and doesn't cover Instagram.
- Custom domains per hotel from day one: certificates and support per hotel for little gain before a pilot asks.
