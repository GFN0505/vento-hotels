// A payslip email (decision 0049): from no-reply with the company's name, in the company's look,
// a summary card of the net pay, the PDF still attached. The words are the ones it always had.
import { formatMoney, formatRateDate, monthLabel } from '@vento/shared'
import { companyBrand, type RenderedEmail, rendered } from './brand.ts'
import { card, heading, para, renderLayout } from './html.ts'

export function payslipEmail(input: {
  companyName: string
  firstName: string
  month: string
  net: string
  paidOn: string | null
}): RenderedEmail {
  const month = monthLabel(input.month)
  const net = formatMoney({ amount: input.net, currency: 'NGN' })
  const paid = input.paidOn ? formatRateDate(input.paidOn, true) : null
  const subject = `Your payslip for ${month} · ${input.companyName}`
  const text = [
    `Hello ${input.firstName},`,
    '',
    `Your payslip for ${month} is attached.`,
    `Net pay ${net}${paid ? `, paid on ${paid}` : ''}.`,
    '',
    'Questions about your pay? Ask HR.',
    input.companyName,
  ].join('\n')
  const brand = companyBrand(input.companyName)
  const html = renderLayout({
    brand,
    subject,
    preheader: `Your payslip for ${month} is attached.`,
    body: [
      heading(`Your payslip for ${month}`),
      para(`Hello ${input.firstName},`),
      para(`Your payslip for ${month} is attached.`),
      card({
        title: month,
        status: paid ? { text: 'Paid', tone: 'good' } : { text: 'Not paid yet', tone: 'neutral' },
        big: { label: 'Net pay', value: net },
        rows: paid ? [{ label: 'Paid on', value: paid }] : [],
      }),
      para('Questions about your pay? Ask HR.'),
      para(input.companyName),
    ],
  })
  return rendered(brand, { subject, text, html })
}
