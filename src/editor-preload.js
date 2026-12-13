const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('editor', {
  import: kind => ipcRenderer.invoke('editor-import', kind),
  render: (project, mode) => ipcRenderer.invoke('editor-render', project, mode),
  cancel: () => ipcRenderer.invoke('editor-cancel'),
  progress: callback => ipcRenderer.on('editor-progress', (_event, value) => callback(value))
})
