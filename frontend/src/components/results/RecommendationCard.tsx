import { motion } from 'motion/react'
import { AlertTriangle, Check, Info, ShieldCheck } from 'lucide-react'

import { Eyebrow } from '@/components/kit'
import { formatDayClock, formatDuration, formatMiles } from '@/lib/format'
import { ROUTE_COLORS, riskColor } from '@/lib/palette'
import type { IntervalResult, RouteOption } from '@/lib/types'

export function RecommendationCard({ routes, result, notices = [] }: { routes: RouteOption[]; result: IntervalResult; notices?: string[] }) {
  const rec = result.recommendation
  const route = routes.find((r) => r.id === rec.route_id)!
  const s = result.summaries[rec.route_id]
  const color = ROUTE_COLORS[route.id]
  const severePlus = s.miles_by_level.severe + s.miles_by_level.no_travel

  return (
    <motion.div
      key={`${rec.route_id}-${s.avg_risk}`}
      initial={{ opacity: 0, y: 10, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 300, damping: 28 }}
      className="relative overflow-hidden rounded-2xl border border-line bg-fill p-4"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: color }} />
      <div className="pl-1">
        <Eyebrow className="flex items-center gap-1.5">
          <ShieldCheck className="size-3.5" style={{ color }} /> Recommended route
        </Eyebrow>
        <div className="mt-1.5 flex items-end justify-between gap-3">
          <div>
            <div className="text-2xl font-semibold tracking-tight">
              <span style={{ color }}>●</span> {route.name}
            </div>
            <div className="mt-0.5 text-sm text-muted-foreground tabular">
              {formatDuration(route.duration_s)} · {formatMiles(route.distance_mi)} · arrives {formatDayClock(route.arrival)}
            </div>
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <span className="text-[11px] text-muted-foreground">Severe+ miles</span>
            <span className="text-xl font-semibold tabular" style={{ color: severePlus > 0 ? riskColor(3) : riskColor(0) }}>
              {Math.round(severePlus)}
            </span>
          </div>
        </div>

        <ul className="mt-3 space-y-1.5">
          {rec.reasons.map((reason, i) => (
            <motion.li
              key={reason}
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.08 + i * 0.06 }}
              className="flex gap-2 text-[13px] leading-snug text-foreground/90"
            >
              <Check className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-300" />
              <span>{reason}</span>
            </motion.li>
          ))}
          {notices.map((n) => (
            <li key={n} className="flex gap-2 rounded-lg bg-sky-500/10 px-2 py-1.5 text-[13px] leading-snug text-sky-800 dark:text-sky-200">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              <span>{n}</span>
            </li>
          ))}
          {rec.warnings.map((w) => (
            <li key={w} className="flex gap-2 rounded-lg bg-amber-500/10 px-2 py-1.5 text-[13px] leading-snug text-amber-700 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{w}</span>
            </li>
          ))}
        </ul>
      </div>
    </motion.div>
  )
}
