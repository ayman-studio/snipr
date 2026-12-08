import { useId } from 'react'

const STRIP = 'M1.5 16.5C6.5 16.5 8 11.5 12 12S17.5 7.5 22.5 7.5'

/**
 * The Snipr mark, flat: a strip of film that rises like a wave, with its perforations along both
 * edges, cut in two by one slanted cut. Same idea as the 3D strip in the hero (`film3d/`) and as
 * `public/favicon.svg`.
 */
export function FilmMark({ size = 20, className }: { size?: number; className?: string }) {
  const mask = useId()
  return (
    <svg className={className} viewBox="0 0 24 24" width={size} height={size} fill="none" aria-hidden="true">
      <mask id={mask}>
        <path d={STRIP} stroke="#fff" strokeWidth="8.6" />
        <g stroke="#000" strokeWidth="1.4" strokeDasharray="1.5 2">
          <path d={STRIP} transform="translate(0 -2.9)" />
          <path d={STRIP} transform="translate(0 2.9)" />
        </g>
        <path d="M9 4 15 20" stroke="#000" strokeWidth="1.5" />
      </mask>
      <rect width="24" height="24" fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  )
}
