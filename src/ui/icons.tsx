// Line icons drawn for Snipr (24px grid, 2px stroke).

import type React from 'react'

export function PlayIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1A.8.8 0 0 0 7 4.8Z" fill="currentColor" />
    </svg>
  )
}

export function PauseIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
      <rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" />
    </svg>
  )
}

export function ScissorsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M8.6 7.6 20 18M8.6 16.4 20 6" />
    </svg>
  )
}

/** A waveform with its quiet ends cut away: "remove silences". */
export function SilenceIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M2.5 12h3M9 8v8M12 5v14M15 8v8M18.5 12h3" />
    </svg>
  )
}

export function CaptionsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M7 13.5h4M13.5 13.5H17M7 16h7" />
    </svg>
  )
}

/** A speedometer: playback speed. */
export function SpeedIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M4.5 17.5a8.5 8.5 0 1 1 15 0" />
      <path d="m12 13.5 4-4.5" />
      <circle cx="12" cy="14" r="1" fill="currentColor" />
    </svg>
  )
}

/** Two arrows, shown on the preview while it plays at 2x. */
export function FastIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M3 6.5v11l8-5.5zM12 6.5v11l8-5.5z" />
    </svg>
  )
}

export function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5" />
    </svg>
  )
}

export function UndoIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

export function PanelsIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" {...stroke} aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M3 14.5h18M9 4v10.5" />
    </svg>
  )
}

export function PointerIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="m5 3.5 5.2 16 2.6-6.7 6.7-2.6Z" />
    </svg>
  )
}

export function RazorIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M4 16.5 15.5 5l4 4L8 20.5H4Z" />
      <path d="m12.5 8 4 4" />
    </svg>
  )
}

export function MagnetIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0Z" />
      <path d="M5 8h4M15 8h4" />
    </svg>
  )
}

export function SkipIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <rect x="5" y="5" width="2.4" height="14" rx="1" fill="currentColor" />
      <path d="M19 5.9v12.2a.7.7 0 0 1-1.1.6l-8.6-6.1a.7.7 0 0 1 0-1.2l8.6-6.1a.7.7 0 0 1 1.1.6Z" fill="currentColor" />
    </svg>
  )
}

export function StepIcon({ flip = false }: { flip?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true" style={flip ? { transform: 'scaleX(-1)' } : undefined}>
      <path d="m14 6-6 6 6 6" />
    </svg>
  )
}

export function KeyboardIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" {...stroke} aria-hidden="true">
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      <path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M8 14h8" />
    </svg>
  )
}

export function FitIcon() {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" {...stroke} aria-hidden="true">
      <path d="M4 6v12M20 6v12M8 12h8M10.5 9.5 8 12l2.5 2.5M13.5 9.5 16 12l-2.5 2.5" />
    </svg>
  )
}

type IconProps = { size?: number }

const icon = (size: number, children: React.ReactNode) => (
  <svg viewBox="0 0 24 24" width={size} height={size} {...stroke} aria-hidden="true">
    {children}
  </svg>
)

export const EyeIcon = ({ size = 15, off = false }: IconProps & { off?: boolean }) =>
  icon(
    size,
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12Z" />
      <circle cx="12" cy="12" r="2.8" />
      {off && <path d="M4 20 20 4" />}
    </>,
  )

export const LockIcon = ({ size = 15, open = false }: IconProps & { open?: boolean }) =>
  icon(
    size,
    <>
      <rect x="5" y="10.5" width="14" height="10" rx="2" />
      <path d={open ? 'M8.5 10.5V7.5a3.5 3.5 0 0 1 6.8-1.2' : 'M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3'} />
    </>,
  )

export const SpeakerIcon = ({ size = 15, off = false }: IconProps & { off?: boolean }) =>
  icon(
    size,
    <>
      <path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z" />
      {off ? <path d="m16 9.5 5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.3 6.5a8 8 0 0 1 0 11" />}
    </>,
  )

