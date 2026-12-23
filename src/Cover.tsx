import {artURL} from './materialRuntime'
import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ImagePlus, Images, RotateCcw } from 'lucide-react'
import { cat, Modal } from './common'

const tabs = ['总览', '图鉴', '分析']
const source = (value: string) => (cat[value]?.portrait ? artURL(cat[value].portrait!) : isPhoto(value) ? value : '')
const isPhoto = (s: string) => /^data:image\/(?:webp|png|jpeg);base64,/.test(s)

// Re-encode the selected raster without the file name, path or metadata.
async function preparePhoto(file: File) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    file.size > 16 * 1024 * 1024
  )
    throw Error()
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 1440 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const result = canvas.toDataURL('image/webp', 0.88)
    if (!isPhoto(result) || result.length > 4000000) throw Error()
    return result
  } finally {
    bitmap.close()
  }
}

export function Cover({
  page,
  mobile,
  read,
  save,
}: {
  page: number
  mobile?: boolean
  read: () => Promise<string>
  save: (value: string) => Promise<boolean>
}) {
  const original = [mobile ? '1108' : '1505', '1304', '1603'][page]
  const [current, select] = useState(original)
  const [previous, keep] = useState('')
  const [ready, loaded] = useState(false)
  const [open, show] = useState(false)
  const [search, filter] = useState('')
  const [error, warn] = useState('')
  const [saving, lock] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const matches = Object.values(cat).filter((item) => item.portrait).filter(
    (p) => p.name.includes(search.trim()) || p.id.includes(search.trim()),
  )
  const name = cat[current]?.name || (isPhoto(current)?'自定义图片':cat[original].name)
  useEffect(() => {
    let live = true
    read()
      .then((value) => {
        if (live && (/^[1-9]\d{0,14}$/.test(value) || isPhoto(value))) select(value)
      })
      .catch(() => {})
      .finally(() => {
        if (live) loaded(true)
      })
    return () => {
      live = false
    }
  }, [page])
  useEffect(() => {
    if (!previous) return
    const timer = setTimeout(() => keep(''), 480)
    return () => clearTimeout(timer)
  }, [previous])
  function close() {
    if (!saving) {
      show(false)
      filter('')
      warn('')
    }
  }
  async function choose(value: string | File) {
    if (saving) return
    lock(true)
    try {
      const selected = typeof value === 'string' ? value : await preparePhoto(value)
      const next = selected || original
      const img = new Image()
      img.src = source(next)
      await img.decode()
      if (!(await save(selected))) {
        warn('无法保存图片，请检查本机可用空间。')
        return
      }
      if (current !== next) {
        keep(current)
        select(next)
      }
      close()
    } catch {
      warn('图片读取失败，请选择 16 MB 以内的 JPG、PNG 或 WebP 图片。')
    } finally {
      lock(false)
    }
  }
  return (
    <>
      {previous && (
        <img
          className={'cover-old' + (isPhoto(previous) ? ' cover-photo' : '')}
          src={source(previous)}
          alt=""
        />
      )}
      <img
        key={current.slice(-40)}
        className={(previous ? 'cover-new ' : '') + (isPhoto(current) ? 'cover-photo' : '')}
        src={source(current)||source(original)}
        alt={name}
        onError={() => select(original)}
      />
      {!mobile && <span>{name}</span>}
      <button
        className="change-cover"
        disabled={!ready}
        aria-label={tabs[page] + '换图'}
        onClick={() => show(true)}
      >
        <Images size={16} />
        换图
      </button>
      {open &&
        createPortal(
          <Modal title={tabs[page] + ' · 更换封面'} close={close}>
            <div className="cover-picker">
              <div className="flex">
                <button disabled={saving} onClick={() => picker.current?.click()}>
                  <ImagePlus size={17} />
                  本地图片
                </button>
                <button disabled={saving} className="text" onClick={() => choose('')}>
                  <RotateCcw size={15} />
                  恢复默认
                </button>
              </div>
              <input
                hidden
                ref={picker}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void choose(file)
                }}
              />
              <small role="status">
                {saving
                  ? '正在处理图片…'
                  : error || '当前使用' + name + '，仅更换本页。自选图片仅保存在本机。'}
              </small>
              <input
                type="search"
                aria-label="搜索角色"
                value={search}
                placeholder="搜索角色"
                onChange={(e) => filter(e.target.value)}
              />
              <div className="cover-choices">
                {matches.map((p) => (
                  <button
                    key={p.id}
                    aria-pressed={p.id === current}
                    disabled={saving}
                    onClick={() => choose(p.id)}
                  >
                    <img src={artURL((p.icon || p.portrait)!)} alt="" loading="lazy" />
                    {p.name}
                    {p.id === current && <Check size={15} />}
                  </button>
                ))}
                {!matches.length && <small>没有匹配的角色</small>}
              </div>
            </div>
          </Modal>,
          document.getElementById('root')!,
        )}
    </>
  )
}
