# Stage 2 brick 6: Notifications

- **Status:** built (6 Dec 2026)
- **Stage:** 2, brick 6 of [stage-2-plan.md](stage-2-plan.md). Builds on the approvals bell and inbox ([stage-1-approvals.md](stage-1-approvals.md)) and night audit ([stage-1-night-audit.md](stage-1-night-audit.md)). Feeds bricks 7 (a fault for maintenance), 8 (a skipper for the GM, a late room check for the supervisor) and 9 (a note from the owner to the GM). Brick 4 (inspections, #63) adds "room sent back" with one call.
- **Screens:** #29 `InboxNotifications`, `InboxNotificationsM` (the notifications view of `Inbox.dc.html`), the bell `InboxBell`, states `InboxEmpty`, `InboxError`, `InboxLoading`, `InboxOffline`.
- **Decision:** ⚑ 12 (in-app only in Stage 2; WhatsApp for the GM once a provider is chosen; no web push).

## Why
Approvals reach people through the bell, but nothing else does. Brick 7 needs maintenance told about a fault, brick 8 the GM told about a skipper, brick 9 the GM told about the owner's note. Today the GM also learns that night audit stopped only by opening Night audit, and an owner only by email. One small mechanism lets each brick add an alert by registering a kind, and every role sees its alerts in the same bell.

## Who and what (fixed in code, no settings)
| Alert | Who gets it | Needs action | Opens |
|---|---|---|---|
| Night audit finished | GM and owner of that hotel | no | Night audit |
| Night audit stopped (the day didn't balance, or the run failed after its retries) | GM and owner of that hotel | yes | Night audit (Resume) |
| Room sent back (brick 4) | the attendant whose room it is | yes | My rooms, that room |
| Room check found a difference (brick 8) | GM and owner of that hotel | yes | Leakage |
| Room check not done 30 minutes after its time (brick 8, a sweep every 5 minutes) | housekeeping supervisors and GMs of that hotel | yes | Housekeeping |
| Asked about an exception (brick 9) | the GM a note on the owner's report asks, never the staff named on the exception | yes | Leakage on that date, the exception's panel open |
| Fault reported (brick 7) | whoever works the maintenance board at that hotel (maintenance and the GM by default, the group's overrides apply), not owners or group admins and not the person who reported it | yes | Work orders |

"Of that hotel" means members of the role who can see the hotel (every hotel for owners, the hotels they're limited to otherwise). A person named on an alert (the attendant) gets it however their access is set, as long as they can see the hotel. Approvals keep their own rows on the bell and in `/approvals`; they are listed in the "What each role is alerted about" table so it reads complete.

**Refused offline changes (from brick 5): no notification.** A refused change is already shown to its owner on the device that made it (the sync chip and the Sync queue). On a shared device it waits there for that person's next PIN sign-in. A second copy in the bell would point at a device, not a record. Revisit if a pilot loses one.

## The bell
- One bell for everyone signed in (it was front desk only). The badge counts approvals waiting for you plus unread notifications at the selected hotel (every hotel you see with All hotels). Polled every 30 seconds and on focus, as a background read.
- The menu: **Notifications** with **Mark all read** and **See all**, then *Waiting for you* (approvals, as before, with **All approvals**), then *Alerts*: the 5 newest, unread on a tinted row with a dot in the alert's colour, title, one detail line, the link (**Open night audit**, **Resume night audit**, **Open room 404**) and the time. Then *Your requests* (as before). Without front desk (approvals ship with it) the menu is Alerts alone.
- Tapping an alert's link opens the record and marks that alert read.

## The page (`/notifications`, #29)
- Header: **Notifications**, "Kemi Adeyemi · Duty manager · Kora Victoria Island" (name · role · hotel or All hotels), **Mark all read** (disabled when nothing is unread).
- Approvals line when any wait: "2 approvals waiting for you" · **Open approvals**.
- The list card: pills **All** and **Needs action N**; rows as in the bell, newest first, with the hotel name under All hotels; dates older than today read "3 Dec 18:20". 25 a page, server-paginated, with the usual pager.
- Aside: **What each role is alerted about** (read only): alert, who, In app ✓. A line under it: "In the app only for now. WhatsApp for the GM comes when a provider is chosen." No WhatsApp or Email columns, no Edit.
- States: loading skeleton; empty "Nothing waiting for you · Approvals and alerts for your role show up here. You're all caught up." with **See what you're alerted about** (scrolls to the table); error "Couldn't load your notifications" with **Try again**; offline: what was loaded stays, with "You're offline. New alerts show when you're back." and Mark all read disabled.
- Phones (375px): one column, the table under the list, 44px targets, no sideways scroll. Light and dark.

## Rules
- A notification is one row per recipient: organization, hotel, member, kind, the facts it shows (subject), read time. It is written in the same transaction as the event that causes it, so an alert never exists for something that rolled back.
- A kind's recipients, needs-action flag, tone, copy and link live in code: `packages/shared/src/notifications.ts` (subject schema, who, needs action) and `apps/web/src/components/notifications/format.ts` (words and link). Adding a kind is: the enum value, its subject, one `notify()` call, one copy entry.
- **Needs action** lists unread alerts of a kind that needs action. A resumed night audit that finishes marks its earlier "stopped" alerts read for everyone.
- If writing an alert fails, the event still happens: the alert is written in a savepoint of the event's transaction and the problem is reported (a rollback of the event still removes the alert).
- The same event never notifies the same person twice (unique member + kind + key, e.g. the night audit run and its version).
- Reads are the member's own rows only, in their organization, at hotels they can see now (losing a hotel hides its alerts). The hotel filter only narrows. Another person's notification id is "not found".
- Mark read and Mark all read change only your own rows; marking read is not audited (personal state, like a read receipt). The events that create notifications are already audited (`night_audit.completed`, `night_audit.interrupted`, brick 4's `room.inspection_failed`).
- No email, SMS, WhatsApp or push. Night audit's existing finance email when the day doesn't balance stays.

## Acceptance
- Night audit completes at Kora Victoria Island: Tunde (GM) and Adaeze (owner) each get "Night audit finished · Business date 25 Nov · Kora Victoria Island"; the front desk agent who ran it doesn't. A GM limited to Kora Ikeja GRA doesn't.
- A run interrupted (failed after its retries, or not balanced) gives both "Night audit for 25 Nov stopped" under Needs action, linking to Night audit.
- The badge counts approvals waiting plus unread alerts; Mark all read clears the alerts and leaves approvals; opening an alert marks it read.
- Another member, another group or a hotel outside your access never shows in your list or count (service tests).
- e2e on the demo seed, desktop and phone: the owner sees the seeded alert, opens it, the badge drops; `/notifications` in the accessibility scan, light and dark.

## Demo seed
Last night's audit at Kora Victoria Island is not run by the seed, so the seed adds one "Night audit finished" for the previous business date to Tunde and Adaeze at Kora Victoria Island, unread.

## Out of scope (post-go-live unless asked)
Notification settings per person or role (the design's Edit · owners), email/SMS/WhatsApp/push delivery and escalation ("WhatsApp after 5 min"), a daily digest, alerts for cash variance, company over credit limit, device offline over 2 hours and expiring licences, snooze or archive, a cleanup of old notifications (rows are small; add a 90-day purge job when a pilot has volume), real-time push instead of the 30-second poll.
