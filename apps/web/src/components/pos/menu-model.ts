// The item sheet's form (spec: docs/specs/stage-3-outlets-and-menus.md): what is typed (prices as
// text, a blank price meaning "not sold there") turned into what the API takes, and back. Checked
// with the shared schemas, so the sheet and the server agree on every rule.
import {
  type MenuItem,
  type MenuTaxCategory,
  type ModifierRule,
  menuPriceSchema,
  type Outlet,
  type SaveItemInput,
  saveItemInputSchema,
} from '@vento/shared'

export type OptionForm = { key: string; id?: string | undefined; name: string; price: string }
export type GroupForm = {
  key: string
  id?: string | undefined
  name: string
  rule: ModifierRule
  options: OptionForm[]
}
export type ItemForm = {
  name: string
  categoryId: string
  stationId: string
  taxCategory: MenuTaxCategory
  available: boolean
  // By outlet id; blank means the outlet doesn't sell it.
  prices: Record<string, string>
  groups: GroupForm[]
}

let next = 0
export const formKey = () => `k${++next}`

// "24000.00" → "24000" in the field; "3500.50" stays.
const typed = (price: string) => price.replace(/\.00$/, '')
// "24,000" or " 24000 " → "24000".
export const cleanPrice = (value: string) => value.replaceAll(',', '').trim()

export function formOf(
  item: MenuItem | undefined,
  defaults: { categoryId: string; stationId: string },
): ItemForm {
  if (!item) {
    return {
      name: '',
      ...defaults,
      taxCategory: 'food',
      available: true,
      prices: {},
      groups: [],
    }
  }
  return {
    name: item.name,
    categoryId: item.categoryId,
    stationId: item.stationId,
    taxCategory: item.taxCategory,
    available: item.available,
    prices: Object.fromEntries(item.prices.map((p) => [p.outletId, typed(p.price)])),
    groups: item.groups.map((group) => ({
      key: formKey(),
      id: group.id,
      name: group.name,
      rule: group.rule,
      options: group.options.map((option) => ({
        key: formKey(),
        id: option.id,
        name: option.name,
        price: typed(option.price),
      })),
    })),
  }
}

export const newGroup = (): GroupForm => ({
  key: formKey(),
  name: '',
  rule: 'one_optional',
  options: [{ key: formKey(), name: '', price: '0' }],
})

export type FormProblems = {
  name?: string | undefined
  prices?: string | undefined
  // By outlet id.
  price: Record<string, string>
  groups?: string | undefined
}

// The request, or what's wrong with the form, in the schemas' own words.
export function toInput(
  form: ItemForm,
  context: { propertyId: string; id?: string | undefined; outlets: readonly Pick<Outlet, 'id'>[] },
): { input: SaveItemInput } | { problems: FormProblems } {
  const price: Record<string, string> = {}
  const prices: { outletId: string; price: string }[] = []
  for (const outlet of context.outlets) {
    const value = cleanPrice(form.prices[outlet.id] ?? '')
    if (!value) continue
    const parsed = menuPriceSchema.safeParse(value)
    if (!parsed.success) price[outlet.id] = parsed.error.issues[0]?.message ?? 'Check the price.'
    else prices.push({ outletId: outlet.id, price: value })
  }
  const input: SaveItemInput = {
    propertyId: context.propertyId,
    ...(context.id ? { id: context.id } : {}),
    name: form.name.trim(),
    categoryId: form.categoryId,
    stationId: form.stationId,
    taxCategory: form.taxCategory,
    available: form.available,
    prices,
    groups: form.groups.map((group) => ({
      ...(group.id ? { id: group.id } : {}),
      name: group.name.trim(),
      rule: group.rule,
      options: group.options.map((option) => ({
        ...(option.id ? { id: option.id } : {}),
        name: option.name.trim(),
        price: cleanPrice(option.price) || '0',
      })),
    })),
  }
  const parsed = saveItemInputSchema.safeParse(input)
  const issue = (path: string) =>
    parsed.success ? undefined : parsed.error.issues.find((i) => i.path[0] === path)?.message
  const problems: FormProblems = {
    name: issue('name'),
    prices: Object.keys(price).length ? undefined : issue('prices'),
    price,
    groups: issue('groups'),
  }
  if (problems.name || problems.prices || problems.groups || Object.keys(price).length) {
    return { problems }
  }
  return { input }
}
