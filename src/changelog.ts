/** What the "what's new" link shows, newest first. Add an entry when the version in package.json moves. */
export const CHANGELOG: { version: string; date: string; changes: string[] }[] = [
  {
    version: '0.2.0',
    date: '2026-12-19',
    changes: [
      'Sounds too: drop an MP3, a WAV, an M4A, an OGG or a FLAC, with no video, and cut it on its waveform.',
      'A sound exports in its own format, exact to the sample or copied as is, or as an MP3, a WAV or an M4A.',
    ],
  },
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
