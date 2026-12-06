# Polish backlog

Polish-level review findings, batched for one "polish pass" brick near the end of the release plan (owner's lean working style, 2026-11-26). Must and should findings are fixed in their own brick; only polish waits here. Add to it from every review; remove items when done.

**Security items come out first (owner, 1 Dec 2026):** brick 8's upload body read before the session check, the replayed check-in answered before the hotel scope check, PNG and WebP metadata kept and Reveal without a rate limit go to the **security** agent's pre-pilot audit, not the polish pass. The pass itself falls after Stage 5, beside the role homes (`stage-1-plan.md`, close-out).

## Rate plans and rates (brick 2)
- Change dates sheet: day chips need a clear selected state (check icon, aria-pressed); helper text names the following plans ("Bed & breakfast and Non-refundable change with it").
- Keep / On / Off segmented controls: stronger selected style.
- Toolbar "Business date" button disabled state: style as a disabled ghost button in light and dark.
- Calendar column width ~80px so 14 nights fit at 1440px without horizontal scroll.
- Calendar toast: one line; move the "follow automatically" note to the detail line.
- Plans list at 1024px: Cancellation column width or shorter text.
- Cell aria-labels: add "business date" for today and "price set for this date" for the dot.
- Pick a hotel under All hotels: show plan count or "from ₦95,000" per hotel.
- Tab transitions: skeleton instead of a stale frame for ~1s.
- Code-review minors: undo message names the last actor of any plan event (should be the dates' last editor); percentage message says 1–100% but accepts 0.01; no ₦100,000,000 cap on derived prices; secondary rates queries filter by plan ids only (add organizationId); advisory lock taken before the scope check in create/createFirst/reorder; plan-writes.ts header comment lock order; Number.parseInt on money strings in plan-form-model.ts and preview-model.ts (use dec().toFixed(0)); seed rate dates fixed at Dec 2026.

## Taxes, service charge, payment methods and FX rates (brick 3)
- FX rates: each currency's 30-day line is a small inline SVG, not Recharts as the spec says (kept inside the speed budget; recorded in `docs/design/CHANGES.md`). Revisit if the polish pass adds axes or hover values.
- FX rates are stored and entered with up to 4 decimals, but the history and cards show them through the naira formatter at 2 decimals in places (e.g. the check and replace messages); show the full rate wherever a rate (not an amount) is shown.
- `taxes.set_up` audit event carries `liveProperty` and `exception` but not `liveHotelIds` (the per-tax `tax.created` events do); add it so the owner's daily report can place it without reading the batch.
- The owners' email when a live hotel's guest transfer account changes is sent after commit through the queued email provider, not as its own idempotent pg-boss job (`notify.transfer_account_changed`, keyed by the audit event id) as the spec says. A crash between commit and queueing loses the email (the change is still audited and in the morning report).

## Earlier bricks
- Hotel switch: the native hotel select can't show options in screenshot tools (consider a custom listbox in the polish pass).
- Rate plan Change history: before → after details show only for members with audit.view; add before/after to ratePlans.history so revenue managers see them too.

## Reservations (brick 4)
- Reservations list: "Not assigned" repeated under every row's room (drop it until rooms are assigned, bricks 7–8).
- Deposit due shown date-only in places ("by 29 Nov"); show the time wherever the due time matters.
- New reservation, step 1: the summary aside is nearly empty; fill it (hotel, nights, party) or hide it on that step.
- Demo seed: audit events' `createdAt` is the seed's run time, not the business date each booking was made on.
- Guest and reservation search: say "Type at least 3 characters" for 1–2 characters instead of showing nothing.
- New reservation dates use the browser's native date inputs: swap for a design-system date range picker once one exists in `components/ui` (none today; not built here on purpose).
- New reservation: Continue looks enabled while the quote refreshes (window focus) and only says "Checking the price. One moment." on click, so the person clicks twice; show a busy state on the button while refetching.

## Approvals (brick 5)
- New reservation, Review: `ApprovalStatus` builds a fake approval view with `as never` to reuse `answerLine`; give `answerLine` a narrow input type (status, approver name, times, comment, percent) instead.
- The waiting poll (every 3 seconds) reads the whole request with `approvals.get`, draft included; add a slim status read (status, approver, times, comment) for it.
- Bell badge: `text-white` on `bg-ro-dot`; check the contrast against the tokens in light and dark (or use a token for text on a status dot).
- Bell: move focus into the panel when it opens (first row or See all), and back to the bell on close by click outside.

## Modify, cancel and no-show (brick 6)
- Modify: a night sold out under the agent's feet answers "Deluxe King was just sold for 12 Dec." without suggesting another type; add brick 4's "N Executive King rooms are free for that night." (needs the alternatives helper shared from `book.ts`).
- A change, cancel or no-show sent just before the connection dropped isn't retried automatically on reconnect; the dialog keeps its idempotency key, so pressing the button again is safe ("Checking whether VI-2611-0447 was cancelled…" isn't shown).
- Copy cancellation ends "Questions? Reply to this message." until hotels have a front desk number to quote ("WhatsApp us on …").
- Demo seed: changes are made on earlier business dates but their timestamps are the seed's run time, so a banner can read "Cancelled 27 Nov 2026, 19:07 (business date 26 Nov)".
- The Modify dialog lists up to three new nights, then "and N more new nights"; a room type change on a long stay could show the nights in a collapsible list.
- Discount approvals on a changed stay can't be continued from the inbox ("Continue booking" is for new bookings); closing the dialog withdraws the request.
- `writeNights` updates every kept night even when its sold price and extra adult are unchanged (`reservations/change/modify.ts`); update only the ones that differ.
- Add a schema comment on `penalties.waived_by_*`: when an inbox approval applies the waiver, these name the requester (the approver is in `approver_*` and is the audit event's actor).
- `penalties.approval_id` has no foreign key to `approvals`.
- An `approvalId` sent with a modify whose discount is within the saver's own limit is still checked and consumed (`reservations/change/modify.ts`, as brick 5 does at Book); decide whether to refuse it instead.

## Tape chart (brick 7)
- The move-to-another-type drop opens the Room move dialog rather than the spec's own popover; a compact popover could come later if the desk prefers it.
- The Keep-rate line says "A manager with a higher limit can approve it" instead of naming them ("Tunde or Adaeze"); the approval prompt lists them.
- The out-of-order refusal says "Ask your GM." rather than naming the hotel's GM.
- Columns beyond the window aren't fetched on horizontal scroll (Previous / Next week instead); fine for 120 rooms × 30 nights.
- ~~The sync queue's "needs a look" list shows only on the tape chart~~ Done in Stage 2 brick 5: the shell-wide Sync queue (`/sync`). The tape chart, board and My rooms keep their own short lists with OK.
- `reservations/assign/assign.ts`: the exclusion-violation fallback calls `roomTaken(room, '')` with an empty date ("402 was just taken."); look up the first clashing night instead.
- Migration 0019's check `rooms_housekeeping_status_stored` has no data guard: fine before any hotel is live (nothing stores `out_of_order` or `out_of_service`), but a deploy onto data that does would fail; add an update or a guard first if that ever changes.

## Front desk, check-in and registration (brick 8)
- **Someone else is staying** and **Add guest** (other adults in the room) aren't in the sheet or the walk-in page yet; `checkIn.checkIn` already takes a swapped guest and more than one registration.
- **Correct a registration** while in house: removed from the API until it's built with its screen (combined review). It needs a guard (in house, or checked in today), a reason, and the stored numbers kept for companions and visas so a correction doesn't ask for them again; the reservation shows the registration read-only.
- A check-in into another room type (when the booked type is full) opens brick 7's Room move dialog first and then checks in, rather than one transaction.
- ~~The sync queue's check-ins that need attention offer **Discard** only~~ Stage 2 brick 5 adds **Open check-in** (and a confirm on Discard). **Apply details** (sending the typed details as a correction) is still to come: it needs **Correct a registration** above and keeping the sealed details after a refusal.
- Take photo uses the device's own camera picker (`<input capture>`); a live webcam preview with getUserMedia could follow if desks prefer it.
- Home's Arrivals and In house figures stay placeholders until role Homes are built; the Walk-in quick action opens the walk-in page.
- The phone layout has no bottom navigation bar (the app has none yet); Walk-in sits in the header on phones.
- The walk-in's discard and hotel-switch guard use the browser's confirm, not the in-app bar.
- Print list is a browser print layout, not the brick 15 PDF.
- The seed puts the due-out guest (Mr Kwame Asante) in the room of whichever Deluxe King arrival the packing gives first (e.g. 403), not 405 as in the spec.
- From the combined review, still to do:
  - The passport mask isn't fixed-width (its length hints at the number's); use one width per ID type.
  - `registrations.uploadIdDocument` writes no audit event of its own (the check-in's records the document); add `guest.id_document_uploaded`.
  - PNG and WebP uploads keep their metadata chunks (only JPEG is stripped on the server; the device re-encodes to JPEG, but a scan uploaded as PNG keeps text chunks).
  - `storage/jpeg-strip.ts` keeps bytes after the end-of-image marker and keeps ICC (APP2) and Adobe (APP14) segments; drop trailing bytes, keep only what colour needs.
  - The 7 MB body for the upload route is read before sign-in is checked: check the session (or rate-limit) before parsing the body.
  - Reprint copy numbers can race when two desks print the same card at once (both read the same next copy); take the counter under its lock for reprints too.
  - When the photo upload drops mid-check-in, the sheet says the check-in may have saved; it should say the photo didn't upload and nothing was saved.
  - `components/front-desk/print-list.ts` writes hex colours into the print window (no tokens there); add the comment saying why, or map them from the tokens.
  - The saved `frontDesk.list` keeps every variant fetched (each tab, search and page); keep only today's and tomorrow's main lists, and say how old the list is when the business date moved on while offline overnight.
  - Reveal and View ID photo have no rate limit; add one, or flag many in a day on the owner's report.
  - A replayed check-in key is answered before the hotel scope check (`replayOf`); check the member's hotels first, as `inChangeTransaction` does.
  - `walk-in-page.tsx` and `registration-form.tsx` weren't covered by the review; review them with the next brick's.

## Cashier shifts (brick 9)
- `version` in the submit and close inputs isn't checked; check it against the shift or drop it.
- `sameClose` (a replayed close) compares the float and bag only, not the reason or the approval.
- Trigger gaps in `vento_cashier_shift_forward`: the hand-over source fields, `terminal_ids`, the business dates and the idempotency keys aren't locked; count lines can still be inserted after a shift leaves `open`.
- No foreign keys on `cashier_shifts.member_id`, the approval ids and `handover_from_shift_id`.
- `aria-live` on the `NoteCount` total announces every keystroke; announce on pause or on leaving the row.
- The Shifts empty state builds its "Open cashier shift" link by hand with `text-white` instead of `Button asChild`.
- The Cash drawers card's load error has no retry (use `LoadError`).
- A member with `leakage.view` but not `cashier_shift.operate` lands on "no access" at `/cash`; send them to `/cash/shifts`.
- A first load of Shifts while offline shows the skeleton forever; show the offline state.
- A reason chip fills the 5-character minimum with one tap.
- A shift counted but never closed raises no exception yet (night audit, brick 13).

## Folios, payments, deposits and check-out (brick 10)
- `evaluateTransfer`'s already-confirmed case reuses the self-confirm message (`approvals/kinds/folio-kinds.ts`); give it its own words ("Tunde Bello already confirmed this transfer at 07:42").
- `postWaitingPenalties` fakes an `Access` with `as unknown as Access` (`deposits/penalties.ts`); give `loadHotel` a narrower input or a system access helper.
- `addFolioB` imports `folioLimit` dynamically (`folios/post.ts`); import it statically.
- `payment_references` has no foreign key to `payments` and no `property_id`, and no database check ties a posting's gross sign to its kind (migration 0025).
- `Number(amount)` presence checks in `payment-lines.tsx` should use `dec()`.
- `folios.get` and `payments.options` are kept in saved data through a PIN lock (guest and transfer sender names on a shared PC); confirm against decision 0029 or drop them on lock.
- Deposits held lists rows where the design (#34) shows a table.

## Payment matching (brick 11)
- The file purge runs once a day, so an uploaded file and its rows' raw cells can live about 48 hours; run it hourly or purge by `createdAt` + 24 hours. `import_rows.normalized` keeps the narration (sender names) after the purge; clear or trim it too, or confirm the lines are the record.
- An automatic match after a payment records the triggering cashier as the actor; consider a system actor, and match only the new payment rather than re-running the whole account.
- `createImport` stores the file before the job row is inserted, with no clean-up if the insert fails.
- `.xlsx` numbers with float noise (e.g. `1250.5049999999999`) fail `parseAmount` as "more than 2 decimals"; round values with 15+ significant digits read from `.xlsx` cells.
- The match sheet's search isn't debounced (a request per keystroke).
- Matching the last row of page n > 1 leaves an empty page; step back a page.
- Set aside's terminal and day select has no error or empty state.
- Confirm the 7 MB body limit on the two import routes and the ID upload fires before authentication on all three paths.
- The race test runs 8 rounds (the spec asks for 200).
- The 30-minute "amount and time · another terminal" suggestion has no test or seed case.
- No ui-designer render pass of the matching screens in dark mode and at 375px beyond the accessibility scans.

## Paystack at the desk (brick 11b)
- Money arriving on a `failed` request can't be recorded: the request trigger forbids failed → paid (a provider error after Paystack actually made the account).
- No audit event when arrived money isn't recorded because the amount is at or below Paystack's fee (only a log line).
- The sealed secret key and webhook token are kept after disconnect; delete them (or the previous key after its 7 days) with a purge job.
- The `PAYSTACK_WEBHOOK_IPS` allowlist reads `x-forwarded-for`, which a client can set; take the address from the trusted proxy only.
- The raw payload isn't stored byte-exact: verify the HMAC over `arrayBuffer` and store the original text beside the parsed JSON.
- Sealed secrets aren't bound to their row; pass the connection id as AES-GCM additional data.
- The fee rate sheet's `today()` uses the UTC date, not the hotel's business date.
- The countdown uses the device clock with no correction for skew against the server.
- `paystack.requests.check` has no per-run time budget (200 requests a run, one after another).
- Test gaps: a webhook signed with the previous key after the 7-day rollover through the job, a refund of a Paystack payment on a checked-out stay, a seal/open round-trip with `PROVIDER_SECRETS_PREVIOUS_KEYS`, and creating a request from a PIN session.
## Corporate accounts and city ledger (brick 12)
- Exposure is read per account: `listAccounts`, `exposures()` and `companiesOf` loop accounts (in-house charges price each stay's unposted nights one by one); batch them in a few queries. `listInvoices` and `listReceipts` page in memory after loading the whole ledger; page in SQL.
- `cityLedger.lines` (receivable lines) is capped at 200 and isn't the shared paginated shape; `companyOf` is read per bank line's company; `suggestionsFor` reads every active account of the group for each list.
- Accessibility scans missing for the account page with two companies (no seeded account has two), the Settle step with no credit, and the cancelled or no-show "Settle to Acme Energy Ltd" dialog (which also has no e2e).
- Brick 8's registration card never draws its footer ("Printed … by …" and "Page x of y"): its page style's `lineHeight` makes react-pdf 4.9 drop `render` text. Brick 12's invoice and statement keep `lineHeight` off the page style.
- Walkthrough prices outside Acme still add taxes on top instead of all-in (decision 0032): the golden thread's POS and minibar amounts and `front-desk-morning.md`'s penalty figures.
- Between 768 and 1024px the account list hides its ageing columns, and from 1024 to about 1440px the list and the invoices table scroll sideways inside their card.
- No concurrency test yet for a settlement racing a company's invoice numbering edit (the lock order is consistent: the company row FOR NO KEY UPDATE, then the counter).

## Night audit (brick 13)
- `closeFolios` closes a day's settled folios in one update with the count and ids on `night_audit.completed`, but writes no audit event per folio.
- A failed posting preview (taxes not set up) shows as a ₦0.00 preview instead of an error; the taxes check says why.
- `aria-live` sits on the whole checks list and on every progress update; announce only changes that matter (a row clearing, the run completing or stopping).
- The no-shows row's More menu has no keyboard handling beyond Tab (no arrow keys, Esc to close).
- The shift sheet's "Close for {name}" is a hand-rolled link styled as a button (`shift-sheet.tsx`); use the shared Button as a link.
- A hotel's first audit catches up every night since its stays were checked in, setup days included (the help says so); importing in-house stays at go-live (brick 17) should bring earlier nights as an opening balance instead.
- The `night_audit.run` worker uses pg-boss's default `localConcurrency`; two hotels closing at once run one after the other on a worker. Set it once there are many hotels.
- Done in the review fixes: Resume refuses an older version; the second-Run and folio reads filter by organization.

## Check-in needs the stay covered (brick 13b)
- The Stay covered block's "N min left" on a waiting Paystack request is worked out at render and doesn't tick (`stay-cover.tsx`); refresh it each minute.
- The offline "As of the last load" line isn't in a live region; announce it when the sheet goes offline.
- Arrivals can show the company's name (emerald) while its credit is used up: the list doesn't check credit, the sheet does (`front-desk-page.tsx`). Show "Acme Energy · credit checked at check-in" or read the credit in the batched list.

## Group reservations (brick 14)
- Night audit's preview: a master folio without a corporate account is counted under "to guest folios"; give it its own line ("to group master folios").
- Check-out sheet for a group room: say "n nights to the Ibekwe–Okoli wedding master folio" instead of listing the nights without a folio.
- Check-in sheet: name the master folio in the cover block ("Covered by the master folio · ₦336,000.00").
- Group page: a per-room Change dates (Modify) and Room move from the rooming list row.
