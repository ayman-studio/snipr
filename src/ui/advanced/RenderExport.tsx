import { useEffect, useRef, useState } from 'react'
import { audioTracks, clipsOn, type PClip, type Project, projectDuration, speedOf, videoTracks } from '../../core/project'
import { clipCovers, clipRect, type Source } from '../../core/sources'
import { countCut } from '../../core/stats'
import { type ExportJob, exportName, startRender } from '../../media/client'
import type { RenderRequest } from '../../media/protocol'
import { CustomExportFields } from '../CustomExportFields'
import { deliver, exportLabel } from '../deliver'
import { ExportScope } from '../ExportScope'
import { type CustomExport, customFps, customSize, loadCustom, saveCustom } from '../exportSettings'

interface Props {
  project: Project
  sources: readonly Source[]
  name: string
  size: { width: number; height: number }
  fps: number
  /** In to out, when a mark is set: it can be exported alone. */
  range?: { a: number; b: number } | null
  onBusyChange: (busy: boolean) => void
  onMessage: (text: string) => void
}

const canEncode = typeof VideoEncoder !== 'undefined'

/** The edit between `a` and `b` only, starting at 0: clips cut at the edges, the rest left out. */
function between(p: Project, a: number, b: number): Project {
  const clips: PClip[] = []
  for (const c of p.clips) {
    const r = speedOf(c)
    const end = c.at + (c.out - c.in) / r
    if (end <= a || c.at >= b) continue
    const from = Math.max(c.at, a)
    const to = Math.min(end, b)
    if (to - from < 0.01) continue
    clips.push({ ...c, at: from - a, in: c.in + (from - c.at) * r, out: c.in + (to - c.at) * r })
  }
  return { ...p, clips, markers: p.markers.filter((m) => m.at >= a && m.at < b).map((m) => ({ ...m, at: m.at - a })) }
}

/** Builds what the render worker needs: only what is seen and heard, the top video track first. */
function renderRequest(p: Project, sources: readonly Source[], size: { width: number; height: number }, fps: number, quality: RenderRequest['quality']): Omit<RenderRequest, 'type'> {
  const byId = new Map(sources.map((s) => [s.id, s]))
  const video: RenderRequest['video'] = []
  videoTracks(p).forEach((t, layer) => {
    if (t.off) return
    for (const c of clipsOn(p, t.id)) {
      const src = byId.get(c.source)
      const r = clipRect(c, src, size.width, size.height)
      const rect = { x: r.x / size.width, y: r.y / size.height, w: r.w / size.width, h: r.h / size.height }
      video.push({ source: c.source, at: c.at, in: c.in, out: c.out, layer, rect, covers: clipCovers(c, src, size.width, size.height), speed: speedOf(c) })
    }
  })
  const audio: RenderRequest['audio'] = []
  for (const t of audioTracks(p)) {
    if (t.off) continue
    for (const c of clipsOn(p, t.id)) audio.push({ source: c.source, at: c.at, in: c.in, out: c.out, volume: c.volume, speed: speedOf(c) })
  }
  const used = new Set([...video, ...audio].map((c) => c.source))
  return {
    sources: sources.filter((s) => used.has(s.id)).map((s) => ({ id: s.id, file: s.file, kind: s.kind })),
    video,
    audio,
    duration: projectDuration(p),
    width: size.width,
    height: size.height,
    fps,
    quality,
  }
}

const KIND_KEY = 'snipr:render-kind'

