// Test helpers for the city ledger's PDFs: fixtures (Kora's seed figures, fake people) and a look
// inside the rendered bytes for what text snapshots can't show (pages, the ₦ glyph's font).
import { constants, inflateSync } from 'node:zlib'
import type { InvoiceData, StatementData } from '@vento/shared'

function streams(pdf: Buffer): Buffer[] {
  const out: Buffer[] = []
  const text = pdf.toString('latin1')
  const pattern = /stream\r?\n/g
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = match.index + match[0].length
    const end = text.indexOf('endstream', start)
    if (end < 0) break
    try {
      out.push(inflateSync(pdf.subarray(start, end), { finishFlush: constants.Z_SYNC_FLUSH }))
    } catch {
      // Not every stream is compressed: skip it.
    }
    // Past "endstream", whose own "stream" isn't the start of another.
    pattern.lastIndex = end + 'endstream'.length
  }
  return out
}

// An embedded font maps a glyph to U+20A6 (its ToUnicode map), so ₦ prints as ₦ and not a box.
export const usesNairaFont = (pdf: Buffer): boolean =>
  streams(pdf).some((stream) => /<20a6>/i.test(stream.toString('latin1')))

// Something is drawn in the footer band (the bottom 52pt of A4, below the pages' 54pt padding):
// the issued/generated line with its page numbers. A page-level lineHeight silently drops it.
export const drawsFooter = (pdf: Buffer): boolean =>
  streams(pdf).some((stream) =>
    /1 0 0 1 [\d.]+ (79\d|8[0-3]\d)(\.\d+)? cm/.test(stream.toString('latin1')),
  )

export const pagesIn = (pdf: Buffer): number =>
  pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g)?.length ?? 0

// Mr Ajibola's 3 nights at Victoria Island on Folio B, with a breakfast moved in from Folio A, a
// voided minibar charge and a deposit taken before the company took the rest.
export function invoiceFixture(extra: Partial<InvoiceData> = {}): InvoiceData {
  return {
    number: 'KHL-000119',
    issueDate: '2026-11-25',
    dueDate: '2026-12-25',
    termsDays: 30,
    lpoNumber: 'ACM-PO-77120',
    issuer: {
      hotelName: 'Kora Victoria Island',
      hotelAddress: 'Plot 1412 Ahmadu Bello Way, Victoria Island, Eti-Osa, Lagos',
      entityName: 'Kora Hospitality Ltd',
      rcNumber: 'RC 1184402',
      tin: '21847390-0001',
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
    lines: [
      { date: '2026-11-22', description: 'Room night · 22 Nov', qty: 1, amount: '130000.00' },
      {
        date: '2026-11-22',
        description: 'Breakfast · Calabash · Moved from Folio A',
        qty: 1,
        amount: '9000.00',
      },
      { date: '2026-11-23', description: 'Room night · 23 Nov', qty: 1, amount: '130000.00' },
      { date: '2026-11-23', description: 'Minibar', qty: 2, amount: '5000.00' },
      { date: '2026-11-23', description: 'Minibar · Void', qty: 2, amount: '-5000.00' },
      { date: '2026-11-24', description: 'Room night · 24 Nov', qty: 1, amount: '130000.00' },
    ],
    payments: [{ date: '2026-11-22', description: 'Deposit · Transfer', amount: '50000.00' }],
    total: '399000.00',
    taxes: [
      { name: 'Service charge', ratePercent: '10', amount: '32988.01' },
      { name: 'VAT', ratePercent: '7.5', amount: '27215.11' },
      { name: 'Lagos consumption tax', ratePercent: '5', amount: '18143.41' },
    ],
    pricesIncludeTaxes: true,
    paid: '50000.00',
    totalDue: '349000.00',
    amountInWords: 'Three hundred and forty-nine thousand naira only',
    payTo: {
      bank: 'Zenith Bank',
      accountNumber: '0123454471',
      accountName: 'Kora Hospitality Ltd',
    },
    issuedBy: 'Chiamaka Eze',
    issuedAt: '2026-11-25T06:41:00.000Z',
    timeZone: 'Africa/Lagos',
    ...extra,
  }
}

const zenith = {
  bank: 'Zenith Bank',
  accountNumber: '0123454471',
  accountName: 'Kora Hospitality Ltd',
}

// Acme's statement with Kora Hospitality Ltd for 1 Oct – 25 Nov 2026: an opening balance from the
// old system, invoices from both Lagos hotels, a void and a receipt, money in every ageing bucket.
export function statementFixture(extra: Partial<StatementData> = {}): StatementData {
  return {
    issuer: { entityName: 'Kora Hospitality Ltd', rcNumber: 'RC 1184402', tin: '21847390-0001' },
    account: {
      name: 'Acme Energy Ltd',
      number: 'CL-0001',
      billingAddress: '14 Adeola Odeku Street, Victoria Island, Lagos',
      contactName: 'Olumide Bassey',
      creditLimit: '15000000.00',
      termsDays: 30,
    },
    from: '2026-10-01',
    to: '2026-11-25',
    issuedOn: '2026-11-25',
    openingBalance: '980000.00',
    lines: [
      {
        date: '2026-10-12',
        reference: 'VI/2610/0214',
        detail: 'Opening balance',
        charges: '1720000.00',
        payments: null,
        balance: '2700000.00',
      },
      {
        date: '2026-10-20',
        reference: 'FT2610200091',
        detail: 'Transfer received · Zenith ••••4471',
        charges: null,
        payments: '980000.00',
        balance: '1720000.00',
      },
      {
        date: '2026-11-19',
        reference: 'KHL-000118',
        detail: 'E. Ugo · IKJ · 4 nights',
        charges: '440000.00',
        payments: null,
        balance: '2160000.00',
      },
      {
        date: '2026-11-25',
        reference: 'KHL-000119',
        detail: 'K. Ajibola · VI · 3 nights',
        charges: '390000.00',
        payments: null,
        balance: '2550000.00',
      },
      {
        date: '2026-11-25',
        reference: 'KHL-000119',
        detail: 'Void · K. Ajibola · VI · 3 nights',
        charges: '-390000.00',
        payments: null,
        balance: '2160000.00',
      },
    ],
    closingBalance: '2160000.00',
    ageing: {
      d0_30: '440000.00',
      d31_60: '1000000.00',
      d61_90: '500000.00',
      d90: '220000.00',
      pastTerms: '1720000.00',
      credit: '0.00',
      total: '2160000.00',
    },
    payTo: [{ ...zenith, hotels: ['Kora Ikeja GRA', 'Kora Victoria Island'] }],
    generatedLine: 'Generated by Vento · 25 Nov 2026 12:04 · Kunle Ade',
    timeZone: 'Africa/Lagos',
    ...extra,
  }
}
