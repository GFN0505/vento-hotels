# Connect Paystack

Each company connects its own Paystack account once; Paystack pays straight into that company's bank and Vento never holds the money. Finance or the owner does it on their own sign-in (not a shared desk PC), with access to every hotel the company owns.

1. **Settings › Payments**, pick one of the company's hotels. On the **Paystack** card press **Connect Paystack**.
2. Paste the **Secret key** from Paystack › Settings › API keys & webhooks (`sk_live_…`). It's shown once; Vento keeps it encrypted and shows only "key ending 4f2a" afterwards.
3. Pick **Paystack pays into** (one of the company's naira accounts) and **Who pays the Paystack fee** (the guest, or the hotel). Press **Connect**. Vento checks the key with Paystack: "Paystack didn't accept this key. Copy it again from your Paystack dashboard." means it was copied wrong. A test key (`sk_test_…`) is refused once a hotel is live.
4. Copy the **Webhook URL** and paste it in Paystack › Settings › API keys & webhooks as the Live webhook URL. Leave "Pass fees to customers" off: Vento adds the fee itself.

The owners get an email the moment Paystack is connected, its key changed or it's disconnected, and every change is in the owner's daily report.

## Later
- **Change key** after rotating it in Paystack (it waits while a Paystack payment is still waiting). **Make a new URL** if the webhook URL leaked: the old one stops working at once, so paste the new one in Paystack straight away (payments still confirm within 2 minutes meanwhile).
- **Change settings** for where Paystack pays into and who pays the fee.
- **Add fee rate** if you negotiated another rate with Paystack; it starts after every hotel's current business date. Rates are never edited, only added.
- **Disconnect Paystack** with a reason; it waits while a Paystack payment is still waiting. The desk goes back to transfers with a reference.
- Paystack's daily payout to your bank is set aside on **Cash › Matching** by itself when you import the statement ("1 Paystack settlement set aside").

## Related
- [Set up taxes and payments](set-up-taxes-and-payments.md)
- [Import a bank statement](import-a-bank-statement.md)
