import type { Plan } from './types'

/**
 * Plans are also kept in the browser, so a reload or a shared ?plan= link on the same device
 * keeps working even when the serverless backend instance that stored the plan has recycled.
 */
const PLAN_KEY = (id: string) => `skyroute-plan-${id}`
const RECENT_KEY = 'skyroute-recent'
const KEEP_PLANS = 4
const KEEP_RECENT = 8

export interface RecentPlan {
  id: string
  origin: string
  destination: string
  loadLbs: number
  createdAt: string
}

function readRecent(): RecentPlan[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as RecentPlan[]
  } catch {
    return []
  }
}

export function recentPlans(): RecentPlan[] {
  return readRecent()
}

export function cachedPlan(id: string): Plan | null {
  try {
    const raw = localStorage.getItem(PLAN_KEY(id))
    return raw ? (JSON.parse(raw) as Plan) : null
  } catch {
    return null
  }
}

export function rememberPlan(plan: Plan): RecentPlan[] {
  const entry: RecentPlan = {
    id: plan.id,
    origin: plan.request.origin.label,
    destination: plan.request.destination.label,
    loadLbs: plan.request.load_lbs,
    createdAt: plan.created_at,
  }
  const recent = [entry, ...readRecent().filter((r) => r.id !== plan.id)].slice(0, KEEP_RECENT)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(recent))
    // Keep full payloads only for the newest few plans (each is a few hundred KB).
    recent.slice(KEEP_PLANS).forEach((r) => localStorage.removeItem(PLAN_KEY(r.id)))
    localStorage.setItem(PLAN_KEY(plan.id), JSON.stringify(plan))
  } catch {
    // Storage full or disabled: the plan still works for this session.
  }
  return recent
}
