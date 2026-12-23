import React, { useRef, useState } from 'react'
import {
  Boxes,
  ChevronRight,
  Download,
  FolderOpen,
  RefreshCw,
  Trash2,
  ShieldCheck,
  Undo2,
} from 'lucide-react'
import { updateMaterials, useMaterials } from './materialRuntime'
import './materialPanel.css'

export function MaterialSwitch({
  enabled,
  disabled,
  onChange,
}: {
  enabled: boolean
  disabled: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <label
      className="mat-switch"
      title={enabled ? '同步记录时同时检查签名素材' : '只同步抽卡记录，可在素材管理单独更新'}
    >
      <input
        type="checkbox"
        role="switch"
        aria-label="同步时更新素材"
        checked={enabled}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
      <span aria-hidden="true" className="mat-track" />
      <span>同步时更新素材</span>
    </label>
  )
}
export function MaterialEntry({ open }: { open: () => void }) {
  return (
    <button className="material-entry" onClick={open}>
      <Boxes size={17} />
      素材管理
      <ChevronRight size={15} />
    </button>
  )
}

export function MaterialPanel({ enabled }: { enabled: boolean }) {
  const { library, busy, failed, message, progress, rollback, held } = useMaterials()
  const [confirm, ask] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const roles = Object.values(library.catalog).filter((v) => v.kind === '角色').length
  return (
    <div className="material-panel">
      <div className="mat-hero">
        <div className="mat-title">
          <Boxes size={18} />
          <strong>
            {library.version} · {library.hash.slice(0, 8)}
          </strong>
          <small className="mat-safe">
            <ShieldCheck size={15} />
            {library.proof ? '签名已验证' : '内置素材'}
          </small>
        </div>
        <div className="mat-totals">
          <span>
            角色<b>{roles}</b>
          </span>
          <span>
            武器<b>{Object.keys(library.catalog).length - roles}</b>
          </span>
        </div>
        <small>
          最近更新{' · '}
          {library.at
            ? new Date(library.at).toLocaleString('zh-CN', { hour12: false })
            : '2026-12-21 · 内置快照'}
        </small>
      </div>
      <div className="mat-actions">
        <button className="primary" disabled={busy} onClick={() => updateMaterials('check')}>
          <RefreshCw size={16} className={busy ? 'turn' : ''} />
          检查素材更新
        </button>
        <button disabled={busy} onClick={() => updateMaterials('repair')}>
          <Download size={16} />
          重新下载缺失素材
        </button>
        <button disabled={busy} onClick={() => input.current?.click()}>
          <FolderOpen size={16} />
          导入离线素材包
        </button>
        <input
          hidden
          ref={input}
          type="file"
          accept="application/zip,.zip"
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) void updateMaterials('offline', f)
          }}
        />
        <button disabled={busy} onClick={() => ask(true)}>
          <Trash2 size={16} />
          清理素材缓存
        </button>
      </div>
      {rollback && (
        <button
          disabled={busy}
          onClick={() => {
            ask(false)
            void updateMaterials('rollback')
          }}
        >
          <Undo2 size={16} />
          回退到上一版素材
        </button>
      )}
      {confirm && (
        <div className="mat-confirm">
          清理后将回到内置素材。抽卡记录、官网登录和自定义封面都会保留。
          <div>
            <button onClick={() => ask(false)}>取消</button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                ask(false)
                void updateMaterials('clear')
              }}
            >
              确认清理
            </button>
          </div>
        </div>
      )}
      <div role="status" className={'mat-status' + (failed ? ' mat-error' : '')}>
        {progress ||
          (failed && message) ||
          (held ? '已保留上一版，手动检查可恢复最新版本。' : message) ||
          (enabled ? '同步记录时自动检查素材更新' : '当前只同步记录，可在这里手动更新素材')}
      </div>
      <small>
        仅接受潮迹签名的素材 ZIP（最多 64
        MB）。未签名、过期或较旧的包会被拒绝。素材检查不发送账号和记录。
      </small>
    </div>
  )
}
export function MaterialNotice({ inline = false }: { inline?: boolean }) {
  const { notice } = useMaterials()
  return notice ? (
    <div className={inline ? 'mat-status' : 'mat-notice'} role="status">
      {notice}
    </div>
  ) : null
}
