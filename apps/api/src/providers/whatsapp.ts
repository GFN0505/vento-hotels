// Every outside service sits behind an interface (decision 0011). The WhatsApp provider is an open
// question in docs/DOMAIN.md, and messages must match approved templates, so nothing is sent yet:
// the owner's daily report goes by email (brick 16). A provider implements this when it's chosen.
export type WhatsAppMessage = { to: string; template: string; text: string }

export interface WhatsAppProvider {
  // False until a provider is set up; callers then use email only.
  readonly ready: boolean
  send(message: WhatsAppMessage): Promise<void>
}

export class NoWhatsAppProvider implements WhatsAppProvider {
  readonly ready = false

  async send(message: WhatsAppMessage): Promise<void> {
    const { logger } = await import('../observability/log.ts')
    logger.warn({ template: message.template }, 'No WhatsApp provider is set up; message not sent')
  }
}
