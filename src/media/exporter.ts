// Writes the edited video. Independent of the DOM so it runs in a worker (and in Node for tests).
//
// Two modes:
// - 'copy' (default): no re-encoding. Packets are copied as they are, so the export is near instant
//   and lossless. A video can only start on a keyframe, so each clip start moves back to the keyframe
//   just before it (iPhone footage has one about every second).
// - 'exact': video frames are decoded and re-encoded so cuts land on the exact frame. Slower and
//   needs a WebCodecs encoder. Audio is still copied, since audio packets are ~20 ms and cut precisely.

import {
  ALL_FORMATS,
  BlobSource,
  type EncodedPacket,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  type InputAudioTrack,
  type InputVideoTrack,
  Output,
  QUALITY_HIGH,
  type Target,
  type VideoCodec,
  VideoSampleSink,
  VideoSampleSource,
  canEncodeVideo,
} from 'mediabunny'
import { outputFormatFor } from './formats'
import { mergeContiguous } from './plan'
import type { ExportMode } from './protocol'

export interface ExportOptions {
  source: Blob
  ranges: [number, number][]
  mode: ExportMode
  target: Target
  onProgress?: (value: number) => void
  signal?: { canceled: boolean }
}

export interface ExportResult {
  extension: string
  mimeType: string
}

/** A piece of the output: which source range is written, and where it lands in the output. */
interface Segment {
  sourceStart: number
  sourceEnd: number
  outputStart: number
}

export async function exportEdit(opts: ExportOptions): Promise<ExportResult> {
  const input = new Input({ source: new BlobSource(opts.source), formats: ALL_FORMATS })
  try {
    const format = outputFormatFor(await input.getFormat())
    const video = await input.getPrimaryVideoTrack()
    const audio = await input.getPrimaryAudioTrack()
    if (!video) throw new Error('This file has no video track.')
    const output = new Output({ format, target: opts.target })

    const ranges = mergeContiguous(opts.ranges)
    const total = ranges.reduce((s, [a, b]) => s + (b - a), 0) || 1
    const report = (done: number) => opts.onProgress?.(Math.min(1, done / total))
    const checkCanceled = () => {
      if (opts.signal?.canceled) throw new DOMException('Export canceled', 'AbortError')
    }

    const rotation = await video.getRotation()
    const videoCodec = await video.getCodec()
    if (!videoCodec) throw new Error('Unknown video codec.')

    let writeVideo: (onSegment: (seg: Segment) => void) => Promise<void>

    if (opts.mode === 'copy') {
      const source = new EncodedVideoPacketSource(videoCodec)
      output.addVideoTrack(source, { rotation })
      writeVideo = (onSegment) => copyVideo(video, source, ranges, onSegment, report, checkCanceled)
    } else {
      const codec = await pickEncoder(videoCodec, format.getSupportedCodecs() as string[], video)
      if (!codec) throw new Error('This browser cannot encode video. Use the fast export instead.')
      const bitrate = (await video.getAverageBitrate().catch(() => null)) ?? QUALITY_HIGH
      const source = new VideoSampleSource({ codec, bitrate, keyFrameInterval: 1 })
      output.addVideoTrack(source, { rotation })
      writeVideo = (onSegment) => encodeVideo(video, source, ranges, onSegment, report, checkCanceled)
    }

    let audioSource: EncodedAudioPacketSource | null = null
    const audioCodec = audio ? await audio.getCodec() : null
    if (audio && audioCodec && (format.getSupportedCodecs() as string[]).includes(audioCodec)) {
      audioSource = new EncodedAudioPacketSource(audioCodec)
      output.addAudioTrack(audioSource)
    }

    await output.start()

    // Video decides where each segment really starts and ends; audio follows it to stay in sync.
    const segments: Segment[] = []
    await writeVideo((seg) => segments.push(seg))
    if (audio && audioSource) await copyAudio(audio, audioSource, segments, checkCanceled)

    await output.finalize()
    opts.onProgress?.(1)
    return { extension: format.fileExtension, mimeType: format.mimeType }
  } finally {
    input.dispose()
  }
}

