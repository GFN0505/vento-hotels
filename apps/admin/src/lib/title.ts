import { useEffect } from 'react'

// "Groups · Vento admin" in the tab.
export function useTitle(page: string) {
  useEffect(() => {
    document.title = `${page} · Vento admin`
  }, [page])
}
