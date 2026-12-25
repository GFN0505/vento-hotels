# AI booking assistant

- **Status:** built (Stage 4 brick 8, 13 Dec 2026)
- **Stage:** 4 (brick 8 of `stage-4-plan.md`)
- **Module:** Booking Engine & Channel Manager (sub-feature `booking_assistant`, off by default; a paid add-on the Vento team switches on per group (decision 0021), added 23 Dec 2026. Off: the settings tab is hidden, saving is refused with "This isn't switched on for your group", and the assistant answers no chat even where a hotel turned it on earlier. The model is the server setting `ASSISTANT_MODEL`, default `claude-sonnet-5-5`.)
- **Walkthroughs:** `docs/journeys/direct-booking.md` (a chat answered by the assistant that ends in a booking link, and one handed to staff); golden thread "Stage 4 is done when" line on the assistant
- **Screens:** none designed. **Booking assistant** settings (a short page under Rates & channels: switch, "what to know" text, daily cap, sample chats); the Guest inbox (bricks 6–7) shows the assistant's messages, an "Assistant is answering" state and **Take over**. Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0039 (a Claude model through the Anthropic API behind an `AssistantModel` interface; conversations kept 12 months, deleted on request), 0021 (`booking_engine` switch), 0011 (providers behind interfaces with a mock).

