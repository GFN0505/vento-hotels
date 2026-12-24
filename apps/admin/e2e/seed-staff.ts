// Adds a Vento staff member to the test database for a browser test (run with node, like the hotel
// app's seed): node seed-staff.ts <email> [--no-two-step]
import { createDatabase } from '../../api/src/db/client.ts'
import { seedStaff } from '../../api/src/seed/staff.ts'

const [email, flag] = process.argv.slice(2)
const url = process.env.DATABASE_URL
const password = process.env.STAFF_PASSWORD
const authSecret = process.env.BETTER_AUTH_SECRET
if (!email || !url || !password || !authSecret) {
  throw new Error('Needs an email, DATABASE_URL, STAFF_PASSWORD and BETTER_AUTH_SECRET')
}
const { db, close } = createDatabase(url, { max: 1 })
try {
  await seedStaff(db, { email, password, authSecret, twoStep: flag !== '--no-two-step' })
} finally {
  await close()
}
