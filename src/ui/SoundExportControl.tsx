import { useEffect, useRef, useState } from 'react'
import { type Clip, totalLength } from '../core/edit'
import type { MediaData } from '../core/media'
import { startExport } from '../media/client'
import type { Range } from '../media/plan'
import type { AudioExportSettings, ExportMode } from '../media/protocol'
import { exportLabel } from './deliver'
import type { ExportPart } from './ExportControl'
import { ExportRunning } from './ExportRunning'
import { ExportScope } from './ExportScope'
import { QUALITIES, type Quality } from './exportSettings'
import { useExportJob } from './useExportJob'

interface Props {
  file: File
  clips: readonly Clip[]
  media: MediaData
  onBusyChange: (busy: boolean) => void
  onMessage: (text: string) => void
  /** The selected part, which can be exported alone; null when nothing is selected. */
  part?: ExportPart | null
}

type Format = Exclude<AudioExportSettings['format'], 'source'>
const FORMATS: Format[] = ['mp3', 'wav', 'm4a']
/** What each quality means, said in the tag of its button. */
const KBPS: Record<Format, Record<Quality, number> | null> = {
  mp3: { low: 128, medium: 192, high: 320 },
  m4a: { low: 96, medium: 160, high: 256 },
  wav: null,
}

const MODE_KEY = 'snipr:sound-export-precision'
const KIND_KEY = 'snipr:sound-export-kind'
const CUSTOM_KEY = 'snipr:sound-export-format'

function loadChosen(): { format: Format; quality: Quality } {
  try {
    const s = JSON.parse(localStorage.getItem(CUSTOM_KEY) ?? 'null') as { format?: Format; quality?: Quality } | null
    return {
      format: s?.format && FORMATS.includes(s.format) ? s.format : 'mp3',
      quality: s?.quality && QUALITIES.includes(s.quality) ? s.quality : 'high',
    }
  } catch {
    return { format: 'mp3', quality: 'high' }
  }
}

const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Best effort: without storage the choice just doesn't stick.
  }
}

/**
 * The export of a sound edited alone. One click exports like the original: an MP3 stays an MP3, a WAV
 * stays a WAV. The arrow holds the choices: cut exactly or copy as it is, or another format.
 */
