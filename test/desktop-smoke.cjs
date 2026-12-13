const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { _electron } = require(process.env.POTES_PLAYWRIGHT || 'playwright-core')
const { startRelay } = require('../src/relay')

async function main() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'potes-desktop-'))
  const jobs = []
  let local
  async function launch(name) {
    const executablePath = process.env.POTES_EXE || require('electron')
    const args = ['--user-data-dir=' + path.join(temp, name)]
    if (!process.env.POTES_EXE) args.unshift(process.cwd())
    const app = await _electron.launch({ executablePath, args, timeout: 20_000 })
    jobs.push(app)
    await app.firstWindow()
    let panel, overlay
    for (let attempt = 0; attempt < 50 && (!panel || !overlay); attempt++) {
      panel = app.windows().find(window => window.url().endsWith('/index.html'))
      overlay = app.windows().find(window => window.url().endsWith('/overlay.html'))
      if (!panel || !overlay) await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.ok(panel && overlay, app.windows().map(window => window.url()).join(', '))
    await panel.locator('#room-title').waitFor({ timeout: 5000 })
    return { app, panel, overlay }
  }

  async function attach(client, filename) {
    await client.app.evaluate(({ dialog }, file) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] })
    }, filename)
    await client.panel.locator('#file').click()
    await client.panel.locator('#file-name').filter({ hasText: path.basename(filename) }).waitFor()
  }

  try {
    const host = await launch('host')
    console.log('Fenêtre hôte prête.')
    let invite, webhook
    async function join(client) {
      await client.panel.locator('#join').fill(invite)
      await client.panel.getByRole('button', { name: 'Rejoindre' }).click()
    }
    if (process.env.POTES_LOCAL) {
      local = await startRelay()
      invite = local.origin + '/#' + local.key
      webhook = { url: local.origin + '/webhook', authorization: 'Bearer ' + local.webhook }
      await join(host)
    } else {
      await host.app.evaluate(() => {
        globalThis.tunnelChecks = []
        const fetch = globalThis.fetch
        globalThis.fetch = async (...args) => {
          if (!String(args[0]).endsWith('/health')) return fetch(...args)
          try {
            const response = await fetch(...args)
            globalThis.tunnelChecks.push('HTTP ' + response.status)
            return response
          } catch (error) {
            globalThis.tunnelChecks.push(error.cause?.code || error.name)
            throw error
          }
        }
        const { Resolver } = process.getBuiltinModule('dns/promises')
        const resolve = Resolver.prototype.resolve4
        Resolver.prototype.resolve4 = async function (...args) {
          try {
            const result = await resolve.apply(this, args)
            globalThis.tunnelChecks.push('DNS OK')
            return result
          } catch (error) {
            globalThis.tunnelChecks.push('DNS ' + error.code)
            throw error
          }
        }
      })
      await host.panel.locator('#host').click()
      await Promise.race([
        host.panel.locator('#invite').waitFor({ timeout: 120_000 }),
        host.panel.locator('#notice[data-error="true"]').waitFor({ timeout: 120_000 }).then(async () => {
          throw new Error(await host.panel.locator('#notice').textContent())
        })
      ]).catch(async error => {
        console.error('Vérification du tunnel :', await host.app.evaluate(() => globalThis.tunnelChecks))
        throw error
      })
      // Intercept the clipboard to keep the invitation private and the system clipboard untouched.
      await host.app.evaluate(({ clipboard }) => { clipboard.writeText = value => { globalThis.testClipboard = value } })
      await host.panel.locator('#invite').click()
      invite = await host.app.evaluate(() => globalThis.testClipboard)
      assert.match(invite, /^https:\/\/[a-z0-9-]+\.trycloudflare\.com\/#[a-zA-Z0-9_-]+$/)
      await host.panel.locator('summary').click()
      await host.panel.locator('#webhook').click()
      webhook = JSON.parse(await host.app.evaluate(() => globalThis.testClipboard))
    }
    const guest = await launch('guest')
    console.log('Fenêtre invitée prête.')
    const errors = []
    for (const window of [guest.overlay, host.overlay]) window.on('console', message => {
      if (message.type() === 'error') errors.push(message.text())
    })
    await join(guest)
    await guest.panel.getByText('2 PC connectés').waitFor({ timeout: 20_000 })
    await host.panel.getByText('2 PC connectés').waitFor({ timeout: 20_000 })
    console.log('Les deux clients sont connectés.')
    await guest.panel.locator('#caption-text').fill('Test via Internet')
    await guest.panel.locator('#seconds').fill('2')
    await guest.panel.locator('[data-position="tl"]').click()
    if (process.env.POTES_SCREENSHOT) await guest.panel.screenshot({ path: process.env.POTES_SCREENSHOT })
    await guest.panel.locator('#send').click()
    await guest.panel.getByText('Message ajouté à la file du salon.').waitFor({ timeout: 6000 })
    console.log('Le relais a reçu l’envoi.')
    await Promise.all([host, guest].map(client => client.overlay.locator('#stage.tl p').filter({ hasText: 'Test via Internet' }).waitFor({
      state: 'attached', timeout: 10_000
    })))
    assert.ok(await guest.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(window => window.webContents.getURL().endsWith('/overlay.html') && window.isVisible())
    ))
    await host.overlay.locator('#stage p').waitFor({ state: 'detached' })
    console.log('Envoi depuis le client invité et affichage dans les deux fenêtres.')
    const response = await fetch(webhook.url, {
      method: 'POST', headers: { Authorization: webhook.authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Message webhook', seconds: 1 })
    })
    assert.equal(response.status, 201)
    await guest.overlay.getByText('Message webhook').waitFor({ timeout: 10_000 })
    const gif = path.join(temp, 'test.gif')
    await fs.writeFile(gif, Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
    await attach(host, gif)
    await host.panel.locator('#caption-text').fill('Sous le GIF')
    await host.panel.locator('#caption').selectOption('below')
    await host.panel.locator('#seconds').fill('3')
    await host.panel.locator('#send').click()
    await guest.overlay.waitForFunction(() => {
      const img = document.querySelector('#stage article img')
      return img?.complete && img.naturalWidth > 0 &&
        img.nextElementSibling?.textContent === 'Sous le GIF' && !img.nextElementSibling.className
    }, null, { timeout: 15_000 })
    console.log('Webhook et GIF avec légende dessous vérifiés.')

    const video = await guest.panel.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const brush = canvas.getContext('2d')
      const stream = canvas.captureStream(12)
      const result = []
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
      recorder.ondataavailable = event => result.push(event.data)
      const done = new Promise(resolve => { recorder.onstop = resolve })
      recorder.start()
      for (let frame = 0; frame < 8; frame++) {
        brush.fillStyle = frame % 2 ? '#f00' : '#0f0'
        brush.fillRect(0, 0, 64, 64)
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      recorder.stop()
      await done
      stream.getTracks().forEach(track => track.stop())
      return Array.from(new Uint8Array(await new Blob(result).arrayBuffer()))
    })
    const clip = path.join(temp, 'test.webm')
    await fs.writeFile(clip, Buffer.from(video))
    await attach(host, clip)
    await host.panel.locator('#caption-text').fill('Sur la vidéo')
    await host.panel.locator('#caption').selectOption('center')
    await host.panel.locator('#send').click()
    await guest.overlay.waitForFunction(() => {
      const video = document.querySelector('#stage video')
      return video?.currentTime > 0 && video.nextElementSibling.className === 'center'
    }, null, { timeout: 15_000 })

    const sampleRate = 8000
    const audioSize = Number(process.env.POTES_AUDIO_SIZE || 44 + sampleRate * 2)
    const wav = Buffer.alloc(44)
    wav.write('RIFF', 0)
    wav.writeUInt32LE(audioSize - 8, 4)
    wav.write('WAVEfmt ', 8)
    wav.writeUInt32LE(16, 16)
    wav.writeUInt16LE(1, 20)
    wav.writeUInt16LE(1, 22)
    wav.writeUInt32LE(sampleRate, 24)
    wav.writeUInt32LE(sampleRate * 2, 28)
    wav.writeUInt16LE(2, 32)
    wav.writeUInt16LE(16, 34)
    wav.write('data', 36)
    wav.writeUInt32LE(audioSize - 44, 40)
    const audio = path.join(temp, 'test.wav')
    await fs.writeFile(audio, wav)
    await fs.truncate(audio, audioSize)
    const sender = process.env.POTES_AUDIO_SIZE ? guest : host
    const listener = sender === host ? guest : host
    await attach(sender, audio)
    await sender.panel.locator('#caption-text').fill('')
    await listener.panel.locator('#mute').click()
    await sender.panel.locator('#send').click()
    if (process.env.POTES_AUDIO_SIZE) {
      await sender.panel.getByText('Transfert du fichier…', { exact: false }).waitFor({ timeout: 20_000 })
      await sender.panel.getByText('Message ajouté à la file du salon.').waitFor({ timeout: 240_000 })
      console.log('Fichier découpé transféré depuis le client invité : ' + audioSize + ' octets.')
    }
    await listener.overlay.waitForFunction(() => {
      const audio = document.querySelector('#stage audio')
      return audio?.currentTime > 0 && audio.muted
    }, null, { timeout: 15_000 })
    assert.deepEqual(errors, [])
    console.log('Vidéo WebM avec bandeau et son WAV avec réglage muet vérifiés.')
  } catch (error) {
    console.error(error)
    throw error
  } finally {
    await Promise.allSettled(jobs.reverse().map(job => job.close()))
    local?.close()
    await fs.rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

main().catch(() => {
  process.exitCode = 1
})
