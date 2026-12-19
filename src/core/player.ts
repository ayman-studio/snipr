// Preview playback of the edited timeline.
//
// Why <video> and not a WebCodecs + WebGL renderer (yet): for a single source with cuts, the browser's
// own player is the smoothest thing available. It uses the hardware decoder, streams the file from
// disk without loading it in RAM, and keeps audio in sync for free. A WebCodecs renderer becomes worth
// it once we composite several sources or apply effects; this class is the seam where it will plug in.
//
// Cuts are played seamlessly with two <video> elements on the same file: while one plays, the other
// waits, already seeked to the start of the next jump. At the cut we swap them, so there is no seek
// stall on screen.

import { type Clip, clipLength, clipOffset, isContiguous, locate, rateOf } from './edit'

/** Called when play/pause/mute state changes. Time is not pushed: read `player.time` in a rAF loop. */
type Listener = () => void

/** How early (in seconds) we leave a clip, to avoid showing a frame that was cut out. */
const END_GUARD = 0.012

export class Player {
  readonly element: HTMLDivElement
  private videos: [HTMLVideoElement, HTMLVideoElement]
  private activeSlot = 0
  private clips: readonly Clip[] = []
  private index = 0
  /** Index of the clip the standby video is parked on, or -1. */
  private standbyIndex = -1
  private playing = false
  private raf = 0
  private pendingSeek: number | null = null
  private listeners = new Set<Listener>()
  private _time = 0
  private _muted = false
  /** Playback speed chosen in the speed menu: for watching only, never part of the edit. */
  private base = 1
  /** Forward playback speed on top of it, for a moment (1, 2 or 4): J/L, X, the held preview. */
  private rate = 1
  /** Speed of the backwards shuttle (1, 2 or 4), or 0 when not shuttling backwards. */
  private reverse = 0
  private reverseLast = 0
  /** While the preview is held down at double speed: whether it was playing before. Null when not held. */
  private heldFrom: boolean | null = null
  onError: ((message: string) => void) | null = null

  /** `sound`: the file has no picture, so there is nothing to show (and nothing wrong with showing nothing). */
  constructor(url: string, sound = false) {
    this.element = document.createElement('div')
    this.element.className = 'player'
    const make = () => {
      const v = document.createElement('video')
      v.src = url
      v.preload = 'auto'
      v.playsInline = true
      v.disablePictureInPicture = true
      v.addEventListener('seeked', this.onSeeked)
      v.addEventListener('error', this.onVideoError)
      this.element.appendChild(v)
      return v
    }
    this.videos = [make(), make()]
    // A file whose audio plays but whose video codec the browser can't decode (HEVC in some browsers)
    // doesn't raise an error: it just has no picture. Detect that case.
    this.videos[0].addEventListener('loadedmetadata', () => {
      if (!sound && this.videos[0].videoWidth === 0) this.onError?.('unsupported')
    })
    this.videos[0].classList.add('is-active')
    this.videos[1].muted = true
  }

  private get active() {
    return this.videos[this.activeSlot]
  }
  private get standby() {
    return this.videos[1 - this.activeSlot]
  }

  get isPlaying(): boolean {
    return this.playing || this.reverse > 0
  }

