import { useEffect, useMemo, useRef } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Eye, EyeOff, Pause, Play, Truck } from 'lucide-react'

import { Segmented } from '@/components/kit'
import { Slider } from '@/components/ui/slider'
import { formatDayHour, formatMiles } from '@/lib/format'
import { HEAT_METRICS, classIndex } from '@/lib/palette'
import type { HeatMetric, Heatmap, RouteId } from '@/lib/types'
import { cn } from '@/lib/utils'

interface Props {
  heatmap: Heatmap
  hour: number
  onHour: (h: number) => void
  playing: boolean
  onPlaying: (p: boolean) => void
  metric: HeatMetric
  onMetric: (m: HeatMetric) => void
  showHeatmap: boolean
  onShowHeatmap: (v: boolean) => void
  truck: { route: RouteId; mile: number; arrived: boolean } | null
}

const METRICS: HeatMetric[] = ['risk', 'wind_mph', 'rain_in_hr', 'snow_in_hr']

/** 0–48 h forecast scrubber for the corridor heatmap, with a peak-value sparkline. */
export function ForecastPanel(p: Props) {
  const { heatmap, hour, metric } = p
  const start = useMemo(() => new Date(heatmap.start), [heatmap.start])
  const at = new Date(start.getTime() + hour * 3600_000)

  // Corridor peak per hour for the sparkline (and to show where the worst weather is).
  const peaks = useMemo(() => {
    const rows = heatmap[metric]
    return Array.from({ length: heatmap.hours + 1 }, (_, h) => rows.reduce((m, row) => Math.max(m, row[h] ?? 0), 0))
  }, [heatmap, metric])
  const meta = HEAT_METRICS[metric]
  const peakNow = peaks[Math.round(hour)]

  // Smooth playback: advance a fraction of an hour per animation frame.
  const raf = useRef<number | undefined>(undefined)
  const hourRef = useRef(hour)
  useEffect(() => {
    hourRef.current = hour
  }, [hour])
  useEffect(() => {
    if (!p.playing) return
    let last = performance.now()
    const tick = (now: number) => {
      const next = hourRef.current + ((now - last) / 1000) * 2.4 // ~2.4 forecast hours per second
      last = now
      if (next >= heatmap.hours) {
        p.onHour(heatmap.hours)
        p.onPlaying(false)
        return
      }
      p.onHour(next)
      raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.playing, heatmap.hours])

  const W = 100
  const H = 28
  const path = peaks.map((v, i) => `${(i / heatmap.hours) * W},${H - (classIndex(metric, v) / 4) * (H - 2)}`).join(' L ')

  return (
    <div className="glass pointer-events-auto rounded-2xl p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              if (!p.playing && hour >= heatmap.hours) p.onHour(0)
              p.onPlaying(!p.playing)
            }}
            aria-label={p.playing ? 'Pause forecast animation' : 'Play forecast animation'}
            className="relative grid size-9 place-items-center rounded-full bg-brand text-brand-foreground shadow-md transition-[filter] hover:brightness-110"
          >
            {p.playing && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-brand/40" />}
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={p.playing ? 'pause' : 'play'}
                initial={{ scale: 0.5, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.5, opacity: 0 }}
                transition={{ duration: 0.14 }}
                className="relative grid place-items-center"
              >
                {p.playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
              </motion.span>
            </AnimatePresence>
          </motion.button>
          <div>
            <div className="text-[13px] font-medium tabular">{formatDayHour(at)}</div>
            <div className="text-[11px] text-muted-foreground tabular">T+{hour.toFixed(hour % 1 ? 1 : 0)} h from departure</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <Segmented
            size="sm"
            ariaLabel="Heatmap layer"
            value={metric}
            options={METRICS.map((m) => ({ value: m, label: HEAT_METRICS[m].short }))}
            onChange={(m) => {
              p.onMetric(m)
              if (!p.showHeatmap) p.onShowHeatmap(true)
            }}
          />
          <button
            type="button"
            onClick={() => p.onShowHeatmap(!p.showHeatmap)}
            aria-label={p.showHeatmap ? 'Hide heatmap' : 'Show heatmap'}
            aria-pressed={p.showHeatmap}
            className={cn('press grid size-8 place-items-center rounded-xl border border-line', p.showHeatmap ? 'bg-fill-strong text-foreground' : 'bg-fill text-muted-foreground')}
          >
            {p.showHeatmap ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          </button>
        </div>
      </div>

      <div className="relative mt-3">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -top-1 h-8 w-full opacity-80" aria-hidden>
          <defs>
            <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.45" />
              <stop offset="100%" stopColor="var(--brand)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`M 0,${H} L ${path} L ${W},${H} Z`} fill="url(#spark)" />
          <path d={`M ${path}`} fill="none" stroke="var(--brand)" strokeOpacity="0.8" strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
        </svg>
        <Slider
          aria-label="Forecast hour"
          min={0}
          max={heatmap.hours}
          step={0.25}
          value={[hour]}
          onValueChange={([v]) => {
            p.onPlaying(false)
            p.onHour(v)
          }}
          className="relative pt-8 pb-1 [&_[data-slot=slider-range]]:bg-brand [&_[data-slot=slider-thumb]]:size-4 [&_[data-slot=slider-thumb]]:border-brand [&_[data-slot=slider-thumb]]:transition-transform [&_[data-slot=slider-thumb]]:active:scale-125"
        />
        <div className="mt-1 flex justify-between text-[10px] text-muted-foreground tabular">
          {[0, 12, 24, 36, 48].map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => {
                p.onPlaying(false)
                p.onHour(h)
              }}
              className="press rounded px-1 hover:text-foreground"
            >
              {h === 0 ? 'Depart' : `+${h}h`}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-2 text-[11px] text-muted-foreground tabular">
        <span>
          Corridor peak {meta.label.toLowerCase()}: <span className="font-medium text-foreground">{meta.format(peakNow)}</span>
        </span>
        {p.truck && (
          <span className="flex items-center gap-1.5">
            <Truck className="size-3.5" />
            {p.truck.arrived ? `Route ${p.truck.route} arrived` : `Route ${p.truck.route} at ${formatMiles(p.truck.mile, 0)}`}
          </span>
        )}
      </div>
    </div>
  )
}
