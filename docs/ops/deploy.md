# Deploying Vento Hotels on Contabo

How the servers are set up and how a release reaches them (decision 0026). One Contabo VPS per environment: **staging** (every merge to `main`) and **production** (deployed by hand). Each runs the same Docker Compose stack from `deploy/compose.yml`:

| Container | What it does |
|---|---|
| `caddy` | HTTPS (certificates from Let's Encrypt, renewed by itself), serves the web app, sends `/api`, `/rpc` and `/health` to the API; on the admin address, serves the Vento admin app and sends only `/api/admin-auth` and `/admin-rpc` to the API |
| `api` | The API and its background jobs (pg-boss) |
| `postgres` | The database, never reachable from the internet |
| `backup` | Hourly and daily dumps to a private R2 bucket; a restore test on the 1st of each month |

## One-time setup (owner or devops)

1. **Order two servers** at Contabo in the **European Union (Germany)** region: Cloud VPS with Ubuntu 24.04, your SSH key added at checkout. Staging can be the smallest plan; production at least 4 vCPU / 8 GB. Consider the Auto Backup add-on for production as a second safety net.
2. **Domain:** point an A record at each server, e.g. `app.<your-domain>` → production, `staging.<your-domain>` → staging. Add a second A record per server for the **Vento admin** (decision 0050), e.g. `admin.<your-domain>` → production and `admin-staging.<your-domain>` → staging, and set it as `ADMIN_DOMAIN` in step 6 (the stack won't start without it). Caddy gets its certificate too.
3. **Cloudflare R2:** create three private buckets: `vento-files` (app files; one per environment is better), `vento-backups-staging`, `vento-backups-production`. Create API tokens: one for the app's files bucket, and a separate one for each backups bucket, so the app can never delete its own backups. On the files bucket, add a CORS rule allowing `PUT` and `GET` from the web app's origin (e.g. `https://app.<your-domain>`) with any header: browsers upload hotel logos straight to it through signed links. The app's settings are `S3_ENDPOINT` (the R2 S3 endpoint), `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and `S3_BUCKET`. Also create a fourth private bucket for **guest ID photos and scans** (`vento-guest-ids`, one per environment; decision 0031) with **no CORS rule** and no public access, readable by the same app token, and set `S3_PRIVATE_BUCKET` to it. Set `GUEST_DATA_KEY` (`openssl rand -base64 32`, kept with the server's secrets and its backups; losing it makes every stored ID number unreadable). The API refuses to start without it: the fixed development key is only used when `ALLOW_DEV_GUEST_DATA_KEY=true` on a local, non-production server, and never set that flag on a server.
4. **Deploy key:** on your computer, `ssh-keygen -t ed25519 -f vento-deploy -C github-actions-deploy`. Keep the private key for step 7.
5. **Prepare each server** (as root): download `deploy/bootstrap.sh`, read it, then run `sh bootstrap.sh "$(cat vento-deploy.pub)"`. It installs Docker, creates the `deploy` user with that key, turns on the firewall (SSH, HTTP, HTTPS), automatic security updates and fail2ban, and turns off SSH password sign-in.
6. **Settings on each server:** copy `deploy/server.env.example` to `/opt/vento/.env`, fill every value (`DEPLOY_ENV=staging` or `production`), then `chmod 600 /opt/vento/.env && chown deploy /opt/vento/.env`.
7. **GitHub** › Settings › Environments: create `staging` and `production` (give `production` required reviewers). In each, set the variables `DEPLOY_HOST` (server IP) and `DEPLOY_DOMAIN`, and the secrets `DEPLOY_SSH_KEY` (the private key from step 4) and `DEPLOY_KNOWN_HOSTS` (output of `ssh-keyscan <server-ip>`). Optional repository variable: `VITE_SENTRY_DSN`.
8. **Images:** after the first run of the Deploy workflow, open GitHub › Packages › `vento-hotels-api` and `vento-hotels-web` › Package settings, and make both public (the repository is public, decision 0044; nothing secret is in them). Otherwise the servers can't pull them.
9. **First deploy:** Actions › Deploy › Run workflow › `staging`. Then, on staging only, load the demo group: `ssh deploy@<staging-ip> 'cd /opt/vento && docker compose run --rm -T api node src/seed/cli.ts'`.
10. **Monitoring:** add an uptime check (e.g. Better Stack or UptimeRobot) on `https://<domain>/health` every minute, alerting when it isn't `200`. `/health` turns `degraded` if the database, storage or background jobs stop, or while the database is missing a migration the code expects (deploys run migrations before checking `/health`, so this only fires when a migration was skipped).
11. **Email (ZeptoMail, decision 0049):** in ZeptoMail, add and verify the sending domain (the DKIM and CNAME records it gives you, in your DNS), create a Mail Agent and copy its Send Mail token. Set on each server `ZEPTOMAIL_API_KEY` (the token as shown, `Zoho-enczapikey …`; a bare key works too), `ZEPTOMAIL_FROM_ADDRESS` (an address on the verified domain, e.g. `bookings@ventohotels.com`; its domain is also each hotel's: every hotel sends as `<its email sender>@ventohotels.com`, e.g. `kora-victoria-island@ventohotels.com`, booking site or not, decision 0049), `ZEPTOMAIL_FROM_NAME` (e.g. `Vento Hotels`) and, only for a non-default region or host, `ZEPTOMAIL_API_URL` (default `https://cpaas.zoho.com/v1.1/email`). **Every address on the domain must be allowed.** ZeptoMail's docs (checked 23 Dec 2026: Domains, Agents, Sender address) say a domain must be verified before anything sends from it; an Agent is linked to domains, with a checkbox to include all sender addresses under each one; separate **Sender addresses** (up to 100) are listed per domain, and the domain's settings can *restrict* which sender addresses send transactional email. They don't say in so many words that any address on a verified domain sends. So: link the domain itself (not only one sender address) to the Agent, tick that checkbox, and leave the sender address restriction off; with it on, each hotel's address would have to be added as a sender address. Check on staging that a guest message from a hotel's address is accepted (a refusal shows as a failed message with ZeptoMail's reason). Vento Hotels may share Vento ERP's ZeptoMail key and sending domain (the owner's choice). Then the two products share one sender reputation and one monthly quota, and a key rotated for one must be updated in both. For delivery updates: on the Agent's **Webhooks** tab click **Authentication Key**, set a long random value (`openssl rand -base64 32`) and put the same value in `ZEPTOMAIL_WEBHOOK_KEY`; then add the webhook `https://<domain>/webhooks/messages/zeptomail` with the events Hard bounces, Delivered, Opens and Feedback loop. Unsigned or wrongly signed calls are refused with `401`. On staging, check the first real webhook: the `producer-signature` format (`ts=…; s=…; s-algorithm=HmacSHA256`) and `ts` in milliseconds come from ZeptoMail's docs, which show no full sample; a `401` on every event means one of them differs. The API warns at start when `ZEPTOMAIL_API_KEY` is set without `ZEPTOMAIL_FROM_ADDRESS` or `ZEPTOMAIL_WEBHOOK_KEY`; `ZEPTOMAIL_API_URL` must be `https`. Restart the API after changing these. Without `ZEPTOMAIL_API_KEY` (or the older `RESEND_API_KEY`) servers send no email and log a warning. Checked live on 23 Dec 2026: with ventohotels.com verified, ZeptoMail accepted both `bookings@ventohotels.com` and a hotel address (`kora-victoria-island@ventohotels.com`) that was never added as a sender address.
12. **A hotel's own email domain (white-label, decision 0049):** when a hotel wants its email to come from its own domain (e.g. `reservations@korahotels.com`): (1) in ZeptoMail › Domains, add the hotel's domain and link it to the same Mail Agent as the sending domain, with all its sender addresses included; (2) send the hotel the DKIM and CNAME records ZeptoMail shows, to add in its own DNS; (3) wait until ZeptoMail shows the domain as **Verified**; (4) run on the server `docker compose run --rm -T api node src/features/cli.ts email-sender <group> <hotel> reservations@korahotels.com --reason "Domain verified in ZeptoMail"` (locally `pnpm features email-sender …`). From then on every email about that hotel goes from that address with the hotel's name; replies still go to the hotel's email. If the domain isn't verified, each email fails with ZeptoMail's reason (shown on the failed message); nothing falls back to ventohotels.com. `… email-sender <group> <hotel> default --reason "…"` goes back to the hotel's ventohotels.com address. Each change is audited as the Vento team.
13. **The first Vento staff member (decision 0050):** once per server, after the first deploy with the admin: `ssh deploy@<ip> 'cd /opt/vento && docker compose run --rm -T api node src/admin/cli.ts invite --bootstrap --email you@ventohotels.com --name "Your Name"'`. It emails a link to `https://<ADMIN_DOMAIN>/join/…` (valid 48 hours) and prints it too. Open it, choose a password, then scan the QR code into an authenticator app (Google Authenticator, 1Password, Authy…) and save the backup codes; two-step can't be skipped or turned off. `--bootstrap` only works while there is no active staff member: everyone after that is invited from the admin's **Team** page. `… node src/admin/cli.ts list` lists the team. **Office or VPN only (later):** uncomment the `@outsideOffice` lines in the admin block of `deploy/Caddyfile` with the office's addresses; everyone else then gets `404`.
14. **Real email and SMS on a local machine:** a ZeptoMail or Resend key in a local `.env` sends real email only to the addresses in `EMAIL_LOCAL_ALLOW` (comma-separated, exact, any capitals; a Gmail address also allows its variations: dots, `you+anything@gmail.com` and googlemail.com); everything else goes to the outbox folder or the console and the API logs "Email held locally" with the subject only. A Termii key likewise texts only the numbers in `SMS_LOCAL_ALLOW` (any common form, compared as E.164); the rest stay in memory, logged as "SMS held locally" with nothing else. Blank lists send nothing for real. Tests never send: `apps/api/vitest.config.ts` and `apps/web/playwright.config.ts` remove the ZeptoMail, Resend, Termii and Anthropic keys after loading `.env`, and the browser tests' API runs with `DEPLOY_ENV=local`. Staging and production ignore both lists and send to everyone; set `DEPLOY_ENV` on every server (the API warns at start when `NODE_ENV=production` runs with `DEPLOY_ENV=local` and a real key).

## Releasing

- **Staging:** automatic on every merge to `main`: images are built, copied files updated, migrations run, containers restarted, then `/health` must say `ok`.
- **Production:** Actions › Deploy › Run workflow › `production`, optionally with the commit SHA that's been checked on staging. Same steps, after a reviewer approves.
- **Roll back:** run the workflow again with the previous good SHA. Migrations only ever move forward, so a rollback across a migration needs a fix-forward instead; check `apps/api/drizzle` in the diff first.

### After deploying migration 0090 (Analytics, Stage 6 brick 1)

Once, on staging and then production, after the deploy that brings migration 0090: bring the day closes written before it to figures version 2 (room revenue and channels; on the books stays empty for them), one transaction per group, printing the count per group: `ssh deploy@<ip> 'cd /opt/vento && docker compose exec -T api node src/analytics/backfill-once.ts'`. It is safe to run twice (the second run finds nothing to do). Until it runs, Analytics shows those days without channels.

### Preflight before migrations 0010 and 0011 (hotels and companies)
These migrations add unique indexes that existing data could break: hotel and company names that differ only in capitals, the same RC number twice, the same TIN written with and without its hyphen, and (0011) RC numbers that become the same once written as `RC 1184402`. Run this on staging and production **before** deploying them (`ssh deploy@<ip> 'cd /opt/vento && docker compose exec -T postgres psql -U vento vento'`, then paste). Every query must return no rows; fix any it finds by hand (rename, or clear the duplicate number) and run it again.

```sql
-- Names that differ only in capitals, per group.
select organization_id, lower(name), array_agg(name) from properties group by 1, 2 having count(*) > 1;
select organization_id, lower(name), array_agg(name) from entities group by 1, 2 having count(*) > 1;
-- The same RC number twice in a group, after 0011 writes it as "RC 1184402".
select organization_id, k, array_agg(rc_number) from (
  select organization_id, rc_number,
    case when rc_number ~* '^\s*(LLP|RC|BN|IT|LP)?[\s.-]*[0-9]{1,8}\s*$'
      then coalesce(substring(upper(rc_number) from '^\s*(LLP|RC|BN|IT|LP)'), 'RC') || ' ' || substring(rc_number from '([0-9]{1,8})\s*$')
      else rc_number end as k
  from entities where rc_number is not null) x group by 1, 2 having count(*) > 1;
-- The same TIN twice in a group, compared by its digits (free text like "TIN: 1234-5678" included).
select organization_id, regexp_replace(tin, '[^0-9]', '', 'g'), array_agg(tin) from entities
  where tin is not null group by 1, 2 having count(*) > 1;
-- RC numbers and TINs the app can't read (left as they are; fix them in Settings › Companies).
select id, name, rc_number from entities where rc_number is not null and rc_number !~* '^\s*(LLP|RC|BN|IT|LP)?[\s.-]*[0-9]{1,8}\s*$';
select id, name, tin from entities where tin is not null and tin !~ '^\s*[0-9 ]+(-[0-9 ]+)?\s*$';
```

## Everyday operations

All from `ssh deploy@<server>` then `cd /opt/vento`:

| Task | Command |
|---|---|
| See what's running | `docker compose ps` |
| API logs (JSON, request ids) | `docker compose logs -f --tail 200 api` |
| Backup now (before something risky) | `docker compose exec backup backup.sh now` |
| Run the restore test now | `docker compose exec backup backup.sh restore-test` |
| Backup and restore-test results | `docker compose logs backup \| grep backup:` |
| Turn a module on for a group | In the Vento admin (group › Modules and add-ons), or `docker compose run --rm -T api node src/features/cli.ts on <group> <feature> --reason "…"` |

## Restoring the database

1. Find the dump: `rclone lsf r2:<backups-bucket>/hourly` (or `daily`) from inside the backup container: `docker compose exec backup sh`.
2. Stop the API: `docker compose stop api caddy`.
3. Inside the backup container: `rclone copyto r2:<bucket>/<kind>/<file> /tmp/r.dump && dropdb vento && createdb vento && pg_restore --no-owner -d vento /tmp/r.dump`.
4. Start again: `docker compose up -d`, then check `/health`.

Hourly dumps mean up to an hour of data can be lost in the worst case. Continuous archiving (point-in-time restore) is a planned improvement before more than a handful of hotels are live.

## Not yet

- **Preview per pull request:** not on Contabo; reviews use staging with the demo group.
