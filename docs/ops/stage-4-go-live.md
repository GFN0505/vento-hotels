# Stage 4 for Vento users, and what go-live needs

*13 Dec 2026. Covers all ten Stage 4 bricks (merged). The specs in `docs/specs/stage-4-*.md` hold the detail; this page is the overview and the go-live checklist.*

## How it works for a hotel

Stage 4 lets a hotel sell beyond its front desk: on its own booking site, on OTAs, and in WhatsApp and Instagram chats. Every one of those bookings goes through the same booking service and room locks as the desk, so nothing is double-sold by accident. Everything below sits behind the `booking_engine` switch (site, channels, inbox, assistant) or the `guests_sales` switch (messages, profiles). The Vento team turns those switches on per hotel group.

### 1. Booking site (bricks 1–2)
- **GM, once:** opens **Rates & channels › Booking site** and sets:
  - the switch and the hotel's link (`/book/<hotel-slug>`)
  - check-in and check-out times and the cancellation text
  - phone and WhatsApp
  - a cover photo, and a photo and two lines per room type
  - which rate plans show on the site (corporate-only plans never do)
- **Payment choice per hotel:** Pay at the hotel, a deposit (first night or a percentage), or full payment through Paystack. Deposit and full payment need the hotel's company connected to Paystack in **Settings › Payments**.
- **Guest:** picks dates and sees the rooms left with all-in prices ("includes taxes and service charge"). They book with their name and phone, and pay on Paystack (card, transfer or USSD) if the hotel asks for money up front.
  - An unpaid booking holds its rooms for 30 minutes, then releases them.
  - Paystack's webhook is the only proof of payment.
  - The guest gets a private **Manage booking** link and can cancel while it's still free under the plan's policy.
- **Desk:** a "New booking on the site" notification. The booking lands on the tape chart with the source "Booking site".

### 2. Guest messages (brick 3)
- Three automatic messages, each switched on or off per hotel and editable under **Guests › Messages › Templates**:
  - a **confirmation** within a minute of booking
  - a **pre-arrival** message two days before, at 10:00 hotel time
  - a **review request** the day after check-out
- They go by WhatsApp first, then SMS if WhatsApp can't deliver, and by email when the guest has an address. A hotel with nothing connected still sends email.
- **Log:** every message with its status (Sent, Delivered, Read, Failed with the reason). **Send again** is on failed ones.
- A guest who replies STOP gets no more review requests. Service messages (confirmation, pre-arrival) still go.

### 3. Channel manager (bricks 4–5)
- **GM, once:** **Rates & channels › Channels**: connect Channex (property id and API key), then map each room type and rate plan to each OTA (Booking.com, Expedia, Airbnb…).
- **Out:** every change to availability, prices, Closed, Closed to arrival or Minimum stay goes to the OTAs: rooms within seconds, prices and restrictions about a minute after the last edit. The Rate calendar shows "Channels up to date" or the failure, with a sync log and **Full resync**.
- **In:** OTA bookings, changes and cancellations arrive as ordinary reservations (source OTA, the channel and its reference, "Paid by OTA" or "Pay at hotel"). A replayed booking never creates a duplicate.
- **Overbooking:** if an OTA sells a room the hotel no longer has, the booking is still recorded as **overbooked** and shown under **Needs you now** with who to call, and the OTAs get 0 for those nights. The GM relocates the guest or walks them.
- Not included: OTA virtual cards, commission tracking, the parity view.

### 4. Guest inbox: WhatsApp and Instagram (bricks 6–7)
- **Guest inbox:** one inbox for every WhatsApp and Instagram chat with the hotel, with unread counts in the menu.
  - Staff can **Take over**, **Hand back** or **Assign** a chat (all audited).
  - **Quick replies** and **New reservation** from a chat (source WhatsApp or Instagram).
- **Reply windows:**
  - **WhatsApp:** free replies for 24 hours after the guest's last message, then only the approved follow-up template.
  - **Instagram:** free replies for 24 hours, then a staff reply for up to 7 days, then closed.
- **Who sees what:** each person sees only the hotels they're allowed.
- **Data protection (NDPA):** chats are kept 12 months, and **Delete chat** (with a reason) removes one on request.

### 5. AI booking assistant (brick 8)
- **GM or owner, once:** **Rates & channels › Booking assistant**: reads the sample chats, writes "What guests should know" (parking, directions, pool hours…), sets a daily limit (300 by default) and turns it on. The booking site must be on first.
- **What it does:** answers chats with no handler in about 10 seconds, at any hour, and introduces itself as the hotel's assistant.
  - It quotes live prices only from the booking site's quote.
  - It sends a booking link with the dates and room filled in; the booking's source becomes WhatsApp or Instagram.
- **When it hands over:** for discounts, complaints, groups, payment problems, anything it's unsure of, any message that isn't text, and whenever the guest asks for a person or sends STOP. The chat then shows "Handed over by the assistant · reason", unread for staff.
- **Hard guards in code:**
  - A reply with an amount that isn't from the live quote is never sent; the chat is handed over instead.
  - Links other than the booking link or the hotel's own are blocked.
  - The assistant is silent once any staff member replies or takes over, until someone clicks **Let the assistant answer**.
- **Visibility:** **Recent answers** shows what it said and why.

### 6. Guest profiles (brick 9)
- **Guests:** one profile per person across the group. It shows stays at the hotels you may see, preferences, dated notes, VIP and Blacklisted. **Show** reveals the full phone and email, and every reveal is audited.
- **Possible duplicates:** compare two profiles and **Merge**; everything moves to the kept profile and the other is archived.
- **Blacklist:** set and lifted with a reason. A red banner shows at booking, check-in, walk-in, on the reservation and on the tape chart.
  - **Block blacklisted guests** per hotel stops the desk from booking or checking them in.
  - Site, OTA and chat bookings are never refused; they go under Needs you now.
