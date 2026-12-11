import { useEffect, useRef, useState } from 'react'
import { type Clip, hasSpeed, rateOf, totalLength } from '../core/edit'
import type { MediaData } from '../core/media'
import { countCut } from '../core/stats'
import { type ExportJob, exportName, startExport, startRender } from '../media/client'
import { planCopy, type Range } from '../media/plan'
import type { ExportMode, RenderRequest } from '../media/protocol'
import { CustomExportFields } from './CustomExportFields'
import { deliver, exportLabel } from './deliver'
import { ExportScope } from './ExportScope'
import { type CustomExport, customFps, customSize, loadCustom, saveCustom } from './exportSettings'
import { seconds } from './format'

interface Props {
  file: File
  clips: readonly Clip[]
  media: MediaData
  onBusyChange: (busy: boolean) => void
  onMessage: (text: string) => void
  /** Subtitles to burn in: then the video is always rendered again. */
  captions?: RenderRequest['captions'] | null
  /** The selected part, which can be exported alone; null when nothing is selected. */
  part?: ExportPart | null
  /** What the part is called in the menu. */
  partName?: string
}

export interface ExportPart {
  clips: readonly Clip[]
  /** Its length in the edit, in seconds. */
  length: number
  /** Its subtitles, placed from its own start. */
  captions?: RenderRequest['captions'] | null
}

// A new key: frame-exact became the default, so an older choice of the fast mode doesn't carry over.
const MODE_KEY = 'snipr:export-precision'
const KIND_KEY = 'snipr:export-kind'
const canEncode = typeof VideoEncoder !== 'undefined'

/**
 * One click exports with the default settings. The arrow next to it holds the choices: the same as the
 * original (frame-exact by default, or fast and lossless), or a custom resolution, frame rate and quality.
 */