- **Stage 6 (25 Dec 2026):** staff, not the assistant, can ask for a guest's details and send a booking back with a payment link (`stage-6-book-from-chat.md`). The assistant still never books or collects details.
## Problem
Guests message at night, on weekends and during the check-in rush, and the same five questions (price, check-in time, directions, parking, what's included) wait for a person. Slow answers lose direct bookings to OTAs. The hotel wants an assistant that answers at once in its voice, from its own facts and live availability, sends a booking link, and steps aside for a person whenever it should.

## Persona and job
- **Guest:** asks on WhatsApp or Instagram and gets a correct answer and a link in seconds.
- **GM / owner** (Tunde, Adaeze), once: reads the sample chats, writes "what to know", turns it on, sets the daily cap; checks the log when something looks off.
- **Front desk** (Chiamaka): sees handed-over chats as unread and assigned to nobody, takes over with one tap.

## Success looks like
- A guest's question is answered within 20 seconds, 24 hours a day.
- Zero invented prices or policies: every price comes from the live quote tool, every policy from the hotel's setup or "what to know" text.
- Every discount ask, complaint, group request, uncertain answer or "talk to a person" is handed over, never answered by the assistant.

## User flow
1. Tunde opens **Rates & channels › Booking assistant**: reads two sample chats (one ending in a link, one handed over), writes "what to know" (parking, airport pickup, pool hours, directions), sets the daily cap (default 300 assistant messages), turns it **On** for Kora Victoria Island (personal sign-in, audited).
2. At 23:40 Ada writes on WhatsApp: "Hi, do you have a room for 20–22 Dec? 2 adults. Is breakfast included?" The assistant answers in about 10 seconds. Its first message in a conversation starts with "Hi, I'm Kora Victoria Island's assistant. The team can read this chat." It quotes the Deluxe King and Executive King with the all-in price for the two nights from live availability and says whether breakfast is in each plan. Then it sends a short link to the booking site with the dates, guests and room prefilled.
3. Ada books on the site and pays through brick 2. The reservation's channel is **WhatsApp**, and the chat shows "Booked VI-2612-0xxx".
4. Another guest writes "Can you do ₦60k instead? We're 15 people for a wedding." The assistant answers once with "I'll get someone from the team to help with that." and hands over. The chat shows **Handed over · discount and group**, is unread, and has no handler. Chiamaka takes over (1 click). From then on the assistant stays silent in that chat until someone hands it back.
5. Staff can take over any chat at any time. The assistant never answers a chat that has a handler.

## Acceptance criteria

### Main path
- **When it answers:** the assistant answers an inbound text message when the hotel's assistant is on, the `booking_engine` switch is on, the conversation has no handler and isn't handed over, the daily cap isn't reached, and the reply window is open. It runs in a pg-boss job after ingest, debounced 5 seconds so that several quick messages get one answer, and is idempotent per inbound message id. Non-text messages get "I can only read text here. I'll pass this to the team." and a hand-over.
- **Model:** the `AssistantModel` interface has an Anthropic adapter on the official `@anthropic-ai/sdk` (the Messages API with a manual tool loop that Vento hosts). The model is `claude-sonnet-5-5`, as decision 0039 chose, with adaptive thinking and effort `low`, server-side refusal `fallbacks: "default"`, a cached system prompt (the hotel's facts first, then the volatile parts), at most 4 tool rounds and a 30-second timeout. A refusal, timeout or error hands over: "I'll get someone from the team to help." The platform key is `ANTHROPIC_API_KEY` in env (documented in `.env.example`). A **mock** model plays scripted tool calls for tests, local dev and the demo, so `pnpm dev` needs no key.
- **What it knows:** only the hotel's setup goes into the system prompt: name, address, phone, check-in and check-out times, the cancellation text from the booking site, room types and what each rate plan includes, the hotel's "what to know" text (max 4,000 characters), and today's business date. The last 20 messages of the conversation are sent, and nothing from other guests or other hotels.
- **Tools (read-only plus one):**
  - `check_availability(arrival, departure, adults, children)` returns room types with rooms left and the all-in total from the booking site's quote (same rules, restrictions and plans as brick 1).
  - `build_booking_link(arrival, departure, adults, children, roomTypeId?, ratePlanId?)` returns the booking site link with those prefilled, `channel=whatsapp|instagram` and the chat's random reference. The site takes the reservation's source only from a chat that reference finds at the same hotel in the same group; `channel` alone is never trusted (a booking without a known chat is `booking_engine`). The booking's guest becomes the chat's profile only when the chat has none and the booking's phone is the chat's WhatsApp number; an Instagram chat is never linked this way. A room type or plan the hotel's site doesn't sell (another hotel's, made up) is refused and handed over as `unsure`.
  - `hand_over(reason)` takes one of `discount`, `complaint`, `group`, `unsure`, `asked_for_person`, `payment`, `other`.

  No tool changes data except building a link, and a hand-over is recorded by Vento, not by the model. Tool inputs are validated with zod; malformed input hands over as `unsure`. A stay the site can't take (more than 30 nights, past dates) or more than 4 rooms counts as a group and hands over.
- **Rules in the prompt, enforced in code where possible:**
  - It says it is an assistant.
  - Prices come only from `check_availability` in the same turn. Before sending, the reply is checked strictly (`replyProblem` in `@vento/shared`): any money-like amount (₦, N, NGN, naira, k, thousand, million, $, £, € and similar, spaced or separated any way) must equal a quoted total, and any other number of 4 or more digits or with thousands separators must be a quoted total, a number from this turn's tool inputs (a year) or one in the hotel's facts (its phone, however written, or address). Otherwise it isn't sent and the chat is handed over as `price_check`.
  - Links: only the booking link built in this turn or a link in the hotel's facts (a map link). Any other link hands over as `unsure`.
  - It never gives or promises a discount, never asks for or accepts card numbers, IDs or BVN, and keeps replies under 600 characters in plain language.
  - It hands over for discounts, complaints, groups (more than 4 rooms or an event), payment problems, anything not in its facts, and whenever the guest asks for a person, including STOP, which brick 3 still handles. STOP and asks for a person (agent, human, manager, a person, someone, receptionist, call me) are matched in code before the model is asked, and hand over as `asked_for_person`.
- **Hand-over:** the conversation is marked handed over with the reason, unread for staff, and gets a system line "Handed over by the assistant · <reason>". The assistant stays silent until a person clicks **Let the assistant answer** (hand back), which is audited. A reply from a person (with or without Take over) silences it the same way.
- **Kill switch and cap:** the per-hotel switch takes effect at once (in-flight jobs check again before sending: under the chat's lock, the handler, hand-over, switch, booking engine, site, the 24-hour window, the channel still connected and the cap). A reply stuck at Sending is marked Failed by the same 2-minute rule as a person's. The daily cap counts assistant messages per hotel per business date. When it's reached, chats go to staff as normal unread, and the GM gets a notification "Assistant reached today's limit".
- **Log:** every assistant reply is a chat message marked **Assistant**. A per-turn record keeps the tools called, inputs and outputs, tokens, model, latency and the outcome (answered, handed over and why, blocked price, error). It is visible on the settings page as **Recent answers** (last 50) to people who can set it up. Records follow the conversation's retention and Delete chat.
- **Retention (NDPA):** as bricks 6–7: 12 months, and deleted with the chat. Only the message text and hotel facts go to the model, never the guest's phone or profile. The privacy text says an assistant may answer.

### Organization isolation
- Each job loads the conversation by id together with its organization and hotel. Tools take no hotel or organization argument; they use the job's hotel. Another group's ids give "not found" (tested).

### Property scoping
- Settings and Recent answers need **Set up booking assistant** at that hotel. An Ikeja-only member can't see or change Victoria Island's assistant (tested).

### Permissions, limits and approvals
- New matrix row **Set up booking assistant** (GM, group admin, owner; personal sign-in). Take over and hand back from the inbox need `inbox.answer` (brick 6). No approvals.

### Audit events
- `assistant.turned_on` and `assistant.turned_off` (who), `assistant.settings_changed` (before and after of the text length and cap, not the text), `conversation.handed_back_to_assistant`. Assistant hand-overs are recorded on the conversation, not as audit events.

### Leakage exceptions
- None. A blocked price reply shows under Recent answers.

### Offline behaviour
- Server-side. The settings page needs a connection.

### Business date
- Quotes and the cap use the hotel's business date.

### Tax lines
- Prices are the booking site's all-in prices (decision 0032).

### Foreign currency
- NGN only. A guest asking for another currency is handed over (`unsure`).

### Availability locking
- None. The assistant only quotes, and the booking site books with the existing locks.

### Empty, error and edge cases
- Assistant off: chats behave as bricks 6–7. No rooms for the asked dates: it says so and offers to pass the chat to the team. The booking site is off for the hotel: the assistant can't be turned on ("Turn on the booking site first"). No API key on a server: the switch says "Not available on this server" (the mock runs only on local and test servers). The guest writes while a reply is being made: one answer covers both messages.

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none.
- **Jobs:** `assistant.reply` (debounced, retries 0 so a guest never gets a late duplicate; on failure it hands over), cap reset by business date.
- **Notifications:** GM "Assistant reached today's limit" (in-app). Hand-overs show through the inbox's unread badge.

## UI copy
Follow `ux-writing`. **Booking assistant**, **On / Off**, **What guests should know**, **Daily limit**, **Recent answers**, **Let the assistant answer**, **Take over**; "Assistant is answering", "Handed over by the assistant · discount". The guest-facing opening line and hand-over line are as above, in each hotel's name.

## Out of scope
Booking or paying inside the chat, any discount, languages other than English (it answers in simple English; a guest writing in another language is handed over as `unsure`), voice notes, images, Facebook Messenger, an assistant per staff member, learning from past chats, editing the prompt beyond "what to know", analytics beyond Recent answers.

## Tests
- With the mock model: a fixed conversation from question to quote to link (prefilled, source whatsapp); a booking from the link gets channel whatsapp; hand-over on discount, complaint, group, asks for a person, and a non-text message; a price not from a tool is blocked and handed over; silent when a handler is set or the chat is handed over; kill switch mid-job; cap reached; debounce and replay idempotency; refusal, timeout and error hand over; no phone or profile in the model request; cross-organization and Ikeja scoping; Delete chat removes the turn records.
- Adapter: request shape (model, tools, cached system, fallbacks) against a stubbed SDK client.
- e2e: turn on, a demo message gets an assistant reply with a link, Take over; an accessibility line for the settings page, light and dark.

## Demo seed
Kora Victoria Island: the assistant **On** (mock model), with a "what to know" text and a daily cap of 300. Two sample conversations: one on WhatsApp, where the guest asks about this weekend (so the demo's dates never pass as the calendar moves on) and the assistant answers with a quote and a booking link; one on Instagram, where the guest asks for a discount and the assistant hands over (unread, no handler). A one-off `apps/api/src/seed/booking-assistant-once.ts` adds the same to an already-seeded database.
