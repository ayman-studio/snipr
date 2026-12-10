// Preview playback of a multi-track project.
//
// Same idea as the simple player: the browser's own <video> and <audio> elements decode in hardware and
// stream from disk. Here there can be several files and several tracks, so each clip that must be seen
// or heard right now gets its own element (a "voice"), driven by one master clock:
//   - the picture is made of the visible video clips under the playhead, stacked by track (the top
//     track in front), each at its place and size in the frame; under a clip that fills the whole
//     frame nothing more is shown (gaps show black);
//   - every audible audio clip under the playhead plays at the same time, at its own volume;
//   - the clips that start in the next moment are loaded ahead, paused on their first frame, so a cut
//     from one file to another doesn't stall.
// Elements are kept in a small pool per file, so cutting back and forth doesn't open new decoders.
// Effects and transitions will need a WebCodecs + WebGL renderer; this class is where it will plug in.

import { audioAt, type PClip, type Project, projectDuration, sourceAt, speedOf, trackOf, videoLayersAt } from './project'
import { clipCovers, clipRect, type Source } from './sources'

type Role = 'v' | 'a' | 'i'

interface Voice {
  key: string
  role: Role
  sourceId: number
  el: HTMLVideoElement | HTMLAudioElement | HTMLImageElement
  pendingSeek: number | null
}

/** How far ahead the next clips are loaded, in seconds. */
const LOOKAHEAD = 1.5
/** A playing element further than this from where it should be is re-seeked. */
const DRIFT = 0.2
const POOL = 6

export class ProjectPlayer {
  readonly element: HTMLDivElement
  private project: Project
  private sources = new Map<number, Source>()
  private _time = 0
  private playing = false
  /** Playback speed chosen in the speed menu: for watching only, never part of the edit. */
  private base = 1
  /** On top of it, for a moment (1, 2 or 4): J/L, X, the held preview. */
  private rate = 1
  private reverse = 0
  /** While the preview is held down at double speed: whether it was playing before. Null when not held. */
  private heldFrom: boolean | null = null
  private raf = 0
  private clockTime = 0
  private clockNow = 0
  private voices = new Map<string, Voice>()
  private idle: Voice[] = []
  private _muted = false
  private listeners = new Set<() => void>()
  /** Size of the frame (the sequence), in pixels. */
  private frameW = 1920
  private frameH = 1080
  onError: ((sourceName: string) => void) | null = null

  constructor(project: Project, sources: readonly Source[]) {
    this.element = document.createElement('div')
    this.element.className = 'player'
    this.project = project
    this.setProject(project, sources)
  }

  get time(): number {
    return this._time
  }

  get duration(): number {
    return projectDuration(this.project)
  }

  get isPlaying(): boolean {
    return this.playing || this.reverse > 0
  }

  get shuttleRate(): number {
    if (this.reverse) return -this.reverse
    return this.playing ? this.rate : 0
  }

  /** The playback speed of the speed menu. */
  get speed(): number {
    return this.base
  }

  /** Watches the whole edit faster or slower; the clips and the export don't change. */
  setSpeed(speed: number): void {
    if (this.playing) {
      this.clockTime = this._time
      this.clockNow = performance.now()
    }
    this.base = speed
    if (this.playing) this.update(this._time, true)
    this.emit()
  }

  get muted(): boolean {
    return this._muted
  }

  toggleMute(): void {
    this._muted = !this._muted
    this.update(this._time, this.playing)
    this.emit()
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  setProject(project: Project, sources: readonly Source[]): void {
    this.project = project
    this.sources = new Map(sources.map((s) => [s.id, s]))
    if (!this.playing) {
      this._time = Math.min(this._time, Math.max(0, this.duration))
      this.update(this._time, false)
    }
  }

  /** The size of the frame the pictures are placed in. */
  setFrame(width: number, height: number): void {
    if (width === this.frameW && height === this.frameH) return
    this.frameW = width
    this.frameH = height
    if (!this.playing) this.update(this._time, false)
  }

  /** The video clips seen at `t`, the front one first. */
  layersAt(t: number): PClip[] {
    return videoLayersAt(this.project, t, (c) => clipCovers(c, this.sources.get(c.source), this.frameW, this.frameH))
  }

  play(): void {
    if (this.duration <= 0) return
    this.stopReverse()
    if (this._time >= this.duration - 0.02) this._time = 0
    this.playing = true
    this.clockTime = this._time
    this.clockNow = performance.now()
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.loop)
    this.emit()
  }

  pause(): void {
    this.playing = false
    this.stopReverse()
    cancelAnimationFrame(this.raf)
    this.rate = 1
    this.update(this._time, false)
    this.emit()
  }

  toggle(): void {
    if (this.isPlaying) this.pause()
    else this.play()
  }

