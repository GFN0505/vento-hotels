// The emails' fixed text (spec: "The email"), plain so nothing in it an email client can hide: the
// account, the invoice number(s), amount, due date and amount open, and how to pay (the company's
// bank accounts for collections and the reference to use). Never a folio line or a guest's extras.
// Pure, so the words are tested without a database.
import {
  dayAndMonth,
  formatMoney,
  formatRateDate,
  messageSubject,
  type ReminderKind,
  statementPeriodWords,
} from '@vento/shared'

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
}): { subject: string; text: string } {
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
  return {
    subject: messageSubject({
      kind: 'statement',
      companyName: input.companyName,
      from: input.from,
      to: input.to,
    }),
    text: lines.join('\n'),
  }
}

export function reminderEmail(input: {
  kind: ReminderKind
  companyName: string
  account: LetterAccount
  invoice: OpenInvoice
  payTo: readonly PayTo[]
  attached: boolean
}): { subject: string; text: string } {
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
  return {
    subject: messageSubject({
      kind: input.kind,
      invoiceNumber: invoice.number,
      dueDate: invoice.dueDate,
    }),
    text: lines.join('\n'),
  }
}
