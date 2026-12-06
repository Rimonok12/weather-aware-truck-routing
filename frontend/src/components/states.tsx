import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { CheckCircle2, CloudSun, Loader2, MapPinned, Route, ShieldCheck, Waypoints } from 'lucide-react'

import { EXAMPLES, type Example } from '@/lib/examples'
import { cn } from '@/lib/utils'

const STEPS = [
  { icon: MapPinned, label: 'Locating origin & destination' },
  { icon: Route, label: 'Building 3 truck route options' },
  { icon: Waypoints, label: 'Placing checkpoints with ETAs' },
  { icon: CloudSun, label: 'Fetching hourly forecasts' },
  { icon: ShieldCheck, label: 'Scoring risk & ranking routes' },
]

/** Progress hint while the plan request runs (steps advance on a timer; the request is one call). */
export function PlanningSteps() {
  const [step, setStep] = useState(0)
  useEffect(() => {
    const t = window.setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 1100)
    return () => window.clearInterval(t)
  }, [])
  return (
    <div className="space-y-1.5">
      {STEPS.map(({ icon: Icon, label }, i) => (
        <motion.div
          key={label}
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: i <= step ? 1 : 0.35, x: 0 }}
          transition={{ delay: i * 0.05 }}
          className="flex items-center gap-2.5 rounded-xl border border-line bg-fill px-3 py-2.5 text-[13px]"
        >
          {i < step ? (
            <CheckCircle2 className="size-4 text-emerald-500" />
          ) : i === step ? (
            <Loader2 className="size-4 animate-spin text-brand" />
          ) : (
            <Icon className="size-4 text-muted-foreground" />
          )}
          <span className={cn(i <= step ? 'text-foreground' : 'text-muted-foreground')}>{label}</span>
        </motion.div>
      ))}
    </div>
  )
}

export function EmptyState({ onExample }: { onExample: (e: Example) => void }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
      className="glass pointer-events-auto w-[min(560px,calc(100vw-2rem))] rounded-3xl p-6"
    >
      <div className="text-[11px] font-medium tracking-[0.14em] text-brand uppercase">Weather-aware truck routing</div>
      <h2 className="mt-2 text-[26px] leading-tight font-semibold tracking-tight">
        Pick the <span className="text-brand">safest</span> haul, not just the fastest.
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        Three route options, hourly forecasts sampled at the truck's ETA every 10, 25 or 50 miles, load-aware wind rules, and a
        48-hour weather heatmap along the corridor.
      </p>
      <div className="mt-5 grid gap-2 sm:grid-cols-3">
        {EXAMPLES.map((ex) => (
          <button
            key={ex.title}
            type="button"
            onClick={() => onExample(ex)}
            className="press group rounded-2xl border border-line bg-fill p-3 text-left hover:-translate-y-0.5 hover:border-line-strong hover:bg-fill-strong hover:shadow-[0_12px_30px_-18px_rgba(15,23,42,0.5)]"
          >
            <div className="text-[13px] font-medium">{ex.title}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{ex.note}</div>
            <div className="mt-2 text-[11px] text-brand opacity-0 transition group-hover:opacity-100">Plan this trip →</div>
          </button>
        ))}
      </div>
    </motion.div>
  )
}
