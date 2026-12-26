# Direct booking

## Who, goal, device, stage
- **Who:** Ada Okafor, a guest in Lagos booking Kora Victoria Island for an anniversary. Staff: Tunde Bello (GM, sets up the site), Chiamaka Eze (front desk, morning).
- **Goal:** for Ada, book two nights in under a minute from the hotel's Instagram link, paying at the hotel. For the hotel, a booking that can't break the inventory or a rate's restrictions and that the desk sees at once.
- **Device:** Ada's Android phone on mobile data (Chrome). Tunde and Chiamaka use the front desk PC.
- **Stage:** 4, brick 1 (pay at the hotel) and brick 2 (a deposit paid on the site, steps 6–8). Brick 3 adds the confirmation message by WhatsApp or SMS and email (step 3). Brick 6 adds the Guest inbox: Ada asks on WhatsApp first and Chiamaka books from the chat (steps 9–12). Brick 7 adds Instagram DMs to the same inbox (steps 13–14). Brick 8 adds the booking assistant, which answers chats at once with live prices and a booking link and hands the rest to the team (steps 15–17).
- **Screens:** 9 (booking engine: `BookingDesktop`, `BookingRooms`, `BookingCheckout`, `BookingDone`), Rates & channels › Booking site (pattern), the manage page, tape chart, notifications.
- **Demo seed:** both Victoria Island (`/book/kora-victoria-island`) and Ikeja (`/book/kora-ikeja`) are on, with photos and texts; Best available and Bed & breakfast are on the site; Ada Okafor's booking from the site is already there, and the seed prints her manage link. Since brick 2 Victoria Island's site asks a 30% deposit (Demo Paystack, local only; Ikeja stays pay at the hotel): Ngozi Eze's site booking is paid, and Bayo Adeyemi's unpaid one was released after 30 minutes. Since Stage 6, Kora Abuja's site (`/book/kora-abuja`) asks the first night by bank transfer: Chidi Nwosu said he's paid, Funke Bello hasn't yet, and Emeka Obi's booking was released (steps 8b–8e). Steps 1–5 read as on a site that takes no payment (Ikeja's, or Victoria Island's set back to **At the hotel**).

## The walkthrough

1. **Tunde turns the site on.**
   - *Does:* **Rates & channels › Booking site**. Ticks **Take bookings on the site**, keeps the link `/book/kora-victoria-island`, adds the phone guests can call (+234 803 456 7890) and WhatsApp, writes the cancellation words, adds a cover photo and, for Deluxe King, three photos (**First** picks the one guests see first) and "32 m² · king bed · city view · rain shower. Our most booked room." Leaves Best available and Bed & breakfast on, turns Non-refundable off. **Save changes**, then **Copy link** for Instagram.
   - *Sees:* "Taking bookings" beside the title; Acme Energy's plan is greyed "Corporate only".
   - *Behind the scenes:* `booking_site.settings_changed`, `booking_site.photo_changed` and `rate_plan.booking_site_changed` audit events. Photos are resized on the PC before they upload and get random public names. Changing the link later asks first: the old one stops working.

2. **Ada picks dates (her phone).**
   - *Sees:* the hotel's name over its cover photo, "Rooms from ₦140,000 a night in December, taxes included. Reserve today and pay when you arrive.", and a calendar with the lowest price on every night; the cheapest nights are green, a night with nothing left is struck through and says Full.
   - *Does:* taps the day she arrives and the day she leaves, then **See rooms from ₦300,000**.
   - *Sees:* "Rooms for 3–5 Dec 2026": each room type with its photos (arrows turn them), its text, "Only 2 left" when 3 or fewer, and the total for the stay with taxes and service charge included. **Add breakfast** changes every price at once. A type with no rooms left says "Full" with **Other dates**; a stay too short says "Minimum 3 nights" with **Make it 3 nights**.
   - *Behind the scenes:* each night's price is the cheapest room still free (decision 0057); rooms left come from the same `room_type_inventory` as the desk, never counting the overbooking limit; prices from the same quote service as New reservation.

