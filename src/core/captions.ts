// Auto subtitles (Pro): the words heard in the video, grouped into short captions shown a few words at a
// time like on shorts, drawn over the preview and burned into the export by the same code.
//
// Captions live in source time (seconds of the original file), so cutting the video never breaks them:
// a word that falls in a removed passage is simply not shown. Pure functions, no DOM: the drawing
// works on any 2D canvas, the page's or a worker's OffscreenCanvas.

export interface Word {
  text: string
  /** Source time, seconds. */
  start: number
  end: number
}

export interface Caption {
  id: number
  words: Word[]
}

export type CaptionPlace = 'bottom' | 'middle' | 'top'

export interface CaptionStyle {
  place: CaptionPlace
  /** Text height, as a fraction of the frame's smaller side. */
  size: number
  upper: boolean
}

export const DEFAULT_STYLE: CaptionStyle = { place: 'bottom', size: 0.075, upper: false }

export interface Captions {
  language: string | null
  /** Where the words came from: the device or the server. */
  engine: 'device' | 'server'
  captions: Caption[]
  style: CaptionStyle
  /** Burned into the export and shown in the preview. */
  on: boolean
}

const MAX_WORDS = 3
const MAX_CHARS = 18
const MAX_GAP = 0.5

let nextId = 1

/** Groups words into short captions: 3 words at most, cut at pauses and at the end of sentences. */
export function groupWords(words: readonly Word[]): Caption[] {
  const out: Caption[] = []
  let cur: Word[] = []
  const flush = () => {
    if (cur.length) out.push({ id: nextId++, words: cur })
    cur = []
  }
  for (const w of words) {
    const text = w.text.trim()
    if (!text) continue
    const prev = cur[cur.length - 1]
    const chars = cur.reduce((n, x) => n + x.text.length + 1, 0) + text.length
    if (prev && (cur.length >= MAX_WORDS || chars > MAX_CHARS || w.start - prev.end > MAX_GAP || /[.!?…]$/.test(prev.text))) flush()
    cur.push({ text, start: w.start, end: Math.max(w.end, w.start + 0.05) })
  }
  flush()
  return out
}

/** Replaces a caption's words with new text, spreading the caption's time evenly over the new words. */
export function retext(caption: Caption, text: string): Caption {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return { ...caption, words: [] }
  const start = caption.words[0]?.start ?? 0
  const end = caption.words[caption.words.length - 1]?.end ?? start + 1
  const step = (end - start) / parts.length
  return { ...caption, words: parts.map((p, i) => ({ text: p, start: start + i * step, end: start + (i + 1) * step })) }
}

export const captionText = (c: Caption) => c.words.map((w) => w.text).join(' ')

/** A caption placed on the edited timeline (output time), with only the words that survived the cuts. */
export interface Placed {
  /** The caption it comes from. */
  id: number
  start: number
  end: number
  words: Word[]
}

/**
 * Places the captions on the edited timeline. `clips` are the kept source ranges, in order. A word cut in
 * half stays, for the part that remains. Each caption stays up until the next one (gaps under 0.3 s), so
 * text doesn't blink between words.
 */
export function placeCaptions(captions: readonly Caption[], clips: readonly { start: number; end: number; speed?: number }[]): Placed[] {
  const placed: Placed[] = []
  let offset = 0
  for (const clip of clips) {
    const speed = clip.speed ?? 1
    for (const c of captions) {
      const words: Word[] = []
      for (const w of c.words) {
        const a = Math.max(w.start, clip.start)
        const b = Math.min(w.end, clip.end)
        if (b - a > 0.02) words.push({ text: w.text, start: offset + (a - clip.start) / speed, end: offset + (b - clip.start) / speed })
      }
      if (words.length) placed.push({ id: c.id, start: words[0].start, end: words[words.length - 1].end, words })
    }
    offset += (clip.end - clip.start) / speed
  }
  placed.sort((a, b) => a.start - b.start)
  for (let i = 0; i < placed.length - 1; i++) {
    const gap = placed[i + 1].start - placed[i].end
    if (gap > 0 && gap < 0.3) placed[i].end = placed[i + 1].start
    if (gap < 0) placed[i].end = Math.max(placed[i].start + 0.05, placed[i + 1].start)
  }
  return placed
}

