# The Vento admin (Stage 6)

## Who, goal, device, stage
- **Who:** Seyi Bankole, on the Vento team (not a hotel person). Mrs Adaeze Okafor (owner of Kora Hotels Group) sees what Seyi did.
- **Goal:** the Vento team looks after hotel groups without a database command: switches modules and senders with a reason, sees what failed overnight, and looks at a hotel read-only when its owner asks for help.
- **Device:** a Vento laptop, at admin.ventohotels.com (locally http://localhost:5181).
- **Stage:** 6 (`specs/stage-6-vento-admin.md`, decision 0050).
- **Demo seed:** `pnpm db:seed` switches every Kora module and add-on on (reason "Demo: every module on for the walkthroughs"), so the admin shows them On and switching one off takes it away in the hotel app. Seyi (`seyi@vento.example`, `DEMO_PASSWORD`), two-step already set up with the development key `pnpm db:seed` prints (add it to an authenticator app); on a local machine with `ADMIN_SKIP_TWO_STEP=true` no code is asked. Kora's two failed guest messages this morning at Victoria Island. All made up.

## The walkthrough
1. **Seyi signs in.** Email and password, then the 6-digit code from the authenticator app. There's no "remember this computer": a code every time. On a local machine with `ADMIN_SKIP_TWO_STEP=true` (the `.env.example` default) the code step is skipped. Left alone for 30 minutes, the admin signs Seyi out and says why.
2. **Groups.** One line per group: owner, hotels, modules on, when it joined. A red line above says "2 failed sends or jobs in the last 24 hours". Search finds a group by name, link name or owner's email.
3. **Kora Hotels Group.** The four hotels with their SMS sender (Kora at Victoria Island, Vento at the others) and email sender; every module and add-on with On or Off and why (released, switched on or off for this group, or not released yet). An add-on switched on for the group says when it waits for its module.
4. **A switch.** Seyi clicks **Switch on** for Finance, gives the reason "Pilot go-live for Kora" and confirms. Finance shows **On · Switched on for this group · Pilot go-live for Kora**. **Recent Vento changes** lists it, and Kora's own audit log shows it by "Seyi Bankole (Vento)". **Back to default** undoes it, with a reason too. SMS and email senders change the same way (**Change**, the new value, a reason), with the same rules as `pnpm features`.
5. **Several at once.** Seyi ticks Housekeeping and Inventory (or **Select all**); the bar reads "2 modules selected" with **Switch on**, **Switch off** and **Clear**. **Switch off** asks "Switch off 2 modules for Kora Hotels Group?", lists them, and takes one reason. Both go off together, or neither does if anything fails; each gets its own line in Kora's audit log and in **Recent Vento changes**.
5. **Problems.** The failed sends and jobs of the last 7 days: Victoria Island's booking confirmation SMS ("Number not reachable") and WhatsApp ("Not on WhatsApp · SMS sent instead"). Only the first line of each error, with numbers and emails masked.
6. **A support view.** Mrs Okafor calls: "Home shows the wrong arrivals." Seyi opens **Open support view**, picks Kora Victoria Island, gives the reason, and gets an hour of Home, Reservations, Rooms, Bills and Settings as the hotel sees them, under an amber banner: "Support view · Kora Hotels Group · Kora Victoria Island · read only · ends 11:31". Guest phones, emails and ID numbers are masked, ID photos are never shown and there's nothing to change. **Leave** ends it; after an hour it ends by itself. Kora's audit log shows that Seyi opened it, and why.
7. **Activity.** Everything the Vento team did, newest first: who, what, group and hotel, the change and the reason. Nothing in it can be edited or deleted.
8. **Team.** Seyi invites a colleague by name and email: the link (48 hours) goes by email. The colleague chooses a password and sets up two-step before seeing anything. Removing someone needs a reason and signs them out at once. Nobody can remove themself.

## Behind the scenes
- Hotel staff can't reach the admin: its address, sign-in and API are separate, and every admin request from anyone who isn't active Vento staff gets "not found". Staff emails can't sign in to the hotel app.
- The first staff member on a new server comes from `pnpm staff invite --bootstrap` (deploy guide, step 13).
