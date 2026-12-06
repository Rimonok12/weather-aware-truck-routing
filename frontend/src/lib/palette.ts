import type { HeatMetric, RiskLevel, RouteId } from './types'

export const ROUTE_COLORS: Record<RouteId, string> = {
  A: '#38bdf8',
  B: '#a78bfa',
  C: '#f472b6',
}

export const RISK = [
  { level: 0, key: 'low', label: 'Low', color: '#34d399' },
  { level: 1, key: 'moderate', label: 'Moderate', color: '#facc15' },
  { level: 2, key: 'high', label: 'High', color: '#fb923c' },
  { level: 3, key: 'severe', label: 'Severe', color: '#ef4444' },
  { level: 4, key: 'no_travel', label: 'No Travel', color: '#c026d3' },
] as const

export const riskColor = (level: RiskLevel | number) => RISK[Math.max(0, Math.min(4, Math.round(level)))].color
export const riskLabel = (level: RiskLevel | number) => RISK[Math.max(0, Math.min(4, Math.round(level)))].label

/**
 * Class boundaries (Moderate, High, Severe, No Travel) per metric, from the spec. Every heatmap
 * layer is drawn on the same 0–4 class scale, so a colour means the same risk class whichever
 * layer is shown.
 */
const BOUNDS: Record<Exclude<HeatMetric, 'risk'>, [number, number, number, number]> = {
  wind_mph: [25, 35, 45, 55],
  rain_in_hr: [0.1, 0.25, 0.5, 1.0],
  snow_in_hr: [0.5, 1, 2, 3],
}

/** Continuous 0–4 class index for a reading; its floor is the discrete risk class. */
export function classIndex(metric: HeatMetric, value: number): number {
  if (metric === 'risk') return Math.max(0, Math.min(4, value))
  const edges = [0, ...BOUNDS[metric]]
  if (value >= edges[4]) return 4
  for (let level = 0; level < 4; level++) {
    if (value < edges[level + 1]) return level + Math.max(0, (value - edges[level]) / (edges[level + 1] - edges[level]))
  }
  return 4
}

export const HEAT_METRICS: Record<HeatMetric, { label: string; short: string; unit: string; ticks: string[]; format: (v: number) => string }> = {
  risk: { label: 'Weather risk', short: 'Risk', unit: '', ticks: ['Low', 'Mod', 'High', 'Sev', 'No travel'], format: (v) => `${v.toFixed(1)} / 4` },
  wind_mph: { label: 'Wind speed', short: 'Wind', unit: 'mph', ticks: ['0', '25', '35', '45', '55 mph'], format: (v) => `${Math.round(v)} mph` },
  rain_in_hr: { label: 'Rain rate', short: 'Rain', unit: 'in/hr', ticks: ['0', '0.10', '0.25', '0.50', '1.00″/h'], format: (v) => `${v.toFixed(2)} in/hr` },
  snow_in_hr: { label: 'Snowfall rate', short: 'Snow', unit: 'in/hr', ticks: ['0', '0.5', '1', '2', '3″/h'], format: (v) => `${v.toFixed(2)} in/hr` },
}

/**
 * Heatmap weight for a 0–4 class index. A small floor keeps calm weather visible as a faint
 * band (otherwise a quiet day renders nothing); the rest of the range maps classes linearly.
 */
export const HEAT_FLOOR = 0.08
export const heatWeightOf = (index: number) => HEAT_FLOOR + (1 - HEAT_FLOOR) * (Math.max(0, Math.min(4, index)) / 4)

const at = (index: number) => Number(heatWeightOf(index).toFixed(4))

/** Heatmap colour ramp over density (≈ weight, see TripMap's kernel sizing), aligned to the classes. */
export const HEAT_RAMP: [number, string][] = [
  [0, 'rgba(0,0,0,0)'],
  [HEAT_FLOOR * 0.45, 'rgba(56,189,248,0.10)'],
  [at(0), 'rgba(56,189,248,0.26)'], // calm
  [at(0.6), 'rgba(52,211,153,0.42)'], // low
  [at(1), 'rgba(250,204,21,0.62)'], // moderate
  [at(2), 'rgba(251,146,60,0.78)'], // high
  [at(3), 'rgba(239,68,68,0.86)'], // severe
  [at(3.95), 'rgba(192,38,211,0.92)'], // no travel
]
