/** What the "what's new" link shows, newest first. Add an entry when the version in package.json moves. */
export const CHANGELOG: { version: string; date: string; changes: string[] }[] = [
  {
    version: '0.1.0',
    date: '2026-12-08',
    changes: [
      'First prototype: drop a video, cut out the parts you don’t want, export.',
      'Fast export with no re-encoding and no quality loss, or frame-accurate export.',
      'Undo and redo, and your cuts are saved in your browser.',
      'Everything runs on your device: your video is never uploaded.',
    ],
  },
]
