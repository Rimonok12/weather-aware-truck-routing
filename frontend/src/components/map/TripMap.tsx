import { useEffect, useMemo, useRef, useState } from 'react'
import Map, { Layer, Marker, NavigationControl, Popup, Source, type MapRef } from 'react-map-gl/maplibre'
import type { ExpressionSpecification } from 'maplibre-gl'
import { Truck } from 'lucide-react'
import type { FeatureCollection } from 'geojson'

import { formatClock, formatDuration, formatMiles } from '@/lib/format'
import { type LngLat, type MeasuredLine, decodePolyline, measure, pointAtMile } from '@/lib/geo'
import { HEAT_RAMP, ROUTE_COLORS, classIndex, heatWeightOf, riskColor } from '@/lib/palette'
import type { Theme } from '@/lib/theme'
import type { Checkpoint, HeatMetric, Interval, Plan, RouteId } from '@/lib/types'

const MAP_STYLES: Record<Theme, string> = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
}

export interface HoveredCheckpoint {
  route: RouteId
  i: number
}

/** A camera request from the UI (route card or checkpoint click). `n` makes repeats distinct. */
export type MapFocus = { kind: 'route'; id: RouteId; n: number } | { kind: 'point'; lon: number; lat: number; n: number }

interface Props {
  plan: Plan | null
  theme: Theme
  interval: Interval
  selected: RouteId
  hoveredRoute: RouteId | null
  hoveredCheckpoint: HoveredCheckpoint | null
  onHoverCheckpoint: (h: HoveredCheckpoint | null) => void
  onSelectRoute: (id: RouteId) => void
  hour: number
  metric: HeatMetric
  showHeatmap: boolean
  truck: { mile: number } | null
  focus: MapFocus | null
  padding: { left: number; right: number; top: number; bottom: number }
}

const HEAT_OPACITY = 0.8

