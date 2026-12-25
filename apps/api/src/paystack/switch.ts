// Paystack for the whole server (PAYSTACK_ENABLED, decision 0056): off until Vento has an account,
// so nothing offers it and the booking site takes transfers. On in tests, set once at start-up by
// server.ts. Webhooks and checks of requests already made still record money: it's never refused.
let on = true
export const setPaystackOn = (value: boolean) => {
  on = value
}
export const paystackOn = () => on
