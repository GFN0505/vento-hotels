# Ask Vento: the whole hotel, and suggestions

- **Status:** built
- **Built as:** one file per area in `apps/api/src/ask-vento/tools/` (`reservations_summary`, `rooms_and_prices`, `housekeeping_now` (since brick 1g the `housekeeping` part of `today_at_hotel`, `stage-6-ask-vento.md`), `maintenance_jobs`, `restaurant_and_bar`, `stores_and_orders`, `money_and_audit`, `staff_today`, `approvals.ts` and `daily_exceptions`, plus `profit.ts`, `room-checks.ts`, `tax.ts`, `companies.ts` and `power.ts`). Suggestions use structured output (`output_config.format`, a JSON schema with `answer` and `suggestions`) on the same request as the strict tools and adaptive thinking, which Haiku 5.5 supports; no `give_answer` tool. To stay inside the strict-schema limits on Claude 5.5 models (16 union-typed parameters a request), no tool input is nullable any more: `""` means the hotel in view or no date, `[]` all kinds. Money and finance tools show each part (money in, supplier bills, matching, night audit) only with its own permission, and say which part is closed. Approvals read only the person's own queue, as the Approvals page does (they have no switch or read permission of their own). The daily exceptions have no late check-out type: the tool counts late check-out charges posted and room moves beside them. The revenue link opens **Reports**. Restaurant and bar figures are before taxes: food and drink revenue on closed days from the day closes (as the Revenue report: bills charged to rooms, food charged at the desk, breakfast in room rates), and settled POS bills by outlet from each bill's net; only those who read the Revenue report (`leakage.view`: owner, group admin, GM, finance by default) see them. Staff on leave are named, with counts by kind of leave apart from the names; the roster day and leave week are each hotel's business date. Under All hotels, links to per-hotel pages go to the hotels that have the items (up to three), never just the first hotel. Per-hotel reads run four hotels at a time. There are 16 tools, all strict (since brick 1f, `revenue_breakdown` is the `breakdown` part of `room_figures`, and the 16th is `vento_help`, `stage-6-ask-vento.md`): the API refused 18 strict tools live with "The compiled grammar is too large" (17 passed), so `MAX_STRICT_TOOLS` is 16 and a test holds the list to it. A new area joins a tool as a part (`withParts` in `ask-vento/tools.ts`): the main part answers as before and each added part sits under its own key, so room checks are `roomChecks` in `discounts_and_voids`, the power log `power` in `maintenance_jobs`, tax `tax` in `money_and_audit`, the approvals waiting for the person `waitingForYourApproval` in `daily_exceptions`, and what companies owe `owedOnCityLedger` in `companies_and_agents` (which replaces `company_balances`). Every part keeps its own switch and guard; a part the person can't see says why, and the call fails only when every part does. Companies and travel agents give room nights and bookings to anyone who reads those pages, and room revenue only to the city ledger's figure readers (`seesFigures`), as the pages do. Tax returns cover the whole company, and the answer says so. Each added tool reuses its page's own guard (`requireOverview`, `requireDiscrepancyRead`, `requireTaxRead`, `requireCorporateRead` and `requireAgentRead`, the power log's `requireRead`), turned into "You don't have access to …".
- **Stage:** 6, brick 1e (owner, 23 Dec 2026: "I need to look up about everything about the hotel"). Builds on `stage-6-ask-vento.md` and `stage-6-ask-vento-follow-ups.md`.
- **Module:** Executive Analytics, behind `ask_vento`.

## Problem
Ask Vento answers six kinds of question. The owner wants to ask about anything in the hotel, and to get a suggestion when the figures show a problem.

## More lookups
New read-only tools, one per area. Each one uses the service its page uses, and each result carries links to that page.

| Area | Tool answers |
|---|---|
| Reservations | new bookings, cancellations and no-shows for a period, by channel; average stay; average booking lead time |
| Availability and rates | rooms left per room type per night for the next 14 nights; tonight's price per room type and plan |
| Housekeeping | rooms clean, dirty, inspected or out of order now; out of order with reason and since when; rooms checked by each attendant today |
| Maintenance | open jobs by priority and age; the oldest open; jobs closed in a period |
| Restaurant and bar | sales for a period by outlet; best and worst sellers; open bills now; room-service orders |
| Stores | items below their reorder level; stock value by store; requisitions waiting; purchase orders due |
| Finance | money in by payment method for a period; bills owed to suppliers and when due; payments not yet matched; whether night audit closed each day |
| People | staff on the roster today, on duty now, on leave this week; last payroll's total cost |
| Approvals | what's waiting for approval, by kind, oldest first |
| Exceptions | the owner's daily report's exceptions for a day: late checkouts, room moves, reprints, cash differences |
| Profit and loss (added 23 Dec) | sales, costs and profit for a period by hotel and in total, with the same dates last year, as the Finance overview reads the books; says when the books aren't complete (posted only to a date, Suspense, no wages or cost of food) |
| Room checks (added 23 Dec) | sleepers and skippers found in a period by hotel, open or resolved, the open ones oldest first; today's floor checks sent and late (no money is stored on a discrepancy) |
| Tax (added 23 Dec) | each return on the Tax page for a month, per company: amount due, filed or paid, left, due date |
| Companies and travel agents (added 23 Dec) | the top companies and agents by room nights and room revenue before taxes in a period; each agent's commission % (Vento doesn't keep commission owed) |
| Power and generator (added 23 Dec) | grid, generator and solar hours, diesel used and bought, and the diesel bought's cost, by hotel, from the power log |

- A tool works only when its module is switched on for the group (decision 0021) **and** the person has that module's read permission. Otherwise it returns "You don't have <area> in Vento" or "You don't have access to <area>", and the answer says so plainly.
- The person's hotels and the hotel switch apply to every tool, as they do today.
- **No guest personal data**, as before: counts and money only, never guest names, phone numbers, emails or ID numbers, and no staff-typed free text. Staff names are fine.
- Lists are capped (largest or oldest 10). The tool says when there are more.

## Suggestions
- When the question asks for advice ("How can I fill January?", "Why is Abuja down?"), or the figures show a clear problem, the answer can end with **one or two suggestions**. They sit in their own part of the card, headed **Suggestion**. The figures part stays as it is: only figures from tools.
- A suggestion must name the figures it is based on ("Abuja's average room price fell 12% while occupancy held"). It must not invent a figure, a fact about a guest, or a promise.
- General hotel advice is allowed (pricing, channels, staffing, upselling) and is kept to Nigeria where that matters.
- A suggestion never says something was done, and never tells anyone to break a rule (no overbooking past the limit, no skipping approvals).
- The model returns the answer and the suggestions as separate fields (structured output). The web shows suggestions under the figures, in a quieter style, with the line "A suggestion from Vento — check before acting." Questions stored before this have no suggestions.

## Limits
The daily limit, the follow-up cap, isolation and auditing stay as they are. The audit event records the tools used, as before.

## Without a key
The scripted model answers "Which rooms are out of order?" and "Any stock running low?" from the real tools, and "How can I fill January?" with a fixed suggestion built from bookings ahead.

## Out of scope
Writes of any kind. Guest-level lookups ("Is Mr Okafor in house?") stay out because of NDPA; the front desk pages answer those. Charts.
