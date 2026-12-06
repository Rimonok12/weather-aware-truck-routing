import { motion } from 'motion/react'
import { Award, Gauge, Timer } from 'lucide-react'

import { formatClock, formatDuration, formatMiles } from '@/lib/format'
import { ROUTE_COLORS, riskColor } from '@/lib/palette'
import type { IntervalResult, RouteId, RouteOption } from '@/lib/types'
import { cn } from '@/lib/utils'

import { RiskBar } from './RiskBar'

const STRATEGY: Record<RouteOption['strategy'], string> = {
  fastest: 'Fastest',
  'engine-alternate': 'Alternate',
  'corridor-exclusion': 'Alternate corridor',
  'via-detour': 'Detour',
}

interface Props {
  routes: RouteOption[]
  result: IntervalResult
  selected: RouteId
  onSelect: (id: RouteId) => void
  onHover: (id: RouteId | null) => void
}

export function RouteCards({ routes, result, selected, onSelect, onHover }: Props) {
  const rank = result.recommendation.ranking
  const ordered = [...routes].sort((a, b) => rank.indexOf(a.id) - rank.indexOf(b.id))
  return (
    <div className="space-y-2">
      {ordered.map((route, i) => {
        const s = result.summaries[route.id]
        const recommended = route.id === result.recommendation.route_id
        const active = route.id === selected
        return (
          <motion.button
            layout
            key={route.id}
            type="button"
            onClick={() => onSelect(route.id)}
            onMouseEnter={() => onHover(route.id)}
            onMouseLeave={() => onHover(null)}
            aria-pressed={active}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            whileTap={{ scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34, delay: i * 0.05 }}
            className={cn(
              'group relative w-full overflow-hidden rounded-2xl border p-3.5 text-left transition-[border-color,background-color,box-shadow] duration-200',
              active
                ? 'border-line-strong bg-fill-strong shadow-[0_8px_24px_-16px_rgba(15,23,42,0.45)]'
                : 'border-line bg-fill hover:border-line-strong hover:bg-fill-strong',
            )}
          >
            <span
              aria-hidden
              className="absolute inset-y-3 left-0 w-[3px] rounded-r-full transition-opacity"
              style={{ background: ROUTE_COLORS[route.id], opacity: active ? 1 : 0.5 }}
            />
            <div className="flex items-start justify-between gap-3 pl-1.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-semibold">{route.name}</span>
                  <span className="rounded-md border border-line px-1.5 py-px text-[10px] tracking-wide text-muted-foreground uppercase">
                    {STRATEGY[route.strategy]}
                  </span>
                  {recommended && (
                    <span className="flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-px text-[10px] font-semibold tracking-wide text-emerald-600 uppercase dark:text-emerald-300">
                      <Award className="size-3" /> Best
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground tabular">
                  <span className="flex items-center gap-1">
                    <Timer className="size-3.5" />
                    {formatDuration(route.duration_s)}
                  </span>
                  <span>{formatMiles(route.distance_mi)}</span>
                  <span>arrive {formatClock(route.arrival)}</span>
                </div>
              </div>
              <span className="font-mono text-xs text-muted-foreground tabular">#{i + 1}</span>
            </div>

            <div className="mt-3 pl-1.5">
              <RiskBar summary={s} />
              <div className="mt-2 grid grid-cols-4 gap-1 text-[11px] tabular">
                <Stat label="Severe+" value={formatMiles(s.miles_by_level.severe + s.miles_by_level.no_travel)} tone={s.miles_by_level.severe + s.miles_by_level.no_travel > 0 ? '#ef4444' : undefined} />
                <Stat label="High" value={formatMiles(s.miles_by_level.high)} tone={s.miles_by_level.high > 0 ? '#fb923c' : undefined} />
                <Stat label="Avg risk" value={s.avg_risk.toFixed(2)} />
                <div>
                  <div className="text-muted-foreground">Peak</div>
                  <div className="flex items-center gap-1 font-medium">
                    <Gauge className="size-3" style={{ color: riskColor(s.max_level) }} />
                    <span style={{ color: riskColor(s.max_level) }}>{s.max_label}</span>
                  </div>
                </div>
              </div>
            </div>
          </motion.button>
        )
      })}
    </div>
  )
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div>
      <div className="text-muted-foreground">{label}</div>
      <div className="font-medium" style={tone ? { color: tone } : undefined}>
        {value}
      </div>
    </div>
  )
}
