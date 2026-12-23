// Ask Vento (spec: docs/specs/stage-6-ask-vento.md), on the demo group with the scripted model (no
// key). Adaeze (owner) asks "Who owes us money?" from her Home's box, gets the answer on /ask with a
// button to Corporate accounts, asks the follow-up "And last month?" in the same conversation, sees
// it in her recent questions as 2 questions, starts a New question, and a question no tool covers
// gets the plain "can't answer" reply, and "How can I fill January?" gives a Suggestion apart from
// the figures (stage-6-ask-vento-whole-hotel.md). Offline, the box says it needs the internet. Desktop and phone.
import { expect, test } from '@playwright/test'
import { seedDemoGroup, signIn } from './support'

const PASSWORD = 'Demo-pass-42!'

test('the owner asks from Home and reads the answer with a link', async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(150_000)
  const domain = seedDemoGroup(`ask-vento-${testInfo.project.name}`, PASSWORD)
  await signIn(page, `adaeze@${domain}`, PASSWORD)
  await page.getByRole('heading', { name: /^Good/ }).waitFor()

  const box = page.getByRole('region', { name: 'Ask Vento' })
  await box.getByRole('button', { name: 'Who owes us money?' }).click()
  await expect(page.getByRole('heading', { name: 'Ask Vento', level: 1 })).toBeVisible()
  const answer = page.getByRole('region', { name: 'Answer' })
  await expect(answer.getByText(/compan(y|ies) owes? ₦/)).toBeVisible()
  await expect(answer.getByRole('button', { name: 'Open Corporate accounts, owing' })).toBeVisible()
  const recent = page.getByRole('region', { name: 'Your recent questions' })
  await expect(recent.getByRole('button', { name: /^Who owes us money\?/ })).toBeVisible()

  // A follow-up in the same conversation.
  await page.getByLabel('Ask a follow-up').fill('And last month?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.getByText('2 questions in this conversation')).toBeVisible()
  await expect(answer.getByText('And last month?')).toBeVisible()
  await expect(answer.getByText(/compan(y|ies) owes? ₦/)).toBeVisible()
  await expect(answer.getByText(/last month/i).last()).toBeVisible()
  await expect(
    recent.getByRole('button', { name: /^Who owes us money\?\s*2 questions/ }),
  ).toBeVisible()

  await page.getByRole('button', { name: 'New question' }).click()
  await page.getByLabel('Ask about your hotels').fill('What will the weather be tomorrow?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(answer.getByText(/^I can't answer that from Vento yet\./)).toBeVisible()

  // Advice: the figures, then a quieter Suggestion block that names them.
  await page.getByLabel('Ask a follow-up').fill('How can I fill January?')
  await page.getByRole('button', { name: 'Ask', exact: true }).click()
  const suggestion = answer.getByRole('complementary', { name: 'Suggestion' })
  await expect(suggestion.getByText(/^With \d+ of \d+ room nights booked/)).toBeVisible()
  await expect(suggestion.getByText('A suggestion from Vento — check before acting.')).toBeVisible()

  await page.goto('/ask')
  await recent.getByRole('button', { name: /^Who owes us money\?/ }).click()
  await answer.getByRole('button', { name: 'Open Corporate accounts, owing' }).click()
  await expect(page).toHaveURL(/\/corporate\?segment=owes/)

  await page.goto('/ask')
  await expect(page.getByRole('heading', { name: 'Ask Vento', level: 1 })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByText('Ask Vento needs the internet.')).toBeVisible()
  await context.setOffline(false)
})
