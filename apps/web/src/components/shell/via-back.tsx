// The back link on a page opened from another menu ("← Finance" on a report opened from Finance's
// overview; lib/via.ts). It steps back in history when the menu's page is the entry right before,
// so its filters and scroll come back; otherwise it's a plain link to the menu.
import { Link, useRouter, useRouterState } from '@tanstack/react-router'
import { ArrowLeft } from 'lucide-react'
import type { MouseEvent } from 'react'
import { ALL_MODULES, findModule } from '@/lib/navigation'
import { effectiveVia, stepsBack } from '@/lib/via'

const PATHS = [...ALL_MODULES.map((entry) => entry.to), '/settings']

// The menu this page was opened from, while it's a different menu from the page's own.
export function useVia(): string | undefined {
  return useRouterState({
    select: (state) => effectiveVia(state.location.pathname, state.location.state.via, PATHS),
  })
}

export function ViaBack() {
  const via = useVia()
  const router = useRouter()
  const back = useRouterState({ select: (state) => stepsBack(state.location.state) })
  if (!via) return null
  const label = via === '/' ? 'Home' : (findModule(via)?.label ?? 'Back')
  const onClick = (event: MouseEvent) => {
    // A new tab or window still opens the menu's page.
    if (!back || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    router.history.back()
  }
  return (
    <Link
      to={via}
      onClick={onClick}
      className="mb-5 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-text-2 hover:text-text max-lg:min-h-11"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      {label}
    </Link>
  )
}
