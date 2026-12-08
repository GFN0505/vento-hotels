// One menu item (design #38 MenuSetup's side panel; spec: stage-3-outlets-and-menus.md): name,
// category, station, tax category, a price at each outlet (blank: not sold there), modifier groups
// with their choices, and Available. Saved whole; Archive takes it off the menu (it can be restored
// from Archived). Needs a connection and a personal sign-in.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  MENU_TAX_CATEGORIES,
  MENU_TAX_LABELS,
  type MenuItem,
  type MenuTaxCategory,
  MODIFIER_RULE_LABELS,
  MODIFIER_RULES,
  type ModifierRule,
  type PosSetup,
  type SaveItemInput,
} from '@vento/shared'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useDiscardGuard } from '@/components/ui/discard-guard'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { SelectField } from '@/components/ui/select-field'
import { Sheet } from '@/components/ui/sheet'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { ItemPhoto } from './item-photo'
import {
  type FormProblems,
  formKey,
  formOf,
  type GroupForm,
  type ItemForm,
  newGroup,
  toInput,
} from './menu-model'
import { NEEDS_CONNECTION } from './parts'

const TAXES = MENU_TAX_CATEGORIES.map((value) => ({ value, label: MENU_TAX_LABELS[value] }))
const RULES = MODIFIER_RULES.map((value) => ({ value, label: MODIFIER_RULE_LABELS[value] }))

