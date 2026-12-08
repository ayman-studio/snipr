import { FilmMark } from './FilmMark'

export function Wordmark() {
  return (
    <span className="wordmark" aria-label="Snipr">
      <FilmMark size={20} />
      snipr
    </span>
  )
}
