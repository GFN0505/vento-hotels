// After a failed submit, move focus to the first field with a problem (in screen order), so the
// person and their screen reader land straight on what needs fixing.
export function focusFirstProblem(
  form: HTMLFormElement,
  order: readonly string[],
  errors: Partial<Record<string, string | undefined>>,
): void {
  const first = order.find((name) => errors[name])
  if (!first) return
  const element = form.elements.namedItem(first)
  if (element instanceof HTMLInputElement || element instanceof HTMLSelectElement) element.focus()
}

// Fix brief D19, D25, D52: after Continue or Submit, every problem shows at once and the screen
// goes to the first one: the first field marked invalid, or a problem message (`data-problem`,
// focusable with tabIndex -1), in screen order. Returns whether one was found.
export const PROBLEM_SELECTOR = '[aria-invalid="true"], [data-problem]'

type Focusable = Pick<HTMLElement, 'focus' | 'scrollIntoView'>

// People who ask for less motion get the jump, not the glide (UX standard, accessibility).
const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export function focusFirstInvalid(
  root: { querySelector: (selector: string) => Focusable | null } | null | undefined,
): boolean {
  const first = root?.querySelector(PROBLEM_SELECTOR)
  if (!first) return false
  first.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
  first.focus({ preventScroll: true })
  return true
}

// Runs once React has painted the state just set (two frames: the commit, then layout).
export function afterRender(run: () => void): void {
  requestAnimationFrame(() => requestAnimationFrame(run))
}
