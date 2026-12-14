// The printed invoice (spec: "Invoices", "Tests → PDF"): text-and-structure snapshots from fixtures
// with a fixed clock, never bytes. Inclusive and exclusive stays, several tax lines, a void line, a
// moved-in charge, a payment already on the folio, amount in words, LPO, REPRINT and VOID.
import { amountInWords } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { invoiceText, renderInvoice } from './invoice.ts'
import { drawsFooter, invoiceFixture, pagesIn, usesNairaFont } from './pdf-testing.ts'

const original = { copy: 1, void: false }

describe('the printed invoice', () => {
  it('prints an inclusive stay with its taxes, a moved-in charge, a void, a deposit and the LPO', () => {
    expect(invoiceText(invoiceFixture(), original)).toMatchSnapshot()
  })

  it('marks the copy emailed with a reminder COPY, with no copy number (Stage 5 brick 4)', () => {
    const text = invoiceText(invoiceFixture(), { copy: 1, void: false, emailed: true })
    expect(text).toContain('COPY')
    expect(text.some((line) => line.includes('REPRINT'))).toBe(false)
    expect(text.at(-1)).not.toMatch(/Copy \d/)
  })

  it('shows what the inclusive prices include, from the stored tax lines', () => {
    const text = invoiceText(invoiceFixture(), original)
    expect(text).toContain(
      'Includes service charge 10% ₦32,988.01 · VAT 7.5% ₦27,215.11 · Lagos consumption tax 5% ₦18,143.41',
    )
    expect(text).toContain('Prices include service charge, VAT and Lagos consumption tax.')
    expect(text).toContain('Total ₦399,000.00')
    expect(text).toContain('Paid on the folio −₦50,000.00')
    expect(text).toContain('Total due ₦349,000.00')
    expect(text).toContain('23 Nov 2026 | Minibar · Void | 2 | −5,000.00')
    expect(text).toContain('22 Nov 2026 | Breakfast · Calabash · Moved from Folio A | 1 | 9,000.00')
  })

  it('names the issuer, bill-to, guest and references as the design (#21) after its changes', () => {
    const text = invoiceText(invoiceFixture(), original)
    expect(text.slice(0, 9)).toEqual([
      'Kora Victoria Island',
      'Kora Hospitality Ltd · RC 1184402',
      'TIN 21847390-0001 · VAT registered',
      'Plot 1412 Ahmadu Bello Way, Victoria Island, Eti-Osa, Lagos',
      'Invoice',
      'KHL-000119',
      'Issued 25 Nov 2026',
      'Due 25 Dec 2026 · 30 days',
      'Bill to',
    ])
    expect(text).toContain('LPO ACM-PO-77120')
    expect(text).toContain('Folio B · Acme Energy Ltd')
    expect(text).toContain('Account CL-0001')
    expect(text).toContain('22–25 Nov 2026 · 3 nights')
    expect(text).toContain('Use reference KHL-000119')
    expect(text).toContain('If you deduct withholding tax, send us the WHT credit note.')
    expect(text.at(-1)).toBe('Issued by Chiamaka Eze · 25 Nov 2026 07:41 · Page 1 of 1')
    expect(text.join('\n')).not.toMatch(/REPRINT|VOID|IRN|QR/)
  })

  it('shows taxes added on an exclusive stay, with no payment line when nothing was paid', () => {
    const data = invoiceFixture({
      pricesIncludeTaxes: false,
      payments: [],
      paid: '0.00',
      totalDue: '399000.00',
      amountInWords: amountInWords('399000.00'),
      lpoNumber: null,
    })
    const text = invoiceText(data, original)
    expect(text).toMatchSnapshot()
    expect(text).toContain(
      'Taxes added service charge 10% ₦32,988.01 · VAT 7.5% ₦27,215.11 · Lagos consumption tax 5% ₦18,143.41',
    )
    expect(text).toContain(
      'Prices exclude service charge, VAT and Lagos consumption tax, added above.',
    )
    expect(text).not.toContain('Payments on the folio')
    expect(text.join('\n')).not.toContain('Paid on the folio')
    expect(text.join('\n')).not.toContain('LPO')
  })

  it('writes the largest amount and kobo in words', () => {
    const data = invoiceFixture({
      totalDue: '999999999999.99',
      amountInWords: amountInWords('999999999999.99'),
    })
    const text = invoiceText(data, original)
    expect(text).toContain('Total due ₦999,999,999,999.99')
    expect(text).toContain(
      'Nine hundred and ninety-nine billion, nine hundred and ninety-nine million, nine hundred and ninety-nine thousand, nine hundred and ninety-nine naira and ninety-nine kobo only',
    )
    expect(amountInWords('390000.50')).toBe(
      'Three hundred and ninety thousand naira and fifty kobo only',
    )
  })

  it('says REPRINT · copy 2 on a later print and stamps VOID once voided', () => {
    const reprint = invoiceText(invoiceFixture(), { copy: 2, void: false })
    expect(reprint).toContain('REPRINT · copy 2')
    expect(reprint.at(-1)).toBe('Issued by Chiamaka Eze · 25 Nov 2026 07:41 · Copy 2 · Page 1 of 1')
    const voided = invoiceText(invoiceFixture(), { copy: 3, void: true })
    expect(voided[0]).toBe('VOID')
    expect(voided).toContain('REPRINT · copy 3')
  })

  it('leaves out the transfer block when the hotel has no guest transfer account', () => {
    const text = invoiceText(invoiceFixture({ payTo: null }), original)
    expect(text).not.toContain('Pay by transfer')
    expect(text).toContain('Use reference KHL-000119')
  })

  it('renders an A4 PDF with the ₦ font, over pages when the folio is long', async () => {
    const pdf = await renderInvoice(invoiceFixture(), { copy: 2, void: true })
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
    expect(usesNairaFont(pdf)).toBe(true)
    expect(drawsFooter(pdf)).toBe(true)
    expect(pagesIn(pdf)).toBe(1)
    const long = invoiceFixture({
      lines: Array.from({ length: 80 }, (_, i) => ({
        date: '2026-11-22',
        description: `Laundry · item ${i + 1}`,
        qty: 1,
        amount: '1500.00',
      })),
    })
    expect(pagesIn(await renderInvoice(long, original))).toBeGreaterThan(1)
  }, 30_000)
})
