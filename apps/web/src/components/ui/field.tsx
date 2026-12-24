// Labelled form field and input, matching `.field` and `.input` in the designs.
//
// Behaviour every form gets for free:
// - `validate` runs when the person moves on to another field, then again on each keystroke once a
//   problem is showing, so the message disappears the moment it's fixed. It doesn't run when they
//   tap a button or link: a message appearing then would push the button away mid-tap, and the
//   submit check covers it anyway.
// - An `error` from submitting shows until the person edits the field, and again after the next
//   check even when it's the same words (D36: a blank quantity, then blank again, has to show the
//   second time too). A check is a submit whose handler sets the form's state in the same tick, or
//   `recheckFields` (for a check that awaits something first). An error left over from before the
//   edit never flashes back on submit: after an edit it shows again only once the form has said,
//   by rendering in the submit's own tick or with `recheckFields`, that it's still wrong.
// - Password fields (`revealable`) have a show/hide button and warn when Caps Lock is on.
// - Text is 16px on phones, so iPhones don't zoom into the field on focus.
import { Eye, EyeOff } from 'lucide-react'
import {
  type ChangeEvent,
  type ComponentProps,
  type FocusEvent,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { cn } from '@/lib/cn'
import { mergeRefs, reshowsError } from './field-logic'
import { usePrefixPad } from './use-prefix-pad'

// True when focus is going to another text field, not to a button, a link or nowhere.
export function movingToAnotherField(event: FocusEvent<HTMLElement>): boolean {
  const next = event.relatedTarget
  return (
    next instanceof HTMLInputElement &&
    next.type !== 'checkbox' &&
    next.type !== 'submit' &&
    next.type !== 'button'
  )
}

// Fired on a form when its fields were checked again without a submit event (a Save draft button).
const CHECKED = 'vento:fields-checked'

// Shows every field's submit error again, even unchanged words, after a check outside a submit.
export function recheckFields(form: HTMLFormElement | null | undefined): void {
  form?.dispatchEvent(new Event(CHECKED))
}

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        // 44px for a finger (phones and touch tablets), 36px with a mouse; 16px text stops iOS zooming in.
        'h-11 w-full rounded-sm border border-input bg-surface px-2.5 text-[16px] text-text placeholder:text-text-3 pointer-fine:h-9 pointer-fine:text-base',
        'focus:border-ring focus-visible:outline-none focus:ring-3 focus:ring-pri-line',
        'aria-invalid:border-ro-dot aria-invalid:ring-3 aria-invalid:ring-ro-bg',
        'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-2',
        // Read-only values stay focusable and readable (e.g. a GM's view of hotel details).
        'read-only:bg-surface-2 read-only:text-text-2',
        className,
      )}
      {...props}
    />
  )
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string
  hint?: ReactNode
  // From the last submit; shown until the person edits the field.
  error?: string | undefined
  // Checked on leaving the field, then live while a problem shows.
  validate?: (value: string) => string | undefined
  // A positive note shown when there's no problem (e.g. "Passwords match").
  success?: string | undefined
  // Adds a show/hide button and a Caps Lock warning. Use for every password input.
  revealable?: boolean
  // Text inside the field before or after the value, e.g. "₦" or "per night".
  prefix?: string
  suffix?: string
  // The label is read by screen readers only (e.g. a price in a table row that names it).
  hideLabel?: boolean
  // The input element, for a caller that focuses or measures it; merged with the Field's own.
  ref?: Ref<HTMLInputElement>
}

