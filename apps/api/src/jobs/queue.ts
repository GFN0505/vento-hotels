// Background jobs on pg-boss, in the same Postgres (no Redis; see ARCHITECTURE.md). Each job type has
// a zod schema for its data, its own queue and retry policy, and an idempotent handler. Stage 0 runs
// two: sending email with retries, and a heartbeat that /health watches; Stage 1 adds the daily
// clean-up of unconfirmed uploads (and, from brick 11, statement files) and, with approvals, their expiry every minute. Night audit steps, ARI
// pushes, webhooks, messages and reports join from Stage 1.
import { ASSISTANT_RULES, CHANNEL_DEBOUNCE_SECONDS } from '@vento/shared'
import pg from 'pg'
import { PgBoss } from 'pg-boss'
import { z } from 'zod'
import { expireApprovals } from '../approvals/expire.ts'
import { handOverUnanswered } from '../assistant/no-reply.ts'
import { replyToChat } from '../assistant/reply.ts'
import { releaseFreeHolds } from '../booking-site/free-hold.ts'
import { releaseUnpaidHolds } from '../booking-site/release.ts'
import { CHANNELS_NOTIFY } from '../channels/changes.ts'
import type { ChannelSettings } from '../channels/context.ts'
import { hotelsToPull, pullHotel } from '../channels/ingest/pull.ts'
import { purgeOldGuestDetails } from '../channels/ingest/store.ts'
import { runPushJob } from '../channels/job.ts'
import { hotelsToPush, purgeOldPushes } from '../channels/push.ts'
import { queueDueLetters, stillQueued } from '../city-ledger/reminders/schedule.ts'
import { sendCityLedgerMessage } from '../city-ledger/reminders/send.ts'
import type { Database } from '../db/client.ts'
import type { MessagingSettings } from '../guest-messages/context.ts'
import { redactOld, scheduleDue } from '../guest-messages/schedule.ts'
import { sendDue } from '../guest-messages/send.ts'
import { purgePendingIdDocuments } from '../guests/registration/documents.ts'
import { purgeImportFiles } from '../imports/read.ts'
import { deleteOldConversations } from '../inbox/delete.ts'
import { fetchInstagramProfile } from '../inbox/instagram.ts'
import { backfillLedger } from '../ledger/backfill.ts'
import { postDayJob } from '../ledger/jobs.ts'
import { followCalendar } from '../night-audit/follow-calendar.ts'
import { runNightAudit } from '../night-audit/job.ts'
import { reportError } from '../observability/errors.ts'
import { logger } from '../observability/log.ts'
import { sendOwnerReport, unsentCloses } from '../owner-report/send.ts'
import { sendPayslip } from '../payroll/send.ts'
import { sweepRequests } from '../paystack/checks.ts'
import type { PaymentSettings, PaystackDeps } from '../paystack/context.ts'
import { processEvent, RetryLater } from '../paystack/events.ts'
import { syncSettlements } from '../paystack/settlements.ts'
import { type EmailMessage, type EmailProvider, mayHaveGone } from '../providers/email.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import type { StorageProvider } from '../providers/storage.ts'
import { alertLateChecks } from '../room-checks/late.ts'
import { purgeUnconfirmedUploads } from '../tenancy/logo.ts'
import { releaseDueTransferHolds } from '../transfer-holds/release.ts'

// A hotel's email keeps its name and own address through the queue (decision 0049); older jobs
// without them still parse.
const emailSchema = z.object({
  to: z.string(),
  subject: z.string(),
  text: z.string(),
  fromName: z.string().optional(),
  fromLocalPart: z.string().optional(),
  fromAddress: z.string().optional(),
  replyTo: z.string().optional(),
  // Branded emails (decision 0049): the HTML and the logo to attach, by id. Older jobs have none.
  html: z.string().optional(),
  logo: z
    .discriminatedUnion('kind', [
      z.object({ kind: z.literal('vento') }),
      z.object({ kind: z.literal('upload'), organizationId: z.uuid(), uploadId: z.uuid() }),
    ])
    .optional(),
})

// The job's data as a message, leaving out the sender fields it doesn't carry.
export function queuedEmail(data: unknown): EmailMessage {
  const { fromName, fromLocalPart, fromAddress, replyTo, html, logo, ...message } =
    emailSchema.parse(data)
  return {
    ...message,
    ...(html ? { html } : {}),
    ...(logo ? { logo } : {}),
    ...(fromName ? { fromName } : {}),
    ...(fromLocalPart ? { fromLocalPart } : {}),
    ...(fromAddress ? { fromAddress } : {}),
    ...(replyTo ? { replyTo } : {}),
  }
}

