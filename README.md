# Snipr

**Drop a video. Cut. Download. That's it.**

A video editor that runs entirely in your browser. No upload, no account, no watermark: the file never leaves your device.

## Run it locally

Requires Node.js 20 or later.

```sh
npm install
npm run dev
```

Then open http://localhost:5173 and drop a video on the page.

## How to use

- **Drag** across a passage on the timeline, then press **Delete** to remove it.
- **S** splits at the playhead. Click a piece, then **Delete** to remove it.
- **Space** plays and pauses. **←/→** step one frame, **Shift+←/→** one second.
- **⌘Z / Ctrl+Z** undoes, **⇧⌘Z / Ctrl+Y** redoes. **+/−** or pinch zooms the timeline.
- **Export** downloads the result in the same format as the source. Your cuts are saved in the browser, so reopening the same file brings them back.

### Sounds

Drop a sound alone (MP3, WAV, M4A, OGG, FLAC) and it opens the same way, with its waveform in place of the picture. It exports in its own format: an MP3 stays an MP3.

- **Exact** (default): the sound is cut to the sample and encoded again at the same bitrate, with a few milliseconds of fade on each side of a cut so it doesn't click. WAV and FLAC stay lossless.
- **Fast, lossless**: the sound is copied as it is; a cut moves by a hundredth of a second or so.
- **Another format**: MP3, WAV or M4A.

### Export modes

- **Fast, original quality** (default): the video is copied without re-encoding, so export takes seconds and loses nothing. Each cut moves to the nearest keyframe (on phone footage, within about a second). The export menu shows how far.
- **Frame-exact**: the video is re-encoded so cuts land on the exact frame. Slower, needs WebCodecs encoding.

## Browser support

- **Chrome / Edge** (desktop): everything. HEVC (iPhone) preview needs hardware support, which most Macs and recent Windows PCs have.
- **Safari 26+**: everything, including HEVC.
- **Firefox 130+**: H.264, VP9 and AV1. HEVC preview depends on your system; when it can't play, the file can still be cut and exported.

## How it works

- Preview plays the original file with two `<video>` elements (hardware decoding, streamed from disk). While one plays, the other waits at the next cut, so cuts play back without a stall.
- File reading, thumbnails, waveform and export run in Web Workers with [Mediabunny](https://mediabunny.dev) (MPL-2.0), so the interface never freezes.
- Exports are streamed to the browser's private storage (OPFS), then downloaded: even a multi-gigabyte export never has to fit in memory.
- Browsers can't encode MP3 or FLAC, so those are written with [LAME](https://lame.sourceforge.io) (LGPL) and [libFLAC](https://xiph.org/flac/) (BSD), compiled to WebAssembly and packaged by Mediabunny (`@mediabunny/mp3-encoder`, `@mediabunny/flac-encoder`). They are only fetched when such a file is exported.
- An MP3 has no index, so a browser's player lands beside the time it is asked for. To hear exactly what the export will cut, an MP3 is played from a copy repacked as an MP4, in memory, without re-encoding.

## License

[AGPL-3.0](LICENSE)
