# Ask Vento: follow-up questions

- **Status:** built
- **Stage:** 6, brick 1d (owner, 23 Dec 2026). Builds on Ask Vento (`stage-6-ask-vento.md`).
- **Module:** Executive Analytics, behind the same `ask_vento` switch.

## Problem
After "How did we do yesterday?" the owner wants to ask "And last month?" or "Why is Abuja down?". Today each question stands alone, so the owner has to repeat the hotel and the dates.

## What it is
- A question is either new or a follow-up in a **conversation**. On `/ask`, after an answer, the input reads "Ask a follow-up…" and a **New question** button starts over. The Home box always starts a new conversation.
- A conversation holds up to **10 questions**. The 11th starts a new one, with the line "That's 10 questions on this. Starting fresh." Each follow-up counts toward the person's daily limit.
- The model sees the conversation's earlier questions and the text of its answers (never tool output), then calls tools again for the new figures. Every figure still comes from the tools.
- The hotel in view is the one picked when the conversation started. A follow-up can name another hotel the person can see.
- **Recent questions** lists conversations by their first question, with "3 questions" when there's more than one. Opening one shows the whole conversation. A conversation from today can be continued; an older one is read-only, with "Ask a new question" offered instead.
- Only the person who asked can see or continue a conversation. A follow-up on someone else's conversation, or one from another group, is refused as not found.

## Storage
`ask_vento_questions` gets a `conversationId`. A conversation's first question has its own id; each follow-up has the first question's id. Indexed with the organization and member. The audit event `ask_vento.asked` records whether it was a follow-up.

## Without a key
The scripted model answers "And last month?" after "How did we do yesterday?" with last month's room figures.

## Built as
- `askVento.ask` takes an optional `conversationId` and returns `startedFresh`; `askVento.conversation` reads one conversation (oldest first, with `canContinue`); `askVento.recent` lists conversations (first question, count, last asked, `canContinue`), 20 a page.
- `ask_vento_questions.conversation_id` (migration 0094; questions asked before it are a conversation each), indexed with the organization and member.
- The follow-up is checked inside the daily limit's lock: the conversation must be the asker's own in their group (otherwise not found, 404), started today in Lagos (otherwise 400 `OLD_CONVERSATION`, "That conversation is from an earlier day. Ask a new question."), and under 10 questions (otherwise a new conversation on the same hotel).
- History: earlier questions that ended answered or "can't answer", as user and assistant text messages after the cached tools and system blocks; tool calls and results are never kept. `ask_vento.asked` records `followUp`.

## Out of scope
Branching or editing earlier questions, sharing a conversation, conversations longer than 10 questions.
