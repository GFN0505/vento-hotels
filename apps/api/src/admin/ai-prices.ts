// What Anthropic charges per million tokens, in US dollars, for the models Ask Vento can run on
// (ASK_VENTO_MODEL, decision 0046). Used only for the admin's cost estimate on the Ask Vento usage
// page; nothing is billed from it. Checked against https://platform.claude.com/docs/en/about-claude/pricing
// on 24 Dec 2026: standard API prices, global routing, Haiku 5.5 at its price for prompts up to
// 100,000 tokens (Ask Vento's are a few thousand). Update the line and its date when Anthropic's
// prices change; a model with no line shows "no price set" instead of a cost.
export type ModelPrice = {
  // Dollars per million input tokens (cache reads and writes are stored with input, so they are
  // estimated at this base price).
  inputPerMillion: string
  outputPerMillion: string
  checkedOn: string
}

export const AI_MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-haiku-5-5': {
    inputPerMillion: '0.10',
    outputPerMillion: '0.50',
    checkedOn: '2026-12-24',
  },
  'claude-sonnet-5-5': { inputPerMillion: '2', outputPerMillion: '10', checkedOn: '2026-12-24' },
  'claude-opus-5-5': { inputPerMillion: '4', outputPerMillion: '20', checkedOn: '2026-12-24' },
  // The scripted model on local and test servers costs nothing.
  mock: { inputPerMillion: '0', outputPerMillion: '0', checkedOn: '2026-12-24' },
}
