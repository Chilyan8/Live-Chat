const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('shows', {
  show: callback => ipcRenderer.on('show-media', (_event, data) => callback(data)),
  clear: callback => ipcRenderer.on('clear-shows', () => callback()),
  mute: callback => ipcRenderer.on('mute-media', (_event, value) => callback(value)),
  settings: callback => ipcRenderer.on('overlay-settings', (_event, value) => callback(value)),
  stop: callback => ipcRenderer.on('stop-show', (_event, value) => callback(value)),
  visible: value => ipcRenderer.send('overlay-visible', value),
  error: (reason, post) => ipcRenderer.send('overlay-error', reason, post)
})
