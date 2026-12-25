// Every Vento email, rendered with the demo group's data (Kora Hotels Group), for tests and for
// `pnpm --filter @vento/api email:samples`, which sends them once to one address the owner names.
// Pure apart from the PDFs: no database, nothing sent from here.
import {
  DEFAULT_TEMPLATES,
  formatPhone,
  type OwnerReport,
  type PayslipData,
  REVIEW_OPT_OUT_LINE,
  renderTemplate,
  SAMPLE_VALUES,
} from '@vento/shared'
import { reminderEmail, statementEmail } from '../city-ledger/reminders/email.ts'
import { renderInvoice } from '../documents/invoice.ts'
import { renderPayslips } from '../documents/payslip.ts'
import { invoiceFixture, statementFixture } from '../documents/pdf-testing.ts'
import { renderPurchaseOrder } from '../documents/purchase-order.ts'
import { renderStatement } from '../documents/statement.ts'
import { htmlOf, subjectOf, textOf } from '../owner-report/send.ts'
import type { EmailAttachment, EmailMessage } from '../providers/email.ts'
import { koraLogo } from '../seed/logo.ts'
import { type HotelBrand, type RenderedEmail, rendered } from './brand.ts'
import { guestEmail } from './guest.ts'
import { nightAuditStoppedEmail, purchaseOrderEmail } from './hotel-ops.ts'
import { payslipEmail } from './payslip.ts'
import {
  confirmEmail,
  resetPassword,
  SECURITY_LINE,
  securityAlert,
  staffInvite,
  teamInvite,
} from './vento.ts'
import { ventoMark } from './vento-mark.ts'

const WEB = 'https://app.ventohotels.com'
const ORG = '01900000-0000-7000-8000-000000000001'
const VI = '01900000-0000-7000-8000-0000000000a1'

export const KORA_VI: HotelBrand = {
  kind: 'hotel',
  name: 'Kora Victoria Island',
  logo: { organizationId: ORG, uploadId: '01900000-0000-7000-8000-0000000000f1' },
  address: 'Plot 1412 Ahmadu Bello Way, Victoria Island, Lagos',
  phone: formatPhone('+2348034567890'),
  whatsapp: formatPhone('+2348034567890'),
  email: 'vi@kora.example',
}

const VALUES = {
  ...SAMPLE_VALUES,
  hotel_address: KORA_VI.address,
  hotel_phone: KORA_VI.phone,
  manage_link: 'https://ventohotels.com/book/manage/7QX2abcdEFGH1234',
}

const PAYSLIP: PayslipData = {
  company: {
    name: 'Kora Hospitality Ltd',
    lines: ['Plot 1412 Ahmadu Bello Way, Victoria Island, Lagos'],
  },
  month: '2026-11',
  monthLabel: 'November 2026',
  paidOn: '2026-11-28',
  employee: {
    fullName: 'Ngozi Eze',
    staffNumber: 'KH-0042',
    jobTitle: 'Front desk supervisor',
    department: 'Front office',
    startDate: '2024-03-01',
    bank: 'GTBank ••••0458',
    pfa: 'Stanbic IBTC Pension',
    state: 'Lagos',
  },
  earnings: [
    { name: 'Basic', amount: '250000.00' },
    { name: 'Housing', amount: '125000.00' },
    { name: 'Transport', amount: '75000.00' },
  ],
  gross: '450000.00',
  deductions: [
    { label: 'PAYE', amount: '19150.00' },
    { label: 'Pension (8%)', amount: '18000.00' },
  ],
  totalDeductions: '37150.00',
  net: '412850.00',
  employer: [{ label: 'Pension (10%)', amount: '22500.00' }],
  ytd: { gross: '4950000.00', paye: '210650.00', pension: '198000.00' },
  generatedOn: '2026-11-28',
}

export type Sample = { label: string; message: Omit<EmailMessage, 'to'> }

// A sample's logo attached as the provider would, without a database.
function attach(email: RenderedEmail, attachments?: EmailAttachment[]): Omit<EmailMessage, 'to'> {
  const { logo, ...rest } = email
  const content = logo?.kind === 'vento' ? ventoMark() : logo ? koraLogo() : null
  return {
    ...rest,
    ...(content ? { inlineImages: [{ cid: 'logo', contentType: 'image/png', content }] } : {}),
    ...(attachments ? { attachments } : {}),
  }
}

