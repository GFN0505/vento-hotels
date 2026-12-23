// The `email.send` job's handler (decision 0049): a refusal and, with a provider that has no
// idempotency key, an unknown outcome end the job; anything else is thrown for pg-boss to retry.
import { describe, expect, it } from 'vitest'
import { DeliveryUnknown, type EmailMessage, type EmailProvider } from '../providers/email.ts'
import { ProviderRejected } from '../providers/messaging.ts'
import { deliverEmailJob } from './queue.ts'

const message: EmailMessage = { to: 'a@example.test', subject: 'Confirm', text: 'link' }

const failing = (error: Error, idempotent: boolean): EmailProvider & { calls: number } => ({
  idempotent,
  calls: 0,
  async send() {
    this.calls++
    throw error
  },
})

describe('email.send job', () => {
  it('ends the job on a refusal, whatever the provider', async () => {
    for (const idempotent of [true, false]) {
      const provider = failing(new ProviderRejected('Invalid address'), idempotent)
      await expect(deliverEmailJob(provider, message, 'job-1')).resolves.toBeUndefined()
      expect(provider.calls).toBe(1)
    }
  })

  it('ends the job on an unknown outcome with ZeptoMail, and retries it with Resend', async () => {
    const unknown = new DeliveryUnknown('ZeptoMail did not answer (TimeoutError)')
    await expect(
      deliverEmailJob(failing(unknown, false), message, 'job-2'),
    ).resolves.toBeUndefined()
    await expect(deliverEmailJob(failing(unknown, true), message, 'job-3')).rejects.toBe(unknown)
  })

  it('throws an outage for pg-boss to retry', async () => {
    const outage = new Error('ZeptoMail answered 500')
    await expect(deliverEmailJob(failing(outage, false), message, 'job-4')).rejects.toBe(outage)
  })
})
