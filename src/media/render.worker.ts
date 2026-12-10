// Renders a multi-file edit of the advanced editor into a new MP4, off the main thread.
//
// Unlike the fast export, nothing can be copied as it is here: pictures come from several files (or
// still images), gaps are black, and sounds from several tracks are mixed. So every frame is decoded,
// drawn on a canvas and encoded again (WebCodecs, in hardware where the browser can), and the sound is
// decoded, mixed at 48 kHz stereo and encoded again.
// Video and audio are written one second at a time, interleaved, and streamed to the browser's private
// storage (OPFS) like the fast export, so a long edit never has to fit in memory.

import {
  ALL_FORMATS,
  type AudioCodec,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  QUALITY_LOW,
  QUALITY_MEDIUM,
  type Target,
  type VideoCodec,
  type WrappedCanvas,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny'
import { CAPTION_FONT, captionAt, drawCaption } from '../core/captions'
import { openOpfsTarget, type OpfsTarget } from './opfs'
import type { ExportEvent, RenderRequest } from './protocol'

const RATE = 48000
const post = (e: ExportEvent, transfer: Transferable[] = []) => self.postMessage(e, { transfer })
const signal = { canceled: false }

self.onmessage = async (ev: MessageEvent<RenderRequest | { type: 'cancel' }>) => {
  if (ev.data.type === 'cancel') {
    signal.canceled = true
    return
  }
  let opfs: OpfsTarget | null = null
  try {
    opfs = await openOpfsTarget()
    const buffer = opfs ? null : new BufferTarget()
    const format = await render(ev.data, opfs?.target ?? buffer!)
    opfs?.close()
    const out = buffer?.buffer ?? null
    post({ type: 'done', opfsName: opfs?.name ?? null, buffer: out, extension: format.fileExtension, mimeType: format.mimeType }, out ? [out] : [])
  } catch (err) {
    opfs?.close()
    if (opfs) await opfs.remove()
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

function checkCanceled() {
  if (signal.canceled) throw new DOMException('Export canceled', 'AbortError')
}

async function render(req: RenderRequest, target: Target) {
  const fps = Math.min(240, Math.max(1, Math.round(req.fps) || 30))
  const total = Math.max(1, Math.ceil(req.duration * fps - 1e-6))
  const files = new Map(req.sources.map((s) => [s.id, s]))
  const inputs = new Map<number, Input>()
  const input = (id: number) => {
    let i = inputs.get(id)
    if (!i) {
      i = new Input({ source: new BlobSource(files.get(id)!.file), formats: ALL_FORMATS })
      inputs.set(id, i)
    }
    return i
  }

  try {
    const quality = { low: QUALITY_LOW, medium: QUALITY_MEDIUM, high: QUALITY_HIGH }[req.quality] ?? QUALITY_HIGH
    const { codec, width, height } = await pickVideo(req.width, req.height, fps)
    const format = new Mp4OutputFormat({ fastStart: false })
    const output = new Output({ format, target })
    const canvas = new OffscreenCanvas(width, height)
    const ctx = canvas.getContext('2d', { alpha: false })!
    const videoOut = new CanvasSource(canvas, { codec, bitrate: quality, keyFrameInterval: 2 })
    output.addVideoTrack(videoOut, { frameRate: fps })

    let audioOut: AudioSampleSource | null = null
    if (req.audio.length) {
      const audioCodec: AudioCodec | null = await getFirstEncodableAudioCodec(['aac', 'opus'], { numberOfChannels: 2, sampleRate: RATE, quality: QUALITY_HIGH })
      if (audioCodec) {
        audioOut = new AudioSampleSource({ codec: audioCodec, bitrate: req.quality === 'low' ? QUALITY_MEDIUM : QUALITY_HIGH })
        output.addAudioTrack(audioOut)
      }
    }
    await output.start()

    const pictures = new Pictures(req, fps, total, width, height, input, files)
    if (req.captions) await loadFonts(req.captions.fonts)
    const sound = audioOut ? new Mixer(req, input, files) : null

    // One second at a time: its frames, then its sound.
    for (let second = 0; second * fps < total; second++) {
      const first = second * fps
      const last = Math.min(total, first + fps)
      for (let i = first; i < last; i++) {
        checkCanceled()
        ctx.fillStyle = '#000'
        ctx.fillRect(0, 0, width, height)
        await pictures.draw(i, ctx)
        if (req.captions) {
          const t = i / fps + 1e-4
          drawCaption(ctx, captionAt(req.captions.placed, t), t, width, height, req.captions.style)
        }
        await videoOut.add(i / fps, 1 / fps)
        if (i % 10 === 0) post({ type: 'progress', value: i / total })
      }
      if (sound && audioOut) {
        const t0 = second
        const t1 = Math.min(req.duration, second + 1)
        if (t1 > t0) {
          const sample = await sound.mix(t0, t1)
          await audioOut.add(sample)
          sample.close()
        }
      }
    }
    await pictures.close()
    await sound?.close()
    await output.finalize()
    post({ type: 'progress', value: 1 })
    return format
  } finally {
    for (const i of inputs.values()) i.dispose()
  }
}

/** The subtitle font, in the worker (it doesn't see the page's fonts). Falls back to the system font. */
async function loadFonts(urls: string[]) {
  const fonts = (self as unknown as { fonts?: FontFaceSet }).fonts
  if (!fonts) return
  await Promise.all(
    urls.map(async (url) => {
      try {
        const face = new FontFace(CAPTION_FONT, `url(${url})`, { weight: '100 900' })
        fonts.add(await face.load())
      } catch {
        // The system font will do.
      }
    }),
  )
}

/** The best codec the browser can encode at the sequence size, scaled down if it can't do that size. */
async function pickVideo(w: number, h: number, fps: number): Promise<{ codec: VideoCodec; width: number; height: number }> {
  const sizes: [number, number][] = [[w, h]]
  for (const max of [1920, 1280]) {
    const scale = max / Math.max(w, h)
    if (scale < 1) sizes.push([w * scale, h * scale])
  }
  for (const [sw, sh] of sizes) {
    const width = Math.max(2, Math.round(sw / 2) * 2)
    const height = Math.max(2, Math.round(sh / 2) * 2)
    const codec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width, height, frameRate: fps, quality: QUALITY_HIGH })
    if (codec) return { codec, width, height }
  }
  throw new Error('This browser cannot encode video.')
}

type InputOf = (id: number) => Input
type Files = Map<number, RenderRequest['sources'][number]>

/**
 * Draws the pictures of each frame: the visible clips under it, from the bottom one up, each at its
 * place and size, stopping (from the top) at the first one that fills the whole frame.
 */
class Pictures {
  /** For each output frame, the clips drawn, the front one first. */
  private plan: number[][]
  private iters = new Map<number, AsyncGenerator<WrappedCanvas | null>>()
  private remaining: Int32Array
  private images = new Map<number, ImageBitmap>()
  private req: RenderRequest
  private fps: number
  private width: number
  private height: number
  private input: InputOf
  private files: Files

  constructor(req: RenderRequest, fps: number, total: number, width: number, height: number, input: InputOf, files: Files) {
    this.req = req
    this.fps = fps
    this.width = width
    this.height = height
    this.input = input
    this.files = files
    const spans = req.video.map((c) => [Math.max(0, Math.ceil(c.at * fps - 1e-6)), Math.min(total, Math.ceil((c.at + (c.out - c.in) / (c.speed ?? 1)) * fps - 1e-6))])
    const order = req.video.map((_, ci) => ci).sort((a, b) => req.video[a].layer - req.video[b].layer)
    this.plan = []
    this.remaining = new Int32Array(req.video.length)
    for (let i = 0; i < total; i++) {
      const here: number[] = []
      for (const ci of order) {
        if (i < spans[ci][0] || i >= spans[ci][1]) continue
        here.push(ci)
        this.remaining[ci]++
        if (req.video[ci].covers !== false) break
      }
      this.plan.push(here)
    }
  }

  /** Where clip `ci` goes on the output canvas, in pixels. */
  private rect(ci: number): { x: number; y: number; w: number; h: number } | null {
    const r = this.req.video[ci].rect
    return r ? { x: r.x * this.width, y: r.y * this.height, w: r.w * this.width, h: r.h * this.height } : null
  }

  async draw(i: number, ctx: OffscreenCanvasRenderingContext2D): Promise<void> {
    const here = this.plan[i]
    for (let k = here.length - 1; k >= 0; k--) {
      const ci = here[k]
      const clip = this.req.video[ci]
      const file = this.files.get(clip.source)!
      const r = this.rect(ci)
      if (file.kind === 'image') {
        let bmp = this.images.get(clip.source)
        if (!bmp) {
          bmp = await createImageBitmap(file.file)
          this.images.set(clip.source, bmp)
        }
        if (r) ctx.drawImage(bmp, r.x, r.y, r.w, r.h)
        else {
          const s = Math.min(this.width / bmp.width, this.height / bmp.height)
          const w = bmp.width * s
          const h = bmp.height * s
          ctx.drawImage(bmp, (this.width - w) / 2, (this.height - h) / 2, w, h)
        }
        continue
      }
      const it = await this.iterator(ci)
      const res = await it.next()
      if (--this.remaining[ci] === 0) {
        this.iters.delete(ci)
        void it.return(undefined)
      }
      if (res.done || !res.value) continue
      if (r) ctx.drawImage(res.value.canvas, r.x, r.y, r.w, r.h)
      else ctx.drawImage(res.value.canvas, 0, 0, this.width, this.height)
    }
  }

  /** Decodes a clip's frames at exactly the times where it is drawn, in order, at the size it is drawn. */
  private async iterator(ci: number) {
    let it = this.iters.get(ci)
    if (it) return it
    const clip = this.req.video[ci]
    const track = await this.input(clip.source).getPrimaryVideoTrack()
    if (!track || !(await track.canDecode())) throw new Error(`This browser can’t decode “${this.files.get(clip.source)!.file.name}”.`)
    const times: number[] = []
    this.plan.forEach((here, i) => {
      if (here.includes(ci)) times.push(Math.min(clip.out - 1e-4, clip.in + (i / this.fps - clip.at) * (clip.speed ?? 1)))
    })
    const r = this.rect(ci)
    let sink: CanvasSink
    if (r) {
      // Decoded at the size it is drawn, but never larger than twice the frame.
      const cap = Math.min(1, (2 * Math.max(this.width, this.height)) / Math.max(r.w, r.h))
      const width = Math.max(2, Math.round(r.w * cap))
      const height = Math.max(2, Math.round(r.h * cap))
      sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 })
    } else {
      sink = new CanvasSink(track, { width: this.width, height: this.height, fit: 'contain', poolSize: 2 })
    }
    it = sink.canvasesAtTimestamps(times)
    this.iters.set(ci, it)
    return it
  }

  async close() {
    for (const it of this.iters.values()) await it.return(undefined)
    for (const b of this.images.values()) b.close()
  }
}