export const JOB_DATA = {
  'email.send': emailSchema,
  'system.heartbeat': z.object({}),
  'storage.purgeUnconfirmed': z.object({}),
  'approvals.expire': z.object({}),
  // Brick 11b: one stored Paystack event; the server's checks and expiries; settlements daily.
  'paystack.event': z.object({ eventId: z.uuid() }),
  'paystack.requests.check': z.object({}),
  'paystack.settlements.sync': z.object({}),
  // Brick 13: one night audit run (posting, then the roll); the pre-go-live business date.
  'night_audit.run': z.object({ runId: z.uuid() }),
  'night_audit.followCalendar': z.object({}),
  // Brick 16: the owner's daily report for one day close, emailed once.
  'owner_report.send': z.object({ dayCloseId: z.uuid() }),
  'owner_report.sweep': z.object({}),
  // Stage 2 brick 8: tells supervisors and GMs about a floor's room check not done in time.
  'room_checks.late': z.object({}),
  // Stage 4 brick 3: guest messages. Send works the due rows (a nudge after a booking commits);
  // the tick finds the scheduled ones and sends every minute; purge blanks texts after 12 months.
  'guest_messages.send': z.object({}),
  'guest_messages.tick': z.object({}),
  'guest_messages.purge': z.object({}),
  // Stage 4 brick 4: one hotel's ARI push to its channel manager, debounced per hotel (a NOTIFY
  // from the changing transaction, or a nudge from Channels); the minute tick catches anything
  // missed and failed pushes due again; purge trims the sync log after 90 days.
  'channels.push': z.object({ propertyId: z.uuid() }),
  // Stage 4 brick 5: one hotel's bookings from channels: pull the revisions waiting at Channex,
  // store them raw, work the due ones in order (each keeps its own retries at 1, 5 and 15
  // minutes) and acknowledge them. Queued by Channex's webhook and by the tick (every 5 minutes).
  'channels.ingest': z.object({ propertyId: z.uuid() }),
  'channels.tick': z.object({}),
  'channels.purge': z.object({}),
  // Stage 4 brick 6: guest inbox chats past 12 months since their last message, deleted (NDPA).
  'inbox.retention': z.object({}),
  // Stage 4 brick 7: a new Instagram chat's name and @username from Meta's profile call, kept out
  // of the webhook's request.
  'inbox.instagram_profile': z.object({ conversationId: z.uuid() }),
  // Stage 4 brick 8: the booking assistant's turn in one chat, debounced per chat after a guest's
  // message.
  'assistant.reply': z.object({ conversationId: z.uuid() }),
  // D50: chats whose guest message waited past the hotel's time with no answer, handed to the team.
  'assistant.no_reply': z.object({}),
  // Stage 5 brick 2: one hotel's closed business date into its company's ledger, queued after the
  // roll commits (one per hotel and date); and the backfill of every closed date not yet posted,
  // for a group (finance switched on) or one company (a month reopened).
  'ledger.post-day': z.object({
    organizationId: z.uuid(),
    propertyId: z.uuid(),
    businessDate: z.iso.date(),
  }),
  'ledger.backfill': z.object({ organizationId: z.uuid(), entityId: z.uuid().optional() }),
  // Stage 5 brick 4: statements and reminders. Daily at 08:00 Lagos the due letters are queued as
  // log rows; each row is then one send job (the PDF rendered, emailed through Resend).
  'city-ledger.reminders': z.object({}),
  'city-ledger.send-message': z.object({ messageId: z.uuid() }),
  // Stage 5 brick 13: one payslip email (a payslip_emails row).
  'payroll.send-payslip': z.object({ emailId: z.uuid() }),
  // Decision 0055: bookings held for a transfer past their time, released every minute.
  'transfer_holds.release': z.object({}),
} as const

export type JobName = keyof typeof JOB_DATA
export type JobData<N extends JobName> = z.infer<(typeof JOB_DATA)[N]>

export interface JobQueue {
  send<N extends JobName>(name: N, data: JobData<N>): Promise<void>
}

