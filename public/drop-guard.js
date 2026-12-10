// Loaded before the app (index.html). Until the app is up, a video dropped on the page would make the
// browser open the file itself, in place of Snipr, which looks like a reload: on a first visit the app's
// scripts take a moment to arrive. This keeps the drop and hands the files to the app once it starts
// (src/App.tsx). Plain script, no build step, so it runs as early as it can.
;(function () {
  var state = (window.sniprDrop = window.sniprDrop || { files: null, ready: false })
  var hasFiles = function (e) {
    var types = e.dataTransfer && e.dataTransfer.types
    return types && Array.prototype.indexOf.call(types, 'Files') >= 0
  }
  addEventListener('dragover', function (e) {
    if (!state.ready && hasFiles(e)) e.preventDefault()
  })
  addEventListener('drop', function (e) {
    if (state.ready || !hasFiles(e)) return
    e.preventDefault()
    state.files = Array.prototype.slice.call(e.dataTransfer.files)
  })
})()