export function Field({
  label,
  hint,
  error,
  validate,
  success,
  id,
  revealable,
  prefix,
  suffix,
  hideLabel,
  className,
  type,
  onBlur,
  onChange,
  onKeyDown,
  onKeyUp,
  'aria-describedby': describedBy,
  ref,
  style,
  ...props
}: FieldProps) {
  const prefixPad = usePrefixPad()
  const generated = useId()
  const inputId = id ?? generated
  const messageId = `${inputId}-message`
  const capsId = `${inputId}-caps`
  const [revealed, setRevealed] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  const [touched, setTouched] = useState(false)
  const [liveError, setLiveError] = useState<string>()
  const [hidden, setHidden] = useState(false)
  const armed = useRef(false)
  // Typed in at least once: an empty field passed through on the way elsewhere waits for submit
  // (round 2, N5: "Enter your email" showed on sign-in before anything was typed).
  const edited = useRef(false)

  // A new submit error shows again, even if the field was edited before.
  useEffect(() => {
    if (error) setHidden(false)
  }, [error])
  // So does the same error once the form checked it again (see the header).
  const inputRef = useRef<HTMLInputElement | null>(null)
  const setRef = useCallback(
    (node: HTMLInputElement | null) => mergeRefs(inputRef, ref)(node),
    [ref],
  )
  useEffect(() => {
    const form = inputRef.current?.form
    if (!form) return
    const submitted = () => {
      armed.current = true
      setTimeout(() => {
        armed.current = false
      }, 0)
    }
    const checked = () => setHidden(false)
    form.addEventListener('submit', submitted)
    form.addEventListener(CHECKED, checked)
    return () => {
      form.removeEventListener('submit', submitted)
      form.removeEventListener(CHECKED, checked)
    }
  }, [])
  // Before paint, so a re-shown error never flickers.
  useLayoutEffect(() => {
    if (reshowsError({ hidden, armed: armed.current, error: Boolean(error) })) {
      armed.current = false
      setHidden(false)
    }
  })

  const shown = error && !hidden ? error : touched ? liveError : undefined

  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    setCapsLock(false)
    if (movingToAnotherField(event) && (edited.current || event.currentTarget.value !== '')) {
      setTouched(true)
      if (validate) setLiveError(validate(event.currentTarget.value))
    }
    onBlur?.(event)
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    edited.current = true
    setHidden(true)
    if (validate && (touched || error)) {
      setTouched(true)
      setLiveError(validate(event.currentTarget.value))
    }
    onChange?.(event)
  }

  function trackCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    if (revealable) setCapsLock(event.getModifierState('CapsLock'))
  }

  const message = shown ?? success ?? hint
  const input = (
    <Input
      id={inputId}
      type={revealable && revealed ? 'text' : type}
      aria-invalid={shown ? true : undefined}
      aria-describedby={
        [message ? messageId : null, capsLock ? capsId : null, describedBy]
          .filter(Boolean)
          .join(' ') || undefined
      }
      className={cn(revealable && 'pr-12 lg:pr-10', prefix && 'pl-7', suffix && 'pr-20', className)}
      style={prefix && prefixPad.pad ? { paddingLeft: prefixPad.pad, ...style } : style}
      onBlur={handleBlur}
      onChange={handleChange}
      onKeyDown={(event) => {
        trackCapsLock(event)
        onKeyDown?.(event)
      }}
      onKeyUp={(event) => {
        trackCapsLock(event)
        onKeyUp?.(event)
      }}
      {...props}
      // After the spread, so a caller's ref is merged with the Field's, never replacing it.
      ref={setRef}
    />
  )

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label
        htmlFor={inputId}
        className={cn('text-sm font-medium text-text-2', hideLabel && 'sr-only')}
      >
        {label}
      </label>
      {prefix || suffix ? (
        <div className="relative">
          {prefix ? (
            <span
              ref={prefixPad.measure}
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-text-3"
            >
              {prefix}
            </span>
          ) : null}
          {input}
          {suffix ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-sm text-text-3"
            >
              {suffix}
            </span>
          ) : null}
        </div>
      ) : revealable ? (
        <div className="relative">
          {input}
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            aria-label={`${revealed ? 'Hide' : 'Show'} ${/confirm/i.test(label) ? 'confirm password' : 'password'}`}
            aria-pressed={revealed}
            aria-controls={inputId}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-sm text-text-3 hover:text-text focus-visible:text-text focus-visible:outline-offset-[-2px] lg:w-9"
          >
            {revealed ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
      ) : (
        input
      )}
      {capsLock ? (
        <span id={capsId} className="text-sm font-medium text-am" role="status">
          Caps Lock is on
        </span>
      ) : null}
      {/* Messages are announced as they appear (screen readers hear them without moving focus). */}
      {shown ? (
        <span id={messageId} className="text-sm text-ro" aria-live="polite">
          {shown}
        </span>
      ) : success ? (
        <span id={messageId} className="text-sm text-em" aria-live="polite">
          {success}
        </span>
      ) : hint ? (
        <span id={messageId} className="text-sm text-text-3">
          {hint}
        </span>
      ) : null}
    </div>
  )
}
