import { useCallback, useEffect, useRef, useState } from 'react'
import { MediaData } from './core/media'
import { analyze } from './media/client'
import { DropScreen } from './ui/DropScreen'
import { Editor } from './ui/Editor'
import { THUMB_HEIGHT_PX } from './ui/Timeline'

type Phase =
  | { kind: 'empty'; error?: string }
  | { kind: 'loading'; file: File }
  | { kind: 'editing'; file: File; url: string; media: MediaData }

export function App() {
  const [phase, setPhase] = useState<Phase>({ kind: 'empty' })
  const stopAnalysis = useRef<(() => void) | null>(null)
  const current = useRef(phase)
  useEffect(() => {
    current.current = phase
  }, [phase])

  const open = useCallback((file: File) => {
    stopAnalysis.current?.()
    const prev = current.current
    if (prev.kind === 'editing') {
      // Released once the editor has unmounted.
      setTimeout(() => {
        URL.revokeObjectURL(prev.url)
        prev.media.dispose()
      }, 1000)
    }
    setPhase({ kind: 'loading', file })
    let media: MediaData | null = null
    stopAnalysis.current = analyze(file, THUMB_HEIGHT_PX, (e) => {
      switch (e.type) {
        case 'info':
          media = new MediaData(e.info)
          setPhase({ kind: 'editing', file, url: URL.createObjectURL(file), media })
          break
        case 'keyframes':
          if (media) {
            media.keyframes = e.times
            media.changed()
          }
          break
        case 'thumb':
          if (media) {
            media.addThumb({ time: e.time, bitmap: e.bitmap })
            media.changed()
          } else e.bitmap.close()
          break
        case 'waveform':
          if (media) {
            media.peaks = e.peaks
            media.peakRate = e.rate
            media.changed()
          }
          break
        case 'error':
          // Before the editor opened, the file itself could not be read.
          if (!media) setPhase({ kind: 'empty', error: readError(e.message) })
          else console.warn('[snipr] analysis:', e.message)
          break
      }
    })
  }, [])

  // A video can be dropped anywhere on the page, at any time.
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault()
        document.body.classList.add('is-dragging')
      }
    }
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) document.body.classList.remove('is-dragging')
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      document.body.classList.remove('is-dragging')
      const file = [...(e.dataTransfer?.files ?? [])].find(isVideoFile)
      if (file) open(file)
      else if (e.dataTransfer?.files.length) setPhase({ kind: 'empty', error: 'That file is not a video. Drop an MP4, MOV or WebM file.' })
    }
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [open])

  if (phase.kind === 'editing') {
    return <Editor key={phase.url} file={phase.file} url={phase.url} media={phase.media} onOpen={open} />
  }
  return <DropScreen loading={phase.kind === 'loading'} error={phase.kind === 'empty' ? phase.error : undefined} onOpen={open} />
}

function isVideoFile(f: File): boolean {
  return f.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name)
}

function readError(message: string): string {
  if (message === 'no-video') return 'This file has no video track. Drop a video file.'
  return 'Snipr can’t read this file. Try an MP4, MOV or WebM video.'
}