interface Voice {
  it: AsyncGenerator<AudioSample>
  cur: AudioSample | null
  planes: Float32Array[]
  done: boolean
  /** For a clip played faster or slower: its sound, already stretched to the timeline. */
  stretch?: Stretch
}

/** Mixes every audible clip into 48 kHz stereo. */
class Mixer {
  private voices = new Map<number, Voice>()
  private req: RenderRequest
  private input: InputOf
  private files: Files

  constructor(req: RenderRequest, input: InputOf, files: Files) {
    this.req = req
    this.input = input
    this.files = files
  }

  async mix(t0: number, t1: number): Promise<AudioSample> {
    const n = Math.max(1, Math.round((t1 - t0) * RATE))
    const data = new Float32Array(n * 2)
    const out = [data.subarray(0, n), data.subarray(n)]
    for (let ci = 0; ci < this.req.audio.length; ci++) {
      const clip = this.req.audio[ci]
      const speed = clip.speed ?? 1
      const end = clip.at + (clip.out - clip.in) / speed
      if (end <= t0) {
        // Past this clip: free its decoder.
        const done = this.voices.get(ci)
        if (done) {
          done.cur?.close()
          void done.it.return(undefined)
          this.voices.delete(ci)
        }
        continue
      }
      if (clip.at >= t1 || clip.volume <= 0) continue
      const v = await this.voice(ci)
      if (!v) continue
      if (v.stretch) {
        // Counted in whole samples from the start of the export, so consecutive seconds join exactly.
        const g0 = Math.round(t0 * RATE)
        const a = Math.max(Math.ceil(clip.at * RATE - 1e-6), g0)
        const b = Math.min(Math.ceil(end * RATE - 1e-6), g0 + n)
        if (b > a) {
          const got = await v.stretch.pull(b - a)
          for (let ch = 0; ch < 2; ch++) {
            const dst = out[ch]
            const src = got[ch]
            for (let k = 0; k < b - a; k++) dst[a - g0 + k] += src[k] * clip.volume
          }
        }
        continue
      }
      while (!v.done) {
        checkCanceled()
        if (!v.cur) {
          const r = await v.it.next()
          if (r.done) {
            v.done = true
            break
          }
          v.cur = r.value
          v.planes = planes(r.value)
        }
        const s = v.cur
        const s0 = clip.at + (s.timestamp - clip.in)
        const s1 = s0 + s.duration
        if (s0 >= t1) break
        const a = Math.max(s0, t0, clip.at)
        const b = Math.min(s1, t1, end)
        const k0 = Math.max(0, Math.ceil((a - t0) * RATE))
        const k1 = Math.min(n, Math.ceil((b - t0) * RATE))
        const last = s.numberOfFrames - 1
        for (let ch = 0; ch < 2; ch++) {
          const src = v.planes[Math.min(ch, v.planes.length - 1)]
          const dst = out[ch]
          for (let k = k0; k < k1; k++) {
            const pos = (t0 + k / RATE - s0) * s.sampleRate
            const j = Math.min(last, Math.max(0, Math.floor(pos)))
            const f = pos - j
            const x = src[j] + (src[Math.min(last, j + 1)] - src[j]) * f
            dst[k] += x * clip.volume
          }
        }
        if (s1 > t1) break
        s.close()
        v.cur = null
      }
    }
    for (let i = 0; i < data.length; i++) data[i] = Math.max(-1, Math.min(1, data[i]))
    return new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: RATE, timestamp: t0 })
  }

  private async voice(ci: number): Promise<Voice | null> {
    const existing = this.voices.get(ci)
    if (existing) return existing
    const clip = this.req.audio[ci]
    const track = await this.input(clip.source).getPrimaryAudioTrack()
    if (!track) return null
    if (!(await track.canDecode())) throw new Error(`This browser can’t decode the sound of “${this.files.get(clip.source)!.file.name}”.`)
    const v: Voice = { it: new AudioSampleSink(track).samples(clip.in, clip.out), cur: null, planes: [], done: false }
    const speed = clip.speed ?? 1
    if (Math.abs(speed - 1) > 1e-3) v.stretch = new Stretch(v.it, clip.in, clip.out, speed)
    this.voices.set(ci, v)
    return v
  }

  async close() {
    for (const v of this.voices.values()) {
      v.cur?.close()
      await v.it.return(undefined)
    }
  }
}