export const MarkerIcon = ({ size = 17 }: IconProps) => icon(size, <path d="M6 3.5h12v12.5l-6 4.5-6-4.5Z" />)

export const DuplicateIcon = ({ size = 17 }: IconProps) =>
  icon(
    size,
    <>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </>,
  )

/** Trim the start (left) or the end (right) of a clip up to the playhead. */
export const TrimIcon = ({ size = 17, end = false }: IconProps & { end?: boolean }) =>
  icon(
    size,
    <g style={end ? { transform: 'scaleX(-1)', transformOrigin: '12px 12px' } : undefined}>
      <path d="M12 3v18" />
      <path d="M15 7h4.5a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H15" />
      <path d="M3 9.5 6.5 12 3 14.5" />
    </g>,
  )

export const RippleIcon = ({ size = 17 }: IconProps) =>
  icon(
    size,
    <>
      <rect x="2.5" y="8" width="7" height="8" rx="1.5" />
      <rect x="14.5" y="8" width="7" height="8" rx="1.5" />
      <path d="M12 5v14" strokeDasharray="2 2.5" />
    </>,
  )

export const ImportIcon = ({ size = 17 }: IconProps) =>
  icon(
    size,
    <>
      <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5" />
      <path d="M4.5 15.5v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" />
    </>,
  )

export const MediaIcon = ({ size = 20 }: IconProps) =>
  icon(
    size,
    <>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m10 9.2 4.8 2.8-4.8 2.8Z" />
    </>,
  )

export const MusicIcon = ({ size = 20 }: IconProps) =>
  icon(
    size,
    <>
      <path d="M9 17.5V5.5l11-2v12" />
      <circle cx="6.5" cy="17.5" r="2.5" />
      <circle cx="17.5" cy="15.5" r="2.5" />
    </>,
  )

export const TextIcon = ({ size = 20 }: IconProps) => icon(size, <path d="M5 6.5V4.5h14v2M12 4.5v15M9 19.5h6" />)

export const SparkIcon = ({ size = 20 }: IconProps) =>
  icon(size, <path d="M12 3.5c.6 4.4 2.3 6.4 6.5 7-4.2.6-5.9 2.6-6.5 7-.6-4.4-2.3-6.4-6.5-7 4.2-.6 5.9-2.6 6.5-7ZM19 17v4M17 19h4" />)

export const TransitionIcon = ({ size = 20 }: IconProps) =>
  icon(
    size,
    <>
      <rect x="2.5" y="6" width="9" height="12" rx="2" />
      <path d="M15 6h4.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H15" strokeDasharray="2.2 2.4" />
      <path d="M9 12h7M13.5 9.5 16 12l-2.5 2.5" />
    </>,
  )

export const FullscreenIcon = ({ size = 16 }: IconProps) => icon(size, <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />)

export const LinkIcon = ({ size = 15, broken = false }: IconProps & { broken?: boolean }) =>
  icon(
    size,
    broken ? (
      <path d="M9.5 6.5 11 5a4.2 4.2 0 0 1 6 6l-1.5 1.5M14.5 17.5 13 19a4.2 4.2 0 0 1-6-6l1.5-1.5M4 4l3 3M20 20l-3-3" />
    ) : (
      <path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1" />
    ),
  )

export const PlusIcon = ({ size = 15 }: IconProps) => icon(size, <path d="M12 5v14M5 12h14" />)

export const CloseIcon = ({ size = 14 }: IconProps) => icon(size, <path d="M6 6l12 12M18 6 6 18" />)

export const ImageIcon = ({ size = 20 }: IconProps) =>
  icon(
    size,
    <>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <circle cx="9" cy="10" r="1.8" />
      <path d="m4 18 5.5-5 4 3.5 2.5-2 4 3.5" />
    </>,
  )

export const EmptyIcon = ({ size = 34 }: IconProps) =>
  icon(
    size,
    <>
      <path d="M3.5 13.5 6 6.5h12l2.5 7v4a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" />
      <path d="M3.5 13.5h5l1.2 2h4.6l1.2-2h5" />
    </>,
  )
