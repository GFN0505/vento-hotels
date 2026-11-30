// Invoice numbers (spec: "Settings › Companies"): each company's prefix and first number for city
// ledger invoices ("KHL-000119"), so a hotel continues its old system's numbering. Fixed once the
// first invoice is issued.
import { type Entity, formatInvoiceNumber } from '@vento/shared'
import { Field } from '@/components/ui/field'
import type { CompanyForm, CompanyProblems } from './company-form-model'
import { firstNumberProblem, prefixProblem } from './company-form-model'

type Props = {
  numbering: NonNullable<Entity['invoiceNumbering']>
  form: CompanyForm
  problems: CompanyProblems
  readOnly: boolean
  onChange: (change: Partial<CompanyForm>) => void
}

export function InvoiceNumbers({ numbering, form, problems, readOnly, onChange }: Props) {
  const prefix = form.invoicePrefix.trim().toUpperCase()
  const first = Number(form.invoiceFirst.trim())
  const valid = !prefixProblem(prefix) && !firstNumberProblem(form.invoiceFirst)
  const next = numbering.fixed || !valid ? numbering.next : formatInvoiceNumber(prefix, first)
  return (
    <section
      aria-labelledby="invoice-numbers"
      className="flex flex-col gap-3 border-t border-border pt-4"
    >
      <div className="flex flex-col gap-0.5">
        <h3 id="invoice-numbers" className="font-semibold">
          Invoice numbers
        </h3>
        <p className="text-sm text-text-2">
          {numbering.fixed
            ? `Numbering is fixed: ${numbering.first ?? numbering.next} was the first invoice.`
            : "Continue your old system's numbering. Fixed once the first invoice is issued."}
        </p>
      </div>
      {numbering.fixed ? null : (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Prefix"
            name="invoicePrefix"
            value={form.invoicePrefix}
            maxLength={5}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            hint="e.g. KHL"
            disabled={readOnly}
            error={problems.invoicePrefix}
            validate={prefixProblem}
            onChange={(event) => onChange({ invoicePrefix: event.target.value.toUpperCase() })}
            className="num max-lg:h-11"
          />
          <Field
            label="First invoice number"
            name="invoiceFirst"
            value={form.invoiceFirst}
            inputMode="numeric"
            maxLength={6}
            disabled={readOnly}
            error={problems.invoiceFirst}
            validate={firstNumberProblem}
            onChange={(event) => onChange({ invoiceFirst: event.target.value })}
            className="num max-lg:h-11"
          />
        </div>
      )}
      <p className="num rounded-sm bg-surface-2 px-3 py-2 text-sm font-medium" aria-live="polite">
        Next invoice: {next}
      </p>
    </section>
  )
}
