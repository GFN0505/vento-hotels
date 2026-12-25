// `pnpm --filter @vento/api email:samples --out <folder>` writes every Vento email, rendered with
// the demo data, as .html (the logo shown inline) and .txt files to look at in a browser.
// `--send <address>` sends each once through ZeptoMail to that one address, and only that one:
// for the owner's review when they ask (never from tests). It stops at the first refusal.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ZeptoMailEmailProvider } from '../providers/email.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import { adminSamples, sampleEmails } from './samples.ts'

const args = process.argv.slice(2)
const option = (name: string) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}
const out = option('--out')
const to = option('--send')
// Who each sample comes from in real life (decision 0049); all go from the no-reply address here.
function senderOf(label: string): string {
  const n = Number(label.split(' ')[0])
  if ([4, 5, 6, 7, 8, 13, 14].includes(n)) return 'Kora Victoria Island'
  if (n >= 15) return 'Kora Hospitality Ltd'
  return 'Vento Hotels'
}
const samples = [...(await sampleEmails()), ...(args.includes('--admin') ? adminSamples() : [])]

if (out) {
  await mkdir(out, { recursive: true })
  for (const { label, message } of samples) {
    const name = label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()
    const image = message.inlineImages?.[0]
    const html = image
      ? (message.html ?? '').replaceAll(
          'cid:logo',
          `data:${image.contentType};base64,${Buffer.from(image.content).toString('base64')}`,
        )
      : (message.html ?? '')
    await writeFile(join(out, `${name}.html`), html)
    await writeFile(join(out, `${name}.txt`), `${message.subject}\n\n${message.text}\n`)
  }
  console.log(`Wrote ${samples.length} samples to ${out}`)
}

if (to) {
  const apiKey = process.env.ZEPTOMAIL_API_KEY
  const fromAddress = process.env.ZEPTOMAIL_FROM_ADDRESS
  if (!apiKey || !fromAddress) {
    console.error('Set ZEPTOMAIL_API_KEY and ZEPTOMAIL_FROM_ADDRESS in .env to send samples.')
    process.exit(1)
  }
  const provider = new ZeptoMailEmailProvider({
    apiKey,
    fromAddress,
    apiUrl: process.env.ZEPTOMAIL_API_URL,
    fromName: 'Vento Hotels',
  })
  let sent = 0
  for (const { label, message } of samples) {
    try {
      await provider.send({
        ...message,
        to,
        fromName: senderOf(label),
        subject: `[Sample ${label.split(' ')[0]}] ${message.subject}`,
      })
      sent++
      console.log(`Sent ${label}`)
    } catch (error) {
      const reason = error instanceof ProviderRejected ? error.message : String(error)
      console.error(`Stopped at ${label}: ${reason}. Sent ${sent} of ${samples.length}.`)
      process.exit(1)
    }
  }
  console.log(`Sent all ${sent} samples.`)
}
