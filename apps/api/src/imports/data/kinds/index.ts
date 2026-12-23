import type { DataImportKind } from '@vento/shared'
import { companiesKind } from './companies.ts'
import { employeesKind } from './employees.ts'
import { guestsKind } from './guests.ts'
import { ledgerOpeningKind } from './ledger-opening.ts'
import { openingKind } from './opening.ts'
import { pastFiguresKind } from './past-figures.ts'
import { reservationsKind } from './reservations.ts'
import { roomsKind } from './rooms.ts'
import { stockItemsKind } from './stock-items.ts'
import { suppliersKind } from './suppliers.ts'
import type { Kind } from './types.ts'

// Each kind's normalized row is stored as JSON in import_rows and read back as its own type.
export const KINDS: Record<DataImportKind, Kind<never>> = {
  rooms: roomsKind as Kind<never>,
  guests: guestsKind as Kind<never>,
  companies: companiesKind as Kind<never>,
  reservations: reservationsKind as Kind<never>,
  opening_balances: openingKind as Kind<never>,
  ledger_opening_balances: ledgerOpeningKind as Kind<never>,
  suppliers: suppliersKind as Kind<never>,
  stock_items: stockItemsKind as Kind<never>,
  employees: employeesKind as Kind<never>,
  past_figures: pastFiguresKind as Kind<never>,
}
