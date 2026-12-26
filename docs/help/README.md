# Help centre

The in-app help centre and contextual help, written for hotel staff and guests (not developers). Articles live here as Markdown and are published into the app's help panel; articles under `guests/` are shown in the guest app.

## Rules
- Every shipped journey (`docs/journeys/`) gets an article here in the same change that ships it. The article follows the walkthrough's steps in the customer's words, with screenshots taken from the demo seed (Kora Hotels Group).
- Follow the `ux-writing` skill: plain English, the words in `docs/DOMAIN.md` as staff use them, no internal jargon, no field names.
- One task per article. Title starts with a verb: "Check in a walk-in guest", "Close your cashier shift", "Post a bill to a room".
- Say what works offline and what waits for the connection, where it matters.
- Say when an action needs a manager's approval or a reason, and who can give it.
- Each article ends with "Related" links to the next likely task.
- Ask Vento answers "How do I…?" from these articles. A new article gets a line in `apps/api/src/ask-vento/help/catalog.ts` naming the part of Vento it belongs to, so it is shown only to people whose group has that module and whose role opens it (a test fails until it's there). Write the steps under `##` headings named for the task ("Move a guest who is in house"): Ask Vento finds and quotes them by heading.

## Structure
```
docs/help/
  getting-started/     sign in, PIN sign-in on shared devices, set up your group and properties, invite your team, import from another PMS or Excel
  front-desk/          arrivals, check-in and walk-ins, room moves, check-out, deposits, cashier shifts
  reservations/        new and group reservations, the tape chart, modify and cancel, no-shows
  rates-and-channels/  rate plans, restrictions, booking engine, channel manager, promo codes
  guests-and-sales/    guest profiles, corporate accounts, travel agents, group blocks, events, guest messages
  restaurant-and-bar/  outlets and menus, orders and tickets, room service, post to room, split bills, voids and comps
  housekeeping/        room status board, assignments, room checks, inspections, minibar, lost and found
  maintenance/         work orders, out-of-order rooms, preventive schedules, power and diesel log
  inventory/           stores, requisitions, purchase orders, receiving, stock counts, recipes
  finance/             folios, payments, city ledger, reconciliation, foreign currency, taxes, ledger, bills, bank
  night-audit/         running the night audit, fixing what blocks it, the business date
  hr-and-payroll/      employees, rosters, attendance, payroll, service charge distribution, leave
  reports/             the report catalogue, exporting to PDF and Excel
  owner/               the owner's daily report, leakage alerts, group dashboards, board packs
  guests/              articles for guests, shown in the guest app
```

## Articles
| Article | Journey | Status |
|---|---|---|
| [Join your hotel group](getting-started/join-your-hotel-group.md) | going-live | written |
| [Invite your team](getting-started/invite-your-team.md) | going-live | written |
| [Change what a role can do](getting-started/change-what-a-role-can-do.md) | going-live | written |
| [Preview what each role sees](getting-started/preview-what-each-role-sees.md) | going-live | written |
| [Register a shared device](getting-started/register-a-shared-device.md) | going-live | written |
| [Sign in on a shared device with your PIN](getting-started/sign-in-on-a-shared-device.md) | going-live, front-desk-morning, room-attendant-shift | written |
| [Turn on two-step sign-in](getting-started/turn-on-two-step-sign-in.md) | going-live, owner-morning | written |
| [Switch between your hotels and the whole group](getting-started/switch-between-hotels.md) | owner-morning | written |
| [When the internet or power drops](getting-started/when-the-internet-drops.md) | waiter-dinner-service | written |
| [Set up your rooms](getting-started/set-up-rooms.md) | `going-live.md` step 3 | written |
| [Set up your rates](getting-started/set-up-rates.md) | `going-live.md` step 4 | written |
| [Add a hotel](getting-started/add-a-hotel.md) | `going-live.md` step 1b, "Later: opening Kora Lekki" | written |
| [Manage your companies](getting-started/manage-companies.md) | `going-live.md` step 1b | written |
| [Take a phone booking](reservations/take-a-phone-booking.md) | `front-desk-morning.md` step 6a | written |
| [Get a discount approved by a manager](reservations/get-a-discount-approved.md) | `front-desk-morning.md` step 6b | written |
| [Change or cancel a booking](reservations/change-or-cancel-a-booking.md) | `front-desk-morning.md` steps 6c and 6d | written |
| [Mark a no-show](reservations/mark-a-no-show.md) | `night-audit.md` steps 3 and 4 | written |
| [Use the tape chart](reservations/use-the-tape-chart.md) | `front-desk-morning.md` steps 3a and 6e | written |
| [Mark a room clean, or put it out of order](reservations/room-status-and-out-of-order.md) | `front-desk-morning.md` steps 6 and 10a | written |
| [Open your cashier shift](front-desk/open-your-cashier-shift.md) | `front-desk-morning.md` step 2, `night-audit.md` step 1 | written |
| [Count and close your cashier shift](front-desk/close-your-cashier-shift.md) | `front-desk-morning.md` step 12 | written |
| [Set up cash drawers](finance/set-up-cash-drawers.md) | `going-live.md` step 4a | written |
| [Check in a guest](reservations/check-in-a-guest.md) | `front-desk-morning.md` steps 1, 3, 10 and 11 | written |
| [Do a walk-in](reservations/do-a-walk-in.md) | `front-desk-morning.md` steps 7, 8 and 9 | written |
| [Post a charge to a folio](front-desk/post-a-charge.md) | `front-desk-morning.md` step 11 | written |
| [Take a payment with Paystack](front-desk/take-a-payment-with-paystack.md) | `front-desk-morning.md` steps 9 and 11b, `guest-stay.md` | written |
| [A Paystack payment didn't arrive](front-desk/a-paystack-payment-didnt-arrive.md) | `front-desk-morning.md` what can go wrong | written |
| [Confirm a guest's transfer](front-desk/confirm-a-guests-transfer.md) | `direct-booking.md` steps 6b–6e | written |
| [Why does the guest pay a fee?](front-desk/why-does-the-guest-pay-a-fee.md) | `front-desk-morning.md` step 9 | written |
| [Connect Paystack](finance/connect-paystack.md) | `going-live.md` Day 0 | written |
| [Take a payment](front-desk/take-a-payment.md) | `front-desk-morning.md` steps 5, 9 and 11, `guest-stay.md` step 7 | written |
| [Check out a guest](front-desk/check-out-a-guest.md) | `front-desk-morning.md` steps 4, 5 and 11b | written |
| [Deposits held](front-desk/deposits-held.md) | `night-audit.md` step 3, `guest-stay.md` | written |
| [Import a bank statement](finance/import-a-bank-statement.md) | `going-live.md` step 14, `front-desk-morning.md` step 9 | written |
| [Match a payment by hand](finance/match-a-payment-by-hand.md) | `front-desk-morning.md` step 9, `owner-morning.md` | written |
| [Set a line aside](finance/set-a-line-aside.md) | `owner-morning.md` | written |
| [Why isn't this transfer matched?](finance/why-isnt-this-transfer-matched.md) | `front-desk-morning.md` step 9, `guest-stay.md` | written |
| [Book for a corporate account](reservations/book-for-a-corporate-account.md) | `00-golden-thread.md` hop 1 | written |
| [Settle a bill to a corporate account](front-desk/settle-to-a-corporate-account.md) | `front-desk-morning.md` steps 4 and 5, `00-golden-thread.md` hop 9 | written |
| [Set up a corporate account](finance/set-up-a-corporate-account.md) | `going-live.md` step 6, `owner-morning.md` step 6 | written |
| [Receive a company payment](finance/receive-a-company-payment.md) | `00-golden-thread.md` hop 10 | written |
| [Print a statement](finance/print-a-statement.md) | `owner-morning.md` step 6 | written |
| [Allocate payments, WHT and credit notes](finance/allocate-payments-wht-and-credit-notes.md) | `00-golden-thread.md` hop 10 | written |
| [Send statements and reminders](finance/send-statements-and-reminders.md) | `00-golden-thread.md` hop 10, `owner-morning.md` step 6 | written |
| [Enter and pay supplier bills, and keep petty cash](finance/pay-suppliers-and-petty-cash.md) | `supplier-bills.md` | written |
| [Reconcile a bank account](finance/reconcile-a-bank-account.md) | `bank-reconciliation.md` | written |
| [File and pay tax returns](finance/file-and-pay-tax-returns.md) | `tax-returns.md` | written |
| [Count a store](inventory/count-a-store.md) | `stock-count.md` | written |
| [Order from suppliers and receive deliveries](inventory/order-and-receive.md) | `receiving.md`, `00-golden-thread.md` hop 6 | written |
| [Ask the stores, issue stock and send it to another store](inventory/requisitions-and-transfers.md) | `requisition.md`, `00-golden-thread.md` hop 6 | written |
| [Keep your employees, their pay and bank details](hr-and-payroll/employees.md) | `employees.md` | written |
| [Run payroll and send payslips](hr-and-payroll/payroll.md) | `payroll.md` | written |
| [Plan rosters and check attendance](hr-and-payroll/rosters-and-attendance.md) | `rosters-and-attendance.md` | written |
| [Enter and approve leave](hr-and-payroll/leave.md) | `leave.md` | written |
| [Run the night audit](front-desk/run-the-night-audit.md) | `night-audit.md` steps 2–14, `going-live.md` step 13 | written |
| [Close a shift for someone else](finance/close-a-shift-for-someone-else.md) | `night-audit.md` step 7 | written |
| [Night audit journals, Suspense and the P&L](finance/night-audit-journals-and-suspense.md) | `night-audit.md` step 14, `00-golden-thread.md` hop 8 | written |
| [See how the money is doing](finance/see-how-the-money-is-doing.md) | `owner-morning.md` step 7b | written |
| [Open a report, print it or take it to Excel](reports/open-a-report.md) | `night-audit.md` step 12, `owner-morning.md` step 1b | written |
| [Export the guest register](reports/export-the-guest-register.md) | `front-desk-morning.md` step 11d | written |
| [Read the owner's daily report](reports/read-the-owners-daily-report.md) | `owner-morning.md` steps 1–4 | written |
| [Put your menu on guests' phones](restaurant-and-bar/put-your-menu-on-guests-phones.md) | `waiter-dinner-service.md` step 2 (with dish photos, brick 2c) | written |
| [Take a room-service order](restaurant-and-bar/take-a-room-service-order.md) | `waiter-dinner-service.md` step 5b | written |
| [Serve a table and split the bill](restaurant-and-bar/serve-a-table-and-split-the-bill.md) | `waiter-dinner-service.md` steps 2, 3 and 6 | written |
| [Answer guest chats on WhatsApp](guests-and-sales/answer-guest-chats-on-whatsapp.md) | direct-booking, front-desk-morning | written |
| [Answer guest chats on Instagram](guests-and-sales/answer-guest-chats-on-instagram.md) | direct-booking | written |
| [Let the booking assistant answer guests](guests-and-sales/let-the-booking-assistant-answer-guests.md) | direct-booking | written |
| [Book a guest from a chat](guests-and-sales/book-a-guest-from-a-chat.md) | direct-booking | written |
| [Turn guest messages on or off](guests-and-sales/turn-guest-messages-on-or-off.md) | direct-booking, guest-stay | written |
| [Ask Vento about your hotels](owner/ask-vento-about-your-hotels.md) | owner-morning | written |
| [Guest profiles, blacklist and merging](guests-and-sales/guest-profiles.md) | front-desk-morning, guest-stay, direct-booking | written |
| [Travel agents](guests-and-sales/travel-agents.md) | `00-golden-thread.md` hop 1 (travel agent variant) | written |
| [Choose how guests book online](guests-and-sales/choose-how-guests-book-online.md) | direct-booking | written |

Status: `todo` · `written` · `published`
