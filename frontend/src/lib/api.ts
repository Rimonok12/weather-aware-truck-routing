import type { Place, Plan, PlanListItem, PlanRequest } from './types'

const BASE = import.meta.env.VITE_API_BASE ?? '/api'

export class ApiError extends Error {
  status: number
  fields: Record<string, string[]>

  constructor(status: number, message: string, fields: Record<string, string[]> = {}) {
    super(message)
    this.status = status
    this.fields = fields
  }
}

/** Flattens DRF's {"field": ["msg"]} / {"detail": "msg"} errors into one readable line. */
function describe(body: unknown, status: number): ApiError {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (typeof record.detail === 'string') return new ApiError(status, record.detail)
    const fields: Record<string, string[]> = {}
    const parts: string[] = []
    const walk = (value: unknown, path: string) => {
      if (Array.isArray(value)) {
        const msgs = value.filter((v): v is string => typeof v === 'string')
        if (msgs.length) {
          fields[path] = msgs
          parts.push(`${path.replace(/_/g, ' ')}: ${msgs.join(' ')}`)
        }
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) walk(v, path === 'non_field_errors' ? k : `${path ? `${path}.` : ''}${k}`)
      }
    }
    walk(record, '')
    if (parts.length) return new ApiError(status, parts.join(' · '), fields)
  }
  return new ApiError(status, status >= 500 ? 'The planning service is unavailable. Please try again.' : `Request failed (${status}).`)
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let resp: Response
  try {
    resp = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    })
  } catch {
    throw new ApiError(0, 'Network error: check your connection and try again.')
  }
  const text = await resp.text()
  const body = text ? JSON.parse(text) : null
  if (!resp.ok) throw describe(body, resp.status)
  return body as T
}

export const api = {
  geocode: (q: string, signal?: AbortSignal) =>
    request<{ results: Place[] }>(`/geocode/?q=${encodeURIComponent(q)}`, { signal }).then((r) => r.results),
  createPlan: (body: PlanRequest) => request<Plan>('/plans/', { method: 'POST', body: JSON.stringify(body) }),
  getPlan: (id: string) => request<Plan>(`/plans/${id}/`),
  recentPlans: () => request<{ results: PlanListItem[] }>('/plans/').then((r) => r.results),
}
