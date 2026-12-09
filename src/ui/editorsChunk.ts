// Both editors in one chunk, loaded apart from the home page (see loadEditors in App.tsx): a visitor
// who only reads the home page never downloads them, and they are fetched while the browser is idle
// so that dropping a video still opens the editor at once.
export { AdvancedEditor } from './advanced/AdvancedEditor'
export { Editor } from './Editor'
