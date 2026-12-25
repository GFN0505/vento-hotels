// The admin's frame: a navy side bar on desktop, a top bar with the same links on phones, and the
// fixed "Vento staff" label so nobody mistakes this for a hotel's own app.

import { authClient } from '@admin/lib/auth'
import { useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useNavigate, useRouteContext } from '@tanstack/react-router'
import { Activity, AlertTriangle, Building2, LogOut, Sparkles, Users } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/cn'

const NAV = [
  { to: '/', label: 'Groups', icon: Building2 },
  { to: '/ask-vento', label: 'Ask Vento usage', icon: Sparkles },
  { to: '/problems', label: 'Problems', icon: AlertTriangle },
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/team', label: 'Team', icon: Users },
] as const

export function Shell() {
  const { me } = useRouteContext({ from: '/staff' })
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [leaving, setLeaving] = useState(false)
  const name = me.state === 'ready' ? me.name : ''

  async function signOut() {
    setLeaving(true)
    await authClient.signOut()
    queryClient.clear()
    await navigate({ to: '/sign-in' })
  }

  const links = (compact: boolean) =>
    NAV.map((item) => (
      <Link
        key={item.to}
        to={item.to}
        activeOptions={{ exact: item.to === '/' }}
        className={cn(
          'flex items-center gap-2.5 rounded-sm font-medium text-side-text hover:bg-side-2',
          compact ? 'h-11 shrink-0 px-3' : 'h-9 px-3',
        )}
        activeProps={{ className: 'bg-side-2 text-white', 'aria-current': 'page' }}
      >
        <item.icon className="size-4" aria-hidden="true" />
        {item.label}
      </Link>
    ))

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-6 overflow-y-auto bg-side px-3 py-5 lg:flex">
        <Brand />
        <nav aria-label="Admin" className="flex flex-col gap-1">
          {links(false)}
        </nav>
        <div className="mt-auto flex flex-col gap-2 border-t border-white/10 px-2 pt-4">
          <span className="truncate text-side-text">{name}</span>
          <button
            type="button"
            onClick={signOut}
            disabled={leaving}
            className="flex h-9 items-center gap-2 rounded-sm px-1 text-side-mute hover:text-white"
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>
      <header className="flex flex-col gap-2 bg-side px-4 pt-3 lg:hidden">
        <div className="flex items-center justify-between">
          <Brand />
          <button
            type="button"
            onClick={signOut}
            disabled={leaving}
            className="flex h-11 items-center gap-2 px-2 text-side-text"
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
        <nav aria-label="Admin" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-2">
          {links(true)}
        </nav>
      </header>
      <main className="mx-auto w-full min-w-0 max-w-[1200px] px-4 py-6 lg:px-8 lg:py-8">
        <Outlet />
      </main>
    </div>
  )
}

function Brand() {
  return (
    <div className="flex flex-col gap-1.5 px-2">
      <span className="text-[15px] font-semibold text-white">Vento admin</span>
      <span className="w-fit rounded-sm bg-am-bg px-1.5 py-0.5 text-[11px] font-semibold text-am">
        Vento staff · all groups
      </span>
    </div>
  )
}