  /** Double speed while the preview is held down; on release, back to 1x or to the pause it was in. */
  hold(on: boolean): void {
    if (on) {
      if (this.heldFrom !== null || this.duration <= 0) return
      this.heldFrom = this.playing
      this.setRate(2)
      if (this.playing) this.emit()
      else this.play()
      return
    }
    if (this.heldFrom === null) return
    const was = this.heldFrom
    this.heldFrom = null
    if (!this.playing) return
    if (was) {
      this.setRate(1)
      this.emit()
    } else this.pause()
  }

  /** The 2x shortcut: plays twice as fast until it is pressed again or playback pauses. */
  toggleDouble(): void {
    if (this.duration <= 0) return
    if (this.playing && this.rate === 2) {
      this.setRate(1)
      this.emit()
      return
    }
    this.setRate(2)
    if (this.playing) this.emit()
    else this.play()
  }

  /** Changes the speed, the clock picking up from where it is now. */
  private setRate(rate: number): void {
    if (this.playing) {
      this.clockTime = this._time
      this.clockNow = performance.now()
    }
    this.rate = rate
    if (this.playing) this.update(this._time, true)
  }

  seek(t: number): void {
    this._time = Math.min(Math.max(0, t), Math.max(0, this.duration))
    if (this.playing) {
      this.clockTime = this._time
      this.clockNow = performance.now()
      // Playing elements must jump too.
      this.update(this._time, true, true)
    } else {
      this.update(this._time, false)
    }
    this.emit()
  }

  step(delta: number): void {
    if (this.isPlaying) this.pause()
    this.seek(this._time + delta)
  }

  /** J and L: play backwards or forwards, faster on each call (up to 4x). Backwards is silent. */
  shuttle(direction: 1 | -1): void {
    if (this.duration <= 0) return
    if (direction === 1) {
      if (this.playing) {
        this.clockTime = this._time
        this.clockNow = performance.now()
        this.rate = Math.min(4, this.rate * 2)
        this.update(this._time, true)
        this.emit()
      } else {
        this.rate = 1
        this.play()
      }
      return
    }
    if (this.reverse) {
      this.reverse = Math.min(4, this.reverse * 2)
      this.emit()
      return
    }
    if (this.playing) this.pause()
    if (this._time <= 0) return
    this.reverse = 1
    this.clockNow = performance.now()
    this.raf = requestAnimationFrame(this.reverseLoop)
    this.emit()
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    for (const v of [...this.voices.values(), ...this.idle]) this.kill(v)
    this.voices.clear()
    this.idle = []
    this.listeners.clear()
  }

  // ---- clock --------------------------------------------------------------------------------------

  private loop = (now: number) => {
    if (!this.playing) return
    // While a picture is still loading (a cut to another file, a slow disk), the clock waits for it.
    const stalled = this.layersAt(this._time).some((c) => {
      const v = this.voices.get(`${roleFor(this.sources.get(c.source))}:${c.id}`)
      return v && v.el instanceof HTMLMediaElement && (v.el.readyState < 3 || v.el.seeking)
    })
    if (stalled) {
      this.clockTime = this._time
      this.clockNow = now
    }
    const t = this.clockTime + ((now - this.clockNow) / 1000) * this.rate * this.base
    if (t >= this.duration) {
      this._time = this.duration
      this.playing = false
      this.rate = 1
      this.update(this._time, false)
      this.emit()
      return
    }
    this._time = t
    this.update(t, true)
    this.raf = requestAnimationFrame(this.loop)
  }

  private reverseLoop = (now: number) => {
    if (!this.reverse) return
    const t = this._time - ((now - this.clockNow) / 1000) * this.reverse * this.base
    this.clockNow = now
    if (t <= 0) {
      this.reverse = 0
      this._time = 0
      this.update(0, false)
      this.emit()
      return
    }
    this._time = t
    this.update(t, false)
    this.raf = requestAnimationFrame(this.reverseLoop)
  }

  private stopReverse(): void {
    if (!this.reverse) return
    this.reverse = 0
    cancelAnimationFrame(this.raf)
  }

  // ---- voices -------------------------------------------------------------------------------------

