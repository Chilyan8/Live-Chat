const { contextBridge, ipcRenderer } = require('electron')

const commands = [
  'state', 'host', 'stop-host', 'join', 'join-public', 'disconnect', 'copy-invite', 'copy-webhook',
  'choose-file', 'remove-file', 'broadcast', 'mute', 'pause', 'discord-connect', 'discord-disconnect',
  'update-retry', 'update-quit', 'open-tiktok', 'profile-read', 'profile-photo', 'profile-save',
  'choose-soundtrack', 'remove-soundtrack', 'open-editor',
  'quick-list', 'quick-folders', 'quick-create-folder', 'quick-import', 'quick-remove', 'quick-select', 'quick-edit',
  'admin', 'save-settings', 'wallpaper-import', 'stop-show'
]
const updates = ['room-state', 'room-sanction', 'notice', 'discord-status', 'upload-progress', 'tiktok-fallback', 'attachment', 'attachment-thumbnail', 'mix-progress', 'movie-progress', 'wallpaper-visible', 'wallpaper-covered']

contextBridge.exposeInMainWorld('desktop', {
  call(name, ...args) {
    if (!commands.includes(name)) throw new Error('Action inconnue.')
    return ipcRenderer.invoke(name, ...args)
  },
  on(name, callback) {
    if (updates.includes(name)) ipcRenderer.on(name, (_event, data) => callback(data))
  }
})
