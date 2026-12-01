// Data import (spec: docs/specs/stage-1-data-import.md): rooms, guests, companies, future
// reservations and city ledger opening balances from our templates, at the selected hotel.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import {
  createDataImportSchema,
  dataImportJobSchema,
  dataImportKindSchema,
  dataImportUndoPlanSchema,
} from '../data-import.ts'
import { idSchema } from '../ids.ts'
import { pageSchema } from '../pagination.ts'

const key = { idempotencyKey: z.uuidv7() }
const reason = z.string().trim().min(3, 'Say why, in a few words').max(200)
const file = z.object({ fileName: z.string(), contentType: z.string(), base64: z.string() })

export const dataImportContract = {
  dataImport: {
    create: oc.input(createDataImportSchema).output(dataImportJobSchema),
    get: oc.input(z.object({ jobId: idSchema })).output(dataImportJobSchema),
    list: oc
      .input(
        z.object({
          propertyId: idSchema,
          page: z.coerce.number().int().min(1).default(1),
          pageSize: z.coerce.number().int().min(1).max(50).default(10),
        }),
      )
      .output(pageSchema(dataImportJobSchema)),
    apply: oc
      .input(z.object({ ...key, jobId: idSchema, skipProblems: z.boolean().default(false) }))
      .output(dataImportJobSchema),
    undoPlan: oc.input(z.object({ jobId: idSchema })).output(dataImportUndoPlanSchema),
    undo: oc.input(z.object({ ...key, jobId: idSchema, reason })).output(dataImportJobSchema),
    // The rows with problems, with an errors column, as CSV.
    problems: oc.input(z.object({ jobId: idSchema })).output(file),
    // The template for a kind at a hotel (its own codes in the example row).
    template: oc
      .input(
        z.object({
          propertyId: idSchema,
          kind: dataImportKindSchema,
          format: z.enum(['xlsx', 'csv']),
        }),
      )
      .output(file),
  },
}