export function ItemSheet({
  setup,
  item,
  canEdit,
  onClose,
}: {
  setup: PosSetup
  item: MenuItem | undefined
  canEdit: boolean
  onClose: () => void
}) {
  const online = useOnline()
  const queryClient = useQueryClient()
  const propertyId = setup.hotel.id
  const [start] = useState(() =>
    formOf(item, {
      categoryId: setup.categories[0]?.id ?? '',
      stationId: setup.stations[0]?.id ?? '',
    }),
  )
  const [form, setForm] = useState<ItemForm>(start)
  const [problems, setProblems] = useState<FormProblems>({ price: {} })
  const dirty = JSON.stringify(form) !== JSON.stringify(start)
  const guard = useDiscardGuard(dirty, onClose)
  const change = (patch: Partial<ItemForm>) => setForm((was) => ({ ...was, ...patch }))
  const done = (message: string) => {
    toast.success(message)
    void queryClient.invalidateQueries({ queryKey: orpc.pos.key() })
    onClose()
  }
  const save = useMutation({
    mutationFn: (input: SaveItemInput) => api.pos.saveItem(input),
    onSuccess: (saved) => done(item ? `${saved.name} saved` : `${saved.name} added to the menu`),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const archive = useMutation({
    mutationFn: () => api.pos.archiveItem({ propertyId, id: item?.id ?? '' }),
    onSuccess: () => done(`${item?.name ?? 'Item'} archived. Find it under Archived.`),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const editable = canEdit && !item?.archived
  const submit = () => {
    const result = toInput(form, { propertyId, id: item?.id, outlets: setup.outlets })
    if ('problems' in result) {
      setProblems(result.problems)
      const first = result.problems.name
        ? 'item-name'
        : (Object.keys(result.problems.price)[0] ??
          (result.problems.prices ? setup.outlets[0]?.id : undefined))
      if (first) document.getElementById(first === 'item-name' ? first : `price-${first}`)?.focus()
      return
    }
    setProblems({ price: {} })
    save.mutate(result.input)
  }
  const setGroup = (key: string, patch: Partial<GroupForm>) =>
    change({ groups: form.groups.map((g) => (g.key === key ? { ...g, ...patch } : g)) })

  return (
    <Sheet
      open
      onClose={guard.close}
      title={item ? item.name : 'Add item'}
      description={
        item?.archived
          ? 'Archived: restore it from the list to change it.'
          : 'Each outlet that sells it has its own price.'
      }
      footer={
        guard.bar ?? (
          <>
            {item && editable ? (
              <Button
                size="lg"
                variant="danger"
                className="mr-auto"
                disabled={!online}
                title={online ? undefined : NEEDS_CONNECTION}
                loading={archive.isPending}
                onClick={() => archive.mutate()}
              >
                Archive item
              </Button>
            ) : null}
            <Button size="lg" onClick={guard.close}>
              {editable ? 'Cancel' : 'Close'}
            </Button>
            {editable ? (
              <Button
                size="lg"
                variant="primary"
                disabled={!online}
                title={online ? undefined : NEEDS_CONNECTION}
                loading={save.isPending}
                onClick={submit}
              >
                Save item
              </Button>
            ) : null}
          </>
        )
      }
    >
      <fieldset disabled={!editable} className="flex min-w-0 flex-col gap-5">
        <Field
          id="item-name"
          label="Name"
          value={form.name}
          maxLength={40}
          error={problems.name}
          hint="As the waiter and the kitchen see it, e.g. Grilled tilapia"
          onChange={(event) => change({ name: event.target.value })}
        />
        <ItemPhoto propertyId={propertyId} item={item} canEdit={editable} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Category"
            value={form.categoryId}
            options={setup.categories.map((c) => ({ value: c.id, label: c.name }))}
            onChange={(event) => change({ categoryId: event.target.value })}
          />
          <SelectField
            label="Station"
            hint="Where its ticket goes"
            value={form.stationId}
            options={setup.stations.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(event) => change({ stationId: event.target.value })}
          />
        </div>
        <Segmented
          label="Tax category"
          hint="Sets the taxes on it and its department in reports."
          value={form.taxCategory}
          options={TAXES}
          onChange={(taxCategory: MenuTaxCategory) => change({ taxCategory })}
        />
        <section aria-labelledby="item-prices" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h3 id="item-prices" className="font-semibold">
              Prices
            </h3>
            <p className="text-sm text-text-2">
              {problems.prices ?? 'Leave an outlet blank if it doesn’t sell this.'}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {setup.outlets.map((outlet) => (
              <Field
                key={outlet.id}
                id={`price-${outlet.id}`}
                label={outlet.name}
                prefix="₦"
                inputMode="decimal"
                value={form.prices[outlet.id] ?? ''}
                error={problems.price[outlet.id]}
                hint={outlet.pricesIncludeTaxes ? 'Incl. taxes and service charge' : 'Before taxes'}
                onChange={(event) =>
                  change({ prices: { ...form.prices, [outlet.id]: event.target.value } })
                }
              />
            ))}
          </div>
        </section>
        <section aria-labelledby="item-groups" className="flex flex-col gap-3">
          <div className="flex flex-col gap-0.5">
            <h3 id="item-groups" className="font-semibold">
              Modifier groups
            </h3>
            <p className="text-sm text-text-2">
              {problems.groups ??
                'Choices the waiter picks, e.g. Side: fried plantain +₦3,000. Choices at ₦0 cost nothing extra.'}
            </p>
          </div>
          {form.groups.map((group, index) => (
            <GroupEditor
              key={group.key}
              group={group}
              index={index}
              onChange={(patch) => setGroup(group.key, patch)}
              onRemove={() => change({ groups: form.groups.filter((g) => g.key !== group.key) })}
            />
          ))}
          {form.groups.length < 6 ? (
            <Button
              variant="ghost"
              className="self-start max-lg:h-11"
              onClick={() => change({ groups: [...form.groups, newGroup()] })}
            >
              <Plus className="size-4" aria-hidden="true" />
              Add group
            </Button>
          ) : null}
        </section>
        {/* A new item only: an existing one is 86'd or brought back with its switch on the list. */}
        {item ? null : (
          <label htmlFor="item-available" className="flex min-h-11 items-center gap-2.5">
            <Checkbox
              id="item-available"
              checked={form.available}
              onChange={(event) => change({ available: event.target.checked })}
            />
            Available: waiters can order it
          </label>
        )}
      </fieldset>
    </Sheet>
  )
}

function GroupEditor({
  group,
  index,
  onChange,
  onRemove,
}: {
  group: GroupForm
  index: number
  onChange: (patch: Partial<GroupForm>) => void
  onRemove: () => void
}) {
  const n = index + 1
  const setOption = (key: string, patch: { name?: string; price?: string }) =>
    onChange({ options: group.options.map((o) => (o.key === key ? { ...o, ...patch } : o)) })
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={`Group ${n} name`}
          value={group.name}
          maxLength={30}
          hint="e.g. Side"
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <SelectField
          label="Rule"
          value={group.rule}
          options={RULES}
          onChange={(event) => onChange({ rule: event.target.value as ModifierRule })}
        />
      </div>
      <ul className="flex flex-col gap-2">
        {group.options.map((option, at) => (
          <li key={option.key} className="flex items-end gap-2">
            <div className="min-w-0 grow">
              <Field
                label={`Group ${n} choice ${at + 1}`}
                hideLabel={at > 0}
                value={option.name}
                maxLength={30}
                onChange={(event) => setOption(option.key, { name: event.target.value })}
              />
            </div>
            <div className="w-28 flex-none">
              <Field
                label={`Group ${n} choice ${at + 1} price`}
                hideLabel={at > 0}
                prefix="+₦"
                inputMode="decimal"
                value={option.price}
                onChange={(event) => setOption(option.key, { price: event.target.value })}
              />
            </div>
            <Button
              size="icon"
              variant="ghost"
              aria-label={`Remove choice ${at + 1} of group ${n}`}
              disabled={group.options.length === 1}
              onClick={() =>
                onChange({ options: group.options.filter((o) => o.key !== option.key) })
              }
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {group.options.length < 12 ? (
          <Button
            size="sm"
            className="max-lg:h-11"
            onClick={() =>
              onChange({ options: [...group.options, { key: formKey(), name: '', price: '0' }] })
            }
          >
            <Plus className="size-4" aria-hidden="true" />
            Add choice
          </Button>
        ) : null}
        <Button size="sm" variant="danger" className="max-lg:h-11" onClick={onRemove}>
          Remove group {n}
        </Button>
      </div>
    </div>
  )
}
