// `pnpm staff`: the Vento team's accounts from the command line (decision 0050).
//   pnpm staff invite --bootstrap --email seyi@vento.example --name "Seyi Bankole"
//   pnpm staff list
// --bootstrap works only while there is no active staff member; after that, invite from the admin
// app's Team page. Needs DATABASE_URL and ADMIN_ORIGIN (from .env, or set for the environment).
import { createDatabase } from '../db/client.ts'
import { bootstrapInvite, listStaff } from './staff.ts'

const USAGE = `Usage:
  pnpm staff invite --bootstrap --email <email> --name "<name>"
  pnpm staff list`

function option(args: string[], name: string): string {
  const at = args.indexOf(name)
  return at >= 0 ? (args[at + 1] ?? '') : ''
}

async function main(args: string[]) {
  const [command] = args
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  if (command !== 'invite' && command !== 'list') throw new Error(USAGE)
  const { db, close } = createDatabase(url, { max: 1 })
  try {
    if (command === 'list') {
      const staff = await listStaff(db)
      if (!staff.length)
        console.log('No Vento staff yet. Start with: pnpm staff invite --bootstrap')
      for (const person of staff) {
        console.log(
          `  ${person.name.padEnd(20)} ${person.email.padEnd(32)} ${person.twoStep ? 'two-step on' : 'two-step not set up yet'}`,
        )
      }
      return
    }
    if (!args.includes('--bootstrap')) {
      throw new Error(
        'Invite from the admin app’s Team page. Only the first staff member uses --bootstrap.',
      )
    }
    const email = option(args, '--email').trim().toLowerCase()
    const name = option(args, '--name').trim()
    if (!email.includes('@') || name.length < 2) throw new Error(USAGE)
    const origin = process.env.ADMIN_ORIGIN ?? 'http://localhost:5181'
    const link = await bootstrapInvite(db, origin, { email, name })
    console.log(
      `✓ ${name} is invited. Send them this link (valid for 48 hours, works once):\n  ${link}`,
    )
  } finally {
    await close()
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
