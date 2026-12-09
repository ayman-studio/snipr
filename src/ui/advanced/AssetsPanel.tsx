import { useEffect, useRef, useState } from 'react'
import type { Source } from '../../core/sources'
import { timecode } from '../format'
import { CloseIcon, ImportIcon, MusicIcon, PlusIcon } from '../icons'
import { SOURCE_MIME, setDraggedSource } from './projectTimelineView'

interface Props {
  sources: readonly Source[]
  /** Sources that have clips on the timeline (can't be removed). */
  used: ReadonlySet<number>
  filter: 'all' | 'audio'
  onImport: (files: File[]) => void
  onAdd: (source: Source) => void
  onRemove: (source: Source) => void
}

export const ACCEPT = 'video/*,audio/*,image/*,.mov,.mp4,.m4v,.webm,.mkv,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac'

/** The files of the project: import, drag to the timeline, or add at the playhead. */
export function AssetsPanel({ sources, used, filter, onImport, onAdd, onRemove }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const shown = filter === 'audio' ? sources.filter((s) => s.kind === 'audio') : sources

  return (
    <section
      className={over ? 'adv-panel adv-assets is-over' : 'adv-panel adv-assets'}
      aria-label="Assets"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.stopPropagation()
        setOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        e.stopPropagation()
        setOver(false)
        document.body.classList.remove('is-dragging')
        onImport([...e.dataTransfer.files])
      }}
    >
      <header className="adv-panel-head">
        <h2>{filter === 'audio' ? 'audio' : 'assets'}</h2>
        <button type="button" className="btn btn-small" onClick={() => input.current?.click()}>
          <ImportIcon size={15} /> Import
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            if (e.target.files?.length) onImport([...e.target.files])
            e.target.value = ''
          }}
        />
      </header>

      {shown.length === 0 ? (
        <button type="button" className="adv-drop" onClick={() => input.current?.click()}>
          <ImportIcon size={26} />
          <strong>{filter === 'audio' ? 'Drop music or sounds' : 'Drop videos, sounds or images'}</strong>
          <span>or click to browse</span>
        </button>
      ) : (
        <ul className="adv-tiles">
          {shown.map((s) => (
            <li
              key={s.id}
              className={s.missing ? 'adv-tile is-error is-missing' : s.error ? 'adv-tile is-error' : s.loading ? 'adv-tile is-loading' : 'adv-tile'}
              draggable={!s.loading && !s.error}
              onDragStart={(e) => {
                e.dataTransfer.setData(SOURCE_MIME, String(s.id))
                e.dataTransfer.effectAllowed = 'copy'
                setDraggedSource(s.id)
              }}
              onDragEnd={() => setDraggedSource(null)}
              onDoubleClick={() => !s.loading && !s.error && onAdd(s)}
              data-tip={s.missing ? 'this file is no longer in the browser: drop it again to bring its clips back' : (s.error ?? 'drag to the timeline · double-click to add at the playhead')}
            >
              <div className="adv-tile-thumb">
                <SourceThumb source={s} />
                {!s.loading && !s.error && s.kind !== 'image' && <span className="adv-tile-time">{timecode(s.media.info.duration)}</span>}
                {!s.loading && !s.error && (
                  <button type="button" className="adv-tile-add" onClick={() => onAdd(s)} aria-label={`Add ${s.file.name} at the playhead`} data-tip="add at the playhead">
                    <PlusIcon />
                  </button>
                )}
                {!used.has(s.id) && (
                  <button type="button" className="adv-tile-remove" onClick={() => onRemove(s)} aria-label={`Remove ${s.file.name}`} data-tip="remove from the project">
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
              <span className="adv-tile-name">{s.missing ? `missing · ${s.file.name}` : s.error ? 'Can’t read this file' : s.file.name}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** The first frame of a video or an image, or the waveform of a sound. */
function SourceThumb({ source }: { source: Source }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const draw = () => {
      const c = canvas.current
      if (!c) return
      const ctx = c.getContext('2d')!
      const w = (c.width = c.clientWidth * 2)
      const h = (c.height = c.clientHeight * 2)
      ctx.clearRect(0, 0, w, h)
      const m = source.media
      if (source.kind === 'audio') {
        const peaks = m.peaks
        if (!peaks?.length) return
        ctx.fillStyle = '#6b6b6b'
        const bars = Math.floor(w / 6)
        for (let i = 0; i < bars; i++) {
          const a = Math.floor((i / bars) * peaks.length)
          const b = Math.max(a + 1, Math.floor(((i + 1) / bars) * peaks.length))
          let p = 0
          for (let j = a; j < b; j++) p = Math.max(p, peaks[j])
          const bh = Math.max(2, p * h * 0.7)
          ctx.fillRect(i * 6 + 1, (h - bh) / 2, 3, bh)
        }
        return
      }
      const thumb = m.thumbs[Math.min(m.thumbs.length - 1, 1)] ?? m.thumbs[0]
      if (!thumb) return
      const bmp = thumb.bitmap
      const s = Math.max(w / bmp.width, h / bmp.height)
      ctx.drawImage(bmp, (w - bmp.width * s) / 2, (h - bmp.height * s) / 2, bmp.width * s, bmp.height * s)
    }
    draw()
    return source.media.subscribe(draw)
  }, [source])

  return (
    <>
      <canvas ref={canvas} />
      {source.kind === 'audio' && <MusicIcon size={16} />}
    </>
  )
}
