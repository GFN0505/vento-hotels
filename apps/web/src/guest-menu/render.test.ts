import type { GuestMenu } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { EXCLUSIVE_NOTE, INCLUSIVE_NOTE, renderMenu, renderMissing } from './render'

const menu: GuestMenu = {
  hotel: 'Kora Victoria Island',
  outlet: 'Calabash restaurant',
  kind: 'restaurant',
  pricesIncludeTaxes: true,
  categories: [
    {
      name: 'Mains',
      items: [
        {
          name: 'Grilled tilapia',
          photo: '/api/guest-menu/photos/AbCdEfGhIjKlMnOp.jpg',
          price: '24000.00',
          priceText: '₦24,000',
          groups: [
            {
              name: 'Side',
              rule: 'one_optional',
              options: [{ name: 'Fried plantain', price: '3000.00', priceText: '+₦3,000' }],
            },
            {
              name: 'Preparation',
              rule: 'any',
              options: [{ name: 'Extra pepper', price: '0.00', priceText: '' }],
            },
          ],
        },
      ],
    },
    {
      name: 'Drinks',
      items: [{ name: 'Chapman', price: '6000.00', priceText: '₦6,000', groups: [], photo: null }],
    },
  ],
}

describe('the guest menu page', () => {
  it('draws the outlet, categories with jump links, items, prices and options', () => {
    const html = renderMenu(menu)
    expect(html).toContain('Calabash restaurant</h1>')
    expect(html).toContain('href="#c1"')
    expect(html).toContain('id="c2"')
    expect(html).toContain('₦24,000')
    expect(html).toContain('Fried plantain <span class="num">+₦3,000</span>')
    expect(html).toContain('(optional)')
    expect(html).toContain('(add any)')
    expect(html).toContain(INCLUSIVE_NOTE)
    expect(html).not.toContain(EXCLUSIVE_NOTE)
  })

  it('says at the top when prices exclude taxes', () => {
    const html = renderMenu({ ...menu, pricesIncludeTaxes: false })
    expect(html.indexOf(EXCLUSIVE_NOTE)).toBeLessThan(html.indexOf('Mains'))
    expect(html).not.toContain(INCLUSIVE_NOTE)
  })

  it('escapes everything the hotel typed', () => {
    const html = renderMenu({ ...menu, outlet: '<img src=x onerror=alert(1)>', hotel: 'A & "B"' })
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).toContain('A &amp; &quot;B&quot;')
  })

  it("shows a dish's photo lazily beside it, and nothing for a dish without one", () => {
    const html = renderMenu(menu)
    expect(html).toContain(
      '<img src="/api/guest-menu/photos/AbCdEfGhIjKlMnOp.jpg" alt="" width="80" height="80" loading="lazy"',
    )
    expect(html.match(/<img /g)).toHaveLength(1)
  })

  it('has no jump links for one category, and a note for an empty menu', () => {
    expect(renderMenu({ ...menu, categories: menu.categories.slice(0, 1) })).not.toContain('<nav')
    expect(renderMenu({ ...menu, categories: [] })).toContain('The menu is being updated')
    expect(renderMissing()).toContain("This menu isn't available")
  })
})