function guest(kind: 'confirmation' | 'pre_arrival' | 'review_request', test = false) {
  const texts = DEFAULT_TEMPLATES[kind]
  const subject = renderTemplate(texts.emailSubject, VALUES)
  return guestEmail({
    kind,
    subject: test ? `[Test] ${subject}` : subject,
    template: texts.emailText,
    values: VALUES,
    brand: KORA_VI,
    optOut:
      kind === 'review_request'
        ? { line: REVIEW_OPT_OUT_LINE, url: 'https://ventohotels.com/api/messages/opt-out/sample' }
        : undefined,
  })
}

export function sampleOwnerReport(): OwnerReport {
  const item = (extra: Partial<OwnerReport['groups'][number]['items'][number]>) => ({
    id: '01900000-0000-7000-8000-0000000000c1',
    title: 'Room 204 · Deluxe King',
    by: 'Chiamaka Eze',
    approvedBy: null,
    reason: null,
    amount: null,
    currency: 'NGN',
    sign: null,
    at: null,
    reservationId: null,
    opens: null,
    ...extra,
  })
  return {
    hotel: {
      id: VI,
      name: 'Kora Victoria Island',
      entityName: 'Kora Hospitality Ltd',
      businessDate: '2026-11-26',
      timeZone: 'Africa/Lagos',
    },
    date: '2026-11-25',
    lastClosed: '2026-11-25',
    state: 'closed',
    close: { closedAt: '2026-11-26T01:12:00.000Z', closedByName: 'Emeka Obi' },
    figures: {
      occupancyPercent: '71.4',
      occupied: 85,
      available: 119,
      adr: '159200.00',
      revpar: '113700.00',
      revenueNet: '18640000.00',
      taxes: '1398000.00',
      revenue: [],
      collected: [
        { label: 'Transfer', amount: '6200000.00' },
        { label: 'Card', amount: '2100000.00' },
        { label: 'Cash', amount: '640000.00' },
      ],
      collectedTotal: '8940000.00',
      refunded: '0.00',
      chargedToCompanies: '2160000.00',
    },
    groups: [
      {
        type: 'discount',
        label: 'Discounts',
        items: [
          item({
            title: 'Room 312 · 15% off · Adaeze Okafor (guest)',
            amount: '72000.00',
            approvedBy: 'Tunde Bello',
            reason: 'Returning corporate guest',
          }),
        ],
      },
      {
        type: 'void',
        label: 'Voids',
        items: [
          item({
            title: 'Room 118 · Minibar',
            by: 'Tunde Bello',
            amount: '18500.00',
            reason: 'Posted to the wrong room',
          }),
          item({ title: 'Restaurant check 0412', by: 'Tunde Bello', amount: '9200.00' }),
        ],
      },
    ],
    exceptions: 3,
    followUps: [],
    company: null,
  } as OwnerReport
}

