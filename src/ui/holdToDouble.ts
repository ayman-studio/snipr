// Press and hold the right half of the preview to play at double speed, like on video sites. Release and
// it goes back to how it was. A short click stays a click (play / pause in the simple editor, selection
// in the advanced one); moving the pointer before the hold kicks in leaves it to a drag.

import { type RefObject, useEffect } from 'react'

interface Holdable {
  hold(on: boolean): void
}

/** How long the pointer must stay down before the speed doubles, in ms. */
const HOLD_MS = 350
/** Moving further than this before the hold cancels it (it was a drag). */
const SLOP = 8

export function useHoldToDouble(ref: RefObject<HTMLElement | null>, player: Holdable): void {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    let timer = 0
    let pointer = -1
    let x = 0
    let y = 0
    let held = false
    /** The click that ends a hold must not also play / pause or select. */
    let swallow = false

    const reset = () => {
      clearTimeout(timer)
      timer = 0
      pointer = -1
    }
    const down = (e: PointerEvent) => {
      swallow = false
      if (!e.isPrimary || e.button !== 0) return
      const r = el.getBoundingClientRect()
      if (e.clientX < r.left + r.width / 2) return
      reset()
      pointer = e.pointerId
      x = e.clientX
      y = e.clientY
      timer = window.setTimeout(() => {
        timer = 0
        held = true
        swallow = true
        player.hold(true)
      }, HOLD_MS)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointer || !timer) return
      if (Math.hypot(e.clientX - x, e.clientY - y) > SLOP) reset()
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointer) return
      reset()
      if (held) {
        held = false
        player.hold(false)
        // A long touch may end with no click at all: don't keep swallowing the next one.
        setTimeout(() => (swallow = false), 400)
      }
    }
    const click = (e: MouseEvent) => {
      if (!swallow) return
      swallow = false
      e.stopPropagation()
      e.preventDefault()
    }
    // A long touch would open the browser's menu on the video.
    const menu = (e: Event) => {
      if (held || timer) e.preventDefault()
    }

    el.addEventListener('pointerdown', down, true)
    el.addEventListener('click', click, true)
    el.addEventListener('contextmenu', menu)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    window.addEventListener('blur', blurUp)
    function blurUp() {
      if (pointer < 0 && !held) return
      reset()
      if (held) {
        held = false
        player.hold(false)
      }
    }
    return () => {
      reset()
      if (held) player.hold(false)
      el.removeEventListener('pointerdown', down, true)
      el.removeEventListener('click', click, true)
      el.removeEventListener('contextmenu', menu)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
      window.removeEventListener('blur', blurUp)
    }
  }, [ref, player])
}
