import React, { useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Eye,
  EyeOff,
  FileUp,
  Pencil,
  UserRound,
  X,
} from 'lucide-react'
import type { Account } from './model'

type Props = {
  accounts: (Account & { cloudSaved?: boolean })[]
  active: string
  busy: boolean
  perform: (op: string, arg?: unknown) => Promise<boolean | undefined>
}

export function Accounts({ accounts, active, busy, perform }: Props) {
  const [reveal, setReveal] = useState(false)
  const [editing, edit] = useState('')
  const [value, change] = useState('')
  const ordered = [...accounts].sort((a, b) => Number(b.uid === active) - Number(a.uid === active))
  return (
    <section className="accounts">
      {ordered.length ? (
        <>
          <div className="flex">
            <h3>
              本地档案 <small>· {ordered.length}</small>
            </h3>
            <button className="end text" aria-pressed={reveal} onClick={() => setReveal(!reveal)}>
              {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
              {reveal ? '隐藏' : '显示'} UID
            </button>
          </div>
          <div className="accountList">
            {ordered.map((a, index) => {
              const selected = a.uid === active
              const uid = reveal ? a.uid : a.uid.slice(0, 2) + '••••' + a.uid.slice(-3)
              const date = new Date(a.updated).toLocaleString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })
              return (
                <div className="accountRow" data-active={selected} key={a.uid}>
                  {editing === a.uid ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault()
                        if (await perform('alias', { uid: a.uid, value })) edit('')
                      }}
                    >
                      <label htmlFor="accountName">账号备注</label>
                      <input
                        id="accountName"
                        autoFocus
                        value={value}
                        onChange={(e) => change(e.target.value)}
                        maxLength={16}
                        disabled={busy}
                        placeholder="例：主号，留空可清除"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault()
                            edit('')
                          }
                        }}
                      />
                      <button className="primary" disabled={busy}>
                        <Check size={15} />
                        保存
                      </button>
                      <button
                        type="button"
                        className="icon ghost"
                        aria-label="取消备注"
                        disabled={busy}
                        onClick={() => edit('')}
                      >
                        <X size={16} />
                      </button>
                    </form>
                  ) : (
                    <>
                      <button
                        className="accountPick ghost"
                        disabled={busy || selected || !!editing}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => perform('switch', a.uid)}
                      >
                        <span className="accountSymbol">
                          {selected ? <CheckCircle2 size={20} /> : <UserRound size={19} />}
                        </span>
                        <span className="grow">
                          <span className="accountName">
                            {a.alias && <strong>{a.alias}</strong>}
                            <span>UID {uid}</span>
                          </span>
                          <small>
                            {a.count.toLocaleString('zh-CN')} 抽　·　{date} 更新
                            {a.cloudSaved && '　·　已保存登录'}
                          </small>
                        </span>
                        {selected ? <strong>当前</strong> : <ChevronRight size={17} />}
                      </button>
                      <button
                        className="icon ghost"
                        title="编辑本地备注"
                        aria-label={'编辑第' + (index + 1) + '个账号的备注'}
                        disabled={busy || !!editing}
                        onClick={() => {
                          change(a.alias || '')
                          edit(a.uid)
                        }}
                      >
                        <Pencil size={15} />
                      </button>
                    </>
                  )}
                </div>
              )
            })}
          </div>
          <small>切换只读取本地档案。云鸣潮同步会使用所选账号的登录状态。</small>
        </>
      ) : (
        <div className="accountEmpty">
          <UserRound size={27} />
          <h3>还没有本地档案</h3>
          <small>同步或导入后，就能按 UID 切换账号。</small>
        </div>
      )}
      <div className="accountAdd">
        <div className="flex wrap">
          <button
            className="primary newAccount"
            disabled={busy || !!editing}
            onClick={() => perform('newCloud')}
          >
            <Cloud size={17} />
            {ordered.length ? '登录其他账号并同步' : '登录云鸣潮并同步'}
          </button>
          <button disabled={busy || !!editing} onClick={() => perform('import')}>
            <FileUp size={16} />
            导入 JSON
          </button>
        </div>
        <small>新窗口可登录其他账号或重新登录当前账号。各账号的登录状态在本机独立保存。</small>
      </div>
    </section>
  )
}
