import { flushSync } from 'react-dom'

let fading: ViewTransition | undefined
let timer: ReturnType<typeof setTimeout>

// Capture the entire surface so canvas charts, gradients and text change together.
export function changeTheme(apply: () => void) {
  const root = document.documentElement
  fading?.skipTransition()
  clearTimeout(timer)
  delete root.dataset.blend
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return apply()
  // Snapshot transitions suspend hit testing in some WebViews. Use live CSS
  // interpolation on the dashboard, especially while scrubbing charts.
  if (document.querySelector('.change-cover') && typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(() => flushSync(apply))
    fading = transition
    void transition.ready.catch(() => {})
    void transition.finished.then(() => {
      if (fading === transition) fading = undefined
    })
  } else {
    root.dataset.blend = 'true'
    apply()
    timer = setTimeout(() => delete root.dataset.blend, 460)
  }
}
