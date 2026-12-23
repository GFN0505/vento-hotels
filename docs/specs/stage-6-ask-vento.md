# Ask Vento: the owner asks in plain words

- **Status:** built (Stage 6 brick 1c, 23 Dec 2026)
- **Stage:** 6, brick 1c (owner, 23 Dec 2026). Depends on Analytics (`stage-6-analytics.md`), the owner's daily report (`stage-5-owner-report.md`) and the city ledger.
- **Module:** Executive Analytics (sub-feature `ask_vento`, off by default; a paid add-on the Vento team switches on per group (decision 0021))
- **Decision:** 0045 (read-only tools), 0046 (Haiku 5.5)
- **Screens:** an **Ask Vento** box at the top of the owner's and GM's Home; the page **Ask Vento** (`/ask`) with the answer and the person's last 20 questions.

## Problem
An owner wants one number now ("How much did we lose to discounts in Abuja this month?") and today has to open Analytics, pick a hotel, pick dates, then open the leakage report for the names. Ask Vento answers in a sentence or two, with the figures and a link to the page that shows them.

## Who
Anyone with Analytics read (`analytics.read`): the owner, GMs, finance. Answers cover only the hotels that person can see; with one hotel selected in the hotel switch, that hotel unless the question names another they can see. All hotels: the group they can see.

## What it can answer (read-only tools, nothing else)
Each tool calls the service Vento's own pages use, so the answer matches the screen, and filters by the organization from the sign-in and the person's hotels. Tools never take an organization id.
1. **Room figures** for a hotel or all, for a date range or a named period (today, yesterday, this week, this month, last month, year to date): occupancy, rooms sold, room revenue, average room price, room revenue per room, total revenue, with last year when there is one. (Analytics overview.)
2. **Revenue by department and by channel** for a period. (Analytics breakdowns.)
3. **On the books**: rooms booked ahead for the next 7/30/90 days. (Analytics on the books.)
4. **Discounts, voids, comps, rate overrides and refunds** for a period: totals by kind, by person and by hotel, largest first, with each one's reason. (The owner's daily report exceptions, over a range.)
5. **Money owed by companies**: balance by company and how overdue. (City ledger balances.)
6. **Today at a hotel**: arrivals, departures, in-house, rooms out of order. (Front desk counts.)

Dates are business dates. Money is ₦ with two decimals, computed by the services (never by the model). No guest names, phone numbers or ID numbers are given to the model or shown; staff names are (they're what the owner wants).

## The answer
- One to four short sentences, plain words, the figures in them; then up to three links ("Open Analytics, Abuja, this month"). The links come from the tools (each tool result carries the page and filters that show it), never typed by the model.
- When no tool covers the question: "I can't answer that from Vento yet. I can tell you about room figures, revenue, bookings ahead, discounts and voids, money companies owe, and today at a hotel."
- When the question asks to change something ("Approve the refund"), it says it only reads, and links the page where that's done.
- A question about a hotel the person can't see: answered as "You don't have access to that hotel."

## Limits and cost
- 40 questions per person per day (configuration `askVento.dailyQuestions`, not a constant); the 41st reads "You've asked 40 questions today. Ask again tomorrow."
- Question up to 300 characters. 45-second budget, then "Vento couldn't answer just now. Try again."
- Each question is stored (`ask_vento_questions`: organization, member, hotel in view, question, answer text, links, tools used, model, tokens, how it ended, created). Organization-scoped, never shown to anyone but the person who asked. Audit event `ask_vento.asked` (who, hotel in view, tools used, how it ended; not the question text).

## Without a key
Where `ANTHROPIC_API_KEY` isn't set (tests, local, demos), a scripted model answers the demo's sample questions by calling the same tools, so the figures are real and the page works the same.

## Screens
- **Home box** (owner, GM): one input, "Ask about your hotels…", three sample chips ("How did we do yesterday?", "Discounts this month by person", "Who owes us money?"). Submitting opens `/ask` with the answer.
- **/ask**: the input, the answer card (thinking state "Looking at your figures…", then the sentences and link buttons), the person's recent questions below (tap to see the answer again; grouped into conversations by brick 1d, `stage-6-ask-vento-follow-ups.md`). Offline: the input is disabled with "Ask Vento needs the internet."
- Works at 375px, dark mode, keyboard; the answer region is `aria-live="polite"`.

## Built as
- Permission `analytics.view` (the Analytics permission). Tools: `room_figures`, `revenue_breakdown`, `bookings_ahead`, `discounts_and_voids` (up to three months; a discount's naira is its room price below the plan; the model gets the kind, people, hotel, date and naira, never the reason staff typed), `company_balances` (every company owing, however many; since the whole-hotel bricks, the `owedOnCityLedger` part of `companies_and_agents`), `today_at_hotel`; each keeps the person's own permissions (no leakage view: no discounts; no city ledger figures: no balances).
- The model is a server setting, `ASK_VENTO_MODEL` (default `claude-haiku-5-5`, decision 0046), recorded on each question; Haiku is asked without server-side fallbacks.
- The daily limit is `group_settings.ask_vento_daily_questions` (default 40), counted per person per Lagos day. A question asked over the limit is refused (429) and not stored. Each question first takes its place as a `pending` row under a per-person lock, so questions sent at the same moment can't pass the limit together; the answer, a failure or the time limit then replaces it, and Recent leaves pending rows out. A hotel name that is empty or fits more than one hotel isn't guessed: the model asks which, and dates must be real days.

## Out of scope
Charts in answers, voice, WhatsApp questions, any writes.
