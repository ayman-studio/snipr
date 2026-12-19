// Writes an edited sound: a file with no picture (or the sound of a video, alone). Like the video export,
// it is independent of the DOM and runs in a worker.
//
// Two ways, as for video:
// - 'copy': the encoded packets are copied as they are. Instant and lossless, but a cut can only fall
//   between two packets (about 0.02 s each).
// - 'exact': the sound is decoded, cut to the sample and encoded again. Lossless sound (WAV, FLAC) stays
//   lossless that way, so it is always exported like this. A few milliseconds of fade on each side of a
//   cut keep it from clicking.
// A sound can also be written in another format (MP3, WAV, M4A): that is always the exact way.

import {
  ALL_FORMATS,
  type AudioCodec,
  type AudioEncodingConfig,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  canEncodeAudio,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  Input,
  type InputAudioTrack,
  type InputFormat,
  Output,
  Quality,
  type Target,
} from 'mediabunny'
import { canEncodeLike, isPcm, MP3_RATES } from './audioCodecs'
import type { ExportResult } from './exporter'
import { type AudioOutput, audioOutputFor, m4aOutput, mp3Output, wavOutput } from './formats'
import { mergeContiguous } from './plan'
import type { AudioExportSettings, ExportMode } from './protocol'

export interface AudioExportOptions {
  source: Blob
  ranges: [number, number][]
  mode: ExportMode
  settings: AudioExportSettings
  target: Target
  onProgress?: (value: number) => void
  signal?: { canceled: boolean }
}

/** Length of the fade on each side of a cut, in seconds: too short to hear, long enough not to click. */
const CUT_FADE = 0.003

/** Bits per second of a chosen format, by quality. */
const MP3_QUALITY = { low: 128_000, medium: 192_000, high: 320_000 }
const AAC_QUALITY = { low: 96_000, medium: 160_000, high: 256_000 }
/** The bitrates an MP3 can have (MPEG-1 Layer III). */
const MP3_BITRATES = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320].map((k) => k * 1000)

/** How the file is written: its container, and either the packets as they are or a new encoding. */
interface Plan {
  out: AudioOutput
  /** None: the packets are copied. */
  encoding: AudioEncodingConfig | null
  /**
   * For FLAC: the bits per sample of the original. Browsers decode to decimal numbers; they are turned back
   * into the whole numbers they came from here, exactly, so the new file holds the very same samples.
   */
  bits?: number
}

