// What every Ask Vento tool is given: the request's database and access (the organization and the
// member's hotels come from the sign-in), the hotels that person can see and the one in view.
import type { AskVentoLink } from '@vento/shared'
import type { Database } from '../db/client.ts'
import type { Hotel } from '../finance/context.ts'
import type { Access } from '../tenancy/access.ts'
import type { SupportContact } from './help/about.ts'

export type ToolContext = {
  // The whole-hotel tools call page services that take the full database (reads only).
  db: Database
  access: Access
  visible: Hotel[]
  inView: Hotel | null
  today: string
  // Vento's own support contact, from the server's settings (brick 1g); unset in most tests.
  support?: SupportContact | undefined
}

// What the model reads, and the pages that show it (kept by Vento for the answer's buttons; the
// model never sees or writes them).
// empty: nothing to show, so as an added part of another tool (withParts) its links are dropped.
export type ToolOutput = {
  output: unknown
  links: AskVentoLink[]
  isError?: boolean
  empty?: boolean
}
