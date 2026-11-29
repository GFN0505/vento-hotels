// The invoice's frozen content hash (spec: "Frozen"): canonical JSON, so the same snapshot always
// hashes the same whatever the key order, and any change to its content changes the hash.
import type { InvoiceData } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { canonicalJson, contentHashOf } from './invoices.ts'

const data: InvoiceData = {
  number: 'KHL-000119',
  issueDate: '2026-11-25',
  dueDate: '2026-12-25',
  termsDays: 30,
  lpoNumber: 'ACM-PO-77120',
  issuer: {
    hotelName: 'Kora Victoria Island',
    hotelAddress: 'Adeola Odeku St, Victoria Island',
    entityName: 'Kora Hospitality Ltd',
    rcNumber: 'RC 1234567',
    tin: '12345678-0001',
    vatRegistered: true,
  },
  billTo: {
    name: 'Acme Energy Ltd',
    accountNumber: 'CL-0001',
    billingAddress: '14 Adeola Odeku Street, Victoria Island, Lagos',
    tin: '10293847-0001',
    rcNumber: '845512',
    contactName: 'Olumide Bassey',
  },
  stay: {
    guestName: 'Mr Kayode Ajibola',
    roomNumber: '405',
    roomTypeName: 'Deluxe King',
    arrival: '2026-11-22',
    departure: '2026-11-25',
    nights: 3,
    bookingNumber: 'VI-2611-0471',
    folioNumber: 'VI-2611-0471-B',
    folioLabel: 'Folio B · Acme Energy Ltd',
  },
  lines: [{ date: '2026-11-25', description: 'Room night · 22 Nov', qty: 1, amount: '130000.00' }],
  payments: [],
  total: '130000.00',
  taxes: [{ name: 'VAT', ratePercent: '7.5', amount: '8000.00' }],
  pricesIncludeTaxes: true,
  paid: '0.00',
  totalDue: '130000.00',
  amountInWords: 'One hundred and thirty thousand naira only',
  payTo: { bank: 'Zenith Bank', accountNumber: '0123454471', accountName: 'Kora Hospitality Ltd' },
  issuedBy: 'Chiamaka Eze',
  issuedAt: '2026-11-25T06:41:00.000Z',
  timeZone: 'Africa/Lagos',
}

describe('the invoice content hash', () => {
  it('is the same whatever the key order', () => {
    const shuffled = JSON.parse(
      JSON.stringify(Object.fromEntries(Object.entries(data).reverse())),
    ) as InvoiceData
    expect(contentHashOf(shuffled)).toBe(contentHashOf(data))
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}')
  })

  it('changes with any change of content', () => {
    expect(contentHashOf({ ...data, totalDue: '130000.01' })).not.toBe(contentHashOf(data))
    expect(contentHashOf({ ...data, lpoNumber: null })).not.toBe(contentHashOf(data))
    expect(contentHashOf(data)).toMatch(/^[0-9a-f]{64}$/)
  })
})
