// The admin's pages. Code-based routes: a handful of pages, no generator needed.

import { Shell } from '@admin/components/shell'
import { loadMe } from '@admin/lib/me'
import { ActivityPage } from '@admin/pages/activity'
import { AskVentoUsagePage, GroupAskVentoUsagePage } from '@admin/pages/ask-vento-usage'
import { GroupPage } from '@admin/pages/group'
import { GroupsPage } from '@admin/pages/groups'
import { JoinPage } from '@admin/pages/join'
import { NotFoundPage } from '@admin/pages/not-found'
import { ProblemsPage } from '@admin/pages/problems'
import { SignInPage } from '@admin/pages/sign-in'
import { SupportPage } from '@admin/pages/support'
import { TeamPage } from '@admin/pages/team'
import { TwoStepPage } from '@admin/pages/two-step'
import type { QueryClient } from '@tanstack/react-query'
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { usagePeriodSchema } from '@vento/shared/admin'
import { z } from 'zod'

type Context = { queryClient: QueryClient }

const root = createRootRouteWithContext<Context>()({
  component: Outlet,
  notFoundComponent: NotFoundPage,
})

const signIn = createRoute({
  getParentRoute: () => root,
  path: '/sign-in',
  validateSearch: z.object({ idle: z.boolean().optional() }),
  beforeLoad: async ({ context }) => {
    const me = await loadMe(context.queryClient)
    if (me.state === 'ready') throw redirect({ to: '/' })
    if (me.state === 'needs_two_step') throw redirect({ to: '/set-up-two-step' })
  },
  component: SignInPage,
})

const join = createRoute({ getParentRoute: () => root, path: '/join/$token', component: JoinPage })

const twoStep = createRoute({
  getParentRoute: () => root,
  path: '/set-up-two-step',
  beforeLoad: async ({ context }) => {
    const me = await loadMe(context.queryClient)
    if (me.state === 'signed_out') throw redirect({ to: '/sign-in' })
    if (me.state === 'ready') throw redirect({ to: '/' })
    return { me }
  },
  component: TwoStepPage,
})

// Every staff page: signed in, two-step on. Anything else goes to sign-in or the two-step set-up.
const staff = createRoute({
  getParentRoute: () => root,
  id: 'staff',
  beforeLoad: async ({ context }) => {
    const me = await loadMe(context.queryClient)
    if (me.state === 'signed_out') {
      throw redirect({ to: '/sign-in', search: me.idle ? { idle: true } : {} })
    }
    if (me.state === 'needs_two_step') throw redirect({ to: '/set-up-two-step' })
    return { me }
  },
  component: Shell,
})

const pageSearch = z.object({ page: z.number().int().min(1).optional() })

const groups = createRoute({
  getParentRoute: () => staff,
  path: '/',
  validateSearch: pageSearch.extend({ q: z.string().optional() }),
  component: GroupsPage,
})
const group = createRoute({
  getParentRoute: () => staff,
  path: '/groups/$groupId',
  component: GroupPage,
})
const usageSearch = pageSearch.extend({ period: usagePeriodSchema.optional() })
const askVentoUsage = createRoute({
  getParentRoute: () => staff,
  path: '/ask-vento',
  validateSearch: usageSearch,
  component: AskVentoUsagePage,
})
const groupAskVentoUsage = createRoute({
  getParentRoute: () => staff,
  path: '/groups/$groupId/ask-vento',
  validateSearch: usageSearch,
  component: GroupAskVentoUsagePage,
})
const problems = createRoute({
  getParentRoute: () => staff,
  path: '/problems',
  validateSearch: pageSearch,
  component: ProblemsPage,
})
const activity = createRoute({
  getParentRoute: () => staff,
  path: '/activity',
  validateSearch: pageSearch,
  component: ActivityPage,
})
const team = createRoute({ getParentRoute: () => staff, path: '/team', component: TeamPage })
export const SUPPORT_TABS = ['home', 'reservations', 'rooms', 'bills', 'settings'] as const
const support = createRoute({
  getParentRoute: () => staff,
  path: '/support/$viewId',
  validateSearch: z.object({
    tab: z.enum(SUPPORT_TABS).optional(),
    page: z.number().int().min(1).optional(),
  }),
  component: SupportPage,
})

const routeTree = root.addChildren([
  signIn,
  join,
  twoStep,
  staff.addChildren([
    groups,
    group,
    groupAskVentoUsage,
    askVentoUsage,
    problems,
    activity,
    team,
    support,
  ]),
])

export function createAdminRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' })
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAdminRouter>
  }
}
