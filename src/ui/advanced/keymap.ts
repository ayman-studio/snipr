// The keyboard of the advanced editor. Defaults are those of Premiere Pro; anyone can change them in
// the shortcuts window (saved in this browser).
//
// A key is written as a "combo": modifiers then the key, e.g. "mod+k", "shift+arrowleft", "?".
// "mod" is Ctrl, or ⌘ on a Mac. For a printed character the character itself already says whether
// Shift was held ("?" rather than "shift+/"), except for letters with Ctrl or Alt ("mod+shift+z").

export type ActionId =
  | 'play'
  | 'shuttleBack'
  | 'stop'
  | 'shuttleForward'
  | 'double'
  | 'frameBack'
  | 'frameForward'
  | 'framesBack'
  | 'framesForward'
  | 'prevEdit'
  | 'nextEdit'
  | 'start'
  | 'end'
  | 'selectTool'
  | 'razorTool'
  | 'split'
  | 'markIn'
  | 'markOut'
  | 'trimStart'
  | 'trimEnd'
  | 'delete'
  | 'deleteOther'
  | 'duplicate'
  | 'selectAll'
  | 'clear'
  | 'undo'
  | 'redo'
  | 'marker'
  | 'snapping'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomFit'
  | 'help'

export interface Action {
  id: ActionId
  label: string
  group: 'playback' | 'editing' | 'timeline'
  keys: string[]
}

export const ACTIONS: Action[] = [
  { id: 'play', label: 'play / pause', group: 'playback', keys: ['space'] },
  { id: 'shuttleBack', label: 'play backwards, again to go faster', group: 'playback', keys: ['j'] },
  { id: 'stop', label: 'stop', group: 'playback', keys: ['k'] },
  { id: 'shuttleForward', label: 'play, again to go faster', group: 'playback', keys: ['l'] },
  { id: 'double', label: 'play at 2x, again for 1x (pausing goes back to 1x)', group: 'playback', keys: ['x'] },
  { id: 'frameBack', label: 'one frame back', group: 'playback', keys: ['arrowleft'] },
  { id: 'frameForward', label: 'one frame forward', group: 'playback', keys: ['arrowright'] },
  { id: 'framesBack', label: 'five frames back', group: 'playback', keys: ['shift+arrowleft'] },
  { id: 'framesForward', label: 'five frames forward', group: 'playback', keys: ['shift+arrowright'] },
  { id: 'prevEdit', label: 'previous cut', group: 'playback', keys: ['arrowup'] },
  { id: 'nextEdit', label: 'next cut', group: 'playback', keys: ['arrowdown'] },
  { id: 'start', label: 'go to the start', group: 'playback', keys: ['home'] },
  { id: 'end', label: 'go to the end', group: 'playback', keys: ['end'] },
  { id: 'selectTool', label: 'selection tool', group: 'editing', keys: ['v'] },
  { id: 'razorTool', label: 'razor tool', group: 'editing', keys: ['c'] },
  { id: 'split', label: 'split at the playhead', group: 'editing', keys: ['mod+k'] },
  { id: 'markIn', label: 'mark in', group: 'editing', keys: ['i'] },
  { id: 'markOut', label: 'mark out', group: 'editing', keys: ['o'] },
  { id: 'trimStart', label: 'trim the start up to the playhead', group: 'editing', keys: ['q'] },
  { id: 'trimEnd', label: 'trim the end from the playhead', group: 'editing', keys: ['w'] },
  { id: 'delete', label: 'delete the selection, or between in and out', group: 'editing', keys: ['delete', 'backspace'] },
  { id: 'deleteOther', label: 'delete, the other way round for the gap', group: 'editing', keys: ['shift+delete', 'shift+backspace'] },
  { id: 'duplicate', label: 'duplicate', group: 'editing', keys: ['mod+d'] },
  { id: 'selectAll', label: 'select everything', group: 'editing', keys: ['mod+a'] },
  { id: 'clear', label: 'clear the selection, then the marks', group: 'editing', keys: ['escape'] },
  { id: 'undo', label: 'undo', group: 'editing', keys: ['mod+z'] },
  { id: 'redo', label: 'redo', group: 'editing', keys: ['mod+shift+z', 'mod+y'] },
  { id: 'marker', label: 'add a marker', group: 'timeline', keys: ['m'] },
  { id: 'snapping', label: 'snapping on / off', group: 'timeline', keys: ['s'] },
  { id: 'zoomIn', label: 'zoom in', group: 'timeline', keys: ['2', 'é', '+', '='] },
  { id: 'zoomOut', label: 'zoom out', group: 'timeline', keys: ['1', '&', '-'] },
  { id: 'zoomFit', label: 'show everything', group: 'timeline', keys: ['\\'] },
  { id: 'help', label: 'this list', group: 'timeline', keys: ['?'] },
]

