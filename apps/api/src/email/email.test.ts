// Branded emails (decision 0049): every one of the owner's twenty renders, escapes what people
// typed, links only to absolute addresses, loads nothing remote, and its text says the same facts
// as its HTML. Pure: no database, nothing sent.
import { DEFAULT_TEMPLATES, renderTemplate, SAMPLE_VALUES } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { queuedEmail } from '../jobs/queue.ts'
import { htmlOf, textOf } from '../owner-report/send.ts'
import { MemoryEmailProvider } from '../providers/email.ts'
import { companyBrand, VENTO } from './brand.ts'
import { guestEmail } from './guest.ts'
import { esc, hasLogo, linkify, safeHref, withoutLogo } from './html.ts'
import { InlineLogoEmailProvider } from './inline-logo.ts'
import { KORA_VI, sampleEmails, sampleOwnerReport } from './samples.ts'
import { securityAlert } from './vento.ts'

const samples = await sampleEmails()

// What a reader sees: tags out, entities back.
function visible(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<title>[\s\S]*?<\/title>/g, ' ')
    .replace(/<div style="display:none[\s\S]*?<\/div>/, ' ')
    .replace(/<br>/g, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#8204;|&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
}

// The facts a reader acts on: exact naira amounts, written-out dates and document numbers.
function facts(text: string): Set<string> {
  const found = text.match(
    /₦[\d,]+\.\d{2}|₦\d{1,3}(?:,\d{3})+(?!\.\d)|\b\d{1,2} [A-Z][a-z]{2} \d{4}\b|\b[A-Z]{2,3}-\d{4,}(?:-\d+)?\b/g,
  )
  return new Set(found ?? [])
}

describe('the twenty emails', () => {
  it('are all here, each with a subject, a text version and an HTML version', () => {
    expect(samples).toHaveLength(20)
    for (const { label, message } of samples) {
      expect(message.subject, label).not.toBe('')
      expect(message.text.trim(), label).not.toBe('')
      expect(message.html, label).toMatch(/^<!DOCTYPE html><html lang="en">/)
      expect(message.html, label).toContain(`<title>${esc(message.subject)}</title>`)
      expect(visible(message.html ?? ''), label).not.toMatch(/\bundefined\b|\bnull\b|\{[a-z_]+\}/)
    }
  })

  it('link only to absolute web, mail and phone addresses', () => {
    for (const { label, message } of samples) {
      const hrefs = [...(message.html ?? '').matchAll(/href="([^"]*)"/g)].map((m) => m[1])
      for (const href of hrefs) expect(href, label).toMatch(/^(https:\/\/|mailto:|tel:\+?\d)/)
    }
  })

  it('load nothing remote: the only image is the attached logo, no fonts or stylesheets', () => {
    for (const { label, message } of samples) {
      const html = message.html ?? ''
      const sources = [...html.matchAll(/src="([^"]*)"/g)].map((m) => m[1])
      for (const src of sources) expect(src, label).toBe('cid:logo')
      expect(html, label).not.toMatch(/<link\b|@import|url\(|@font-face|<script/i)
      expect(message.inlineImages?.map((i) => i.cid) ?? [], label).toEqual(
        sources.length ? ['logo'] : [],
      )
    }
  })

  it('say the same amounts, dates and numbers in the text as in the HTML', () => {
    for (const { label, message } of samples) {
      const inText = facts(message.text)
      const inHtml = facts(visible(message.html ?? ''))
      expect(
        [...inHtml].filter((f) => !inText.has(f)),
        `${label}: in HTML only`,
      ).toEqual([])
      expect(
        [...inText].filter((f) => !inHtml.has(f)),
        `${label}: in text only`,
      ).toEqual([])
    }
  })

  it('write dates out, never 2026-12-24', () => {
    for (const { label, message } of samples) {
      expect(message.text.replace(/https?:\S+/g, ''), label).not.toMatch(/\b20\d\d-\d\d-\d\d\b/)
      expect(visible(message.html ?? '').replace(/https?:\S+/g, ''), label).not.toMatch(
        /\b20\d\d-\d\d-\d\d\b/,
      )
    }
  })

  it('give every email one main button at most, with its plain link beside it', () => {
    for (const { label, message } of samples) {
      const buttons = (message.html ?? '').match(/class="btn[ "]/g) ?? []
      expect(buttons.length, label).toBeLessThanOrEqual(1)
      if (buttons.length) expect(message.html, label).toContain('Or open this link:')
    }
  })

  it('wear Vento on account and security emails, and the hotel or company on the rest', () => {
    for (const { label, message } of samples) {
      const n = Number(label.split(' ')[0])
      const vento = [1, 2, 3, 9, 10, 11, 12].includes(n)
      expect(message.html?.includes('>Vento</td>'), label).toBe(vento)
      if (n >= 9 && n <= 12) expect(visible(message.html ?? ''), label).toMatch(/didn't/i)
    }
  })
})

describe('escaping', () => {
  const hostile = '<script>alert(1)</script>'

  it('keeps a guest called <script> as text, in the body and the subject', () => {
    const values = { ...SAMPLE_VALUES, guest_first_name: hostile, hotel_name: 'Kora "<b>VI</b>"' }
    const texts = DEFAULT_TEMPLATES.confirmation
    const email = guestEmail({
      kind: 'confirmation',
      subject: renderTemplate(texts.emailSubject, values),
      template: texts.emailText,
      values,
      brand: { ...KORA_VI, name: 'Kora <i>VI</i>' },
    })
    expect(email.html).not.toContain('<script>')
    expect(email.html).not.toContain('<b>VI')
    expect(email.html).not.toContain('<i>VI')
    expect(email.html).toContain('Hello &lt;script&gt;alert(1)&lt;/script&gt;,')
    expect(email.html).toContain('<title>Kora &quot;&lt;b&gt;VI&lt;/b&gt;&quot;')
    // The text version is plain text: what the guest typed, as typed.
    expect(email.text).toContain(`Hello ${hostile},`)
  })

  it('escapes names in security alerts and never links a javascript: address', () => {
    const email = securityAlert({
      subject: 'Bank details changed',
      text: `<img src=x onerror=alert(1)> changed the bank details.`,
      title: 'Supplier bank details changed',
      rows: [{ label: 'Changed by', value: '<img src=x onerror=alert(1)>' }],
      button: { label: 'See Suppliers', url: 'javascript:alert(1)' },
    })
    expect(email.html).not.toContain('<img src=x')
    expect(email.html).not.toContain('javascript:')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('/finance/suppliers')).toBeNull()
    expect(safeHref('https://app.ventohotels.com/x')).toBe('https://app.ventohotels.com/x')
  })

  it('links web addresses inside sentences, leaving the full stop out', () => {
    expect(linkify('See https://a.example/x. Then <b>')).toBe(
      'See <a href="https://a.example/x" style="color:#6364f0;text-decoration:underline;word-break:break-word">https://a.example/x</a>. Then &lt;b&gt;',
    )
  })
})

describe('guest messages', () => {
  const confirmation = samples.find((s) => s.label.startsWith('4 '))?.message
  const review = samples.find((s) => s.label.startsWith('6 '))?.message

  it('lift the stay into a card and the manage link into the button, without repeating them', () => {
    const html = confirmation?.html ?? ''
    expect(html).toContain('Your stay')
    expect(html).toContain('>Manage your booking</a>')
    expect(visible(html)).not.toContain('Manage your booking: ')
    expect(visible(html).match(/₦484,000/g)).toHaveLength(1)
    expect(html).toContain('https://www.google.com/maps/search/?api=1&amp;query=')
  })

  it('show only the facts the hotel’s own template uses', () => {
    const email = guestEmail({
      kind: 'confirmation',
      subject: 'Booked',
      template: 'Hello {guest_first_name}, see you on {arrival_date}.',
      values: SAMPLE_VALUES,
      brand: KORA_VI,
    })
    expect(email.html).not.toContain('₦')
    expect(visible(email.html)).toContain('see you on 25 Nov 2026')
  })

  it('keep the review request’s way out under the email, in both versions', () => {
    expect(review?.text).toContain("Don't send me review requests: https://")
    expect(visible(review?.html ?? '')).toContain("Don't send me review requests:")
    expect(review?.html).toContain('>Leave a review</a>')
  })
})

describe("the owner's daily report", () => {
  it('starts the text at the hotel and date, not with the summary line again', () => {
    const text = textOf(sampleOwnerReport(), 'https://app.ventohotels.com/leakage')
    expect(text.split('\n')[0]).toBe('Kora Victoria Island · Business date 25 Nov 2026')
    expect(text).not.toContain('Average room price ₦159k')
  })

  it('shows the headline figures big and the exceptions in a list', () => {
    const html = htmlOf(sampleOwnerReport(), 'https://app.ventohotels.com/leakage', KORA_VI)
    expect(visible(html)).toContain('Occupancy 71.4% 85 of 119 rooms')
    expect(visible(html)).toContain('Voids (2)')
    expect(html).toContain('>Open the full report</a>')
  })
})

describe('the logo', () => {
  const hotelEmail = () => {
    const email = securityAlert({ subject: 'x', text: 'y', title: 'z' })
    return { ...email, to: 'a@example.test' }
  }

  it('attaches Vento’s mark as cid:logo', async () => {
    const memory = new MemoryEmailProvider()
    await new InlineLogoEmailProvider(memory, { db: {} as never }).send(hotelEmail())
    const sent = memory.sent[0]
    expect(sent?.inlineImages?.[0]?.cid).toBe('logo')
    expect(sent?.inlineImages?.[0]?.contentType).toBe('image/png')
    expect(sent && 'logo' in sent).toBe(false)
  })

  it('takes a hotel logo it can’t attach out of the HTML, keeping the name', async () => {
    const memory = new MemoryEmailProvider()
    const confirmation = samples.find((s) => s.label.startsWith('4 '))?.message
    const { inlineImages: _, ...message } = confirmation ?? { subject: '', text: '' }
    await new InlineLogoEmailProvider(memory, { db: {} as never }).send({
      ...message,
      to: 'a@example.test',
      logo: { kind: 'upload', organizationId: 'o', uploadId: 'u' },
    })
    const html = memory.sent[0]?.html ?? ''
    expect(hasLogo(html)).toBe(false)
    expect(html).not.toContain('cid:logo')
    expect(html).toContain('Kora Victoria Island</td>')
    expect(withoutLogo('a<!--logo-->b<!--/logo-->c')).toBe('ac')
  })

  it('travels through the email queue as an id, with the HTML', () => {
    const queued = queuedEmail({
      to: 'a@example.test',
      subject: 's',
      text: 't',
      html: '<p>h</p>',
      logo: { kind: 'vento' },
    })
    expect(queued).toEqual({
      to: 'a@example.test',
      subject: 's',
      text: 't',
      html: '<p>h</p>',
      logo: { kind: 'vento' },
    })
    expect(queuedEmail({ to: 'a', subject: 's', text: 't' })).toEqual({
      to: 'a',
      subject: 's',
      text: 't',
    })
  })

  it('is the company’s name alone on letters, and Vento’s band on its own emails', () => {
    expect(companyBrand('Kora Hospitality Ltd').logo).toBeNull()
    expect(VENTO.kind).toBe('vento')
  })
})
