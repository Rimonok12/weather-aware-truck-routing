import { CloudRain, Snowflake, Wind } from 'lucide-react'

import { formatClock } from '@/lib/format'
import { riskColor } from '@/lib/palette'
import type { Checkpoint } from '@/lib/types'
import { cn } from '@/lib/utils'

interface Props {
  checkpoints: Checkpoint[]
  hovered: number | null
  onHover: (i: number | null) => void
  onFocus: (cp: Checkpoint) => void
}

/** Timeline of the selected route's checkpoints (mile, ETA, weather, risk). */
export function CheckpointList({ checkpoints, hovered, onHover, onFocus }: Props) {
  const last = checkpoints.length - 1
  return (
    <ol className="relative">
      {checkpoints.map((cp) => {
        const color = riskColor(cp.risk.level)
        return (
          <li key={cp.i}>
            <button
              type="button"
              onMouseEnter={() => onHover(cp.i)}
              onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(cp.i)}
              onClick={() => onFocus(cp)}
              className={cn(
                'press group grid w-full grid-cols-[42px_14px_1fr_auto] items-center gap-2 rounded-lg px-2 py-1.5 text-left',
                hovered === cp.i ? 'bg-fill-strong' : 'hover:bg-fill',
              )}
            >
              <span className="font-mono text-[11px] text-muted-foreground tabular">{cp.i === 0 ? 'Start' : cp.i === last ? 'End' : `${Math.round(cp.mile)}`}</span>
              <span className="relative flex h-full justify-center">
                <span className="absolute inset-y-[-8px] w-px bg-line" />
                <span className="relative mt-[3px] size-2.5 rounded-full ring-2 ring-marker-ring transition-transform group-hover:scale-125" style={{ background: color }} />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 text-[13px]">
                  <span className="tabular">{formatClock(cp.eta)}</span>
                  <span className="text-[11px] font-medium" style={{ color }}>
                    {cp.risk.label}
                  </span>
                </span>
                <span className="mt-0.5 flex items-center gap-2.5 text-[11px] text-muted-foreground tabular">
                  <span className="flex items-center gap-0.5" title={`Gusts ${Math.round(cp.weather.gust_mph)} mph`}>
                    <Wind className="size-3" />
                    {Math.round(cp.weather.wind_mph)}
                  </span>
                  <span className="flex items-center gap-0.5">
                    <CloudRain className="size-3" />
                    {cp.weather.rain_in_hr.toFixed(2)}
                  </span>
                  {cp.weather.snow_in_hr > 0 && (
                    <span className="flex items-center gap-0.5">
                      <Snowflake className="size-3" />
                      {cp.weather.snow_in_hr.toFixed(2)}
                    </span>
                  )}
                  {cp.risk.load_rule && <span className="truncate text-amber-600 dark:text-amber-300/90">load rule</span>}
                </span>
              </span>
              <span className="text-[11px] text-muted-foreground tabular">{cp.segment_miles.toFixed(0)} mi</span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
