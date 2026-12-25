// A hotel's operational emails in its own look (decision 0049): a purchase order to a supplier
// (the PDF attached) and "night audit stopped" to finance and owners. Same words as before; dates
// are written out ("24 Dec 2026"), never "2026-12-24".
import { formatMoney, formatRateDate } from '@vento/shared'
import { type HotelBrand, type RenderedEmail, rendered } from './brand.ts'
import { card, heading, para, renderLayout } from './html.ts'

export function purchaseOrderEmail(input: {
  brand: HotelBrand
  number: string
  supplierName: string
  contactName: string | null
  storeName: string
  hotelName: string
  orderDate: string
  expectedDate: string | null
  total: string
  lineCount: number
}): RenderedEmail {
  const by = input.expectedDate ? ` by ${formatRateDate(input.expectedDate)}` : ''
  const first = `Please find attached our purchase order ${input.number} for delivery to ${input.storeName}, ${input.hotelName}${by}.`
  const second = `Please quote ${input.number} on your delivery note and invoice.`
  const greeting = `Dear ${input.contactName ?? input.supplierName},`
  const subject = `Purchase order ${input.number} from ${input.hotelName}`
  const total = formatMoney({ amount: input.total, currency: 'NGN' })
  const lines = `${input.lineCount} ${input.lineCount === 1 ? 'line' : 'lines'}`
  const summary = `Order ${input.number} · dated ${formatRateDate(input.orderDate)} · ${lines} · total ${total}`
  const text = [greeting, '', first, summary, second, '', input.hotelName].join('\n')
  const html = renderLayout({
    brand: input.brand,
    subject,
    preheader: first,
    body: [
      heading(`Purchase order ${input.number}`),
      para(greeting),
      para(first),
      card({
        title: 'Order',
        rows: [
          { label: 'Order number', value: input.number, strong: true },
          { label: 'Order date', value: formatRateDate(input.orderDate) },
          ...(input.expectedDate
            ? [{ label: 'Deliver by', value: formatRateDate(input.expectedDate) }]
            : []),
          { label: 'Deliver to', value: `${input.storeName}, ${input.hotelName}` },
          { label: 'Lines', value: String(input.lineCount) },
          { label: 'Total', value: total, strong: true },
        ],
      }),
      para(second),
      para('The order is attached as a PDF.', { muted: true, size: 14 }),
      para(input.hotelName),
    ],
  })
  return rendered(input.brand, { subject, text, html })
}

export function nightAuditStoppedEmail(input: {
  brand: HotelBrand | null
  hotelName: string
  businessDate: string
  message: string
  link: string | null
}): RenderedEmail {
  const date = formatRateDate(input.businessDate)
  const subject = `Night audit for ${date} at ${input.hotelName} stopped`
  const tail = 'Open Night audit in Vento to see the run. Nothing was charged twice.'
  const text = `${subject}.\n\n${input.message}\n\n${tail}`
  const brand: HotelBrand = input.brand ?? {
    kind: 'hotel',
    name: input.hotelName,
    logo: null,
    address: null,
    phone: null,
    whatsapp: null,
    email: null,
  }
  const html = renderLayout({
    brand,
    subject,
    preheader: input.message,
    body: [
      heading('Night audit stopped'),
      card({
        status: { text: 'Stopped', tone: 'bad' },
        rows: [
          { label: 'Hotel', value: input.hotelName },
          { label: 'Business date', value: date, strong: true },
        ],
      }),
      para(input.message),
      para('Nothing was charged twice.'),
    ],
    button: input.link ? { label: 'Open Night audit', url: input.link } : null,
  })
  return rendered(brand, { subject, text, html })
}
