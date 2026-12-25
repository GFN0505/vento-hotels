// `pnpm db:seed`: loads the demo group (docs/journeys/README.md) into the local database.
// Never in production. Sign in as any person with DEMO_PASSWORD (default in .env.example).
// Browser tests load their own copy with DEMO_SLUG and DEMO_EMAIL_DOMAIN, so they never collide.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { FEATURE_KEYS, roleLabel } from '@vento/shared'
import { createDatabase } from '../db/client.ts'
import { switchFeature } from '../features/switches.ts'
import { S3StorageProvider } from '../providers/storage.ts'
import { seedDemo } from './demo.ts'
import { DEMO_TOTP_SECRET, demoTotpUri, seedStaff } from './staff.ts'
import {
  fixtureName,
  paystackFixtureName,
  paystackSettlementCsv,
  zenithStatementXlsx,
} from './statements.ts'

async function main() {
  // Staging servers run production builds and may load the demo; production never does.
  const deployEnv = process.env.DEPLOY_ENV ?? 'local'
  if (
    deployEnv === 'production' ||
    (process.env.NODE_ENV === 'production' && deployEnv !== 'staging')
  ) {
    throw new Error('The demo seed never runs in production')
  }
  const url = process.env.DATABASE_URL
  if (!url)
    throw new Error('DATABASE_URL is not set. Copy .env.example to .env, then run pnpm db:up.')
  const password = process.env.DEMO_PASSWORD
  if (!password) throw new Error('DEMO_PASSWORD is not set. Copy it from .env.example into .env.')
  const { db, close } = createDatabase(url, { max: 1 })
  try {
    const storage = await demoStorage()
    const privateStorage = await demoStorage({ private: true })
    const result = await seedDemo(db, {
      password,
      storage,
      privateStorage,
      ...(process.env.DEMO_SLUG ? { slug: process.env.DEMO_SLUG } : {}),
      ...(process.env.DEMO_EMAIL_DOMAIN ? { emailDomain: process.env.DEMO_EMAIL_DOMAIN } : {}),
      // Browser tests leave Analytics' history out unless they need it (DEMO_ANALYTICS_HISTORY=false).
      analyticsHistory: process.env.DEMO_ANALYTICS_HISTORY !== 'false',
      // Browser tests' groups (DEMO_SLUG) get Ask Vento history only with DEMO_ASK_VENTO_HISTORY=true.
      ...(process.env.DEMO_ASK_VENTO_HISTORY === 'true' ? { askVentoHistory: true } : {}),
    })
    // The development demo gets every module and add-on switched on, so the Vento admin shows them
    // on and switching one off there really takes it away (decision 0050). Only on a fresh load:
    // a group seeded before keeps whatever the admin has switched since. Browser tests' groups
    // (DEMO_SLUG) and the seed's own tests are left as they were.
    if (result.status === 'seeded' && !process.env.DEMO_SLUG) {
      for (const feature of FEATURE_KEYS) {
        await switchFeature(db, result.organizationId, {
          feature,
          to: 'on',
          reason: 'Demo: every module on for the walkthroughs',
        })
      }
    }
    // The Vento admin's demo staff member (decision 0050): added even to a database seeded before.
    const authSecret = process.env.BETTER_AUTH_SECRET
    if (authSecret && !process.env.DEMO_SLUG) {
      const staff = await seedStaff(db, { password, authSecret })
      console.log(
        staff.status === 'created'
          ? process.env.ADMIN_SKIP_TWO_STEP === 'true'
            ? `✓ Vento admin (http://localhost:5181): ${staff.email} with DEMO_PASSWORD (no two-step code on this machine: ADMIN_SKIP_TWO_STEP)
`
            : `✓ Vento admin (http://localhost:5181): ${staff.email} with DEMO_PASSWORD; two-step code from an authenticator app set up with the key ${DEMO_TOTP_SECRET}
  (or open ${demoTotpUri()})
`
          : `✓ Vento admin: ${staff.email} is already there.
`,
      )
    }
    if (result.status === 'exists') {
      console.log(
        '✓ Kora Hotels Group is already loaded. To start over: pnpm db:reset && pnpm db:migrate && pnpm db:seed',
      )
      return
    }
    console.log(
      `✓ Loaded Kora Hotels Group: 3 companies, 4 hotels, 382 rooms, ${result.people.length} people, 8 devices, 1 invite${storage ? '' : ' (no logo: storage settings missing or unreachable)'}\n`,
    )
    console.log(`  Sign in at http://localhost:5180 with any email below and DEMO_PASSWORD.\n`)
    for (const person of result.people) {
      console.log(
        `  ${person.name.padEnd(15)} ${roleLabel(person.role).padEnd(24)} ${person.email.padEnd(22)} PIN ${person.pin}`,
      )
    }
    const fixture = writeStatementFixture(result.businessDate)
    if (result.tryToday.length) {
      console.log('\n  To try at Kora Victoria Island today:')
      for (const line of result.tryToday) console.log(`  · ${line}`)
    }
    console.log(`\n  The statement to upload on Cash › Matching: ${fixture}`)
    console.log(
      `  Paystack's settlement to upload after it: ${fixture.replace(/[^/]+$/, paystackFixtureName(result.businessDate))}`,
    )
  } finally {
    await close()
  }
}

// The placeholder logo needs storage. Without it (no S3_* settings, or RustFS not running) the
// demo loads without a logo rather than failing.
// The demo guests' placeholder ID photos go to the private bucket (decision 0031).
async function demoStorage(
  options: { private?: boolean } = {},
): Promise<S3StorageProvider | undefined> {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, S3_BUCKET } = process.env
  if (!S3_ENDPOINT || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY || !S3_BUCKET) return undefined
  const storage = new S3StorageProvider({
    endpoint: S3_ENDPOINT,
    region: S3_REGION ?? 'us-east-1',
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
    bucket: options.private ? (process.env.S3_PRIVATE_BUCKET ?? `${S3_BUCKET}-private`) : S3_BUCKET,
  })
  const local = (process.env.DEPLOY_ENV ?? 'local') === 'local'
  try {
    if (local) await storage.prepareLocalBucket(options.private ? { cors: false } : {})
    return storage
  } catch {
    return undefined
  }
}

// The D statement for the owner to upload (brick 11), dated from the seed's business date. Written
// beside the seed, git-ignored; the same bytes every time for the same date.
function writeStatementFixture(businessDate: string): string {
  const dir = fileURLToPath(new URL('./files/', import.meta.url))
  mkdirSync(dir, { recursive: true })
  const path = `${dir}${fixtureName(businessDate)}`
  const temporary = `${path}.${process.pid}.tmp`
  writeFileSync(temporary, zenithStatementXlsx(businessDate))
  renameSync(temporary, path)
  // Brick 11b: Paystack's settlement of D's demo Paystack payments, on D+1's statement.
  const paystack = `${dir}${paystackFixtureName(businessDate)}`
  writeFileSync(`${paystack}.${process.pid}.tmp`, paystackSettlementCsv(businessDate, '150000.00'))
  renameSync(`${paystack}.${process.pid}.tmp`, paystack)
  return path
}

main().catch((error: unknown) => {
  console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
