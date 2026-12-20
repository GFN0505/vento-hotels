// Settings › Payroll (spec: stage-5-employees.md, "User flow" 5): the group's pay components and the
// statutory pay rules by kind, each version dated and To verify until finance marks it checked
// (who, when and against what is kept). Add a new version keeps the old one; payroll (brick 13)
// uses the version in force for the month. Brick 15 adds each hotel's service charge kept back and
// the rule for whether the share is taxed.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  calendarDateIn,
  DEFAULT_TIME_ZONE,
  formatRateDate,
  PAYROLL_RULE_LABELS,
  type PayComponent,
  type PayrollRule,
  type PayrollRuleKind,
} from '@vento/shared'
import { Plus, ShieldCheck } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import { toast } from 'sonner'
import { LoadError, RowsSkeleton } from '@/components/settings/load-states'
import { useScopedTitle } from '@/components/shell/use-scoped-title'
import { NoAccess } from '@/components/team/no-access'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { PageHeader } from '@/components/ui/page-header'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { StatusBadge } from '@/components/ui/status-badge'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useMe } from '@/lib/me'
import { useOnline } from '@/offline/connection'
import { NEEDS_CONNECTION } from './format'
import { ServiceChargeCard } from './service-charge-card'

type Open =
  | { kind: 'verify'; rule: PayrollRule }
  | { kind: 'version'; ruleKind: PayrollRuleKind; from: PayrollRule | undefined }
  | { kind: 'component'; component: PayComponent | undefined }
  | undefined

