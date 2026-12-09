// Reads the dropped file off the main thread: metadata, keyframe positions, timeline thumbnails and
// audio waveform. The file is read in slices (BlobSource), never loaded whole in memory.

import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  CanvasSink,
  EncodedPacketSink,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny'
import { outputFormatFor } from './formats'
import type { AnalyzeEvent, AnalyzeRequest, MediaInfo } from './protocol'

const post = (e: AnalyzeEvent, transfer: Transferable[] = []) => self.postMessage(e, { transfer })

/** Waveform resolution: peaks per second of source. */
const WAVE_RATE = 100

self.onmessage = async (ev: MessageEvent<AnalyzeRequest>) => {
  if (ev.data.type !== 'analyze') return
  const { file, thumbHeight, allowAudioOnly } = ev.data
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const format = await input.getFormat()
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (!video && !(allowAudioOnly && audio)) throw new Error('no-video')
    const duration = await input.computeDuration([...(video ? [video] : []), ...(audio ? [audio] : [])])

    const fr = video ? await video.computeFrameRateMetrics().catch(() => null) : null
    const info: MediaInfo = {
      duration,
      mimeType: await input.getMimeType().catch(() => file.type || 'video/mp4'),
      container: format.name,
      extension: outputFormatFor(format).fileExtension,
      video: video
        ? {
            codec: await video.getCodec(),
            width: await video.getDisplayWidth(),
            height: await video.getDisplayHeight(),
            rotation: await video.getRotation(),
            frameRate: fr?.bestGuessFrameRate || 30,
            hdr: await video.hasHighDynamicRange().catch(() => false),
            canDecode: await video.canDecode().catch(() => false),
          }
        : null,
      audio: audio
        ? {
            codec: await audio.getCodec(),
            sampleRate: await audio.getSampleRate(),
            channels: await audio.getNumberOfChannels(),
            canDecode: await audio.canDecode().catch(() => false),
          }
        : null,
    }
    post({ type: 'info', info })

    const keyframes = video ? await readKeyframes(video) : new Float64Array(0)
    post({ type: 'keyframes', times: keyframes }, [keyframes.buffer])

    await Promise.all([
      info.audio?.canDecode && audio ? readWaveform(audio, duration) : null,
      info.video?.canDecode && video ? readThumbnails(video, duration, keyframes, thumbHeight) : null,
    ])
  } catch (err) {
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  } finally {
    input.dispose()
  }
}

/** Timestamps of every keyframe. For MP4/MOV this only reads the index, not the media data. */
async function readKeyframes(track: InputVideoTrack): Promise<Float64Array> {
  const sink = new EncodedPacketSink(track)
  const times: number[] = []
  let packet = await sink.getFirstKeyPacket({ metadataOnly: true })
  while (packet) {
    times.push(packet.timestamp)
    packet = await sink.getNextKeyPacket(packet, { metadataOnly: true })
  }
  times.sort((a, b) => a - b)
  return Float64Array.from(times)
}

/**
 * Thumbnails taken on keyframes only: decoding a keyframe needs no other frame, so this stays fast
 * even on 4K HEVC. Sent one by one so the timeline fills in progressively.
 */
async function readThumbnails(track: InputVideoTrack, duration: number, keyframes: Float64Array, height: number) {
  const count = Math.min(240, Math.max(12, Math.ceil(duration / 1.5)))
  const wanted = new Set<number>()
  for (let i = 0; i < count; i++) {
    const t = (i / count) * duration
    wanted.add(nearestBefore(keyframes, t))
  }
  const times = [...wanted].sort((a, b) => a - b)
  const sink = new CanvasSink(track, { height, fit: 'cover', poolSize: 2 })
  for await (const wrapped of sink.canvasesAtTimestamps(times)) {
    if (!wrapped) continue
    const bitmap = await createImageBitmap(wrapped.canvas)
    post({ type: 'thumb', time: wrapped.timestamp, bitmap }, [bitmap])
  }
}

function nearestBefore(sorted: Float64Array, t: number): number {
  if (sorted.length === 0) return t
  let lo = 0
  let hi = sorted.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (sorted[mid] <= t) lo = mid
    else hi = mid - 1
  }
  return sorted[lo]
}

/** Peak amplitude per 1/100 s, all channels mixed, posted in batches. */
async function readWaveform(track: InputAudioTrack, duration: number) {
  const peaks = new Float32Array(Math.ceil(duration * WAVE_RATE) + 1)
  const sink = new AudioSampleSink(track)
  let scratch = new Float32Array(0)
  let lastPost = performance.now()
  for await (const sample of sink.samples()) {
    const frames = sample.numberOfFrames
    if (scratch.length < frames) scratch = new Float32Array(frames)
    const perBucket = sample.sampleRate / WAVE_RATE
    for (let ch = 0; ch < sample.numberOfChannels; ch++) {
      sample.copyTo(scratch, { planeIndex: ch, format: 'f32-planar' })
      const base = sample.timestamp * WAVE_RATE
      for (let i = 0; i < frames; i++) {
        const b = Math.floor(base + i / perBucket)
        if (b < 0 || b >= peaks.length) continue
        const v = Math.abs(scratch[i])
        if (v > peaks[b]) peaks[b] = v
      }
    }
    sample.close()
    if (performance.now() - lastPost > 250) {
      lastPost = performance.now()
      post({ type: 'waveform', peaks: peaks.slice(), rate: WAVE_RATE, done: false })
    }
  }
  post({ type: 'waveform', peaks, rate: WAVE_RATE, done: true }, [peaks.buffer])
}
