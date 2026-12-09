import { type Clip, clipLength, clipOffset, totalLength } from '../../core/edit'
import type { MediaData } from '../../core/media'
import type { Selection } from '../../core/store'
import { timecodeFrames } from '../format'

interface Props {
  file: File
  media: MediaData
  clips: readonly Clip[]
  selection: Selection
}

/** The right panel of the advanced editor: what is selected, or the sequence when nothing is. */
export function Inspector({ file, media, clips, selection }: Props) {
  const { video, audio } = media.info
  const fps = video?.frameRate || 30
  const tc = (t: number) => timecodeFrames(t, fps)

  let title = 'sequence'
  let rows: [string, string][]
  const index = selection?.kind === 'clip' ? clips.findIndex((c) => c.id === selection.id) : -1
  if (selection?.kind === 'clip' && index >= 0) {
    const clip = clips[index]
    const at = clipOffset(clips, index)
    title = `clip ${index + 1} / ${clips.length}`
    rows = [
      ['source', file.name],
      ['source in', tc(clip.start)],
      ['source out', tc(clip.end)],
      ['duration', tc(clipLength(clip))],
      ['starts at', tc(at)],
      ['ends at', tc(at + clipLength(clip))],
    ]
  } else if (selection?.kind === 'range') {
    const a = Math.min(selection.a, selection.b)
    const b = Math.max(selection.a, selection.b)
    title = 'selection'
    rows = [
      ['in', tc(a)],
      ['out', tc(b)],
      ['duration', tc(b - a)],
    ]
  } else {
    rows = [
      ['duration', tc(totalLength(clips))],
      ['clips', String(clips.length)],
    ]
    if (video) {
      rows.push(['frame size', `${video.width} × ${video.height}`], ['frame rate', `${trim(fps)} fps`], ['video', (video.codec ?? 'unknown').toUpperCase() + (video.hdr ? ' · HDR' : '')])
    }
    if (audio) {
      rows.push(['audio', `${(audio.codec ?? 'unknown').toUpperCase()} · ${trim(audio.sampleRate / 1000)} kHz · ${channelName(audio.channels)}`])
    }
  }

  return (
    <aside className="panel panel-inspector" aria-label="Inspector">
      <h2 className="panel-title">{title}</h2>
      <dl className="facts">
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd title={value}>{value}</dd>
          </div>
        ))}
      </dl>
    </aside>
  )
}

const trim = (n: number) => String(Math.round(n * 100) / 100)

function channelName(channels: number): string {
  if (channels === 1) return 'mono'
  if (channels === 2) return 'stereo'
  return `${channels} ch`
}
