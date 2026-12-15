// Stores' forms, loaded when opened (spec: stage-5-stores.md, "Stores", "Items", "Per store and
// item", "Opening stock"): New store, the hotel's count approval limit (owner, with a reason), New
// or Edit item, Add an item to a store with its levels, Levels, and Opening stock (only before the
// item has any other movement; refused after with "Opening stock is set. Count the store to correct
// it.").
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  newId,
  STOCK_CATEGORIES,
  STOCK_CATEGORY_LABELS,
  STOCK_REASON_MIN,
  STORE_KIND_LABELS,
  STORE_KINDS,
  type StockCategory,
  type StockItem,
  type StoreKind,
  type StoreLine,
  stockValue,
} from '@vento/shared'
import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { ReasonDialog } from '@/components/ui/reason-dialog'
import { SelectField } from '@/components/ui/select-field'
import { api, orpc } from '@/lib/api'
import { problemMessage } from '@/lib/errors'
import { useOnline } from '@/offline/connection'
import { naira, quantityOf, unitCostOf } from './format'

function useRefresh() {
  const client = useQueryClient()
  return () => void client.invalidateQueries({ queryKey: orpc.stores.key() })
}

function FormDialog({
  title,
  description,
  submitLabel,
  pending,
  failure,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  description?: ReactNode
  submitLabel: string
  pending: boolean
  failure: string | undefined
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}) {
  const formId = useId()
  const online = useOnline()
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onSubmit()
  }
  return (
    <Dialog
      open
      onClose={() => (pending ? undefined : onClose())}
      title={title}
      description={description}
      footer={
        <>
          <Button onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="primary"
            disabled={!online}
            loading={pending}
          >
            {submitLabel}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-4">
        {failure ? (
          <p role="alert" className="rounded-sm bg-ro-bg px-3 py-2 text-ro">
            {failure}
          </p>
        ) : null}
        {children}
      </form>
    </Dialog>
  )
}

const KIND_OPTIONS = STORE_KINDS.map((kind) => ({ value: kind, label: STORE_KIND_LABELS[kind] }))
const CATEGORY_OPTIONS = STOCK_CATEGORIES.map((category) => ({
  value: category,
  label: STOCK_CATEGORY_LABELS[category],
}))

export function NewStoreDialog({
  propertyId,
  onClose,
}: {
  propertyId: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [name, setName] = useState('')
  const [kind, setKind] = useState<StoreKind | ''>('')
  const [problems, setProblems] = useState<{ name?: string; kind?: string }>({})
  const save = useMutation({
    mutationFn: () => api.stores.create({ propertyId, name, kind: kind as StoreKind }),
    onSuccess: (store) => {
      refresh()
      toast.success(`${store.name} added`)
      onClose()
    },
  })
  return (
    <FormDialog
      title="Add store"
      description="A place in the hotel where stock is kept and counted."
      submitLabel="Add store"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const found = {
          ...(name.trim().length < 2 ? { name: 'Name the store, like Kitchen store' } : {}),
          ...(kind ? {} : { kind: 'Choose what the store holds' }),
        }
        setProblems(found)
        if (Object.keys(found).length === 0) save.mutate()
      }}
      onClose={onClose}
    >
      <Field
        label="Name"
        value={name}
        maxLength={60}
        autoComplete="off"
        error={problems.name}
        onChange={(event) => setName(event.target.value)}
        className="max-lg:h-11"
        data-autofocus
      />
      <SelectField
        label="What it holds"
        value={kind}
        options={KIND_OPTIONS}
        placeholder="Choose"
        error={problems.kind}
        onChange={(event) => setKind(event.target.value as StoreKind)}
      />
    </FormDialog>
  )
}

