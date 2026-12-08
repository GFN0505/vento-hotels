import type { MenuItem } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { formOf, newGroup, toInput } from './menu-model'

const ids = {
  hotel: '01930000-0000-7000-8000-000000000001',
  calabash: '01930000-0000-7000-8000-000000000002',
  pool: '01930000-0000-7000-8000-000000000003',
  category: '01930000-0000-7000-8000-000000000004',
  station: '01930000-0000-7000-8000-000000000005',
  item: '01930000-0000-7000-8000-000000000006',
  group: '01930000-0000-7000-8000-000000000007',
  option: '01930000-0000-7000-8000-000000000008',
}
const outlets = [{ id: ids.calabash }, { id: ids.pool }]
const defaults = { categoryId: ids.category, stationId: ids.station }

const lager: MenuItem = {
  id: ids.item,
  name: 'Star lager',
  categoryId: ids.category,
  stationId: ids.station,
  taxCategory: 'beverage',
  available: true,
  archived: false,
  photoUrl: null,
  prices: [
    { outletId: ids.calabash, price: '4000.00' },
    { outletId: ids.pool, price: '3500.00' },
  ],
  groups: [
    {
      id: ids.group,
      name: 'Serve',
      rule: 'one_optional',
      options: [{ id: ids.option, name: 'Chilled', price: '0.00' }],
    },
  ],
}

describe('the item form', () => {
  it('shows prices as typed and keeps group and choice ids', () => {
    const form = formOf(lager, defaults)
    expect(form.prices).toEqual({ [ids.calabash]: '4000', [ids.pool]: '3500' })
    expect(form.groups[0]).toMatchObject({
      id: ids.group,
      options: [{ id: ids.option, price: '0' }],
    })
  })

  it('sends only the outlets with a price, commas dropped, and the ids it knows', () => {
    const form = formOf(lager, defaults)
    form.prices[ids.pool] = ''
    form.prices[ids.calabash] = '4,500'
    const result = toInput(form, { propertyId: ids.hotel, id: ids.item, outlets })
    if (!('input' in result)) throw new Error('expected an input')
    expect(result.input.prices).toEqual([{ outletId: ids.calabash, price: '4500' }])
    expect(result.input.groups?.[0]).toMatchObject({ id: ids.group, options: [{ id: ids.option }] })
  })

  it('says what is wrong: no name, no price, a price of ₦0, an empty choice', () => {
    const empty = toInput(formOf(undefined, defaults), { propertyId: ids.hotel, outlets })
    expect(empty).toEqual({
      problems: expect.objectContaining({
        name: 'Give the item a name.',
        prices: 'Give it a price at one outlet at least.',
      }),
    })
    const zero = formOf(undefined, defaults)
    zero.name = 'Water'
    zero.prices[ids.pool] = '0'
    zero.groups = [newGroup()]
    const result = toInput(zero, { propertyId: ids.hotel, outlets })
    expect(result).toEqual({
      problems: expect.objectContaining({ price: { [ids.pool]: 'Enter a price above ₦0.' } }),
    })
    zero.prices[ids.pool] = '1000'
    const choice = toInput(zero, { propertyId: ids.hotel, outlets })
    expect('problems' in choice && choice.problems.groups).toBeTruthy()
  })
})
