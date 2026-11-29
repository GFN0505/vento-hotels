// Match the columns in your file (spec: flow B): a select of the file's headers per field, started
// from the remembered mapping or guesses from the header names. Ambiguous date formats are never
// guessed. No card number, expiry or cardholder field is offered.
import {
  DATE_FORMATS,
  type DateFormat,
  type ImportJobView,
  MAPPING_FIELD_LABELS,
  type StatementMapping,
  statementMappingSchema,
} from '@vento/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'

type Fields = Record<string, string | string[] | null>

const BANK_DEFAULTS: Fields = {
  amountMode: 'split',
  moneyInIs: 'positive',
  amountIn: null,
  amountOut: null,
  amount: null,
  reference: null,
  balance: null,
  valueDate: null,
}

const BANK: { field: string; required?: boolean }[] = [
  { field: 'date', required: true },
  { field: 'narration', required: true },
  { field: 'reference' },
  { field: 'balance' },
  { field: 'valueDate' },
]
const TERMINAL: { field: string; required?: boolean }[] = [
  { field: 'dateTime', required: true },
  { field: 'terminalId', required: true },
  { field: 'rrn', required: true },
  { field: 'amount', required: true },
  { field: 'fee' },
  { field: 'settled' },
  { field: 'status' },
]

export function ColumnsStep({
  job,
  sourceLabel,
  pending,
  onContinue,
}: {
  job: ImportJobView
  sourceLabel: string
  pending: boolean
  onContinue: (mapping: StatementMapping) => void
}) {
  const bank = job.kind === 'bank_statement'
  const [fields, setFields] = useState<Fields>(() => ({
    ...(bank ? BANK_DEFAULTS : {}),
    ...(job.proposed ?? {}),
    kind: job.kind,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [success, setSuccess] = useState(() =>
    Array.isArray(job.proposed?.successValues) ? job.proposed.successValues.join(', ') : '',
  )
  const set = (field: string, value: string | string[] | null) =>
    setFields((now) => ({ ...now, [field]: value }))
  const headerOptions = job.headers.map((h) => ({ value: h, label: h }))
  const text = (field: string) =>
    typeof fields[field] === 'string' ? (fields[field] as string) : ''
  const submit = () => {
    const parsed = statementMappingSchema.safeParse({
      ...fields,
      ...(bank
        ? {}
        : {
            successValues: success
              .split(',')
              .map((v) => v.trim())
              .filter(Boolean),
          }),
    })
    if (!parsed.success) {
      const next: Record<string, string> = {}
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0] ?? '')
        next[field] =
          field === 'dateFormat'
            ? 'Choose how dates are written.'
            : issue.message.startsWith('Choose')
              ? issue.message
              : `Choose the column for ${MAPPING_FIELD_LABELS[field] ?? field}.`
      }
      return setErrors(next)
    }
    onContinue(parsed.data)
  }
  const select = (field: string, required = false) => (
    <SelectField
      key={field}
      label={`${MAPPING_FIELD_LABELS[field] ?? field}${required ? '' : ' (optional)'}`}
      value={text(field)}
      placeholder={required ? 'Choose a column' : 'Not in this file'}
      options={headerOptions}
      error={errors[field]}
      onChange={(event) => set(field, event.target.value || null)}
    />
  )
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-md font-semibold">Match the columns in your file</h3>
        <p className="text-text-2">
          {job.headersChanged
            ? `These columns don't match what we remembered for ${sourceLabel}. Check them.`
            : `${job.fileName} · we'll remember these for ${sourceLabel}.`}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {(bank ? BANK : TERMINAL).map(({ field, required }) => select(field, required))}
        <SelectField
          label="Date format"
          value={text('dateFormat')}
          placeholder="Choose how dates are written"
          options={DATE_FORMATS.map((f) => ({ value: f, label: f }))}
          error={errors.dateFormat}
          onChange={(event) => set('dateFormat', (event.target.value as DateFormat) || null)}
        />
      </div>
      {bank ? (
        <div className="flex flex-col gap-4">
          <Segmented
            label="Money in is"
            value={text('amountMode') === 'signed' ? 'signed' : 'split'}
            options={[
              { value: 'split', label: 'Its own column' },
              { value: 'signed', label: 'One Amount column' },
            ]}
            onChange={(mode) => set('amountMode', mode)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {text('amountMode') === 'signed' ? (
              <>
                {select('amount', true)}
                <SelectField
                  label="Money in is"
                  value={text('moneyInIs') || 'positive'}
                  options={[
                    { value: 'positive', label: 'Positive' },
                    { value: 'negative', label: 'Negative' },
                  ]}
                  onChange={(event) => set('moneyInIs', event.target.value)}
                />
              </>
            ) : (
              <>
                {select('amountIn', true)}
                {select('amountOut')}
              </>
            )}
          </div>
        </div>
      ) : text('status') ? (
        <Field
          label="Successful means"
          value={success}
          hint="Status words for card payments that went through, separated by commas. Others are skipped."
          onChange={(event) => setSuccess(event.target.value)}
        />
      ) : null}
      <div>
        <Button variant="primary" className="max-lg:h-11" loading={pending} onClick={submit}>
          Continue
        </Button>
      </div>
    </div>
  )
}
