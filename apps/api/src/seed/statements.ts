// The demo's statement files (spec: stage-1-payment-matching.md, "Demo seed"), dated from the seed's
// business date D: the Zenith ••••4471 statement for D−3 to D−1 and the Moniepoint report for D−1
// that Kunle imported at 08:30 on D, and the D statement the owner uploads, in Zenith's other export
// layout (so the Columns step shows). Brick 12 adds Acme Energy Ltd's two transfers to the imported
// statement (D−2, received to its city ledger; D−1, left for the owner). Everything is made up; the
// card column holds masked numbers only, to show they're never stored.
import { addDays, type BankMapping, type TerminalMapping } from '@vento/shared'
import { toCsv } from '../imports/csv.ts'
import { writeXlsx } from '../imports/xlsx.ts'

// Invented session references and RRN, the ones brick 10's folio seed gives the payments.
export const SEED_REFERENCES = {
  asante: '100004251125991235',
  okafor: '100004251126991236',
  shittuRrn: '412038877191',
} as const

const ddmmyyyy = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// "zenith-4471-25-nov-2026.xlsx" for D = 2026-11-25.
export const fixtureName = (D: string) =>
  `zenith-4471-${Number(D.slice(8, 10))}-${MONTHS[Number(D.slice(5, 7)) - 1]}-${D.slice(0, 4)}.xlsx`

export function zenithStatementCsv(D: string): string {
  return toCsv([
    ['Zenith Bank Plc · Account statement'],
    ['Account 0123454471', 'Kora Hospitality Ltd'],
    ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
    [ddmmyyyy(addDays(D, -3)), 'TRF FROM A.B. TRADING', '', '', '92,000.00', '4,307,300.00'],
    [ddmmyyyy(addDays(D, -3)), 'SMS ALERT CHARGES', '', '40.00', '', '4,307,260.00'],
    [ddmmyyyy(addDays(D, -2)), 'TRF FROM BALOGUN T', '', '', '85,000.00', '4,392,260.00'],
    [ddmmyyyy(addDays(D, -2)), 'ELECTRONIC MONEY TRANSFER LEVY', '', '50.00', '', '4,392,210.00'],
    // Brick 12: Acme's transfer, received to its city ledger by Kunle.
    [
      ddmmyyyy(addDays(D, -2)),
      'TRF FROM ACME ENERGY LTD CL-0001',
      '',
      '',
      '2,000,000.00',
      '6,392,210.00',
    ],
    // Brick 12: left unmatched for the owner, suggested for Acme by its invoice number.
    [
      ddmmyyyy(addDays(D, -1)),
      'ACME ENERGY LTD PYT KHL-000118',
      '',
      '',
      '540,000.00',
      '6,932,210.00',
    ],
    [
      ddmmyyyy(addDays(D, -1)),
      'NIP FRM OKAFOR NGOZI C',
      SEED_REFERENCES.okafor,
      '',
      '150,000.00',
      '7,082,210.00',
    ],
  ])
}

export const ZENITH_CSV_MAPPING: BankMapping = {
  kind: 'bank_statement',
  date: 'Date',
  dateFormat: 'DD/MM/YYYY',
  narration: 'Narration',
  amountMode: 'split',
  amountIn: 'Lodgements',
  amountOut: 'Withdrawals',
  amount: null,
  moneyInIs: 'positive',
  reference: 'Reference',
  balance: 'Balance',
  valueDate: null,
}

export function moniepointReportCsv(D: string): string {
  const day = ddmmyyyy(addDays(D, -1))
  return toCsv([
    ['Transaction Date', 'Terminal ID', 'RRN', 'Card', 'Amount', 'Fee', 'Settled Amount', 'Status'],
    [
      `${day} 09:48`,
      '2MPT4471',
      SEED_REFERENCES.shittuRrn,
      '539983******4417',
      '183,750.00',
      '100.00',
      '183,650.00',
      'Successful',
    ],
    [
      `${day} 21:09`,
      '2MPT4472',
      '412041190318',
      '506099******0213',
      '71,050.00',
      '0.00',
      '0.00',
      'Declined',
    ],
    [
      `${day} 21:14`,
      '2MPT4472',
      '412041190322',
      '506099******0213',
      '71,050.00',
      '100.00',
      '70,950.00',
      'Successful',
    ],
  ])
}

