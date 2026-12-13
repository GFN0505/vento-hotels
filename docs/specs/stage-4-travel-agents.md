# Travel agents

- **Status:** approved (Stage 4 brick 10, 13 Dec 2026)
- **Stage:** 4 (brick 10 of `stage-4-plan.md`)
- **Module:** Guests & Sales, with Reservations & Front Desk
- **Walkthroughs:** `docs/journeys/00-golden-thread.md` hop 1 (a travel-agent variant beside Acme's travel desk), only if it reads naturally; otherwise a short section in `front-desk-morning.md`
- **Screens:** Travel agents and commissions (pattern, `docs/design/screen-inventory.md`). Built from the corporate accounts pattern (#10): a list, an agent's page with its bookings, the agent picker in New reservation and its linked plans. Patterns recorded in `docs/design/CHANGES.md`.
- **Decisions:** 0021 (`guests_sales` switch).

## Problem
Lagos and Abuja hotels get a steady share of bookings from travel agencies: Hajj and conference travel, tour operators, airline crew desks. Today these go in as "phone" bookings with the agency's name in the notes. The agreed rate is typed by hand, and nobody can say how many rooms Wakanow-style agencies brought this month. The hotel needs agents set up once, booked at their own rate, and their bookings listed.

## Persona and job
- **Sales manager** (or GM), at setup: adds an agency and its contact and commission %, and links its rate plan.
- **Reservations / front desk** (Chiamaka), several times a week: books for an agency at its rate, noting the agency's reference.
- **GM / owner:** opens an agency to see its bookings.

## Success looks like
- Booking for an agent takes the same clicks as a corporate booking, with the agent's rate picked automatically.
- Every agent booking carries the agent, so "which agencies sent us rooms" is one page.

## User flow
1. Tunde opens **Guests › Travel agents** and clicks **New travel agent**: name ("Skyline Travel & Tours"), contact person, phone, email, IATA number (optional), commission % (optional, 0–30, "for your records"), notes. He saves.
2. In **Rates & channels › Rate plans**, he opens "Agent net" and, under **Who can book**, links it to Skyline. As with a corporate plan, a plan linked only to agents or accounts is never on the booking site or channels.
3. Chiamaka opens **New reservation**. On the guest step she picks **Travel agent: Skyline**, which works like picking a corporate account. Skyline's linked plans show first, the source becomes **Travel agent**, and she types the agency's reference ("SKY-55821"). She books for the guest as usual.
4. The reservation shows "Travel agent · Skyline Travel & Tours · ref SKY-55821 · commission 10% (not tracked)". The tape chart popover shows the agent.
5. Tunde opens **Skyline** to see its bookings (server-paginated, newest first): number, guest, hotel, dates, status and total, with filters for hotel, status and dates, and the count and room-nights for the filtered range.

## Acceptance criteria

### Main path
- **Travel agent record:** a group-wide record. Name (2–120 characters, unique among active agents in the group), contact person, phone (E.164), email, IATA (optional, 7–8 digits), commission % (optional, 0–30, two decimals, stored as `numeric(5,2)`), and notes (500 characters).
  - It is archived (soft) and never hard-deleted once it has a booking.
  - An archived agent can't be picked, and its existing bookings keep it.
- **Linking plans:** a rate plan can be linked to travel agents as corporate plans are linked to accounts. A plan can be linked to accounts, agents or both.
  - Booking a linked plan without one of its agents or accounts on the booking is refused with the existing `PLAN_NOT_LINKED` rule.
  - Plans linked only to agents or accounts are left off the booking site, channels and the assistant (reuse the corporate-only rule).
- **Booking:** New reservation, Modify and Walk-in get the agent picker beside the corporate account picker. A booking has an agent or an account, not both ("Pick a travel agent or a corporate account, not both").
  - Picking an agent sets source `travel_agent` and offers its linked plans first.
  - The agent's reference is optional, up to 40 characters, and unique per agent and hotel among active bookings, which warns against booking the same reference twice.
  - The commission % is copied onto the reservation when it is booked, so a later change to the agent doesn't rewrite history.
  - Guarantee, deposit and check-in cover follow the existing rules (the agent has no credit in this brick).
- **Agent page:** the details, linked plans, and bookings at the hotels the member may read, with totals over those bookings.
- **Messages:** guest messages go to the guest as today. Nothing is sent to the agent.

### Organization isolation
- Agents and their links carry `organizationId` from the session. Another group's agent ids give "not found", in booking and linking too (tested).

### Property scoping
- Agents are group data that every member allowed to see them can see. An agent's bookings list and totals cover only the hotels the member may read (tested with an Ikeja-only member).

### Permissions, limits and approvals
- **Read agents:** the same roles as corporate accounts (front desk, sales and managers).
- **Create, edit, archive and link plans:** the corporate accounts manage roles (sales, revenue, GM, finance and owner).
- **Book with an agent:** the existing reservation permission.
- No limits or approvals.

### Audit events
- `travel_agent.created`, `travel_agent.updated` (field names; contact details masked), `travel_agent.archived`, `rate_plan.agents_linked` (before and after).
- The reservation's existing `reservation.created` and `reservation.modified` events carry the agent and reference.

### Leakage exceptions
- None. Rate changes keep the existing override rules.

### Offline behaviour
- The agent picker uses the cached list, like the corporate account picker. An agent archived while the device was offline is refused at sync with the reason.

### Business date
- As any booking.

### Tax lines
- From the plan, as today.

### Foreign currency
- NGN only.

### Availability locking
- Through the existing booking service and locks.

### Empty, error and edge cases
- **No agents:** "No travel agents yet. Add the agencies that book rooms for their clients."
- **No bookings:** "No bookings from this agent yet."
- **Edge cases:**
  - archived agent: "<name> was archived. Pick another agent or book without one."
  - a plan not linked to this agent: `PLAN_NOT_LINKED`
  - a duplicate agent name: refused
  - a duplicate reference: refused, with the existing booking's number

## Behind the scenes
- **Folio postings / Night audit / Ledger:** none. The commission isn't posted.
- **Jobs / Notifications:** none.

## UI copy
Follow `ux-writing`. **Travel agents**, **New travel agent**, **Commission % (for your records)**, **Agent's reference**, **Linked plans**; reservation line "Travel agent · <name> · ref <ref>".

## Out of scope
- commission reports, payouts or net revenue
- city ledger billing to agents and agent credit (Stage 5 collections)
- an agent portal or agent logins
- sending confirmations to the agent
- allotments and group blocks
- the booking site for agents
- OTA commission

## Tests
- Service:
  - create, edit and archive with unique names
  - linking plans, and `PLAN_NOT_LINKED` for another agent or no agent
  - an agent-only plan kept off the site and channels
  - booking with an agent (source, commission snapshot, reference rules)
  - agent and account both refused
  - an archived agent refused, online and at sync
  - the agent's bookings and totals scoped for an Ikeja-only member
  - cross-organization access
  - audit events
- e2e (desktop and phone): create an agent, link a plan, book with it, open the agent's bookings.
- Accessibility lines for the list and the agent page, light and dark.

## Demo seed
Two travel agents: **Skyline Travel & Tours** (commission 10%, linked to an "Agent net" plan at Kora Victoria Island) with two bookings, and **Harmattan Holidays** (no plan, no bookings). A one-off `apps/api/src/seed/travel-agents-once.ts` adds the same to an already-seeded database.
