import { formatMiles } from '@/lib/format'
import { RISK } from '@/lib/palette'
import type { RouteSummary } from '@/lib/types'

/** Stacked bar of route miles per risk class. */
export function RiskBar({ summary, height = 6 }: { summary: RouteSummary; height?: number }) {
  const total = Object.values(summary.miles_by_level).reduce((a, b) => a + b, 0) || 1
  return (
    <div
      className="flex w-full overflow-hidden rounded-full bg-fill-strong"
      style={{ height }}
      role="img"
      aria-label={RISK.map((r) => `${r.label} ${formatMiles(summary.miles_by_level[r.key])}`).join(', ')}
    >
      {RISK.map((r) => {
        const miles = summary.miles_by_level[r.key]
        if (!miles) return null
        return (
          <div
            key={r.key}
            className="h-full origin-left animate-in fade-in-0 slide-in-from-left-2 transition-[width] duration-500 first:rounded-l-full last:rounded-r-full"
            style={{ width: `${(miles / total) * 100}%`, background: r.color }}
            title={`${r.label}: ${formatMiles(miles)}`}
          />
        )
      })}
    </div>
  )
}