3. **Ada books.**
   - *Does:* **Choose** on Deluxe King, enters her full name, phone and email, adds a note ("Celebrating an anniversary. A quiet room, please."), keeps **Reserve free**, and taps **Reserve my room**.
   - *Sees:* under each choice, three steps: what she pays now, until when the room is held, and what she pays at check-in. Then "You're booked, Ada" over the hotel's photo with the booking number, stay, room, guests, check-in time, what's left to pay, the address, **Message the hotel** and **Copy link to this page**. The page's address is her private link. Within a minute the confirmation arrives on WhatsApp (SMS if the hotel's WhatsApp isn't connected) and by email, with the booking number, dates, total and the manage link.
   - *Behind the scenes:* one transaction through the desk's booking service, inventory rows locked in the standard order, rooms left and restrictions checked again, the price quoted again. The reservation is `confirmed`, source `booking_engine`, channel "Booking site", no deposit; Ada joins her profile when her phone or email names exactly one profile and her first and last name match it (capitals, accents and spaces don't count; Stage 4 brick 9), otherwise she is added as a new guest, under **Guests › Possible duplicates** if her phone or email was already on a profile; the booking never changes the profile's details. The same rule matches OTA and chat bookings. A blacklisted guest's booking is still taken and shows under Needs you now ("Blacklisted guest booked · …") and in the owner's daily report. The same transaction queues her confirmation, to the phone and email she typed (never the profile's) (one per channel, never twice); the sender job sends it after the commit, and **Guests › Messages › Log** shows it Sent, then Delivered and Read as WhatsApp and Resend report back. A deposit booking (step 7) is confirmed once its payment is recorded. A double tap returns the same booking. If someone took the last room meanwhile: "Someone just booked the last room. Pick another room or other dates." and the rooms show again.
   - *If she fills the form in again:* after a reload or the Back button, the same phone or email for any of the same nights books nothing. The page says "You already have booking VI-2612-0041 for these nights." with **Open my booking** and **Book another room**.

4. **Chiamaka sees it.**
   - *Sees:* the bell: "New booking on the site · Ada Okafor", "2 nights from Thu 3 Dec · VI-2612-0012 · Kora Victoria Island", which opens the booking. On the tape chart it's in the Unassigned lane for Deluxe King; Arrivals lists it on the day with the note.
   - *Behind the scenes:* `reservation.created` with actor "Booking site", no person or device, and a hash of Ada's network address.

5. **Ada changes her mind.**
   - *Does:* opens her manage link, **Cancel booking**, reads "It costs nothing. Your room goes back on sale.", then **Yes, cancel it**.
   - *Sees:* "Booking cancelled", "Nothing to pay. We hope to see you another time." and **Choose new dates**. After the free cancellation time the button is gone: "Call the hotel to change or cancel on +234 803 456 7890."
   - *Behind the scenes:* the desk's cancel service with reason "Cancelled by the guest online"; the nights are released at once.

6. **Tunde asks for a deposit (brick 2).**
   - *Does:* **Rates & channels › Booking site › Payment**: **Deposit**, **A percentage**, 30, **Save payment**.
   - *Sees:* "The site asks for a deposit". Before Kora Hospitality Ltd connected Paystack the choices were greyed with "Connect Paystack in Settings › Payments first."; "Unpaid bookings are released after 30 minutes." under the heading.
   - *Behind the scenes:* `booking_site.payment_settings_changed` with before and after. Non-refundable plans now show on the site, paid in full.

7. **Ngozi pays her deposit on her phone.**
   - *Does:* books Standard Queen · Best available for three nights as Ada did, picks **Guarantee my room**, sees "₦78,000 now", "Paystack fee ₦1,285" and "Pay the other ₦182,000" at check-in, taps **Pay ₦79,285**, pays by card on Paystack's page.
   - *Sees:* back on her booking's page, "Checking your payment…", then "You're booked, Ngozi" and "We have your ₦78,000. Your room is held all night, however late you arrive."
   - *Behind the scenes:* one transaction books the room (held until 30 minutes from now, guarantee deposit) and makes a checkout payment request with no shift or member; Paystack's page is asked for after it commits. Paystack's webhook, the page's check and the every-minute job all go through Verify Transaction; whichever comes first records the payment once on Folio A (method Paystack, the business date, actor "Booking site"), the hold clears, and Chiamaka's bell says "Paid on the site · ₦78,000 · Ngozi Eze". The reservation's Deposit card reads "Paid on the booking site".

