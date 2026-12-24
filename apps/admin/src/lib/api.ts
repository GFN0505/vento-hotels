// The admin's typed client (decision 0050): /admin-rpc on the admin's own origin, so its session
// cookie goes along. Types come from @vento/shared/admin, never the hotel contract.
import { createORPCClient, ORPCError } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import type { ContractRouterClient } from '@orpc/contract'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'
import type { AdminContract } from '@vento/shared/admin'

const link = new RPCLink({ url: () => `${window.location.origin}/admin-rpc` })

export const api: ContractRouterClient<AdminContract> = createORPCClient(link)
export const orpc = createTanstackQueryUtils(api)

export const CANT_REACH = "Couldn't reach Vento. Nothing was changed. Try again."

// What to tell the person: the server's own message, or that the request never arrived.
export function problemText(error: unknown): string {
  // Only our own answers (4xx with a message written for people) are shown as they are; a gateway
  // error or a validation dump becomes plain words.
  if (!(error instanceof ORPCError) || error.status >= 500) return CANT_REACH
  if (error.message === 'Input validation failed') return 'Check the details and try again.'
  return error.message
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ORPCError && error.code === 'NOT_FOUND'
}

export function isViewEnded(error: unknown): boolean {
  return (
    error instanceof ORPCError &&
    (error.data as { code?: string } | undefined)?.code === 'SUPPORT_VIEW_ENDED'
  )
}

// The server couldn't answer (down, restarting, unreachable), as opposed to saying no.
export function isServerTrouble(error: unknown): boolean {
  return !(error instanceof ORPCError) || error.status >= 500
}
