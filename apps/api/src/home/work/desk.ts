// The front desk's day for Home: arrivals, departures and in house as the lists count them (every
// stay), rooms ready for the arrivals to come, arrivals without a room or not covered, ID photos
// still to capture, departures leaving a balance, and rooms left tonight as Room & rate counts them.
import type { HomeWork } from '@vento/shared'
import { frontDeskDay } from '../../front-desk/home-counts.ts'
import type { Access } from '../../tenancy/access.ts'
import { tonightOf } from '../summary.ts'
import { type Db, isOn, orNull, type WorkHotel } from './gate.ts'

type DeskWork = NonNullable<HomeWork['desk']>

export async function deskWork(
  db: Db,
  access: Access,
  hotel: WorkHotel,
  now: Date,
): Promise<DeskWork | null> {
  if (!isOn(access, 'front_desk')) return null
  return orNull(async () => {
    const { hotel: _, ...day } = await frontDeskDay(db, access, hotel.id, now)
    const tonight = await tonightOf(db, access, hotel.id, hotel.businessDate)
    return { ...day, tonight }
  })
}