/** Export of an edit that mixes files or tracks: everything is rendered again into an MP4. */
export function RenderExport({ project: whole, sources, name, size, fps, range, onBusyChange, onMessage }: Props) {
  const [progress, setProgress] = useState<number | null>(null)
  /** Sending the export back to the site it came from ("Edit in Snipr"). */
  const [saving, setSaving] = useState<number | null>(null)
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'sequence' | 'custom'>(() => (localStorage.getItem(KIND_KEY) === 'custom' ? 'custom' : 'sequence'))
  const [custom, setCustom] = useState<CustomExport>(loadCustom)
  const job = useRef<ExportJob | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  /** The whole edit, or only in to out. Back to the whole edit when the marks are cleared. */
  const [scope, setScope] = useState<'all' | 'part'>('all')
  if (!range && scope === 'part') setScope('all')
  const project = scope === 'part' && range ? between(whole, range.a, range.b) : whole

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const out = kind === 'custom' ? { ...customSize(custom, size.width, size.height), fps: customFps(custom, fps), quality: custom.quality } : { ...size, fps, quality: 'high' as const }

  const run = async () => {
    setOpen(false)
    const lost = sources.find((s) => s.missing && project.clips.some((c) => c.source === s.id))
    if (lost) {
      onMessage(`“${lost.file.name}” is missing: drop it again to export.`)
      return
    }
    setProgress(0)
    onBusyChange(true)
    const j = startRender(renderRequest(project, sources, { width: out.width, height: out.height }, out.fps, out.quality), setProgress)
    job.current = j
    try {
      const { blob, extension } = await j.done
      const file = exportName(name, extension)
      const said = await deliver(blob, file, (p) => setSaving(p))
      countCut()
      onMessage(said)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onMessage(/cancel/i.test(msg) ? 'Export canceled.' : `Export failed: ${msg}`)
    } finally {
      job.current = null
      setProgress(null)
      setSaving(null)
      onBusyChange(false)
    }
  }

  if (saving !== null) {
    return (
      <div className="export is-running">
        <div className="export-progress" role="progressbar" aria-valuenow={Math.round(saving * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="export-progress-fill" style={{ transform: `scaleX(${saving})` }} />
          <span className="export-progress-label">
            {exportLabel().replace('Save', 'Saving')} {Math.round(saving * 100)}%
          </span>
        </div>
      </div>
    )
  }

  if (progress !== null) {
    return (
      <div className="export is-running">
        <div className="export-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className="export-progress-fill" style={{ transform: `scaleX(${progress})` }} />
          <span className="export-progress-label">Rendering {Math.round(progress * 100)}%</span>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => job.current?.cancel()}>
          Cancel
        </button>
      </div>
    )
  }

  const pickKind = (k: 'sequence' | 'custom') => {
    setKind(k)
    localStorage.setItem(KIND_KEY, k)
  }

  return (
    <div className="export" ref={menu}>
      <button
        type="button"
        className="btn btn-primary export-main"
        onClick={run}
        disabled={!canEncode || project.clips.length === 0}
        data-tip={canEncode ? `mp4 · ${out.width}×${out.height} · ${out.fps} fps · ${out.quality} quality` : 'this browser can’t render video: try Chrome, Edge or Safari'}
      >
        {scope === 'part' && range ? `${exportLabel()} in to out` : exportLabel()}
      </button>
      <button type="button" className="btn btn-primary export-more" aria-label="Export settings" aria-expanded={open} onClick={() => setOpen((o) => !o)} disabled={!canEncode}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="export-menu" role="dialog" aria-label="Export settings">
          {range && <ExportScope value={scope} onChange={setScope} all={projectDuration(whole)} part={range.b - range.a} partName="in to out" />}
          <label className={`export-option ${kind === 'sequence' ? 'is-checked' : ''}`}>
            <input type="radio" name="render-kind" checked={kind === 'sequence'} onChange={() => pickKind('sequence')} />
            <span>
              <strong>Same as the original</strong>
              <span>
                MP4, {size.width}×{size.height}, {Math.round(fps)} fps, like the first video of the edit. Several files are mixed, so it is rendered again.
              </span>
            </span>
          </label>
          <label className={`export-option ${kind === 'custom' ? 'is-checked' : ''}`}>
            <input type="radio" name="render-kind" checked={kind === 'custom'} onChange={() => pickKind('custom')} />
            <span>
              <strong>Custom</strong>
              <span>Choose the resolution, the frame rate and the quality.</span>
            </span>
          </label>
          {kind === 'custom' && (
            <CustomExportFields
              value={custom}
              onChange={(c) => {
                setCustom(c)
                saveCustom(c)
              }}
              width={size.width}
              height={size.height}
              fps={fps}
            />
          )}
        </div>
      )}
    </div>
  )
}
