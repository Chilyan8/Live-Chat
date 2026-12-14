const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('editor', {
  library: () => ipcRenderer.invoke('editor-library'),
  moviePreview: id => ipcRenderer.invoke('editor-movie-preview', id),
  audioPreview: id => ipcRenderer.invoke('editor-audio-preview', id),
  waveform: id => ipcRenderer.invoke('editor-waveform', id),
  openProject: dirty => ipcRenderer.invoke('editor-open-project', dirty),
  saveProject: (project, saveAs) => ipcRenderer.invoke('editor-save-project', project, saveAs),
  import: () => ipcRenderer.invoke('editor-import'),
  remove: id => ipcRenderer.invoke('editor-remove', id),
  render: (project, mode) => ipcRenderer.invoke('editor-render', project, mode),
  cancel: () => ipcRenderer.invoke('editor-cancel'),
  progress: callback => ipcRenderer.on('editor-progress', (_event, value) => callback(value))
})
