# Take a payment

Every naira you take lands on your open cashier shift with its reference, so it's counted when you close. Open the guest's folio and press **T** (or **Take payment**). Before arrival, take a deposit from the reservation's **Deposit** card (**Take deposit**): it waits on the booking's folio and applies itself at check-in. The deposit window says what's due and what's left to pay on the whole stay ("deposit due ₦140,000.00 · ₦280,000.00 left on the stay"). If you haven't opened your shift yet, **Open cashier shift** brings you back to the deposit once it's open.

## Take it
1. Pick the method: **Cash ₦**, cash in **US$**, **£** or **€** (if the hotel takes it), **Bank transfer** or **POS terminal**. The one you used last on this computer is picked for you.
2. The amount is the balance; change it if the guest pays part. Switching to **US$**, **£** or **€** converts what's owed at the day's CBN rate, rounded up to a whole note (₦15,000.00 at ₦1,620/$ is $10.00, with ₦1,200.00 change to give in naira), so the figure is never the naira one in dollars.
3. Add what the method needs:
   - **Cash ₦:** optionally what the guest handed over in **Tendered**; Vento shows the change to give. Tendered can't be less than the amount. The payment on the folio then shows both ("Tendered ₦20,000.00 · ₦5,000.00 change").
   - **Foreign cash:** the notes handed over. Vento converts them at the hotel's CBN rate for the business date ("≈ ₦16,200.00 at ₦1,620/$, CBN, 25 Nov 2026") and tells you the change to give **in naira**. If finance entered a market rate for today you can choose it, with a reason; it shows in the owner's report.
   - **Bank transfer:** the **Session reference** from the guest's receipt or the bank alert, and optionally the sender's name. It's **Not confirmed** until a manager checks it reached the account.
   - **POS terminal:** the terminal and the 12-digit **RRN** from the slip. Keep the slip in the drawer for your count.
4. Paying with two methods? **Add method** (Shift+A), up to three: the new method starts with what's still owed. The dialog shows what you're paying and the balance after.
5. More than what's due? Vento says so under the amount and asks: **Give ₦60,000.00 change** (cash, in naira, US$, £ or €) or **Keep ₦60,000.00 as credit**. With nights still to post, what's due is what the guest will owe at check-out, and the dialog says so ("₦560,000.00 due at check-out, incl. 1 night still to post"); the amount, the warning and the footer all use it. Foreign cash worth far more than what's due asks you to check the amount or confirm the change. Nothing becomes credit unless you choose it.
6. Press the button, which names what you take: **Take ₦14,500.00 by POS**, **Take $10.00 · give ₦1,700.00 change**. A deposit says what of it is still due ("₦50,000.00 received by transfer · ₦58,000.00 deposit still due") or "deposit paid in full".

## Receipts
The message after a payment has **Print receipt**: an 80mm receipt with the hotel, the guest, room and booking, each method with its reference, and the total received. Every payment on the folio also has **Print receipt**. The first print is the original; any later one says **REPRINT · copy 2** and every print is recorded with your name. Receipts need a connection: a payment waiting to sync prints once it has.

## If Vento refuses
- "Open a shift to take payments.": open your cashier shift first (**Open cashier shift**).
- "Reference … was already recorded on VI-2611-0455": the same transfer or slip was used for another bill. Check the receipt with the guest.
- "There's no US$ rate yet.": ask your GM to enter today's FX rates.

## Transfers not confirmed
A transfer that isn't confirmed yet doesn't cover a check-in (the check-in sheet shows it with **Ask to confirm**), and the guest can't check out on it. A GM, finance or the owner checks their bank app and clicks **Confirm received** on the payment; anyone else clicks **Ask to confirm**, and the manager confirms with their PIN on your screen or from their inbox. Nobody confirms a transfer they took themselves. Once finance imports the bank statement, a transfer whose reference is on it is **Matched** and counts as confirmed by itself; a matched payment can't be voided until finance or a GM unmatches it ([Why isn't this transfer matched?](../finance/why-isnt-this-transfer-matched.md)).

## Refunds
A folio with credit shows **Refund** (and so does a Paystack payment's row: Paystack payments are refunded, never voided). A refund for one payment is never more than that payment brought in: in cash from your own drawer, or by bank transfer to the guest's account (last 4 digits and the account name), with a reason. Front desk and cashiers can refund up to ₦20,000.00 a business date, a GM up to ₦100,000.00: the refunds you've given today count towards it. Above your limit a manager approves it here or from their inbox. Every refund is in the owner's daily report.

## Offline
Cash, POS and transfers still work when the internet drops: the payment saves on this computer with **Will sync**, and goes through when you're back (Vento checks the rate and the reference again then). Your shift's count waits until they've synced.

## With Paystack
If your company has connected Paystack, **Bank transfer** and **Card** show a one-time account or a QR code and confirm themselves: see [Take a payment with Paystack](take-a-payment-with-paystack.md). "Guest already transferred? Record it with the reference" keeps the form above.

## Related
- [Take a payment with Paystack](take-a-payment-with-paystack.md)
- [Check out a guest](check-out-a-guest.md)
- [Count and close your cashier shift](close-your-cashier-shift.md)
