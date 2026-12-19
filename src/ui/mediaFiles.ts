// The files Snipr opens from the home page and the simple editor: a video, or a sound alone.

/** For the file pickers. */
export const MEDIA_ACCEPT = 'video/*,audio/*,.mov,.mp4,.m4v,.webm,.mkv,.mp3,.wav,.m4a,.aac,.ogg,.oga,.opus,.flac'

export function isVideoFile(f: File): boolean {
  return f.type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv)$/i.test(f.name)
}

export function isSoundFile(f: File): boolean {
  return f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(f.name)
}

/** Of several files dropped at once, the one to open: a video first, or else a sound. */
export function pickMedia(files: File[]): File | undefined {
  return files.find(isVideoFile) ?? files.find(isSoundFile)
}
