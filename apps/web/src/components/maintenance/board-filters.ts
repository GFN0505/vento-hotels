// The maintenance board's area chips, apart from the board so the route can read ?area= without
// loading @vento/shared on the first page (bundle budget).
export const AREA_FILTERS = ['all', 'room', 'public', 'kitchen', 'plant', 'mine'] as const
export type AreaFilter = (typeof AREA_FILTERS)[number]
export const AREA_FILTER_LABELS: Record<AreaFilter, string> = {
  all: 'All areas',
  room: 'Rooms',
  public: 'Public areas',
  kitchen: 'Kitchen',
  plant: 'Plant & power',
  mine: 'Mine',
}
export const isAreaFilter = (value: unknown): value is AreaFilter =>
  typeof value === 'string' && (AREA_FILTERS as readonly string[]).includes(value)