export function LimitDialog({
  propertyId,
  limit,
  onClose,
}: {
  propertyId: string
  limit: string
  onClose: () => void
}) {
  const refresh = useRefresh()
  const [text, setText] = useState(limit)
  const [problem, setProblem] = useState<string>()
  const save = useMutation({
    mutationFn: (reason: string) =>
      api.stores.setCountLimit({ propertyId, limit: text.replace(/[,₦\s]/g, ''), reason }),
    onSuccess: (saved) => {
      refresh()
      toast.success(`Count approval limit set to ${naira(saved.limit)}`)
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title="Count approval limit"
      description="A count more than this short or over waits for the GM or finance to approve it."
      label="Why it's changing"
      confirmLabel="Save limit"
      pending={save.isPending}
      error={problem ?? (save.error ? problemMessage(save.error) : undefined)}
      onConfirm={(reason) => {
        const value = text.replace(/[,₦\s]/g, '')
        if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) {
          setProblem('Enter an amount, like 50,000.00')
          return
        }
        setProblem(undefined)
        save.mutate(reason)
      }}
      onClose={onClose}
    >
      <Field
        label="Limit"
        prefix="₦"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="num max-lg:h-11"
      />
    </ReasonDialog>
  )
}

type ItemFields = {
  name: string
  category: StockCategory | ''
  purchaseUnit: string
  issueUnit: string
  perPurchase: string
}

export function ItemDialog({ item, onClose }: { item?: StockItem; onClose: () => void }) {
  const refresh = useRefresh()
  const [fields, setFields] = useState<ItemFields>({
    name: item?.name ?? '',
    category: item?.category ?? '',
    purchaseUnit: item?.purchaseUnit ?? '',
    issueUnit: item?.issueUnit ?? '',
    perPurchase: item ? String(Number(item.perPurchase)) : '1',
  })
  const [problems, setProblems] = useState<Partial<Record<keyof ItemFields, string>>>({})
  const set = (key: keyof ItemFields) => (value: string) =>
    setFields((now) => ({ ...now, [key]: value }))
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: fields.name,
        category: fields.category as StockCategory,
        purchaseUnit: fields.purchaseUnit,
        issueUnit: fields.issueUnit,
        perPurchase: quantityOf(fields.perPurchase) ?? '',
      }
      return item
        ? api.stores.updateItem({ ...body, itemId: item.id, version: item.version })
        : api.stores.createItem(body)
    },
    onSuccess: (saved) => {
      refresh()
      toast.success(item ? `${saved.name} saved` : `${saved.name} added to the group's items`)
      onClose()
    },
  })
  return (
    <FormDialog
      title={item ? 'Edit item' : 'New item'}
      description="Items are the group's: every hotel's stores use the same list."
      submitLabel={item ? 'Save item' : 'Add item'}
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const per = quantityOf(fields.perPurchase)
        const found = {
          ...(fields.name.trim().length < 2 ? { name: 'Name the item, like Tilapia (whole)' } : {}),
          ...(fields.category ? {} : { category: 'Choose a category' }),
          ...(fields.purchaseUnit.trim() ? {} : { purchaseUnit: 'Enter the unit, like carton' }),
          ...(fields.issueUnit.trim() ? {} : { issueUnit: 'Enter the unit, like kg' }),
          ...(per && Number(per) > 0 ? {} : { perPurchase: 'Enter a number above 0' }),
        }
        setProblems(found)
        if (Object.keys(found).length === 0) save.mutate()
      }}
      onClose={onClose}
    >
      <Field
        label="Name"
        value={fields.name}
        maxLength={80}
        autoComplete="off"
        error={problems.name}
        onChange={(event) => set('name')(event.target.value)}
        className="max-lg:h-11"
        data-autofocus
      />
      <SelectField
        label="Category"
        value={fields.category}
        options={CATEGORY_OPTIONS}
        placeholder="Choose"
        error={problems.category}
        hint="Sets the stock and cost accounts a count posts to."
        onChange={(event) => set('category')(event.target.value)}
      />
      <div className="grid gap-3 sm:grid-cols-3">
        <Field
          label="Bought in"
          value={fields.purchaseUnit}
          maxLength={20}
          autoComplete="off"
          error={problems.purchaseUnit}
          onChange={(event) => set('purchaseUnit')(event.target.value)}
          className="max-lg:h-11"
        />
        <Field
          label="Counted in"
          value={fields.issueUnit}
          maxLength={20}
          autoComplete="off"
          error={problems.issueUnit}
          onChange={(event) => set('issueUnit')(event.target.value)}
          className="max-lg:h-11"
        />
        <Field
          label="How many in one"
          value={fields.perPurchase}
          inputMode="decimal"
          autoComplete="off"
          error={problems.perPurchase}
          onChange={(event) => set('perPurchase')(event.target.value)}
          className="num max-lg:h-11"
        />
      </div>
    </FormDialog>
  )
}

