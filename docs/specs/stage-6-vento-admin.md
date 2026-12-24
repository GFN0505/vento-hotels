# Vento admin: staff accounts, groups, switches, failed sends and a read-only support view

- **Status:** approved (owner, 24 Dec 2026: "its own app at admin.ventohotels.com … hope it is not too elaborate")
- **Stage:** 6, one brick (`stage-6/vento-admin`), before the first pilot goes live.
- **Module:** Platform (Vento's own tool, not one of the ten hotel modules)
- **Decision:** 0050 · The Vento admin is its own app at admin.ventohotels.com. Builds on 0017, 0021, 0023, 0025 and 0049. Replaces the November plan for a `/console` route inside the hotel app (its spec and decision never reached `main`).

## Problem
The Vento team runs the platform from a terminal on the server: `pnpm features on|off|reset`, `sms-sender` and `email-sender`. The group's audit log can only say "Vento team", never who. A failed email or guest message is only found when a hotel rings. And when a hotel asks "why does my Home look wrong?", nobody at Vento can see what they see without asking for a password, which nobody should ever do. The team needs one small, separate place to do these jobs, with every action tied to a named person who signed in with two-step.

## Who and what
| Who | Job | How often |
|---|---|---|
| **Vento staff** (Seyi Bankole, onboarding and support) | Switch a module or add-on on for a pilot, set a hotel's SMS or email sender, spot failed sends and jobs, look read-only at a hotel's key screens during a support call | Laptop, daily during pilots |
| **Hotel staff** (anyone in a hotel group) | Nothing. The admin app doesn't exist for them. | Never |

## Success looks like
- The admin app is its own build. **Not one admin file is in the hotel app's bundle** (the hotel bundle budget doesn't move; a test checks the hotel build has no admin module).
- **Every admin procedure answers NOT_FOUND** to anyone who isn't active Vento staff signed in with two-step: a walk test calls each one signed out, as a hotel owner, as staff before two-step is set up and as removed staff.
- Switching Front desk on for Kora takes **3 clicks** from Groups, and Kora's audit log shows it in the same transaction, now naming the staff member.
- **A support view changes nothing:** it only calls hotel read services, through admin procedures that have no write path. Guest phone, email and ID numbers come back masked; ID photos and file links never come back.
- `pnpm features …` keeps working exactly as today.

## User flow
Demo world: Kora Hotels Group (owner Mrs Adaeze Okafor), Kora Victoria Island. Vento staff: Seyi Bankole (`seyi@vento.example`).

**A. First staff member (once per environment)**
`pnpm staff invite --bootstrap --email seyi@vento.example --name "Seyi Bankole"` prints a one-time link valid for 48 hours. Seyi opens it at http://localhost:5181, chooses a password, scans the QR code with an authenticator app, enters a code, saves the backup codes and lands on **Groups**. `--bootstrap` only works while there is no active staff member; after that `pnpm staff invite` refuses and says "Invite from the admin app's Team page".

**B. Sign in**
Email and password, then the authenticator code (or a backup code). No "Trust this computer". After **30 minutes without activity**, or 12 hours after signing in, the session ends and the next click lands on sign-in with "You were signed out after 30 minutes without activity."

**C. Switch Front desk on for a pilot (3 clicks)**
Groups → **Kora Hotels Group** (1) → in **Modules and add-ons**, Front desk reads "Off · not released yet" → **Switch on** (2) → dialog "Switch on Front desk for Kora Hotels Group?" with a Reason field ("Pilot from 1 Jan") → **Switch on** (3). Toast "Front desk switched on for Kora Hotels Group". Kora's audit log reads "Seyi Bankole (Vento) switched on Front desk", with the reason.

**D. Set a hotel's SMS or email sender**
Group detail → **Hotels** → Kora Victoria Island's row shows SMS sender "Vento" and email "From kora-victoria-island@… (shared domain)" → **Change** → enter "KoraHotels" (or `reservations@korahotels.com`) or **Back to Vento's default**, and a reason → **Save**. Same checks and audit event as `pnpm features sms-sender` / `email-sender`.

