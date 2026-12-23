// The hotel-industry room figures in plain words. Owners and GMs aren't all hotel accountants,
// so screens, reports and messages lead with the plain name and keep the industry code small
// beside it for those who know it. One place, so every screen says the same thing.
export const ROOM_FIGURES = {
  adr: {
    name: 'Average room price',
    code: 'ADR',
    means: 'Room revenue ÷ rooms sold',
  },
  revpar: {
    name: 'Room revenue per room',
    code: 'RevPAR',
    means: 'Room revenue ÷ all rooms, sold or not',
  },
  trevpar: {
    name: 'Total revenue per room',
    code: 'TRevPAR',
    means: 'All revenue ÷ all rooms, sold or not',
  },
} as const

export type RoomFigure = keyof typeof ROOM_FIGURES
