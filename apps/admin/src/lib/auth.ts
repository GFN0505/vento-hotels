// Vento staff sign-in (decision 0050): the admin's own Better Auth instance at /api/admin-auth.
import { twoFactorClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({
  basePath: '/api/admin-auth',
  plugins: [twoFactorClient()],
})
