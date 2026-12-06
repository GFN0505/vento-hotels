// Settings › Housekeeping › Minibar (spec: stage-2-minibar.md, rule 1): the hotel's minibar items
// with their all-in prices, as attendants see them on the room page. Add or Edit opens one item:
// name, price incl. taxes, drink or food (its tax category), and whether attendants see it. Items are
// archived, never deleted. Needs a connection and a personal sign-in to change.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MINIBAR_CATEGORY_LABELS,
  MINIBAR_NAME_MAX,
  type MinibarCategory,
  type MinibarItem,
  minibarNameSchema,
  minibarPriceSchema,
  minibarPriceWords,
} from '@vento/shared'
import { Plus, Wine } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { RowsSkeleton } from '@/components/settings/load-states'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { Field } from '@/components/ui/field'
import { Segmented } from '@/components/ui/segmented'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'

type Editing = MinibarItem | 'new'

const CATEGORIES = (Object.keys(MINIBAR_CATEGORY_LABELS) as MinibarCategory[]).map((value) => ({
  value,
  label: MINIBAR_CATEGORY_LABELS[value],
}))

export function MinibarPricesCard({ propertyId }: { propertyId: string }) {
  const online = useOnline()
  const [editing, setEditing] = useState<Editing>()
  const query = useQuery(orpc.minibar.items.queryOptions({ input: { propertyId } }))
  const canEdit = query.data?.canEdit ?? false
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
        <span className="flex min-w-0 grow flex-col">
          <h2 className="font-semibold">Minibar</h2>
          <span className="text-sm text-text-2">
            Prices include taxes and service charge. Attendants post what was used from the room
            page.
          </span>
        </span>
        {canEdit ? (
          <Button
            className="max-lg:h-11"
            disabled={!online}
            title={online ? undefined : 'Changing minibar prices needs a connection.'}
            onClick={() => setEditing('new')}
          >
            <Plus className="size-4" aria-hidden="true" />
            Add item
          </Button>
        ) : null}
      </div>
      {query.isPending ? (
        <RowsSkeleton rows={3} label="Loading minibar prices" />
      ) : !query.data ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-4">
          <span className="grow text-text-2">
            {query.error ? problemMessage(query.error) : "Minibar prices didn't load."}
          </span>
          <Button className="max-lg:h-11" onClick={() => query.refetch()}>
            Try again
          </Button>
        </div>
      ) : query.data.items.length === 0 ? (
        <EmptyState icon={Wine} tone="brand">
          No minibar items yet. Add each drink and snack with its price incl. taxes.
        </EmptyState>
      ) : (
        <ul>
          {query.data.items.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 last:border-0"
            >
              <span className="flex min-w-0 grow flex-col">
                <span className="font-medium">{item.name}</span>
                <span className="num text-sm text-text-3">
                  {minibarPriceWords(item.price)} · {MINIBAR_CATEGORY_LABELS[item.taxCategory]}
                  {item.active ? '' : ' · Hidden from attendants'}
                </span>
              </span>
              {canEdit ? (
                <Button
                  className="max-lg:h-11"
                  disabled={!online}
                  title={online ? undefined : 'Changing minibar prices needs a connection.'}
                  onClick={() => setEditing(item)}
                >
                  Edit
                  <span className="sr-only"> {item.name}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {editing ? (
        <EditItem
          key={editing === 'new' ? 'new' : editing.id}
          propertyId={propertyId}
          item={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
    </Card>
  )
}

const problemOf = (schema: typeof minibarNameSchema | typeof minibarPriceSchema, value: string) => {
  const parsed = schema.safeParse(value)
  return parsed.success ? undefined : parsed.error.issues[0]?.message
}

function EditItem({
  propertyId,
  item,
  onClose,
}: {
  propertyId: string
  item: MinibarItem | undefined
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(item?.name ?? '')
  const [price, setPrice] = useState(item ? item.price.replace(/\.00$/, '') : '')
  const [category, setCategory] = useState<MinibarCategory>(item?.taxCategory ?? 'beverage')
  const [active, setActive] = useState(item?.active ?? true)
  const [shown, setShown] = useState<{ name?: string | undefined; price?: string | undefined }>({})
  const done = (message: string) => {
    toast.success(message)
    void queryClient.invalidateQueries({ queryKey: orpc.minibar.key() })
    void queryClient.invalidateQueries({ queryKey: orpc.housekeeping.myRooms.key() })
    onClose()
  }
  const save = useMutation({
    mutationFn: () =>
      api.minibar.saveItem({
        propertyId,
        ...(item ? { id: item.id } : {}),
        name: name.trim(),
        price: price.replaceAll(',', '').trim(),
        taxCategory: category,
        active,
      }),
    onSuccess: (saved) => done(`${saved.name}: ${minibarPriceWords(saved.price)}`),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const archive = useMutation({
    mutationFn: () => api.minibar.archiveItem({ propertyId, id: item?.id ?? '' }),
    onSuccess: () => done(`${item?.name ?? 'Item'} removed from the minibar list`),
    onError: (error) => toast.error(problemMessage(error)),
  })
  const submit = () => {
    const problems = {
      name: problemOf(minibarNameSchema, name),
      price: problemOf(minibarPriceSchema, price.replaceAll(',', '')),
    }
    setShown(problems)
    if (problems.name || problems.price) {
      document.getElementById(problems.name ? 'minibar-name' : 'minibar-price')?.focus()
      return
    }
    save.mutate()
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? `Edit ${item.name}` : 'Add minibar item'}
      description="The price includes taxes and service charge. A change applies to the next posting."
      footer={
        <>
          {item ? (
            <Button
              size="lg"
              variant="danger"
              className="mr-auto"
              loading={archive.isPending}
              onClick={() => archive.mutate()}
            >
              Remove item
            </Button>
          ) : null}
          <Button size="lg" onClick={onClose}>
            Cancel
          </Button>
          <Button size="lg" variant="primary" loading={save.isPending} onClick={submit}>
            Save item
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          id="minibar-name"
          label="Name"
          value={name}
          maxLength={MINIBAR_NAME_MAX}
          error={shown.name}
          hint="e.g. Coca-Cola"
          onChange={(event) => setName(event.target.value)}
        />
        <Field
          id="minibar-price"
          label="Price incl. taxes"
          prefix="₦"
          inputMode="decimal"
          value={price}
          error={shown.price}
          onChange={(event) => setPrice(event.target.value)}
        />
        <Segmented
          label="Kind"
          hint="Sets the taxes inside the price."
          value={category}
          options={CATEGORIES}
          onChange={setCategory}
        />
        <label htmlFor="minibar-active" className="flex min-h-11 items-center gap-2.5">
          <Checkbox
            id="minibar-active"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          Attendants see it on the room page
        </label>
      </div>
    </Dialog>
  )
}
