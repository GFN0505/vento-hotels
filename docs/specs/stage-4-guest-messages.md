# Guest messages (confirmation, pre-arrival, review request)

- **Status:** built
- **Stage:** 4 (brick 3 of `stage-4-plan.md`)
- **Module:** Guests & Sales
- **Walkthroughs:** golden thread hop 3 (the WhatsApp pre-arrival message; its guest-app half is out); `docs/journeys/direct-booking.md` (the confirmation after a site booking)
- **Screens:** Message templates and message log #43 (`MsgTemplates`, `MsgTemplatesDark`, `Messages`)
- **Decisions:** 0039 (Resend for email, Termii for SMS, Meta WhatsApp Cloud API), 0011 (providers behind interfaces), 0021 (`guests_sales` switch), 0025 (pg-boss jobs).

## Problem
Today the desk copies a confirmation into WhatsApp by hand, pre-arrival reminders depend on someone remembering, and nobody asks happy guests for a review. Every hotel needs the same three messages sent on time, in its own voice, on the channel Nigerian guests actually read (WhatsApp first), with proof of what was sent.

## Persona and job
- **GM** (Tunde Bello), once at setup: turns each message on, edits the text, sets the review link, connects WhatsApp.
- **Front desk** (Chiamaka Eze), daily: checks the log when a guest says "I didn't get anything", sends a failed one again.
- **Guest**: gets the confirmation within a minute of booking, a reminder two days before arrival, a review request the day after leaving.

## Success looks like
- A confirmation leaves within 60 seconds of the booking committing.
- No guest ever gets the same message kind twice for one reservation (idempotent per reservation × kind × channel).
- Every message is in the log with its status within 5 minutes of the provider reporting it.
- Zero secrets or full phone numbers or emails in logs (NDPA); the log screen masks them.

