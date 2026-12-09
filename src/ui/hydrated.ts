import { useSyncExternalStore } from 'react'

const never = () => () => {}

/**
 * False while the home page that was prerendered at build time is being picked up by React (and while
 * it is prerendered), true right after. What depends on this browser (the canvases of the home page,
 * the saved edit) is only drawn once it is true, so the prerendered page and the first render always
 * match.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(never, () => true, () => false)
}
