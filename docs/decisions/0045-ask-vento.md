# 0045 — Ask Vento: Claude Opus 5.5 over read-only tools

- **Status:** accepted; the model choice is superseded by 0046 (Haiku 5.5)
- **Date:** 23 Dec 2026

## Context
The owner wants to ask about the group in plain words (`docs/specs/stage-6-ask-vento.md`). The booking assistant (decision 0039) already runs Claude through the official SDK with a tool loop Vento hosts.

## Decision
- Reuse that pattern: the model only chooses which of Vento's **read-only** tools to call and writes the sentences. Every figure comes from the services the pages use; tools filter by the organization from the sign-in and the member's hotels, and never take an organization id.
- Model **Claude Opus 5.5** (`claude-opus-5-5`), adaptive thinking, effort `medium`, server-side refusal fallbacks (`fallbacks: "default"`), strict tools with `tool_choice: auto`. Owner questions are few and money answers must be right, so the stronger model is worth it; the guest assistant stays on Sonnet 5.5 for volume.
- Links in answers come from tool results, never from model text.
- No key: a scripted model calls the same tools (tests, local, demo).

## Consequences
- Ask Vento is a paid add-on: the sub-feature `ask_vento` inside Executive analytics is off by default and the Vento team switches it on per group (`pnpm features on <group> ask_vento --reason "…"`, decision 0021). The guest booking assistant follows the same rule (`booking_assistant` inside the booking engine).
- The model is a server setting (`ASK_VENTO_MODEL`, default Opus 5.5; `ASSISTANT_MODEL`, default Sonnet 5.5) so cheaper models (Haiku 5.5) can be compared; server-side refusal fallbacks are sent to Opus and Sonnet only.
- Cost is bounded by a per-person daily limit held in configuration.
- No new write paths, so no new approval or leakage risk; each question is audited.
