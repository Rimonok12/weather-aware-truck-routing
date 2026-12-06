import { HEAT_METRICS, HEAT_RAMP, RISK } from '@/lib/palette'
import type { HeatMetric } from '@/lib/types'

export function Legend({ metric, showHeatmap }: { metric: HeatMetric; showHeatmap: boolean }) {
  const meta = HEAT_METRICS[metric]
  return (
    <div className="glass pointer-events-auto w-[220px] rounded-2xl p-3 text-[11px]">
      <div className="mb-1.5 font-medium tracking-wide text-muted-foreground uppercase">Checkpoint risk</div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-1">
        {RISK.map((r) => (
          <div key={r.key} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ background: r.color }} />
            <span>{r.label}</span>
          </div>
        ))}
      </div>
      {showHeatmap && (
        <>
          <div className="mt-3 mb-1.5 font-medium tracking-wide text-muted-foreground uppercase">Heatmap · {meta.label}</div>
          <div className="h-2 rounded-full" style={{ background: `linear-gradient(90deg, ${HEAT_RAMP.slice(1).map(([, c]) => c).join(', ')})` }} />
          <div className="mt-1 flex justify-between text-[10px] text-muted-foreground tabular">
            {meta.ticks.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
          <div className="mt-1 text-[10px] text-muted-foreground">Colours use the same risk classes for every layer.</div>
        </>
      )}
    </div>
  )
}
