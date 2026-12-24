# 0050 · The Vento admin is its own app at admin.ventohotels.com

- **Date:** 2026-12-24
- **Status:** accepted (owner, 2026-12-24, with `docs/specs/stage-6-vento-admin.md`). Supersedes the "Who switches" bullet of 0021 for everyday use (the command stays); amends 0023 for Vento staff. Replaces the November plan for a `/console` route in the hotel app, which never reached `main`.

## Context
The Vento team switches modules, add-ons and hotel senders with `pnpm features` on the server, recorded only as "Vento team". Failed sends are found when a hotel calls, and support can't see what a hotel sees. A November plan put a console inside the hotel app; the owner changed it: the admin must be its own app, hotel staff must never load its code, and it may later sit behind an office IP or VPN.

## Decision
- **Its own app:** `apps/admin` (Vite + React, the hotel app's design tokens and UI kit), port 5181 locally, `admin.ventohotels.com` in production, built into the same web image and served by Caddy on its own host. It shares the API, the database and `packages/shared`.
- **Its own API surface:** a second Better Auth instance at `/api/admin-auth/*` (cookie prefix `vento-admin`, no sign-up, no organizations, two-step required, no trusted computers, 30 minutes idle, 12 hours at most) and an admin oRPC router at `/admin-rpc/*` with its own contract (`@vento/shared/admin`). Every admin procedure answers NOT_FOUND unless the caller is active Vento staff in an admin session made with a code. Caddy only routes these paths on the admin host.
- **Staff accounts** are ordinary Better Auth users with a `staff_accounts` row and no group membership. They join by invitation; the first comes from `pnpm staff invite --bootstrap`.
- **Same operations, named people:** the admin calls the same `switchFeature`, `setSmsSender` and `setEmailSender` as the command, in the same transaction, with the staff member's name as the group audit actor, plus an append-only `platform_activity` row.
- **Support is read only by construction:** the support view is a handful of admin procedures that call hotel read services with an owner's rules confined to one hotel, through one mask for email, phone and ID numbers and with file links dropped. There is no generic "act as the hotel" session.
- `staff_accounts`, `staff_invitations`, `platform_activity` and `support_views` are platform tables: the only ones besides Better Auth's without a NOT NULL `organizationId`.

## Consequences
- Hotel staff never download admin code, and the admin host can be fenced off (office IP, VPN) without touching the hotel app.
- Two Better Auth instances share the users, sessions and two-factor tables; their sessions differ by cookie name and an admin session marker, so one can't be used as the other.
- A support view only shows the screens built for it (Home, reservations, rooms, bills, settings); showing another hotel screen means adding a read procedure, never reusing a write.
- One more app to build and deploy (same image, one more Caddy site block and DNS record).

## Alternatives considered
- **A `/console` route in the hotel app (November plan):** hotel staff would download its code and it couldn't be fenced off by host.
- **Impersonating the hotel in its own app, read-only:** every hotel procedure would need a read/write flag and a missed one is a write by Vento; too wide for a lean brick.
- **A separate API service for admin:** a second deploy for a handful of staff, with no gain over separate routes on the same server.