export function TripMap(props: Props) {
  const { plan, theme, interval, selected, hoveredRoute, hoveredCheckpoint, hour, metric, showHeatmap, truck, focus, padding } = props
  const mapRef = useRef<MapRef>(null)
  const dark = theme === 'dark'

  const lines = useMemo(() => {
    const out = {} as Record<RouteId, MeasuredLine>
    plan?.routes.forEach((r) => (out[r.id] = measure(decodePolyline(r.geometry, 5))))
    return out
  }, [plan])

  const routeFC = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: (plan?.routes ?? []).map((r) => ({
      type: 'Feature',
      properties: { id: r.id, color: ROUTE_COLORS[r.id] },
      geometry: { type: 'LineString', coordinates: lines[r.id]?.coords ?? [] },
    })),
  }), [plan, lines])

  const checkpoints = plan?.intervals[String(interval) as '10'].checkpoints
  const checkpointFC = useMemo<FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: plan
      ? plan.routes.flatMap((r) =>
          (checkpoints?.[r.id] ?? []).map((cp) => ({
            type: 'Feature' as const,
            properties: { route: r.id, i: cp.i, level: cp.risk.level, color: riskColor(cp.risk.level) },
            geometry: { type: 'Point' as const, coordinates: [cp.lon, cp.lat] },
          })),
        )
      : [],
  }), [plan, checkpoints])

  // Cross-fade when the heatmap layer changes: fade out, swap the data, fade back in.
  const [shownMetric, setShownMetric] = useState(metric)
  const fading = metric !== shownMetric
  const heatOpacity = fading ? 0 : HEAT_OPACITY
  useEffect(() => {
    if (!fading) return
    const swap = window.setTimeout(() => setShownMetric(metric), 220)
    return () => window.clearTimeout(swap)
  }, [metric, fading])

  // Heatmap points carry one weight per hour (v0..v48). A small floor keeps calm weather
  // visible as a soft band, so every layer shows the corridor even on a quiet day.
  const heatFC = useMemo<FeatureCollection>(() => {
    if (!plan) return { type: 'FeatureCollection', features: [] }
    const hm = plan.heatmap
    const rows = hm[shownMetric]
    return {
      type: 'FeatureCollection',
      features: hm.points.map(([lat, lon], idx) => {
        const properties: Record<string, number> = {}
        rows[idx].forEach((v, h) => (properties[`v${h}`] = heatWeightOf(classIndex(shownMetric, v))))
        return { type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lon, lat] } }
      }),
    }
  }, [plan, shownMetric])

  // Blend the two hours around a fractional slider value, so scrubbing looks continuous.
  const heatWeight = useMemo<ExpressionSpecification>(() => {
    const lo = Math.floor(hour)
    const hi = Math.min(plan?.heatmap.hours ?? 48, lo + 1)
    const f = hour - lo
    return ['+', ['*', ['get', `v${lo}`], 1 - f], ['*', ['get', `v${hi}`], f]]
  }, [hour, plan])

  // A heatmap shows kernel *density*, so neighbouring points add up. Size each kernel from the
  // grid spacing (scaling with zoom like the map does) and divide by the expected overlap, so the
  // rendered density stays ≈ the weight and a colour means the same class at every zoom level.
  const heatKernel = useMemo(() => {
    if (!plan) return null
    const pts = plan.heatmap.points
    const meanLat = pts.reduce((a, p) => a + p[0], 0) / Math.max(1, pts.length)
    const milesPerPxZ0 = 48.64 * Math.cos((meanLat * Math.PI) / 180) // 512 px tiles at zoom 0
    const spread = 1.5 // kernel radius in grid spacings: smooth, yet a lone extreme cell still reads as Severe-ish
    const r0 = (spread * (plan.heatmap.spacing_mi ?? 12)) / milesPerPxZ0
    const sigma = spread / 3 // MapLibre's Gaussian falls to ~0 at the radius (≈3σ)
    const overlap = 2 * Math.PI * sigma * sigma // ∑ kernel over a unit grid ≈ 2πσ²/s²
    const maxRadius = 700
    const zCap = Math.log2(maxRadius / r0) // zoom where kernels hit the size cap
    return {
      radius: ['interpolate', ['exponential', 2], ['zoom'], 0, r0, Math.max(1, zCap), maxRadius] as ExpressionSpecification,
      intensity: 1 / overlap,
    }
  }, [plan])

  const fitAll = (duration: number) => {
    const map = mapRef.current
    if (!plan || !map) return
    const [w, s, e, n] = plan.routes.reduce(
      (b, r) => [Math.min(b[0], r.bbox[0]), Math.min(b[1], r.bbox[1]), Math.max(b[2], r.bbox[2]), Math.max(b[3], r.bbox[3])],
      [180, 90, -180, -90],
    )
    map.fitBounds([[w, s], [e, n]], { padding: { left: padding.left + 40, right: padding.right + 60, top: padding.top + 60, bottom: padding.bottom + 40 }, duration, essential: true })
  }

  // Frame all routes whenever a new plan arrives.
  useEffect(() => {
    fitAll(1400)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id])

  // Camera moves requested by the sidebar.
  useEffect(() => {
    const map = mapRef.current
    if (!focus || !map || !plan) return
    if (focus.kind === 'point') {
      map.flyTo({ center: [focus.lon, focus.lat], zoom: Math.max(map.getZoom(), 8.5), duration: 1100, essential: true, padding: { left: padding.left, right: 0, top: 0, bottom: padding.bottom } })
      return
    }
    const r = plan.routes.find((x) => x.id === focus.id)
    if (!r) return
    map.fitBounds([[r.bbox[0], r.bbox[1]], [r.bbox[2], r.bbox[3]]], { padding: { left: padding.left + 40, right: padding.right + 60, top: padding.top + 60, bottom: padding.bottom + 40 }, duration: 900, essential: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus])

  const emphasis = hoveredRoute ?? selected
  const selectedCps: Checkpoint[] = (plan && checkpoints?.[selected]) || []
  const hovered = hoveredCheckpoint && plan ? checkpoints?.[hoveredCheckpoint.route]?.find((c) => c.i === hoveredCheckpoint.i) : undefined
  const casing = dark ? '#060914' : '#ffffff'
  const ring = dark ? '#0b1020' : '#ffffff'

  const truckPos: LngLat | null = plan && truck && lines[selected]
    ? pointAtMile(lines[selected], truck.mile, plan.routes.find((r) => r.id === selected)!.distance_mi)
    : null

  return (
    <Map
      ref={mapRef}
      mapStyle={MAP_STYLES[theme]}
      initialViewState={{ longitude: -96.5, latitude: 38.5, zoom: 3.6 }}
      style={{ position: 'absolute', inset: 0 }}
      attributionControl={{ compact: true }}
      interactiveLayerIds={plan ? ['checkpoints', 'route-hit'] : []}
      onMouseMove={(e) => {
        const f = e.features?.find((x) => x.layer.id === 'checkpoints')
        props.onHoverCheckpoint(f ? { route: f.properties.route as RouteId, i: Number(f.properties.i) } : null)
      }}
      onMouseLeave={() => props.onHoverCheckpoint(null)}
      onClick={(e) => {
        const f = e.features?.[0]
        const id = (f?.properties?.id ?? f?.properties?.route) as RouteId | undefined
        if (id) props.onSelectRoute(id)
      }}
      cursor={hoveredCheckpoint ? 'pointer' : undefined}
    >
      <NavigationControl position="top-right" showCompass={false} />

      {plan && (
        <Source id="heat" type="geojson" data={heatFC}>
          <Layer
            id="heatmap"
            type="heatmap"
            layout={{ visibility: showHeatmap ? 'visible' : 'none' }}
            paint={{
              'heatmap-weight': heatWeight,
              'heatmap-intensity': heatKernel?.intensity ?? 1,
              'heatmap-radius': heatKernel?.radius ?? 30,
              'heatmap-opacity': heatOpacity,
              'heatmap-opacity-transition': { duration: 260, delay: 0 },
              'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], ...HEAT_RAMP.flat()] as unknown as ExpressionSpecification,
            }}
          />
          {/* Smoothing softens a lone extreme cell, so Severe / No-Travel cells also get a ring. */}
          <Layer
            id="heat-hotspots"
            type="circle"
            layout={{ visibility: showHeatmap ? 'visible' : 'none' }}
            filter={['>=', heatWeight, heatWeightOf(3)]}
            paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 4, 8, 9],
              'circle-color': ['step', heatWeight, '#ef4444', heatWeightOf(3.999), '#c026d3'],
              'circle-opacity': heatOpacity * 0.3,
              'circle-stroke-color': ['step', heatWeight, '#ef4444', heatWeightOf(3.999), '#d946ef'],
              'circle-stroke-width': 1.5,
              'circle-stroke-opacity': heatOpacity,
            }}
          />
        </Source>
      )}

      {plan && (
        <Source id="routes" type="geojson" data={routeFC}>
          <Layer
            id="route-glow"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            filter={['==', ['get', 'id'], emphasis]}
            paint={{ 'line-color': ['get', 'color'], 'line-width': 14, 'line-blur': 10, 'line-opacity': dark ? 0.45 : 0.3 }}
          />
          <Layer
            id="route-casing"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round' }}
            paint={{
              'line-color': casing,
              'line-width': ['case', ['==', ['get', 'id'], emphasis], 8, 5],
              'line-opacity': 0.9,
              'line-width-transition': { duration: 250, delay: 0 },
            }}
          />
          <Layer
            id="route-line"
            type="line"
            layout={{ 'line-join': 'round', 'line-cap': 'round', 'line-sort-key': ['case', ['==', ['get', 'id'], emphasis], 2, 1] }}
            paint={{
              'line-color': ['get', 'color'],
              'line-width': ['case', ['==', ['get', 'id'], emphasis], 4.5, 2.5],
              'line-opacity': ['case', ['==', ['get', 'id'], emphasis], 1, 0.55],
              'line-width-transition': { duration: 250, delay: 0 },
              'line-opacity-transition': { duration: 250, delay: 0 },
            }}
          />
          <Layer id="route-hit" type="line" paint={{ 'line-color': '#000', 'line-width': 16, 'line-opacity': 0 }} />
        </Source>
      )}

      {plan && (
        <Source id="checkpoints" type="geojson" data={checkpointFC}>
          <Layer
            id="checkpoints"
            type="circle"
            paint={{
              'circle-color': ['get', 'color'],
              'circle-radius': [
                'case',
                ['all', ['==', ['get', 'route'], hoveredCheckpoint?.route ?? ''], ['==', ['get', 'i'], hoveredCheckpoint?.i ?? -1]],
                9,
                ['==', ['get', 'route'], emphasis],
                5.5,
                3,
              ],
              'circle-radius-transition': { duration: 180, delay: 0 },
              'circle-stroke-color': ring,
              'circle-stroke-width': ['case', ['==', ['get', 'route'], emphasis], 2, 1],
              'circle-opacity': ['case', ['==', ['get', 'route'], emphasis], 1, 0.6],
            }}
          />
        </Source>
      )}

      {plan && (
        <>
          <Marker longitude={plan.request.origin.lon} latitude={plan.request.origin.lat} anchor="center">
            <span className="block size-4 rounded-full border-[3px] border-marker-ring bg-emerald-500 shadow-[0_0_0_4px_rgba(16,185,129,0.25)]" title={plan.request.origin.label} />
          </Marker>
          <Marker longitude={plan.request.destination.lon} latitude={plan.request.destination.lat} anchor="center">
            <span className="block size-4 rounded-full border-[3px] border-marker-ring bg-pink-500 shadow-[0_0_0_4px_rgba(236,72,153,0.25)]" title={plan.request.destination.label} />
          </Marker>
          {plan.routes.map((r) => {
            const line = lines[r.id]
            if (!line) return null
            const [lon, lat] = pointAtMile(line, r.distance_mi * (r.id === 'A' ? 0.5 : r.id === 'B' ? 0.42 : 0.58), r.distance_mi)
            const s = plan.intervals[String(interval) as '10'].summaries[r.id]
            const best = plan.intervals[String(interval) as '10'].recommendation.route_id === r.id
            return (
              <Marker key={r.id} longitude={lon} latitude={lat} anchor="bottom" offset={[0, -8]} onClick={() => props.onSelectRoute(r.id)}>
                <button
                  type="button"
                  className="press flex cursor-pointer items-center gap-1.5 rounded-full border border-line bg-chip py-1 pr-2.5 pl-1 text-[11px] font-medium text-foreground shadow-lg backdrop-blur-md hover:scale-105"
                  style={{ boxShadow: r.id === emphasis ? `0 0 0 1.5px ${ROUTE_COLORS[r.id]}, 0 8px 24px -8px rgba(0,0,0,.45)` : undefined }}
                >
                  <span className="grid size-5 place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: ROUTE_COLORS[r.id] }}>
                    {r.id}
                  </span>
                  <span className="tabular">{formatDuration(r.duration_s)}</span>
                  <span className="size-1.5 rounded-full" style={{ background: riskColor(s.max_level) }} />
                  {best && <span className="text-emerald-600 dark:text-emerald-300">Best</span>}
                </button>
              </Marker>
            )
          })}
          {truckPos && (
            <Marker longitude={truckPos[0]} latitude={truckPos[1]} anchor="center">
              <div className="relative grid size-8 place-items-center rounded-full border-2 border-marker-ring bg-foreground text-background shadow-[0_0_0_6px_color-mix(in_oklab,var(--foreground)_15%,transparent),0_10px_30px_-5px_rgba(0,0,0,0.5)]">
                <Truck className="size-4" />
              </div>
            </Marker>
          )}
        </>
      )}

      {hovered && (
        <Popup longitude={hovered.lon} latitude={hovered.lat} closeButton={false} closeOnClick={false} anchor="bottom" offset={14} maxWidth="280px">
          <CheckpointPopup cp={hovered} route={hoveredCheckpoint!.route} total={selectedCps.length} />
        </Popup>
      )}
    </Map>
  )
}

