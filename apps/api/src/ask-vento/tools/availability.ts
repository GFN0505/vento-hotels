// Availability and rates (spec: "More lookups"): rooms left per room type for the next 14 nights,
// and tonight's price per room type and plan, from the rate calendar the Rates page shows.
import { RATES_READERS } from '@vento/shared'
import { rateCalendar } from '../../rates/calendar.ts'
import { naira } from '../figures.ts'
import type { Scope } from '../scope.ts'
import type { ToolContext, ToolOutput } from '../tool-context.ts'
import { capped, gate, hotelLink } from './common.ts'

const NIGHTS = 14

export async function roomsAndPrices(ctx: ToolContext, scope: Scope): Promise<ToolOutput> {
  gate(ctx.access, {
    area: 'rates and availability',
    feature: 'front_desk',
    readers: RATES_READERS,
  })
  const calendars = await Promise.all(
    scope.hotels.map((h) =>
      rateCalendar(ctx.db, ctx.access, {
        propertyId: h.id,
        nights: NIGHTS,
        includeCorporate: false,
      }),
    ),
  )
  return {
    output: {
      hotels: calendars.map((c) => ({
        hotel: c.propertyName,
        from: c.businessDate,
        roomTypes: c.roomTypes.map((type) => {
          const plans = capped(
            type.rows.map((row) => {
              const tonight = row.cells[0]
              return {
                plan: row.name,
                tonight: tonight?.closed ? 'closed' : naira(tonight?.price ?? null),
              }
            }),
          )
          return {
            roomType: type.name,
            roomsLeftByNight: type.left.map((l) => ({ date: l.date, left: l.left })),
            tonightsPrices: plans.items,
            morePlans: plans.more,
          }
        }),
      })),
    },
    links: hotelLink('Open Rate calendar', '/rates/calendar', scope),
  }
}
