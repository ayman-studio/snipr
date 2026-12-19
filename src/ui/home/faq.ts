import type { IconName } from './HomeSections'

/**
 * The questions of the FAQ section, one line each. Also written into the page's structured data at build
 * time (scripts/prerender.mjs), so search engines read the same answers as visitors.
 */
export const FAQ: { icon: IconName; q: string; a: string }[] = [
  { icon: 'lock', q: 'Do you upload my video?', a: 'No. It never leaves your browser.' },
  { icon: 'film', q: 'Which formats?', a: 'MP4, MOV, WebM, or a sound alone: MP3, WAV, M4A. Your export keeps the same format.' },
  { icon: 'drive', q: 'File size limit?', a: 'None from us. Only your free disk space.' },
  { icon: 'window', q: 'Which browsers?', a: 'Recent Chrome, Edge, Safari, and Firefox on desktop.' },
  { icon: 'phone', q: 'iPhone video won’t play on Windows?', a: 'It’s HEVC. Edge may need Microsoft’s free HEVC extension. You can still cut and export.' },
  { icon: 'gift', q: 'What’s the catch?', a: 'None. Editing runs on your computer, so it stays free. Pro adds the advanced editor and AI.' },
]
