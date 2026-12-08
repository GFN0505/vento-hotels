// What a messaging provider (email, SMS, WhatsApp) says when it won't take a message: a reason in
// words for the log ("Number not reachable"). `undeliverable` means the number can't get it on that
// channel (not on WhatsApp), so the next channel is tried. Any other error is a hiccup to retry.
export class ProviderRejected extends Error {
  readonly undeliverable: boolean

  constructor(reason: string, options: { undeliverable?: boolean } = {}) {
    super(reason)
    this.name = 'ProviderRejected'
    this.undeliverable = options.undeliverable ?? false
  }
}