## User flow
1. Tunde opens **Guests › Messages › Templates** (`MsgTemplates`): three cards (Confirmation, Pre-arrival, Review request), each with an on/off switch (Confirmation starts on, since the owner's 26 Dec 2026 test of a new hotel that sent nothing; the others start off), the email subject and text, the SMS text (with its character count and SMS parts), and the WhatsApp template's name and status ("Approved by Meta" / "Waiting for approval" / "Not set up"). Placeholders as chips: guest first name, hotel name, arrival and departure dates, nights, room type, reservation number, total, amount paid, balance, manage link, hotel address, phone, check-in time, review link. **Send me a test** sends to his own email on file only (never a typed address), at most 5 an hour per person and hotel (audited `guest_messages.test_sent`).
2. **Channels** card: email from "<Hotel name> <bookings@…>" with replies to the hotel's email (set here); SMS sender ID, shown read-only (default "Vento"; the Vento team sets the hotel's own with `pnpm features sms-sender` once Termii has registered it, audited as the Vento team); WhatsApp: the hotel's Meta phone number id, business account id and access token (stored encrypted, shown masked), **Check connection**.
3. Ada books on the site: within a minute she gets the confirmation on WhatsApp and by email.
4. Two days before arrival at 10:00 hotel time, the pre-arrival message goes out (the stay and what's left to pay, hotel address, check-in time, phone, manage link).
5. The day after check-out at 11:00, the review request goes out with the hotel's review link.
6. Chiamaka opens **Guests › Messages › Log** (`Messages`): newest first, filters by kind, channel, status and date, search by guest name or reservation number; each row shows guest, masked recipient, kind, channel, status (Queued, Sent, Delivered, Read, Failed with the reason, Skipped with why) and time. A failed row has **Send again**. The reservation detail's activity shows the same messages.

## Acceptance criteria

### Main path
- Given a reservation becomes `confirmed` (any source: desk, site, import excluded, OTA later), when Confirmation is on, then a job sends it after commit; a site booking awaiting payment gets it when the hold ends paid (a released hold sends nothing).
- Given a stay arriving in 2 days (hotel time zone, a configuration value), then Pre-arrival goes at 10:00 hotel time if the reservation is still confirmed and not checked in; a booking made inside that window gets it only if arrival is more than 12 hours away.
- Given a check-out, then the Review request goes the next day at 11:00 hotel time, only if the review link is set and the guest hasn't opted out.
- Given a guest with a phone and the hotel's WhatsApp connected, then the message goes on WhatsApp (approved template with the placeholders as parameters); if WhatsApp isn't set up, the template isn't approved, or the send fails as undeliverable, then by SMS. Given an email address, the message also goes by email. No phone and no email: Skipped, "No phone or email".
- Given the same reservation, kind and channel, then at most one message is ever sent (unique key); a modification doesn't resend the confirmation (a cancellation message is out of scope). **Send again** is the only resend, by a person, audited; a resent email gets its own idempotency key. A sender that dies after handing an SMS or WhatsApp to the provider never re-sends it: the row is marked sending before the call, and a stale claim on it becomes Failed "Check before sending again" (an email is retried, as Resend drops a repeated key). A delivery status that arrives before the provider's id is recorded is kept for a day and applied when it is. The scheduler always writes a row (Skipped with why) for a message it found due, oldest first.
- Given a provider's delivery webhook (Resend, Termii, Meta), then the status updates after the signature check; unknown ids are ignored.
- Given a guest replies STOP (SMS or WhatsApp) or clicks the email's "Don't send me review requests", then the guest profile records the opt-out and review requests stop (matched on the normalised phone's keyed hash, which the 12-month clean-up keeps; an SMS STOP only for the groups whose sender ID sent to that number, a WhatsApp STOP only for the group whose number it is); confirmations and pre-arrival are service messages and still go.
- Given a template, then text is plain (the HTML email is built from it, see Email design), placeholders unknown to the list are refused on save, SMS is warned above 3 parts, WhatsApp text can't be edited here (it must match the approved template in Meta). Defaults are written with `ux-writing` in Kora's voice.
- Given a hotel with nothing connected, then email still goes (Resend is platform-wide), and the templates page says what is missing.
- Providers: `EmailProvider` (Resend adapter), `SmsProvider` (Termii adapter, new interface), `WhatsAppProvider` (Meta Cloud API adapter replacing `NoWhatsAppProvider`), each with a demo/memory provider for local and tests. Platform keys from env (documented in `.env.example`, no values); the hotel's WhatsApp token encrypted at rest like Paystack secrets.

### Organization isolation
- Templates, channels and the log belong to the hotel and its organization from the session; webhooks find the message by provider id and only update status. Another group's ids give "not found" (tested).

### Property scoping
- A member limited to Ikeja sees and sets up only Ikeja's messages (tested).

### Permissions, limits and approvals
- New matrix row **Set up guest messages** (GM, group admin, owner; personal sign-in). The log: anyone who can view reservations at the hotel. Send again: people who manage reservations or set up guest messages. No limits or approvals.

### Audit events
- `guest_messages.template_changed`, `guest_messages.channel_changed` (secrets never in before/after), `guest_message.resent`, `guest.messages_opted_out`. Automatic sends are not audit events; the log is their record.

### Leakage exceptions
- None.

### Offline behaviour
- Settings and the log are online only ("Needs a connection"). Sending is server-side; an offline desk's booking sends its confirmation when it syncs.

### Business date
- Schedules use the hotel's time zone and the stay's dates; not tied to night audit.

### Privacy (NDPA)
- The log keeps the rendered text and recipient for 12 months, then deletes them, keeping kind, channel, status and dates. Recipients masked in lists and logs (`+234 803 ••• 4567`, `a•••@gmail.com`). No marketing messages.

## Email design
Every email Vento sends shares one branded layout (decision 0049): HTML with the plain text beside it, a white card, one button, no remote content. For guest messages:
- **The hotel's template stays the words.** The text version is the template as rendered; the HTML shows the same lines.
- **Confirmation and pre-arrival** lift the stay into a **Your stay** card (room, check-in, check-out, nights, total incl. taxes, paid, balance, confirmation number, check-in time), with the address and a **Get directions** map link under it. The card shows only the facts the hotel's own template uses, so the text and the HTML always say the same; a template line made only of those facts ("Total {total} incl. taxes") isn't repeated beside the card, a sentence ("We look forward to welcoming you on {arrival_date}.") stays.
- **The link becomes the button.** "Manage your booking: {manage_link}" becomes a **Manage your booking** button; a sentence with a link in it keeps the sentence and the button carries the link (**Leave a review**). The plain link is under the button in small text.
- **Header and footer:** the hotel's logo and name; its address, phone, WhatsApp and reply-to email. The review request's "Don't send me review requests" link sits under the email, as in the text.
- Pre-arrival's default text now names the stay and what's left to pay (ux-writing: dates, room and amount up top); hotels that edited their template keep theirs.

## Out of scope
In-stay and cancellation messages, marketing and campaigns, two-way replies and the inbox (brick 6), Instagram, per-guest language, attachments (invoices), message costs and billing.

## Tests
- Service: each trigger (site paid, desk confirm, released hold sends nothing, pre-arrival window, review after check-out, opt-out), channel choice and fallback, one message per reservation × kind × channel under concurrent jobs, webhook signature and status update, template placeholder validation, masking, cross-organization and Ikeja scoping, retention job.
- e2e (desktop and phone): edit a template and send a test; book on the site and see the confirmation in the log; Send again on a failed row. Accessibility lines for templates and log, light and dark.

## Demo seed
Default templates for every hotel, with Kora Victoria Island's review link set and Demo WhatsApp connected (approved). Log: Mr Mensah's WhatsApp pre-arrival message delivered and read (hop 3), Ada Okafor's confirmation by email and WhatsApp, one SMS failed ("Number not reachable"), one skipped (no phone or email).
