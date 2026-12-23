// What every Ask Vento tool is given: the request's database and access (the organization and the
// member's hotels come from the sign-in), the hotels that person can see and the one in view.
import type { AskVentoLink } from '@vento/shared'
import type { Hotel } from '../finance/context.ts'
import type { Reader } from '../folios/context.ts'
import type { Access } from '../tenancy/access.ts'

export type ToolContext = {
  db: Reader
  access: Access
  visible: Hotel[]
  inView: Hotel | null
  today: string
}

// What the model reads, and the pages that show it (kept by Vento for the answer's buttons; the
// model never sees or writes them).
export type ToolOutput = { output: unknown; links: AskVentoLink[]; isError?: boolean }