export const MONIEPOINT_MAPPING: TerminalMapping = {
  kind: 'terminal_report',
  dateTime: 'Transaction Date',
  dateFormat: 'DD/MM/YYYY',
  terminalId: 'Terminal ID',
  rrn: 'RRN',
  amount: 'Amount',
  fee: 'Fee',
  settled: 'Settled Amount',
  status: 'Status',
  successValues: ['Successful'],
}

// The file for the owner to upload: row 9 has a date that isn't real, row 10 is a debit. Its balances
// follow the imported statement's (brick 12's Acme lines included); its first row repeats the
// statement's last, so it shows as a duplicate.
export function zenithStatementXlsx(D: string): Buffer {
  const d = ddmmyyyy(D)
  const n = (value: string) => ({ number: value })
  return writeXlsx([
    ['Trans. Date', 'Value Date', 'Description', 'Debit', 'Credit', 'Balance'],
    [
      ddmmyyyy(addDays(D, -1)),
      ddmmyyyy(addDays(D, -1)),
      `NIP FRM OKAFOR NGOZI C ${SEED_REFERENCES.okafor}`,
      '',
      n('150000.00'),
      n('7082210.00'),
    ],
    [d, d, `NIP FRM KWAME ASANTE ${SEED_REFERENCES.asante}`, '', n('450000.00'), n('7532210.00')],
    [d, d, 'LUMIERE SARL INV 2611', '', n('200000.00'), n('7732210.00')],
    [d, d, 'LUMIERE SARL INV 2611 BAL', '', n('100000.00'), n('7832210.00')],
    [d, d, 'MONIEPOINT SETTLEMENT 2MPT4471', '', n('183650.00'), n('8015860.00')],
    [d, d, 'MONIEPOINT SETTLEMENT 2MPT4472', '', n('70950.00'), n('8086810.00')],
    [d, d, 'TRF FROM EKO CATERING', '', n('45000.00'), n('8131810.00')],
    ['31/11/2026', '31/11/2026', 'TRF FROM GREENFIELD EVENTS', '', n('12000.00'), n('8143810.00')],
    [d, d, 'SMS ALERT CHARGES', n('40.00'), '', n('8143770.00')],
  ])
}

export const ZENITH_XLSX_MAPPING: BankMapping = {
  kind: 'bank_statement',
  date: 'Trans. Date',
  dateFormat: 'DD/MM/YYYY',
  narration: 'Description',
  amountMode: 'split',
  amountIn: 'Credit',
  amountOut: 'Debit',
  amount: null,
  moneyInIs: 'positive',
  reference: null,
  balance: 'Balance',
  valueDate: 'Value Date',
}

// Brick 11b: Paystack's payout of D's demo Paystack payments, on the Zenith statement of D+1
// ("zenith-4471-paystack-26-nov-2026.csv" for D = 2026-11-25). Upload it on Cash › Matching: the
// line is set aside as a Paystack settlement by itself.
export const paystackFixtureName = (D: string) => {
  const next = addDays(D, 1)
  return `zenith-4471-paystack-${Number(next.slice(8, 10))}-${MONTHS[Number(next.slice(5, 7)) - 1]}-${next.slice(0, 4)}.csv`
}

export function paystackSettlementCsv(D: string, net: string): string {
  const shown = Number(net).toLocaleString('en-NG', { minimumFractionDigits: 2 })
  return toCsv([
    ['Zenith Bank Plc · Account statement'],
    ['Account 0123454471', 'Kora Hospitality Ltd'],
    ['Date', 'Narration', 'Reference', 'Withdrawals', 'Lodgements', 'Balance'],
    [ddmmyyyy(addDays(D, 1)), 'PAYSTACK SETTLEMENT KORA HOSPITALITY', '', '', shown, ''],
  ])
}
