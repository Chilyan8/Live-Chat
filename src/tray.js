const { Menu, Tray, nativeImage } = require('electron')

function icon() {
  const rows = [
    '................', '................', '..oooooooooooo..', '.oooooooooooooo.',
    '.oooooooooooooo.', '.oooooooooooooo.', '.ooo..o..o..ooo.', '.ooo..o..o..ooo.',
    '.oooooooooooooo.', '.oooooooooooooo.', '..oooooooooooo..', '...oooo.........',
    '...ooo..........', '...oo...........', '................', '................'
  ]
  const bitmap = Buffer.alloc(16 * 16 * 4)
  for (const [y, row] of rows.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === 'o') bitmap.set([255, 176, 150, 255], (y * 16 + x) * 4)
    }
  }
  return nativeImage.createFromBitmap(bitmap, { width: 16, height: 16 })
}

function createTray(show, quit) {
  const tray = new Tray(icon())
  tray.setToolTip('Live-Chat')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir Live-Chat', click: show },
    { label: 'Quitter Live-Chat', click: quit }
  ]))
  tray.on('click', show)
  return tray
}

module.exports = { createTray }