export async function exportAudio(opts: AudioExportOptions): Promise<ExportResult> {
  const input = new Input({ source: new BlobSource(opts.source), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new Error('This file has no sound.')
    const codec = await track.getCodec()
    if (!codec) throw new Error('Unknown audio codec.')
    const plan = await planOutput(await input.getFormat(), track, codec, opts.mode, opts.settings)
    const output = new Output({ format: plan.out.format, target: opts.target })
    // Title, artist, cover: a song keeps its tags.
    try {
      output.setMetadataTags(await input.getMetadataTags())
    } catch {
      // Tags this container can't hold: the sound matters more.
    }

    const ranges = mergeContiguous(opts.ranges)
    const total = ranges.reduce((s, [a, b]) => s + (b - a), 0) || 1
    const report = (done: number) => opts.onProgress?.(Math.min(1, done / total))
    const checkCanceled = () => {
      if (opts.signal?.canceled) throw new DOMException('Export canceled', 'AbortError')
    }

    if (plan.encoding) {
      const source = new AudioSampleSource(plan.encoding)
      output.addAudioTrack(source)
      await output.start()
      await encodeRanges(track, source, ranges, await track.computeDuration(), plan.bits ?? null, report, checkCanceled)
    } else {
      const source = new EncodedAudioPacketSource(codec)
      output.addAudioTrack(source)
      await output.start()
      await copyRanges(track, source, ranges, report, checkCanceled)
    }

    await output.finalize()
    opts.onProgress?.(1)
    return { extension: plan.out.extension, mimeType: plan.out.mimeType }
  } finally {
    input.dispose()
  }
}

async function planOutput(format: InputFormat, track: InputAudioTrack, codec: AudioCodec, mode: ExportMode, settings: AudioExportSettings): Promise<Plan> {
  const sampleRate = await track.getSampleRate()
  const channels = await track.getNumberOfChannels()
  const supports = (out: AudioOutput, c: AudioCodec) => (out.format.getSupportedCodecs() as string[]).includes(c)

  if (settings.format === 'mp3') {
    await bringEncoder('mp3')
    return {
      out: mp3Output(),
      encoding: {
        codec: 'mp3',
        quality: new Quality({ bitrate: MP3_QUALITY[settings.quality] }),
        // An MP3 has two channels at most, and only some sample rates.
        transform: { ...(channels > 2 ? { numberOfChannels: 2 } : {}), ...(MP3_RATES.includes(sampleRate) ? {} : { sampleRate: sampleRate % 11025 === 0 ? 44100 : 48000 }) },
      },
    }
  }
  if (settings.format === 'wav') return { out: wavOutput(), encoding: { codec: 'pcm-s16' } }
  if (settings.format === 'm4a') {
    if (!(await canEncodeAudio('aac', { sampleRate, numberOfChannels: channels }).catch(() => false))) {
      throw new Error('This browser can’t write M4A. Export as MP3 or WAV instead.')
    }
    return { out: m4aOutput(), encoding: { codec: 'aac', quality: new Quality({ bitrate: AAC_QUALITY[settings.quality] }) } }
  }

  // Like the original.
  const out = audioOutputFor(format)
  if (isPcm(codec)) {
    // Uncompressed: writing it again loses nothing, and the cut is exact.
    if (supports(out, codec)) return { out, encoding: { codec } }
    return { out: wavOutput(), encoding: { codec: supports(wavOutput(), codec) ? codec : 'pcm-s24' } }
  }
  if (codec === 'flac') {
    // FLAC frames are numbered, so they can't be copied around: written again, still lossless. If that can't
    // be done here, a WAV is written instead, lossless too.
    if (supports(out, codec) && (await canEncodeLike(codec, sampleRate, channels)) && (await bringEncoder('flac'))) {
      return { out, encoding: { codec }, bits: flacBitDepth(await track.getDecoderConfig()) ?? 24 }
    }
    return { out: wavOutput(), encoding: { codec: 'pcm-s24' } }
  }
  if (!supports(out, codec)) throw new Error(`Snipr can’t write ${codec.toUpperCase()} sound in this kind of file. Export as MP3 or WAV instead.`)
  if (mode === 'copy') return { out, encoding: null }
  if (!(await canEncodeLike(codec, sampleRate, channels))) {
    throw new Error(`This browser can’t write ${codec.toUpperCase()} sound again. Use the fast export, or export as MP3 or WAV.`)
  }
  if (codec === 'mp3') await bringEncoder('mp3')
  // As many bits per second as the original, so the file stays about as big and as good.
  const stats = await track.computePacketStats(200).catch(() => null)
  const measured = stats && Number.isFinite(stats.averageBitrate) && stats.averageBitrate > 0 ? stats.averageBitrate : 0
  const bitrate = !measured ? (codec === 'mp3' ? 192_000 : 160_000) : codec === 'mp3' ? (MP3_BITRATES.find((b) => b >= measured * 0.97) ?? 320_000) : Math.round(measured)
  return { out, encoding: { codec, quality: new Quality({ bitrate }) } }
}

/**
 * The samples as the whole numbers the FLAC encoder writes: on 16 bits when the original has 16 or fewer, on
 * 32 bits otherwise (it keeps the top 24). Browsers decode FLAC to 32-bit or to decimal numbers; going back is
 * a shift or a multiplication by a power of two, both exact, so the new file holds the very same samples.
 */
function wholeNumbers(sample: AudioSample, bits: number): AudioSample {
  const short = bits <= 16
  const kind = sample.format.replace('-planar', '')
  if (kind === (short ? 's16' : 's32') || kind === 'u8') return sample.clone()
  const count = sample.numberOfFrames * sample.numberOfChannels
  const data = short ? new Int16Array(count) : new Int32Array(count)
  if (kind === 'f32') {
    const decimal = new Float32Array(count)
    sample.copyTo(decimal, { planeIndex: 0, format: 'f32' })
    const scale = short ? 0x8000 : 0x80000000
    for (let i = 0; i < count; i++) data[i] = Math.max(-scale, Math.min(scale - 1, Math.round(decimal[i] * scale)))
  } else if (kind === 's32') {
    const wide = new Int32Array(count)
    sample.copyTo(wide, { planeIndex: 0, format: 's32' })
    for (let i = 0; i < count; i++) data[i] = wide[i] >> 16
  } else {
    const narrow = new Int16Array(count)
    sample.copyTo(narrow, { planeIndex: 0, format: 's16' })
    for (let i = 0; i < count; i++) data[i] = narrow[i] << 16
  }
  return new AudioSample({ data, format: short ? 's16' : 's32', numberOfChannels: sample.numberOfChannels, sampleRate: sample.sampleRate, timestamp: sample.timestamp })
}

/** Bits per sample of a FLAC, read in its header (the STREAMINFO block that follows "fLaC" in the codec description). */
function flacBitDepth(config: AudioDecoderConfig | null): number | null {
  const d = config?.description
  if (!d) return null
  const bytes = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d)
  if (bytes.length < 22) return null
  return (((bytes[20] & 1) << 4) | (bytes[21] >> 4)) + 1
}

