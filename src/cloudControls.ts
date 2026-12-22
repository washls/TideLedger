// The official page has its own browser partition, without the ledger's preload or IPC.
// Only operate the visible Tools and Convene History controls. Never inspect login fields.
export function chooseHistory(step: 'menu' | 'record', tryClick = true) {
  const visible = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect(),
      style = window.getComputedStyle(el)
    if (
      !rect.width ||
      !rect.height ||
      style.visibility === 'hidden' ||
      style.display === 'none' ||
      Number(style.opacity) === 0
    )
      return false
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
    return !!top && el.contains(top)
  }
  // Test only the visible container on the official site, never login fields.
  const auth = [...document.querySelectorAll<HTMLIFrameElement>('iframe[src]')].some((frame) => {
    const box = frame.getBoundingClientRect()
    return (
      frame.src.startsWith('https://usercenter.kurogames.com/') &&
      box.width > 100 &&
      box.height > 100 &&
      visible(frame)
    )
  })
  if (auth) return 'login'
  if (!tryClick) return 'waiting'
  const compact = (el: HTMLElement) => (el.innerText || '').replace(/\s/g, '')
  const controls = [
    ...document.querySelectorAll<HTMLElement>('.tools .tool-card,.tools-mobile .tool-item,.tool-item'),
  ]
  const cards = controls.filter(
    (x) =>
      visible(x) &&
      (compact(x) === '唤取记录' ||
        !!x.querySelector('[href*="huanqujilu"],[src*="huanqujilu"],[style*="huanqujilu"]')),
  )
  // The desktop site renders its two labeled tiles as animated SVGs without text.
  if (
    !cards.length &&
    controls.length === 2 &&
    controls.every(
      (x) => visible(x) && x.matches('.tools-inner .tool-card') && x.querySelector('.front .lottie-el'),
    ) &&
    document.querySelector('script[src*="/cloud/assets/"]') &&
    document.querySelector('[id="icon-tool-huanqujilu"]')
  )
    cards.push(controls[0])
  if (cards.length === 1) {
    const button = cards[0].querySelector<HTMLElement>('.front') || cards[0]
    button.click()
    return 'record'
  }
  if (controls.length || step === 'record') return 'waiting'
  const menu = [
    ...document.querySelectorAll<HTMLElement>(
      '.route-link,a[href*="tools"],[to="tools"],[role="button"],button',
    ),
  ].filter((el) => /^工具(?:TOOLS)?$/i.test(compact(el)) && visible(el))
  if (menu.length === 1) {
    menu[0].click()
    return 'menu'
  }
  return 'waiting'
}
