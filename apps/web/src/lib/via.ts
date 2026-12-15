// "Via": a link from one menu to a screen in another (Finance's Profit and loss tile opens the
// report, Home's Arrivals tile opens Front desk) carries the menu it came from in the history
// entry's state. While it's there the sidebar keeps that menu highlighted and the page offers a
// back link to it, so the owner stays where she was (docs/UX-STANDARD.md, "Navigation"). It lives
// in history.state, so a refresh keeps it and the same address opened fresh reads as normal.
import type { ParsedHistoryState } from '@tanstack/history'

// A module's path from the menu (lib/navigation.ts), or Home.
export type Via = '/' | `/${string}`

declare module '@tanstack/history' {
  interface HistoryState {
    // The menu the link came from.
    via?: Via
    // The history index of the page the link was on, so "back" can step back to it.
    viaIndex?: number
  }
}

// The state for a cross-module link. A link followed from a page already opened through the same
// menu keeps the first page's index: back still means the menu's page, not the page in between.
export function viaState(via: Via) {
  return (prev: ParsedHistoryState) => ({
    via,
    viaIndex: prev.via === via && prev.viaIndex !== undefined ? prev.viaIndex : prev.__TSR_index,
  })
}

const within = (pathname: string, path: string) =>
  path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`)

// The menu entry the address belongs to: Home only for `/`, else the longest entry it sits under.
export function moduleOf(pathname: string, paths: readonly string[]): string | undefined {
  if (pathname === '/') return '/'
  let best: string | undefined
  for (const path of paths) {
    if (path !== '/' && within(pathname, path) && path.length > (best?.length ?? 0)) best = path
  }
  return best
}

// The `via` that counts: one the person can see in their menu, on a page outside that menu.
export function effectiveVia(
  pathname: string,
  via: string | undefined,
  paths: readonly string[],
): string | undefined {
  if (!via || !(via === '/' || paths.includes(via))) return undefined
  return moduleOf(pathname, paths) === via ? undefined : via
}

// The menu entry the sidebar highlights.
export function activeModule(
  pathname: string,
  via: string | undefined,
  paths: readonly string[],
): string | undefined {
  return effectiveVia(pathname, via, paths) ?? moduleOf(pathname, paths)
}

// Back to the menu's page by stepping back in history only when it's the entry right before this
// one (so its filters and scroll come back); otherwise a plain link to the menu.
export function stepsBack(state: Pick<ParsedHistoryState, '__TSR_index' | 'viaIndex'>): boolean {
  return state.viaIndex !== undefined && state.__TSR_index === state.viaIndex + 1
}
