// Matching or setting aside the last row of page 2 or later leaves that page empty: step back to
// the last page that still has rows instead of showing "nothing here".
import { useEffect } from 'react'
import type { MatchingSearch } from './search'

type Page = { items: readonly unknown[]; page: number; pageSize: number; total: number }

export function useStepBack(data: Page | undefined, onSearch: (patch: MatchingSearch) => void) {
  useEffect(() => {
    if (!data || data.items.length > 0 || data.page <= 1 || data.total === 0) return
    const last = Math.max(1, Math.ceil(data.total / data.pageSize))
    if (last < data.page) onSearch({ page: last === 1 ? undefined : last })
  }, [data, onSearch])
}
