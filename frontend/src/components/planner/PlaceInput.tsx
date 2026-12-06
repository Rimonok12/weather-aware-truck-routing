import { useEffect, useId, useRef, useState } from 'react'
import { Loader2, MapPin } from 'lucide-react'

import { api } from '@/lib/api'
import type { Place } from '@/lib/types'
import { cn } from '@/lib/utils'

interface Props {
  label: string
  placeholder: string
  value: Place | null
  text: string
  onTextChange: (text: string) => void
  onSelect: (place: Place) => void
  accent: string
  invalid?: boolean
}

/** Accessible combobox with debounced place search (Photon via the Django API). */
export function PlaceInput({ label, placeholder, value, text, onTextChange, onSelect, accent, invalid }: Props) {
  const id = useId()
  const [results, setResults] = useState<Place[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [loading, setLoading] = useState(false)
  const blurTimer = useRef<number | undefined>(undefined)

  const query = text.trim()
  const searching = query.length >= 2 && !(value && value.label === text)

  useEffect(() => {
    if (!searching) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      try {
        const found = await api.geocode(query, controller.signal)
        setResults(found)
        setActive(0)
      } catch {
        if (!controller.signal.aborted) setResults([])
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 250)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [query, searching])

  const choose = (place: Place) => {
    onSelect(place)
    setOpen(false)
    setResults([])
  }

  const listId = `${id}-list`
  const showList = open && searching && results.length > 0

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1.5 block text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </label>
      <div
        className={cn(
          'group flex h-11 items-center gap-2.5 rounded-xl border bg-fill px-3 transition-[border-color,background-color,box-shadow] duration-200 focus-within:border-brand/60 focus-within:bg-fill-strong focus-within:shadow-[0_0_0_4px_color-mix(in_oklab,var(--brand)_14%,transparent)]',
          invalid ? 'border-destructive/70' : 'border-line',
        )}
      >
        <span className="relative flex size-2.5 shrink-0 items-center justify-center">
          <span className="relative inline-flex size-2.5 rounded-full ring-[3px]" style={{ background: accent, ['--tw-ring-color' as string]: `${accent}33` }} />
        </span>
        <input
          id={id}
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="h-full w-full min-w-0 bg-transparent text-[15px] text-foreground outline-none placeholder:text-muted-foreground/70"
          placeholder={placeholder}
          value={text}
          onChange={(e) => {
            onTextChange(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            blurTimer.current = window.setTimeout(() => setOpen(false), 120)
          }}
          onKeyDown={(e) => {
            if (!showList) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              setActive((a) => (a + 1) % results.length)
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setActive((a) => (a - 1 + results.length) % results.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              choose(results[active])
            } else if (e.key === 'Escape') {
              setOpen(false)
            }
          }}
        />
        {loading && searching && <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-hidden />}
      </div>
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="glass absolute z-50 mt-1.5 max-h-72 w-full origin-top animate-in fade-in-0 zoom-in-95 overflow-auto rounded-xl p-1 duration-150 scrollbar-thin"
          onMouseDown={() => window.clearTimeout(blurTimer.current)}
        >
          {results.map((place, i) => (
            <li
              key={`${place.lat},${place.lon},${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(place)
              }}
              className={cn(
                'flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors',
                i === active ? 'bg-fill-strong text-foreground' : 'text-foreground/85',
              )}
            >
              <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{place.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
