// The Matching page's address: which segment, which page, what's searched. Kept apart from the page
// so the route's search parsing doesn't pull the page into the first download.
// Stage 5 brick 7: `money_out`, debits on the company's accounts, for whoever reconciles the bank.
export const SEGMENTS = [
  'lines',
  'money_out',
  'payments',
  'matched',
  'set_aside',
  'imports',
] as const
export type Segment = (typeof SEGMENTS)[number]

export type MatchingSearch = {
  segment?: Exclude<Segment, 'lines'> | undefined
  page?: number | undefined
  q?: string | undefined
  // Matched: the business dates shown (default the hotel's business date).
  from?: string | undefined
  to?: string | undefined
  // Money out: matched or posted, instead of still to explain.
  done?: true | undefined
}
