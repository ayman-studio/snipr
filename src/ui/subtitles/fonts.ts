import geistLatin from '@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url'

/** The font files the render worker loads to burn the subtitles in (it doesn't see the page's fonts). */
export const captionFonts = () => [new URL(geistLatin, location.href).href]
