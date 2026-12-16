const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn, execFile } = require('node:child_process')
const { promisify } = require('node:util')

async function privateTunnel(origin) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'live-chat-private-'))
  const cleanup = () => fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  const options = { cwd: directory, windowsHide: true }
  try {
    await fs.copyFile(path.join(__dirname, 'pinggy.hosts'), path.join(directory, 'hosts'))
    await promisify(execFile)('ssh-keygen.exe', ['-q', '-t', 'ed25519', '-N', '', '-f', 'session'], options)
    const child = spawn('ssh.exe', [
      '-4', '-F', 'none', '-T', '-p', '443', '-i', 'session',
      '-o', 'BatchMode=yes', '-o', 'IdentityAgent=none', '-o', 'IdentitiesOnly=yes',
      '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=hosts',
      '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=15',
      '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
      '-R', '80:127.0.0.1:' + new URL(origin).port, 'livechat@free.pinggy.io'
    ], { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
    child.once('close', cleanup)
    return child
  } catch (error) {
    await cleanup()
    throw error
  }
}

module.exports = { privateTunnel }
