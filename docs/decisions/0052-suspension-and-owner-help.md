# 0052 · The admin suspends groups by switching everything off, and helps owners sign in

- **Date:** 2026-12-24
- **Status:** accepted (owner, 2026-12-24, with `docs/specs/stage-6-admin-suspend-and-owner-help.md`). Extends 0050.

## Context
Before the first paying hotel, Vento needs to pause a group that stops paying or leaves, without losing its data. It also needs to get an owner back in when they lose their authenticator or email: nobody in the group outranks the owner.

## Decision
- **Suspension is a row in `group_suspensions`.** While it exists:
  - `loadFeatures` answers "no features" for the group, beating every switch and `VENTO_ALL_FEATURES`. Everything already gated by modules stops with no new checks: booking sites, guest messages, the assistant, channel pushes, OTA ingest (held as "needs a look"), POS menus and reminders.
  - The hotel middleware refuses every procedure with `GROUP_SUSPENDED`, and the hotel app shows an Account paused page.
  - Paystack webhooks are still recorded, and WhatsApp and Instagram messages from guests are still kept (unanswered).
  - Invitation links to the group are refused.
  - Reactivating deletes the row.
- **Owner help** is three single actions from the admin: turn off two-step, send a reset link, change the sign-in email. They are for owners of that group only, each with a reason, a group audit event, platform activity and an email to the owner. The last two use the hotel app's own Better Auth emails, so links and expiry stay the same.

## Consequences
- Pausing a group needs one check in the hotel middleware plus the module gates that already exist. A new module gated by a feature is covered automatically.
- A suspended group's support views show what the hotel sees: nothing but the paused page.
- The owner always learns by email what Vento changed on their account, and their audit log shows it. This matters because these actions could take over an account.

## Alternatives considered
- A `status` column on `organizations`: puts platform state in Better Auth's table.
- Deleting members' sessions instead of checking every request: they would sign straight back in.
- Letting Vento set a password: Vento would know the owner's password.
