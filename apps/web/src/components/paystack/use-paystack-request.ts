// Asking Paystack for an account or a link from the desk: one request per press (a resend reuses
// the key), at most 8 seconds of waiting before the desk falls back to the reference form (flow D),
// and a request already waiting on the folio shown instead of a second one.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type FolioLetter, newId, PAYSTACK_RULES, type PaymentRequestView } from '@vento/shared'
import { useRef, useState } from 'react'
import { api, orpc } from '@/lib/api'
import { errorCode, errorData, isConnectionProblem, problemMessage } from '@/lib/errors'

export const NOT_ANSWERING =
  "Paystack isn't answering. Take the transfer with its reference; your GM or the bank statement confirms it."

type Asked = { request: PaymentRequestView | null; fallback: boolean }

type Ask = { stayId: string; letter: FolioLetter; kind: 'transfer' | 'card'; applied: string }

export function usePaystackRequest() {
  const client = useQueryClient()
  const create = useMutation(orpc.paymentRequests.create.mutationOptions())
  // The key and the request's id go together: a resend after a lost answer is the same request
  // (the server replays it), and only a new press makes a new pair.
  const key = useRef(newId())
  const requestId = useRef(newId())
  const renew = () => {
    key.current = newId()
    requestId.current = newId()
  }
  const [fallback, setFallback] = useState(false)
  const [failure, setFailure] = useState<string>()

  async function ask(input: Ask): Promise<Asked> {
    setFailure(undefined)
    setFallback(false)
    const late = new Promise<'late'>((resolve) =>
      window.setTimeout(() => resolve('late'), PAYSTACK_RULES.answerSeconds * 1000),
    )
    try {
      const answer = await Promise.race([
        create.mutateAsync({ idempotencyKey: key.current, id: requestId.current, ...input }),
        late,
      ])
      if (answer === 'late') {
        // The request may still be made: the folio shows it if so, with Stop waiting.
        void client.invalidateQueries({ queryKey: orpc.folios.key() })
        setFallback(true)
        setFailure(NOT_ANSWERING)
        return { request: null, fallback: true }
      }
      renew()
      void client.invalidateQueries({ queryKey: orpc.folios.key() })
      void client.invalidateQueries({ queryKey: orpc.checkOut.key() })
      return { request: answer, fallback: false }
    } catch (error) {
      const code = errorCode(error)
      if (code === 'REQUEST_ALREADY_WAITING') {
        const id = errorData(error).requestId
        if (typeof id === 'string' && id) {
          return { request: await api.paymentRequests.get({ id }), fallback: false }
        }
      }
      if (code === 'PAYSTACK_UNAVAILABLE' || isConnectionProblem(error as { status?: number })) {
        // The server's answer is final (the request failed): the next press is a new one. A lost
        // connection keeps the pair, so a resend finds the first.
        if (code === 'PAYSTACK_UNAVAILABLE') renew()
        setFallback(true)
        setFailure(NOT_ANSWERING)
        return { request: null, fallback: true }
      }
      renew()
      setFailure(problemMessage(error))
      return { request: null, fallback: false }
    }
  }

  return { ask, pending: create.isPending, fallback, failure, clear: () => setFailure(undefined) }
}
