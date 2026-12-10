import { IDENTITY, isIdentity, MAX_SCALE, MIN_SCALE, type Transform } from '../../core/frame'
import { SPEEDS } from '../../core/edit'
import { clipLen, type PClip, type Project, speedOf, trackName, trackOf } from '../../core/project'
import type { Source } from '../../core/sources'
import { fileSize, resolutionName, timecodeFrames } from '../format'
import { EmptyIcon, LinkIcon, TrashIcon } from '../icons'

interface Props {
  project: Project
  sources: readonly Source[]
  selection: ReadonlySet<number>
  fps: number
  size: { width: number; height: number }
  onVolume: (ids: ReadonlySet<number>, volume: number, final: boolean) => void
  /** Moves or resizes a picture in the frame (live while `final` is false). */
  onTransform: (id: number, fit: Transform, final: boolean) => void
  onUnlink: (ids: ReadonlySet<number>) => void
  /** Plays the clips faster or slower (their partners too). */
  onSpeed: (ids: ReadonlySet<number>, speed: number) => void
  onDelete: () => void
}

/** What is selected on the timeline, and the few settings it has. */
export function PropertiesPanel({ project, sources, selection, fps, size, onVolume, onTransform, onUnlink, onSpeed, onDelete }: Props) {
  const clips = project.clips.filter((c) => selection.has(c.id))
  const tc = (t: number) => timecodeFrames(t, fps)

  if (clips.length === 0) {
    return (
      <section className="ed-panel ed-props" aria-label="Properties">
        <div className="ed-empty">
          <EmptyIcon />
          <strong>No clip selected</strong>
          <span>Click a clip on the timeline or in the preview to edit it.</span>
        </div>
        <dl className="ed-facts is-sequence">
          <div>
            <dt>sequence</dt>
            <dd>
              {size.width}×{size.height} · {Math.round(fps)} fps
            </dd>
          </div>
          <div>
            <dt>length</dt>
            <dd>{tc(Math.max(0, ...project.clips.map((c) => c.at + clipLen(c))))}</dd>
          </div>
        </dl>
      </section>
    )
  }

  const byId = new Map(sources.map((s) => [s.id, s]))
  const sourceIds = new Set(clips.map((c) => c.source))
  const one = sourceIds.size === 1 ? byId.get(clips[0].source) : undefined
  const audio = clips.filter((c) => trackOf(project, c.track)?.kind === 'audio')
  const linked = clips.some((c) => c.link !== null)
  const first = clips.reduce<PClip>((a, c) => (c.at < a.at ? c : a), clips[0])
  const end = Math.max(...clips.map((c) => c.at + clipLen(c)))
  const volume = audio.length ? audio.reduce((s, c) => s + c.volume, 0) / audio.length : 1
  const audioIds = new Set(audio.map((c) => c.id))
  const info = one?.media.info
  const pictures = clips.filter((c) => trackOf(project, c.track)?.kind === 'video')
  const picture = pictures.length === 1 ? pictures[0] : null
  // Speed: for clips of videos and sounds (a still image has no speed).
  const timed = clips.filter((c) => byId.get(c.source)?.kind !== 'image')
  const speeds = new Set(timed.map(speedOf))
  const speed = speeds.size === 1 ? [...speeds][0] : null

  return (
    <section className="ed-panel ed-props" aria-label="Properties">
      <header className="ed-panel-head">
        <h2>{clips.length > 2 || (clips.length === 2 && !linked) ? `${clips.length} clips` : 'clip'}</h2>
      </header>
      <div className="ed-props-body">
        {one && <p className="ed-props-name">{one.file.name}</p>}
        <dl className="ed-facts">
          <div>
            <dt>tracks</dt>
            <dd>{[...new Set(clips.map((c) => trackName(project, c.track)))].join(' · ')}</dd>
          </div>
          <div>
            <dt>start</dt>
            <dd>{tc(first.at)}</dd>
          </div>
          <div>
            <dt>length</dt>
            <dd>{tc(end - first.at)}</dd>
          </div>
          {clips.length <= 2 && one && one.kind !== 'image' && (
            <div>
              <dt>from the file</dt>
              <dd>
                {tc(first.in)} → {tc(first.out)}
              </dd>
            </div>
          )}
          {info?.video && (
            <div>
              <dt>picture</dt>
              <dd>
                {resolutionName(info.video.width, info.video.height)}
                {one?.kind !== 'image' && ` · ${Math.round(info.video.frameRate)} fps`}
                {info.video.codec && ` · ${info.video.codec.toUpperCase()}`}
              </dd>
            </div>
          )}
          {info?.audio && (
            <div>
              <dt>sound</dt>
              <dd>
                {info.audio.codec?.toUpperCase() ?? 'audio'} · {Math.round(info.audio.sampleRate / 1000)} kHz
              </dd>
            </div>
          )}
          {one && (
            <div>
              <dt>file</dt>
              <dd>{fileSize(one.file.size)}</dd>
            </div>
          )}
        </dl>

        {picture && <FrameFields key={picture.id} clip={picture} size={size} onChange={onTransform} />}

        {timed.length > 0 && (
          <div className="ed-volume">
            <span>
              speed <b>{speed === null ? 'mixed' : `${speed}x`}</b>
            </span>
            <div className="ed-speeds" role="radiogroup" aria-label="Speed">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={speed === s}
                  className={speed === s ? 'is-on' : ''}
                  onClick={() => onSpeed(new Set(timed.map((c) => c.id)), s)}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        )}

        {audio.length > 0 && (
          <label className="ed-volume">
            <span>
              volume <b>{Math.round(volume * 100)}%</b>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={Math.round(volume * 100)}
              onChange={(e) => onVolume(audioIds, Number(e.target.value) / 100, false)}
              onPointerUp={(e) => onVolume(audioIds, Number((e.target as HTMLInputElement).value) / 100, true)}
              onKeyUp={(e) => onVolume(audioIds, Number((e.target as HTMLInputElement).value) / 100, true)}
            />
          </label>
        )}

        <div className="ed-props-actions">
          {linked && (
            <button type="button" className="btn btn-small" onClick={() => onUnlink(selection)} data-tip="move and cut the picture and the sound separately">
              <LinkIcon broken /> Unlink sound
            </button>
          )}
          <button type="button" className="btn btn-small btn-danger" onClick={onDelete}>
            <TrashIcon /> Delete
          </button>
        </div>
      </div>
    </section>
  )
}

