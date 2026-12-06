import { ArrowDownUp, ArrowRight, CalendarClock, Loader2, Route as RouteIcon, Weight } from 'lucide-react'
import { motion } from 'motion/react'

import { Eyebrow, Segmented } from '@/components/kit'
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
const INTERVAL_OPTIONS: { value: Interval; label: string }[] = [
  { value: 10, label: 'every 10 mi' },
  { value: 25, label: 'every 25 mi' },
  { value: 50, label: 'every 50 mi' },
]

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
          accent="#10b981"
          value={form.origin}
          text={form.originText}
          invalid={!!errors.origin}
          onTextChange={(t) => onChange({ originText: t, origin: null })}
          onSelect={(p) => onChange({ origin: p, originText: p.label })}
        />
        <motion.button
          type="button"
          onClick={swap}
          whileTap={{ rotate: 180, scale: 0.9 }}
          transition={{ type: 'spring', stiffness: 500, damping: 26 }}
          aria-label="Swap origin and destination"
          className="absolute top-[52px] right-3 z-10 grid size-7 place-items-center rounded-full border border-line bg-popover text-muted-foreground shadow-sm transition-colors hover:text-foreground"
        >
          <ArrowDownUp className="size-3.5" />
        </motion.button>
        <PlaceInput
          label="Destination"
          placeholder="Where is the load going?"
          accent="#ec4899"
          value={form.destination}
          text={form.destinationText}
          invalid={!!errors.destination}
          onTextChange={(t) => onChange({ destinationText: t, destination: null })}
          onSelect={(p) => onChange({ destination: p, destinationText: p.label })}
        />
      </div>

      <div>
        <label htmlFor="departure" className="mb-1.5 flex items-center justify-between">
          <Eyebrow className="flex items-center gap-1.5">
            <CalendarClock className="size-3.5" /> Departure
          </Eyebrow>
          <span className="text-[11px] text-muted-foreground">{localZone()}</span>
        </label>
        <input
          id="departure"
          type="datetime-local"
          value={form.departure}
          onChange={(e) => onChange({ departure: e.target.value })}
          className={cn(
            'h-11 w-full rounded-xl border bg-fill px-3 text-[15px] text-foreground tabular outline-none transition-[border-color,box-shadow] focus:border-brand/60 focus:shadow-[0_0_0_4px_color-mix(in_oklab,var(--brand)_14%,transparent)]',
            errors.departure ? 'border-destructive/70' : 'border-line',
          )}
        />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {departurePresets().map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => onChange({ departure: toLocalInput(p.value) })}
              className="press rounded-full border border-line bg-fill px-2.5 py-1 text-xs text-muted-foreground hover:border-line-strong hover:text-foreground"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="mb-1.5 flex items-center justify-between">
          <label htmlFor="load">
            <Eyebrow className="flex items-center gap-1.5">
              <Weight className="size-3.5" /> Load weight
            </Eyebrow>
          </label>
          <div className="flex items-center gap-1 rounded-lg border border-line bg-fill px-2 py-0.5">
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
          className="py-2 [&_[data-slot=slider-range]]:bg-brand [&_[data-slot=slider-thumb]]:border-brand [&_[data-slot=slider-thumb]]:size-4 [&_[data-slot=slider-thumb]]:transition-transform [&_[data-slot=slider-thumb]]:active:scale-125"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex gap-1">
            {LOAD_PRESETS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => onChange({ loadLbs: v })}
                className={cn('press rounded-md px-1.5 py-0.5 text-[11px] tabular', form.loadLbs === v ? 'bg-fill-strong text-foreground' : 'text-muted-foreground hover:text-foreground')}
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
        <Eyebrow className="mb-1.5 flex items-center gap-1.5">
          <RouteIcon className="size-3.5" /> Weather sampling
        </Eyebrow>
        <Segmented ariaLabel="Weather sampling interval" value={form.interval} options={INTERVAL_OPTIONS} onChange={(iv) => onChange({ interval: iv })} />
      </div>

      <motion.button
        type="submit"
        disabled={loading}
        whileTap={{ scale: 0.98 }}
        className="group relative flex h-12 w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-brand text-[15px] font-semibold text-brand-foreground shadow-[0_10px_30px_-12px_var(--brand)] transition-[filter,box-shadow] hover:brightness-110 disabled:opacity-80"
      >
        {/* light sweep on hover */}
        <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-1/3 w-1/3 -skew-x-12 bg-white/25 opacity-0 transition-all duration-700 group-hover:left-[110%] group-hover:opacity-100" />
        {loading ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Planning routes…
          </>
        ) : (
          <>
            Plan safest route · {formatLbs(form.loadLbs)}
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </>
        )}
      </motion.button>
    </form>
  )
}
