// Home's welcome (as in Vento Real Estate): navy with the brand's slow light, a faint dot grid and
// the V drawing itself in the corner, the same craft as the sign-in panel. Calm by design: it all
// stays still for people who ask for reduced motion. `overflow-clip`, not hidden: a focused button
// inside must never scroll the glows sideways.
// Floor roles (waiter, attendant, maintenance) get the compact banner: on a phone their work, not the
// greeting, fills the first screen.
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

type WelcomeBannerProps = {
  date: string
  title: ReactNode
  subtitle: ReactNode
  aside?: ReactNode
  compact?: boolean
}

export function WelcomeBanner({ date, title, subtitle, aside, compact }: WelcomeBannerProps) {
  return (
    <section
      className={cn(
        'auth-panel relative overflow-clip rounded-2xl text-white',
        compact ? 'px-5 py-5 sm:px-8 sm:py-6' : 'px-6 py-8 sm:px-10 sm:py-11',
      )}
    >
      <div className="auth-glow auth-glow-violet" aria-hidden="true" />
      <div className="auth-glow auth-glow-cyan" aria-hidden="true" />
      <div className="auth-grid" aria-hidden="true" />
      <svg
        viewBox="0 0 100 100"
        aria-hidden="true"
        className="auth-draw pointer-events-none absolute -right-10 -bottom-28 size-[340px] text-white opacity-[0.08] sm:right-8 sm:size-[380px]"
      >
        <path
          d="M24 22 L50 78 L76 22"
          fill="none"
          stroke="currentColor"
          strokeWidth={7}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="50" cy="27" r="9" className="text-logo-dot" fill="currentColor" />
      </svg>
      <div
        className={cn(
          'relative flex flex-wrap items-end justify-between',
          compact ? 'gap-4' : 'gap-6',
        )}
      >
        <div className={cn('flex min-w-0 flex-col', compact ? 'gap-1' : 'gap-2')}>
          <p className="auth-rise text-sm font-medium text-side-text">{date}</p>
          <h1
            tabIndex={-1}
            className={cn(
              'auth-rise font-semibold tracking-[-0.025em] focus:outline-none',
              // The line height comes after the size: cn() drops a leading-* placed before a
              // text-* size, which left a 46px greeting on a 20px line, crowding the date (D33).
              compact ? 'text-2xl leading-tight' : 'text-[clamp(28px,4.2vw,46px)] leading-tight',
            )}
            style={{ animationDelay: '80ms' }}
          >
            {title}
          </h1>
          <p className="auth-rise text-md text-side-text" style={{ animationDelay: '160ms' }}>
            {subtitle}
          </p>
        </div>
        {aside ? (
          <div className="auth-rise relative" style={{ animationDelay: '240ms' }}>
            {aside}
          </div>
        ) : null}
      </div>
    </section>
  )
}