/** The caption on screen at output time `t` (binary search, `placed` sorted). */
export function captionAt(placed: readonly Placed[], t: number): Placed | null {
  let lo = 0
  let hi = placed.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const p = placed[mid]
    if (t < p.start) hi = mid - 1
    else if (t >= p.end) lo = mid + 1
    else return p
  }
  return null
}

export const CAPTION_FONT = 'Geist Variable'
const ACCENT = '#3291ff'

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * Draws the caption under time `t` on a frame of `width` × `height`: bold white words with a black
 * outline, the word being said in the site's blue, wrapped on two lines if needed.
 */
export function drawCaption(ctx: Ctx, placed: Placed | null, t: number, width: number, height: number, style: CaptionStyle): void {
  if (!placed) return
  const size = Math.round(Math.min(width, height) * style.size)
  ctx.save()
  ctx.font = `800 ${size}px "${CAPTION_FONT}", system-ui, sans-serif`
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  const words = placed.words.map((w) => ({ text: style.upper ? w.text.toUpperCase() : w.text, live: t >= w.start && t < w.end }))
  const space = ctx.measureText(' ').width
  const maxWidth = width * 0.86
  const lines: { words: typeof words; width: number }[] = [{ words: [], width: 0 }]
  for (const w of words) {
    const wWidth = ctx.measureText(w.text).width
    const line = lines[lines.length - 1]
    if (line.words.length && line.width + space + wWidth > maxWidth) lines.push({ words: [w], width: wWidth })
    else {
      line.width += (line.words.length ? space : 0) + wWidth
      line.words.push(w)
    }
  }
  const lineHeight = size * 1.15
  const centerY = style.place === 'top' ? height * 0.18 : style.place === 'middle' ? height * 0.5 : height * 0.74
  let y = centerY - ((lines.length - 1) * lineHeight) / 2
  ctx.lineWidth = Math.max(2, size * 0.18)
  ctx.strokeStyle = '#000'
  for (const line of lines) {
    let x = (width - line.width) / 2
    for (const w of line.words) {
      const wWidth = ctx.measureText(w.text).width
      ctx.strokeText(w.text, x, y)
      ctx.fillStyle = w.live ? ACCENT : '#fff'
      ctx.fillText(w.text, x, y)
      x += wWidth + space
    }
    y += lineHeight
  }
  ctx.restore()
}

/** SubRip file of the edit, for YouTube and the like. */
export function toSrt(placed: readonly Placed[]): string {
  const ts = (s: number) => {
    const ms = Math.round(s * 1000)
    const p = (n: number, l = 2) => String(n).padStart(l, '0')
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`
  }
  return placed.map((c, i) => `${i + 1}\n${ts(c.start)} --> ${ts(c.end)}\n${c.words.map((w) => w.text).join(' ')}\n`).join('\n')
}

const KEY = (fileKey: string) => `snipr:captions:${fileKey}`

export function loadCaptions(fileKey: string): Captions | null {
  try {
    const raw = localStorage.getItem(KEY(fileKey))
    if (!raw) return null
    const c = JSON.parse(raw) as Captions
    for (const cap of c.captions) nextId = Math.max(nextId, cap.id + 1)
    return { ...c, style: { ...DEFAULT_STYLE, ...c.style } }
  } catch {
    return null
  }
}

export function saveCaptions(fileKey: string, captions: Captions | null): void {
  try {
    if (captions) localStorage.setItem(KEY(fileKey), JSON.stringify(captions))
    else localStorage.removeItem(KEY(fileKey))
  } catch {
    // Best effort, like the cuts.
  }
}
