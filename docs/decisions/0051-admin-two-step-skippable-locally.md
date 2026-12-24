# 0051 · The admin's two-step can be skipped on a local machine only

- **Date:** 2026-12-24
- **Status:** accepted (owner, 2026-12-24). Amends 0050 for local machines; servers are unchanged.

## Context
Decision 0050 requires two-step sign-in for every Vento staff member. Trying the admin locally then needs an authenticator app and a fresh code at every sign-in, which slows the owner's hands-on reviews. The owner asked to drop it "from local so I can test easily", not from the app.

## Decision
- A setting, `ADMIN_SKIP_TWO_STEP=true`, turns two-step off in the admin: its Better Auth instance runs without the two-factor plugin, so sign-in never asks for a code (even for someone who set one up), and the admin router lets staff in without it.
- The API refuses to start with it unless `DEPLOY_ENV=local` and `NODE_ENV` isn't `production`. Staging and production keep two-step required, exactly as in 0050.
- `.env.example` (the local template) sets it to `true`; `deploy/server.env.example` doesn't have it. The admin's browser tests set it to `false`, so the code step is still scanned.

## Consequences
- Locally, `seyi@vento.example` signs in with `DEMO_PASSWORD` alone; the seed says so.
- The set-up and code screens stay in the app and are covered by tests and the scans.
- Turning it on by mistake on a server stops the API at start, loudly, rather than weakening sign-in.

## Alternatives considered
- Remove two-step from the admin: started, then dropped by the owner; servers must keep it.
- Keep it and give the owner a code helper: still a step on every sign-in.
- Seed the demo staff member without two-step: the first sign-in would still demand setting it up.