  /** Puts every element where it must be for time `t`. */
  private update(t: number, playing: boolean, forceSeek = false): void {
    const p = this.project
    const layers = this.layersAt(t)
    const sounds = audioAt(p, t)
    const wanted = new Map<string, { clip: PClip; role: Role; active: boolean; z: number }>()
    const want = (clip: PClip, kind: 'video' | 'audio', active: boolean, z = 0) => {
      const src = this.sources.get(clip.source)
      if (!src) return
      const role: Role = kind === 'audio' ? 'a' : roleFor(src)
      const key = `${role}:${clip.id}`
      if (!wanted.has(key)) wanted.set(key, { clip, role, active, z })
    }
    layers.forEach((c, i) => want(c, 'video', true, layers.length - i))
    for (const c of sounds) want(c, 'audio', true)
    if (playing) {
      // Load ahead what comes next on the tracks that are seen or heard.
      for (const c of p.clips) {
        if (c.at <= t || c.at > t + LOOKAHEAD) continue
        const tr = trackOf(p, c.track)
        if (!tr || tr.off) continue
        want(c, tr.kind, false)
      }
    }

    for (const [key, v] of this.voices) {
      if (!wanted.has(key)) {
        this.voices.delete(key)
        this.release(v)
      }
    }

    for (const [key, w] of wanted) {
      let v = this.voices.get(key)
      if (!v) {
        const got = this.obtain(key, w.role, w.clip.source)
        if (!got) continue
        v = got
        this.voices.set(key, v)
      }
      const { el } = v
      el.classList.toggle('is-active', w.active && w.role !== 'a')
      if (w.role !== 'a') this.place(el as HTMLElement, w.clip, w.z)
      if (!(el instanceof HTMLMediaElement)) continue
      const desired = w.active ? sourceAt(w.clip, t) : w.clip.in
      if (w.role === 'a') el.volume = this._muted ? 0 : Math.min(1, Math.max(0, w.clip.volume))
      if (w.active && playing) {
        el.playbackRate = Math.min(16, this.rate * this.base * speedOf(w.clip))
        if (el.paused) {
          if (Math.abs(el.currentTime - desired) > 0.04) el.currentTime = desired
          el.play().catch(() => {})
        } else if (!el.seeking && (forceSeek || Math.abs(el.currentTime - desired) > DRIFT * el.playbackRate)) {
          el.currentTime = desired
        }
      } else {
        if (!el.paused) el.pause()
        const fps = this.sources.get(w.clip.source)?.media.info.video?.frameRate || 30
        if (Math.abs(el.currentTime - desired) > 0.5 / fps) {
          if (el.seeking) v.pendingSeek = desired
          else {
            v.pendingSeek = null
            el.currentTime = desired
          }
        }
      }
    }
  }

  /** Puts a picture at its place and size in the frame (only touches the style when it changes). */
  private place(el: HTMLElement, clip: PClip, z: number): void {
    const W = this.frameW
    const H = this.frameH
    const r = clipRect(clip, this.sources.get(clip.source), W, H)
    const key = `${r.x / W},${r.y / H},${r.w / W},${r.h / H},${z}`
    if (el.dataset.place === key) return
    el.dataset.place = key
    const s = el.style
    s.left = `${(r.x / W) * 100}%`
    s.top = `${(r.y / H) * 100}%`
    s.width = `${(r.w / W) * 100}%`
    s.height = `${(r.h / H) * 100}%`
    s.zIndex = String(z)
  }

  /** An element for a clip of `sourceId`: one from the pool when there is one, warm and ready. */
  private obtain(key: string, role: Role, sourceId: number): Voice | null {
    const i = this.idle.findIndex((v) => v.role === role && v.sourceId === sourceId)
    if (i >= 0) {
      const [v] = this.idle.splice(i, 1)
      v.key = key
      return v
    }
    const src = this.sources.get(sourceId)
    // A file of a saved project that is missing: its clips stay black until it is dropped again.
    if (!src || src.missing) return null
    let el: Voice['el']
    if (role === 'i') {
      const img = document.createElement('img')
      img.src = src.url
      img.alt = ''
      img.draggable = false
      el = img
      this.element.appendChild(img)
    } else {
      const m = role === 'v' ? document.createElement('video') : document.createElement('audio')
      m.src = src.url
      m.preload = 'auto'
      if (m instanceof HTMLVideoElement) {
        m.muted = true
        m.playsInline = true
        m.disablePictureInPicture = true
        this.element.appendChild(m)
        m.addEventListener('loadedmetadata', () => {
          if (m.videoWidth === 0) this.onError?.(src.file.name)
        })
      }
      m.addEventListener('error', () => this.onError?.(src.file.name))
      el = m
    }
    const v: Voice = { key, role, sourceId, el, pendingSeek: null }
    if (el instanceof HTMLMediaElement) {
      el.addEventListener('seeked', () => {
        if (v.pendingSeek === null) return
        const s = v.pendingSeek
        v.pendingSeek = null
        ;(el as HTMLMediaElement).currentTime = s
      })
    }
    return v
  }

  private release(v: Voice): void {
    v.el.classList.remove('is-active')
    if (v.el instanceof HTMLMediaElement) v.el.pause()
    v.pendingSeek = null
    this.idle.push(v)
    while (this.idle.length > POOL) this.kill(this.idle.shift()!)
  }

  private kill(v: Voice): void {
    if (v.el instanceof HTMLMediaElement) {
      v.el.pause()
      v.el.removeAttribute('src')
      v.el.load()
    }
    v.el.remove()
  }

  private emit(): void {
    for (const l of this.listeners) l()
  }
}

function roleFor(src: Source | undefined): Role {
  return src?.kind === 'image' ? 'i' : 'v'
}
