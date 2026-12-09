// Auto subtitles: finds the words said in the video, with the time of each word.
//
// On the device first: Whisper (OpenAI's speech model, open weights) runs in the browser on the graphics
// card (WebGPU) through transformers.js. The model is downloaded once from Hugging Face and kept by the
// browser; the sound never leaves the computer. Without WebGPU, or if that fails, the page can ask the
// Snipr Pro server instead, only after saying so: then the sound (never the picture) is sent in small
// pieces, transcribed, and not kept. Only the kept parts of the video are listened to.

import { ALL_FORMATS, AudioSampleSink, BlobSource, Input } from 'mediabunny'
import type { Word } from '../core/captions'

export type SpeechEngine = 'device' | 'server'

export interface SpeechRequest {
  type: 'transcribe'
  file: File
  /** Source ranges to listen to, in order. */
  ranges: [number, number][]
  engine: SpeechEngine
  /** ISO 639-1 code, or null to let the model find it. */
  language: string | null
  /** Pro backend, for the server engine. */
  api: string | null
}

export type SpeechEvent =
  | { type: 'progress'; stage: 'model' | 'listen'; value: number }
  | { type: 'done'; words: Word[]; language: string | null; minutesLeft: number | null }
  | { type: 'error'; code: 'no-webgpu' | 'device' | 'server' | 'no-minutes' | 'paused' | 'signed-out' | 'no-sound'; message: string }

const RATE = 16000
/** Sound handed to the model at once (device) or sent per request (server: 16-bit WAV, about 5.8 MB). */
const WINDOW = 180

const MODEL = 'onnx-community/whisper-base_timestamped'

const post = (e: SpeechEvent) => self.postMessage(e)

class SpeechError extends Error {
  code: Extract<SpeechEvent, { type: 'error' }>['code']
  constructor(code: SpeechError['code'], message: string) {
    super(message)
    this.code = code
  }
}

self.onmessage = async (ev: MessageEvent<SpeechRequest>) => {
  const req = ev.data
  try {
    const total = req.ranges.reduce((n, [a, b]) => n + Math.max(0, b - a), 0)
    const listen = req.engine === 'device' ? await deviceEngine(req.language) : serverEngine(req.api, req.language)
    const words: Word[] = []
    let done = 0
    let language: string | null = req.language
    let minutesLeft: number | null = null
    post({ type: 'progress', stage: 'listen', value: 0 })
    for await (const piece of readSound(req.file, req.ranges)) {
      const out = await listen(piece.samples)
      for (const w of out.words) {
        const start = piece.at + w.start
        const end = Math.min(piece.at + piece.length, piece.at + Math.max(w.end, w.start + 0.05))
        if (start < piece.at + piece.length) words.push({ text: w.text, start, end })
      }
      language ??= out.language
      if (out.minutesLeft != null) minutesLeft = out.minutesLeft
      done += piece.length
      post({ type: 'progress', stage: 'listen', value: total ? Math.min(1, done / total) : 1 })
    }
    post({ type: 'done', words, language, minutesLeft })
  } catch (err) {
    if (err instanceof SpeechError) post({ type: 'error', code: err.code, message: err.message })
    else post({ type: 'error', code: req.engine === 'device' ? 'device' : 'server', message: err instanceof Error ? err.message : String(err) })
  }
}

interface Heard {
  words: Word[]
  language: string | null
  minutesLeft: number | null
}

type Listen = (samples: Float32Array) => Promise<Heard>

// ---- Sound ------------------------------------------------------------------------------------------

/** The kept ranges as 16 kHz mono pieces of at most WINDOW seconds. `at` = source time of the first sample. */
async function* readSound(file: File, ranges: [number, number][]) {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    const track = await input.getPrimaryAudioTrack()
    if (!track) throw new SpeechError('no-sound', 'This video has no sound.')
    if (!(await track.canDecode())) throw new SpeechError('no-sound', 'This browser can’t read the sound of this video.')
    const sink = new AudioSampleSink(track)
    for (const [a, b] of ranges) {
      for (let at = a; at < b - 0.05; at += WINDOW) {
        const end = Math.min(b, at + WINDOW)
        const n = Math.max(1, Math.round((end - at) * RATE))
        const out = new Float32Array(n)
        const count = new Float32Array(n)
        for await (const s of sink.samples(at, end)) {
          const frames = s.numberOfFrames
          const channels = s.numberOfChannels
          const mono = new Float32Array(frames)
          const plane = new Float32Array(frames)
          for (let ch = 0; ch < channels; ch++) {
            s.copyTo(plane, { planeIndex: ch, format: 'f32-planar' })
            for (let i = 0; i < frames; i++) mono[i] += plane[i] / channels
          }
          // Down to 16 kHz by averaging the samples that fall in each output sample (a cheap low-pass).
          const step = RATE / s.sampleRate
          const offset = (s.timestamp - at) * RATE
          for (let i = 0; i < frames; i++) {
            const k = Math.floor(offset + i * step)
            if (k >= 0 && k < n) {
              out[k] += mono[i]
              count[k]++
            }
          }
          s.close()
        }
        for (let k = 0; k < n; k++) {
          if (count[k]) out[k] /= count[k]
          else if (k > 0) out[k] = out[k - 1]
        }
        yield { at, length: end - at, samples: out }
      }
    }
  } finally {
    input.dispose()
  }
}

