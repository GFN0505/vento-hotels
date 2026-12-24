import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Tailwind v4 keeps a `leading-*` class over a size's own line height whatever the order, so a
// size class must not drop it (tailwind-merge's default does, which flattened large headings).
const twMerge = extendTailwindMerge({ override: { conflictingClassGroups: { 'font-size': [] } } })

// Joins class names and lets later Tailwind classes override earlier ones.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
