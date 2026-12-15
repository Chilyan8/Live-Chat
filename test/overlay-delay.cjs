// Run with electron test/overlay-delay.cjs. No public room or external service needed.
const { app, BrowserWindow } = require('electron')
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { createServer } = require('node:http')
const path = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')

async function check() {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLssAAAAASUVORK5CYII=', 'base64')
  const server = createServer(async (_, response) => {
    await delay(1500)
    response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' }).end(png)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const window = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false, preload: path.resolve(__dirname, '../src/overlay-preload.js') }
  })
  const view = window.webContents
  const image = {
    publicRoom: true, kind: 'image', position: 'mc', size: 40,
    url: 'http://127.0.0.1:' + server.address().port + '/media/test'
  }
  const send = (event, after, duration) => {
    const startAt = Date.now() + after
    view.send('show-media', { ...event, startAt, endsAt: startAt + duration })
  }
  try {
    await window.loadFile(path.resolve(__dirname, '../src/overlay.html'))
    const visible = () => view.executeJavaScript("document.querySelector('.show-content img')?.naturalWidth === 1")
    send({ ...image, id: 'late' }, 100, 1000)
    const deadline = Date.now() + 5000
    while (!await visible()) {
      assert.ok(Date.now() < deadline, 'Image absente après un chargement lent')
      await delay(25)
    }
    await delay(750)
    assert.ok(await visible())
    await delay(500)
    assert.ok(!await visible())
    send({ ...image, id: 'older' }, 100, 1000)
    send({ id: 'newer', kind: 'text', position: 'mc', size: 40, text: 'Suivant' }, 1200, 2000)
    await delay(2000)
    assert.equal(await view.executeJavaScript("document.querySelector('p')?.textContent"), 'Suivant')
  } finally {
    window.destroy()
    server.close()
  }
}

app.whenReady().then(check).then(() => app.exit(0), error => {
  console.error(error)
  app.exit(1)
})
