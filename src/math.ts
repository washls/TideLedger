import { type Plan } from './model'
export function rate(n: number) {
  return n >= 80 ? 1 : n <= 65 ? 0.008 : n <= 70 ? 0.008 + 0.04 * (n - 65) : 0.208 + 0.08 * (n - 70)
}
export const sum = (x: number[]) => x.reduce((a, b) => a + b, 0)
export const avg = (x: number[]) => (x.length ? sum(x) / x.length : null)
export function five(pity = 0) {
  const a = [0]
  let left = 1
  for (let n = pity + 1; n <= 80; n++) {
    const p = rate(n)
    a.push(left * p)
    left *= 1 - p
  }
  return a
}
export function convolve(x: number[], y: number[]) {
  const v = Array(x.length + y.length - 1).fill(0) as number[]
  for (let a = 0; a < x.length; a++) if (x[a]) for (let b = 0; b < y.length; b++) v[a + b] += x[a] * y[b]
  return v
}
export function character(pity: number, guarantee: boolean) {
  const a = five(pity)
  if (guarantee) return a
  const loss = convolve(a, five())
  return loss.map((v, i) => (v + (a[i] ?? 0)) * 0.5)
}
export function cumulative(a: number[]) {
  let v = 0
  return a.map((p, i) => (i === a.length - 1 ? 1 : Math.min(1 - Number.EPSILON, (v += p))))
}
export const expectation = (a: number[]) => sum(a.map((v, i) => i * v))
function copies(n: number, first: number[], later: number[]) {
  let a = [1]
  for (let i = 0; i < n; i++) a = convolve(a, i === 0 ? first : later)
  return a
}
function tickets(a: number[], paid: number) {
  const n = Math.min(a.length - 1, paid)
  return [sum(a.slice(0, n + 1)), ...a.slice(n + 1)]
}
export function calculate(p: Plan, cp: number, wp: number, guarantee: boolean) {
  const nc = Math.max(0, p.goal - p.have),
    nw = Math.max(0, p.weapon - p.rank)
  const c = copies(nc, character(cp, guarantee), character(0, false)),
    w = copies(nw, five(wp), five())
  const net = convolve(tickets(c, p.chars), tickets(w, p.weps)),
    cdf = cumulative(net)
  const maxC = c.length - 1,
    maxW = w.length - 1,
    max = net.length - 1
  const goal = (percent: number) =>
    percent === 100
      ? max
      : Math.max(
          0,
          cdf.findIndex((v) => v >= percent / 100),
        )
  return {
    nc,
    nw,
    maxC,
    maxW,
    max,
    mean: expectation(c) + expectation(w),
    meanNet: expectation(net),
    cdf,
    goal,
    probability: cdf[Math.floor(p.star / 160)] ?? 1,
    missing: Math.max(0, max * 160 - p.star),
  }
}
export const minSamples = 3
// Percentile against the distribution of the sum, midrank for ties. Never compare against other UIDs.
export function percentile(x: number[]) {
  if (x.length < minSamples) return null
  const a = five(),
    observed = sum(x)
  if (x.length <= 60) {
    const dist = copies(x.length, a, a)
    return Math.min(100, 100 * (sum(dist.slice(observed + 1)) + (dist[observed] ?? 0) / 2))
  }
  const m = expectation(a),
    variance = sum(a.map((p, i) => p * (i - m) ** 2))
  const z = (x.length * m - observed) / Math.sqrt(x.length * variance),
    t = 1 / (1 + 0.2316419 * Math.abs(z))
  const tail =
    (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + 1.330274429 * t))))
  return 100 * (z >= 0 ? 1 - tail : tail)
}