export function ArchiveItemDialog({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const refresh = useRefresh()
  const save = useMutation({
    mutationFn: (reason: string) => api.stores.archiveItem({ itemId: item.id, reason }),
    onSuccess: () => {
      refresh()
      toast.success(`${item.name} archived`)
      onClose()
    },
  })
  return (
    <ReasonDialog
      open
      title={`Archive ${item.name}?`}
      description="It stays in past counts, and is no longer counted or added to stores."
      label="Why"
      confirmLabel="Archive item"
      destructive
      pending={save.isPending}
      error={save.error ? problemMessage(save.error) : undefined}
      onConfirm={(reason) => save.mutate(reason)}
      onClose={onClose}
    />
  )
}

function LevelFields({
  par,
  reorder,
  unit,
  problems,
  onPar,
  onReorder,
}: {
  par: string
  reorder: string
  unit: string
  problems: { par?: string; reorder?: string }
  onPar: (value: string) => void
  onReorder: (value: string) => void
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        label="Par"
        value={par}
        inputMode="decimal"
        autoComplete="off"
        suffix={unit}
        hint="What the store should hold."
        error={problems.par}
        onChange={(event) => onPar(event.target.value)}
        className="num max-lg:h-11"
      />
      <Field
        label="Reorder at"
        value={reorder}
        inputMode="decimal"
        autoComplete="off"
        suffix={unit}
        hint="At or below this, it's flagged."
        error={problems.reorder}
        onChange={(event) => onReorder(event.target.value)}
        className="num max-lg:h-11"
      />
    </div>
  )
}

function levelProblems(par: string, reorder: string) {
  const p = quantityOf(par)
  const r = quantityOf(reorder)
  return {
    ...(p ? {} : { par: 'Enter a number, 0 or more' }),
    ...(r ? {} : { reorder: 'Enter a number, 0 or more' }),
    ...(p && r && Number(r) > Number(p) ? { reorder: 'Reorder at must be at or below par' } : {}),
  }
}

export function AddItemDialog({
  storeId,
  storeName,
  held,
  onClose,
}: {
  storeId: string
  storeName: string
  held: readonly string[]
  onClose: () => void
}) {
  const refresh = useRefresh()
  const items = useQuery(orpc.stores.items.queryOptions({ input: { pageSize: 100 } }))
  const [itemId, setItemId] = useState('')
  const [par, setPar] = useState('')
  const [reorder, setReorder] = useState('')
  const [problems, setProblems] = useState<{ item?: string; par?: string; reorder?: string }>({})
  const options = (items.data?.items ?? [])
    .filter((item) => !item.archived && !held.includes(item.id))
    .map((item) => ({ value: item.id, label: `${item.name} · ${item.issueUnit}` }))
  const chosen = items.data?.items.find((item) => item.id === itemId)
  const save = useMutation({
    mutationFn: () =>
      api.stores.addItem({
        storeId,
        itemId,
        par: quantityOf(par) ?? '',
        reorder: quantityOf(reorder) ?? '',
      }),
    onSuccess: () => {
      refresh()
      toast.success(`${chosen?.name ?? 'Item'} added to ${storeName}`)
      onClose()
    },
  })
  return (
    <FormDialog
      title={`Add an item to ${storeName}`}
      description="Pick from the group's items. Changing a level never moves stock."
      submitLabel="Add to store"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const found = {
          ...(itemId ? {} : { item: 'Choose an item' }),
          ...levelProblems(par, reorder),
        }
        setProblems(found)
        if (Object.keys(found).length === 0) save.mutate()
      }}
      onClose={onClose}
    >
      <SelectField
        label="Item"
        value={itemId}
        options={options}
        placeholder={items.isPending ? 'Loading items' : 'Choose'}
        error={problems.item}
        hint={
          !items.isPending && options.length === 0
            ? 'Every item is in this store already. Add new items on the Items page.'
            : undefined
        }
        onChange={(event) => setItemId(event.target.value)}
      />
      <LevelFields
        par={par}
        reorder={reorder}
        unit={chosen?.issueUnit ?? ''}
        problems={problems}
        onPar={setPar}
        onReorder={setReorder}
      />
    </FormDialog>
  )
}