function planes(s: AudioSample): Float32Array[] {
  const out: Float32Array[] = []
  for (let ch = 0; ch < Math.min(2, s.numberOfChannels); ch++) {
    const p = new Float32Array(s.numberOfFrames)
    s.copyTo(p, { planeIndex: ch, format: 'f32-planar' })
    out.push(p)
  }
  return out
}

/**
 * Plays a clip's sound faster or slower without changing its pitch, like the preview does
 * (WSOLA: overlapping 43 ms slices of the sound, each taken where it lines up best with the last one).
 * Reads the decoded samples as they come, resampled to 48 kHz stereo, and gives back the timeline's samples.
 */
class Stretch {
  private static N = 2048
  private static HOP = 1024
  private static TOL = 512
  private window = new Float32Array(Stretch.N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Stretch.N))
  /** Input, at 48 kHz: `buf[ch][j]` is input sample `start + j`. */
  private buf: Float32Array[] = [new Float32Array(RATE * 2), new Float32Array(RATE * 2)]
  private start = 0
  private len = 0
  /** Input samples in all. */
  private total: number
  private ended = false
  private it: AsyncGenerator<AudioSample>
  private from: number
  private speed: number
  /** Next slice, and where the last one was taken from (-1: none yet). */
  private m = 0
  private prev = -1
  private ola: Float32Array[] = [new Float32Array(Stretch.N), new Float32Array(Stretch.N)]
  /** Finished samples waiting to be pulled. */
  private q: Float32Array[] = [new Float32Array(RATE), new Float32Array(RATE)]
  private qLen = 0
  /** Output samples still to drop: the first half slice comes before the clip's start. */
  private skip = Stretch.HOP

  constructor(it: AsyncGenerator<AudioSample>, from: number, to: number, speed: number) {
    this.it = it
    this.from = from
    this.speed = speed
    this.total = Math.ceil((to - from) * RATE)
  }

  async pull(n: number): Promise<Float32Array[]> {
    while (this.qLen < n) {
      if (!(await this.slice())) break
    }
    const out = [new Float32Array(n), new Float32Array(n)]
    const k = Math.min(n, this.qLen)
    for (let ch = 0; ch < 2; ch++) {
      out[ch].set(this.q[ch].subarray(0, k))
      this.q[ch].copyWithin(0, k, this.qLen)
    }
    this.qLen -= k
    return out
  }

  /** Adds one slice. False once the whole clip has been played. */
  private async slice(): Promise<boolean> {
    const { N, HOP, TOL } = Stretch
    const ha = HOP * this.speed
    const nominal = Math.round((this.m - 1) * ha)
    if (nominal >= this.total + HOP) return false
    const natural = this.prev + HOP
    const need = Math.max(nominal + TOL, natural) + N
    await this.fill(need)
    let pos = nominal
    if (this.prev >= 0) {
      // Where the sound lines up best with what the last slice would have played next.
      let best = -Infinity
      const lo = Math.max(this.start, nominal - TOL)
      const hi = nominal + TOL
      const score = (p: number) => {
        let c = 0
        for (let j = 0; j < N / 2; j += 4) c += this.mono(p + j) * this.mono(natural + j)
        return c
      }
      for (let p = lo; p <= hi; p += 2) {
        const c = score(p)
        if (c > best) {
          best = c
          pos = p
        }
      }
      for (const p of [pos - 1, pos + 1]) {
        if (p >= lo && p <= hi) {
          const c = score(p)
          if (c > best) {
            best = c
            pos = p
          }
        }
      }
    }
    for (let ch = 0; ch < 2; ch++) {
      const acc = this.ola[ch]
      for (let j = 0; j < N; j++) acc[j] += this.at(ch, pos + j) * this.window[j]
    }
    this.prev = pos
    this.m++
    // The first half of the accumulator is finished.
    const drop = Math.min(this.skip, HOP)
    this.skip -= drop
    this.push(HOP - drop, drop)
    for (const acc of this.ola) {
      acc.copyWithin(0, HOP)
      acc.fill(0, N - HOP)
    }
    // Forget the input no slice can reach any more.
    const keep = Math.min(pos, Math.round((this.m - 1) * ha) - TOL) - this.start
    if (keep > RATE) {
      for (const b of this.buf) b.copyWithin(0, keep, this.len)
      this.start += keep
      this.len -= keep
    }
    return true
  }

  private push(count: number, offset: number) {
    if (count <= 0) return
    if (this.qLen + count > this.q[0].length) {
      this.q = this.q.map((b) => {
        const bigger = new Float32Array((this.qLen + count) * 2)
        bigger.set(b.subarray(0, this.qLen))
        return bigger
      })
    }
    for (let ch = 0; ch < 2; ch++) this.q[ch].set(this.ola[ch].subarray(offset, offset + count), this.qLen)
    this.qLen += count
  }

  private at(ch: number, i: number): number {
    const j = i - this.start
    return j >= 0 && j < this.len ? this.buf[ch][j] : 0
  }

  private mono(i: number): number {
    return this.at(0, i) + this.at(1, i)
  }

  /** Decodes until input sample `upTo` is there, or the clip's sound ends. */
  private async fill(upTo: number) {
    while (!this.ended && this.start + this.len < Math.min(upTo, this.total)) {
      checkCanceled()
      const r = await this.it.next()
      if (r.done) {
        this.ended = true
        break
      }
      const s = r.value
      const src = planes(s)
      const { timestamp, duration, sampleRate, numberOfFrames } = s
      s.close()
      const g0 = Math.max(0, Math.ceil((timestamp - this.from) * RATE - 1e-6))
      const g1 = Math.min(this.total, Math.ceil((timestamp + duration - this.from) * RATE - 1e-6))
      const end = this.start + this.len
      if (g1 <= end) continue
      this.grow(g1 - this.start)
      // A hole between two samples stays silent.
      for (const b of this.buf) b.fill(0, this.len, Math.max(this.len, g0 - this.start))
      const last = numberOfFrames - 1
      for (let ch = 0; ch < 2; ch++) {
        const p = src[Math.min(ch, src.length - 1)]
        const dst = this.buf[ch]
        for (let g = Math.max(g0, end); g < g1; g++) {
          const pos = (this.from + g / RATE - timestamp) * sampleRate
          const j = Math.min(last, Math.max(0, Math.floor(pos)))
          const f = pos - j
          dst[g - this.start] = p[j] + (p[Math.min(last, j + 1)] - p[j]) * f
        }
      }
      this.len = g1 - this.start
    }
  }

  private grow(size: number) {
    if (size <= this.buf[0].length) return
    this.buf = this.buf.map((b) => {
      const bigger = new Float32Array(Math.max(size, b.length * 2))
      bigger.set(b.subarray(0, this.len))
      return bigger
    })
  }
}
