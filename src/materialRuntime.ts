import { useSyncExternalStore } from 'react'
import { baseline, MaterialStore, type IO, type Library } from './materials'
import { maxPack, ensure } from './materialZip'

export let cat = baseline.catalog
export const artURL = (path: string) => state.library.urls.get(path) ?? 'assets/' + path
export const offlineCatalog = baseline.catalog
type Status = {
  library: Library
  rollback: boolean
  held: boolean
  busy: boolean
  message: string
  progress: string
  notice: string
  failed: boolean
}
let state: Status = {
  library: baseline,
  rollback: false,
  held: false,
  busy: false,
  message: '',
  progress: '',
  notice: '',
  failed: false,
}
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
const snapshot = () => state
export function useMaterials() {
  return useSyncExternalStore(subscribe, snapshot)
}
function apply(next: Partial<Status>) {
  state = { ...state, ...next }
  cat = state.library.catalog
  listeners.forEach((fn) => fn())
}
let service: MaterialStore
let ready: Promise<void>
let timer: number
export function setupMaterials(io: IO) {
  service = new MaterialStore(io, async (bytes) => {
    const bitmap = await createImageBitmap(
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/webp' }),
    )
    bitmap.close()
  })
  ready = service.load().then(() =>
    apply({
      library: service.active,
      failed: service.damaged,
      rollback: service.canRollback,
      held: service.held,
      message: service.damaged
        ? '旧缓存未签名或已损坏，已回到可信版本。'
        : service.active.legacy
          ? '正在使用已验证的旧版素材，可检查更新或导入新版签名包。'
          : '',
    }),
  )
}
type Action = 'auto' | 'check' | 'repair' | 'clear' | 'offline' | 'rollback'
export async function updateMaterials(op: Action, file?: File) {
  await ready
  if (state.busy) return
  const auto = op === 'auto'
  clearTimeout(timer)
  apply({
    busy: true,
    failed: false,
    message: '',
    notice: '',
    progress: auto
      ? ''
      : op === 'clear'
        ? '正在清理素材缓存…'
        : op === 'offline'
          ? '正在校验离线包…'
          : op === 'repair'
            ? '正在检查本地图片…'
            : op === 'rollback'
              ? '正在核验上一版…'
              : '正在核验素材签名…',
  })
  const progress = (done: number, total: number) => {
    const text = total ? '更新素材 · ' + done + ' / ' + total : '正在校验素材目录…'
    apply({ progress: text, notice: auto ? text : '' })
  }
  try {
    let changed = false
    if (op === 'clear') await service.clear()
    else if (op === 'rollback') await service.rollback()
    else if (op === 'offline') {
      ensure(file && file.size <= maxPack, '请选择不超过 64 MB 的素材 ZIP')
      changed = await service.offline(
        {
          size: file.size,
          read: async (start, n) =>
            new Uint8Array(await file.slice(start, start + n).arrayBuffer()),
        },
        progress,
      )
    } else changed = await service.check(op === 'repair', progress, !auto)
    const message =
      op === 'rollback'
        ? '已回退。手动检查可恢复最新版本。'
        : op === 'clear'
          ? '已清理素材缓存，正在使用内置库'
          : changed
            ? '素材库已更新 · ' + service.active.version + ' · ' + service.active.hash.slice(0, 8)
            : op === 'repair'
              ? '本地素材完整，无需下载'
              : op === 'offline'
                ? '与当前素材一致，无需导入'
                : '素材库已是最新版本'
    apply({ message, notice: auto && changed ? message : '' })
    if (auto && changed) timer = window.setTimeout(() => apply({ notice: '' }), 3800)
  } catch (e) {
    const msg =
      e instanceof Error && /^(素材|暂时|请选择)/.test(e.message)
        ? e.message
        : '操作未完成，请检查可用空间或素材包'
    apply({ failed: true, message: msg, notice: '' })
  } finally {
    apply({
      library: service.active,
      progress: '',
      busy: false,
      rollback: service.canRollback,
      held: service.held,
    })
  }
}
