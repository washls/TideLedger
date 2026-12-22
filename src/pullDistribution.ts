import type { Pool } from './stats'

export type Step = { pull: number; first: number; count: number }
export type Band = { from: number; to: number; first: number; count: number }
export const bandSize = 20
export const pageSize = 6

// A point represents all completed five-star intervals <= pull, including every tie.
// Keep the original order among equal intervals so each portrait remains selectable.
export function distribution(pool: Pool) {
  const limit = pool.limit
  const sorted = pool.golds
    .filter((r) => r.known && r.pool !== 7 && r.interval >= 1 && r.interval <= limit)
    .sort((a, b) => a.interval - b.interval || a.no - b.no)
  const bands: Band[] = Array.from({ length: Math.ceil(limit / bandSize) }, (_, i) => ({
    from: i * bandSize + 1,
    to: Math.min(limit, (i + 1) * bandSize),
    first: 0,
    count: 0,
  }))
  const steps: Step[] = []
  const byPull = new Map<number, Step>()
  for (const [i, row] of sorted.entries()) {
    const pull = row.interval
    const band = bands[Math.floor((pull - 1) / bandSize)]
    if (!band.count) band.first = i
    band.count++
    const step = byPull.get(pull)
    if (step) step.count = i + 1
    else {
      const next = { pull, first: i, count: i + 1 }
      byPull.set(pull, next)
      steps.push(next)
    }
  }
  const n = sorted.length
  const middle = Math.floor(n / 2)
  const median = n ? (sorted[middle].interval + sorted[Math.floor((n - 1) / 2)].interval) / 2 : null
  return { sorted, bands, steps, byPull, limit, median, middle }
}
export type Distribution = ReturnType<typeof distribution>
export function pageFor(band: Band, index: number) {
  return Math.floor((index - band.first) / pageSize)
}

export const px = (pull: number, limit: number) => 38 + (294.4 * pull) / limit
export const py = (count: number, n: number) => 164 - (144 * count) / n

// Prefer the horizontal position, using height to distinguish tightly clustered pulls.
export function nearestPoint(d: Distribution, x: number, y: number) {
  let best = Infinity,
    nearest = d.steps[0]
  for (const step of d.steps) {
    const dx = px(step.pull, d.limit) - x,
      dy = Math.min(18, Math.abs(py(step.count, d.sorted.length) - y))
    const score = dx * dx + 0.35 * dy * dy
    if (score < best) {
      best = score
      nearest = step
    }
  }
  return nearest
}
