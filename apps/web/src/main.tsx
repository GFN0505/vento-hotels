import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRouter, RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { errorCode, errorData } from './lib/errors'
import { startErrorTracking } from './observability/errors'
import { markReachable, markUnreachable } from './offline/connection'
import { keepSaving, restore } from './offline/saved-data'
import { neverReached } from './offline/unreachable'
import { routeTree } from './routeTree.gen'
import './styles.css'

// Vento has suspended the group (decision 0052): every answer says so, so any one of them sends
// the person to the Account paused page.
function pausedCheck(error: unknown) {
  if (errorCode(error) !== 'GROUP_SUSPENDED' || window.location.pathname === '/paused') return
  const group = errorData(error).groupName
  void router.navigate({ to: '/paused', search: typeof group === 'string' ? { group } : {} })
}

const queryClient = new QueryClient({
  // Every answer from Vento proves it can be reached; a request that never got there proves not.
  queryCache: new QueryCache({
    onSuccess: markReachable,
    onError: (error) => {
      pausedCheck(error)
      return neverReached(error) ? markUnreachable() : markReachable()
    },
  }),
  mutationCache: new MutationCache({ onError: pausedCheck }),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      // Show the copy kept on this device while there's no connection, instead of waiting.
      networkMode: 'offlineFirst',
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  scrollRestoration: true,
  // A page still downloading shows a skeleton after a moment, not the previous page's content.
  defaultPendingMs: 150,
  defaultPendingMinMs: 0,
  defaultPendingComponent: PagePending,
})

function PagePending() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-4">
      <span className="h-5 w-32 animate-pulse rounded-sm bg-surface-2" />
      <span className="h-7 w-56 animate-pulse rounded-sm bg-surface-2" />
      <span className="h-48 animate-pulse rounded-lg bg-surface-2" />
    </div>
  )
}

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element in index.html')

window.addEventListener('load', () => {
  startErrorTracking()
  if (import.meta.env.PROD) {
    void import('./offline/register').then(({ registerServiceWorker }) => registerServiceWorker())
  }
})

// The data last seen goes into the cache before the first render, so pages open offline. Not a
// top-level await: that makes the bundler load every route up front.
void restore(queryClient).finally(() => {
  keepSaving(queryClient)
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
})
