// The menu on guests' phones (Stage 3 brick 2b): the page at /m/<slug> (menu.html). It reads the menu
// menu.html already started fetching, draws it, and on a failed connection offers Try again. No
// sign-in, no app, no service worker: nothing here touches the guest's phone beyond this page.
import type { GuestMenu } from '@vento/shared'
import './menu.css'
import { renderFailed, renderMenu, renderMissing } from './render'

declare global {
  interface Window {
    __guestMenu?: Promise<Response | null>
  }
}

const root = document.getElementById('menu')
const slug = window.location.pathname.split('/')[2] ?? ''

async function show(response: Response | null): Promise<void> {
  if (!root) return
  if (response?.status === 404) {
    document.title = "Menu isn't available"
    root.innerHTML = renderMissing()
    return
  }
  if (!response?.ok) throw new Error(`menu ${response?.status ?? 'unreachable'}`)
  const menu = (await response.json()) as GuestMenu
  document.title = `${menu.outlet} · Menu`
  root.innerHTML = renderMenu(menu)
  followSections(root)
}

// The category in view is marked in the jump links (aria-current), so a guest scrolling knows where
// they are.
function followSections(root: HTMLElement): void {
  const links = root.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]')
  if (links.length === 0 || !('IntersectionObserver' in window)) return
  const mark = (id: string) => {
    for (const link of links) {
      if (link.hash === `#${id}`) {
        link.setAttribute('aria-current', 'location')
        // Only the strip scrolls sideways to show it; the page itself never moves.
        const strip = link.closest('ul')
        if (strip) strip.scrollLeft = link.offsetLeft - 16
      } else link.removeAttribute('aria-current')
    }
  }
  const watch = new IntersectionObserver(
    (entries) => {
      const shown = entries.find((entry) => entry.isIntersecting)
      if (shown) mark(shown.target.id)
    },
    { rootMargin: '-56px 0px -70% 0px' },
  )
  for (const section of root.querySelectorAll('section[id]')) watch.observe(section)
}

async function load(first: boolean): Promise<void> {
  if (!root) return
  root.setAttribute('aria-busy', 'true')
  try {
    const started = first ? window.__guestMenu : undefined
    await show(await (started ?? fetch(`/api/guest-menu/${encodeURIComponent(slug)}`)))
  } catch {
    document.title = "Couldn't load the menu"
    root.innerHTML = renderFailed()
    root.querySelector<HTMLButtonElement>('[data-retry]')?.addEventListener('click', () => {
      void load(false)
    })
  } finally {
    root.removeAttribute('aria-busy')
  }
}

void load(true)
