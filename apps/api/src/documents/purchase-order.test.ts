// The printed purchase order (Stage 5 brick 10, "Send"): text from a fixture, never bytes; one A4
// page with the ₦ font.
import { describe, expect, it } from 'vitest'
import { pagesIn, usesNairaFont } from './pdf-testing.ts'
import { type PurchaseOrderData, purchaseOrderText, renderPurchaseOrder } from './purchase-order.ts'

function fixture(extra: Partial<PurchaseOrderData> = {}): PurchaseOrderData {
  return {
    number: 'PO-VI-0001',
    orderDate: '2026-12-14',
    expectedDate: '2026-12-16',
    hotel: {
      name: 'Kora Victoria Island',
      address: '12 Adeola Odeku Street, Victoria Island, Lagos',
      entityName: 'Kora Hospitality Ltd',
    },
    storeName: 'Kitchen store',
    supplier: {
      name: 'Bariga Fresh Fish Ltd',
      contactName: 'Mrs Bisi Ojo',
      phone: '08031234567',
      email: 'orders@bariga-fish.example.test',
      address: 'Bariga Fish Market, Lagos',
    },
    lines: [
      {
        name: 'Tilapia (whole)',
        quantity: '3',
        unit: 'carton',
        price: '50000.00',
        value: '150000.00',
      },
      {
        name: 'Croaker (whole)',
        quantity: '2',
        unit: 'carton',
        price: '55000.00',
        value: '110000.00',
      },
    ],
    total: '260000.00',
    note: 'Deliver to the back gate before 10am.',
    raisedBy: 'Musa Danladi',
    approvedBy: 'Tunde Bello',
    ...extra,
  }
}

describe('the printed purchase order', () => {
  it('names the order, the supplier, where to deliver, the lines at their prices and who approved it', () => {
    const text = purchaseOrderText(fixture())
    expect(text).toContain('Purchase order')
    expect(text).toContain('PO-VI-0001')
    expect(text).toContain('Dated 14 Dec 2026')
    expect(text).toContain('Deliver by 16 Dec 2026')
    expect(text).toContain('Attn: Mrs Bisi Ojo')
    expect(text).toContain('Kitchen store')
    expect(text).toContain('Item | Quantity | Price ₦ | Amount ₦')
    expect(text).toContain('Tilapia (whole) | 3 carton | 50,000.00 | 150,000.00')
    expect(text).toContain('Total ₦260,000.00')
    expect(text).toContain('Deliver to the back gate before 10am.')
    expect(text.at(-1)).toBe('Raised by Musa Danladi · Approved by Tunde Bello')
  })

  it('leaves out what it doesn’t have', () => {
    const text = purchaseOrderText(fixture({ expectedDate: null, note: null }))
    expect(text.join('\n')).not.toMatch(/Deliver by|Note/)
  })

  it('renders one A4 page with the ₦ font', async () => {
    const pdf = await renderPurchaseOrder(fixture())
    expect(usesNairaFont(pdf)).toBe(true)
    expect(pagesIn(pdf)).toBe(1)
  })
})
