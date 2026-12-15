// Reports (spec: docs/specs/stage-1-reports.md, design #35). Behind the front_desk feature. One
// generic view for every report, so one viewer, one print and one CSV serve them all. Readers per
// report are in REPORTS (../reports.ts); the guest register needs `guest_register.export`, and its
// print or download goes through `exportRegister`, which records why. No input carries an
// organizationId.
import { oc } from '@orpc/contract'
import { z } from 'zod'
import { calendarDateSchema } from '../dates.ts'
import { idSchema } from '../ids.ts'
import { REPORT_KEYS } from '../reports.ts'

export const REPORT_ERROR_CODES = [
  'REPORT_DATES',
  'REPORT_REASON_REQUIRED',
  'PROPERTY_NOT_FOUND',
  'FEATURE_OFF',
] as const
export type ReportErrorCode = (typeof REPORT_ERROR_CODES)[number]

export const reportKeySchema = z.enum(REPORT_KEYS)

export const reportInputSchema = z.object({
  propertyId: idSchema,
  report: reportKeySchema,
  // A dated report's date; omitted for its default (the business date, or the last closed one).
  date: calendarDateSchema.optional(),
  // A period report's business dates (inclusive); omitted for the month to date.
  from: calendarDateSchema.optional(),
  to: calendarDateSchema.optional(),
  // The guest register: foreign nationals only.
  foreignOnly: z.boolean().optional(),
  // The P&L: every hotel of the picked hotel's company (needs access to all of them).
  companyWide: z.boolean().optional(),
  // Account detail: the account (of the picked hotel's company); omitted for the first one.
  accountId: idSchema.optional(),
  // Bank reconciliation (Stage 5 brick 7): the company bank account; omitted for the first one.
  bankAccountId: idSchema.optional(),
  // Tax return (Stage 5 brick 8): which return of the hotel's company ("vat:NRS"); omitted for the
  // first one.
  taxReturn: z.string().max(40).optional(),
})
export type ReportInput = z.infer<typeof reportInputSchema>

// How a cell reads: money and counts right-aligned with tabular figures; `signed` money shows a
// true minus; `date` is YYYY-MM-DD, formatted by the viewer.
export const REPORT_CELL_KINDS = ['text', 'money', 'signed', 'count', 'percent', 'date'] as const
export type ReportCellKind = (typeof REPORT_CELL_KINDS)[number]

export const reportColumnSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: z.enum(REPORT_CELL_KINDS),
})
export type ReportColumn = z.infer<typeof reportColumnSchema>

const tone = z.enum(['rose', 'amber', 'muted']).nullable()

export const reportRowSchema = z.object({
  cells: z.record(z.string(), z.string().nullable()),
  tone,
  // The reservation the row is about, to open it.
  reservationId: idSchema.nullable(),
})
export type ReportRow = z.infer<typeof reportRowSchema>

export const reportTableSchema = z.object({
  title: z.string().nullable(),
  columns: z.array(reportColumnSchema),
  rows: z.array(reportRowSchema),
  total: z.record(z.string(), z.string().nullable()).nullable(),
  // Shown in the table when it has no rows.
  empty: z.string(),
})
export type ReportTable = z.infer<typeof reportTableSchema>

export const reportFigureSchema = z.object({
  label: z.string(),
  value: z.string(),
  kind: z.enum(REPORT_CELL_KINDS),
  context: z.string().nullable(),
  tone,
})
export type ReportFigure = z.infer<typeof reportFigureSchema>

export const reportViewSchema = z.object({
  report: reportKeySchema,
  title: z.string(),
  hotel: z.object({
    id: idSchema,
    name: z.string(),
    entityId: idSchema,
    entityName: z.string(),
    businessDate: calendarDateSchema,
    timeZone: z.string(),
  }),
  // What the report covers: one date, or a period.
  date: calendarDateSchema.nullable(),
  from: calendarDateSchema.nullable(),
  to: calendarDateSchema.nullable(),
  // Latest date the picker offers (the business date, or the last closed date).
  latest: calendarDateSchema.nullable(),
  foreignOnly: z.boolean(),
  // The P&L: whether it covers the company, and whether this member may ask for that.
  companyWide: z.boolean(),
  canCompanyWide: z.boolean(),
  // Account detail: the account shown.
  account: z.object({ id: idSchema, label: z.string() }).nullable(),
  // Tax return: the return shown and the company's others that month.
  taxReturn: z
    .object({
      key: z.string(),
      options: z.array(z.object({ key: z.string(), label: z.string() })),
    })
    .nullable()
    .optional(),
  figures: z.array(reportFigureSchema),
  tables: z.array(reportTableSchema),
  // Lines under the tables ("Revenue excludes service charge and taxes").
  notes: z.array(z.string()),
  // Where the figures come from, for the footer.
  source: z.string(),
  // Nothing to show at all: the message (the empty state).
  empty: z.string().nullable(),
  truncated: z.boolean(),
  generatedAt: z.iso.datetime({ offset: true }),
})
export type ReportView = z.infer<typeof reportViewSchema>

export const REGISTER_EXPORT_FORMATS = ['print', 'csv'] as const
export type RegisterExportFormat = (typeof REGISTER_EXPORT_FORMATS)[number]

export const exportRegisterSchema = z.object({
  propertyId: idSchema,
  date: calendarDateSchema.optional(),
  foreignOnly: z.boolean().default(false),
  format: z.enum(REGISTER_EXPORT_FORMATS),
  reason: z.string().trim().min(3).max(500),
})
export type ExportRegisterInput = z.input<typeof exportRegisterSchema>

export const reportsContract = {
  reports: {
    get: oc.input(reportInputSchema).output(reportViewSchema),
    // Prints or downloads the guest register: records `guest_register.exported` with the reason,
    // then returns what to print.
    exportRegister: oc.input(exportRegisterSchema).output(reportViewSchema),
  },
}
