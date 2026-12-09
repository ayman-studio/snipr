export type Editors = typeof import('./editorsChunk')

let editorsModule: Editors | null = null
let editorsLoading: Promise<Editors> | null = null

/**
 * The two editors come in their own chunk: the home page shows without them. They are fetched once the
 * page is idle (see main.tsx), and in any case while the dropped video is being read, so the editor
 * still opens at once. A failed fetch (offline, new version online) is tried again next time.
 */
export function loadEditors(): Promise<Editors> {
  editorsLoading ??= import('./editorsChunk').then(
    (m) => (editorsModule = m),
    (e: unknown) => {
      editorsLoading = null
      throw e
    },
  )
  return editorsLoading
}

/** The editors, once loaded. */
export function loadedEditors(): Editors | null {
  return editorsModule
}
