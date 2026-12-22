import { chooseHistory } from '../../src/cloudControls'
// Executed only on the official top-level page. Never inspect login fields or cookies.
export function visit(tryClick: boolean, record: boolean) {
  if (location.origin !== 'https://mc.kurogames.com' || !location.pathname.startsWith('/cloud/'))
    return 'waiting'
  for (const frame of document.querySelectorAll<HTMLIFrameElement>('iframe[src]')) {
    if (
      /^https:\/\/aki-gm-resources\.aki-game2?\.com\/aki\/gacha\//i.test(frame.src) &&
      frame.src.includes('record_id=')
    )
      return frame.src
  }
  return chooseHistory(record ? 'record' : 'menu', tryClick)
}
