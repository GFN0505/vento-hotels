# Guest profiles, blacklist and merging

Every guest has one profile across your hotels. Open **Guests** to find a guest, see their stays, preferences and notes, mark them VIP or blacklisted, and merge two profiles that are the same person. Profiles need a connection.

## Find a guest
1. Open **Guests** (under Guests & sales). The list shows every guest of the group, the latest stay first.
2. Type a name, phone or email in the search. Search a phone by the whole number or its last 7 digits or more, and an email by the whole address; part of either finds nothing. Searches by phone or email are limited to 30 an hour (10 in any 10 minutes) per person and 150 an hour for the group; name searches aren't. Phones and emails show masked, like `+234 803 ••• 4567`.
3. Use **All**, **VIP**, **Blacklisted** or **Possible duplicates** to narrow the list.
4. Click a guest to open the profile. From a reservation, click the guest's name.

## What a profile shows
- **Details**: title, name, nationality and the masked phone and email. Guests who booked online show **Nationality not given** until check-in. **Show** reveals them if you manage reservations. You can Show up to 120 details an hour (60 in any 10 minutes). If you can see IDs at check-in, you also see "ID on file" with the masked number.
- **Stays** at the hotels you work at, newest first, each linking to its reservation, bookings to come included. The number of stays, the list's **Last stay** and **Total spent** count only stays that happened (checked in or out), at those hotels only. **Guest since** is the guest's first stay, or the day the profile was made if that's earlier.
- **Preferences**: short tags such as "High floor" or "Extra pillows", up to 20. Type one and click **Add**; click × to remove it.
- **Notes**: dated, with who wrote them. Notes can't be edited; you can **Archive** your own.
- **VIP**: tick **VIP guest**.

Click **Edit** to correct a name, title, nationality, phone or email. Leave phone or email empty to keep what's on file. Changing a phone or email needs **Change a guest's phone or email** (front desk, GMs and the owner by default); without it those two fields are locked. The change is recorded with the old and new values masked.

## Blacklist a guest (GMs)
1. Open the profile and click **Blacklist**.
2. Say why (5 to 500 characters), for example "Damaged room 214, unpaid ₦180,000, 2 Nov", and click **Blacklist**.

From then on, anyone who books, walks in, checks in or opens a reservation for this guest sees a red banner: "Blacklisted · <reason>". Each set and lift stays in **Blacklist history**. To undo it, click **Lift blacklist** and give a reason.

### Block blacklisted guests at a hotel
In **Settings › Hotels**, open the hotel and set **Block blacklisted guests** to **Yes**. The desk then can't book, walk in or check in a blacklisted guest at that hotel: "Blacklisted guests can't be booked at <hotel>. Ask the GM to lift it." A check-in done offline is refused when it syncs and waits in the sync queue with that reason.

Bookings from your website, OTAs and chats are never refused, because the guest has already been told yes. They show under **Needs you now** on Home: "Blacklisted guest booked · <name> · <dates> · <reason>".

## Merge two profiles (GMs)
1. In **Guests**, choose **Possible duplicates**. Two profiles show here when they share a phone or an email, or the same name with no nationality that differs.
2. Click **Compare** to see them side by side.
3. Choose the **Profile to keep**, then for each detail that differs, whose value stays.
4. Click **Merge** and confirm: "Merge into one profile? Stays, notes and chats move to the kept profile. This can't be undone."

Merge is group-wide: it moves the guest's stays at every hotel, not only yours. The other profile is archived and its old link opens the kept one. Preferences are joined. If either was VIP or blacklisted, the kept profile is too. If two people merge the same pair at once, the second sees "Already merged. Open the kept profile."

## How bookings find a guest
A booking from your website, an OTA or a chat joins an existing profile when its phone or email belongs to exactly one profile **and** both the first and last name match (capitals, accents and spaces don't count). Otherwise Vento makes a new profile, so a family sharing one phone stays separate. The booking never changes the profile's details, and its confirmation goes to the phone and email the guest typed. If it looks like the same person, merge them from **Possible duplicates**.

## Related
- [Take a phone booking](../reservations/take-a-phone-booking.md)
- [Answer guest chats on WhatsApp](answer-guest-chats-on-whatsapp.md)
