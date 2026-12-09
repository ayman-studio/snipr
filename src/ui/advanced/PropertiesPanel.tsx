import { clipLen, type PClip, type Project, trackName, trackOf } from '../../core/project'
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
  onUnlink: (ids: ReadonlySet<number>) => void
  onDelete: () => void
}

/** What is selected on the timeline, and the few settings it has. */
export function PropertiesPanel({ project, sources, selection, fps, size, onVolume, onUnlink, onDelete }: Props) {
  const clips = project.clips.filter((c) => selection.has(c.id))
  const tc = (t: number) => timecodeFrames(t, fps)

  if (clips.length === 0) {
    return (
      <section className="adv-panel adv-props" aria-label="Properties">
        <div className="adv-empty">
          <EmptyIcon />
          <strong>It’s empty here</strong>
          <span>Click a clip on the timeline to see its properties.</span>
        </div>
        <dl className="adv-facts is-sequence">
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

  return (
    <section className="adv-panel adv-props" aria-label="Properties">
      <header className="adv-panel-head">
        <h2>{clips.length > 2 || (clips.length === 2 && !linked) ? `${clips.length} clips` : 'clip'}</h2>
      </header>
      <div className="adv-props-body">
        {one && <p className="adv-props-name">{one.file.name}</p>}
        <dl className="adv-facts">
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

        {audio.length > 0 && (
          <label className="adv-volume">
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

        <div className="adv-props-actions">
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
