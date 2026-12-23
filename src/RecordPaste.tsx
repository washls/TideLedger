import React, { useState } from 'react'
import { Link } from 'lucide-react'
import { extractRecordLink } from './io'
import { Notice } from './model'

export function RecordPaste({
  active,
  submit,
}: {
  active?: string
  submit: (link: string, uid: string) => void
}) {
  const [text, setText] = useState('')
  let record: ReturnType<typeof extractRecordLink> | undefined
  let error = ''
  if (text.trim()) {
    try {
      record = extractRecordLink(text)
    } catch (e) {
      error = e instanceof Notice ? e.message : '无法识别唤取记录链接'
    }
  }
  const switching = record && active && active !== record.uid
  return (
    <div className="record-paste">
      <input
        type="password"
        autoComplete="off"
        spellCheck={false}
        aria-label="唤取链接或整段报错"
        placeholder="粘贴唤取链接或整段报错"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          // Capture line boundaries before a single-line password field strips them.
          const pasted = e.clipboardData.getData('text/plain')
          if (pasted) {
            e.preventDefault()
            setText(pasted)
          }
        }}
      />
      <button
        className={record ? 'primary' : ''}
        disabled={!record}
        onClick={() => {
          if (!record) return
          setText('')
          submit(record.link, record.uid)
        }}
      >
        <Link size={16} />
        {switching ? '确认切换并同步' : '同步全部卡池'}
      </button>
      <small aria-live="polite">
        {record ? (
          <>
            <b>
              已识别 {record.uid.slice(0, 2)}••••{record.uid.slice(-3)}
            </b>
            {switching ? ' · 与当前账号不同，将单独保存' : ' · 联网后可查询 13 个卡池'}
          </>
        ) : (
          error || '支持「网页无法打开」等报错。链接仅本次使用，请勿分享。'
        )}
      </small>
    </div>
  )
}
