// The figures in Hotels' rows and cards, in order; a phone shows occupancy, RevPAR and revenue.
import type { AnalyticsKpis } from '@vento/shared'
import type { Kind } from './model'

export const COLUMNS: readonly {
  key: keyof AnalyticsKpis
  label: string
  kind: Kind
  compact?: boolean
}[] = [
  { key: 'occupancy', label: 'Occupancy', kind: 'points' },
  { key: 'adr', label: 'ADR', kind: 'money' },
  { key: 'revpar', label: 'RevPAR', kind: 'money' },
  { key: 'trevpar', label: 'TRevPAR', kind: 'money' },
  { key: 'revenue', label: 'Revenue', kind: 'money', compact: true },
]
export const PHONE = new Set<keyof AnalyticsKpis>(['occupancy', 'revpar', 'revenue'])
