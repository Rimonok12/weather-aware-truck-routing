export type RiskLevel = 0 | 1 | 2 | 3 | 4
export type Interval = 10 | 25 | 50
export type RouteId = 'A' | 'B' | 'C'
export type HeatMetric = 'risk' | 'wind_mph' | 'rain_in_hr' | 'snow_in_hr'

export interface Place {
  label: string
  lat: number
  lon: number
}

export interface PlanRequest {
  origin: Place | { query: string }
  destination: Place | { query: string }
  departure: string
  load_lbs: number
  interval_miles: Interval
}

export interface RouteOption {
  id: RouteId
  name: string
  strategy: 'fastest' | 'engine-alternate' | 'corridor-exclusion' | 'via-detour'
  provider: string
  distance_mi: number
  duration_s: number
  arrival: string
  geometry: string
  bbox: [number, number, number, number]
  notes: string[]
}

export interface Weather {
  wind_mph: number
  gust_mph: number
  rain_in_hr: number
  snow_in_hr: number
}

export interface CheckpointRisk {
  level: RiskLevel
  label: string
  wind: RiskLevel
  rain: RiskLevel
  snow: RiskLevel
  load_rule: string | null
  drivers: string[]
}

export interface Checkpoint {
  i: number
  mile: number
  lat: number
  lon: number
  eta: string
  segment_miles: number
  weather: Weather
  risk: CheckpointRisk
}

export interface RouteSummary {
  distance_mi: number
  duration_s: number
  miles_by_level: Record<'low' | 'moderate' | 'high' | 'severe' | 'no_travel', number>
  avg_risk: number
  max_level: RiskLevel
  max_label: string
}

export interface Recommendation {
  route_id: RouteId
  ranking: RouteId[]
  reasons: string[]
  warnings: string[]
}

export interface IntervalResult {
  checkpoints: Record<RouteId, Checkpoint[]>
  summaries: Record<RouteId, RouteSummary>
  recommendation: Recommendation
}

export interface Heatmap {
  start: string
  hours: number
  spacing_mi: number
  points: [number, number][]
  risk: number[][]
  wind_mph: number[][]
  rain_in_hr: number[][]
  snow_in_hr: number[][]
}

export interface Plan {
  id: string
  created_at: string
  request: {
    origin: Place
    destination: Place
    departure: string
    load_lbs: number
    interval_miles: Interval
  }
  routes: RouteOption[]
  routing_provider: string
  notices?: string[]
  intervals: Record<'10' | '25' | '50', IntervalResult>
  heatmap: Heatmap
  meta: {
    generated_at: string
    providers: Record<string, string>
    assumptions: string[]
  }
}

export interface PlanListItem {
  id: string
  created_at: string
  origin_label: string
  destination_label: string
  departure: string
  load_lbs: number
  interval_miles: Interval
  recommended_route: RouteId
  route_count: number
}