const STORAGE = 'snipr:keys'
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** The key pressed, as a combo. Null for a modifier alone. */
export function comboOf(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead', 'Unidentified'].includes(e.key)) return null
  const mod = isMac ? e.metaKey : e.ctrlKey
  const char = e.key.length === 1
  const key = e.key === ' ' ? 'space' : e.key.toLowerCase()
  const letter = /^[a-z]$/.test(key)
  let combo = ''
  if (mod) combo += 'mod+'
  if (e.altKey) combo += 'alt+'
  if (e.shiftKey && (!char || ((mod || e.altKey) && letter) || key === 'space')) combo += 'shift+'
  return combo + key
}

const NAMES: Record<string, string> = {
  space: 'Space',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  delete: 'Del',
  backspace: '⌫',
  escape: 'Esc',
  home: 'Home',
  end: 'End',
  enter: 'Enter',
  tab: 'Tab',
  pageup: 'PgUp',
  pagedown: 'PgDn',
}

/** "mod+shift+z" -> ["Ctrl", "⇧", "Z"]. */
export function keyCaps(combo: string): string[] {
  const parts = combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+')
  return parts.map((p) => {
    if (p === 'mod') return isMac ? '⌘' : 'Ctrl'
    if (p === 'shift') return '⇧'
    if (p === 'alt') return isMac ? '⌥' : 'Alt'
    if (NAMES[p]) return NAMES[p]
    return p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)
  })
}

// ---- bindings, shared by the editor and the shortcuts window ------------------------------------------

type Bindings = Record<ActionId, string[]>

const defaults = (): Bindings => Object.fromEntries(ACTIONS.map((a) => [a.id, a.keys])) as Bindings

function load(): Bindings {
  const b = defaults()
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE) ?? '{}') as Partial<Bindings>
    for (const a of ACTIONS) if (Array.isArray(saved[a.id])) b[a.id] = saved[a.id]!.filter((k) => typeof k === 'string')
  } catch {
    // Unreadable: the defaults.
  }
  return b
}

let bindings: Bindings = load()
let byCombo = index(bindings)
const listeners = new Set<() => void>()

function index(b: Bindings): Map<string, ActionId> {
  const m = new Map<string, ActionId>()
  for (const a of ACTIONS) for (const k of b[a.id]) if (!m.has(k)) m.set(k, a.id)
  return m
}

function save(next: Bindings): void {
  bindings = next
  byCombo = index(next)
  try {
    const changed = Object.fromEntries(ACTIONS.filter((a) => next[a.id].join() !== a.keys.join()).map((a) => [a.id, next[a.id]]))
    if (Object.keys(changed).length) localStorage.setItem(STORAGE, JSON.stringify(changed))
    else localStorage.removeItem(STORAGE)
  } catch {
    // Best effort.
  }
  for (const l of listeners) l()
}

export const keymap = {
  subscribe(l: () => void): () => void {
    listeners.add(l)
    return () => listeners.delete(l)
  },
  /** Changes on every rebinding (for useSyncExternalStore). */
  snapshot: (): Bindings => bindings,
  keysOf: (id: ActionId): string[] => bindings[id],
  actionOf: (combo: string): ActionId | undefined => byCombo.get(combo),
  isDefault: (id: ActionId): boolean => bindings[id].join() === ACTIONS.find((a) => a.id === id)!.keys.join(),
  /** Gives `combo` to `id` alone; returns the action that had it before, if any. */
  rebind(id: ActionId, combo: string): ActionId | undefined {
    const previous = byCombo.get(combo)
    const next = { ...bindings }
    if (previous && previous !== id) next[previous] = next[previous].filter((k) => k !== combo)
    next[id] = [combo]
    save(next)
    return previous !== id ? previous : undefined
  },
  reset(id?: ActionId): void {
    if (!id) return save(defaults())
    save({ ...bindings, [id]: ACTIONS.find((a) => a.id === id)!.keys })
  },
}

/** "Split at the playhead (Ctrl+K)": the label of a button with its current key. */
export function withKey(label: string, id: ActionId): string {
  const k = bindings[id][0]
  return k ? `${label} (${keyCaps(k).join('+')})` : label
}