/**
 * Browsers can't encode MP3 or FLAC: LAME and libFLAC, compiled to WebAssembly, are fetched the first time
 * such a file is written. Returns whether the codec can be encoded afterwards.
 */
async function bringEncoder(codec: 'mp3' | 'flac'): Promise<boolean> {
  if (await canEncodeAudio(codec).catch(() => false)) return true
  if (codec === 'mp3') (await import('@mediabunny/mp3-encoder')).registerMp3Encoder()
  else (await import('@mediabunny/flac-encoder')).registerFlacEncoder()
  return canEncodeAudio(codec).catch(() => false)
}

async function copyRanges(
  track: InputAudioTrack,
  source: EncodedAudioPacketSource,
  ranges: [number, number][],
  report: (done: number) => void,
  checkCanceled: () => void,
) {
  const sink = new EncodedPacketSink(track)
  const decoderConfig = await track.getDecoderConfig()
  if (!decoderConfig) throw new Error('Cannot read the audio codec configuration.')
  let first = true
  /** Packets are written back to back: where the next one starts in the output. */
  let outputTime = 0
  let count = 0
  for (const [start, end] of ranges) {
    checkCanceled()
    const startPacket = (await sink.getPacket(start)) ?? (await sink.getFirstPacket())
    if (!startPacket) continue
    for await (const p of sink.packets(startPacket)) {
      // The packet across a cut goes to the side that holds most of it.
      const mid = p.timestamp + p.duration / 2
      if (mid >= end) break
      if (mid < start) continue
      await source.add(p.clone({ timestamp: outputTime }), first ? { decoderConfig } : undefined)
      first = false
      outputTime += p.duration
      if (++count % 200 === 0) {
        checkCanceled()
        report(outputTime)
      }
    }
  }
}

async function encodeRanges(
  track: InputAudioTrack,
  source: AudioSampleSource,
  ranges: [number, number][],
  duration: number,
  /** Bits per sample to write whole numbers with (FLAC), or null to leave the samples as they are decoded. */
  bits: number | null,
  report: (done: number) => void,
  checkCanceled: () => void,
) {
  const sink = new AudioSampleSink(track)
  /** Frames written so far: the output's clock, exact to the sample. */
  let written = 0
  for (const [start, end] of ranges) {
    // The real start and end of the sound are left as they are; only a cut gets a fade.
    const fadeIn = start > 1e-3
    const fadeOut = end < duration - 1e-3
    for await (const sample of sink.samples(start, end)) {
      let piece: AudioSample | null = null
      try {
        checkCanceled()
        const rate = sample.sampleRate
        // Everything in frames counted from the start of the file, so the pieces fit with no hole or overlap.
        const first = Math.round(sample.timestamp * rate)
        const a = Math.round(start * rate)
        const b = Math.round(end * rate)
        const from = Math.max(0, a - first)
        const to = Math.min(sample.numberOfFrames, b - first)
        if (to <= from) continue
        piece = from === 0 && to === sample.numberOfFrames ? sample.clone() : sample.trim(from, to)
        const at = first + from - a
        const fade = Math.min(Math.round(CUT_FADE * rate), Math.floor((b - a) / 2))
        if (fade > 0 && ((fadeIn && at < fade) || (fadeOut && at + (to - from) > b - a - fade))) {
          const softened = faded(piece, at, b - a, fade, fadeIn, fadeOut)
          piece.close()
          piece = softened
        }
        if (bits) {
          const whole = wholeNumbers(piece, bits)
          piece.close()
          piece = whole
        }
        piece.setTimestamp(written / rate)
        await source.add(piece)
        written += to - from
        report(written / rate)
      } finally {
        piece?.close()
        sample.close()
      }
    }
  }
}

/** The same sound, quieter near the edges of its range. `at` is where it starts in the range, in frames. */
function faded(sample: AudioSample, at: number, length: number, fade: number, fadeIn: boolean, fadeOut: boolean): AudioSample {
  const frames = sample.numberOfFrames
  const channels = sample.numberOfChannels
  const data = new Float32Array(frames * channels)
  sample.copyTo(data, { planeIndex: 0, format: 'f32' })
  for (let i = 0; i < frames; i++) {
    const pos = at + i
    let gain = 1
    if (fadeIn && pos < fade) gain = pos / fade
    if (fadeOut && pos >= length - fade) gain = Math.min(gain, (length - 1 - pos) / fade)
    if (gain === 1) continue
    for (let c = 0; c < channels; c++) data[i * channels + c] *= gain
  }
  return new AudioSample({ data, format: 'f32', numberOfChannels: channels, sampleRate: sample.sampleRate, timestamp: sample.timestamp })
}
