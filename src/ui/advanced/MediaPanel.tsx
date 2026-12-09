import { useEffect, useRef } from 'react'
import type { MediaData } from '../../core/media'
import { fileSize, resolutionName, timecodeFrames } from '../format'

/** The media bin of the advanced editor: the files of the project. */
export function MediaPanel({ file, media }: { file: File; media: MediaData }) {
  const thumb = useRef<HTMLCanvasElement>(null)
  const video = media.info.video

  // The poster is the first thumbnail the analysis worker sends.
  useEffect(() => {
    let drawn = false
    const draw = () => {
      const first = media.thumbs[0]
      const canvas = thumb.current
      if (drawn || !first || !canvas) return
      drawn = true
      canvas.width = first.bitmap.width
      canvas.height = first.bitmap.height
      canvas.getContext('2d')?.drawImage(first.bitmap, 0, 0)
    }
    draw()
    return media.subscribe(draw)
  }, [media])

  const facts = [video && resolutionName(video.width, video.height), video?.codec?.toUpperCase(), fileSize(file.size)].filter(Boolean)

  return (
    <aside className="panel panel-media" aria-label="Media">
      <h2 className="panel-title">media</h2>
      <ul className="media-list">
        <li className="media-item">
          <span className="media-thumb" style={video ? { aspectRatio: `${video.width} / ${video.height}` } : undefined}>
            <canvas ref={thumb} />
            <i>{timecodeFrames(media.info.duration, video?.frameRate ?? 30)}</i>
          </span>
          <span className="media-name" title={file.name}>
            {file.name}
          </span>
          <span className="media-facts">{facts.join(' · ')}</span>
        </li>
      </ul>
    </aside>
  )
}
