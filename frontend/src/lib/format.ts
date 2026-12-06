import { format } from 'date-fns'

export function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function formatMiles(mi: number, digits?: number): string {
  const d = digits ?? (mi < 10 && mi % 1 !== 0 ? 1 : 0)
  return `${mi.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })} mi`
}

export const formatLbs = (lbs: number) => `${lbs.toLocaleString('en-US')} lb`

/** Times are shown in the browser's local zone, with the zone name for clarity. */
export const formatClock = (iso: string | Date) => format(typeof iso === 'string' ? new Date(iso) : iso, 'h:mm a')
export const formatDayClock = (iso: string | Date) => format(typeof iso === 'string' ? new Date(iso) : iso, 'EEE d MMM, h:mm a')
export const formatDayHour = (d: Date) => format(d, 'EEE h a')

export const localZone = () =>
  new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value ?? ''

/** Value for <input type="datetime-local"> in the browser's zone. */
export function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
