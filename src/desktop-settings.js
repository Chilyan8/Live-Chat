const fs = require('node:fs/promises')
const { wallpaperId } = require('./wallpapers')

const themes = ['glass', 'anime', 'dark', 'light', 'night', 'wood', 'space']

function normalizeSettings(input) {
  const scale = Number(input?.hud)
  return {
    theme: themes.includes(input?.theme) ? input.theme : 'glass',
    motion: ['system', 'reduced'].includes(input?.motion) ? input.motion : 'full',
    wallpaper: wallpaperId(input?.wallpaper),
    hud: Number.isFinite(scale) ? Math.min(140, Math.max(70, Math.round(scale))) : 100,
    game: input?.game === true,
    hideOwn: input?.hideOwn === true,
    muted: input?.muted === true,
    silentSend: input?.silentSend === true
  }
}

function desktopSettings(file) {
  let queue = Promise.resolve()
  return {
    load: () => fs.readFile(file(), 'utf8').then(JSON.parse).then(normalizeSettings).catch(() => normalizeSettings()),
    save(value) {
      const task = queue.then(async () => {
        const temporary = file() + '.tmp'
        await fs.writeFile(temporary, JSON.stringify(value), { mode: 0o600 })
        await fs.rename(temporary, file())
      })
      queue = task.catch(() => {})
      return task
    }
  }
}

module.exports = { desktopSettings, normalizeSettings }
