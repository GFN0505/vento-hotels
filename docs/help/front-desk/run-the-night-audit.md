# Run the night audit

The night audit closes the hotel's business date: it checks nothing is left open, charges every guest in house for tonight with its taxes, files the day's figures and moves the business date on. Run it once a night, from 23:00. On a normal night it takes a few minutes, and on a clean night three clicks.

Open **Night audit** in the menu (under Front office), or press **⌘K** and type "Night audit". With **All hotels** selected, pick the hotel first: each hotel closes its own date, and the list shows where each one stands ("Business date 25 Nov · Not started", "Closed 26 Nov 01:01 · Ibrahim Musa").

Front desk, GMs, finance and the owner can run it, also with a PIN on the front desk PC. Before 23:00 you can look, but **Run** stays off: "Night audit for 25 Nov opens at 23:00." If nobody ran it last night, it opens at once and you close each day in turn, oldest first.

## 1. Checks
**Checks before posting** shows what's still open. Red rows stop the audit; each has a link that fixes it in place:
- **Departure not checked out** (a guest due out who's still checked in): **Check out or extend**. Check them out as usual, or, if they're staying, **Extend** by 1 night, which tonight's audit then charges. Extend never stops the audit: if the extra night isn't paid for, it's saved and the owner's report shows it as **Not covered**.
- **Cashier shift not closed** (a colleague's shift still open, for example Chiamaka's from the morning): **Close for Chiamaka** if you're a GM or finance; front desk sees "Ask a GM or finance to close it, or Chiamaka to close her own." See [Close a shift for someone else](../finance/close-a-shift-for-someone-else.md).
- **Taxes:** if none are set up, or on the hotel's first audit a rate is still To verify, ask finance. The first audit also charges every night since each guest in house checked in, setup days included, so check the preview before you run it.

Amber rows are notes and don't stop it: arrivals not checked in (you decide them in step 2), approvals still waiting (they expire when the day closes), Paystack payments still waiting (if paid after the audit, they land on tomorrow). Green rows tell you the taxes that will be charged and that **your own shift stays open** through the audit.

The five steps are listed on the left. A step you can't open yet is dimmed and says why: **Post room & tax** opens once the checks are fixed and the arrivals decided, and **Reports** and **Roll business date** run on their own after you press **Run**.

On the right, **Will post in step 3** shows how many rooms will be charged, the room revenue, each tax, and how much goes to guests' and to companies' folios. Postings are dated the business date, even after midnight.

Press **Continue to no-shows** once nothing is red.

## 2. No-shows
Every arrival for the date that hasn't checked in is listed with its deposit and the penalty its terms give. For each one:
- **Check in** if the guest is at the desk;
- **Change dates** if they're coming tomorrow;
- **Mark no-show**, with **Waive the penalty** and a reason if they had a good one (a manager approves it, as in [Mark a no-show](../reservations/mark-a-no-show.md));
- **⋯ › Cancel** if they cancelled.

**Mark {n} as no-show** marks all the rest at once with their penalties (never waived) after one confirm. If someone checked one in meanwhile, it stays on the list with what happened ("VI-2611-0420 was checked in by Chiamaka Eze at 00:41.") and the rest are marked. When every arrival is decided, press **Continue to posting**.

## 3. Run
Press **Run night audit for 25 Nov**, read what will happen, and press **Run audit and close 25 Nov**. Charges can't be unposted afterwards; a mistake is corrected on a later date.

You see the progress ("Posting room charges · 40 of 85"), then the day's figures being filed and the date moving. It runs on Vento's server: closing the browser, a power cut on the PC or the internet going down doesn't stop it, and no room is ever charged twice. If someone else presses Run, they see your run's progress.

While it posts, about a minute, check-ins, check-outs, no-shows and room moves for the date wait: "Night audit is closing 25 Nov. Check-ins and check-outs open again in a moment." If the run stops, the desk carries on as usual and anyone who can run night audit (a night auditor, GM or finance) presses **Resume**; it charges whatever the desk added meanwhile, and never a night twice. Payments, deposits and charges carry on.

## If it stops
"Night audit stopped at 52 of 85 rooms. Nothing was charged twice." Press **Resume**: anyone who can run the audit can, on any device. It carries on where it stopped. If the day's figures don't add up, the date doesn't move and finance is told by email; keep working on the same date and ask finance.

## Done
"Night audit complete for 25 Nov 2026!" and **Business date is now 26 Nov 2026**, with what was posted, the no-shows charged and waived, and occupancy, ADR, RevPAR, revenue and payments. Every screen at the hotel shows the new date within a minute.

**Print summary** prints a one-page A4 night audit summary: rooms, revenue by department, each tax, payments by method, the city ledger and deposits held, no-shows, shifts closed, and the balances brought forward and carried forward, marked **Balanced**. It has no guest names.

Afterwards, **Night audit** shows tonight's checks with a **Last night** card (**Print summary**) and **Earlier closes**: every closed day, newest first, each with Print. A closed day's figures never change.

## Offline
The night audit needs a connection. Offline, the page shows what it last loaded and Run, Resume, Mark no-show, Close for… and Print are off. A run already started carries on, and the page catches up when you're back.

## Related
- [Close a shift for someone else](../finance/close-a-shift-for-someone-else.md)
- [Mark a no-show](../reservations/mark-a-no-show.md)
- [Check out a guest](check-out-a-guest.md)
- [Count and close your cashier shift](close-your-cashier-shift.md)
