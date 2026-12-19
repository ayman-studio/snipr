import {
  AdtsInputFormat,
  AdtsOutputFormat,
  FlacInputFormat,
  FlacOutputFormat,
  type InputFormat,
  MatroskaInputFormat,
  MkvOutputFormat,
  MovOutputFormat,
  Mp3InputFormat,
  Mp3OutputFormat,
  Mp4OutputFormat,
  OggInputFormat,
  OggOutputFormat,
  type OutputFormat,
  QuickTimeInputFormat,
  WaveInputFormat,
  WavOutputFormat,
  WebMInputFormat,
  WebMOutputFormat,
} from 'mediabunny'

/** Export keeps the source container: an iPhone .mov stays a .mov, an .mp4 stays an .mp4. */
export function outputFormatFor(input: InputFormat): OutputFormat {
  // Metadata at the end of the file: fastest, least memory, written straight to disk.
  if (input instanceof QuickTimeInputFormat) return new MovOutputFormat({ fastStart: false })
  if (input instanceof WebMInputFormat) return new WebMOutputFormat()
  if (input instanceof MatroskaInputFormat) return new MkvOutputFormat()
  return new Mp4OutputFormat({ fastStart: false })
}

/** A sound file to write: its container, and the extension and type its file gets. */
export interface AudioOutput {
  format: OutputFormat
  extension: string
  mimeType: string
}

export const mp3Output = (): AudioOutput => ({ format: new Mp3OutputFormat(), extension: '.mp3', mimeType: 'audio/mpeg' })
export const wavOutput = (): AudioOutput => ({ format: new WavOutputFormat(), extension: '.wav', mimeType: 'audio/wav' })
/** AAC in an MP4 file, named the way music players expect it. */
export const m4aOutput = (): AudioOutput => ({ format: new Mp4OutputFormat({ fastStart: false }), extension: '.m4a', mimeType: 'audio/mp4' })

/** A sound keeps its container too: an MP3 stays an MP3, a WAV stays a WAV. */
export function audioOutputFor(input: InputFormat): AudioOutput {
  if (input instanceof Mp3InputFormat) return mp3Output()
  if (input instanceof WaveInputFormat) return wavOutput()
  if (input instanceof OggInputFormat) return { format: new OggOutputFormat(), extension: '.ogg', mimeType: 'audio/ogg' }
  if (input instanceof FlacInputFormat) return { format: new FlacOutputFormat(), extension: '.flac', mimeType: 'audio/flac' }
  if (input instanceof AdtsInputFormat) return { format: new AdtsOutputFormat(), extension: '.aac', mimeType: 'audio/aac' }
  if (input instanceof WebMInputFormat) return { format: new WebMOutputFormat(), extension: '.webm', mimeType: 'audio/webm' }
  if (input instanceof MatroskaInputFormat) return { format: new MkvOutputFormat(), extension: '.mka', mimeType: 'audio/x-matroska' }
  return m4aOutput()
}