async function copyVideo(
  track: InputVideoTrack,
  source: EncodedVideoPacketSource,
  ranges: [number, number][],
  onSegment: (seg: Segment) => void,
  report: (done: number) => void,
  checkCanceled: () => void,
) {
  const sink = new EncodedPacketSink(track)
  const decoderConfig = await track.getDecoderConfig()
  if (!decoderConfig) throw new Error('Cannot read the video codec configuration.')
  let first = true
  let outputTime = 0
  let doneBefore = 0

  for (const [start, end] of ranges) {
    checkCanceled()
    // Ranges are expected to start on keyframes already (see planCopy); this finds that keyframe.
    const key =
      (await sink.getKeyPacket(start + 1e-4, { verifyKeyPackets: true })) ??
      (await sink.getFirstKeyPacket({ verifyKeyPackets: true }))
    if (!key) throw new Error('No keyframe found.')
    const segStart = key.timestamp
    let segEnd = segStart

    const write = async (p: EncodedPacket) => {
      if (p.timestamp < segStart - 1e-6) return // Leading frame of an open GOP: not decodable alone.
      await source.add(p.clone({ timestamp: outputTime + (p.timestamp - segStart) }), first ? { decoderConfig } : undefined)
      first = false
      segEnd = Math.max(segEnd, p.timestamp + p.duration)
    }

    // Stream packets in decode order, holding back one GOP at a time (a second or so of video), so a
    // long clip never sits in memory. A GOP that ends before `end` is written whole.
    let gop: EncodedPacket[] = []
    let count = 0
    for await (const p of sink.packets(key)) {
      if (p.type === 'key' && count > 0) {
        if (p.timestamp >= end - 1e-6) break
        for (const q of gop) await write(q)
        gop = []
      }
      gop.push(p)
      if (++count % 30 === 0) {
        checkCanceled()
        report(doneBefore + Math.max(0, Math.min(p.timestamp, end) - start))
      }
    }

    // Last GOP: keep the longest decode-order prefix that (1) only shows frames before `end` and
    // (2) is closed: no frame left out is shown before a frame kept. With B-frames this guarantees
    // every kept frame has its references and the segment has no hole.
    let keep = 0
    let maxPts = -Infinity
    const suffixMin = new Float64Array(gop.length + 1).fill(Infinity)
    for (let i = gop.length - 1; i >= 0; i--) suffixMin[i] = Math.min(suffixMin[i + 1], gop[i].timestamp)
    for (let i = 0; i < gop.length; i++) {
      if (gop[i].timestamp >= end - 1e-6) break
      maxPts = Math.max(maxPts, gop[i].timestamp)
      if (maxPts < suffixMin[i + 1]) keep = i + 1
    }
    if (keep === 0 && segEnd === segStart) keep = 1 // A clip shorter than one frame still gets its keyframe.
    for (let i = 0; i < keep; i++) await write(gop[i])

    onSegment({ sourceStart: segStart, sourceEnd: segEnd, outputStart: outputTime })
    outputTime += segEnd - segStart
    doneBefore += end - start
    report(doneBefore)
  }
}

async function encodeVideo(
  track: InputVideoTrack,
  source: VideoSampleSource,
  ranges: [number, number][],
  onSegment: (seg: Segment) => void,
  report: (done: number) => void,
  checkCanceled: () => void,
) {
  const sink = new VideoSampleSink(track)
  let outputTime = 0
  let doneBefore = 0
  let lastTs = -Infinity
  for (const [start, end] of ranges) {
    for await (const sample of sink.samples(start, end)) {
      try {
        checkCanceled()
        // A frame belongs to the clip when most of its display time falls inside it.
        const mid = sample.timestamp + sample.duration / 2
        if (mid < start || mid >= end) continue
        const local = Math.max(0, sample.timestamp - start)
        const ts = outputTime + local
        if (ts <= lastTs + 1e-4) continue
        sample.setTimestamp(ts)
        sample.setDuration(Math.min(sample.duration, end - start - local))
        await source.add(sample)
        lastTs = ts
        report(doneBefore + local)
      } finally {
        sample.close()
      }
    }
    onSegment({ sourceStart: start, sourceEnd: end, outputStart: outputTime })
    outputTime += end - start
    doneBefore += end - start
  }
}

async function copyAudio(
  track: InputAudioTrack,
  source: EncodedAudioPacketSource,
  segments: Segment[],
  checkCanceled: () => void,
) {
  const sink = new EncodedPacketSink(track)
  const decoderConfig = await track.getDecoderConfig()
  if (!decoderConfig) return
  let first = true
  let lastEnd = 0
  for (const seg of segments) {
    checkCanceled()
    const startPacket = (await sink.getPacket(seg.sourceStart)) ?? (await sink.getFirstPacket())
    if (!startPacket) return
    const segOutEnd = seg.outputStart + (seg.sourceEnd - seg.sourceStart)
    for await (const p of sink.packets(startPacket)) {
      const mid = p.timestamp + p.duration / 2
      if (mid > seg.sourceEnd) break
      if (mid < seg.sourceStart) continue
      // Packets are ~20 ms: at a cut, the one straddling it goes to the side holding most of it.
      // Timestamps must never go backwards, so an overlap of a fraction of a packet is pushed forward.
      const ts = Math.max(seg.outputStart + (p.timestamp - seg.sourceStart), lastEnd)
      if (ts >= segOutEnd) break
      await source.add(p.clone({ timestamp: ts }), first ? { decoderConfig } : undefined)
      first = false
      lastEnd = ts + p.duration
    }
  }
}

/** Keeps the source codec when the browser can encode it, otherwise the first one that works. */
async function pickEncoder(sourceCodec: VideoCodec, supported: string[], track: InputVideoTrack): Promise<VideoCodec | null> {
  const width = await track.getCodedWidth()
  const height = await track.getCodedHeight()
  const order: VideoCodec[] = [sourceCodec, 'hevc', 'avc', 'vp9', 'av1', 'vp8']
  for (const codec of order) {
    if (!supported.includes(codec)) continue
    if (await canEncodeVideo(codec, { width, height }).catch(() => false)) return codec
  }
  return null
}
