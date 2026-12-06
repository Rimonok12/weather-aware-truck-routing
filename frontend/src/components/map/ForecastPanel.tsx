import { useEffect, useMemo, useRef } from 'react'
import { Eye, EyeOff, Pause, Play, Truck } from 'lucide-react'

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
          <button
            type="button"
            onClick={() => {
              if (!p.playing && hour >= heatmap.hours) p.onHour(0)
              p.onPlaying(!p.playing)
            }}
            aria-label={p.playing ? 'Pause forecast animation' : 'Play forecast animation'}
            className="grid size-9 place-items-center rounded-full bg-white text-slate-950 shadow-md transition hover:scale-105"
          >
            {p.playing ? <Pause className="size-4" /> : <Play className="size-4 translate-x-px" />}
          </button>
          <div>
            <div className="text-[13px] font-medium tabular">{formatDayHour(at)}</div>
            <div className="text-[11px] text-muted-foreground tabular">T+{hour.toFixed(hour % 1 ? 1 : 0)} h from departure</div>
          </div>
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-0.5" role="radiogroup" aria-label="Heatmap layer">
          {METRICS.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={metric === m}
              onClick={() => p.onMetric(m)}
              className={cn('rounded-lg px-2.5 py-1 text-xs transition', metric === m ? 'bg-white/[0.12] text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {HEAT_METRICS[m].short}
            </button>
          ))}
          <button
            type="button"
            onClick={() => p.onShowHeatmap(!p.showHeatmap)}
            aria-label={p.showHeatmap ? 'Hide heatmap' : 'Show heatmap'}
            className="ml-0.5 grid size-7 place-items-center rounded-lg text-muted-foreground transition hover:text-foreground"
          >
            {p.showHeatmap ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          </button>
        </div>
      </div>

      <div className="relative mt-3">
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 -top-1 h-8 w-full opacity-80" aria-hidden>
          <defs>
            <linearGradient id="spark" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#f472b6" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={`M 0,${H} L ${path} L ${W},${H} Z`} fill="url(#spark)" />
          <path d={`M ${path}`} fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="0.6" vectorEffect="non-scaling-stroke" />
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
          className="relative pt-8 pb-1 [&_[data-slot=slider-range]]:bg-gradient-to-r [&_[data-slot=slider-range]]:from-sky-400 [&_[data-slot=slider-range]]:to-fuchsia-400 [&_[data-slot=slider-thumb]]:size-4"
        />
        <div className="mt-1 flex justify-between text-[10px] text-muted-foreground tabular">
          {[0, 12, 24, 36, 48].map((h) => (
            <button key={h} type="button" onClick={() => p.onHour(h)} className="hover:text-foreground">
              {h === 0 ? 'Depart' : `+${h}h`}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between gap-3 border-t border-white/[0.06] pt-2 text-[11px] text-muted-foreground tabular">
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
