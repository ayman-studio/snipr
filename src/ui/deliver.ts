import { returnToSite, saveTarget, saveToSite } from '../core/bridge'
import { download } from '../media/client'

/**
 * Where a finished export goes: back to the site that handed the video over ("Edit in Snipr"), or to the
 * browser's download. If the site is gone or can't store it, the file is downloaded instead: an edit is
 * never lost. Returns the line to show the user.
 */
export async function deliver(blob: Blob, name: string, onSaving: (progress: number) => void): Promise<string> {
  const app = saveTarget()
  if (!app) {
    download(blob, name)
    return `Downloaded “${name}”.`
  }
  onSaving(0)
  try {
    await saveToSite(new File([blob], name, { type: blob.type }), onSaving)
  } catch (err) {
    download(blob, name)
    const why = err instanceof Error ? err.message : String(err)
    return `${app} couldn’t take it (${why}), so “${name}” was downloaded instead.`
  }
  setTimeout(returnToSite, 1200)
  return `Saved to ${app}.`
}

/** The label of the export button: where the file will go. */
export function exportLabel(): string {
  const app = saveTarget()
  return app ? `Save to ${app}` : 'Export'
}
