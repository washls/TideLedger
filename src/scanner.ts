import { execFile } from 'node:child_process'
import { setTimeout as pause } from 'node:timers/promises'
import { Notice, type Catalog } from './model'
import { appendPage, catalogInput, parseTable, type TablePage } from './visible'

const issues: Record<number, string> = {
  2: '没有找到正在运行的国服鸣潮客户端',
  3: '请将鸣潮的唤取记录页切到前台，避免其他窗口遮挡',
  4: '请使用横屏窗口并完整显示唤取记录',
  5: '未识别到唤取记录表格，请打开游戏里的「唤取记录」',
  6: '窗口读取失败，请确认游戏可见并且 Windows 支持中文文字识别',
  7: '未能确定卡池，请收起卡池下拉列表后重试',
  8: '页码不清晰，请完整显示表格下方的页码',
  9: '表格行数异常，请使用每页 5 行的横屏布局',
  10: '不同尺寸的识别结果不一致，已跳过此页',
  11: '未能识别全部日期，请放大游戏窗口后重试',
  12: '有物品未匹配到图鉴，已跳过此页。可尝试提高分辨率或导入 JSON',
  13: '本地图鉴加载失败，请重新解压程序',
  14: '未找到 Windows 简体中文 OCR，请在系统语言选项中安装中文文字识别',
  15: '请还原鸣潮游戏窗口',
  17: '没有读到清晰的表格画面，请保持游戏在前台并使用无边框或窗口模式',
}
export function readOne(file: string, cat: Catalog): Promise<TablePage | number> {
  return new Promise((resolve, reject) => {
    const p = execFile(
      file,
      ['--pipe'],
      { windowsHide: true, timeout: 8500, maxBuffer: 8192, encoding: 'utf8' },
      (err, stdout) => {
        if (err) {
          resolve(typeof err.code === 'number' ? err.code : 6)
          return
        }
        try {
          resolve(parseTable(stdout, cat))
        } catch (e) {
          reject(e)
        }
      },
    )
    p.stdin?.on('error', () => {})
    p.stdin?.end(catalogInput(cat), 'utf8')
  })
}
// Recognition is active only during an explicit bounded foreground session.
export async function scanPages(
  batch: TablePage[],
  read: () => Promise<TablePage | number>,
  stopped: () => boolean,
  onPage: () => void,
) {
  let idle = Date.now() + 12500
  const end = Date.now() + 150000,
    start = batch.length
  let last = 3,
    failures = 0,
    focused = false
  while (!stopped() && Date.now() < Math.min(idle, end)) {
    const result = await read()
    if (stopped()) break
    if (typeof result === 'number') {
      if (result === 3 && focused) break
      last = result
      if ([2, 4, 6, 13, 14].includes(last)) break
      if (last !== 3 && last !== 15 && ++failures >= 2) break
    } else {
      focused = true
      failures = 0
      last = 0
      if (appendPage(batch, result)) {
        onPage()
        idle = Date.now() + 12000
        if (result.page === result.total) break
      }
    }
    await pause(450)
  }
  if (last && !(last === 3 && batch.length > start)) throw new Notice(issues[last] ?? issues[6])
  if (!batch.length) throw new Notice('未读取到记录。请在游戏中打开记录第 1 页后重试')
}