export function SoundExportControl({ file, clips: allClips, media, onBusyChange, onMessage, part }: Props) {
  const audio = media.info.audio
  const lossless = audio?.lossless ?? false
  /** Whether the browser can write this sound again in its own codec. */
  const canEncode = audio?.canEncode ?? false
  const [mode, setMode] = useState<ExportMode>(() => (localStorage.getItem(MODE_KEY) === 'copy' ? 'copy' : 'exact'))
  const [kind, setKind] = useState<'original' | 'custom'>(() => (localStorage.getItem(KIND_KEY) === 'custom' ? 'custom' : 'original'))
  const [chosen, setChosen] = useState(loadChosen)
  const [canM4a, setCanM4a] = useState(false)
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const { progress, saving, run: runJob, cancel } = useExportJob(file.name, onBusyChange, onMessage)
  /** The whole edit, or only the selected part. Back to the whole edit when nothing is selected. */
  const [scope, setScope] = useState<'all' | 'part'>('all')
  if (!part && scope === 'part') setScope('all')
  const onlyPart = scope === 'part' && part ? part : null
  const clips = onlyPart ? onlyPart.clips : allClips

  // Lossless sound is always cut to the sample (it stays lossless); a codec this browser can't write is copied.
  const exact = lossless || (mode === 'exact' && canEncode)
  const format: Format = chosen.format === 'm4a' && !canM4a ? 'mp3' : chosen.format
  const extension = media.info.extension.replace('.', '')
  // A FLAC that this browser can't write again comes out as a WAV, lossless too.
  const asWav = lossless && !canEncode

  // M4A is AAC, which not every browser can encode (Firefox, Chrome on Linux).
  useEffect(() => {
    if (typeof AudioEncoder === 'undefined' || !audio) return
    let alive = true
    AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: audio.sampleRate, numberOfChannels: audio.channels, bitrate: 160_000 })
      .then((r) => alive && setCanM4a(Boolean(r.supported)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [audio])

  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])

  const run = () => {
    setOpen(false)
    const ranges: Range[] = clips.map((c) => [c.start, c.end])
    const settings: AudioExportSettings = kind === 'custom' ? { format, quality: chosen.quality } : { format: 'source', quality: 'high' }
    // Not counted with the videos cut: the public counter is about videos.
    void runJob((setProgress) => startExport(file, ranges, kind === 'custom' || exact ? 'exact' : 'copy', setProgress, settings), false)
  }

  const choose = (m: ExportMode) => {
    setMode(m)
    setKind('original')
    store(MODE_KEY, m)
    store(KIND_KEY, 'original')
  }
  const chooseKind = (k: 'original' | 'custom') => {
    setKind(k)
    store(KIND_KEY, k)
  }
  const change = (next: { format: Format; quality: Quality }) => {
    setChosen(next)
    store(CUSTOM_KEY, JSON.stringify(next))
  }

  if (progress !== null || saving !== null) return <ExportRunning progress={progress} saving={saving} onCancel={cancel} />

  const rate = audio ? `${+(audio.sampleRate / 1000).toFixed(1)} kHz` : ''
  const layout = !audio ? '' : audio.channels === 1 ? 'mono' : audio.channels === 2 ? 'stereo' : `${audio.channels} channels`
  /** How far a cut can move when the packets are copied: half a packet, each way. */
  const shift = Math.max(0.01, (audio?.packet ?? 0.026) / 2)
  const codecName = audio?.codec?.toUpperCase() ?? 'this'

  return (
    <div className="export" ref={menu}>
      <button type="button" className="btn btn-primary export-main" onClick={run} disabled={clips.length === 0}>
        {onlyPart ? `${exportLabel()} selection` : exportLabel()} <span className="export-kind">({kind === 'custom' ? format : lossless ? 'lossless' : exact ? 'exact' : 'fast'})</span>
      </button>
      <button type="button" className="btn btn-primary export-more" aria-label="Export settings" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div className="export-menu" role="dialog" aria-label="Export settings">
          {part && <ExportScope value={scope} onChange={setScope} all={totalLength(allClips)} part={part.length} partName="selection" />}
          <label className={`export-option ${kind === 'original' ? 'is-checked' : ''}`}>
            <input type="radio" name="kind" checked={kind === 'original'} onChange={() => chooseKind('original')} />
            <span>
              <strong>Same as the original</strong>
              <span>{[extension.toUpperCase(), rate, layout].filter(Boolean).join(', ')}.</span>
            </span>
          </label>
          {kind === 'original' && lossless && (
            <p className="export-note">
              Lossless, and cut to the exact sample.{asWav ? ` This browser can’t write ${codecName}, so it comes out as a WAV, lossless too.` : ''}
            </p>
          )}
          {kind === 'original' && !lossless && (
            <div className="export-sub">
              <label className={`export-option ${exact ? 'is-checked' : ''} ${canEncode ? '' : 'is-disabled'}`}>
                <input type="radio" name="mode" checked={exact} disabled={!canEncode} onChange={() => choose('exact')} />
                <span>
                  <strong>Exact</strong>
                  <span>
                    {canEncode
                      ? 'Cuts land exactly where you put them, with no click. Encodes the sound again, at the same bitrate.'
                      : `This browser can’t write ${codecName} sound again. For exact cuts, export as MP3 or WAV.`}
                  </span>
                </span>
              </label>
              <label className={`export-option ${exact ? '' : 'is-checked'}`}>
                <input type="radio" name="mode" checked={!exact} onChange={() => choose('copy')} />
                <span>
                  <strong>Fast, lossless</strong>
                  <span>Copies the sound as is, in an instant. Cuts move by up to {Math.round(shift * 1000)} ms.</span>
                </span>
              </label>
            </div>
          )}
          <label className={`export-option ${kind === 'custom' ? 'is-checked' : ''}`}>
            <input type="radio" name="kind" checked={kind === 'custom'} onChange={() => chooseKind('custom')} />
            <span>
              <strong>Another format</strong>
              <span>MP3, WAV or M4A, cut to the exact sample.</span>
            </span>
          </label>
          {kind === 'custom' && (
            <div className="export-custom">
              <div className="export-row" role="group" aria-label="format">
                <span>format</span>
                <div>
                  {FORMATS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={format === f ? 'export-pick is-on' : 'export-pick'}
                      aria-pressed={format === f}
                      disabled={f === 'm4a' && !canM4a}
                      onClick={() => change({ ...chosen, format: f })}
                      data-tip={f === 'wav' ? 'uncompressed, 16 bits: lossless, but a big file' : f === 'm4a' && !canM4a ? 'this browser can’t write M4A' : undefined}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              {KBPS[format] && (
                <div className="export-row" role="group" aria-label="quality">
                  <span>quality</span>
                  <div>
                    {QUALITIES.map((q) => (
                      <button key={q} type="button" className={chosen.quality === q ? 'export-pick is-on' : 'export-pick'} aria-pressed={chosen.quality === q} onClick={() => change({ ...chosen, quality: q })} data-tip={`${KBPS[format]![q]} kbps`}>
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
