import { createPackage } from '@electron/asar'
import * as pe from 'resedit'
import fs from 'node:fs'
import path from 'node:path'
const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'))
if (
  !/^\d+\.\d+\.\d+$/.test(version) ||
  JSON.parse(fs.readFileSync('app/package.json', 'utf8')).version !== version
)
  throw Error('请先按当前版本构建应用')
const out = 'release/潮迹-' + version,
  runtime = 'node_modules/electron/dist'
fs.mkdirSync(out, { recursive: true })
for (const name of fs.readdirSync(runtime)) {
  if (['electron.exe', 'resources'].includes(name)) continue
  const p = path.join(out, name)
  if (!fs.existsSync(p)) fs.cpSync(path.join(runtime, name), p, { recursive: true })
}
fs.mkdirSync(out + '/resources', { recursive: true })
const exe = pe.NtExecutable.from(fs.readFileSync(runtime + '/electron.exe'), { ignoreCert: true })
const res = pe.NtExecutableResource.from(exe)
const icon = pe.Data.IconFile.from(fs.readFileSync('_work/tide.ico'))
const entry = pe.Resource.IconGroupEntry.fromEntries(res.entries)[0]
pe.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  entry?.id ?? 101,
  entry?.lang ?? 1033,
  icon.icons.map((x) => x.data),
)
for (const vi of pe.Resource.VersionInfo.fromEntries(res.entries)) {
  vi.setFileVersion(version)
  vi.setProductVersion(version)
  for (const loc of vi.getAllLanguagesForStringValues()) {
    vi.setStringValues(loc, {
      ProductName: '潮迹',
      FileDescription: '潮迹 · 鸣潮唤取分析',
      OriginalFilename: '潮迹.exe',
      InternalName: 'TideLedger',
      ProductVersion: version,
      FileVersion: version,
    })
  }
  vi.outputToResourceEntries(res.entries)
}
res.outputResource(exe)
fs.writeFileSync(out + '/潮迹.exe', Buffer.from(exe.generate()))
await createPackage('app', out + '/resources/app.asar')
fs.copyFileSync('_work/PageReader.exe', out + '/resources/PageReader.exe')
for (const file of ['使用说明.md', '第三方说明.md'])
  fs.copyFileSync(path.join('docs', file), path.join(out, file))
for (const file of [
  'fflate/LICENSE',
  'react/LICENSE',
  'react-dom/LICENSE',
  'lucide-react/LICENSE',
  'echarts/LICENSE',
  'echarts/NOTICE',
  'echarts/licenses/LICENSE-d3',
  'zrender/LICENSE',
  'scheduler/LICENSE',
  'tslib/LICENSE.txt',
]) {
  fs.mkdirSync(out + '/licenses', { recursive: true })
  fs.copyFileSync('node_modules/' + file, out + '/licenses/' + file.replaceAll('/', '-') + '.txt')
}
fs.copyFileSync('LICENSE', path.join(out, 'licenses', 'TideLedger-LICENSE.txt'))
console.log('Packaged', path.resolve(out, '潮迹.exe'))