// Retries back off from 10 seconds. Email bodies carry sign-in links, so finished email jobs are
// deleted after an hour rather than kept for the default 7 days.
const QUEUES: Record<JobName, Parameters<PgBoss['createQueue']>[1]> = {
  'email.send': {
    retryLimit: 6,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: 60,
    deleteAfterSeconds: 60 * 60,
  },
  'system.heartbeat': { retryLimit: 0, expireInSeconds: 30, deleteAfterSeconds: 60 * 60 },
  // Once a day; a missed run just leaves the files for the next one.
  'storage.purgeUnconfirmed': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Every minute; a missed run changes nothing people see (reads compare the time themselves).
  'approvals.expire': { retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 60 * 60 },
  // A missed minute is caught by the next: never retried, so two passes never pile up.
  'transfer_holds.release': { retryLimit: 0, expireInSeconds: 5 * 60, deleteAfterSeconds: 60 * 60 },
  // Retried with backoff for about 15 minutes (Verify not successful yet, an out-of-order event,
  // Paystack's 5xx); the server's checks carry on regardless.
  'paystack.event': {
    retryLimit: 6,
    retryDelay: 15,
    retryBackoff: true,
    expireInSeconds: 60,
    deleteAfterSeconds: 24 * 60 * 60,
  },
  'paystack.requests.check': { retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 60 * 60 },
  'paystack.settlements.sync': {
    retryLimit: 3,
    retryDelay: 300,
    retryBackoff: true,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Retried 3 times from 10 seconds (10, 30, 90 with backoff); then the run is interrupted and a
  // person resumes it. Idempotent: each pass posts only what's missing.
  'night_audit.run': {
    retryLimit: 3,
    retryDelay: 10,
    retryBackoff: true,
    expireInSeconds: 10 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  'night_audit.followCalendar': { retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 60 * 60 },
  // Retried 3 times from 30 seconds; idempotent (sends nothing once `owner_report.sent` exists).
  'owner_report.send': {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 5 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Every 15 minutes: queues a report for any recent close that has none recorded.
  'owner_report.sweep': { retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 60 * 60 },
  // Every 5 minutes; a missed run is caught by the next one (one alert per floor and check time).
  'room_checks.late': { retryLimit: 0, expireInSeconds: 60, deleteAfterSeconds: 60 * 60 },
  // Not retried: each row keeps its own attempts and backoff, and the next tick picks it up.
  'guest_messages.send': { retryLimit: 0, expireInSeconds: 5 * 60, deleteAfterSeconds: 60 * 60 },
  'guest_messages.tick': { retryLimit: 0, expireInSeconds: 5 * 60, deleteAfterSeconds: 60 * 60 },
  'guest_messages.purge': {
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Not retried by pg-boss: each push row keeps its own attempts and schedule (1, 5, 15, 60
  // minutes, then hourly for 24 hours) and the tick sends it again when due. A full resync can
  // wait on Channex's per-minute limit, hence the long expiry.
  'channels.push': { retryLimit: 0, expireInSeconds: 15 * 60, deleteAfterSeconds: 60 * 60 },
  'channels.ingest': { retryLimit: 0, expireInSeconds: 10 * 60, deleteAfterSeconds: 60 * 60 },
  'channels.tick': { retryLimit: 0, expireInSeconds: 5 * 60, deleteAfterSeconds: 60 * 60 },
  'channels.purge': {
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  'inbox.retention': {
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 15 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // A guest's profile that Meta still won't give after three tries stays "Instagram guest".
  'inbox.instagram_profile': {
    retryLimit: 3,
    retryDelay: 60,
    expireInSeconds: 5 * 60,
    deleteAfterSeconds: 24 * 60 * 60,
  },
  // A minute's check (D50). A failed run is tried again twice, 5 then 10 seconds later, so one
  // database hiccup doesn't leave guests waiting; each chat is handed over at most once anyway.
  'assistant.no_reply': {
    retryLimit: 2,
    retryDelay: 5,
    retryBackoff: true,
    expireInSeconds: 60,
    deleteAfterSeconds: 60 * 60,
  },
  // Never retried: a guest never gets a late duplicate; a failure hands the chat over instead.
  // The model has 30 seconds; the job expires a little after.
  'assistant.reply': {
    policy: 'short',
    retryLimit: 0,
    expireInSeconds: 60,
    deleteAfterSeconds: 60 * 60,
  },
  // Retried 5 times from 30 seconds with backoff; idempotent per hotel and date (one journal). A
  // date still not posted is caught up by the hotel's next night or a backfill. `stately`: pg-boss
  // dedupes a singleton key only under a policy (12.x: a standard queue ignores it), so a second
  // queueing for a hotel and date while one waits or runs is dropped.
  'ledger.post-day': {
    policy: 'stately',
    retryLimit: 5,
    retryDelay: 30,
    retryBackoff: true,
    expireInSeconds: 10 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  'ledger.backfill': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 30 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Idempotent: the rows' unique keys queue nothing twice. A failed run is retried in the hour.
  'city-ledger.reminders': {
    retryLimit: 3,
    retryDelay: 300,
    expireInSeconds: 30 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // Retried 3 times with backoff on a 5xx or network error; the last try fails the row. Resend's
  // idempotency key (the row's id) makes a retry after a crash send nothing twice.
  'city-ledger.send-message': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 5 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
  // The same for payslips: the row's id is Resend's idempotency key.
  'payroll.send-payslip': {
    retryLimit: 3,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 5 * 60,
    deleteAfterSeconds: 7 * 24 * 60 * 60,
  },
}

const HEARTBEAT_EVERY = '* * * * *'
// Channex webhooks for one hotel within this many seconds queue one pull.
const INGEST_SINGLETON_SECONDS = 10
const EXPIRE_APPROVALS_EVERY = '* * * * *'
// Decision 0055: a hold past its time is released within a minute.
const TRANSFER_HOLDS_EVERY = '* * * * *'
// 03:30 UTC (04:30 in Lagos), clear of the night audit window.
const PURGE_UPLOADS_AT = '30 3 * * *'
// The heartbeat runs every minute; three missed means the workers aren't running.
const HEARTBEAT_STALE_MS = 3 * 60 * 1000
const PAYSTACK_CHECK_EVERY = '* * * * *'
// 05:00 UTC, 06:00 in Lagos.
const PAYSTACK_SETTLEMENTS_AT = '0 5 * * *'
// Hotels not yet live follow the calendar at 06:00 local time (decision 0036).
const FOLLOW_CALENDAR_EVERY = '*/15 * * * *'
// Brick 16: a report the night audit couldn't queue still goes out.
const OWNER_REPORT_SWEEP_EVERY = '*/15 * * * *'
// Stage 2 brick 8: a check is late 30 minutes after its time; told within 5 minutes of that.
const ROOM_CHECKS_LATE_EVERY = '*/5 * * * *'
// D50: unanswered guest messages checked every minute (hotels set their wait in whole minutes).
const ASSISTANT_NO_REPLY_EVERY = '* * * * *'
// Stage 4 brick 3: due messages every minute; the NDPA clean-up at 03:45 UTC.
const GUEST_MESSAGES_EVERY = '* * * * *'
const GUEST_MESSAGES_PURGE_AT = '45 3 * * *'
// Stage 4 brick 4: the backstop for pushes every minute; the sync log trimmed at 04:00 UTC.
const CHANNELS_TICK_EVERY = '* * * * *'
const CHANNELS_PURGE_AT = '0 4 * * *'
// Stage 4 brick 6: 02:00 UTC is 03:00 in Lagos.
const INBOX_RETENTION_AT = '0 2 * * *'
// Stage 5 brick 4: 08:00 in the hotels' time zone (spec: Africa/Lagos).
const CITY_LEDGER_REMINDERS_AT = '0 8 * * *'
const CITY_LEDGER_REMINDERS_TZ = 'Africa/Lagos'

export type Jobs = {
  queue: JobQueue
  // Whether jobs are being worked: a heartbeat finished recently.
  healthy: () => { ok: true; detail: string } | { ok: false; error: string }
  stop: () => Promise<void>
}

export async function startJobs(options: {
  databaseUrl: string
  email: EmailProvider
  // For the daily clean-up of uploads that were never confirmed.
  db?: Database
  storage?: StorageProvider | undefined
  // For the daily clean-up of ID photos uploaded but never named by a check-in.
  privateStorage?: StorageProvider | undefined
  // Paystack's settings (brick 11b): its event, check and settlement jobs run when given.
  payments?: Omit<PaymentSettings, 'queue'> | undefined
  webOrigin?: string
  // VENTO_ALL_FEATURES: who gets the owner's report reads the modules as the API does.
  allFeatures?: boolean
  // Guest messages' providers (Stage 4 brick 3): their jobs run when given.
  messages?: MessagingSettings | undefined
  // The channel managers (Stage 4 brick 4): ARI pushes run when given.
  channels?: ChannelSettings | undefined
  // A separate schema lets tests run their own pg-boss without touching anyone else's.
  schema?: string
}): Promise<Jobs> {
  const boss = new PgBoss({
    connectionString: options.databaseUrl,
    schema: options.schema ?? 'pgboss',
    application_name: 'vento-hotels-jobs',
  })
  boss.on('error', (error) => reportError(error, 'jobs'))
  await boss.start()
  for (const [name, queueOptions] of Object.entries(QUEUES)) {
    await boss.createQueue(name, queueOptions)
  }

  let lastBeat = 0
  const started = Date.now()

  await boss.work<EmailMessage>(
    'email.send',
    // Short polling: someone is waiting for their confirmation link.
    { pollingIntervalSeconds: 0.5 },
    async ([job]) => {
      if (!job) return
      await deliverEmailJob(options.email, queuedEmail(job.data), job.id)
    },
  )
  await boss.work('system.heartbeat', async () => {
    lastBeat = Date.now()
  })
  await boss.schedule('system.heartbeat', HEARTBEAT_EVERY)
  const { db, storage, privateStorage } = options
  if (db) {
    await boss.work('approvals.expire', async () => {
      const expired = await expireApprovals(db)
      if (expired > 0) logger.info({ expired }, 'Approvals expired')
    })
    await boss.schedule('approvals.expire', EXPIRE_APPROVALS_EVERY)
    // Decision 0055: needs no Paystack, so it runs on every server with a database.
    await boss.work('transfer_holds.release', async () => {
      const done = await releaseDueTransferHolds(db)
      if (done.released) logger.info(done, 'Unpaid transfer bookings released')
      // Decision 0056: rooms reserved free past their cut-off.
      const free = await releaseFreeHolds(db)
      if (free.released) logger.info(free, 'Free reservations past their cut-off released')
    })
    await boss.schedule('transfer_holds.release', TRANSFER_HOLDS_EVERY)
  }
  if (db && storage) {
    await boss.work('storage.purgeUnconfirmed', async () => {
      await purgeUnconfirmedUploads(db, storage)
      if (privateStorage) await purgePendingIdDocuments(db, privateStorage)
      // Statement files after the 24-hour undo window (brick 11).
      await purgeImportFiles(db, privateStorage)
    })
    await boss.schedule('storage.purgeUnconfirmed', PURGE_UPLOADS_AT)
  }

  const queue: JobQueue = {
    async send(name, data) {
      const parsed = JOB_DATA[name].parse(data)
      // A hotel's pushes are debounced: a burst of changes becomes one push a few seconds later.
      const id =
        name === 'assistant.reply'
          ? // One waiting turn per chat (the queue's short policy), started a few seconds later:
            // the guest's quick messages get one answer. A message after the turn started queues
            // the next one, and the turn under way sends nothing (reply.ts).
            await boss.send(name, parsed, {
              singletonKey: (parsed as JobData<'assistant.reply'>).conversationId,
              startAfter: ASSISTANT_RULES.debounceSeconds,
            })
          : name === 'channels.push'
            ? await boss.sendDebounced(
                name,
                parsed,
                null,
                CHANNEL_DEBOUNCE_SECONDS,
                (parsed as JobData<'channels.push'>).propertyId,
              )
            : name === 'channels.ingest'
              ? // One pull per hotel at a time: a burst of webhooks within 10 seconds is one pull.
                await boss.send(name, parsed, {
                  singletonKey: (parsed as JobData<'channels.ingest'>).propertyId,
                  singletonSeconds: INGEST_SINGLETON_SECONDS,
                })
              : name === 'ledger.post-day'
                ? // One job per hotel and date: a second queueing while it waits is the same job.
                  await boss.send(name, parsed, {
                    singletonKey: `${(parsed as JobData<'ledger.post-day'>).propertyId}:${(parsed as JobData<'ledger.post-day'>).businessDate}`,
                  })
                : await boss.send(name, parsed)
      // A debounced push already waiting for this hotel takes these changes too; a pull already
      // queued for the hotel takes these revisions too; an assistant turn waiting for the chat
      // answers this message too.
      if (
        !id &&
        (name === 'channels.push' ||
          name === 'channels.ingest' ||
          name === 'assistant.reply' ||
          name === 'ledger.post-day')
      ) {
        return
      }
      if (!id) throw new Error(`The ${name} job was not queued`)
    },
  }
  if (db) {
    const deps = {
      db,
      queue,
      email: options.email,
      allFeatures: options.allFeatures ?? false,
      webOrigin: options.webOrigin,
    }
    await boss.work(
      'night_audit.run',
      { pollingIntervalSeconds: 1, includeMetadata: true },
      async ([job]) => {
        if (!job) return
        const { runId } = JOB_DATA['night_audit.run'].parse(job.data)
        // The run is interrupted only when pg-boss won't try again.
        await runNightAudit(deps, runId, { final: job.retryCount >= job.retryLimit })
      },
    )
    await boss.work('night_audit.followCalendar', async () => {
      const moved = await followCalendar(db)
      if (moved) logger.info({ moved }, 'Business dates followed the calendar')
    })
    await boss.schedule('night_audit.followCalendar', FOLLOW_CALENDAR_EVERY)
    const reportDeps = {
      db,
      email: new QueuedEmailProvider(queue),
      webOrigin: options.webOrigin ?? '',
      allFeatures: options.allFeatures ?? false,
    }
    await boss.work('owner_report.send', async ([job]) => {
      if (!job) return
      const { dayCloseId } = JOB_DATA['owner_report.send'].parse(job.data)
      await sendOwnerReport(reportDeps, dayCloseId)
    })
    await boss.work('owner_report.sweep', async () => {
      for (const dayCloseId of await unsentCloses(db)) {
        await queue.send('owner_report.send', { dayCloseId })
      }
    })
    await boss.schedule('owner_report.sweep', OWNER_REPORT_SWEEP_EVERY)
    await boss.work('room_checks.late', async () => {
      const sent = await alertLateChecks(db)
      if (sent > 0) logger.info({ sent }, 'Late room checks alerted')
    })
    await boss.schedule('room_checks.late', ROOM_CHECKS_LATE_EVERY)
    const ledger = { allFeatures: options.allFeatures ?? false }
    await boss.work('ledger.post-day', async ([job]) => {
      if (!job) return
      const day = JOB_DATA['ledger.post-day'].parse(job.data)
      await postDayJob(db, day, ledger)
    })
    await boss.work('ledger.backfill', async ([job]) => {
      if (!job) return
      const scope = JOB_DATA['ledger.backfill'].parse(job.data)
      const done = await backfillLedger(db, scope, ledger)
      if (done.posted || done.blocked) {
        logger.info({ posted: done.posted, blocked: done.blocked }, 'Ledger backfilled')
      }
    })
    // Stage 5 brick 4: the raw provider (never the email queue: its jobs carry no attachments).
    const letters = { db, email: options.email }
    await boss.work('city-ledger.reminders', async () => {
      const now = new Date()
      const queued = await queueDueLetters(db, { now, allFeatures: options.allFeatures ?? false })
      // Rows whose send job was lost (a worker died between the insert and the queueing).
      const lost = await stillQueued(db, new Date(now.getTime() - 30 * 60_000))
      for (const messageId of new Set([...queued, ...lost])) {
        await queue.send('city-ledger.send-message', { messageId })
      }
      if (queued.length) logger.info({ queued: queued.length }, 'Statements and reminders queued')
    })
    await boss.schedule(
      'city-ledger.reminders',
      CITY_LEDGER_REMINDERS_AT,
      {},
      {
        tz: CITY_LEDGER_REMINDERS_TZ,
      },
    )
    await boss.work('city-ledger.send-message', { includeMetadata: true }, async ([job]) => {
      if (!job) return
      const { messageId } = JOB_DATA['city-ledger.send-message'].parse(job.data)
      await sendCityLedgerMessage(letters, messageId, { final: job.retryCount >= job.retryLimit })
    })
    await boss.work('payroll.send-payslip', { includeMetadata: true }, async ([job]) => {
      if (!job) return
      const { emailId } = JOB_DATA['payroll.send-payslip'].parse(job.data)
      await sendPayslip(letters, emailId, { final: job.retryCount >= job.retryLimit })
    })
  }
  if (db && options.messages) {
    const deps = { db, messages: options.messages }
    await boss.work('guest_messages.send', { pollingIntervalSeconds: 0.5 }, async () => {
      await sendDue(deps)
    })
    await boss.work('guest_messages.tick', async () => {
      const queued = await scheduleDue(db)
      if (queued) logger.info({ queued }, 'Guest messages queued')
      await sendDue(deps)
    })
    await boss.schedule('guest_messages.tick', GUEST_MESSAGES_EVERY)
    await boss.work('guest_messages.purge', async () => {
      const redacted = await redactOld(db)
      if (redacted) logger.info({ redacted }, 'Old guest message texts deleted')
    })
    await boss.schedule('guest_messages.purge', GUEST_MESSAGES_PURGE_AT)
    await boss.work('inbox.retention', async () => {
      await deleteOldConversations(db)
    })
    await boss.schedule('inbox.retention', INBOX_RETENTION_AT)
    await boss.work('inbox.instagram_profile', async ([job]) => {
      if (!job) return
      const { conversationId } = JOB_DATA['inbox.instagram_profile'].parse(job.data)
      await fetchInstagramProfile(deps, conversationId)
    })
    await boss.work('assistant.reply', { pollingIntervalSeconds: 1 }, async ([job]) => {
      if (!job) return
      const { conversationId } = JOB_DATA['assistant.reply'].parse(job.data)
      await replyToChat({ db, messages: deps.messages, queue }, conversationId)
    })
    await boss.work('assistant.no_reply', async () => {
      const handed = await handOverUnanswered(db, { allFeatures: deps.messages.allFeatures })
      if (handed > 0) logger.info({ handed }, 'Unanswered chats handed to the team')
    })
    await boss.schedule('assistant.no_reply', ASSISTANT_NO_REPLY_EVERY)
  }
  let listener: { stop: () => Promise<void> } | undefined
  if (db && options.channels) {
    const deps = { db, channels: options.channels, queue }
    await boss.work('channels.push', { pollingIntervalSeconds: 1 }, async ([job]) => {
      if (!job) return
      const { propertyId } = JOB_DATA['channels.push'].parse(job.data)
      await runPushJob(deps, propertyId, async (hotel, afterSeconds) => {
        await boss.send('channels.push', { propertyId: hotel }, { startAfter: afterSeconds })
      })
    })
    await boss.work('channels.ingest', { pollingIntervalSeconds: 1 }, async ([job]) => {
      if (!job) return
      const { propertyId } = JOB_DATA['channels.ingest'].parse(job.data)
      await pullHotel(deps, propertyId)
    })
    await boss.work('channels.tick', async () => {
      for (const propertyId of await hotelsToPush(deps)) {
        await queue.send('channels.push', { propertyId })
      }
      for (const propertyId of await hotelsToPull(deps)) {
        await queue.send('channels.ingest', { propertyId })
      }
    })
    await boss.schedule('channels.tick', CHANNELS_TICK_EVERY)
    await boss.work('channels.purge', async () => {
      const removed = await purgeOldPushes(deps)
      if (removed) logger.info({ removed }, 'Old channel pushes removed')
      const cleared = await purgeOldGuestDetails(deps.db)
      if (cleared) logger.info({ cleared }, 'Guest details removed from old channel bookings')
    })
    await boss.schedule('channels.purge', CHANNELS_PURGE_AT)
    listener = listenForChanges(options.databaseUrl, queue)
  }
  if (db && options.payments) {
    const deps: PaystackDeps = {
      db,
      email: options.email,
      webOrigin: options.webOrigin ?? '',
      payments: { ...options.payments, queue },
    }
    await boss.work('paystack.event', { pollingIntervalSeconds: 0.5 }, async ([job]) => {
      if (!job) return
      const { eventId } = JOB_DATA['paystack.event'].parse(job.data)
      try {
        await processEvent(deps, eventId)
      } catch (error) {
        if (!(error instanceof RetryLater)) reportError(error, 'paystack.event')
        throw error
      }
    })
    await boss.work('paystack.requests.check', async () => {
      const done = await sweepRequests(deps)
      if (done.recorded || done.expired) logger.info(done, 'Paystack requests checked')
      // The booking site's unpaid holds, after the checks that may have paid them (Stage 4 brick 2).
      const site = await releaseUnpaidHolds(deps)
      if (site.released) logger.info(site, 'Unpaid site bookings released')
    })
    await boss.schedule('paystack.requests.check', PAYSTACK_CHECK_EVERY)
    await boss.work('paystack.settlements.sync', async () => {
      await syncSettlements(deps)
    })
    await boss.schedule('paystack.settlements.sync', PAYSTACK_SETTLEMENTS_AT)
  }

  return {
    queue,
    healthy: () => {
      const since = Date.now() - (lastBeat || started)
      return since < HEARTBEAT_STALE_MS
        ? { ok: true as const, detail: lastBeat ? 'heartbeat on time' : 'starting' }
        : { ok: false as const, error: `no heartbeat for ${Math.round(since / 60_000)} minutes` }
    },
    stop: async () => {
      await listener?.stop()
      await boss.stop({ graceful: true, timeout: 10_000 })
    },
  }
}

// The transactions that change availability, rates or restrictions NOTIFY on commit (see
// channels/changes.ts); this turns each into a debounced push for that hotel. LISTEN needs a direct
// connection (a transaction-pooling pooler drops it). If the connection drops it reconnects with
// backoff, and the minute tick finds anything said meanwhile.
function listenForChanges(databaseUrl: string, queue: JobQueue): { stop: () => Promise<void> } {
  let client: pg.Client | undefined
  let stopped = false
  let wait = 1_000
  let timer: NodeJS.Timeout | undefined

  const again = (why: string) => {
    if (stopped || timer) return
    logger.warn({ retryInMs: wait, why }, 'Channel change listener lost; reconnecting')
    const old = client
    client = undefined
    void old?.end().catch(() => undefined)
    timer = setTimeout(() => {
      timer = undefined
      void connect()
    }, wait)
    wait = Math.min(wait * 2, 60_000)
  }

  const connect = async () => {
    const next = new pg.Client({
      connectionString: databaseUrl,
      application_name: 'vento-hotels-channels',
    })
    next.on('error', (error) => again(error.message))
    next.on('end', () => again('connection ended'))
    next.on('notification', (message) => {
      const propertyId = message.payload
      if (message.channel !== CHANNELS_NOTIFY || !propertyId) return
      queue
        .send('channels.push', { propertyId })
        .catch((error) => reportError(error, 'channels.push'))
    })
    client = next
    try {
      await next.connect()
      await next.query(`listen ${CHANNELS_NOTIFY}`)
      wait = 1_000
    } catch (error) {
      again(error instanceof Error ? error.message : 'could not connect')
    }
  }

  void connect()
  return {
    stop: async () => {
      stopped = true
      if (timer) clearTimeout(timer)
      const last = client
      client = undefined
      await last?.end().catch(() => undefined)
    },
  }
}

// Sends email through the queue, so a provider hiccup is retried instead of losing the email.
// One `email.send` job. A refusal (4xx) won't change on a retry, and with a provider that has no
// idempotency key (ZeptoMail, decision 0049) an unknown outcome may already have reached the
// person: both are logged once and the job ends. Anything else is thrown for pg-boss to retry.
// Never the recipient or the body in the log.
export async function deliverEmailJob(
  provider: EmailProvider,
  message: EmailMessage,
  jobId: string,
): Promise<void> {
  try {
    await provider.send(message)
  } catch (error) {
    if (error instanceof ProviderRejected) {
      // Not the provider's words: they can quote the address.
      logger.warn({ job: jobId }, 'Email refused by the provider; not retried')
      return
    }
    if (mayHaveGone(error, provider)) {
      logger.warn({ job: jobId }, 'Email may have been sent; not retried')
      return
    }
    logger.warn({ job: jobId }, 'Email not sent; it will be retried')
    throw error
  }
}

export class QueuedEmailProvider implements EmailProvider {
  readonly queue: JobQueue

  constructor(queue: JobQueue) {
    this.queue = queue
  }

  send(message: EmailMessage): Promise<void> {
    // The job carries text only; a PDF goes through the city ledger's own send job (Stage 5 brick 4).
    if (message.attachments?.length || message.inlineImages?.length) {
      return Promise.reject(new Error('Attachments are not sent through the email queue'))
    }
    return this.queue.send('email.send', message)
  }
}

// One job from a command line (no workers here): `pnpm features on <group> finance` queues the
// ledger's backfill for the API's workers to run (Stage 5 brick 2).
export async function sendJobOnce<N extends JobName>(
  databaseUrl: string,
  name: N,
  data: JobData<N>,
): Promise<void> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    schema: 'pgboss',
    application_name: 'vento-hotels-cli',
    supervise: false,
    schedule: false,
  })
  boss.on('error', (error) => reportError(error, 'jobs.cli'))
  await boss.start()
  try {
    await boss.createQueue(name, QUEUES[name])
    await boss.send(name, JOB_DATA[name].parse(data))
  } finally {
    await boss.stop({ graceful: false })
  }
}
