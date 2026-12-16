import { execFileSync } from 'node:child_process'
import { copyFile, readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { packager } from '@electron/packager'
import { Arch, build, Platform } from 'electron-builder'

const require = createRequire(import.meta.url)
const { WINDOWS_ASSET } = require('../src/updates')
const ffmpeg = require('ffmpeg-static')
const root = resolve(import.meta.dirname, '..')
const { productName, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Utilise un numéro de version stable, par exemple 1.2.0.')

const output = join(root, 'dist', 'v' + version)
const [application] = await packager({
  dir: root,
  name: productName,
  platform: 'win32',
  arch: 'x64',
  out: output,
  asar: true,
  overwrite: true,
  ignore: /^\/(?:dist|test|vendor|scripts|src\/visuals\/animated)(?:\/|$)/,
  extraResource: [join(root, 'src/visuals/animated'), join(root, 'vendor', 'cloudflared.exe'), ffmpeg, ffmpeg + '.LICENSE', ffmpeg + '.README']
})
await copyFile(join(root, 'README.md'), join(application, 'LISEZ-MOI.md'))
const archive = join(dirname(application), WINDOWS_ASSET)
execFileSync('tar.exe', ['-a', '-cf', archive, '-C', dirname(application), basename(application)], { stdio: 'inherit' })
console.log('ZIP Windows prêt à publier : ' + archive)

const setupName = 'Installer-Live-Chat.exe'
const setupDirectory = join(output, 'installer')
await build({
  prepackaged: application,
  projectDir: root,
  targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64),
  publish: 'never',
  config: {
    appId: 'com.chilyan8.livechat',
    productName,
    directories: { output: setupDirectory },
    win: { signAndEditExecutable: false },
    nsis: {
      artifactName: setupName,
      oneClick: false,
      perMachine: false,
      allowElevation: false,
      allowToChangeInstallationDirectory: true,
      runAfterFinish: false,
      createDesktopShortcut: true,
      createStartMenuShortcut: true
    }
  }
})
const installerZip = join(output, 'Live-Chat-Installation-Windows-x64.zip')
execFileSync('tar.exe', ['-a', '-cf', installerZip, '-C', setupDirectory, setupName], { stdio: 'inherit' })
console.log('ZIP d’installation Windows prêt à publier : ' + installerZip)
