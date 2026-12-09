import { useEffect, useRef } from 'react'

/**
 * The little tags that follow the pointer over buttons, in place of the browser's tooltips.
 * Any element with a `data-tip` gets one. A key written at the end in brackets, "split (Ctrl+K)",
 * is shown as key caps. Mouse only: nothing on touch screens.
 */
export function Tips() {
  const tag = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = tag.current!
    let current: HTMLElement | null = null
    let timer = 0
    let x = 0
    let y = 0

    const place = () => {
      const w = el.offsetWidth
      const h = el.offsetHeight
      let left = x + 14
      let top = y + 20
      if (left + w > window.innerWidth - 8) left = x - w - 10
      if (top + h > window.innerHeight - 8) top = y - h - 12
      el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`
    }

    const fill = (text: string) => {
      const m = /^(.*?)\s*\(([^()]{1,16})\)$/.exec(text)
      el.replaceChildren()
      const label = document.createElement('span')
      label.textContent = m ? m[1] : text
      el.append(label)
      if (m) {
        const keys = m[2] === '+' ? ['+'] : m[2].split(/\+(?!$)/)
        for (const k of keys) {
          const kbd = document.createElement('kbd')
          kbd.textContent = k
          el.append(kbd)
        }
      }
    }

    const hide = () => {
      clearTimeout(timer)
      current = null
      el.classList.remove('is-on')
    }

    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const target = (e.target as Element | null)?.closest<HTMLElement>('[data-tip]') ?? null
      if (target === current) return
      hide()
      if (!target) return
      current = target
      timer = window.setTimeout(() => {
        if (current !== target || !target.isConnected) return
        fill(target.dataset.tip ?? '')
        el.dataset.shown = target.dataset.tip
        place()
        el.classList.add('is-on')
      }, 220)
    }

    const move = (e: PointerEvent) => {
      x = e.clientX
      y = e.clientY
      if (el.classList.contains('is-on')) {
        // The text can change under the pointer (play / pause).
        if (current && current.dataset.tip !== el.dataset.shown) {
          fill(current.dataset.tip ?? '')
          el.dataset.shown = current.dataset.tip
        }
        place()
      }
    }

    window.addEventListener('pointerover', over)
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerdown', hide)
    window.addEventListener('keydown', hide)
    window.addEventListener('wheel', hide, { passive: true })
    document.documentElement.addEventListener('pointerleave', hide)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerover', over)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerdown', hide)
      window.removeEventListener('keydown', hide)
      window.removeEventListener('wheel', hide)
      document.documentElement.removeEventListener('pointerleave', hide)
    }
  }, [])

  return <div className="tip" ref={tag} aria-hidden="true" />
}
