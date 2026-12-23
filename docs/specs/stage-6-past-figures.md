# Past figures: last year before go-live

- **Status:** built
- **Stage:** 6, brick 1b (owner, 22 Dec 2026). Depends on Analytics (brick 1, `stage-6-analytics.md` ⚑ 1) and Data import (`stage-1-data-import.md`).
- **Module:** Executive Analytics (import kind under Settings › Data import)
- **Walkthroughs:** `going-live.md` (step 13b)
- **Screens:** none new: Settings › Data import gets a **Past figures** kind; Analytics gets one note line under Revenue by channel.

## Problem
A hotel that goes live on Vento has no closes before its go-live, so for its first year Analytics' **Last year** and **Year to date** comparisons read "No figures for …". The old system (or the GM's spreadsheet) has the daily figures; the owner wants them in, kept lean.

## What it is
One table, `past_figures`: one row per hotel per business date before that hotel's go-live, with rooms available, rooms occupied, room revenue, food and drink revenue and other revenue. Amounts are naira, net of VAT and other taxes, `numeric(14,2)`. Unique per hotel and date. Each row keeps the import job that brought it. Nothing else writes the table.

## Import (Settings › Data import › Past figures)
- **Who:** Import data (`data.import`) alone, for the hotel selected (the member's hotels only, as every kind). Behind the Analytics switch (decision 0021). A personal sign-in.
- **Template:** Date, Rooms available, Rooms occupied, Room revenue (required), Food and drink revenue, Other revenue (empty is ₦0.00). Dates and money as every template reads them. The row schema is `pastFiguresRowSchema` in `@vento/shared`.
- **Refused, on their row:** a date on or after go-live ("Past figures are for dates before 16 Nov 2026, when Kora Victoria Island went live"; before go-live, the hotel's business date, which becomes its go-live); more rooms occupied than available; a negative amount ("Enter ₦0.00 or more"); a date twice in the file ("23 Nov 2026 appears twice (row 3)"); a date that isn't one.
- **A date that already has past figures** is *already in Vento*: left as it is, never overwritten ("24 Nov 2026 already has past figures. To replace them, undo that import first."). To replace a day, undo the import that brought it (within 24 hours) and import again. After 24 hours a wrong day can't be changed by an import; that's deliberate (no silent rewrite of history).
- **Apply:** the usual lifecycle (preview, skip problems, one transaction per batch, idempotent on the job). A row whose date go-live has reached since the preview is a conflict, not stored.
- **Undo:** within 24 hours, with a reason, deletes the job's days (nothing depends on them). The job's audit events (`data_import.uploaded`, `.applied`, `.undone`) record counts only.

## Analytics
- A past day counts as a closed day without channels or on the books. The tiles, trend, **Hotels** and departments include past days; **Last year** and **Year to date** compare against them.
- **Departments:** past figures have food and drink as one figure and laundry inside other. When the period or its comparison has any past day, every day is shown that way: **Rooms**, **Food and drink**, **Other** (and Corrections when not ₦0.00), so each line compares like for like. Otherwise unchanged.
- **Channels:** only what closes have. Shares are of the closes' room revenue; a comparison made only of past days compares no channel. A note line under Revenue by channel: one hotel "Channels from go-live, 16 Nov 2026."; All hotels "Channels from each hotel's go-live."
- **On the books** is unchanged (Vento's own reservations).

## Demo seed
Behind the `analyticsHistory` switch (on for `pnpm db:seed`, off for test and e2e seeds unless they ask): past figures at the four Kora hotels from 1 January last year (at least 13 months) to the day before go-live, in one bulk insert. Seasonal: December strong, January and the rains quieter, Friday and Saturday fuller; rates rising about 1% a month to meet the closes' rates at go-live; Victoria Island the highest rate, Port Harcourt the lowest. No import job and no audit events, like the rest of the history.

## Out of scope
Channels, segments or on the books for past days; editing a past day; budgets; a past figures screen of its own.