// The twenty, in the owner's numbering.
export async function sampleEmails(): Promise<Sample[]> {
  const report = sampleOwnerReport()
  const reportLink = `${WEB}/leakage?hotel=${VI}&date=2026-11-25`
  const statement = statementFixture()
  const invoice = invoiceFixture()
  const account = { name: 'Acme Energy Ltd', number: 'CL-0001', contactName: 'Olumide Bassey' }
  const payTo = [
    { bank: 'Zenith Bank', accountName: 'Kora Hospitality Ltd', accountNumber: '1014471993' },
  ]
  const open = [
    { number: 'KHL-000117', amount: '1000000.00', dueDate: '2026-11-20', open: '1000000.00' },
    { number: 'KHL-000121', amount: '440000.00', dueDate: '2026-12-25', open: '440000.00' },
  ]
  const reminder = (
    kind: 'before_due' | 'due' | 'past_7' | 'past_30',
    dueDate: string,
    attached: boolean,
  ) =>
    reminderEmail({
      kind,
      companyName: 'Kora Hospitality Ltd',
      account,
      invoice: {
        number: attached ? 'KHL-000121' : 'VI/2610/0214',
        amount: '440000.00',
        dueDate,
        open: '440000.00',
      },
      payTo,
      attached,
      replyTo: 'accounts@kora.example',
    })
  const invoicePdf = async () => [
    {
      filename: 'Invoice KHL-000121.pdf',
      content: await renderInvoice(invoice, { copy: 1, void: false, emailed: true }),
    },
  ]
  const poData = {
    number: 'PO-VI-0042',
    orderDate: '2026-12-18',
    expectedDate: '2026-12-24',
    hotel: {
      name: 'Kora Victoria Island',
      address: KORA_VI.address,
      entityName: 'Kora Hospitality Ltd',
    },
    storeName: 'Main kitchen store',
    supplier: {
      name: 'Eko Fresh Foods Ltd',
      contactName: 'Bisi Adewale',
      phone: '+2348021112233',
      email: 'orders@ekofresh.example',
      address: '22 Adeniyi Jones Avenue, Ikeja, Lagos',
    },
    lines: [
      {
        name: 'Basmati rice',
        quantity: '10',
        unit: '25kg bag',
        price: '68000.00',
        value: '680000.00',
      },
      {
        name: 'Vegetable oil',
        quantity: '6',
        unit: '25L jerrycan',
        price: '52000.00',
        value: '312000.00',
      },
    ],
    total: '992000.00',
    note: null,
    raisedBy: 'Ifeoma Nnaji',
    approvedBy: 'Tunde Bello',
  }
  const transferSaid =
    "Tunde Bello changed the account Kora Victoria Island's guests pay transfers into, at 14:32 on 25 Nov 2026: Zenith Bank ••••1993 → GTBank ••••0458. Reason: New collections account."
  return [
    {
      label: '1 Confirm email',
      message: attach(confirmEmail(`${WEB}/api/auth/verify-email?token=sample`)),
    },
    {
      label: '2 Reset password',
      message: attach(resetPassword(`${WEB}/reset-password?token=sample`)),
    },
    {
      label: '3 Team invite',
      message: attach(
        teamInvite({
          inviter: 'Adaeze Okafor',
          group: 'Kora Hotels Group',
          role: 'Front desk',
          until: '1 Jan 2027',
          url: `${WEB}/join/sample-token`,
        }),
      ),
    },
    { label: '4 Booking confirmation', message: attach(guest('confirmation')) },
    { label: '5 Pre-arrival', message: attach(guest('pre_arrival')) },
    { label: '6 Review request', message: attach(guest('review_request')) },
    { label: '7 Send me a test', message: attach(guest('confirmation', true)) },
    {
      label: '8 Purchase order',
      message: attach(
        purchaseOrderEmail({
          brand: KORA_VI,
          number: poData.number,
          supplierName: poData.supplier.name,
          contactName: poData.supplier.contactName,
          storeName: poData.storeName,
          hotelName: poData.hotel.name,
          orderDate: poData.orderDate,
          expectedDate: poData.expectedDate,
          total: poData.total,
          lineCount: poData.lines.length,
        }),
        [{ filename: 'PO-VI-0042.pdf', content: await renderPurchaseOrder(poData) }],
      ),
    },
    {
      label: '9 Guest transfer account changed',
      message: attach(
        securityAlert({
          subject: 'Guest transfer account changed at Kora Victoria Island',
          text: `${transferSaid} See Payments: ${WEB}/settings/payments?hotel=${VI}`,
          title: 'Guest transfer account changed',
          body: [
            "Tunde Bello changed the account Kora Victoria Island's guests pay transfers into, at 14:32 on 25 Nov 2026.",
          ],
          rows: [
            { label: 'Hotel', value: 'Kora Victoria Island' },
            { label: 'Before', value: 'Zenith Bank ••••1993' },
            { label: 'Now', value: 'GTBank ••••0458', strong: true },
            { label: 'Changed by', value: 'Tunde Bello' },
            { label: 'Reason', value: 'New collections account' },
          ],
          button: { label: 'See Payments', url: `${WEB}/settings/payments?hotel=${VI}` },
        }),
      ),
    },
    {
      label: '10 Paystack changed',
      message: attach(
        securityAlert({
          subject: 'Paystack changed for Kora Hospitality Ltd',
          text: "Kora Hospitality Ltd's Paystack account was changed by Tunde Bello at 14:32. Guests' transfers now go to the Paystack account of 'Kora Hospitality'. If you didn't expect this, call Tunde now.",
          title: 'Paystack account changed',
          body: [
            "Kora Hospitality Ltd's Paystack account was changed by Tunde Bello at 14:32. Guests' transfers now go to the Paystack account of 'Kora Hospitality'.",
          ],
          rows: [
            { label: 'Company', value: 'Kora Hospitality Ltd' },
            { label: 'Transfers now go to', value: 'Kora Hospitality', strong: true },
            { label: 'Changed by', value: 'Tunde Bello' },
            { label: 'Time', value: '14:32' },
          ],
          button: { label: 'See Payments', url: `${WEB}/settings/payments?hotel=${VI}` },
          security: "If you didn't expect this, call Tunde now.",
        }),
      ),
    },
    {
      label: '11 Paystack disconnected',
      message: attach(
        securityAlert({
          subject: 'Paystack disconnected for Kora Hospitality Ltd',
          text: "Kora Hospitality Ltd's Paystack account was disconnected by Tunde Bello at 14:32. The desk now records transfers with a reference. If you didn't expect this, call Tunde now.",
          title: 'Paystack disconnected',
          body: [
            "Kora Hospitality Ltd's Paystack account was disconnected by Tunde Bello at 14:32. The desk now records transfers with a reference.",
          ],
          rows: [
            { label: 'Company', value: 'Kora Hospitality Ltd' },
            { label: 'Transfers now', value: 'Recorded at the desk with a reference' },
            { label: 'Changed by', value: 'Tunde Bello' },
            { label: 'Time', value: '14:32' },
          ],
          button: { label: 'See Payments', url: `${WEB}/settings/payments?hotel=${VI}` },
          security: "If you didn't expect this, call Tunde now.",
        }),
      ),
    },
    {
      label: '12 Supplier bank changed',
      message: attach(
        securityAlert({
          subject: 'Bank details changed for Eko Fresh Foods Ltd',
          text: `Ifeoma Nnaji changed the bank details of Eko Fresh Foods Ltd: Access Bank ••••2210 → Opay ••••7781. Check with the supplier before the next payment. See Suppliers: ${WEB}/finance/suppliers`,
          title: 'Supplier bank details changed',
          body: [
            'Ifeoma Nnaji changed the bank details of Eko Fresh Foods Ltd. Check with the supplier before the next payment.',
          ],
          rows: [
            { label: 'Supplier', value: 'Eko Fresh Foods Ltd' },
            { label: 'Before', value: 'Access Bank ••••2210' },
            { label: 'Now', value: 'Opay ••••7781', strong: true },
            { label: 'Changed by', value: 'Ifeoma Nnaji' },
          ],
          button: { label: 'See Suppliers', url: `${WEB}/finance/suppliers` },
        }),
      ),
    },
    {
      label: '13 Night audit stopped',
      message: attach(
        nightAuditStoppedEmail({
          brand: KORA_VI,
          hotelName: 'Kora Victoria Island',
          businessDate: '2026-11-25',
          message:
            "The day's figures don't reconcile (revenue ₦18,640,000.00, ledger ₦18,612,500.00). Business date not moved. Finance has been told.",
          link: `${WEB}/night-audit?hotel=${VI}`,
        }),
      ),
    },
    {
      label: "14 Owner's daily report",
      message: attach(
        rendered(KORA_VI, {
          subject: subjectOf(report),
          text: textOf(report, reportLink),
          html: htmlOf(report, reportLink, KORA_VI),
        }),
      ),
    },
    {
      label: '15 City ledger statement',
      message: attach(
        statementEmail({
          companyName: 'Kora Hospitality Ltd',
          account,
          from: '2026-10-01',
          to: '2026-11-25',
          balance: '2160000.00',
          open,
          payTo,
          replyTo: 'accounts@kora.example',
        }),
        [
          {
            filename: 'Statement CL-0001 2026-10-01 to 2026-11-25.pdf',
            content: await renderStatement(statement),
          },
        ],
      ),
    },
    {
      label: '16 Reminder 3 days before due',
      message: attach(reminder('before_due', '2026-12-28', true), await invoicePdf()),
    },
    {
      label: '17 Reminder due today',
      message: attach(reminder('due', '2026-12-25', true), await invoicePdf()),
    },
    {
      label: '18 Reminder 7 days overdue',
      message: attach(reminder('past_7', '2026-12-18', true), await invoicePdf()),
    },
    {
      label: '19 Reminder 30 days overdue (opening balance)',
      message: attach(reminder('past_30', '2026-11-25', false)),
    },
    {
      label: '20 Payslip',
      message: attach(
        payslipEmail({
          companyName: 'Kora Hospitality Ltd',
          firstName: 'Ngozi',
          month: '2026-11',
          net: '412850.00',
          paidOn: '2026-11-28',
        }),
        [
          {
            filename: 'Payslip KH-0042 November 2026.pdf',
            content: await renderPayslips([PAYSLIP]),
          },
        ],
      ),
    },
  ]
}

// Admin notices (not in the owner's twenty): staff invite and the owner-help alerts.
export function adminSamples(): Sample[] {
  return [
    {
      label: 'Admin · staff invite',
      message: attach(
        staffInvite({
          inviter: 'Seyi Adebayo',
          hours: 72,
          url: 'https://admin.ventohotels.com/join/sample',
        }),
      ),
    },
    {
      label: 'Admin · two-step off',
      message: attach(
        securityAlert({
          subject: 'Vento turned off two-step sign-in on your account',
          text: "Seyi Adebayo at Vento turned off two-step sign-in on your account, as you asked (lost phone). Sign in with your password, then set it up again in Settings.\nIf you didn't ask for this, call Vento at once.",
          title: 'Two-step sign-in is off',
          security: "If you didn't ask for this, call Vento at once.",
        }),
      ),
    },
  ]
}

export { SECURITY_LINE }
