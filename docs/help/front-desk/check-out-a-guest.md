# Check out a guest

A guest leaves when every one of their folios is at ₦0.00. Open **Front desk › Departures**: each guest due out shows their **Balance** ("₦14,500.00", "Settled", "Credit ₦5,000.00"). Click **Check out** (or select the row and press **O**).

## Still in after check-out time
Once the hotel's check-out time has passed (Settings › Hotels, 12:00 unless your hotel changed it), a guest due out today who is still checked in turns amber on Departures: **Past 12:00**. The Departures heading and the Tonight strip say how many ("2 past check-out"). The row offers three things:
- **Check out** when they're leaving.
- **Extend** to keep them another night: the reservation's Modify opens at one more night with the new price; if the extra night isn't paid for, it asks for a payment or Pay later as usual. If their room is booked by an arriving guest for that night, they keep it: the dialog says who moves where ("Nwosu U. moves to 401, so Adewale Johnson keeps Room 405.") and Save moves the arriving booking too. If no room of that type is free for the arriving guest, it can't be saved and says why.
- **Charge late check-out** to bill a late departure: Post charge opens with **Late check-out** chosen and the price filled in from your hotel's rule: half the last night's room rate until 18:00, a full night after ("Half a night at ₦140,000.00, leaving by 18:00"). Change the price if you agreed another with the guest.

Vento never charges late check-out by itself. Guests still in after midnight stay amber until night audit, which asks you to check them out or extend them first.

## The check-out sheet
1. **Room nights:** night audit posts each night on its own business date, so normally there's nothing left to post. If a night is still uncharged (the hotel's first days on Vento, or an audit that hasn't run), the sheet lists it ("1 night to post: 24 Nov · ₦150,000.00") and it posts now, once. Leaving early? It says which nights are released, and any late-change penalty from the booking's terms.
2. **Settle:** each folio's balance once the nights are on it. **Take payment** right there for what's owed; **Refund the credit** if the guest paid too much (or move it to the other folio). A bank transfer that isn't confirmed yet shows in amber with **Ask to confirm**: a GM, finance or the owner checks the bank app and confirms it, from their phone or with their PIN at your desk. A transfer already matched to the bank statement ("Matched · Zenith ••••4471 · 25 Nov") needs nobody. A company folio (**Folio B · Acme Energy Ltd**) comes with **Settle to Acme Energy Ltd** already chosen: see [Settle a bill to a corporate account](settle-to-a-corporate-account.md).
3. **Check out Room 405** (Enter). The toast says "Kwame Asante checked out of 405", the room turns dirty for housekeeping, the folios are settled and he moves to **Checked out today**. **Print folio** prints the A4 Guest folio for him, and **Print invoice** the company's invoice when a folio went to its account.

A guest whose folios are already settled takes two clicks, and so does a corporate guest who has nothing left but the company's bill.

## A mistake
There's no Undo: the money is settled. A GM or the owner can **reverse a check-out** the same business date, with a reason (never their own); the guest is back in house and the folios reopen. It's in the owner's daily report. If the company's bill went to its account, its invoice is voided and keeps its number ("Invoice KHL-000119 to Acme Energy Ltd will be voided. It keeps its number."). If another guest has checked in to the room since, Vento refuses and says who: check them back in to another room instead.

## Good to know
- Check-out needs a connection.
- With Paystack, the balance can be paid by **Card** (a QR the guest scans) or a one-time transfer account right in the sheet. Check-out waits while a Paystack payment is still waiting: "A ₦301,900.00 Paystack transfer is still waiting. Wait for it or stop waiting." Paystack payments need no confirmation.
- A company without credit pays at check-out like anyone else (by transfer or POS), often on Folio B.

## Related
- [Take a payment](take-a-payment.md)
- [Settle a bill to a corporate account](settle-to-a-corporate-account.md)
- [Deposits held](deposits-held.md)
