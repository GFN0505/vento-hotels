# Decision records

Short records of decisions that shape the product or the code, so nobody has to rediscover *why*. One file per decision, numbered, never rewritten: when a decision changes, add a new record that **supersedes** the old one and mark the old one `superseded by NNNN`.

Write one when a choice is hard to reverse, affects several modules, or will make a future reader ask "why did they do it this way?". The architect proposes them in plans; whoever implements the plan commits them in the same pull request.

Status values:
- `proposed`: written down, not yet agreed by the owner.
- `accepted`: agreed and in force.
- `superseded by NNNN`: replaced by a later record; kept for history.

Things still undecided stay under *Open questions* in `docs/DOMAIN.md` until they get a record of their own.

| # | Decision | Status |
|---|---|---|
| [0001](0001-monorepo-and-stack.md) | Monorepo and stack | accepted |
| [0002](0002-nigeria-first-hotel-groups.md) | Nigeria-first hotel groups, ten modules in stages | accepted |
| [0003](0003-organization-property-entity.md) | Organization, property and entity | accepted |
| [0004](0004-money-folios-and-ledger.md) | Money as decimals, append-only folios and ledger | accepted |
| [0005](0005-statutory-rules-as-data.md) | Statutory rules are data with effective dates | accepted |
| [0006](0006-business-date-and-night-audit.md) | Business date moves only at night audit | accepted (amended by 0036 for hotels not yet live and Stage 1's day close) |
| [0007](0007-availability-locking-and-ota-overbookings.md) | Locked availability; OTA overbookings are accepted and flagged | accepted |
| [0008](0008-permission-limits-approvals-audit.md) | Permission limits, approvals and audit events | accepted |
| [0009](0009-offline-first-operations.md) | Offline-first front desk, POS and housekeeping | accepted |
| [0010](0010-one-channel-manager-provider.md) | One channel-manager provider behind an interface | accepted |
| [0011](0011-infrastructure-choices.md) | Infrastructure: jobs, files, PDFs, providers, observability | accepted |
| [0012](0012-public-repository.md) | The repository is public | accepted (restored by 0044) |
| [0013](0013-designs-as-source-of-truth.md) | The Claude Design export is the source of truth for UI | accepted |
| [0014](0014-brick-workflow-and-pinning.md) | One branch and pull request per brick; pinned dependencies | accepted |
| [0015](0015-local-services-dont-clash.md) | Local services don't clash with other projects | accepted |
| [0016](0016-local-object-storage.md) | RustFS for local object storage, not MinIO | accepted |
| [0017](0017-sign-in-and-tenancy.md) | Sign-in with Better Auth; property access closed by default | accepted |
| [0018](0018-permissions-and-audit-in-practice.md) | Permissions as data with per-group overrides; audit in the same transaction | accepted |
| [0019](0019-same-origin-web-and-api.md) | The web app and the API share one origin | accepted |
| [0020](0020-invitations.md) | Invitations are Vento's, with a secret link that also confirms the email | accepted |
| [0021](0021-feature-switches.md) | Modules and features ship behind switches | accepted |
| [0022](0022-shared-devices-and-pin.md) | Shared devices are registered, and staff sign in on them with a PIN | accepted |
| [0023](0023-two-step-sign-in.md) | Two-step sign-in with an authenticator app, optional for now | accepted |
| [0024](0024-offline-shell-first.md) | The offline shell ships in Stage 0; the outbox ships with the first offline command | accepted (lock rule superseded by 0029) |
| [0025](0025-jobs-logs-and-error-tracking.md) | Background jobs on pg-boss, structured logs, and error tracking without personal data | accepted |
| [0026](0026-hosting-on-contabo.md) | Hosting on Contabo servers we run ourselves, with Docker Compose | accepted |
| [0027](0027-approvals.md) | Approvals are single-use, bound to the exact action, and confirmed by the approver's PIN | accepted |
| [0028](0028-penalty-waiver-applies-on-approval.md) | A penalty waiver approved in the inbox applies when it is approved | accepted |
| [0029](0029-front-desk-lists-stay-through-pin-locks.md) | The front desk PC keeps today's and tomorrow's lists through PIN locks | accepted |
| [0030](0030-room-per-night-segments.md) | A stay keeps its room per night through room segments | accepted |
| [0031](0031-guest-id-numbers-and-images.md) | Guest ID numbers are encrypted in the database; ID photos live in the private bucket | accepted |
| [0032](0032-prices-include-taxes-by-default.md) | Rate plan prices include taxes and service charge by default | accepted |
| [0033](0033-room-nights-post-once.md) | Room nights post once per stay night | accepted |
| [0034](0034-paystack-confirms-desk-payments.md) | Paystack confirms desk payments: one account per company, recorded only after Verify, fee off the folio | accepted |
| [0035](0035-invoices-numbered-per-company.md) | Invoices are numbered per company without gaps and frozen when issued; e-invoicing comes through a provider interface | accepted |
| [0036](0036-night-audit-freezes-a-day-close.md) | Night audit is run by a person from 23:00 and freezes a day close; the ledger posts from day closes in Stage 5 | accepted |
| [0037](0037-check-in-needs-the-stay-covered.md) | A guest gets a room only when the stay is covered: paid, company credit, Paystack waiting, or Pay later approved by a GM or finance | accepted |
| [0038](0038-group-master-folio.md) | A group's master folio is Folio M of its first stay | accepted |
| [0039](0039-stage-4-providers.md) | Stage 4 providers: Channex, Meta, Resend, Termii, Claude | accepted |
| [0040](0040-stage-5-back-office-choices.md) | Stage 5 back office: ledger by job with Suspense, one e-invoicing provider, no money movement, commission as bills, agents through corporate accounts | accepted |
| [0041](0041-owner-skips-approval.md) | The owner's own actions never wait for a second approver; self-approved on the record and listed on the owner's daily report | accepted |
| [0042](0042-clock-in-pin-offline.md) | Clock-in PINs are checked by Vento online and by the device only offline; offline clock times are marked, refused while the PIN is locked, capped at 24 hours; the residual 4-digit risk | accepted |
| [0043](0043-private-repository.md) | The repository is private; the no-secrets and fictional-data rules stay | superseded by 0044 |
| [0044](0044-public-repository-again.md) | The repository is public again: private CI was too slow and too costly | accepted |
| [0045](0045-ask-vento.md) | Ask Vento: Claude over Vento's read-only tools, links from tool results, a per-person daily limit; a paid add-on, off by default | accepted (model: 0046) |
| [0046](0046-ask-vento-on-haiku.md) | Ask Vento on Claude Haiku 5.5: the same figures as Opus at about a fortieth of the cost | accepted |
| [0047](0047-nobody-approves-their-own-bill-or-order.md) | Nobody approves their own bill or order, within their limit too; the owner still self-approves (0041) | accepted |
| [0048](0048-expired-passport-blocks-check-in.md) | A passport expired before arrival stops check-in; a GM can accept it with a reason (`guest.expired_passport`, audited) | accepted |
| [0049](0049-email-on-zeptomail.md) | Email on ZeptoMail (replaces Resend from 0039), the same keys as Vento ERP, and it may share their key and sending domain | accepted |
| [0050](0050-vento-admin-app.md) | The Vento admin is its own app at admin.ventohotels.com: staff by invitation with required two-step, switches with a reason, failed sends and jobs, an append-only activity trail, masked read-only support views | accepted |
| [0051](0051-admin-two-step-skippable-locally.md) | The admin's two-step can be skipped on a local machine only (`ADMIN_SKIP_TWO_STEP`); servers refuse it, so staging and production still require it | accepted |
| [0052](0052-suspension-and-owner-help.md) | The admin suspends a group by reading it as "no features" plus a GROUP_SUSPENDED check in the hotel middleware, and helps owners sign in (two-step off, reset link, email change), each with a reason, audit and an email | accepted |
| [0053](0053-paid-at-booking-blocks-booking.md) | A desk booking on a rate paid at booking is made only with its deposit taken by cash or POS in the same transaction (`PAYMENT_DUE_AT_BOOKING`); transfers and Paystack can't book it | accepted |
| [0054](0054-walk-ins-skip-min-stay.md) | A walk-in ignores a plan's minimum stay (no reason asked); closed dates still apply | accepted |
| [0055](0055-pay-by-transfer.md) | Pay by transfer: an "awaiting transfer" hold beside a confirmed reservation, released by a job through the cancel service, confirmed by the desk as a transfer payment they've seen in the bank; "I've paid" opens WhatsApp and tells the desk | proposed |
| [0056](0056-booking-rules.md) | Booking site guests choose Reserve free (held until 18:00) or Guarantee my room (the deposit, refundable until 48 hours before); the charge always equals the deposit; Paystack is off per server until `PAYSTACK_ENABLED=true` | accepted |
| [0057](0057-booking-site-look.md) | The booking site has its own palette and self-hosted fonts, a lowest all-in price on every night of a calendar, and up to six photos per room type; still plain TypeScript, 15 KB | accepted |

Template: [0000-template.md](0000-template.md)
