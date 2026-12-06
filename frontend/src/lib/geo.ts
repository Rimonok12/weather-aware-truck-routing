export type LngLat = [number, number]

/** Decode an encoded polyline into [lng, lat] pairs (GeoJSON order). */
export function decodePolyline(encoded: string, precision = 5): LngLat[] {
  const factor = 10 ** precision
  const out: LngLat[] = []
  let index = 0
  let lat = 0
  let lng = 0
  while (index < encoded.length) {
    for (const isLng of [false, true]) {
      let shift = 0
      let result = 0
      let byte: number
      do {
        byte = encoded.charCodeAt(index++) - 63
        result |= (byte & 0x1f) << shift
        shift += 5
      } while (byte >= 0x20)
      const delta = result & 1 ? ~(result >> 1) : result >> 1
      if (isLng) lng += delta
      else lat += delta
    }
    out.push([lng / factor, lat / factor])
  }
  return out
}

const R_MI = 3958.7613
const rad = (d: number) => (d * Math.PI) / 180

export function haversineMi(a: LngLat, b: LngLat): number {
  const dLat = rad(b[1] - a[1])
  const dLng = rad(b[0] - a[0])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2
  return 2 * R_MI * Math.asin(Math.min(1, Math.sqrt(h)))
}

export interface MeasuredLine {
  coords: LngLat[]
  cum: number[]
}

export function measure(coords: LngLat[]): MeasuredLine {
  const cum = [0]
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + haversineMi(coords[i - 1], coords[i]))
  return { coords, cum }
}

/** Point at `mile` along a measured line, scaled so the line's end = `totalMi`. */
export function pointAtMile(line: MeasuredLine, mile: number, totalMi: number): LngLat {
  const { coords, cum } = line
  const target = (Math.max(0, Math.min(mile, totalMi)) / totalMi) * cum[cum.length - 1]
  let lo = 0
  let hi = cum.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cum[mid] < target) lo = mid + 1
    else hi = mid
  }
  const i = Math.max(1, lo)
  const seg = cum[i] - cum[i - 1]
  const t = seg > 0 ? (target - cum[i - 1]) / seg : 0
  const a = coords[i - 1]
  const b = coords[i]
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

/** Mile marker reached at time `t` (ms), interpolated between checkpoint ETAs. */
export function mileAtTime(points: { mile: number; etaMs: number }[], t: number): number | null {
  if (!points.length || t < points[0].etaMs) return null
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (t <= b.etaMs) {
      const span = b.etaMs - a.etaMs
      return span > 0 ? a.mile + ((b.mile - a.mile) * (t - a.etaMs)) / span : b.mile
    }
  }
  return points[points.length - 1].mile
}
