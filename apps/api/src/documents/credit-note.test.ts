// The printed credit note (Stage 5 brick 3, "Tests → PDF"): text from a fixture snapshot, never
// bytes; REPRINT on copies after the first; an A4 PDF with the ₦ font.
import { amountInWords, type CreditNoteData } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { creditNoteText, renderCreditNote } from './credit-note.ts'
import { invoiceFixture, pagesIn, usesNairaFont } from './pdf-testing.ts'

function fixture(): CreditNoteData {
  const invoice = invoiceFixture()
  return {
    number: 'KHL-CN-000001',
    issueDate: '2026-12-02',
    invoice: { number: 'KHL-000120', issueDate: '2026-11-19', amount: '540000.00' },
    issuer: invoice.issuer,
    billTo: invoice.billTo,
    guestName: 'Mr Kwame Mensah',
    stayLabel: 'Room 305 · 16–19 Nov 2026 · Folio B · Acme Energy Ltd',
    reason: 'Rate correction',
    lines: [
      { description: 'Room', amount: '60023.26' },
      { description: 'Service charge 10%', amount: '6002.33' },
      { description: 'VAT 7.5%', amount: '4950.00' },
      { description: 'Lagos consumption tax 5%', amount: '2524.41' },
    ],
    total: '73500.00',
    amountInWords: amountInWords('73500.00'),
    draftedBy: 'Tunde Bello',
    approvedBy: 'Kunle Ade',
    approvedAt: '2026-12-02T09:14:00.000Z',
    timeZone: 'Africa/Lagos',
  }
}

describe('the printed credit note', () => {
  it('names the credit note, the invoice it credits, the lines, the reason and who approved it', () => {
    const text = creditNoteText(fixture(), { copy: 1 })
    expect(text).toContain('Credit note')
    expect(text).toContain('KHL-CN-000001')
    expect(text).toContain('Against invoice KHL-000120 of 19 Nov 2026')
    expect(text).toContain('Room | 60,023.26')
    expect(text).toContain('Total credited ₦73,500.00')
    expect(text).toContain('Rate correction')
    expect(text.at(-1)).toBe('Drafted by Tunde Bello · Approved by Kunle Ade · 2 Dec 2026 10:14')
    expect(text.join('\n')).not.toMatch(/REPRINT/)
  })

  it('marks every print after the first as a reprint with its copy number', () => {
    const text = creditNoteText(fixture(), { copy: 2 })
    expect(text).toContain('REPRINT · copy 2')
    expect(text.at(-1)).toMatch(/· Copy 2$/)
  })

  it('renders one A4 page with the ₦ font', async () => {
    const pdf = await renderCreditNote(fixture(), { copy: 1 })
    expect(usesNairaFont(pdf)).toBe(true)
    expect(pagesIn(pdf)).toBe(1)
  })
})