// ---- On the device ----------------------------------------------------------------------------------

interface AsrChunk {
  text: string
  timestamp: [number, number | null]
}

async function deviceEngine(language: string | null): Promise<Listen> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu
  const adapter = await gpu?.requestAdapter().catch(() => null)
  if (!adapter) throw new SpeechError('no-webgpu', 'This browser can’t run the speech model on the graphics card.')
  const f16 = adapter.features.has('shader-f16')

  const { pipeline, env } = await import('@huggingface/transformers')
  env.allowLocalModels = false
  // The runtime's code is bundled with the site; only its 27 MB .wasm comes from the jsDelivr CDN (too big
  // for Cloudflare, see vite.config.ts). Without an `mjs` path the bundled code is used, so no script
  // ever comes from elsewhere, and nothing goes through a blob: URL that the CSP refuses.
  const ort = env.backends.onnx as { wasm?: { wasmPaths?: unknown }; versions?: { web?: string } }
  if (ort.wasm && ort.versions?.web) ort.wasm.wasmPaths = { wasm: `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ort.versions.web}/dist/ort-wasm-simd-threaded.asyncify.wasm` }
  env.useWasmCache = false

  // The model in pieces: show one progress for all of them.
  const files = new Map<string, { loaded: number; total: number }>()
  let asr: Awaited<ReturnType<typeof pipeline>>
  try {
    asr = await pipeline('automatic-speech-recognition', MODEL, {
      device: 'webgpu',
      dtype: f16 ? { encoder_model: 'fp16', decoder_model_merged: 'q4f16' } : { encoder_model: 'fp32', decoder_model_merged: 'q4' },
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== 'progress' || !p.file) return
        files.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 })
        let loaded = 0
        let total = 0
        for (const f of files.values()) {
          loaded += f.loaded
          total += f.total
        }
        if (total) post({ type: 'progress', stage: 'model', value: loaded / total })
      },
    })
  } catch (err) {
    throw new SpeechError('device', `The speech model couldn’t start: ${err instanceof Error ? err.message : String(err)}`)
  }

  return async (samples) => {
    let out: { chunks?: AsrChunk[] }
    try {
      out = (await (asr as (a: Float32Array, o: object) => Promise<unknown>)(samples, {
        return_timestamps: 'word',
        chunk_length_s: 30,
        stride_length_s: 5,
        task: 'transcribe',
        ...(language ? { language } : {}),
      })) as { chunks?: AsrChunk[] }
    } catch (err) {
      throw new SpeechError('device', `The speech model stopped: ${err instanceof Error ? err.message : String(err)}`)
    }
    const words: Word[] = []
    for (const c of out.chunks ?? []) {
      const text = c.text.trim()
      const [start, end] = c.timestamp
      if (text && Number.isFinite(start)) words.push({ text, start, end: end ?? start + 0.3 })
    }
    return { words, language, minutesLeft: null }
  }
}

// ---- On the server ----------------------------------------------------------------------------------

interface ServerTranscript {
  language?: string
  segments?: { start: number; end: number; text: string; words?: { word: string; start: number; end: number }[] }[]
  left?: number
  error?: string
}

function serverEngine(api: string | null, language: string | null): Listen {
  if (!api) throw new SpeechError('server', 'There is no server to send the sound to.')
  return async (samples) => {
    const seconds = samples.length / RATE
    const q = new URLSearchParams({ seconds: String(Math.ceil(seconds)) })
    if (language) q.set('language', language)
    let res: Response
    try {
      res = await fetch(`${api}/ai/transcribe?${q}`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'audio/wav' }, body: wav(samples) })
    } catch {
      throw new SpeechError('server', 'The server can’t be reached. Check the connection and try again.')
    }
    const body = (await res.json().catch(() => ({}))) as ServerTranscript
    if (res.status === 401) throw new SpeechError('signed-out', 'Sign in again to use your minutes.')
    if (res.status === 402) throw new SpeechError('no-minutes', 'No server minutes left.')
    if (res.status === 503) throw new SpeechError('paused', 'Server AI is paused until next month. On-device subtitles still work.')
    if (!res.ok) throw new SpeechError('server', `The server couldn’t transcribe the sound (${body.error ?? res.status}).`)
    const words: Word[] = []
    for (const seg of body.segments ?? []) {
      if (seg.words?.length) for (const w of seg.words) words.push({ text: w.word.trim(), start: w.start, end: w.end })
      else {
        // No time per word: spread the segment over its words.
        const parts = seg.text.trim().split(/\s+/).filter(Boolean)
        const step = (seg.end - seg.start) / Math.max(1, parts.length)
        parts.forEach((p, i) => words.push({ text: p, start: seg.start + i * step, end: seg.start + (i + 1) * step }))
      }
    }
    return { words: words.filter((w) => w.text), language: body.language ?? null, minutesLeft: body.left ?? null }
  }
}

/** 16-bit mono WAV. */
function wav(samples: Float32Array): ArrayBuffer {
  const buf = new ArrayBuffer(44 + samples.length * 2)
  const v = new DataView(buf)
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + samples.length * 2, true)
  text(8, 'WAVE')
  text(12, 'fmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true)
  v.setUint32(28, RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true)
  return buf
}
