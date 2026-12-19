// What Snipr knows about sound codecs, shared by the analysis (what can be offered) and the export.

import { type AudioCodec, canEncodeAudio, PCM_AUDIO_CODECS } from 'mediabunny'

export const isPcm = (codec: string | null): boolean => (PCM_AUDIO_CODECS as readonly string[]).includes(codec ?? '')

/** Written again, nothing is lost: uncompressed sound and FLAC. */
export const isLossless = (codec: string | null): boolean => isPcm(codec) || codec === 'flac'

/** The sample rates an MP3 can have. */
export const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000]

/**
 * Whether this browser can write a sound again in its own codec. MP3 and FLAC always can: browsers have no
 * encoder for them, so Snipr brings its own (LAME and libFLAC, loaded when such a file is exported).
 * Uncompressed sound needs none.
 */
export async function canEncodeLike(codec: AudioCodec | null, sampleRate: number, numberOfChannels: number): Promise<boolean> {
  if (!codec) return false
  if (isPcm(codec)) return true
  if (codec === 'mp3') return numberOfChannels <= 2 && MP3_RATES.includes(sampleRate)
  if (codec === 'flac') return numberOfChannels <= 8
  return canEncodeAudio(codec, { sampleRate, numberOfChannels }).catch(() => false)
}
