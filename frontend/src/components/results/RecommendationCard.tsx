import { motion } from 'motion/react'
import { AlertTriangle, ShieldCheck, Sparkles } from 'lucide-react'

import { formatDayClock, formatDuration, formatMiles } from '@/lib/format'
import { ROUTE_COLORS, riskColor } from '@/lib/palette'
import type { IntervalResult, RouteOption } from '@/lib/types'

export function RecommendationCard({ routes, result }: { routes: RouteOption[]; result: IntervalResult }) {
  const rec = result.recommendation
  const route = routes.find((r) => r.id === rec.route_id)!
  const s = result.summaries[rec.route_id]
  const color = ROUTE_COLORS[route.id]
  const severePlus = s.miles_by_level.severe + s.miles_by_level.no_travel

  return (
    <motion.div
      key={`${rec.route_id}-${s.avg_risk}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
      className="relative overflow-hidden rounded-2xl border border-white/10 p-4"
      style={{ background: `radial-gradient(120% 140% at 0% 0%, ${color}26 0%, transparent 55%), linear-gradient(180deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02))` }}
    >
      <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.1em] text-muted-foreground uppercase">
        <Sparkles className="size-3.5" style={{ color }} /> Recommended
      </div>
      <div className="mt-1.5 flex items-end justify-between gap-3">
        <div>
          <div className="text-2xl font-semibold tracking-tight" style={{ color }}>
            {route.name}
          </div>
          <div className="mt-0.5 text-sm text-muted-foreground tabular">
            {formatDuration(route.duration_s)} · {formatMiles(route.distance_mi)} · arrives {formatDayClock(route.arrival)}
          </div>
        </div>
        <div className="flex flex-col items-end">
          <span className="text-[11px] text-muted-foreground">Severe+ miles</span>
          <span className="text-xl font-semibold tabular" style={{ color: severePlus > 0 ? riskColor(3) : riskColor(0) }}>
            {Math.round(severePlus)}
          </span>
        </div>
      </div>

      <ul className="mt-3 space-y-1.5">
        {rec.reasons.map((reason) => (
          <li key={reason} className="flex gap-2 text-[13px] leading-snug text-foreground/90">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-emerald-300" />
            <span>{reason}</span>
          </li>
        ))}
        {rec.warnings.map((w) => (
          <li key={w} className="flex gap-2 rounded-lg bg-amber-400/10 px-2 py-1.5 text-[13px] leading-snug text-amber-200">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
            <span>{w}</span>
          </li>
        ))}
      </ul>
    </motion.div>
  )
}
