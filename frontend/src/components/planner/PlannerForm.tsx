import { ArrowDownUp, CalendarClock, Loader2, Route as RouteIcon, Weight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Slider } from '@/components/ui/slider'
import { formatLbs, localZone, toLocalInput } from '@/lib/format'
import type { Interval, Place } from '@/lib/types'
import { cn } from '@/lib/utils'

import { PlaceInput } from './PlaceInput'

export interface FormState {
  originText: string
  origin: Place | null
  destinationText: string
  destination: Place | null
  departure: string // datetime-local value, browser zone
  loadLbs: number
  interval: Interval
}

interface Props {
  form: FormState
  onChange: (patch: Partial<FormState>) => void
  onSubmit: () => void
  loading: boolean
  errors: Record<string, string[]>
}

const LOAD_PRESETS = [0, 20_000, 35_000, 45_000]
const INTERVALS: Interval[] = [10, 25, 50]

function loadHint(lbs: number) {
  if (lbs > 40_000) return '35–44 mph wind → Severe · 45–54 mph → No Travel'
  if (lbs > 30_000) return '45–54 mph wind → No Travel for this load'
  return 'Standard wind thresholds apply'
}

function departurePresets(): { label: string; value: Date }[] {
  const now = new Date()
  const soon = new Date(now)
  soon.setMinutes(Math.ceil(now.getMinutes() / 15) * 15 + 15, 0, 0)
  const inSix = new Date(now.getTime() + 6 * 3600_000)
  inSix.setMinutes(0, 0, 0)
  const tomorrow = new Date(now)
  tomorrow.setDate(now.getDate() + 1)
  tomorrow.setHours(6, 0, 0, 0)
  return [
    { label: 'Now', value: soon },
    { label: '+6 h', value: inSix },
    { label: 'Tomorrow 6 AM', value: tomorrow },
  ]
}

export function PlannerForm({ form, onChange, onSubmit, loading, errors }: Props) {
  const swap = () =>
    onChange({
      origin: form.destination,
      originText: form.destinationText,
      destination: form.origin,
      destinationText: form.originText,
    })

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
    >
      <div className="relative space-y-3">
        <PlaceInput
          label="Origin"
          placeholder="City, address or depot"
          accent="#34d399"
          value={form.origin}
          text={form.originText}
          invalid={!!errors.origin}
          onTextChange={(t) => onChange({ originText: t, origin: null })}
          onSelect={(p) => onChange({ origin: p, originText: p.label })}
        />
        <button
          type="button"
          onClick={swap}
          aria-label="Swap origin and destination"
          className="absolute top-[52px] right-3 z-10 grid size-7 place-items-center rounded-full border border-white/10 bg-[#141a2c] text-muted-foreground transition hover:text-foreground"
        >
          <ArrowDownUp className="size-3.5" />
        </button>
        <PlaceInput
          label="Destination"
          placeholder="Where is the load going?"
          accent="#f472b6"
          value={form.destination}
          text={form.destinationText}
          invalid={!!errors.destination}
          onTextChange={(t) => onChange({ destinationText: t, destination: null })}
          onSelect={(p) => onChange({ destination: p, destinationText: p.label })}
        />
      </div>

      <div>
        <label htmlFor="departure" className="mb-1.5 flex items-center justify-between text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
          <span className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" /> Departure
          </span>
          <span className="tracking-normal normal-case">{localZone()}</span>
        </label>
        <input
          id="departure"
          type="datetime-local"
          value={form.departure}
          onChange={(e) => onChange({ departure: e.target.value })}
          className={cn(
            'h-11 w-full rounded-xl border bg-white/[0.035] px-3 text-[15px] text-foreground tabular outline-none [color-scheme:dark] focus:border-white/25',
            errors.departure ? 'border-destructive/70' : 'border-white/10',
          )}
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {departurePresets().map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => onChange({ departure: toLocalInput(p.value) })}
              className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-muted-foreground transition hover:border-white/20 hover:text-foreground"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
          <label htmlFor="load" className="flex items-center gap-1.5">
            <Weight className="size-3.5" /> Load weight
          </label>
          <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.035] px-2 py-0.5 tracking-normal normal-case">
            <input
              id="load"
              type="number"
              inputMode="numeric"
              min={0}
              max={80000}
              step={500}
              value={form.loadLbs}
              onChange={(e) => onChange({ loadLbs: Math.max(0, Math.min(80000, Number(e.target.value) || 0)) })}
              className="w-[68px] bg-transparent text-right text-sm font-medium text-foreground tabular outline-none"
            />
            <span className="text-xs text-muted-foreground">lb</span>
          </div>
        </div>
        <Slider
          aria-label="Load weight"
          min={0}
          max={80000}
          step={500}
          value={[form.loadLbs]}
          onValueChange={([v]) => onChange({ loadLbs: v })}
          className="py-2 [&_[data-slot=slider-range]]:bg-gradient-to-r [&_[data-slot=slider-range]]:from-sky-400 [&_[data-slot=slider-range]]:to-violet-400"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex gap-1">
            {LOAD_PRESETS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onChange({ loadLbs: v })}
                className={cn(
                  'rounded-md px-1.5 py-0.5 text-[11px] tabular transition',
                  form.loadLbs === v ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {v === 0 ? 'Empty' : `${v / 1000}k`}
              </button>
            ))}
          </div>
          <span className="truncate text-[11px] text-muted-foreground" title={loadHint(form.loadLbs)}>
            {loadHint(form.loadLbs)}
          </span>
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
          <RouteIcon className="size-3.5" /> Weather sampling
        </div>
        <div role="radiogroup" aria-label="Weather sampling interval" className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
          {INTERVALS.map((iv) => (
            <button
              key={iv}
              type="button"
              role="radio"
              aria-checked={form.interval === iv}
              onClick={() => onChange({ interval: iv })}
              className={cn(
                'rounded-lg py-1.5 text-sm tabular transition',
                form.interval === iv ? 'bg-white/[0.1] text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              every {iv} mi
            </button>
          ))}
        </div>
      </div>

      <Button
        type="submit"
        disabled={loading}
        className="relative h-12 w-full overflow-hidden rounded-xl border-0 bg-gradient-to-r from-sky-400 via-indigo-400 to-fuchsia-400 text-[15px] font-semibold text-slate-950 shadow-[0_10px_40px_-10px_rgba(125,211,252,0.6)] transition hover:brightness-110 disabled:opacity-80"
      >
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Planning routes…
          </>
        ) : (
          <>Find the safest route · {formatLbs(form.loadLbs)}</>
        )}
      </Button>
    </form>
  )
}
