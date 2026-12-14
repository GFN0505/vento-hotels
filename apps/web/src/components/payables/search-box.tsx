// A list's search box: typed text reaches the address 300ms after the last key, and a change from
// outside (Clear filters, the back button) resets it. Shared by Bills and Suppliers.
import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Input } from '@/components/ui/field'

type Props = {
  id: string
  label: string
  placeholder: string
  value: string | undefined
  onChange: (q: string | undefined) => void
}

export function SearchBox({ id, label, placeholder, value, onChange }: Props) {
  const [text, setText] = useState(value ?? '')
  // biome-ignore lint/correctness/useExhaustiveDependencies: reacts to the address only.
  useEffect(() => {
    if ((value ?? '') !== text.trim()) setText(value ?? '')
  }, [value])
  useEffect(() => {
    const timer = setTimeout(() => {
      const q = text.trim() || undefined
      if (q !== value) onChange(q)
    }, 300)
    return () => clearTimeout(timer)
  }, [text, value, onChange])
  return (
    <label htmlFor={id} className="relative flex min-w-0 grow basis-56 items-center sm:max-w-xs">
      <span className="sr-only">{label}</span>
      <Search
        className="pointer-events-none absolute left-2.5 size-4 text-text-3"
        aria-hidden="true"
      />
      <Input
        id={id}
        type="search"
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        className="h-11 pl-8 lg:h-8"
      />
    </label>
  )
}
