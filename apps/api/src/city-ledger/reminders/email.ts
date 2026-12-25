// The emails' fixed text (spec: "The email"), plain so nothing in it an email client can hide: the
// account, the invoice number(s), amount, due date and amount open, and how to pay (the company's
// bank accounts for collections and the reference to use). Never a folio line or a guest's extras.
// Pure, so the words are tested without a database.
import {
  dayAndMonth,
  dec,
  formatMoney,
  formatRateDate,
  messageSubject,
  type ReminderKind,
  statementPeriodWords,
} from '@vento/shared'
import { companyBrand, type RenderedEmail, rendered } from '../../email/brand.ts'
import {
  card,
  heading,
  itemList,
  note,
  para,
  renderLayout,
  subheading,
  type Tone,
} from '../../email/html.ts'

export type PayTo = { bank: string; accountNumber: string; accountName: string }
export type OpenInvoice = { number: string; amount: string; dueDate: string; open: string }
export type LetterAccount = { name: string; number: string; contactName: string | null }

// A long list stops here; the statement attached has every line.
const MAX_LISTED = 20

const naira = (amount: string) => formatMoney({ amount, currency: 'NGN' })
const greeting = (account: LetterAccount) =>
  `Dear ${account.contactName?.trim() || `${account.name} accounts team`},`

function howToPay(payTo: readonly PayTo[], reference: string): string[] {
  if (payTo.length === 0) {
    return [
      'How to pay',
      `Reply to this email for our bank details. Use ${reference} as the reference.`,
    ]
  }
  return [
    'How to pay',
    'Pay by transfer to:',
    ...payTo.map((p) => `${p.bank} · ${p.accountName} · ${p.accountNumber}`),
    `Use ${reference} as the reference.`,
  ]
}

// The same "How to pay" as the text, in a quiet box.
function howToPayHtml(payTo: readonly PayTo[], reference: string): string[] {
  const lines =
    payTo.length === 0
      ? [`Reply to this email for our bank details. Use ${reference} as the reference.`]
      : [
          'Pay by transfer to:',
          ...payTo.map((p) => `${p.bank} · ${p.accountName} · ${p.accountNumber}`),
          `Use ${reference} as the reference.`,
        ]
  return [subheading('How to pay'), note(para(lines.join('\n'), { size: 14 }))]
}

const closingHtml = (companyName: string) => [
  para('If you have paid already, thank you. Reply to this email with any questions.'),
  para(companyName),
]

const closing = (companyName: string) => [
  'If you have paid already, thank you. Reply to this email with any questions.',
  '',
  companyName,
]

export function statementEmail(input: {
  companyName: string
  account: LetterAccount
  from: string
  to: string
  balance: string
  open: readonly OpenInvoice[]
  payTo: readonly PayTo[]
  replyTo?: string | undefined
}): RenderedEmail {
  const { account, open } = input
  const listed = open.slice(0, MAX_LISTED)
  const more = open.length - listed.length
  const reference = open.length === 1 ? (open[0]?.number ?? account.number) : 'the invoice number'
  const lines = [
    greeting(account),
    '',
    `Your statement of account from ${input.companyName} for ${statementPeriodWords(input.from, input.to)} is attached.`,
    '',
    `Account: ${account.name} · ${account.number}`,
    `Balance due: ${naira(input.balance)}`,
    '',
  ]
  if (listed.length > 0) {
    lines.push('Open invoices')
    for (const invoice of listed) {
      lines.push(
        `- ${invoice.number} · ${naira(invoice.amount)} · due ${formatRateDate(invoice.dueDate)} · ${naira(invoice.open)} open`,
      )
    }
    if (more > 0) lines.push(`- and ${more} more on the statement`)
    lines.push('')
  }
  lines.push(...howToPay(input.payTo, reference), '', ...closing(input.companyName))
  const subject = messageSubject({
    kind: 'statement',
    companyName: input.companyName,
    from: input.from,
    to: input.to,
  })
  const brand = companyBrand(input.companyName, { email: input.replyTo ?? null })
  const period = statementPeriodWords(input.from, input.to)
  const intro = `Your statement of account from ${input.companyName} for ${period} is attached.`
  const body = [
    heading('Statement of account'),
    para(greeting(account)),
    para(intro),
    card({
      title: period,
      status: dec0(input.balance)
        ? { text: 'Nothing due', tone: 'good' }
        : { text: 'Balance due', tone: 'warn' },
      big: { label: 'Balance due', value: naira(input.balance) },
      rows: [
        { label: 'Account', value: `${account.name} · ${account.number}` },
        { label: 'Open invoices', value: String(open.length) },
      ],
    }),
  ]
  if (listed.length > 0) {
    body.push(subheading('Open invoices'))
    body.push(
      itemList([
        ...listed.map((invoice) => ({
          title: invoice.number,
          detail: `${naira(invoice.amount)} · due ${formatRateDate(invoice.dueDate)}`,
          amount: `${naira(invoice.open)} open`,
        })),
        ...(more > 0 ? [{ title: `and ${more} more on the statement` }] : []),
      ]),
    )
  }
  body.push(...howToPayHtml(input.payTo, reference))
  body.push(para('The statement is attached as a PDF.', { muted: true, size: 14 }))
  body.push(...closingHtml(input.companyName))
  const html = renderLayout({ brand, subject, preheader: intro, body })
  return rendered(brand, { subject, text: lines.join('\n'), html })
}

