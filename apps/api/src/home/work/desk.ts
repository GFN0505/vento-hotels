// The front desk's day as its lists see it (Arrivals and Departures, first page of 100): rooms ready
// for the arrivals to come, arrivals without a room or not covered, ID photos still to capture and
// departures leaving a balance. Counts only; the lists hold the guests.
import { dec, FRONT_DESK_PAGE_SIZE, type FrontDeskRow, type HomeWork } from '@vento/shared'
import { frontDeskList } from '../../front-desk/list.ts'
import type { Access } from '../../tenancy/access.ts'
import { type Db, isOn, orNull, type WorkHotel } from './gate.ts'

type DeskWork = NonNullable<HomeWork['desk']>

const owes = (row: FrontDeskRow) => row.balance !== null && dec(row.balance).greaterThan(0)

export async function deskWork(db: Db, access: Access, hotel: WorkHotel): Promise<DeskWork | null> {
  if (!isOn(access, 'front_desk')) return null
  return orNull(async () => {
    const ask = { propertyId: hotel.id, pageSize: FRONT_DESK_PAGE_SIZE }
    const [arrivals, departures] = await Promise.all([
      frontDeskList(db, access, { ...ask, tab: 'arrivals' }),
      frontDeskList(db, access, { ...ask, tab: 'departures' }),
    ])
    const toCome = arrivals.items.filter((row) => row.status === 'confirmed')
    const due = departures.items.filter((row) => row.status === 'checked_in')
    return {
      arrivalsToCome: arrivals.counts.toCome,
      roomsReady: toCome.filter((row) => row.readiness === 'clean' || row.readiness === 'inspected')
        .length,
      unassigned: arrivals.counts.unassigned,
      notReady: arrivals.counts.notReady,
      idToCapture: arrivals.items.filter((row) => row.status === 'checked_in' && row.idPhotoMissing)
        .length,
      notCovered: toCome.filter((row) => row.cover !== null && dec(row.cover.notCovered).gt(0))
        .length,
      departuresDue: arrivals.counts.departures,
      departuresWithBalance: due.filter(owes).length,
      pastCheckOut: arrivals.counts.pastCheckOut,
      outOfOrder: arrivals.tonight.outOfOrder,
    }
  })
}
