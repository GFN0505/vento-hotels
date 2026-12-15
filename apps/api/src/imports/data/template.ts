// dataImport.template (spec: "Kinds"): the columns from DATA_IMPORT_COLUMNS, an example row with
// the hotel's own codes where it has them, and (in Excel) a Notes sheet with what each column means.
import { DATA_IMPORT_COLUMNS, DATA_IMPORT_KIND_INFO, type DataImportKind } from '@vento/shared'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { ratePlans } from '../../db/schema/rates.ts'
import { roomTypes } from '../../db/schema/rooms.ts'
import type { Reader } from '../../folios/context.ts'
import { loadHotel } from '../../matching/context.ts'
import type { Access } from '../../tenancy/access.ts'
import { toCsv } from '../csv.ts'
import { writeWorkbook } from '../xlsx.ts'
import { requireDataImportRead } from './context.ts'

async function examples(db: Reader, propertyId: string) {
  const [type] = await db
    .select({ code: roomTypes.code })
    .from(roomTypes)
    .where(and(eq(roomTypes.propertyId, propertyId), isNull(roomTypes.archivedAt)))
    .orderBy(asc(roomTypes.sortOrder))
    .limit(1)
  const [plan] = await db
    .select({ code: ratePlans.code })
    .from(ratePlans)
    .where(and(eq(ratePlans.propertyId, propertyId), isNull(ratePlans.archivedAt)))
    .orderBy(asc(ratePlans.createdAt), asc(ratePlans.code))
    .limit(1)
  return { roomType: type?.code, ratePlan: plan?.code }
}

export async function dataImportTemplate(
  db: Reader,
  access: Access,
  input: { propertyId: string; kind: DataImportKind; format: 'xlsx' | 'csv' },
) {
  requireDataImportRead(access)
  const hotel = await loadHotel(db, access, input.propertyId)
  const own = await examples(db, hotel.id)
  const columns = DATA_IMPORT_COLUMNS[input.kind]
  const example = columns.map((column) =>
    column.key === 'roomType' && own.roomType
      ? own.roomType
      : column.key === 'ratePlan' && own.ratePlan
        ? own.ratePlan
        : column.key === 'hotel'
          ? hotel.name
          : column.example,
  )
  const headers = columns.map((column) => column.header)
  const name = `${DATA_IMPORT_KIND_INFO[input.kind].fileName}-template`
  if (input.format === 'csv') {
    return {
      fileName: `${name}.csv`,
      contentType: 'text/csv',
      base64: Buffer.from(`﻿${toCsv([headers, example])}`, 'utf8').toString('base64'),
    }
  }
  const notes = [
    ['Column', 'Required', 'What to enter'],
    ...columns.map((column) => [column.header, column.required ? 'Yes' : '', column.note]),
    [],
    ['Replace the example row with your own. Keep the header row as it is.'],
    [`Import it at ${hotel.name}: Settings › Data import.`],
  ]
  return {
    fileName: `${name}.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    base64: writeWorkbook([
      { name: DATA_IMPORT_KIND_INFO[input.kind].label, rows: [headers, example] },
      { name: 'Notes', rows: notes },
    ]).toString('base64'),
  }
}
