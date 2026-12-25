// Vento Hotels' own emails (decision 0049): account emails (confirm, reset, invitations) and
// security alerts, from Vento Hotels <no-reply@…> in the Vento look. The words are the ones these
// emails always had (ux-writing); the HTML adds a heading, one button and, on security alerts,
// the "didn't do this?" line, which the text version carries too.
import { type RenderedEmail, rendered, VENTO } from './brand.ts'
import { card, heading, para, type Row, renderLayout } from './html.ts'

// The short line under every security alert.
export const SECURITY_LINE = "Didn't make or expect this change? Check it in Vento now."

function ventoEmail(options: {
  subject: string
  text: string
  preheader: string
  title: string
  paragraphs: readonly string[]
  rows?: readonly Row[]
  button?: { label: string; url: string } | null
  after?: readonly string[]
  security?: string
}): RenderedEmail {
  const html = renderLayout({
    brand: VENTO,
    subject: options.subject,
    preheader: options.preheader,
    body: [
      heading(options.title),
      ...options.paragraphs.map((p) => para(p)),
      ...(options.rows?.length ? [card({ rows: options.rows })] : []),
    ],
    button: options.button,
    after: (options.after ?? []).map((p) => para(p, { muted: true, size: 14 })),
    security: options.security,
  })
  return rendered(VENTO, { subject: options.subject, text: options.text, html })
}

export function confirmEmail(url: string): RenderedEmail {
  return ventoEmail({
    subject: 'Confirm your email for Vento Hotels',
    text: `Confirm your email to finish setting up your account.\n${url}`,
    preheader: 'Confirm your email to finish setting up your account.',
    title: 'Confirm your email',
    paragraphs: ['Confirm your email to finish setting up your account.'],
    button: { label: 'Confirm your email', url },
  })
}

export const RESET_IGNORE = "If you didn't ask for a new password, you can ignore this email."

export function resetPassword(url: string): RenderedEmail {
  return ventoEmail({
    subject: 'Reset your Vento Hotels password',
    text: `Use this link to choose a new password. It expires soon.\n${url}\n\n${RESET_IGNORE}`,
    preheader: 'Use this link to choose a new password. It expires soon.',
    title: 'Choose a new password',
    paragraphs: ['Use this link to choose a new password. It expires soon.'],
    button: { label: 'Choose a new password', url },
    security: RESET_IGNORE,
  })
}

export function teamInvite(input: {
  inviter: string
  group: string
  role: string
  until: string
  url: string
}): RenderedEmail {
  const first = `${input.inviter} invited you to join ${input.group} as ${input.role}.`
  const second = `Open this link to set your password and get started. It works until ${input.until}.`
  const ignore = "If you weren't expecting this, you can ignore this email."
  return ventoEmail({
    subject: `${input.inviter} invited you to ${input.group} on Vento Hotels`,
    text: [first, second, input.url, '', ignore].join('\n'),
    preheader: first,
    title: `Join ${input.group}`,
    paragraphs: [first, second],
    button: { label: 'Set your password', url: input.url },
    after: [ignore],
  })
}

export function staffInvite(input: { inviter: string; hours: number; url: string }) {
  const line = `${input.inviter} invited you to the Vento admin. Use this link within ${input.hours} hours to choose a password and set up two-step sign-in.`
  return ventoEmail({
    subject: 'Join the Vento team',
    text: `${line}\n${input.url}`,
    preheader: line,
    title: 'Join the Vento team',
    paragraphs: [line],
    button: { label: 'Choose a password', url: input.url },
  })
}

// A security alert or Vento notice: the body as it always read, a card of the facts, one button.
export function securityAlert(input: {
  subject: string
  // The plain sentence(s), as the text version has always said them.
  text: string
  title: string
  // The HTML's paragraphs when they differ from the text's lines (a link the button carries).
  body?: readonly string[]
  rows?: readonly Row[]
  button?: { label: string; url: string } | null
  // Defaults to SECURITY_LINE; the admin's notices say "call Vento" in their own words.
  security?: string | null
}): RenderedEmail {
  const security = input.security === null ? undefined : (input.security ?? SECURITY_LINE)
  const paragraphs = input.body ?? input.text.split('\n').filter((line) => line.trim() !== '')
  return ventoEmail({
    subject: input.subject,
    // Said once: some alerts' own words already end with it.
    text: security && !input.text.includes(security) ? `${input.text}\n\n${security}` : input.text,
    preheader: paragraphs[0] ?? input.subject,
    title: input.title,
    paragraphs,
    rows: input.rows ?? [],
    button: input.button ?? null,
    ...(security ? { security } : {}),
  })
}
