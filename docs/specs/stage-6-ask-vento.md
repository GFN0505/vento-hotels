# Ask Vento: the owner asks in plain words

- **Status:** built (Stage 6 brick 1c, 23 Dec 2026)
- **Stage:** 6, brick 1c (owner, 23 Dec 2026). Depends on Analytics (`stage-6-analytics.md`), the owner's daily report (`stage-5-owner-report.md`) and the city ledger.
- **Module:** Executive Analytics (sub-feature `ask_vento`, off by default; a paid add-on the Vento team switches on per group (decision 0021))
- **Decision:** 0045 (read-only tools), 0046 (Haiku 5.5)
- **Since:** brick 1f adds what the group has switched on and how-to answers from the help centre; brick 1g adds deposits, guest chats, channel sync, minibar, lost and found, the booking site, the forward look, who changed a booking or bill, and Vento itself (below).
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
- Permission `analytics.view` (the Analytics permission). Tools: `room_figures` (with the revenue breakdown as its `breakdown` part since brick 1f), `bookings_ahead`, `discounts_and_voids` (up to three months; a discount's naira is its room price below the plan; the model gets the kind, people, hotel, date and naira, never the reason staff typed), `company_balances` (every company owing, however many; since the whole-hotel bricks, the `owedOnCityLedger` part of `companies_and_agents`), `today_at_hotel`; each keeps the person's own permissions (no leakage view: no discounts; no city ledger figures: no balances).
- The model is a server setting, `ASK_VENTO_MODEL` (default `claude-haiku-5-5`, decision 0046), recorded on each question; Haiku is asked without server-side fallbacks.
- The daily limit is `group_settings.ask_vento_daily_questions` (default 40), counted per person per Lagos day. A question asked over the limit is refused (429) and not stored. Each question first takes its place as a `pending` row under a per-person lock, so questions sent at the same moment can't pass the limit together; the answer, a failure or the time limit then replaces it, and Recent leaves pending rows out. A hotel name that is empty or fits more than one hotel isn't guessed: the model asks which, and dates must be real days.

## What Vento has, and how to use it (brick 1f, 24 Dec 2026)
The owner asked for two more kinds of question.
- **"What's switched on for us / can I…?"** ("Do we have payroll?", "Can I use room rosters?", "What can I open?"). Each question's context carries three short lines: the group's modules and add-ons switched on and not switched on (decision 0021's feature keys in their plain names, `FEATURES[…].label`), and the areas this person's role opens (the menu's modules, mirrored from `apps/web/src/lib/navigation.ts` in `apps/api/src/ask-vento/areas.ts`, plus their Settings sections; `areas.test.ts` reads the web's menu and Settings sections as text and fails if a feature or permission differs; an area may sit behind any of several switches, as Data import opens with front desk or HR & payroll). Only this person's group, nothing about any other. The model answers availability from these lines alone and calls the help tool with the module's name so its page is linked. A module not switched on: it says so and that the Vento team can switch it on, never describing it as available. On but not opened by the role: it says the role doesn't open it.
- **"How do I…?"** The help centre's articles (`docs/help/**/*.md`, 72 articles) are read from disk once at start (the API runs its source, so there is no build step to bundle them; `deploy/api.Dockerfile` copies `docs/help` beside the source and `.dockerignore` lets it through; the server warns at start if it finds none). The tool **`vento_help`** (`ask-vento/help/`) takes the task in a few words and returns the two or three best articles by keyword scoring (no embeddings: each word weighs by how rare it is across the help centre, most in a title, then a section heading, then the words; a few phrases such as "check in" and "out of order" count as one word, and a few staff words map to the articles' words, e.g. staff to employee and team; an article counts only when it holds at least 45% of the question's weight, 40% of it in its title or headings, and scores at least 60% of the best one, so common words like "guest" alone find nothing). Each comes as its title, its help centre section, its opening and the one or two matching sections (trimmed, as plain words with no links), and its page as a link under the answer (a group page, such as Settings or guests, leaves the hotel switch as it is; a hotel's page opens on the hotel in view). An unreadable or untitled article file is skipped; with none at all a server reports it to Sentry. An article is returned only when its module is switched on for the group and the person's role opens its page (`help/catalog.ts` places every article in an area; a test holds the list to the files, so a new article must be placed there). Better matches the person can't use come back as titles only, with why ("not switched on for this group" or "this person's role doesn't open it"): a front desk clerk asking how to run payroll gets no payroll steps. No guest data is involved.
- The model answers a how-to in up to six short steps taken only from the articles, naming the page; with no article: "Vento's help doesn't cover that yet, so I won't guess the steps." (and the answer shows no page buttons)
- **16 tools still.** To give help a tool of its own, the revenue breakdown (formerly `revenue_breakdown`) is now the `breakdown` part of `room_figures`: the same dates, the same Analytics page, from one read. Help as a part of an existing tool would have run that tool's figures on every how-to (and help on every figures question), and its query has nothing to do with a hotel or dates.
- Without a key, the scripted model answers "Do we have …?" and "Can I use …?" from the context lines alone, and "How do I …?" from the help tool's first article.

## More lookups (brick 1g, 24 Dec 2026)
The owner listed what Ask Vento couldn't answer yet and asked for all of it, except two kept out on purpose and confirmed again: **one guest** ("Has Chidi stayed before?") and **one person's pay**. No guest's personal details reach the model, so the model says the front desk and guest pages answer those, and that the payroll pages answer pay.

Still **16 tools**. Each lookup joins a tool as a part (`withParts`) with its page's own switch and guard, except one new tool, `record_history`, which needs a number as input: to free its slot, **housekeeping** (formerly `housekeeping_now`) is now the `housekeeping` part of `today_at_hotel` (both are the rooms now, and both count rooms out of order).

| Ask | Tool and part | Gate (as the page) | What the model gets |
|---|---|---|---|
| Deposits and no-shows | `reservations_summary` › `deposits` | front desk switch; deposits due and no-shows for reservation readers (Reservations, Deposit due), held and kept for folio readers (Deposits page, `listDeposits`) | per hotel: deposits still due (naira, bookings) and past their due time, with the longest wait in hours; no-shows in the period with no-show penalties charged, waived and still to charge; deposits held now and waiting for a refund or forfeit; deposits kept as revenue (the `deposit_forfeited` charge, by business date) after a no-show or a cancellation |
| Guest chats waiting | `today_at_hotel` › `guestChats` | booking engine switch, `requireInbox` | per hotel and channel: chats whose last message is the guest's, how many nobody handles, how many the assistant handed over, the longest wait in hours. No message, preview, name, number or handle |
| Channel sync | `rooms_and_prices` › `channelSync` | booking engine switch, `requireChannelsRead` (sync log); OTA bookings for `requireChannelsEdit` (Incoming) | the Rate calendar's channel line from `channelStatus` (up to date, sending, failing, not connected, nothing mapped) and the last success; updates failed, retrying and waiting in 7 days; the error's kind in plain words (the provider's message is sorted, never passed on); OTA bookings needing a look or overbooked in 7 days. No guest from an OTA booking |
| Minibar | `restaurant_and_bar` › `minibar` | housekeeping switch, Revenue report readers (like the restaurant's sales); late charges for `requireLate` | minibar charged to rooms (charge code `minibar`, by business date, before and after taxes), rooms charged, and late charges after check-out open, collected or written off |
| Lost and found | `today_at_hotel` › `lostAndFound` | housekeeping switch, the page's `requireRead` | items stored, found in rooms or elsewhere, ID documents, owners contacted, the oldest in days, and items due (past keep-until or ID documents) by each hotel's business date. Vento keeps no kind of item beyond ID documents; the description is never given |
| Booking site | `room_figures` › `bookingSite` | booking engine switch, Analytics | the site's room nights and room revenue on closed days against every channel (Analytics' channel sums), and bookings made on the site against all bookings (reservation readers). **Vento doesn't count site visits**: `visits` is null and the output says there is no conversion rate |
| Forward look | `bookings_ahead` (now 7, 30, 60 or 90 nights) › `forwardLook` | Analytics | the next 30, 60 and 90 nights (room nights, occupancy, room revenue, average room price) from the Analytics page's own books (`onTheBooksFor`, which the page's `analyticsOnTheBooks` now calls with 30 and 90), with the same nights last year as the books stood then, occupancy ahead in percentage points and room revenue change in percent. Last year's books are kept at each close for 30 and 90 nights only, so 60 has none, and the output says so |
| Who changed this? | `record_history` (`reference`, `hotel`) | a booking: reservation readers (its Activity on the reservation page, `reservationActivity`); a folio (by number) or a restaurant bill (by number at one hotel): `audit.view` (its history is the audit trail, `listAudit`) | newest first, 10 and how many more ("more than 40" past the Activity's 50, and a booking's answer says payments, voids and refunds are on the bill): when (hotel's time), what, the staff member and the reason. Only allowlisted non-personal fields (amount, method, status, currency, quantities, room number and type, dates, reason label) show their values; any other field reads "changed". Reasons and details lose every linked guest's name (each stay's guest, the booker, folio payers, a restaurant bill's room and posted guest; whole words, pieces of 3 letters or more), digit runs of 6 or more, emails and @handles, and are cut to about 80 characters; the note typed on a cancel or no-show is left out. The permissions are checked before the number is looked up, so a real and a made-up number answer alike; a number from another group or a hotel the person can't see is "No booking or bill with that number at the hotels you can see." |
| What's new in Vento | `vento_help` with `topic: whats_new` | none (Vento's own) | the newest section of `CHANGELOG.md` (read once like the help articles; `deploy/api.Dockerfile` copies it), up to 8 entries as title and first sentence, and how many more |
| Contact Vento, and the subscription | `vento_help` with `topic: support` | none | `VENTO_SUPPORT_EMAIL` and `VENTO_SUPPORT_WHATSAPP` (server settings, empty by default; with neither, "Contact the Vento team who set up your group."), and that the plan, price and invoices aren't in Vento yet, so support answers them (no billing yet; the owner chose this on 24 Dec 2026) |

`vento_help` takes `topic` (`how_to`, `whats_new`, `support`); a call without it is a how-to.

**Forecasts.** The model never predicts demand. "What if I drop prices 10% in January?" gets a plain sentence that Vento doesn't predict how guests respond, then the figures that bear on it (bookings ahead against last year, the average room price, the channels) and, when asked for advice, a suggestion resting on them.

Links added: **Channels** (`/rates/channels`) and **Booking site** (`/rates/booking-site`); deposits link to **Reservations** with Deposit due and to **Deposits**, chats to **Guest inbox**, lost items to **Lost and found**, the minibar to **Reports**, and a booking's history to **Reservations** searched by its number. Lists of hotels stop at 10.

## Out of scope
Charts in answers, voice, WhatsApp questions, any writes. Searching help by meaning (embeddings), and articles for guests. One guest's history and one person's pay (NDPA; owner, 24 Dec 2026). Forecasts and "what if" models. Counting booking site visits.
