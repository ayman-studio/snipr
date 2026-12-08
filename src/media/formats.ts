import {
  type InputFormat,
  MatroskaInputFormat,
  MkvOutputFormat,
  MovOutputFormat,
  Mp4OutputFormat,
  type OutputFormat,
  QuickTimeInputFormat,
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
