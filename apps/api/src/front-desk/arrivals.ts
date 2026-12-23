// "Arrivals still to come" (fix brief D6, D7): one definition for night audit, Home, the front desk
// and housekeeping. A confirmed stay due on or before the hotel's business date and not checked in:
// one due yesterday that nobody marked a no-show is still to come (a guest can arrive after the
// audit), so the desk sees it and night audit lists it, and both count it.
import { and, eq, lte, type SQL } from 'drizzle-orm'
import { stays } from '../db/schema/reservations.ts'

type Arriving = { status: string; arrival: string }

export const isArrivalToCome = (stay: Arriving, businessDate: string): boolean =>
  stay.status === 'confirmed' && stay.arrival <= businessDate

// Checked in on the business date: the other half of the day's arrivals.
export const isCheckedInToday = (
  stay: { status: string; checkedInBusinessDate: string | null },
  businessDate: string,
): boolean => stay.status === 'checked_in' && stay.checkedInBusinessDate === businessDate

// Due before the business date: shown with its date ("Due 22 Dec").
export const isArrivalOverdue = (stay: Arriving, businessDate: string): boolean =>
  isArrivalToCome(stay, businessDate) && stay.arrival < businessDate

// The same rule in SQL, on `stays`.
export const arrivalToComeWhere = (businessDate: string): SQL =>
  and(eq(stays.status, 'confirmed'), lte(stays.arrival, businessDate)) as SQL