  /** Signed playback speed: 0 when stopped, 2 at double speed, -1 when shuttling backwards. */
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
    this.base = speed
    this.setRate(this.rate)
    this.emit()
  }

  get muted(): boolean {
    return this._muted
  }

  set muted(m: boolean) {
    this._muted = m
    this.active.muted = m
    this.emit()
  }

  toggleMute(): void {
    this.muted = !this._muted
  }

  /** Current timeline time, in seconds. */
  get time(): number {
    return this._time
  }

  get duration(): number {
    let d = 0
    for (const c of this.clips) d += clipLength(c)
    return d
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }

  setClips(clips: readonly Clip[]): void {
    this.clips = clips
    this.seek(Math.min(this._time, this.duration))
  }

  play(): void {
    if (this.clips.length === 0) return
    if (this.reverse) {
      this.reverse = 0
      cancelAnimationFrame(this.raf)
    }
    if (this._time >= this.duration - 0.02) this.seek(0)
    this.playing = true
    this.active.muted = this._muted
    this.active.playbackRate = this.speedOf(this.index)
    this.active.play().catch(() => {
      this.playing = false
      this.emit()
    })
    this.loop()
    this.emit()
  }

  pause(): void {
    const wasForward = this.playing
    this.playing = false
    this.reverse = 0
    this.active.pause()
    cancelAnimationFrame(this.raf)
    // Backwards, the time is driven by seeks: the video may still be catching up, so don't read it.
    if (wasForward) this.syncTimeFromVideo()
    this.setRate(1)
    this.emit()
  }

  /**
   * J and L of the editing keyboards. Forward: plays, then doubles the speed on each call (up to 4x).
   * Backward: the same, in reverse. The browser can't play a video backwards, so reverse is a fast
   * series of seeks, without sound.
   */
  shuttle(direction: 1 | -1): void {
    if (this.clips.length === 0) return
    if (direction === 1) {
      if (this.playing) {
        this.setRate(Math.min(4, this.rate * 2))
        this.emit()
      } else {
        this.setRate(1)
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
    this.reverseLast = performance.now()
    this.raf = requestAnimationFrame(this.reverseLoop)
    this.emit()
  }

  toggle(): void {
    if (this.playing) this.pause()
    else this.play()
  }

  /**
   * Double speed while the preview is held down, like on video sites: it plays at 2x (starting if it was
   * paused), and on release goes back to how it was: playing at 1x, or paused.
   */
  hold(on: boolean): void {
    if (on) {
      if (this.heldFrom !== null || this.clips.length === 0) return
      this.heldFrom = this.playing
      this.setRate(2)
      if (this.playing) this.emit()
      else this.play()
      return
    }
    if (this.heldFrom === null) return
    const was = this.heldFrom
    this.heldFrom = null
    // Paused or at the end in the meantime: the speed is already back to 1x.
    if (!this.playing) return
    if (was) {
      this.setRate(1)
      this.emit()
    } else this.pause()
  }

  /** The 2x shortcut: plays twice as fast until it is pressed again or playback pauses. */
  toggleDouble(): void {
    if (this.clips.length === 0) return
    if (this.playing && this.rate === 2) {
      this.setRate(1)
      this.emit()
      return
    }
    this.setRate(2)
    if (this.playing) this.emit()
    else this.play()
  }

  /** Moves to timeline time `t`. Rapid calls (scrubbing) are coalesced so seeks never pile up. */
  seek(t: number): void {
    const loc = locate(this.clips, Math.max(0, t))
    if (!loc) return
    this._time = loc.offset + (loc.sourceTime - loc.clip.start) / rateOf(loc.clip)
    this.index = loc.index
    const v = this.active
    v.playbackRate = this.speedOf(loc.index)
    if (v.seeking && !this.playing) {
      this.pendingSeek = loc.sourceTime
    } else {
      this.pendingSeek = null
      v.currentTime = loc.sourceTime
    }
    this.parkStandby()
    this.emit()
  }

  /** Steps by `delta` seconds of timeline time (used for frame stepping). */
  step(delta: number): void {
    if (this.playing) this.pause()
    this.seek(Math.min(Math.max(0, this._time + delta), Math.max(0, this.duration - 0.001)))
  }

  destroy(): void {
    cancelAnimationFrame(this.raf)
    for (const v of this.videos) {
      v.pause()
      v.removeAttribute('src')
      v.load()
    }
    this.listeners.clear()
  }

  private setRate(rate: number): void {
    this.rate = rate
    this.active.playbackRate = this.speedOf(this.index)
    if (this.standbyIndex >= 0) this.standby.playbackRate = this.speedOf(this.standbyIndex)
  }

  /** The element's playback rate for clip `i`: the clip's own speed, the playback speed and the J/L shuttle. */
  private speedOf(i: number): number {
    const c = this.clips[i]
    return Math.min(16, this.rate * this.base * (c ? rateOf(c) : 1))
  }

  private reverseLoop = () => {
    if (!this.reverse) return
    const now = performance.now()
    const t = this._time - ((now - this.reverseLast) / 1000) * this.reverse * this.base
    this.reverseLast = now
    if (t <= 0) {
      this.reverse = 0
      this.seek(0)
      return
    }
    this.seek(t)
    this.raf = requestAnimationFrame(this.reverseLoop)
  }

  private onSeeked = (e: Event) => {
    if (e.target !== this.active) return
    if (this.pendingSeek !== null) {
      const s = this.pendingSeek
      this.pendingSeek = null
      this.active.currentTime = s
    }
  }

  private onVideoError = (e: Event) => {
    const v = e.target as HTMLVideoElement
    if (v !== this.active || !this.onError) return
    const code = v.error?.code
    this.onError(
      code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED || code === MediaError.MEDIA_ERR_DECODE
        ? 'unsupported'
        : (v.error?.message ?? 'unknown'),
    )
  }

  /** Parks the standby video at the start of the next clip that requires a jump in the source. */
  private parkStandby(): void {
    let j = this.index + 1
    while (j < this.clips.length && isContiguous(this.clips[j - 1], this.clips[j])) j++
    if (j >= this.clips.length) {
      this.standbyIndex = -1
      return
    }
    if (this.standbyIndex === j && Math.abs(this.standby.currentTime - this.clips[j].start) < 1e-3) return
    this.standbyIndex = j
    this.standby.pause()
    this.standby.muted = true
    this.standby.playbackRate = this.speedOf(j)
    this.standby.currentTime = this.clips[j].start
  }

  private syncTimeFromVideo(): void {
    const clip = this.clips[this.index]
    if (!clip) return
    const local = Math.min(Math.max((this.active.currentTime - clip.start) / rateOf(clip), 0), clipLength(clip))
    this._time = clipOffset(this.clips, this.index) + local
  }

  private loop = () => {
    if (!this.playing) return
    const v = this.active
    let clip = this.clips[this.index]
    // Walk through contiguous clips without touching the video: the source keeps playing.
    while (clip && v.currentTime >= clip.end - END_GUARD && this.clips[this.index + 1] && isContiguous(clip, this.clips[this.index + 1])) {
      this.index++
      clip = this.clips[this.index]
    }
    if (clip && (v.currentTime >= clip.end - END_GUARD || v.ended)) {
      const next = this.index + 1
      if (next >= this.clips.length) {
        // End of the edit.
        this.playing = false
        v.pause()
        this.setRate(1)
        this._time = this.duration
        this.emit()
        return
      }
      this.jumpTo(next)
    }
    this.syncTimeFromVideo()
    this.raf = requestAnimationFrame(this.loop)
  }

  private jumpTo(next: number): void {
    const target = this.clips[next]
    const outgoing = this.active
    if (this.standbyIndex === next) {
      // Seamless swap: the standby already shows the first frame of the next clip.
      this.activeSlot = 1 - this.activeSlot
      const incoming = this.active
      incoming.muted = this._muted
      incoming.playbackRate = this.speedOf(next)
      incoming.classList.add('is-active')
      outgoing.classList.remove('is-active')
      incoming.play().catch(() => {})
      outgoing.pause()
      outgoing.muted = true
    } else {
      outgoing.currentTime = target.start
      outgoing.playbackRate = this.speedOf(next)
    }
    this.index = next
    this.standbyIndex = -1
    this.parkStandby()
  }

  private emit(): void {
    for (const l of this.listeners) l()
  }
}