**E. Spot failed sends and jobs**
**Problems** shows, newest first, the last 7 days of: guest messages that failed (group, hotel, kind, channel, the provider's reason), statement and reminder emails and payslip emails that failed, and pg-boss jobs in state failed (job in words, group when the job names one, the first line of the error, tries). Never a message's text, recipient, or a job's data. A count of failures in the last 24 hours sits on Groups.

**F. See what the hotel sees (read only)**
Group detail → **Open support view** → pick the hotel, give a reason ("Owner says Home shows the wrong arrivals") → **Open read-only view**. An amber banner on every page: "Support view · Kora Victoria Island · read only · ends 11:24" with **Leave**. Tabs: **Home** (the hotel's own Home figures), **Reservations**, **Rooms**, **Bills** (in-house stays with total, paid and balance) and **Settings** (the hotel's details, its modules and senders). The view ends after **60 minutes**, on Leave, or when the staff member signs out or is removed; the next click says "This support view has ended."

**G. Invite another staff member**
**Team** → **Invite** (name, email, reason) → a 48-hour link is emailed. **Remove** (with a reason) closes the account at once: sessions end, the name stays on past activity. Nobody removes themselves; there's always at least one active staff member.

## Acceptance criteria

**Separate app, separate routes**
- `apps/admin` is its own Vite app on port **5181** locally and at **admin.ventohotels.com** in production. `pnpm dev` runs it with web and api.
- The API serves admin sign-in at `/api/admin-auth/*` (its own Better Auth instance, cookie prefix `vento-admin`) and admin procedures at `/admin-rpc/*` (its own contract, `@vento/shared/admin`, never exported from the package root, and its own router). Hotel procedures never sit under `/admin-rpc`, and the admin router never takes a group from a session.
- In production Caddy serves `/api/admin-auth/*` and `/admin-rpc/*` only on the admin host and answers 404 for them on the hotel host. Limiting the admin host to an office IP or VPN later is one Caddy matcher (deploy steps say where).
- Every admin procedure, except reading your own staff state and accepting an invitation, answers **NOT_FOUND** unless: the session is an admin session, the person has an **active** staff account, two-step is on and the session was made with a code, and the session hasn't gone 30 minutes without activity.

**Staff accounts**
- Staff are people in `staff_accounts` (one row per Better Auth user, status `active` or `removed`). They are members of no hotel group. An invitation to an email that is already in a hotel group is refused: "This email belongs to a hotel account. Invite a Vento email."
- Staff join only by invitation (`staff_invitations`: email, name, token hash, 48 hours, pending → accepted / expired / withdrawn). At most 5 open invitations.
- Two-step (authenticator app) is required: until it's set up, the only thing a new staff member can do is set it up. Turning it off is refused (the admin auth instance has no disable endpoint over HTTP).
- The admin sign-in refuses anyone who isn't active staff with the same "Wrong email or password" as a wrong password.

**Groups and hotels**
- Groups list: name, slug, owner (name and email), hotels, created, modules on; search by name, slug or owner email; server-paginated `{ items, page, pageSize, total }`.
- Group detail: owner, created; **Hotels** (name, booking prefix, state, live since or "Setting up", SMS sender, email sender); **Modules and add-ons** (every catalog feature with On/Off and why, as `pnpm features list` prints); **Recent Vento changes** (this group's platform activity).
- Facts only: never guests, money, members other than the owner, or files.

**Switches**
- Modules and add-ons (`ask_vento`, `booking_assistant` are labelled "Add-on"), SMS sender and email sender each need a reason (trimmed, at least 3 characters) and call the same `switchFeature`, `setSmsSender` and `setEmailSender` as the command, with the same group audit event. From the admin app the event's actor is "{name} (Vento)" instead of "Vento team", and a platform activity event is written in the same transaction.
- Bulk selection on the group page: tick modules (or **Select all**), then **Switch on** or **Switch off** with one reason. `switches.features` runs them in one transaction (all or none), with an audit event and an activity row per module. There is no bulk "Back to default".
- The command line keeps working unchanged and still writes "Vento team".

**Platform activity**
- `platform_activity`, append-only (a trigger refuses update and delete): when, staff member (id and name), action, group (nullable), hotel (nullable), before, after, reason. Actions: `staff.invited`, `staff.joined`, `staff.removed`, `staff.invitation_withdrawn`, `feature.switched_on|off`, `feature.reset`, `sms_sender.changed`, `email_sender.changed`, `support.view_opened`, `support.view_closed`. The bootstrap invite is written with staff "Vento (setup)".
- The **Activity** page lists it newest first, filtered by group; read-only, no export.

**Support view**
- Opening needs a group, one of its hotels (not archived) and a reason. It writes a `support_views` row (staff, group, hotel, reason, opened, ends 60 minutes later, closed and how), a platform event and a group audit event `support.view_opened` ("Seyi Bankole (Vento) opened a read-only support view · reason"), all in one transaction. Opening a second view closes the first.
- Each support page is an admin procedure taking the view id. It checks the view is the caller's own, open and not past its end, then calls the hotel's own read service (`homeHotel`, `listReservations`, `listRooms`, `getProperty`, the group's features) with an owner's read rules confined to that one hotel. There is no admin procedure that calls a hotel write.
- Every answer passes through one mask: any field named like email, phone or ID number is masked (`ad•••@kora.example`, `•••• 4567`), and any field that is a file or photo link is dropped. A test seeds a guest with an email, phone and ID and checks none reaches a support answer in full.
- Closing writes `support.view_closed` (left, expired, signed out, removed) to the platform trail and the group's audit log.

**Failed sends and jobs**
- One read over `guest_messages`, `city_ledger_messages` and `payslip_emails` with status failed, and pg-boss's `job` table in state `failed`, last 7 days, newest first, server-paginated. From pg-boss it reads name, state, tries, times, the first line of the error (at most 140 characters, emails, phone numbers and link tokens masked) and only `data->>'organizationId'` from the data.
- Read-only in this brick: no retry or discard.

**Ask Vento usage** (owner, 24 Dec 2026: see usage before charging for the add-on; branch `stage-6/admin-ask-vento-usage`)
- **Ask Vento usage** in the side bar lists every group with a question in the period, most questions first, server-paginated, with a total row for all groups. Periods are Lagos days: **Today**, **7 days** (the default), **30 days**, **This month** (from the 1st), today included, kept in the address (`?period=30d`).
- Per group: questions; answered, couldn't answer, refused and failed (timed out or the model's service failed); tokens in and out; and an estimated cost in dollars and naira. Questions still with the model (`pending`) are left out until they end.
- The cost is an estimate from per-model list prices in `apps/api/src/admin/ai-prices.ts` (Haiku 5.5 $0.10 in and $0.50 out per million tokens, Sonnet 5.5 $2 and $10, Opus 5.5 $4 and $20, checked on Anthropic's pricing page on 24 Dec 2026). Every input token is counted at the base price, since cache reads and writes are stored with input. A model with no price shows "No price set" rather than a guess. Dollars show to 4 places, worked out per model and rounded once; naira is that times the **`ADMIN_USD_NGN_RATE`** setting (naira per dollar), to 2 places. With no rate set, the page shows dollars and says to set it. The page says what the estimate rests on.
- A group's **Ask Vento usage** button (on its page) opens the same figures for that group, plus **days the limit was reached** (Lagos days in the period when one person asked the group's daily limit, its limit today, pending questions counted as the limit counts them) and the **busiest people**, by name and count only, server-paginated.
- **Counts only.** No question, answer, link, suggestion or tool figure leaves the API: a test puts a marked question and an answer with an amount in the table and checks neither appears in either answer. Read only: no setting changes here.
- Both procedures are behind the staff guard (NOT_FOUND to anyone else, covered by the walk test of every procedure); the group page takes the group id from its address and an unknown id answers NOT_FOUND. Indexes on `ask_vento_questions (organization_id, created_at)` and `(created_at)` serve both.

## Empty and error states
- Groups empty: "No groups yet. They appear when someone finishes signing up." Search with no match: "No groups match “…”." → **Clear search**.
- Problems empty: "Nothing failed in the last 7 days."
- Activity empty: "No Vento changes yet."
- Ask Vento usage empty: "No questions in this period. Groups appear here once someone asks Ask Vento a question." A group's busiest people empty: "Nobody in this group asked Ask Vento anything in …".
- Wrong code: "That code didn't work. Check the time on your phone and try again." Five wrong codes lock code entry for 15 minutes (decision 0023's lockout).
- Invitation expired or used: "This invitation has expired or was already used. Ask a Vento colleague for a new one."
- A switch refused (unknown feature, bad sender ID): the dialog shows the command's own message; the reason stays.
- Offline: "You're offline. The Vento admin needs a connection."

## Behind the scenes
- **Migration:** `staff_accounts`, `staff_invitations`, `platform_activity` (append-only trigger), `support_views`; `sessions.admin_active_at`. These platform tables have no `organizationId` NOT NULL by design (decision 0050): they are never read by a hotel procedure.
- **Commands:** `pnpm staff invite --bootstrap --email … --name …` (only with no active staff), `pnpm staff list`. `pnpm features` unchanged.
- **Seed:** Seyi Bankole as active staff with two-step set up from a fixed development secret the seed prints, so the owner can sign in at once; one failed guest message for Kora.
- **Env:** `ADMIN_ORIGIN` (default `http://localhost:5181`), `ADMIN_PORT` (5181); production `ADMIN_DOMAIN`; `ADMIN_USD_NGN_RATE` (naira per dollar for the Ask Vento cost, optional).
- **Seed (Ask Vento usage):** 30 days of Adaeze's, Tunde's and Kunle's questions on Haiku 5.5, mostly answered, with a few it couldn't answer, one refused, two timed out, and the day three days ago when Tunde reached the limit of 40. Each answer says it is demo history. Only the development demo gets it; a browser test's group gets it only with `DEMO_ASK_VENTO_HISTORY=true` (the admin's scans do), so the hotel app's Ask Vento tests start with an empty history. A database seeded before adds it with `node --env-file=../../.env src/seed/ask-vento-usage-once.ts` from `apps/api`.

## Out of scope
Trials and billing; break-glass emails to all staff; retry or discard of jobs; a hotel-side "support access" grant; any write in a support view; staff roles below one "Vento staff"; exporting the activity trail.