// Zero or a credit: nothing to pay.
const dec0 = (amount: string) => dec(amount).lessThanOrEqualTo(0)

const REMINDER_STATUS: Record<ReminderKind, { text: string; tone: Tone }> = {
  before_due: { text: 'Due soon', tone: 'neutral' },
  due: { text: 'Due today', tone: 'warn' },
  past_7: { text: 'Overdue', tone: 'bad' },
  past_30: { text: 'Overdue', tone: 'bad' },
}

export function reminderEmail(input: {
  kind: ReminderKind
  companyName: string
  account: LetterAccount
  invoice: OpenInvoice
  payTo: readonly PayTo[]
  attached: boolean
  replyTo?: string | undefined
}): RenderedEmail {
  const { invoice, account } = input
  const due = `${dayAndMonth(invoice.dueDate)} ${invoice.dueDate.slice(0, 4)}`
  const opening =
    input.kind === 'before_due'
      ? `Invoice ${invoice.number} for ${account.name} (${account.number}) is due on ${due}.`
      : input.kind === 'due'
        ? `Invoice ${invoice.number} for ${account.name} (${account.number}) is due today.`
        : `Invoice ${invoice.number} for ${account.name} (${account.number}) was due on ${due} and is overdue.`
  const lines = [
    greeting(account),
    '',
    opening,
    '',
    `Invoice: ${invoice.number}`,
    `Amount: ${naira(invoice.amount)}`,
    `Due date: ${formatRateDate(invoice.dueDate)}`,
    `Amount open: ${naira(invoice.open)}`,
    '',
    ...howToPay(input.payTo, invoice.number),
    '',
    ...(input.attached ? ['A copy of the invoice is attached.', ''] : []),
    ...closing(input.companyName),
  ]
  const subject = messageSubject({
    kind: input.kind,
    invoiceNumber: invoice.number,
    dueDate: invoice.dueDate,
  })
  const brand = companyBrand(input.companyName, { email: input.replyTo ?? null })
  const body = [
    heading(
      input.kind === 'before_due'
        ? 'Payment reminder'
        : input.kind === 'due'
          ? 'Due today'
          : 'Overdue invoice',
    ),
    para(greeting(account)),
    para(opening),
    card({
      title: `Invoice ${invoice.number}`,
      status: REMINDER_STATUS[input.kind],
      big: { label: 'Amount open', value: naira(invoice.open) },
      rows: [
        { label: 'Invoice', value: invoice.number },
        { label: 'Amount', value: naira(invoice.amount) },
        { label: 'Due date', value: formatRateDate(invoice.dueDate), strong: true },
        { label: 'Account', value: `${account.name} · ${account.number}` },
      ],
    }),
    ...howToPayHtml(input.payTo, invoice.number),
    ...(input.attached
      ? [para('A copy of the invoice is attached.', { muted: true, size: 14 })]
      : []),
    ...closingHtml(input.companyName),
  ]
  const html = renderLayout({ brand, subject, preheader: opening, body })
  return rendered(brand, { subject, text: lines.join('\n'), html })
}
