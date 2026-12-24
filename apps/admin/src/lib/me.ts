import { api } from '@admin/lib/api'
import type { QueryClient } from '@tanstack/react-query'
import type { AdminMe } from '@vento/shared/admin'

export const meQuery = { queryKey: ['me'], queryFn: () => api.me(), staleTime: 60_000 }

export function loadMe(queryClient: QueryClient): Promise<AdminMe> {
  return queryClient.ensureQueryData(meQuery)
}

// After signing in, out or setting up two-step: drop the remembered answer so the route guards
// ask the server again (a stale "signed out" would bounce the person back to sign-in).
export function forgetMe(queryClient: QueryClient) {
  queryClient.removeQueries({ queryKey: meQuery.queryKey })
}
