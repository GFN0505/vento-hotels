// The figures in Hotels' rows and cards, in order; a phone shows occupancy, RevPAR and revenue.
import { type AnalyticsKpis, ROOM_FIGURES } from '@vento/shared'
import type { Kind } from './model'

export const COLUMNS: readonly {
  key: keyof AnalyticsKpis
  label: string
  code?: string
  kind: Kind
  compact?: boolean
}[] = [
  { key: 'occupancy', label: 'Occupancy', kind: 'points' },
  ...(['adr', 'revpar', 'trevpar'] as const).map((key) => ({
    key,
    label: ROOM_FIGURES[key].name,
    code: ROOM_FIGURES[key].code,
    kind: 'money' as const,
  })),
  { key: 'revenue', label: 'Revenue', kind: 'money', compact: true },
]
export const PHONE = new Set<keyof AnalyticsKpis>(['occupancy', 'revpar', 'revenue'])
