// Paths that carry a secret in the URL itself (Paystack's webhook token, brick 11b; the channel
// booking webhook's, Stage 4 brick 5) are logged and reported with the secret replaced, so a log
// line or an error report never holds a working URL.
const SECRET_PATHS = [/^(\/webhooks\/paystack\/)[^/?#]+/, /^(\/webhooks\/channels\/)[^/?#]+/]

export function redactPath(path: string): string {
  return SECRET_PATHS.reduce((out, pattern) => out.replace(pattern, '$1:token'), path)
}

// The same for a full URL (error reports).
export function redactUrl(url: string): string {
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${redactPath(parsed.pathname)}`
  } catch {
    return redactPath(url)
  }
}