/** Position and size of a picture in the frame: x and y in pixels from the centre, scale in % of the fitted size. */
function FrameFields({ clip, size, onChange }: { clip: PClip; size: { width: number; height: number }; onChange: Props['onTransform'] }) {
  const fit = clip.fit ?? IDENTITY
  const set = (patch: Partial<Transform>, final: boolean) => onChange(clip.id, { ...fit, ...patch }, final)
  const num = (value: string, fallback: number) => {
    const n = Number(value)
    return Number.isFinite(n) ? n : fallback
  }
  const scale = Math.round(fit.scale * 100)
  return (
    <div className="ed-frame-fields">
      <div className="ed-frame-head">
        <span>position &amp; size</span>
        <button type="button" className="btn btn-small btn-quiet" onClick={() => onChange(clip.id, IDENTITY, true)} disabled={isIdentity(clip.fit)} data-tip="fit the frame, centred">
          Reset
        </button>
      </div>
      <div className="ed-frame-xy">
        <label>
          <span>x</span>
          <input type="number" step={1} value={Math.round(fit.x * size.width)} onChange={(e) => set({ x: num(e.target.value, 0) / size.width }, true)} />
        </label>
        <label>
          <span>y</span>
          <input type="number" step={1} value={Math.round(fit.y * size.height)} onChange={(e) => set({ y: num(e.target.value, 0) / size.height }, true)} />
        </label>
        <label>
          <span>%</span>
          <input
            type="number"
            step={1}
            min={MIN_SCALE * 100}
            max={MAX_SCALE * 100}
            value={scale}
            onChange={(e) => set({ scale: Math.min(MAX_SCALE, Math.max(MIN_SCALE, num(e.target.value, 100) / 100)) }, true)}
          />
        </label>
      </div>
      <input
        type="range"
        min={5}
        max={400}
        step={1}
        value={Math.min(400, scale)}
        aria-label="Scale"
        onChange={(e) => set({ scale: Number(e.target.value) / 100 }, false)}
        onPointerUp={(e) => set({ scale: Number((e.target as HTMLInputElement).value) / 100 }, true)}
        onKeyUp={(e) => set({ scale: Number((e.target as HTMLInputElement).value) / 100 }, true)}
      />
    </div>
  )
}
