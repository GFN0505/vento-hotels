// Copies text for the desk (account details, a link, the webhook URL), with a toast either way.
import { toast } from 'sonner'

export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select the text instead.")
  }
}
