import { execFileSync } from 'node:child_process'
import { copyFile, readFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { packager } from '@electron/packager'

const require = createRequire(import.meta.url)
const { WINDOWS_ASSET } = require('../src/updates')
const root = resolve(import.meta.dirname, '..')
const { productName, version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Utilise un numéro de version stable, par exemple 1.2.0.')

const [application] = await packager({
  dir: root,
  name: productName,
  platform: 'win32',
  arch: 'x64',
  out: join(root, 'dist', 'v' + version),
  asar: true,
  overwrite: true,
  ignore: /^\/(?:dist|test|vendor|scripts)(?:\/|$)/,
  extraResource: [join(root, 'vendor', 'cloudflared.exe')]
})
await copyFile(join(root, 'README.md'), join(application, 'LISEZ-MOI.md'))
const archive = join(dirname(application), WINDOWS_ASSET)
execFileSync('tar.exe', ['-a', '-cf', archive, '-C', dirname(application), basename(application)], { stdio: 'inherit' })
console.log('ZIP Windows prêt à publier : ' + archive)
