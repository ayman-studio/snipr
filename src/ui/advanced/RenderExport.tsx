import { useRef, useState } from 'react'
import { audioTracks, clipsOn, type Project, projectDuration, videoTracks } from '../../core/project'
import type { Source } from '../../core/sources'
import { countCut } from '../../core/stats'
import { download, type ExportJob, exportName, startRender } from '../../media/client'
import type { RenderRequest } from '../../media/protocol'

interface Props {
  project: Project
  sources: readonly Source[]
  name: string
  size: { width: number; height: number }
  fps: number
  onBusyChange: (busy: boolean) => void
  onMessage: (text: string) => void
}

const canEncode = typeof VideoEncoder !== 'undefined'

/** Builds what the render worker needs: only what is seen and heard, the top video track first. */
function renderRequest(p: Project, sources: readonly Source[], size: { width: number; height: number }, fps: number): Omit<RenderRequest, 'type'> {
  const video: RenderRequest['video'] = []
  videoTracks(p).forEach((t, layer) => {
    if (t.off) return
    for (const c of clipsOn(p, t.id)) video.push({ source: c.source, at: c.at, in: c.in, out: c.out, layer })
  })
  const audio: RenderRequest['audio'] = []
  for (const t of audioTracks(p)) {
    if (t.off) continue
    for (const c of clipsOn(p, t.id)) audio.push({ source: c.source, at: c.at, in: c.in, out: c.out, volume: c.volume })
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
  }
}

/** Export of an edit that mixes files or tracks: everything is rendered again into an MP4. */
export function RenderExport({ project, sources, name, size, fps, onBusyChange, onMessage }: Props) {
  const [progress, setProgress] = useState<number | null>(null)
  const job = useRef<ExportJob | null>(null)

  const run = async () => {
    setProgress(0)
    onBusyChange(true)
    const j = startRender(renderRequest(project, sources, size, fps), setProgress)
    job.current = j
    try {
      const { blob, extension } = await j.done
      const file = exportName(name, extension)
      download(blob, file)
      countCut()
      onMessage(`Downloaded “${file}”.`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      onMessage(/cancel/i.test(msg) ? 'Export canceled.' : `Export failed: ${msg}`)
    } finally {
      job.current = null
      setProgress(null)
      onBusyChange(false)
    }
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

  return (
    <button
      type="button"
      className="btn btn-primary"
      onClick={run}
      disabled={!canEncode || project.clips.length === 0}
      title={canEncode ? `MP4, ${size.width}×${size.height}, ${Math.round(fps)} fps. Several files are mixed, so the video is rendered again.` : 'This browser can’t render video. Try Chrome, Edge or Safari.'}
    >
      Export
    </button>
  )
}