export function LevelsDialog({ line, onClose }: { line: StoreLine; onClose: () => void }) {
  const refresh = useRefresh()
  const [par, setPar] = useState(String(Number(line.par)))
  const [reorder, setReorder] = useState(String(Number(line.reorder)))
  const [problems, setProblems] = useState<{ par?: string; reorder?: string }>({})
  const save = useMutation({
    mutationFn: () =>
      api.stores.setLevels({
        storeItemId: line.storeItemId,
        par: quantityOf(par) ?? '',
        reorder: quantityOf(reorder) ?? '',
      }),
    onSuccess: () => {
      refresh()
      toast.success(`${line.name} levels saved`)
      onClose()
    },
  })
  return (
    <FormDialog
      title={`Levels · ${line.name}`}
      description="Changing a level never moves stock."
      submitLabel="Save levels"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const found = levelProblems(par, reorder)
        setProblems(found)
        if (Object.keys(found).length === 0) save.mutate()
      }}
      onClose={onClose}
    >
      <LevelFields
        par={par}
        reorder={reorder}
        unit={line.issueUnit}
        problems={problems}
        onPar={setPar}
        onReorder={setReorder}
      />
    </FormDialog>
  )
}

// A live hotel's opening stock changes stock the books already hold: it needs a reason.
export function OpeningDialog({
  line,
  live,
  onClose,
}: {
  line: StoreLine
  live: boolean
  onClose: () => void
}) {
  const refresh = useRefresh()
  const key = useRef(newId())
  const [quantity, setQuantity] = useState('')
  const [cost, setCost] = useState('')
  const [reason, setReason] = useState('')
  const [problems, setProblems] = useState<{ quantity?: string; cost?: string; reason?: string }>(
    {},
  )
  const q = quantityOf(quantity)
  const c = unitCostOf(cost)
  const save = useMutation({
    mutationFn: () =>
      api.stores.setOpening({
        storeItemId: line.storeItemId,
        quantity: q ?? '',
        unitCost: c ?? '',
        ...(live ? { reason: reason.trim() } : {}),
        idempotencyKey: key.current,
      }),
    onSuccess: () => {
      refresh()
      toast.success(`${line.name} opening stock saved`)
      onClose()
    },
    onError: () => {
      key.current = newId()
    },
  })
  return (
    <FormDialog
      title={`Opening stock · ${line.name}`}
      description="What's on the shelf at go-live. It's already in the ledger's opening balances, so no journal is posted."
      submitLabel="Save opening stock"
      pending={save.isPending}
      failure={save.error ? problemMessage(save.error) : undefined}
      onSubmit={() => {
        const found = {
          ...(q ? {} : { quantity: 'Enter a quantity, like 25' }),
          ...(c ? {} : { cost: 'Enter the cost per unit, like 4,800.00' }),
          ...(live && reason.trim().length < STOCK_REASON_MIN
            ? { reason: 'Say why in a few words' }
            : {}),
        }
        setProblems(found)
        if (Object.keys(found).length === 0) save.mutate()
      }}
      onClose={onClose}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Quantity"
          value={quantity}
          inputMode="decimal"
          autoComplete="off"
          suffix={line.issueUnit}
          error={problems.quantity}
          onChange={(event) => setQuantity(event.target.value)}
          className="num max-lg:h-11"
          data-autofocus
        />
        <Field
          label={`Cost per ${line.issueUnit}`}
          value={cost}
          prefix="₦"
          inputMode="decimal"
          autoComplete="off"
          error={problems.cost}
          onChange={(event) => setCost(event.target.value)}
          className="num max-lg:h-11"
        />
      </div>
      {q && c ? (
        <p className="num text-sm text-text-2">{`Value ${naira(stockValue(q, c))}`}</p>
      ) : null}
      {live ? (
        <Field
          label="Reason"
          name="reason"
          maxLength={200}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          hint="The hotel is live, so this shows on the owner's report."
          error={problems.reason}
        />
      ) : null}
    </FormDialog>
  )
}
