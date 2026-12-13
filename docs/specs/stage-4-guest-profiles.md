# Guest profiles across the group

- **Status:** built (Stage 4 brick 9, 13 Dec 2026)
- **Stage:** 4 (brick 9 of `stage-4-plan.md`)
- **Module:** Guests & Sales, with Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/front-desk-morning.md` (a blacklisted arrival warned at check-in); `docs/journeys/guest-stay.md` (a repeat guest's profile); `direct-booking.md` (a site, OTA or chat booking joins the guest's profile)
- **Screens:** Guest profile (#10), Guest list and merge duplicates (#41). Guests in the menu opens the list (Messages stays beside it).
- **Decisions:** 0031 (guest ID images private), 0021 (`guests_sales` switch).

## Problem
The group has one guest record per person, but nobody can see it. The desk can't tell that the man at the counter has stayed nine times at Ikeja, that he likes a high floor, or that the GM barred him last year for damage. Site, OTA and chat bookings create a second "Kwame Mensah" each time. Hotels need one profile per person they can open, keep tidy and trust.

## Persona and job
- **Front desk** (Chiamaka), many times a day: opens a guest from a reservation or search to see stays, preferences and notes; is warned about a blacklisted guest at booking and check-in.
- **Front office manager / GM** (Tunde), weekly: merges duplicates, sets VIP, blacklists with a reason.
- **Owner** (Adaeze): sees a guest's stays across all her hotels.

## Success looks like
- A guest's profile opens in 2 clicks from any reservation, with every allowed stay and the total spent.
- Repeat guests from the site, OTAs and chats land on their existing profile, so new duplicates fall to near zero.
- No blacklisted guest is booked or checked in without the desk seeing the reason.

## User flow
1. Chiamaka opens **Guests**: a server-paginated list across the group, searchable by name, phone or email (masked as today). Each row shows the name, masked contact, VIP, Blacklisted, the last stay (hotel and date) and stays count. Filters: All, VIP, Blacklisted, Possible duplicates.
2. She opens **Kwame Mensah** (1 click). The profile has:
   - details (title, names, masked phone and email with **Show** for people allowed to see them, nationality, ID masked as today)
   - **Stays** at every hotel she may see, newest first, each with the reservation link, dates, room type, status and total
   - **Preferences** (short tags: "High floor", "Extra pillows", up to 20)
   - **Notes** (dated, with who wrote them; append-only, archive your own)
   - VIP and Blacklisted badges
3. Tunde sees "2 possible duplicates" on the list filter, opens **Ama Owusu / Ama Owusu**, compares them side by side, chooses which phone, email and names to keep, and clicks **Merge** (confirm: "Merge into one profile? Stays, notes and chats move to the kept profile. This can't be undone."). The other profile is archived and points to the kept one.
4. Tunde blacklists a guest: **Blacklist**, reason required ("Damaged room 214, unpaid ₦180,000, 2 Nov"). The badge shows at once.
5. Next week that guest is picked in **New reservation**: a red banner "Blacklisted · Damaged room 214…" with the reason. The booking can continue unless the hotel turned on **Block blacklisted guests**. At check-in the same banner shows.

## Acceptance criteria

### Main path
- **List and search:** group-wide, server-paginated, sorted by last stay. Search uses the existing trigram search; contact details are masked in the list. Possible duplicates are pairs of active profiles sharing a normalised phone or a lower-case email, or the same full name and nationality with no conflicting phone or email, computed on the server, at most 100 pairs.
- **Profile:** details edit with the existing guest edit rules (corrections, audited with field names and masked values). VIP is a switch here (audited). Preferences are tags of 1–40 characters, up to 20. Notes are 1–1,000 characters, append-only; the author can archive their own note, and archived notes stay hidden.
- **Stays:** reservations of the guest at the hotels the member may read (property scoping). The count and total spent cover only those hotels; the owner and group roles see all.
- **Merge:** two active profiles of the same group, chosen kept and other, with per-field choice (title, names, phone, email, nationality). In one transaction:
  - reservations, stays, folios' guest links, conversations, notes, preferences (union), guest messages and the review opt-out (if either opted out) move to the kept profile
  - VIP is true if either was VIP
  - blacklisted if either was; both reasons are kept in the history
  - the other profile gets `archivedAt` and `mergedIntoId`; it is never deleted
  - ID data, each kind on its own: the other's registrations move only when the kept profile has no registration with an ID, and its ID photos and scans only when the kept profile has none. Rows not moved stay on the archived profile, and any guest data export or erasure follows `mergedIntoId` to reach them
  - audited `guest.merged` with both ids, the kept fields' names (masked values) and counts moved

  Merging an archived profile, a profile into itself, or across groups is refused. Opening a merged profile's link shows the kept one.
- **Blacklist:** set with a reason (5–500 characters) and lifted with a reason. Both are audited and both stay in a short history on the profile.
  - **Warning:** a banner with the reason in New reservation (guest step and review), Modify, Walk-in, Check-in, the reservation detail and the tape chart's booking popover.
  - **Block:** a per-hotel setting **Block blacklisted guests** (off by default; GM). When on, the desk can't book, walk in or check in a blacklisted guest at that hotel ("Blacklisted guests can't be booked at <hotel>. Ask the GM to lift it.").
  - **Incoming bookings:** site, OTA and chat bookings are never refused, since the guest or channel has already been told yes. A blacklisted guest's incoming booking goes under **Needs attention** for the GM and front desk: "Blacklisted guest booked · <name> · <dates> · <reason>".
- **Matching incoming bookings:** when a site, OTA or chat booking arrives (bricks 1, 5 and 8), the guest joins an existing profile when its normalised phone or lower-case email matches exactly one active profile **and** that profile's first name and last name both match, ignoring case, accents and spaces. Otherwise a new profile is created, and it shows under Possible duplicates if phone or email matched. The booking's own details never overwrite the profile's, and its confirmation and later messages go to the phone and email typed on the booking, never the profile's. This replaces brick 1's "phone, email and name all match" rule with the plan's phone-or-email rule, guarded by both names, so a shared family phone or email doesn't merge two people.
- **ID:** numbers stay encrypted and masked, and images private with short-lived links (decision 0031). The profile shows "ID on file" and the masked number to people who can already see it at check-in.

### Organization isolation
- Profiles, notes and merges are filtered by the organization from the session. Another group's guest ids give "not found", including in merge (tested).

### Property scoping
- An Ikeja-only member sees the profile, its notes and preferences (group data), but only Ikeja stays and totals. The blacklist reason is visible to all, because it's a safety warning (tested).

### Permissions, limits and approvals
- **View the list and profiles:** the existing guest view permission.
- **Edit details, preferences, notes and VIP:** the existing guest edit permission.
- **Blacklist, lift the blacklist and merge:** a new matrix row **Blacklist and merge guests** (front office manager where the role exists, GM, group admin, owner; personal sign-in).
- **Block blacklisted guests:** set by the GM per hotel.
- No approvals.

### Audit events
`guest.updated`, `guest.vip_changed`, `guest.note_added`, `guest.note_archived`, `guest.preferences_changed`, `guest.blacklisted` (reason), `guest.blacklist_lifted` (reason), `guest.merged`, `guest.contact_viewed` (Show: who and which guest, never the values), and `property.blacklist_block_changed`.

### Leakage exceptions
- None. A blacklisted guest's incoming booking is an attention line in the owner's daily report.

### Offline behaviour
- The profile and list need a connection. The desk's offline booking and check-in show the blacklist warning from the guest data already on the device; a block is enforced when the command syncs, and a refused sync shows in the sync queue with the reason.

### Business date
- Not relevant (stays show their own dates).

### Tax lines
- Not relevant.

### Foreign currency
- Totals spent are NGN, as the folios are.

### Availability locking
- Merge moves reservations without touching inventory.

### Empty, error and edge cases
- No guests: "No guests yet. Guests appear here when you book them." No duplicates: "No possible duplicates." Merging two blacklisted profiles keeps both reasons. Merging a profile with an open conversation moves it. A profile with in-house stays can be merged. Two people merging the same pair at once: the second gets "Already merged" (locked rows).

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none. Folios follow their reservation.
- **Jobs:** none.
- **Notifications:** Needs attention for a blacklisted guest's incoming booking (GM, front desk).

## UI copy
Follow `ux-writing`. **Guests**, **Possible duplicates**, **Merge**, **Blacklist**, **Lift blacklist**, **Add note**, **Preferences**; banner "Blacklisted · <reason>"; toast "Profiles merged"; empty states above.

## Out of scope
Undoing a merge, loyalty points, marketing segments, guest documents beyond the existing ID, a guest-facing profile, company profiles (Stage 1), automatic merging, matching on name alone, travel agents (brick 10).

## Tests
- Service: list, search and duplicate pairs; profile stays scoped to an Ikeja-only member; edit, VIP, preferences and notes; merge moves every linked row, archives the other and is audited, with refusals (archived, self, other group, concurrent); blacklist with a reason, the warning flags and the block per hotel on book, walk-in, check-in and sync; incoming site, OTA and chat booking matching (phone or email plus first and last name; phone only; email only; phone and email naming different profiles; shared phone with a different first or last name gives a new profile and a duplicate pair; messages to the booker's own contact); a blacklisted incoming booking goes under Needs attention; cross-organization.
- e2e (desktop and phone): open a profile from a reservation, merge the seeded pair, blacklist a guest and see the banner in New reservation. Accessibility lines for the list and the profile, light and dark.

## Demo seed
- Mr Kwame Mensah's profile with stays at Victoria Island and Ikeja, preferences "High floor" and "Extra pillows", and one note.
- A duplicate pair "Ama Owusu" (the same phone, one with an email).
- One blacklisted guest with a reason, plus Ikeja's **Block blacklisted guests** off and Victoria Island's on.

A one-off `apps/api/src/seed/guest-profiles-once.ts` adds the same to an already-seeded database.