export function PayrollPage() {
  useScopedTitle('Payroll')
  const me = useMe()
  const online = useOnline()
  const [open, setOpen] = useState<Open>()
  const query = useQuery({ ...orpc.payroll.rules.queryOptions(), enabled: me.can('payroll.setup') })
  if (me.isPending) return <RowsSkeleton rows={6} label="Loading payroll settings" />
  if (!me.can('payroll.setup')) {
    return (
      <NoAccess
        what="payroll settings"
        ask="Only finance and the owner set up pay components and pay rules."
      />
    )
  }
  if (query.isPending) return <RowsSkeleton rows={6} label="Loading payroll settings" />
  if (!query.data) {
    return (
      <div className="flex flex-col gap-2">
        <p className="font-medium">{online ? problemMessage(query.error) : NEEDS_CONNECTION}</p>
        <LoadError onRetry={() => query.refetch()} retrying={query.isFetching} />
      </div>
    )
  }
  const off = online ? undefined : NEEDS_CONNECTION
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        scope="group-wide"
        title="Payroll"
        description="Pay components and the statutory pay rules for the whole group. Check each rule against current law before the first payroll."
      />
      <Card className="overflow-hidden">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <h2 className="font-semibold">Pay components</h2>
          <Button
            className="max-lg:h-11"
            disabled={!online}
            title={off}
            onClick={() => setOpen({ kind: 'component', component: undefined })}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add pay component
          </Button>
        </div>
        <ul className="divide-y divide-border">
          {query.data.components.map((c) => (
            <li
              key={c.id}
              className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 px-5 py-2"
            >
              <span className="grow font-medium">{c.name}</span>
              <span className="text-sm text-text-2">
                {[
                  c.taxable ? 'Taxable' : 'Not taxable',
                  c.pensionable ? 'Pensionable' : 'Not pensionable',
                ].join(' · ')}
              </span>
              <Button
                className="max-lg:h-11"
                disabled={!online}
                title={off}
                onClick={() => setOpen({ kind: 'component', component: c })}
              >
                Edit
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      <ServiceChargeCard online={online} off={off} />
      {query.data.kinds.map(({ kind, versions }) => (
        <Card key={kind} className="overflow-hidden">
          <div className="flex min-h-11 flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
            <h2 className="font-semibold">{PAYROLL_RULE_LABELS[kind]}</h2>
            <Button
              className="max-lg:h-11"
              disabled={!online}
              title={off}
              onClick={() => setOpen({ kind: 'version', ruleKind: kind, from: versions[0] })}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add a new version
            </Button>
          </div>
          <ul className="divide-y divide-border">
            {versions.map((rule) => (
              <li key={rule.id} className="flex flex-col gap-2 px-5 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">
                    From {formatRateDate(rule.effectiveFrom, true)}
                    {rule.state ? ` · ${rule.state}` : ''}
                  </span>
                  {rule.inForce ? <StatusBadge tone="blue">In force</StatusBadge> : null}
                  {rule.verified ? (
                    <StatusBadge tone="emerald">Checked</StatusBadge>
                  ) : (
                    <StatusBadge tone="amber">To verify</StatusBadge>
                  )}
                  <span className="grow" />
                  {!rule.verified ? (
                    <Button
                      className="max-lg:h-11"
                      disabled={!online}
                      title={off}
                      onClick={() => setOpen({ kind: 'verify', rule })}
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      Mark as checked
                    </Button>
                  ) : null}
                </div>
                <ul className="num flex flex-col gap-1 text-sm">
                  {rule.words.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <p className="text-sm text-text-2">
                  {rule.verified
                    ? `Checked by ${rule.verified.byName} on ${formatRateDate(rule.verified.at.slice(0, 10), true)} · ${rule.verified.source}`
                    : `Source: ${rule.source} · added by ${rule.addedByName}`}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {open?.kind === 'verify' ? (
        <VerifyDialog rule={open.rule} onClose={() => setOpen(undefined)} />
      ) : null}
      {open?.kind === 'version' ? (
        <VersionDialog kind={open.ruleKind} from={open.from} onClose={() => setOpen(undefined)} />
      ) : null}
      {open?.kind === 'component' ? (
        <ComponentDialog component={open.component} onClose={() => setOpen(undefined)} />
      ) : null}
    </div>
  )
}

function useSaved(done: string, onClose: () => void) {
  const client = useQueryClient()
  return () => {
    void client.invalidateQueries({ queryKey: orpc.payroll.key() })
    void client.invalidateQueries({ queryKey: orpc.employees.key() })
    toast.success(done)
    onClose()
  }
}

function VerifyDialog({ rule, onClose }: { rule: PayrollRule; onClose: () => void }) {
  const saved = useSaved('Marked as checked', onClose)
  const save = useMutation({
    mutationFn: (source: string) => api.payroll.verifyRule({ ruleId: rule.id, source }),
    onSuccess: saved,
  })
  return (
    <ReasonDialog
      open
      title={`Mark ${PAYROLL_RULE_LABELS[rule.kind]} as checked`}
      description="Say what you checked it against: the law, a circular or your tax adviser."
      label="Checked against"
      hint="Recorded with your name and today's date."
      confirmLabel="Mark as checked"
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onClose={onClose}
      onConfirm={(source) => save.mutate(source)}
    >
      <ul className="num flex flex-col gap-1 text-sm">
        {rule.words.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </ReasonDialog>
  )
}

type Values = Record<string, unknown>
type Band = { upTo: string | null; ratePercent: string }

const FIELD_LABELS: Record<string, string> = {
  employeePercent: 'Employee rate (%)',
  employerPercent: 'Employer rate (%)',
  rentPercent: 'Rent relief (% of rent)',
  rentCap: 'Rent relief cap (₦ a year)',
  minEmployees: 'From this many staff',
  minTurnover: 'Or from this turnover (₦ a year)',
  pensionDeductible: 'Employee pension is deducted before tax',
  taxable: 'The service charge share is taxed as pay (PAYE)',
  nhfDeductible: 'NHF is deducted before tax',
  annualDays: 'Annual leave (days a year)',
  sickDays: 'Sick leave (days a year)',
  maternityDays: 'Maternity leave (days)',
  paternityDays: 'Paternity leave (days)',
  compassionateDays: 'Compassionate leave (days a year)',
}

function VersionDialog({
  kind,
  from,
  onClose,
}: {
  kind: PayrollRuleKind
  from: PayrollRule | undefined
  onClose: () => void
}) {
  const formId = useId()
  const [effectiveFrom, setFrom] = useState(calendarDateIn(DEFAULT_TIME_ZONE))
  const [source, setSource] = useState('')
  const [values, setValues] = useState<Values>(() => ({ ...(from?.values ?? {}) }))
  const saved = useSaved('New version added', onClose)
  const save = useMutation({
    mutationFn: () => api.payroll.addRule({ kind, effectiveFrom, values, source }),
    onSuccess: saved,
  })
  const bands = (values.bands as Band[] | undefined) ?? []
  const setBand = (index: number, change: Partial<Band>) =>
    setValues((v) => ({
      ...v,
      bands: bands.map((b, i) => (i === index ? { ...b, ...change } : b)),
    }))
  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={() => (save.isPending ? undefined : onClose())}
      title={`New version · ${PAYROLL_RULE_LABELS[kind]}`}
      description="Starts from the latest version. The old version stays for earlier months."
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            Add version
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Field
          label="In force from"
          type="date"
          value={effectiveFrom}
          onChange={(event) => setFrom(event.target.value || effectiveFrom)}
          className="max-lg:h-11"
        />
        {kind === 'paye_bands'
          ? bands.map((band, index) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: bands are edited in place, in order.
                key={index}
                className="grid gap-4 sm:grid-cols-2"
              >
                <Field
                  label={`Band ${index + 1} up to (₦ a year)`}
                  inputMode="decimal"
                  value={band.upTo ?? ''}
                  placeholder="No top"
                  disabled={band.upTo === null}
                  onChange={(event) => setBand(index, { upTo: event.target.value })}
                  className="num max-lg:h-11"
                />
                <Field
                  label="Rate (%)"
                  inputMode="decimal"
                  value={band.ratePercent}
                  onChange={(event) => setBand(index, { ratePercent: event.target.value })}
                  className="num max-lg:h-11"
                />
              </div>
            ))
          : Object.entries(values).map(([key, value]) =>
              typeof value === 'boolean' ? (
                // biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it.
                <label key={key} className="flex min-h-11 items-center gap-2.5">
                  <Checkbox
                    checked={value}
                    onChange={(event) => setValues((v) => ({ ...v, [key]: event.target.checked }))}
                  />
                  {FIELD_LABELS[key] ?? key}
                </label>
              ) : (
                <Field
                  key={key}
                  label={FIELD_LABELS[key] ?? key}
                  inputMode="decimal"
                  value={String(value ?? '')}
                  onChange={(event) =>
                    setValues((v) => ({
                      ...v,
                      [key]:
                        typeof value === 'number' ? Number(event.target.value) : event.target.value,
                    }))
                  }
                  className="num max-lg:h-11"
                />
              ),
            )}
        <Field
          label="Source"
          value={source}
          maxLength={200}
          hint="The law or circular, e.g. Nigeria Tax Act 2025, Fourth Schedule."
          onChange={(event) => setSource(event.target.value)}
          className="max-lg:h-11"
        />
      </form>
    </Dialog>
  )
}

function ComponentDialog({
  component,
  onClose,
}: {
  component: PayComponent | undefined
  onClose: () => void
}) {
  const formId = useId()
  const [form, setForm] = useState({
    name: component?.name ?? '',
    taxable: component?.taxable ?? true,
    pensionable: component?.pensionable ?? false,
  })
  const saved = useSaved(component ? 'Changes saved' : `${form.name} added`, onClose)
  const save = useMutation({
    mutationFn: () =>
      component
        ? api.payroll.updateComponent({
            componentId: component.id,
            version: component.version,
            ...form,
          })
        : api.payroll.addComponent(form),
    onSuccess: saved,
  })
  return (
    <Dialog
      open
      onClose={() => (save.isPending ? undefined : onClose())}
      title={component ? `Edit ${component.name}` : 'Add pay component'}
      description="A part of monthly pay, used for every employee in the group."
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={save.isPending}>
            {component ? 'Save changes' : 'Add pay component'}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          save.mutate()
        }}
      >
        {save.error ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {problemMessage(save.error)}
          </p>
        ) : null}
        <Field
          label="Name"
          value={form.name}
          maxLength={40}
          placeholder="e.g. Meal allowance"
          onChange={(event) => setForm((f) => ({ ...f, name: event.target.value }))}
          className="max-lg:h-11"
          data-autofocus
        />
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
        <label className="flex min-h-11 items-center gap-2.5">
          <Checkbox
            checked={form.taxable}
            onChange={(event) => setForm((f) => ({ ...f, taxable: event.target.checked }))}
          />
          Taxable
        </label>
        {/* biome-ignore lint/a11y/noLabelWithoutControl: the Checkbox is a real input inside it. */}
        <label className="flex min-h-11 items-center gap-2.5">
          <Checkbox
            checked={form.pensionable}
            onChange={(event) => setForm((f) => ({ ...f, pensionable: event.target.checked }))}
          />
          Pensionable
        </label>
      </form>
    </Dialog>
  )
}
