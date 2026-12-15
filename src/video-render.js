const { spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const path = require('node:path')
const { QUICKTIME } = require('./local-formats')

const ASPECTS = { wide: [1280, 720], tall: [720, 1280], square: [720, 720] }
const MAX_PROJECT_SECONDS = 180
const MAX_CLIPS = 12
const DEMUXERS = {
  'video/mp4': 'mov', [QUICKTIME]: 'mov', 'video/webm': 'matroska',
  'image/gif': 'gif', 'image/png': 'image2', 'image/jpeg': 'image2', 'image/webp': 'image2',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mp4': 'mov'
}

function ffmpegPath() {
  return process.resourcesPath && !process.defaultApp
    ? path.join(process.resourcesPath, 'ffmpeg.exe')
    : require('ffmpeg-static')
}

function inputArgs(source, { loop = false, seek = 0 } = {}) {
  const format = DEMUXERS[source.type]
  if (!format || !path.isAbsolute(source.file)) throw new Error('Ce format ne peut pas être monté.')
  return [
    '-protocol_whitelist', 'file', '-threads', '2', '-f', format,
    ...(format === 'image2' ? ['-pattern_type', 'none', '-framerate', '30', ...(loop ? ['-loop', '1'] : [])] : []),
    ...(format === 'gif' ? ['-ignore_loop', '1', ...(loop ? ['-stream_loop', '-1'] : [])] : []),
    ...(seek ? ['-ss', String(seek)] : []),
    '-i', source.file
  ]
}

async function ffmpeg(args, { signal, cwd, progress, onData } = {}) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const processHandle = spawn(ffmpegPath(), ['-hide_banner', '-nostdin', ...args], {
      windowsHide: true, cwd, signal, stdio: ['ignore', progress || onData ? 'pipe' : 'ignore', 'pipe']
    })
    let detail = ''
    let progressLines = ''
    processHandle.stderr.on('data', chunk => { detail = (detail + chunk).slice(-18000) })
    if (onData) processHandle.stdout.on('data', onData)
    if (progress) processHandle.stdout.on('data', chunk => {
      progressLines += chunk
      const lines = progressLines.split(/\r?\n/)
      progressLines = lines.pop()
      for (const line of lines) {
        const time = /^out_time_us=(\d+)$/.exec(line)
        if (time) progress(Number(time[1]) / 1e6)
      }
    })
    let launchError
    processHandle.once('error', error => { launchError = error })
    processHandle.once('close', code => {
      if (launchError?.name === 'AbortError' || signal?.aborted) return reject(new Error('Montage annulé.'))
      if (launchError) return reject(new Error('Impossible de démarrer le moteur de montage.'))
      if (code !== 0) return reject(new Error('Impossible de lire ou de convertir ce média.', { cause: detail }))
      resolve(detail)
    })
  })
}

async function inspectMedia(source, signal) {
  const detail = await ffmpeg([...inputArgs(source), '-t', '0', '-f', 'null', '-'], { signal })
  const input = detail.split('Stream mapping:')[0]
  const time = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(input)
  let duration = time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0
  const hasVideo = /Stream #0:\d+[^\r\n]*Video:/.test(input)
  if (!duration && hasVideo && source.type.startsWith('video/')) {
    await ffmpeg([
      '-loglevel', 'error', '-progress', 'pipe:1', ...inputArgs(source),
      '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'
    ], { signal, progress: seconds => { duration = Math.max(duration, seconds) } })
  }
  return {
    duration,
    hasAudio: /Stream #0:\d+[^\r\n]*Audio:/.test(input),
    hasVideo
  }
}

function makeMoviePreview(source, output, signal) {
  const ratio = 'min(1,min(854/iw,480/ih))'
  return ffmpeg([
    '-y', '-loglevel', 'error', ...inputArgs(source),
    '-map', '0:v:0', '-an',
    '-vf', scaleFilter(ratio) + ',fps=30',
    '-c:v', 'libx264', '-threads', '2', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-crf', '25', '-maxrate', '1800k', '-bufsize', '3600k',
    '-movflags', '+faststart', output
  ], { signal })
}

function makeAudioPreview(source, output, signal) {
  return ffmpeg([
    '-y', '-loglevel', 'error', ...inputArgs(source), '-map', '0:a:0',
    '-af', 'aresample=48000:async=1:first_pts=0',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output
  ], { signal })
}

async function readWaveform(source, signal) {
  const rate = 8000
  const samples = Math.ceil(source.duration * rate)
  const peaks = new Uint16Array(Math.min(8192, Math.max(32, Math.ceil(source.duration * 60))))
  const samplesPerPeak = samples / peaks.length
  let frame = 0
  let remainder = Buffer.alloc(0)
  await ffmpeg([
    '-loglevel', 'error', ...inputArgs(source), '-map', '0:a:0',
    '-af', 'aresample=8000:async=1:first_pts=0', '-ac', '2', '-f', 's16le', 'pipe:1'
  ], {
    signal,
    onData(chunk) {
      const buffer = remainder.length ? Buffer.concat([remainder, chunk]) : chunk
      const end = buffer.length - buffer.length % 4
      for (let index = 0; index < end && frame < samples; index += 4, frame++) {
        const bucket = Math.floor(frame / samplesPerPeak)
        const peak = Math.max(Math.abs(buffer.readInt16LE(index)), Math.abs(buffer.readInt16LE(index + 2)))
        if (peak > peaks[bucket]) peaks[bucket] = peak
      }
      remainder = buffer.subarray(end)
    }
  })
  return peaks
}

function scaleFilter(ratio) {
  return `scale='max(2,trunc(iw*${ratio}/2)*2)':'max(2,trunc(ih*${ratio}/2)*2)'`
}