8. **Bayo never pays.**
   - *Does:* books, reaches Paystack's page and closes it.
   - *Sees:* his booking's page: "Pay ₦79,285 by 14:32 to keep this booking." with **Try again** (a new Paystack transaction, same booking). After 14:32: "Booking released", "This booking was released because payment wasn't completed. Its rooms are back on sale." and **Choose new dates**.
   - *Behind the scenes:* the job gives the checkout one last Verify, then cancels through the desk's cancel service with "Payment not completed", no penalty, every night released. The desk sees the hold as "Awaiting payment · held until 14:32", then "Released · payment not completed". If his money still arrived, it would be recorded as credit and Chiamaka's bell would list "Paid after the booking was released · refund or rebook" under Needs action.

8b. **Kora Abuja takes transfers instead (Stage 6, decision 0055).**
   - *Does:* Adaeze, at Kora Abuja (its company has no Paystack), opens **Rates & channels › Booking site › Payment**, ticks **Let guests pay by bank transfer**, keeps Access Bank ••••1122 (the hotel's guest transfer account) as **Account guests transfer to**, **Hold unpaid bookings for** 2 hours and **Deposit · first night**, and saves.
   - *Sees:* "Guests see Access Bank · 0690001122 · Kora Hotels Abuja Ltd" and "Changing this emails the owners."
   - *Behind the scenes:* `booking_site.transfer_account_set` is audited, and the owners are emailed (a setup change on the daily report at a live hotel).

8c. **Funke books and is told how to pay.**
   - *Does:* books a Deluxe King on `/book/kora-abuja` for two nights, picks **Guarantee my room** (Reserve free is picked first), sees "₦140,000 now" with its three steps (transfer now, cancel and get it all back until 48 hours before, pay the other ₦140,000 at check-in), taps **Continue to transfer**.
   - *Sees:* "Transfer ₦140,000 to keep your room", "Send it by 16:30. We hold your room until then.", the bank and account name, the account number, amount and transfer description each with **Copy**, and **I've paid**. Within a minute the same comes by SMS (or WhatsApp) and email.
   - *Behind the scenes:* one transaction books the rooms through the normal inventory locks (the reservation is `confirmed`) and makes a transfer hold, **Awaiting transfer**, with the account she was shown.

8d. **Chidi presses "I've paid".**
   - *Does:* transfers from his bank app, then taps **I've paid**.
   - *Sees:* "The hotel is checking for your transfer. We hold your room until 16:30 today while they check. This page changes by itself when they confirm, and you can close it and come back. If they haven't confirmed by then, the room goes back on sale." If he cancels now, the question and the cancelled page say what becomes of money already sent, by the terms he booked on: all of it back, or the first night kept. **Send your receipt on WhatsApp** opens the hotel's number with his booking number, name, dates and amount typed in.
   - *Behind the scenes:* the desk's bell says "Guest says they paid by transfer · ₦… · Chidi Nwosu"; his booking moves to the top of **Transfers to confirm** and is held an hour longer.

8e. **The desk confirms what it sees in the bank.**
   - *Does:* with her shift open, Adaeze opens **Front desk › Transfers to confirm**, finds Chidi's credit in the Access Bank account, presses **Confirm payment**, types the session reference, ticks **I've seen this in the bank account**, confirms.
   - *Sees:* "Payment recorded. <booking number> is confirmed and the guest's confirmation is on its way." Chidi's page now reads "You're booked" and his confirmation arrives.
   - *Behind the scenes:* a bank transfer deposit on Folio A into Access Bank ••••1122 (Not confirmed until a GM or the bank matching confirms it), the booking confirmation queued, `transfer_hold.confirmed` audited and listed on tomorrow's owner report under **Booking transfers confirmed by hand**. Had Funke never paid, the job would release her booking after 2 hours through the cancel service (no penalty, nights back on sale) and send "Booking released".

8f. **Halima reserves free (decision 0056).**
   - *Does:* books at Kora Abuja and keeps **Reserve free** ("Pay nothing now", held until 18:00 on the day), then **Reserve my room**.
   - *Sees:* "You're booked, Halima" with the time her room is held until. For a stay between 24 Dec and 1 Jan she would only see **Guarantee my room**, "… are busy, so the hotel asks for this."
   - *Behind the scenes:* the reservation is confirmed with no guarantee and its own free-to-cancel terms; the site booking stores the time to release it.

8g. **She's running late.**
   - *Does:* on the arrival day opens the link in the hotel's message, picks 21:00 and taps **I'm still coming**.
   - *Sees:* her room is now held until 22:00. Had she not answered, "Room released" with **Book again**, and nothing to pay.
   - *Behind the scenes:* a job every minute releases a room past its time through the cancel service. The desk sees "Held until 22:00" on the reservation and can press **Keep the room**.

8h. **Funke cancels a guaranteed room the day before.**
   - *Does:* on **Manage booking**, taps **Cancel booking**.
   - *Sees:* "Cancel this booking? The hotel keeps ₦140,000." Up to 48 hours before check-in it would be free, and the page would say the hotel owes her the deposit back, with **Send my account details on WhatsApp**.
   - *Behind the scenes:* the server checks the charge is still the one she read, posts it on Folio A with its tax lines, and frees the nights.

9. **Ada asks on WhatsApp first (brick 6).**
   - *Does:* from her other phone, writes to Kora Victoria Island's WhatsApp number: "Hi, do you have a room for 20–22 Dec? Two of us, a Deluxe if possible."
   - *Sees (Chiamaka, front desk PC):* **Guest inbox 2** in the menu (Ada's chat and an Instagram DM, step 13). In Guest inbox, Ada's chat is first: bold with a dot, a **WhatsApp** label, "Unassigned", "2 min". She opens it; above the messages, "+234 809 551 0423 · New guest" (the number matches no profile), and the badge drops to 1 for everyone.
   - *Behind the scenes:* Meta calls brick 3's signed WhatsApp webhook; the message is stored once (hotel × Meta's id), in a conversation for that hotel and number. The list reads again every 15 seconds; there are no sockets.

10. **Chiamaka answers.**
   - *Does:* **Take over**, then **Quick replies › Rooms and prices**, edits the filled text ("Hello Ada, … a Deluxe King is free on 20–22 Dec. Shall I book it?") and **Send** (⌘↵).
   - *Sees:* "You are handling this"; her reply on the right with "Chiamaka Eze · 09:14 · Sent", then Delivered and Read as Meta reports them.
   - *Behind the scenes:* `conversation.taken_over`; the reply is written as Sending with the composer's key before it goes out (a double click sends once), then gets Meta's id. Free text only within 24 hours of Ada's last message, checked on the server.

11. **She books from the chat.**
   - *Does:* Ada answers "Yes please". **New reservation** in the chat: the New reservation sheet opens with Ada's name and number filled and source WhatsApp; she picks the dates and Deluxe King and books.
   - *Sees:* "Booked VI-2612-00xx for Ada Okafor"; the sheet closes and the chat shows a line "Booked VI-2612-00xx" that opens the booking.
   - *Behind the scenes:* the desk's booking service and inventory locks as any booking; `reservation.created` carries the conversation; the new guest profile is linked to the chat, so her next message shows her name and stays.

12. **Three days later.**
   - *Sees:* Ada hasn't written again. Instead of the reply box: "Over 24 hours since Ada's last message. WhatsApp only allows an approved template now." and **Send follow-up template** (the hotel's approved `vento_follow_up`, with her first name and the hotel's name). When Ada answers, the reply box is back. At the end of her shift Chiamaka clicks **Hand back** (or **Assign** to Tunde).
   - *Behind the scenes:* `conversation.handed_back` / `conversation.assigned`. Chats are kept 12 months after their last message; **Delete chat** (GM, on Ada's request, with a reason) removes it at once and leaves only the audit event.

13. **Tolu asks on Instagram (brick 7).**
   - *Does (Tunde, once):* on **Guest messages › Channels › Instagram**, pastes the hotel's Instagram professional account id and an access token from Meta, **Save Instagram**; the block shows "Connected · @korahotels_vi". (In the demo, Victoria Island is on Demo Instagram already.)
   - *Does (guest):* @tolu.travels sends Kora Victoria Island's Instagram a DM: "How much is a Deluxe this weekend? Friday to Sunday, two of us."
   - *Sees (Chiamaka):* the chat in the same list, bold with a dot and an **Instagram** label, "Tolu Adeyemi", "@tolu.travels" where a WhatsApp chat shows the number. **Channel: Instagram** narrows the list to Instagram chats.
   - *Behind the scenes:* Meta calls the signed Instagram webhook (same app secret and verify token as WhatsApp); the hotel is found by its Instagram account id only; the DM is stored once (hotel × channel × Meta's id), in a conversation for the hotel and Tolu's Instagram-scoped id; her name and @username come from Meta's profile call once ("Instagram guest" if it fails). Instagram gives no number, so the chat isn't linked to a profile until a booking is made from it.

14. **Chiamaka answers and books from the DM.**
   - *Does:* **Take over**, **Quick replies › Rooms and prices**, edits and **Send**; Tolu answers "Book it"; **New reservation** opens the sheet with Tolu's name and source **Instagram**; Chiamaka asks Tolu for her number in the chat, types it in and books.
   - *Sees:* her reply with Sent, then Read (Instagram reports read, not delivered); "Booked VI-2612-00xx" in the chat. Two days later the reply box says "Over 24 hours · Instagram allows a reply from a person for 7 days"; after 7 days it's replaced by "Instagram doesn't allow replies 7 days after the guest's last message. Ask them to message again." (Instagram has no template.)
   - *Behind the scenes:* replies up to Meta's 1,000 bytes (an emoji or ₦ counts for more than one; "Too long for Instagram"), sent through the hotel's account with the composer's key; after 24 hours with Meta's `HUMAN_AGENT` tag, all checked on the server. A reply someone sends from the Instagram app on their phone shows in the chat as **Sent from Instagram**; a message Tolu unsends loses its text ("Unsent a message").

15. **Tunde turns on the booking assistant (brick 8).**
   - *Does:* **Rates & channels › Booking assistant**: reads the two sample chats (one ends in a booking link, one is handed to the team), writes **What guests should know** (parking, airport pickup, pool hours, directions), leaves **Daily limit** at 300, ticks **Let the assistant answer guests** for Kora Victoria Island and **Save changes**. (In the demo it is on already, with the mock model.)
   - *Sees:* "Booking assistant saved" and the **On** badge. With the booking site off the box says "Turn on the booking site first."; on a server with no key, "Not available on this server."
   - *Behind the scenes:* `assistant.turned_on` and `assistant.settings_changed` (the text's length and the limit, never the text); a personal sign-in and Set up booking assistant at that hotel.

16. **Chinedu asks at 23:40 on WhatsApp and gets a link.**
   - *Does (guest):* "Hi, do you have a room this weekend? 2 adults. Is breakfast included?"
   - *Sees (Chinedu), about 10 seconds later:* "Hi, I'm Kora Victoria Island's assistant. The team can read this chat. For 2 nights, 2 adults: Deluxe King, Bed & breakfast (breakfast included), ₦… total; … All taxes included. Book here and the dates are filled in: …/book/kora-victoria-island?in=<this Friday>&out=<Sunday>&adults=2&…&channel=whatsapp&chat=…". He books on the site (and pays the deposit there, brick 2).
   - *Sees (Chiamaka, morning):* the chat with the assistant's reply marked **Assistant**, "Assistant is answering" under the handler, and "Booked VI-2612-00xx" in the chat; the reservation's source is **WhatsApp**.
   - *Behind the scenes:* the `assistant.reply` job, 5 seconds after his last message (quick messages get one answer), once per guest message. The model gets the hotel's facts and the chat's last 20 messages, never his number or profile; prices come only from the site's quote in the same turn, and a reply with any other ₦ amount isn't sent. The turn is recorded (tools, tokens, model, time, outcome) under **Recent answers**.

17. **A discount for a wedding goes to the team.**
   - *Does (guest, Instagram):* @kemi.weekends: "Can you do ₦60k instead? We're 15 people for a wedding."
   - *Sees (Kemi):* "Hi, I'm Kora Victoria Island's assistant. The team can read this chat. I'll get someone from the team to help with that."
   - *Sees (Chiamaka):* the chat unread and unassigned, with "Handed over by the assistant · discount and group" in the chat and under the handler. **Take over** and she answers; the assistant stays silent there, even after she hands it back, until someone clicks **Let the assistant answer** within 24 hours of the guest's last message (`conversation.handed_back_to_assistant`).
   - *Behind the scenes:* the hand-over is recorded on the conversation (no audit event). A complaint, a payment problem, asking for a person (or STOP), a photo or voice note, anything not in its facts, another language or currency, a refusal, a timeout or an error hand over too. At the daily limit chats wait for the team as before and Tunde is told once: "Assistant reached today's limit".

18. **A guest who won't click a link (Stage 6, `stage-6-book-from-chat.md`).**
   - *Does (guest, WhatsApp):* Bisi Adewale: "I want to book but I don't do links. Can I just send my details and pay by transfer?"
   - *Does (Chiamaka):* **Send details list** in the composer (one click, no editing).
   - *Sees (Bisi):* "Thank you, Bisi. To book you at Kora Victoria Island, please send:" then full name, arrival and departure dates, adults and children, the room type, email (optional), and "Please don't send card or ID numbers here."
   - *Does (Chiamaka):* Bisi answers with her details. **New reservation** in the chat: her WhatsApp name and number filled in, source WhatsApp. She enters the dates, guests and room from Bisi's reply. At Review, **Send in the chat** is on **Deposit link**. **Book**.
   - *Sees (Chiamaka):* "Booked VI-2612-00xx" in the chat, the toast "Sent to Bisi in the chat", and the message with Sending, then Sent.
   - *Sees (Bisi):* "Your booking at Kora Victoria Island is confirmed, Bisi." Then the number, the room, dates, nights and guests, "Total ₦… (taxes included)", "Pay the ₦… deposit here: <Paystack link>" with the Paystack fee when she pays it, "Or transfer ₦… to Zenith Bank 0123454471 (Kora Hospitality Ltd). Use VI-2612-00xx as the reference.", and the safety line.
   - *Sees (Chiamaka, later):* when Bisi pays through the link, "Paid ₦… · confirmed by Paystack" in the chat and the payment on Folio A. A transfer to the hotel's account matches through the bank statement import (brick 11) with the booking number as its reference.
   - *Behind the scenes:* the booking uses the desk's booking service, locks and all-in prices. The link is a Paystack `checkout` request with the chat's id, no shift and no person taking money, waiting 24 hours. Paystack's webhook (or the server's checks) records it through the same path as every Paystack payment. Audit: `payment_request.created` (channel Guest inbox) and `conversation.booking_sent`. The assistant never collects details or books; it still only sends the booking link.

## Edge cases
- Site switched off, the group's booking engine switched off, or an unknown link: "This hotel isn't taking online bookings right now." and nothing else about the hotel. A manage link still works.
- Dates before the business date, more than 30 nights, or more than a year ahead: the dates step says which.
- No connection: "Couldn't load. Check your connection and try again." with Try again; the staff app's service worker never answers for `/book/`.
- Paystack not answering at Confirm: "Paystack isn't answering. Try again in a minute."; the booking stays held and the same tap (same key) returns its link.
- A paid guest cancels online while it's free: the booking is cancelled, the money stays as credit and the bell lists "Refund ₦78,000 to Ngozi Eze · cancelled online"; the desk refunds through the refund path and its limits.
- Paystack disconnected later, or test mode on a live hotel: the site goes back to pay at the hotel and hides non-refundable plans.
- Ada's husband books with her phone and his own name: a new profile, not Ada's; so does her sister Ngozi with the same phone and surname. A guest blacklisted at the hotel books on the site: the booking is taken (she was told yes) and the GM and desk see it under Needs you now.
- Book from a chat: outside the 24-hour window, Send details list isn't offered and Send in the chat says the guest gets the hotel's usual confirmation; no Paystack for the company, only Confirmation only (with the transfer account if set); Paystack not answering, nothing is posted and the toast offers **Send again** (the booking is kept); a new link stops the chat's earlier one.
- Guest inbox offline: the chats that loaded stay on screen and the reply box says "You're offline. Reconnect to send." (nothing is queued). A reply Meta refuses shows Failed with the reason and **Try again**. A photo or voice note reads "Sent a photo · open WhatsApp to see it" (on Instagram, "… open Instagram to see it"; a story reply keeps the words after "Replied to your story:"). Instagram not connected: the Channels card says what's missing; the inbox's empty state names both channels. A DM to a guest who blocked the account: Failed with Meta's reason.

## Becomes tests
- `apps/api/src/inbox/book-from-chat.test.ts` and `packages/shared/src/chat-booking.test.ts`: step 18 (details list, window, permissions, deposit, full and no link, transfer account, paid line, scoping, no card or ID asked); `apps/web/e2e/inbox.spec.ts` and `accessibility.spec.ts`: the same on the demo group.
- `apps/api/src/booking-site/booking-site.test.ts`: settings and permissions (scoped to the hotel), corporate-only plans, rooms and restrictions, confirm, idempotency, the honeypot, no overbooking, the site and the desk racing for the last room, manage and cancel, rate limits.
- `apps/web/e2e/booking-site.spec.ts`: steps 1–5 on desktop and phone; `accessibility.spec.ts` covers the settings and every guest page, with the deposit and the hold, light and dark.
- `apps/api/src/booking-site/booking-site.test.ts`, `apps/api/src/channels/ingest/ingest.test.ts` and `apps/api/src/guests/profiles/profiles.test.ts`: the matching rule (phone or email plus first and last name; a shared phone with another first or last name is a new profile) and a blacklisted incoming booking under Needs you now (brick 9).
- `apps/api/src/guest-messages/guest-messages.test.ts` and `apps/web/e2e/guest-messages.spec.ts`: the confirmation after a site booking (step 3), on desktop and phone.
- `apps/api/src/booking-site/site-payments.test.ts`: steps 6–8 (amounts, fee, verified-only recording, one payment from the webhook, the check and the job together, the release, late payment and online cancel as credit, Try again, Paystack down, Ikeja scoping and another group). `apps/web/e2e/site-payments.spec.ts`: steps 6–8 on desktop and phone with Demo Paystack.
- `apps/api/src/inbox/inbox.test.ts`: steps 9–12 (ingest and replay, profile link, the 24-hour window, the follow-up template, idempotent send, statuses, unread, take over, hand back, assign, quick replies, booking from the chat, Delete chat, retention, the switch, another group and Ikeja). `apps/web/e2e/inbox.spec.ts`: steps 9–11 on desktop and the follow-up template on a phone; `accessibility.spec.ts` covers the Guest inbox, light and dark.
- `apps/api/src/assistant/assistant.test.ts`: steps 15–17 with the mock model (settings, the site off, scoping, question to quote to link, a booking from the link with source WhatsApp, every hand-over, a blocked price, silent with a handler, kill switch mid-turn, the daily limit, quick messages and replays, refusal, timeout and error, nothing about the guest in the request, Delete chat). `apps/api/src/integrations/assistant/anthropic.test.ts`: the request to Claude against a stubbed SDK. `apps/web/e2e/inbox.spec.ts`: turn it off and on, Chinedu's link, take over and Let the assistant answer, Kemi's hand-over, a demo message answered; `accessibility.spec.ts` covers the settings page and both chats, light and dark.
- `apps/api/src/inbox/instagram.test.ts`: steps 13–14 (the signed Instagram webhook: new, replay, unknown account, a photo, a story reply, a reaction, echoes, unsend, read; the profile and its fallback; replies inside 24 hours, tagged to 7 days and refused after; the channel filter; source Instagram; Delete chat's tombstone; the connection, one hotel per account, a refused token; Demo Instagram; another group and Ikeja). `apps/web/e2e/inbox.spec.ts`: an Instagram demo DM arrives and is answered (desktop).
