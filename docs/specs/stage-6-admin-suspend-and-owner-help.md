# Vento admin: suspend a group, help a locked-out owner

Builds on `docs/specs/stage-6-vento-admin.md` and decision 0052. Owner asked for both on 24 Dec 2026, before the first paying hotel.

## Who and why
| Persona | Need |
|---|---|
| **Vento staff** (Seyi Bankole) | Pause a group that stopped paying or is leaving without losing its data, and switch it back on in one step. Get an owner back in after they lose their phone or email, without a database command. |
| **Group owner** (Adaeze Okafor) | Know at once if Vento has paused the group or changed something on their account, and why. |

## Suspend and reactivate
**On the group page**, a **Group status** card:
- Active: "Active. Its hotels are open as usual." and a danger button **Suspend group**.
- Suspended: an amber banner "Suspended since 24 Dec 2026, 14:02 by Seyi Bankole · {reason}" and a **Reactivate** button.

Both actions open a reason dialog (at least 3 characters).
- **Suspend dialog:** "Suspend Kora Hotels Group?" with the text "Its staff can't use Vento, its booking sites close and no guest messages go out. Bookings from channels are held for review. Nothing is deleted." The confirm is "Suspend group", styled as destructive.
- **Reactivate dialog:** "Reactivate Kora Hotels Group?" with the text "Everything comes back as it was, with the same modules." The confirm is "Reactivate".

**Groups list:** a "Suspended" badge beside the name.

**While a group is suspended:**
- **Hotel staff:** every hotel procedure answers FORBIDDEN with `data.code = 'GROUP_SUSPENDED'`. This covers sign-in sessions, PIN devices, kitchen displays and the clock.
  - They can still sign in. The hotel app then shows the **Account paused** page: "Your Vento account is paused", "Your data is safe: nothing has been deleted.", a line saying to call Vento, and **Sign out**. The page never takes a group name from its address, so nobody can make it show their own words as Vento's.
  - Invitation links to the group are refused, so nobody joins it while it's paused.
- **Everything gated by modules stops.** The group's features read as none, whatever its switches say or `VENTO_ALL_FEATURES`. That covers:
  - booking sites and manage-booking links (not found);
  - guest messages (skipped, "switched off");
  - booking assistant and inbox replies. WhatsApp and Instagram messages from guests are still kept, for staff to read once the group is back on, but nobody answers them meanwhile;
  - channel pushes;
  - OTA bookings, which are held as "needs a look", not lost;
  - POS guest menus;
  - city ledger reminders.
- **Payments:** Paystack webhooks are still recorded.
- **Kept as they are:** switches, data and scheduled settings. Reactivating restores everything.

**Records:**
- Each suspension and reactivation writes:
  - a group audit event, `group.suspended` or `group.reactivated`, by "{name} (Vento)" with the reason;
  - a platform activity row;
  - an email to the group's owners: "Your Vento account is paused" or "is back on".
- Each one runs in one transaction.
- Suspending a suspended group, or reactivating an active one, answers "already" (BAD_REQUEST).

## Help an owner sign in
**On the group page**, an **Owners** card lists every member with the owner role: name, email (with "not confirmed yet" when it isn't), and whether two-step is on. Each owner has three actions. Each needs a reason and is written to the group's audit log with "{name} (Vento)", the reason and the platform activity. Each emails the owner.

1. **Turn off two-step.**
   - What changes: removes their authenticator and backup codes and ends all their hotel sessions.
   - Email: "Vento turned off two-step sign-in on your account. Sign in with your password and set it up again in Settings."
   - Only shown when two-step is on.
2. **Send a password reset link.**
   - What changes: the hotel app's own reset email (30 minutes, design 24) goes to their sign-in email.
   - Nothing else changes until they use it.
3. **Change sign-in email.**
   - The new address must be valid, unused by any other account and not a Vento staff email.
   - What changes: their email changes and is marked unconfirmed, all their hotel sessions end, and any reset link sent to the old address stops working.
   - If the confirmation email doesn't go out, the change is still saved and the admin says so; **Send reset link** can follow.
   - The new address gets the hotel app's confirmation email.
   - The old address gets: "Vento changed the sign-in email on your account to {new}. If you didn't ask for this, call Vento."

**Rules:**
- The person must be an owner of this group, and not Vento staff. Otherwise the answer is NOT_FOUND.
- An owner of several groups is one account: the change applies to all of them, and each group's audit log records it.

## Acceptance
- Suspending Kora makes the hotel app answer GROUP_SUSPENDED, makes Kora's booking site not found and skips a queued guest message. Reactivating undoes all three. Both are audited once each.
- Turning off two-step lets the owner sign in with a password alone. Their old sessions are gone, and the audit, activity and email are written.
- A reset link reaches the owner's email.
- After an email change, the new address must be confirmed, and both emails are sent.
- A non-owner member and another group's owner answer NOT_FOUND, and hotel sessions can't reach any of it.
- The admin accessibility scan covers the status card, the owners card and their dialogs. The hotel app's scan covers the Account paused page.

## Behind the scenes
- **Migration:** a `group_suspensions` table, one row per suspended group: `organization_id` primary key, `suspended_at`, `reason`, `staff_id`, `staff_name`. Reactivating deletes the row; the history lives in audit and activity. It is a platform table: hotels only read it, through `loadFeatures` and the hotel middleware.
- **Admin dependencies** gain the hotel app's auth (for reset and confirmation emails) and `WEB_ORIGIN`.

## Out of scope
Billing and automatic suspension for non-payment; closing a hotel's channels at the channel manager (Vento does that in Channex by hand); helping members other than owners (the owner does that in Team); a hotel-side notice before suspension.
