# 0046 — Ask Vento on Claude Haiku 5.5

- **Status:** accepted
- **Date:** 23 Dec 2026
- **Supersedes:** the model choice in 0045 (everything else in 0045 stands)

## Context
Decision 0045 put Ask Vento on Opus 5.5 because money answers must be right. The owner asked to cut cost. We asked Haiku 5.5 and Opus 5.5 the same eight owner questions on the demo group (room figures, discounts by person, money owed, voids last month, best hotel and channels, the next 30 days, today at a hotel, average room price year to date).

## Finding
- Both gave the same figures on all eight, because every figure comes from Vento's tools, already worked out and formatted. The model only picks the tool and writes the sentences.
- Haiku: 4.0 s a question and about $0.0008. Opus: 7.4 s and about $0.034, roughly 40 times more.
- Opus adds more context (last year beside this year, approvers, channel shares). Haiku answers what was asked, shorter.

## Decision
- `ASK_VENTO_MODEL` defaults to `claude-haiku-5-5`, at adaptive thinking and medium effort, the same as before.
- Haiku gets no server-side refusal fallbacks (it has none). A refusal is shown as the plain message, as before.
- A server can still choose Opus or Sonnet with `ASK_VENTO_MODEL`.
- The guest booking assistant stays on Sonnet 5.5 until it is tested the same way.