- **Matching:** site, OTA and chat bookings join an existing profile when the phone or email points to exactly one profile and the first and last names both match.

### 7. Travel agents (brick 10)
- **Sales or GM:** **Guests › Travel agents** holds each agency, set up once for the group: contact, IATA number, and commission % (kept for the record only). Agencies can be archived.
- **Agent rates:** a rate plan set to "Linked accounts and agents only" can be linked to agents in the plan editor. Such plans never appear on the booking site, the channels or with the assistant.
- **Desk:** New reservation has an agent picker beside the corporate account picker; a booking takes one or the other.
  - Picking an agent sets the source to Travel agent and shows the agent's plans first.
  - The agency's reference is optional and can't be reused at the same hotel while a booking with it is active.
  - The commission % is copied onto the booking.
- **Agent page:** linked plans and the agent's bookings at the hotels you may see.
- **Not included:** commission reports and payouts, and billing agents through the city ledger (both Stage 5).

## What Vento must do before go-live

### Accounts and approvals (start early, they take weeks)
1. **Meta:** one Vento Meta app (WhatsApp Cloud API plus Instagram messaging), with business verification and **app review** for WhatsApp and Instagram messaging. Instagram's 7-day staff reply also needs Meta's Human Agent permission. Subscribe the webhooks to `{PUBLIC_BASE_URL}/webhooks/messages/whatsapp` and `/webhooks/messages/instagram`. Fallback if verification is slow: a hosted WhatsApp provider (decision 0039).
2. **Channex:** a production partner account (Channex certification with Vento's integration, and Vento's commercial terms with Channex). The steps and what to do for each test are in `docs/ops/channex-certification.md`. Switch `CHANNEX_BASE_URL` from staging to production.
3. **Resend:** a sending domain with SPF and DKIM verified, plus the webhook secret.
4. **Termii:** an account, the default sender ID "Vento", and registration of each hotel's own sender ID on request (it takes days).
5. **Anthropic:** an API key with billing and usage limits, and a budget per hotel (the daily limit caps the volume).
6. **Paystack:** nothing for Vento itself. Each hotel's company connects its own account (decision 0034). Set the Vento-owned `PAYSTACK_CUSTOMER_EMAIL_DOMAIN`.

### Production settings (server `.env`, never in the repo)
- `PUBLIC_BASE_URL` and `VITE_PUBLIC_ORIGIN`: the public address the webhooks, booking links and manage links use. This is the `book.<our domain>` decision.
- `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `TERMII_*`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `ANTHROPIC_API_KEY`, `CHANNEX_BASE_URL`, plus the existing Paystack, storage and encryption keys.
- The demo and mock providers (Demo WhatsApp, Demo Instagram, Demo channels, Send a demo message, the mock assistant model) run only on local and test servers. Confirm none are reachable in production.

### Checks before the first pilot
- Run the full e2e suite and CI green on main (only per-brick e2e has run; a few API tests time out under local load).
- Do a ui-designer pass on the Stage 4 screens (inbox, assistant settings, guests and profile, channels, travel agents), and a **security** audit of the new webhooks (Paystack, Channex, Meta, Resend, Termii), the public booking site and the assistant.
- Do one real end-to-end on each live provider in its sandbox or test mode:
  - a Paystack test payment
  - a Channex staging booking, change and cancellation
  - a WhatsApp and an Instagram message in and out
  - a real Claude conversation that gets a quote and a link, and one that hands over
- Write a privacy notice and a data-processing note covering Meta, Anthropic, Resend and Termii as processors (NDPA). Note that per-guest data export and erasure aren't built yet.
- Decide pricing. The WhatsApp, SMS and Claude costs are per message, so either include them or pass them on.

### Per hotel, at onboarding (Vento team)
- Turn on `booking_engine` and `guests_sales` for the group: `pnpm features on <group> …`
- Register the hotel's SMS sender ID with Termii, then `pnpm features sms-sender`.

## What each hotel must do at go-live
1. **Booking site:** photos, room texts, times, cancellation text, phone and WhatsApp; pick the plans to show; turn it on. Put the link on Instagram, Google Business and the WhatsApp profile.
2. **Payments:** connect the company's own Paystack account (live keys) if taking deposits or prepayment; choose pay at hotel, deposit or full.
3. **WhatsApp:** a verified Meta Business account and a number that isn't on the personal WhatsApp app. Get Meta to approve the confirmation, pre-arrival, review-request and follow-up templates. Connect it in **Guests › Messages › Channels**.
4. **Instagram:** a professional account; connect it on the same card.
5. **Messages:** review the three templates in the hotel's voice, set the review link and the reply-to email, and send a test.
6. **Channels:** a Channex property connected to its OTAs (the hotel's own OTA contracts stay theirs), the API key in Vento, and the mapping of room types and plans. Run a full resync, then **turn off the old channel manager**; two tools writing to the OTAs will fight.
7. **Assistant (optional):** read the sample chats, write "What guests should know", set the daily limit, turn it on. Tell staff that handed-over chats arrive unread.
8. **Travel agents (optional):** add the agencies that book for their clients and link their net rate plans.
9. **People and rules:** decide who answers chats (`inbox.answer`) and who may blacklist and merge, and whether to **Block blacklisted guests**. Merge the duplicates left from the import.
10. **Train the desk:** the inbox, Take over, and New reservation from a chat; overbooked alerts under Needs you now; the blacklist banner.
