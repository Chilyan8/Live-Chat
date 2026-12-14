function drawWaveform(peaks, duration, start, end) {
  const canvas = document.createElement('canvas')
  canvas.className = 'waveform'
  canvas.width = 480
  canvas.height = 36
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')
  const middle = canvas.height / 2
  ctx.fillStyle = '#9bdbc9'
  if (!peaks?.length || end <= start) {
    ctx.fillRect(0, middle, canvas.width, 1)
    return canvas
  }
  const begin = start / duration * peaks.length
  const span = (end - start) / duration * peaks.length
  for (let x = 0; x < canvas.width; x += 2) {
    const first = Math.max(0, Math.floor(begin + x * span / canvas.width))
    const last = Math.min(peaks.length, Math.ceil(begin + (x + 2) * span / canvas.width))
    let peak = 0
    for (let bin = first; bin < last; bin++) peak = Math.max(peak, peaks[bin])
    const height = Math.max(1, Math.round(34 * Math.sqrt(peak / 32768)))
    ctx.fillRect(x, Math.round(middle - height / 2), 1.5, height)
  }
  return canvas
}
