import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronDown, History, Info, Pencil } from 'lucide-react'
import { toast } from 'sonner'

import { ForecastPanel } from '@/components/map/ForecastPanel'
import { Legend } from '@/components/map/Legend'
import { type HoveredCheckpoint, TripMap } from '@/components/map/TripMap'
import { type FormState, PlannerForm } from '@/components/planner/PlannerForm'
import { CheckpointList } from '@/components/results/CheckpointList'
import { RecommendationCard } from '@/components/results/RecommendationCard'
import { RouteCards } from '@/components/results/RouteCards'
import { EmptyState, PlanningSteps } from '@/components/states'
import type { Example } from '@/lib/examples'
import { Toaster } from '@/components/ui/sonner'
import { ApiError, api } from '@/lib/api'
import { formatDayClock, formatLbs, toLocalInput } from '@/lib/format'
import { mileAtTime } from '@/lib/geo'
import { ROUTE_COLORS } from '@/lib/palette'
import type { HeatMetric, Interval, Plan, PlanListItem, PlanRequest, RouteId } from '@/lib/types'
import { cn } from '@/lib/utils'

const SIDEBAR_W = 420

function defaultDeparture() {
  const d = new Date(Date.now() + 30 * 60_000)
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
  return toLocalInput(d)
}

const initialForm: FormState = {
  originText: '',
  origin: null,
  destinationText: '',
  destination: null,
  departure: defaultDeparture(),
  loadLbs: 35_000,
  interval: 25,
}

