import { isNotFound, isViewEnded } from '@admin/lib/api'
import { forgetMe } from '@admin/lib/me'
import { createAdminRouter } from '@admin/router'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AppToaster } from '@/components/ui/toaster'
import './styles.css'

const queryClient: QueryClient = new QueryClient({
  // A guarded procedure answers NOT_FOUND once the session ends (30 minutes idle, removed): read
  // who is signed in again, and the pages' guard sends the person to sign in.
  queryCache: new QueryCache({
    onError: (error) => {
      if (isNotFound(error) && !isViewEnded(error)) {
        forgetMe(queryClient)
        void router.invalidate()
      }
    },
  }),
  defaultOptions: { queries: { staleTime: 15_000, retry: 0 } },
})
const router = createAdminRouter(queryClient)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element in index.html')
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <AppToaster />
    </QueryClientProvider>
  </StrictMode>,
)
