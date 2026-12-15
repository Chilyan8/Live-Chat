const fs = require('node:fs/promises')
const path = require('node:path')
const { randomBytes, createHash, timingSafeEqual } = require('node:crypto')

function token(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
}

async function localToken(file) {
  try { await fs.access(file) } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await fs.mkdir(path.dirname(file), { recursive: true })
    const temporary = file + '.' + randomBytes(8).toString('hex') + '.tmp'
    try {
      await fs.writeFile(temporary, randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 })
      await fs.link(temporary, file).catch(error => { if (error.code !== 'EEXIST') throw error })
    } finally { await fs.rm(temporary, { force: true }).catch(() => {}) }
  }
  const value = token((await fs.readFile(file, 'utf8')).trim())
  if (!value) throw new Error('Clé locale de Live-Chat invalide.')
  return value
}

function memberId(value) {
  return token(value) ? createHash('sha256').update(value).digest('hex') : null
}

function accessError(status, message) {
  return Object.assign(new Error(message), { status })
}

async function createRoomAccess({ ownerKey, file }) {
  const initial = { restricted: false, members: {}, logs: [] }
  let state = file ? await fs.readFile(file, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return initial
    throw error
  }) : initial
  const seen = new Map()
  const kicked = new Map()
  let queue = Promise.resolve()

  function role(id, proof) {
    if (token(proof) && timingSafeEqual(Buffer.from(proof), Buffer.from(ownerKey))) return 'owner'
    return state.members[id]?.admin && !state.members[id]?.banned ? 'admin' : null
  }

  function check(id, { send = false, owner = false } = {}) {
    const record = state.members[id]
    if (!id) throw accessError(403, 'Mets à jour Live-Chat pour rejoindre ce salon.')
    if (owner) return
    if (record?.banned) {
      throw Object.assign(accessError(403, 'Ton accès à ce salon a été banni.'), { banReason: record.banReason || '' })
    }
    if ((kicked.get(id) || 0) > Date.now()) throw accessError(403, 'Tu as été expulsé. Réessaie dans quelques instants.')
    if (state.restricted && !record?.approved) throw accessError(403, 'Un admin doit approuver ton accès à ce salon.')
    if (send && record?.muted) throw accessError(403, 'Un admin a bloqué tes envois dans ce salon.')
  }

  function observe(id, name) {
    if (!id) return
    if (seen.size >= 256 && !seen.has(id)) seen.delete(seen.keys().next().value)
    if (name || !seen.has(id)) seen.set(id, name || null)
  }

  function snapshot(online) {
    const ids = new Set([...Object.keys(state.members), ...seen.keys(), ...online])
    return {
      restricted: state.restricted,
      members: [...ids].map(id => ({
        ...state.members[id], id, name: seen.get(id) || state.members[id]?.name || 'Sans pseudo', online: online.has(id)
      })),
      logs: [...state.logs].reverse()
    }
  }

  function change(actor, proof, input) {
    const work = queue.then(async () => {
      const rights = role(actor, proof)
      if (!rights) throw accessError(403, 'Accès admin requis.')
      const { action, target } = input || {}
      const ownerAction = ['grant', 'revoke', 'restrict'].includes(action)
      if (ownerAction && rights !== 'owner') throw accessError(403, 'Action réservée au propriétaire.')
      if (action !== 'restrict' && (!/^[a-f0-9]{64}$/.test(target || '') || target === actor ||
          (!seen.has(target) && !state.members[target]))) throw accessError(400, 'Membre introuvable.')
      if (state.members[target]?.admin && rights !== 'owner') throw accessError(403, 'Seul le propriétaire peut modifier un admin.')
      const next = structuredClone(state)
      const name = seen.get(target) || state.members[target]?.name || 'Sans pseudo'
      const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 140) : ''
      const changes = {
        ban: { banned: true, banReason: reason }, unban: { banned: false, banReason: undefined },
        mute: { muted: true, muteReason: reason }, unmute: { muted: false, muteReason: undefined },
        approve: { approved: true }, grant: { approved: true, admin: true }, revoke: { admin: false }
      }
      if (Object.hasOwn(changes, action)) {
        next.members[target] = { ...next.members[target], ...changes[action], name }
      } else if (action === 'restrict') next.restricted = input.enabled === true
      else if (action !== 'kick') throw accessError(400, 'Action inconnue.')
      next.logs.push({
        action, at: new Date().toISOString(), actor: seen.get(actor) || (rights === 'owner' ? 'Propriétaire' : 'Admin'),
        target: action === 'restrict' ? (next.restricted ? 'Accès sur approbation' : 'Accès ouvert') : name,
        reason
      })
      if (next.logs.length > 1000) next.logs.shift()
      if (file) {
        await fs.mkdir(path.dirname(file), { recursive: true })
        const temporary = file + '.tmp'
        await fs.writeFile(temporary, JSON.stringify(next), { mode: 0o600 })
        await fs.rename(temporary, file)
      }
      state = next
      if (action === 'kick') {
        for (const [id, until] of kicked) if (until <= Date.now()) kicked.delete(id)
        kicked.set(target, Date.now() + 30_000)
      }
      return { action, target, reason }
    })
    queue = work.catch(() => {})
    return work
  }

  function muteReason(id) {
    const record = state.members[id]
    return record?.muted ? record.muteReason || '' : undefined
  }

  return { role, check, observe, snapshot, change, muteReason }
}

module.exports = { token, localToken, memberId, createRoomAccess }