export default function App() {
  const [form, setForm] = useState<FormState>(initialForm)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [loading, setLoading] = useState(() => new URLSearchParams(window.location.search).has('plan'))
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({})
  const [editing, setEditing] = useState(true)
  const [selected, setSelected] = useState<RouteId>('A')
  const [hoveredRoute, setHoveredRoute] = useState<RouteId | null>(null)
  const [hoveredCp, setHoveredCp] = useState<HoveredCheckpoint | null>(null)
  const [hour, setHour] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [metric, setMetric] = useState<HeatMetric>('risk')
  const [showHeatmap, setShowHeatmap] = useState(true)
  const [recent, setRecent] = useState<PlanListItem[]>([])
  const scrollRef = useRef<HTMLDivElement>(null)

  const startEditing = useCallback(() => {
    setEditing(true)
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }, [])

  const patchForm = useCallback((patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch })), [])

  const showPlan = useCallback((p: Plan) => {
    setPlan(p)
    setSelected(p.intervals[String(p.request.interval_miles) as '25'].recommendation.route_id)
    setHour(0)
    setPlaying(false)
    setEditing(false)
    setForm((f) => ({
      ...f,
      origin: p.request.origin,
      originText: p.request.origin.label,
      destination: p.request.destination,
      destinationText: p.request.destination.label,
      departure: toLocalInput(new Date(p.request.departure)),
      loadLbs: p.request.load_lbs,
      interval: p.request.interval_miles,
    }))
    const url = new URL(window.location.href)
    url.searchParams.set('plan', p.id)
    window.history.replaceState(null, '', url)
  }, [])

  const runPlan = useCallback(
    async (f: FormState) => {
      if (!f.originText.trim() || !f.destinationText.trim()) {
        setFieldErrors({ ...(f.originText.trim() ? {} : { origin: ['Required'] }), ...(f.destinationText.trim() ? {} : { destination: ['Required'] }) })
        toast.error('Enter both an origin and a destination.')
        return
      }
      const body: PlanRequest = {
        origin: f.origin ?? { query: f.originText },
        destination: f.destination ?? { query: f.destinationText },
        departure: new Date(f.departure).toISOString(),
        load_lbs: f.loadLbs,
        interval_miles: f.interval,
      }
      setLoading(true)
      setFieldErrors({})
      try {
        const p = await api.createPlan(body)
        showPlan(p)
        api.recentPlans().then(setRecent).catch(() => {})
      } catch (err) {
        const e = err instanceof ApiError ? err : new ApiError(0, 'Something went wrong.')
        setFieldErrors(e.fields)
        toast.error(e.message)
      } finally {
        setLoading(false)
      }
    },
    [showPlan],
  )

  const loadPlan = useCallback(
    (id: string) => {
      setLoading(true)
      api
        .getPlan(id)
        .then(showPlan)
        .catch(() => toast.error('That saved plan could not be found.'))
        .finally(() => setLoading(false))
    },
    [showPlan],
  )

  // Deep link (?plan=<id>) and the recent-plans list.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('plan')
    if (id) {
      api
        .getPlan(id)
        .then(showPlan)
        .catch(() => toast.error('That saved plan could not be found.'))
        .finally(() => setLoading(false))
    }
    api.recentPlans().then(setRecent).catch(() => {})
  }, [showPlan])

  const interval = form.interval
  const result = plan?.intervals[String(interval) as '25']

  // Where the selected route's truck is at the slider time (interpolated from 10-mile checkpoint ETAs).
  const truck = useMemo(() => {
    if (!plan) return null
    const route = plan.routes.find((r) => r.id === selected)
    const cps = plan.intervals['10'].checkpoints[selected]
    if (!route || !cps) return null
    const t = new Date(plan.heatmap.start).getTime() + hour * 3600_000
    const mile = mileAtTime(cps.map((c) => ({ mile: c.mile, etaMs: new Date(c.eta).getTime() })), t)
    if (mile === null) return { route: selected, mile: 0, arrived: false }
    return { route: selected, mile, arrived: mile >= route.distance_mi - 0.01 }
  }, [plan, selected, hour])

  const onExample = (ex: Example) => {
    const next: FormState = {
      ...form,
      origin: ex.origin,
      originText: ex.origin.label,
      destination: ex.destination,
      destinationText: ex.destination.label,
      loadLbs: ex.loadLbs,
      departure: defaultDeparture(),
    }
    setForm(next)
    runPlan(next)
  }

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-[#0b1020]">
      <TripMap
        plan={plan}
        interval={interval}
        selected={selected}
        hoveredRoute={hoveredRoute}
        hoveredCheckpoint={hoveredCp}
        onHoverCheckpoint={setHoveredCp}
        onSelectRoute={setSelected}
        hour={hour}
        metric={metric}
        showHeatmap={showHeatmap}
        truck={truck}
        padding={{ left: SIDEBAR_W + 12, right: 0, top: 0, bottom: 190 }}
      />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_80%_at_70%_0%,transparent_40%,rgba(5,8,18,0.55)_100%)]" />

      <aside
        className="glass absolute top-3 bottom-3 left-3 z-20 flex flex-col overflow-hidden rounded-3xl max-lg:top-auto max-lg:right-3 max-lg:max-h-[62dvh]"
        style={{ width: `min(${SIDEBAR_W}px, calc(100vw - 1.5rem))` }}
      >
        <header className="flex items-center gap-3 border-b border-white/[0.06] px-5 pt-4 pb-3.5">
          <div className="relative grid size-9 place-items-center rounded-xl bg-gradient-to-br from-sky-400 via-indigo-400 to-fuchsia-400 shadow-[0_8px_24px_-8px_rgba(125,211,252,0.8)]">
            <svg viewBox="0 0 24 24" className="size-5 text-slate-950" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
              <path d="M4 18c3-6 6 1 9-5s4-6 7-7" />
              <circle cx="4" cy="18" r="1.6" fill="currentColor" />
              <circle cx="20" cy="6" r="1.6" fill="currentColor" />
            </svg>
          </div>
          <div className="min-w-0">
            <h1 className="text-[17px] leading-tight font-semibold tracking-tight">Skyroute</h1>
            <p className="text-xs text-muted-foreground">Weather-aware truck routing</p>
          </div>
          {plan && !editing && (
            <button
              type="button"
              onClick={startEditing}
              className="ml-auto flex items-center gap-1.5 rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-muted-foreground transition hover:text-foreground"
            >
              <Pencil className="size-3.5" /> Edit trip
            </button>
          )}
        </header>

        <div ref={scrollRef} className="scrollbar-thin flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <AnimatePresence initial={false} mode="popLayout">
            {editing || !plan ? (
              <motion.div key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
                <PlannerForm form={form} onChange={patchForm} onSubmit={() => runPlan(form)} loading={loading} errors={fieldErrors} />
              </motion.div>
            ) : (
              <motion.button
                key="summary"
                type="button"
                onClick={startEditing}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="w-full rounded-2xl border border-white/[0.07] bg-white/[0.03] p-3 text-left transition hover:border-white/15"
              >
                <div className="flex items-center gap-2 text-sm font-medium">
                  <span className="size-2 shrink-0 rounded-full bg-emerald-400" />
                  <span className="truncate">{plan.request.origin.label.split(',')[0]}</span>
                  <span className="text-muted-foreground">→</span>
                  <span className="size-2 shrink-0 rounded-full bg-pink-400" />
                  <span className="truncate">{plan.request.destination.label.split(',')[0]}</span>
                  <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
                </div>
                <div className="mt-1 text-xs text-muted-foreground tabular">
                  Departs {formatDayClock(plan.request.departure)} · {formatLbs(plan.request.load_lbs)}
                </div>
              </motion.button>
            )}
          </AnimatePresence>

          {loading && <PlanningSteps />}

          {!loading && plan && result && (
            <div className="space-y-4">
              {!editing && (
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">Sample weather every</span>
                  <div role="radiogroup" aria-label="Weather sampling interval" className="flex gap-0.5 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
                    {([10, 25, 50] as Interval[]).map((iv) => (
                      <button
                        key={iv}
                        type="button"
                        role="radio"
                        aria-checked={interval === iv}
                        onClick={() => patchForm({ interval: iv })}
                        className={cn('rounded-md px-2.5 py-1 text-xs tabular transition', interval === iv ? 'bg-white/[0.12] text-foreground' : 'text-muted-foreground hover:text-foreground')}
                      >
                        {iv} mi
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <RecommendationCard routes={plan.routes} result={result} />
              <RouteCards routes={plan.routes} result={result} selected={selected} onSelect={setSelected} onHover={setHoveredRoute} />

              <section>
                <div className="mb-1.5 flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                    <span className="size-2 rounded-full" style={{ background: ROUTE_COLORS[selected] }} />
                    Route {selected} checkpoints
                  </h3>
                  <span className="text-[11px] text-muted-foreground tabular">
                    {result.checkpoints[selected].length} · every {interval} mi
                  </span>
                </div>
                <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-1">
                  <CheckpointList
                    checkpoints={result.checkpoints[selected]}
                    hovered={hoveredCp?.route === selected ? hoveredCp.i : null}
                    onHover={(i) => setHoveredCp(i === null ? null : { route: selected, i })}
                    onFocus={(cp) => {
                      const t = (new Date(cp.eta).getTime() - new Date(plan.heatmap.start).getTime()) / 3600_000
                      setPlaying(false)
                      setHour(Math.max(0, Math.min(plan.heatmap.hours, t)))
                    }}
                  />
                </div>
                <p className="mt-1.5 px-1 text-[11px] text-muted-foreground">Click a checkpoint to move the forecast slider to that ETA.</p>
              </section>

              <details className="group rounded-2xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-xs text-muted-foreground">
                <summary className="flex cursor-pointer list-none items-center gap-1.5 font-medium text-foreground/80">
                  <Info className="size-3.5" /> Method & assumptions
                  <ChevronDown className="ml-auto size-3.5 transition group-open:rotate-180" />
                </summary>
                <ul className="mt-2 list-disc space-y-1 pl-4">
                  {plan.meta.assumptions.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                <div className="mt-2 space-y-0.5">
                  {Object.entries(plan.meta.providers).map(([k, v]) => (
                    <div key={k}>
                      <span className="capitalize">{k}</span>: {v}
                    </div>
                  ))}
                </div>
              </details>
            </div>
          )}

          {!loading && !plan && recent.length > 0 && (
            <section>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
                <History className="size-3.5" /> Recent plans
              </h3>
              <div className="space-y-1">
                {recent.slice(0, 5).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => loadPlan(r.id)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-white/[0.05]"
                  >
                    <span className="truncate">
                      {r.origin_label.split(',')[0]} → {r.destination_label.split(',')[0]}
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular">{formatLbs(r.load_lbs)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </aside>

      {!plan && !loading && (
        <div className="pointer-events-none absolute inset-0 z-10 hidden items-center justify-center lg:flex" style={{ paddingLeft: SIDEBAR_W + 24 }}>
          <EmptyState onExample={onExample} />
        </div>
      )}

      {plan && (
        <div
          className="pointer-events-none absolute right-3 bottom-3 z-10 flex items-end gap-3 max-lg:top-3 max-lg:bottom-auto max-lg:!left-3"
          style={{ left: SIDEBAR_W + 24 }}
        >
          <div className="w-full max-w-[640px] min-w-0 max-lg:max-w-none">
            <ForecastPanel
              heatmap={plan.heatmap}
              hour={hour}
              onHour={setHour}
              playing={playing}
              onPlaying={setPlaying}
              metric={metric}
              onMetric={setMetric}
              showHeatmap={showHeatmap}
              onShowHeatmap={setShowHeatmap}
              truck={truck}
            />
          </div>
          <div className="ml-auto max-xl:hidden">
            <Legend metric={metric} showHeatmap={showHeatmap} />
          </div>
        </div>
      )}

      <Toaster theme="dark" position="top-center" richColors />
    </div>
  )
}