export function ExportControl({ file, clips: allClips, media, onBusyChange, onMessage, captions: allCaptions, part, partName = 'selection' }: Props) {
  const [mode, setMode] = useState<ExportMode>(() => {
    const saved = localStorage.getItem(MODE_KEY)
    return saved !== 'copy' && canEncode ? 'exact' : 'copy'
  })
  const [kind, setKind] = useState<'original' | 'custom'>(() => (localStorage.getItem(KIND_KEY) === 'custom' && canEncode ? 'custom' : 'original'))
  const [custom, setCustom] = useState<CustomExport>(loadCustom)
  const [open, setOpen] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  /** Sending the export back to the site it came from ("Edit in Snipr"). */
  const [saving, setSaving] = useState<number | null>(null)
  const job = useRef<ExportJob | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  /** The whole edit, or only the selected part. Back to the whole edit when nothing is selected. */
  const [scope, setScope] = useState<'all' | 'part'>('all')
  if (!part && scope === 'part') setScope('all')
  const onlyPart = scope === 'part' && part ? part : null
  const clips = onlyPart ? onlyPart.clips : allClips
  const captions = onlyPart ? onlyPart.captions : allCaptions

  const ranges: Range[] = clips.map((c) => [c.start, c.end])
  const plan = planCopy(ranges, media.keyframes)
  /** A clip played faster or slower can't be copied as it is: the cuts are rendered again. */
  const speeds = hasSpeed(clips)

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const run = async () => {
    setOpen(false)
    setProgress(0)
    onBusyChange(true)
    const j = kind === 'custom' || captions || speeds ? startCustom() : startExport(file, mode === 'copy' ? plan.ranges : ranges, mode, setProgress)
    job.current = j
    try {
      const { blob, extension } = await j.done
      const name = exportName(file.name, extension)
      const said = await deliver(blob, name, (p) => setSaving(p))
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

  /**
   * Custom settings, subtitles or a speed change: the cuts are rendered again into an MP4, like an edit of
   * the advanced editor. With "same as the original", at the original's size and frame rate.
   */
  const startCustom = () => {
    const v = media.info.video
    const original = kind !== 'custom'
    const size = original ? { width: v?.width ?? 1920, height: v?.height ?? 1080 } : customSize(custom, v?.width ?? 1920, v?.height ?? 1080)
    let at = 0
    const video = clips.map((clip) => {
      const speed = rateOf(clip)
      const c = { source: 1, at, in: clip.start, out: clip.end, layer: 0, ...(speed !== 1 ? { speed } : {}) }
      at += (clip.end - clip.start) / speed
      return c
    })
    return startRender(
      {
        sources: [{ id: 1, file, kind: 'video' }],
        video,
        audio: media.info.audio ? video.map((c) => ({ source: 1, at: c.at, in: c.in, out: c.out, volume: 1, ...(c.speed ? { speed: c.speed } : {}) })) : [],
        duration: at,
        ...size,
        fps: original ? (v?.frameRate ?? 30) : customFps(custom, v?.frameRate ?? 30),
        quality: original ? 'high' : custom.quality,
        ...(captions ? { captions } : {}),
      },
      setProgress,
    )
  }

  const choose = (m: ExportMode) => {
    setMode(m)
    setKind('original')
    localStorage.setItem(MODE_KEY, m)
    localStorage.setItem(KIND_KEY, 'original')
  }

  const chooseKind = (k: 'original' | 'custom') => {
    setKind(k)
    localStorage.setItem(KIND_KEY, k)
  }

  const changeCustom = (c: CustomExport) => {
    setCustom(c)
    saveCustom(c)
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
          <span className="export-progress-label">Exporting {Math.round(progress * 100)}%</span>
        </div>
        <button type="button" className="btn btn-quiet" onClick={() => job.current?.cancel()}>
          Cancel
        </button>
      </div>
    )
  }

  return (
    <div className="export" ref={menu}>
      <button type="button" className="btn btn-primary export-main" onClick={run} disabled={clips.length === 0}>
        {onlyPart ? `${exportLabel()} ${partName}` : exportLabel()}{' '}
        <span className="export-kind">({kind === 'custom' ? 'custom' : captions || speeds || mode === 'exact' ? 'frame-exact' : 'fast'})</span>
      </button>
      <button
        type="button"
        className="btn btn-primary export-more"
        aria-label="Export settings"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="export-menu" role="dialog" aria-label="Export settings">
          {part && <ExportScope value={scope} onChange={setScope} all={totalLength(allClips)} part={part.length} partName={partName} />}
          <label className={`export-option ${kind === 'original' ? 'is-checked' : ''}`}>
            <input type="radio" name="kind" checked={kind === 'original'} onChange={() => chooseKind('original')} />
            <span>
              <strong>Same as the original</strong>
              <span>
                {media.info.extension.replace('.', '').toUpperCase()}
                {media.info.video ? `, ${media.info.video.width}×${media.info.video.height}, ${Math.round(media.info.video.frameRate)} fps` : ''}.
              </span>
            </span>
          </label>
          {kind === 'original' && (captions || speeds) && (
            <p className="export-note">
              {captions ? 'Subtitles are burned into the picture' : 'Part of the video plays faster or slower'}, so the video is rendered again, as an MP4, at its original size.
            </p>
          )}
          {kind === 'original' && !captions && !speeds && (
            <div className="export-sub">
              <label className={`export-option ${mode === 'exact' ? 'is-checked' : ''} ${canEncode ? '' : 'is-disabled'}`}>
                <input type="radio" name="mode" checked={mode === 'exact'} disabled={!canEncode} onChange={() => choose('exact')} />
                <span>
                  <strong>Frame-exact</strong>
                  <span>{canEncode ? 'Cuts land on the exact frame. Re-encodes the video, so it takes longer.' : 'This browser can’t re-encode video. Try Chrome, Edge or Safari.'}</span>
                </span>
              </label>
              <label className={`export-option ${mode === 'copy' ? 'is-checked' : ''}`}>
                <input type="radio" name="mode" checked={mode === 'copy'} onChange={() => choose('copy')} />
                <span>
                  <strong>Fast, lossless</strong>
                  <span>
                    Copies the video as is, in a few seconds.{' '}
                    {plan.maxShift > 0.02
                      ? `Cuts snap to the nearest keyframe: here they move by up to ${seconds(plan.maxShift)}.`
                      : 'Your cuts stay exactly where you put them.'}
                  </span>
                </span>
              </label>
            </div>
          )}
          <label className={`export-option ${kind === 'custom' ? 'is-checked' : ''} ${canEncode ? '' : 'is-disabled'}`}>
            <input type="radio" name="kind" checked={kind === 'custom'} disabled={!canEncode} onChange={() => chooseKind('custom')} />
            <span>
              <strong>Custom</strong>
              <span>{canEncode ? 'Choose the resolution, the frame rate and the quality. Rendered again, as an MP4.' : 'This browser can’t re-encode video. Try Chrome, Edge or Safari.'}</span>
            </span>
          </label>
          {kind === 'custom' && (
            <CustomExportFields value={custom} onChange={changeCustom} width={media.info.video?.width ?? 1920} height={media.info.video?.height ?? 1080} fps={media.info.video?.frameRate ?? 30} />
          )}
        </div>
      )}
    </div>
  )
}
