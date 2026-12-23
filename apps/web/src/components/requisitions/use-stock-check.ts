// What the chosen store holds for the lines typed so far (D35/D39), read as the person types; the
// warning shows under each line. It changes nothing; Send and Issue check again on the server.
// Only for those who see quantities: counts are blind for the storekeeper and the housekeeping
// supervisor, and the server refuses them (a short/not short answer would give the count away).
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { STOCK_VALUE_READERS, type StockCheckResult } from '@vento/shared'
import { orpc } from '@/lib/api'
import { useMe } from '@/lib/me'
import { quantityOf } from './format'
import type { ItemLine } from './item-lines'

export type StockByItem = Map<string, StockCheckResult['lines'][number]>

// The lines worth asking about: an item and a quantity that reads as one.
export function checkableLines(lines: readonly ItemLine[]) {
  return lines.flatMap((l) => {
    const quantity = quantityOf(l.quantity)
    return l.storeItemId && quantity ? [{ storeItemId: l.storeItemId, quantity }] : []
  })
}

// The reader sees what stores hold (GM, finance, owner), so may check stock as they type.
export function useSeesStock(): boolean {
  const me = useMe()
  return STOCK_VALUE_READERS.some((p) => me.can(p))
}

export function useStockCheck(storeId: string, lines: readonly ItemLine[]): StockByItem {
  const sees = useSeesStock()
  const asked = checkableLines(lines)
  const check = useQuery({
    ...orpc.requisitions.checkStock.queryOptions({ input: { storeId, lines: asked } }),
    enabled: sees && Boolean(storeId) && asked.length > 0,
    placeholderData: keepPreviousData,
  })
  return new Map((check.data?.lines ?? []).map((l) => [l.storeItemId, l]))
}