function CheckpointPopup({ cp, route }: { cp: Checkpoint; route: RouteId; total: number }) {
  const color = riskColor(cp.risk.level)
  return (
    <div className="w-[240px] p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] tracking-wider text-muted-foreground uppercase">
          Route {route} · {cp.i === 0 ? 'Start' : `Mile ${Math.round(cp.mile)}`}
        </span>
        <span className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold" style={{ background: `${color}26`, color }}>
          {cp.risk.label}
        </span>
      </div>
      <div className="mt-1 text-sm font-medium">ETA {formatClock(cp.eta)}</div>
      <div className="mt-2 grid grid-cols-3 gap-1.5 text-center text-[11px] tabular">
        <Metric label="Wind" value={`${Math.round(cp.weather.wind_mph)} mph`} level={cp.risk.wind} />
        <Metric label="Rain" value={`${cp.weather.rain_in_hr.toFixed(2)}″/h`} level={cp.risk.rain} />
        <Metric label="Snow" value={`${cp.weather.snow_in_hr.toFixed(2)}″/h`} level={cp.risk.snow} />
      </div>
      <div className="mt-2 text-[11px] text-muted-foreground">
        Gusts {Math.round(cp.weather.gust_mph)} mph · covers {formatMiles(cp.segment_miles)}
      </div>
      {cp.risk.load_rule && <div className="mt-1.5 rounded-md bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-200">Load rule: {cp.risk.load_rule}</div>}
    </div>
  )
}

function Metric({ label, value, level }: { label: string; value: string; level: number }) {
  return (
    <div className="rounded-lg bg-fill-strong px-1 py-1.5">
      <div className="text-muted-foreground">{label}</div>
      <div className="font-medium" style={{ color: level > 0 ? riskColor(level) : undefined }}>
        {value}
      </div>
    </div>
  )
}