async function mediaThumbnail(source, signal) {
  const chunks = []
  await ffmpeg([
    '-loglevel', 'error', ...inputArgs(source),
    '-map', '0:v:0', '-frames:v', '1', '-vf', scaleFilter('min(1,min(320/iw,240/ih))'),
    '-c:v', 'mjpeg', '-threads', '1', '-f', 'image2pipe', 'pipe:1'
  ], { signal, onData: chunk => chunks.push(chunk) })
  return 'data:image/jpeg;base64,' + Buffer.concat(chunks).toString('base64')
}

async function renderProject(project, output, { cwd, signal, onProgress }) {
  const { clips, caption, aspect } = project
  const soundtracks = project.soundtracks || (project.soundtrack ? [project.soundtrack] : [])
  const total = clips.reduce((seconds, clip) => seconds + clip.seconds, 0)
  const inputs = []
  const graph = []
  const [width, height] = ASPECTS[aspect] || [1280, 1280]
  const ratio = ASPECTS[aspect] ? `min(${width}/iw,${height}/ih)` : 'min(1,1280/max(iw,ih))'
  const scale = scaleFilter(ratio)
  const fit = ASPECTS[aspect] ? `${scale},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2` : scale
  for (const [index, clip] of clips.entries()) {
    const { source, seconds } = clip
    inputs.push(...inputArgs(source, { loop: source.type.startsWith('image/'), seek: clip.start }))
    graph.push(`[${index}:v]${fit},setsar=1,format=yuv420p,fps=30,trim=duration=${seconds},setpts=PTS-STARTPTS[v${index}]`)
    const audio = source.hasAudio && clip.volume > 0
      ? `[${index}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS,volume=${clip.volume / 100},apad`
      : 'anullsrc=r=48000:cl=stereo'
    graph.push(`${audio},atrim=duration=${seconds}[a${index}]`)
  }
  if (clips.some(clip => clip.transition)) {
    graph.push(clips.map((_clip, index) => `[a${index}]`).join('') + `concat=n=${clips.length}:v=0:a=1[original]`)
    for (const [index] of clips.entries()) graph.push(`[v${index}]settb=AVTB[q${index}]`)
    let boundary = 0
    let visual = '[q0]'
    for (let index = 1; index < clips.length; index++) {
      const previous = clips[index - 1]
      boundary += previous.seconds
      const next = index === clips.length - 1 ? '[visual]' : `[seq${index}]`
      if (previous.transition) {
        const { type, seconds } = previous.transition
        graph.push(`${visual}tpad=stop_mode=clone:stop_duration=${seconds}[pad${index}]`)
        graph.push(`[pad${index}][q${index}]xfade=transition=${type}:duration=${seconds}:offset=${boundary.toFixed(3)}${next}`)
      } else graph.push(`${visual}[q${index}]concat=n=2:v=1:a=0${next}`)
      visual = next
    }
  } else {
    graph.push(clips.map((_clip, index) => `[v${index}][a${index}]`).join('') + `concat=n=${clips.length}:v=1:a=1[visual][original]`)
  }
  if (soundtracks.length) {
    const pads = soundtracks.map((sound, index) => {
      inputs.push(...inputArgs(sound.source, { seek: sound.start }))
      const offset = Math.round(sound.offset * 1000)
      const seconds = Math.min(total - sound.offset, (sound.end ?? Infinity) - sound.start)
      const pad = `[music${index}]`
      const timing = sound.source.kind === 'video' ? 'aresample=48000:async=1:first_pts=0,' : ''
      const fadeIn = sound.fadeIn ? `afade=t=in:st=0:d=${sound.fadeIn},` : ''
      const fadeOut = sound.fadeOut ? `afade=t=out:st=${Math.max(0, sound.end - sound.start - sound.fadeOut)}:d=${sound.fadeOut},` : ''
      graph.push(`[${clips.length + index}:a]${timing}aformat=sample_rates=48000:channel_layouts=stereo,atrim=duration=${seconds},asetpts=PTS-STARTPTS,volume=${sound.volume / 100},${fadeIn}${fadeOut}adelay=${offset}|${offset}${pad}`)
      return pad
    })
    graph.push(`[original]${pads.join('')}amix=inputs=${pads.length + 1}:duration=first:normalize=0,alimiter=limit=0.95[audio]`)
  }
  if (caption) {
    const image = path.join(cwd, 'caption.png')
    await fs.writeFile(image, caption.png)
    inputs.push('-protocol_whitelist', 'file', '-f', 'png_pipe', '-i', image)
    graph.push(`[visual][${clips.length + soundtracks.length}:v]overlay=repeatlast=1:enable='gte(t,${caption.start})*lt(t,${caption.end})'[captioned]`)
  }
  await ffmpeg([
    '-y', '-loglevel', 'error', '-progress', 'pipe:1', '-filter_complex_threads', '2',
    ...inputs, '-filter_complex', graph.join(';'),
    '-map', caption ? '[captioned]' : '[visual]', '-map', soundtracks.length ? '[audio]' : '[original]',
    '-t', String(total), '-c:v', 'libx264', '-threads', '4', '-preset', 'veryfast', '-crf', '23',
    '-maxrate', '3300k', '-bufsize', '5000k', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output
  ], { cwd, signal, progress: seconds => onProgress(Math.min(99, Math.floor(100 * seconds / total))) })
}

module.exports = { ASPECTS, MAX_CLIPS, MAX_PROJECT_SECONDS, inspectMedia, makeMoviePreview, makeAudioPreview, readWaveform, mediaThumbnail, renderProject }
