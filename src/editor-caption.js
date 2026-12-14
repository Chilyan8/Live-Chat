function createCaptionLayer() {
  const field = name => document.getElementById('caption' + (name ? '-' + name : ''))
  const canvas = document.getElementById('preview-caption')
  const handle = document.getElementById('move-caption')
  const frame = document.getElementById('frame')
  const ctx = canvas.getContext('2d')
  const aspects = { wide: [1280, 720], tall: [720, 1280], square: [720, 720] }
  let cache, box, drag

  function number(name, fallback, min, max) {
    const value = field(name).valueAsNumber
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
  }

  function timing(total) {
    const text = field().value.trim()
    const start = number('start', 0, 0, total)
    const end = number('end', total, 0, total)
    return text && end - start >= .099 ? { text, start, end } : null
  }

  function wrap(text, width) {
    const lines = []
    for (const paragraph of text.split('\n')) {
      let line = ''
      for (const word of paragraph.trim().split(/\s+/u)) {
        const candidate = line ? line + ' ' + word : word
        if (ctx.measureText(candidate).width <= width) {
          line = candidate
          continue
        }
        if (line) lines.push(line)
        line = ''
        for (const letter of word) {
          if (line && ctx.measureText(line + letter).width > width) {
            lines.push(line)
            line = ''
          }
          line += letter
        }
      }
      lines.push(line)
    }
    return lines
  }

  function paint(aspect) {
    const [width, height] = aspects[aspect]
    const text = field().value.trim()
    const family = field('font').value
    const weight = field('bold').checked ? 'bold' : 'normal'
    const size = number('size', 5, 2, 12)
    const color = field('color').value
    const background = field('box').checked
    const horizontal = number('x', 50, 0, 100)
    const vertical = number('y', 79, 0, 100)
    const key = JSON.stringify([aspect, text, family, weight, size, color, background, horizontal, vertical])
    if (key === cache) return
    cache = key
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    ctx.clearRect(0, 0, width, height)
    if (!text) return
    let pixels = Math.round(height * size / 100)
    let lines, lineHeight, padding
    do {
      ctx.font = `${weight} ${pixels}px "${family}"`
      padding = Math.ceil(pixels * .26)
      lineHeight = Math.ceil(pixels * 1.24)
      lines = wrap(text, width * .92 - 2 * padding)
      if (lines.length * lineHeight + 2 * padding <= height * .92) break
      pixels--
    } while (pixels > 1)

    const w = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 2 * padding
    const h = lines.length * lineHeight + 2 * padding
    const x = Math.min(width - w, Math.max(0, width * horizontal / 100 - w / 2))
    const y = Math.min(height - h, Math.max(0, height * vertical / 100 - h / 2))
    box = { x, y, w, h }
    if (background) {
      ctx.fillStyle = 'rgba(0, 0, 0, .68)'
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, padding)
      ctx.fill()
    }
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = '#000'
    ctx.shadowBlur = background ? 0 : 4
    for (const [index, line] of lines.entries()) ctx.fillText(line, x + w / 2, y + padding + (index + .5) * lineHeight)
    ctx.shadowBlur = 0
    handle.style.setProperty('--text-left', x * 100 / width + '%')
    handle.style.setProperty('--text-top', y * 100 / height + '%')
    handle.style.setProperty('--text-width', w * 100 / width + '%')
    handle.style.setProperty('--text-height', h * 100 / height + '%')
  }

  function move(x, y) {
    field('x').value = Math.round(Math.min(100, Math.max(0, x)) * 10) / 10
    field('y').value = Math.round(Math.min(100, Math.max(0, y)) * 10) / 10
    paint(frame.dataset.aspect)
  }

  handle.onpointerdown = event => {
    if (event.button !== 0 || !box) return
    const rect = frame.getBoundingClientRect()
    drag = {
      x: event.clientX - rect.left - (box.x + box.w / 2) * rect.width / canvas.width,
      y: event.clientY - rect.top - (box.y + box.h / 2) * rect.height / canvas.height
    }
    handle.setPointerCapture(event.pointerId)
  }
  handle.onpointermove = event => {
    if (!drag) return
    const rect = frame.getBoundingClientRect()
    move(100 * (event.clientX - rect.left - drag.x) / rect.width, 100 * (event.clientY - rect.top - drag.y) / rect.height)
  }
  handle.onlostpointercapture = () => {
    if (drag) handle.dispatchEvent(new Event('caption-moved'))
    drag = null
  }
  handle.onkeydown = event => {
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
    if (!direction) return
    event.preventDefault()
    const step = event.shiftKey ? 5 : 1
    move(number('x', 50, 0, 100) + direction[0] * step, number('y', 79, 0, 100) + direction[1] * step)
    handle.dispatchEvent(new Event('caption-moved'))
  }

  return {
    timing,
    preview(aspect, show, movable) {
      canvas.hidden = !show
      handle.hidden = !show || !movable
      if (show) paint(aspect)
    },
    export(aspect, total) {
      const title = timing(total)
      if (!title) return null
      paint(aspect)
      return { start: title.start, end: title.end, image: canvas.toDataURL('image/png').split(',')[1] }
    }
  }
}
