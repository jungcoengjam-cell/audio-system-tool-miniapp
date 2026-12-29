const DEGREE = Math.PI / 180
const RAD_TO_DEGREE = 180 / Math.PI
const { createControls } = require('./controls')
const HEAT_COLORS = [
  '#654394', '#705ac5', '#526fde', '#348fea',
  '#21afd5', '#1bc2bc', '#35b66c', '#86c84b',
  '#c7d64a', '#f1d348', '#ffb139', '#fb8a34',
  '#f25b38', '#da3748', '#b32155', '#801848',
]
const HEAT_PACKED_COLORS = HEAT_COLORS.map((color) => Number.parseInt(color.slice(1), 16))

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value))
}

function channel(color, shift) {
  return color >>> shift & 255
}

function pack(red, green, blue) {
  return Math.round(red) << 16 | Math.round(green) << 8 | Math.round(blue)
}

function mix(base, foreground, amount) {
  return pack(
    channel(base, 16) + (channel(foreground, 16) - channel(base, 16)) * amount,
    channel(base, 8) + (channel(foreground, 8) - channel(base, 8)) * amount,
    channel(base, 0) + (channel(foreground, 0) - channel(base, 0)) * amount,
  )
}

function colorForLevel(level, target) {
  const index = clamp(6 + Math.floor((level - target) / 3), 0, HEAT_PACKED_COLORS.length - 1)
  return HEAT_PACKED_COLORS[index]
}

function format(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '—'
}

function themeFor(dark) {
  return dark
    ? {
      surface: 0x1c1c1e,
      outside: 0x25262a,
      audience: 0x292a2f,
      grid: '#56575e',
      text: '#f5f5f7',
      secondary: '#b4b4ba',
      contour: '#ffffff',
      outline: '#777880',
    }
    : {
      surface: 0xffffff,
      outside: 0xf0f1f5,
      audience: 0xf8f9fc,
      grid: '#c7c9d0',
      text: '#1d1d1f',
      secondary: '#696a70',
      contour: '#182330',
      outline: '#a9abb2',
    }
}

function createField(canvas, cssWidth, cssHeight, dpr, overlayCanvas) {
  const width = cssWidth
  const height = cssHeight
  const ratio = Math.min(dpr || 1, 2)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const context = canvas.getContext('2d')
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  const controls = createControls(overlayCanvas, cssWidth, cssHeight, dpr)
  const overlayContext = overlayCanvas.getContext('2d')
  const scaleX = canvas.width / width
  const scaleY = canvas.height / height
  const backgroundImage = context.createImageData(canvas.width, canvas.height)
  const backgroundPixels = new Uint32Array(backgroundImage.data.buffer)
  const fastRow = new Uint32Array(canvas.width)
  const rgbaScratch = new Uint8ClampedArray(4)
  const rgbaWord = new Uint32Array(rgbaScratch.buffer)
  const backgroundCellOffsets = new Int32Array(canvas.width)

  let layout
  let grid = new Float64Array(0)
  let gridColumns = 0
  let gridRows = 0
  let stepX = 0
  let stepY = 0
  let gridStep = 0
  let gridRevision = 0
  let packedCellColors = new Uint32Array(0)
  let colorRevision = -1
  let colorTarget
  let colorFront
  let colorRear
  let colorDark
  let previousLength
  let previousWidth
  let previousEar
  let previousSystemLevelDb
  let previousFront
  let previousRear
  let previousTarget
  let previousDark
  let hasRendered = false
  let areaReadout
  const speakers = []
  const activeSpeakers = []
  let activeLevels = new Float64Array(0)
  let mapControlsVisible = false
  let lastReadout = { total: '—', targetDifference: NaN }

  function packedRgba(color) {
    rgbaScratch[0] = channel(color, 16)
    rgbaScratch[1] = channel(color, 8)
    rgbaScratch[2] = channel(color, 0)
    rgbaScratch[3] = 255
    return rgbaWord[0]
  }

  function setLayout(scene) {
    if (layout && scene.length === layout.length && scene.width === layout.sceneWidth) return
    context.font = '10px sans-serif'
    // Keep 16 px clear at the edges for speaker markers.
    const sideMargin = 16 + Math.ceil(context.measureText(`−${format(scene.width / 2)} m`).width) + 2
    const scale = Math.min((width - 2 * sideMargin) / scene.length, (height - 60) / scene.width)
    const mapWidth = scene.length * scale
    const mapHeight = scene.width * scale
    layout = {
      left: (width - mapWidth) / 2,
      top: (height - mapHeight) / 2,
      mapWidth,
      mapHeight,
      length: scene.length,
      sceneWidth: scene.width,
    }
    layout.right = layout.left + layout.mapWidth
    layout.bottom = layout.top + layout.mapHeight
  }

  function mapX(x) {
    return layout.left + x / layout.length * layout.mapWidth
  }

  function mapY(y) {
    return layout.top + (layout.sceneWidth / 2 - y) / layout.sceneWidth * layout.mapHeight
  }

  function prepareSpeakers(scene) {
    let gridChanged = scene.length !== previousLength || scene.width !== previousWidth || scene.ear !== previousEar
      || scene.systemLevelDb !== previousSystemLevelDb || speakers.length !== scene.speakers.length
    speakers.length = scene.speakers.length
    activeSpeakers.length = 0

    for (let index = 0; index < scene.speakers.length; index += 1) {
      const source = scene.speakers[index]
      let speaker = speakers[index]
      if (!speaker) {
        speaker = {}
        speakers[index] = speaker
        gridChanged = true
      }
      if (speaker.on !== source.on || speaker.x !== source.x || speaker.y !== source.y
        || speaker.height !== source.height || speaker.yaw !== source.yaw || speaker.tilt !== source.tilt
        || speaker.horizontal !== source.horizontal || speaker.vertical !== source.vertical
        || speaker.axisSpl !== source.axisSpl) gridChanged = true

      speaker.id = source.id
      speaker.on = source.on
      speaker.x = source.x
      speaker.y = source.y
      speaker.height = source.height
      speaker.h = source.height - scene.ear
      speaker.yaw = source.yaw
      speaker.tilt = source.tilt
      speaker.horizontal = source.horizontal
      speaker.vertical = source.vertical
      speaker.axisSpl = source.axisSpl
      speaker.systemLevelDb = scene.systemLevelDb
      speaker.hasCoverage = Number.isFinite(source.horizontal) && source.horizontal > 0
        && Number.isFinite(source.vertical) && source.vertical > 0
        && Number.isFinite(source.axisSpl)
      speaker.fullSphere = source.horizontal === 360 && source.vertical === 180
      speaker.active = source.on && speaker.hasCoverage
      const yaw = source.yaw * DEGREE
      const tilt = source.tilt * DEGREE
      speaker.cosYaw = Math.cos(yaw)
      speaker.sinYaw = Math.sin(yaw)
      speaker.cosTilt = Math.cos(tilt)
      speaker.sinTilt = Math.sin(tilt)
      if (speaker.active) activeSpeakers.push(speaker)
    }

    previousLength = scene.length
    previousWidth = scene.width
    previousEar = scene.ear
    previousSystemLevelDb = scene.systemLevelDb
    return gridChanged
  }

  function evaluateSpeaker(speaker, x, y, metrics) {
    const dx = x - speaker.x
    const dy = y - speaker.y
    const distance = Math.hypot(dx, dy, speaker.h)
    const u = dx * speaker.cosYaw + dy * speaker.sinYaw
    const v = dy * speaker.cosYaw - dx * speaker.sinYaw
    const z = u * speaker.cosTilt + speaker.h * speaker.sinTilt
    const p = speaker.h * speaker.cosTilt - u * speaker.sinTilt
    const azimuth = Math.atan2(v, z) * RAD_TO_DEGREE
    const elevation = Math.atan2(p, Math.hypot(v, z)) * RAD_TO_DEGREE
    const distanceLoss = 20 * Math.log10(distance)
    const offAxisLoss = speaker.fullSphere
      ? 0
      : 6 * ((azimuth / (speaker.horizontal / 2)) ** 2 + (elevation / (speaker.vertical / 2)) ** 2)
    if (metrics) {
      metrics.distance = distance
      metrics.distanceLoss = distanceLoss
      metrics.offAxisLoss = offAxisLoss
    }
    return speaker.axisSpl + speaker.systemLevelDb - distanceLoss - offAxisLoss
  }

  function sumLevels(levels, count) {
    let maximum = -Infinity
    for (let index = 0; index < count; index += 1) {
      if (levels[index] > maximum) maximum = levels[index]
    }
    if (!Number.isFinite(maximum)) return -Infinity
    let energy = 0
    for (let index = 0; index < count; index += 1) {
      if (Number.isFinite(levels[index])) energy += 10 ** ((levels[index] - maximum) / 10)
    }
    return maximum + 10 * Math.log10(energy)
  }

  function combinedAt(x, y, levels = activeLevels) {
    for (let index = 0; index < activeSpeakers.length; index += 1) {
      levels[index] = evaluateSpeaker(activeSpeakers[index], x, y)
    }
    return sumLevels(levels, activeSpeakers.length)
  }

  function calculateGrid(scene, step) {
    gridColumns = Math.ceil(scene.length / step)
    gridRows = Math.ceil(scene.width / step)
    stepX = scene.length / gridColumns
    stepY = scene.width / gridRows
    grid = new Float64Array(gridColumns * gridRows)
    activeLevels = new Float64Array(activeSpeakers.length)
    for (let row = 0; row < gridRows; row += 1) {
      const y = scene.width / 2 - (row + 0.5) * stepY
      for (let column = 0; column < gridColumns; column += 1) {
        const x = (column + 0.5) * stepX
        grid[row * gridColumns + column] = combinedAt(x, y)
      }
    }
    gridStep = step
    gridRevision += 1
  }

  function midline(scene) {
    if (!activeSpeakers.length) return '—'
    const samples = Math.ceil((scene.rear - scene.front) / 0.05)
    const step = (scene.rear - scene.front) / samples
    const ranges = []
    let start = null
    let previousX = scene.front
    let previous = combinedAt(previousX, 0) - scene.target
    if (previous >= 0) start = scene.front
    for (let index = 1; index <= samples; index += 1) {
      const x = scene.front + index * step
      const difference = combinedAt(x, 0) - scene.target
      if (previous < 0 && difference >= 0) {
        start = Number.isFinite(previous)
          ? previousX + step * (-previous) / (difference - previous)
          : x
      } else if (previous >= 0 && difference < 0) {
        const end = Number.isFinite(difference)
          ? previousX + step * previous / (previous - difference)
          : previousX
        ranges.push([start === null ? scene.front : start, end])
        start = null
      }
      previousX = x
      previous = difference
    }
    if (start !== null) ranges.push([start, scene.rear])
    return ranges.length ? ranges.map((range) => `${format(range[0])}–${format(range[1])} m`).join('、') : '—'
  }

  function coverage(scene) {
    const result = { coverage: '0%', maxSpl: '—', minSpl: '—', spreadDb: '—' }
    const front = clamp(scene.front, 0, scene.length)
    const rear = clamp(scene.rear, 0, scene.length)
    const totalArea = Math.max(0, rear - front) * scene.width
    if (!totalArea) return result
    const firstColumn = Math.max(0, Math.floor(front / stepX))
    const lastColumn = Math.min(gridColumns - 1, Math.ceil(rear / stepX) - 1)
    let coveredArea = 0
    let maximum = -Infinity
    let minimum = Infinity
    for (let row = 0; row < gridRows; row += 1) {
      for (let column = firstColumn; column <= lastColumn; column += 1) {
        const overlap = Math.min((column + 1) * stepX, rear) - Math.max(column * stepX, front)
        if (overlap <= 0) continue
        const level = grid[row * gridColumns + column]
        if (level >= scene.target) coveredArea += overlap * stepY
        if (!Number.isFinite(level)) continue
        if (level > maximum) maximum = level
        if (level < minimum) minimum = level
      }
    }
    if (coveredArea) result.coverage = `${(coveredArea * 100 / totalArea).toFixed(1)}%`
    if (Number.isFinite(maximum) && Number.isFinite(minimum)) {
      result.maxSpl = format(maximum)
      result.minSpl = format(minimum)
      result.spreadDb = format(maximum - minimum)
    }
    return result
  }

  function readout(scene) {
    const levels = new Float64Array(speakers.length)
    levels.fill(-Infinity)
    let activeCount = 0
    const metrics = {}
    for (let index = 0; index < speakers.length; index += 1) {
      const speaker = speakers[index]
      if (!speaker.active) continue
      levels[index] = evaluateSpeaker(speaker, scene.seatX, scene.seatY)
      activeCount += 1
    }
    const total = sumLevels(levels, levels.length)
    const contributions = speakers.map((speaker, index) => ({
      id: speaker.id,
      level: speaker.active ? format(levels[index]) : '—',
    }))
    const focused = speakers.find((speaker) => speaker.id === scene.selectedId)
    if (focused && focused.hasCoverage) evaluateSpeaker(focused, scene.seatX, scene.seatY, metrics)
    let status = '无有效音箱'
    if (activeCount && Number.isFinite(total)) {
      const difference = total - scene.target
      if (difference >= 0) status = difference < 0.05 ? '达到目标' : `高于目标 ${difference.toFixed(1)} dB`
      else status = difference > -0.1 ? '低于目标 <0.1 dB' : `低于目标 ${Math.abs(difference).toFixed(1)} dB`
    }
    return {
      ...areaReadout,
      total: format(total),
      targetDifference: Number.isFinite(total) ? total - scene.target : NaN,
      status,
      contributions,
      distance: format(metrics.distance),
      distanceLoss: format(metrics.distanceLoss),
      offAxisLoss: format(metrics.offAxisLoss),
    }
  }

  function recolor(scene, dark) {
    if (colorRevision === gridRevision && colorTarget === scene.target
      && colorFront === scene.front && colorRear === scene.rear && colorDark === dark) return
    if (packedCellColors.length !== grid.length * 2) packedCellColors = new Uint32Array(grid.length * 2)
    const theme = themeFor(dark)
    for (let index = 0; index < grid.length; index += 1) {
      const level = grid[index]
      const color = Number.isFinite(level) ? colorForLevel(level, scene.target) : null
      const audience = color === null ? theme.audience : mix(theme.audience, color, 0.78)
      const outside = color === null ? theme.outside : mix(theme.outside, color, 0.26)
      packedCellColors[index * 2] = packedRgba(audience)
      packedCellColors[index * 2 + 1] = packedRgba(outside)
    }
    colorRevision = gridRevision
    colorTarget = scene.target
    colorFront = scene.front
    colorRear = scene.rear
    colorDark = dark
  }

  function paintFastBackground(scene, dark) {
    const surface = packedRgba(themeFor(dark).surface)
    backgroundPixels.fill(surface)
    const audienceLeft = clamp(Math.round(mapX(scene.front) * scaleX), 0, canvas.width)
    const audienceRight = clamp(Math.round(mapX(scene.rear) * scaleX), 0, canvas.width)
    for (let row = 0; row < gridRows; row += 1) {
      fastRow.fill(surface)
      const top = Math.max(0, Math.round((layout.top + row * layout.mapHeight / gridRows) * scaleY))
      const bottom = Math.min(canvas.height,
        Math.round((layout.top + (row + 1) * layout.mapHeight / gridRows) * scaleY))
      if (bottom <= top) continue
      for (let column = 0; column < gridColumns; column += 1) {
        const left = Math.max(0, Math.round((layout.left + column * layout.mapWidth / gridColumns) * scaleX))
        const right = Math.min(canvas.width,
          Math.round((layout.left + (column + 1) * layout.mapWidth / gridColumns) * scaleX))
        if (right <= left) continue
        const offset = (row * gridColumns + column) * 2
        const outside = packedCellColors[offset + 1]
        const audience = packedCellColors[offset]
        const splitLeft = clamp(audienceLeft, left, right)
        const splitRight = clamp(audienceRight, splitLeft, right)
        fastRow.fill(outside, left, splitLeft)
        fastRow.fill(audience, splitLeft, splitRight)
        fastRow.fill(outside, splitRight, right)
      }
      for (let pixelY = top; pixelY < bottom; pixelY += 1) {
        backgroundPixels.set(fastRow, pixelY * canvas.width)
      }
    }
    context.putImageData(backgroundImage, 0, 0)
  }

  function paintBackground(scene, dark, fast) {
    recolor(scene, dark)
    if (fast) {
      paintFastBackground(scene, dark)
      return
    }
    const pixels = backgroundPixels
    const surface = packedRgba(themeFor(dark).surface)
    const pixelWidth = canvas.width
    const pixelHeight = canvas.height
    pixels.fill(surface)

    for (let pixelX = 0; pixelX < pixelWidth; pixelX += 1) {
      const cssX = (pixelX + 0.5) / scaleX
      if (cssX < layout.left || cssX > layout.right) {
        backgroundCellOffsets[pixelX] = -1
      } else {
        const x = (cssX - layout.left) / layout.mapWidth * layout.length
        const column = clamp(Math.floor(x / stepX), 0, gridColumns - 1)
        backgroundCellOffsets[pixelX] = column * 2 + (x >= scene.front && x < scene.rear ? 0 : 1)
      }
    }

    let previousRow = -1
    for (let pixelY = 0; pixelY < pixelHeight; pixelY += 1) {
      const cssY = (pixelY + 0.5) / scaleY
      if (cssY < layout.top || cssY > layout.bottom) {
        previousRow = -1
        continue
      }
      const worldY = layout.sceneWidth / 2 - (cssY - layout.top) / layout.mapHeight * layout.sceneWidth
      const row = clamp(Math.floor((layout.sceneWidth / 2 - worldY) / stepY), 0, gridRows - 1)
      const destination = pixelY * pixelWidth
      if (row === previousRow) {
        pixels.copyWithin(destination, destination - pixelWidth, destination)
      } else {
        const rowOffset = row * gridColumns * 2
        for (let pixelX = 0; pixelX < pixelWidth; pixelX += 1) {
          const cellOffset = backgroundCellOffsets[pixelX]
          if (cellOffset >= 0) pixels[destination + pixelX] = packedCellColors[rowOffset + cellOffset]
        }
      }
      previousRow = row
    }
    context.putImageData(backgroundImage, 0, 0)
  }

  const edgePoints = new Float64Array(8)

  function edgePoint(edge, x0, y0, x1, y1, x2, y2, x3, y3, v0, v1, v2, v3, target) {
    let ax, ay, bx, by, av, bv
    if (edge === 0) { ax = x0; ay = y0; bx = x1; by = y1; av = v0; bv = v1 }
    else if (edge === 1) { ax = x1; ay = y1; bx = x2; by = y2; av = v1; bv = v2 }
    else if (edge === 2) { ax = x2; ay = y2; bx = x3; by = y3; av = v2; bv = v3 }
    else { ax = x3; ay = y3; bx = x0; by = y0; av = v3; bv = v0 }
    const delta = bv - av
    const part = delta ? clamp((target - av) / delta, 0, 1) : 0.5
    edgePoints[edge * 2] = ax + (bx - ax) * part
    edgePoints[edge * 2 + 1] = ay + (by - ay) * part
  }

  function contourSegment(first, second) {
    context.moveTo(mapX(edgePoints[first * 2]), mapY(edgePoints[first * 2 + 1]))
    context.lineTo(mapX(edgePoints[second * 2]), mapY(edgePoints[second * 2 + 1]))
  }

  function drawContour(scene, theme) {
    if (gridColumns < 2 || gridRows < 2) return
    context.beginPath()
    for (let row = 0; row < gridRows - 1; row += 1) {
      const y0 = scene.width / 2 - (row + 0.5) * stepY
      const y3 = y0 - stepY
      for (let column = 0; column < gridColumns - 1; column += 1) {
        let v0 = grid[row * gridColumns + column]
        let v1 = grid[row * gridColumns + column + 1]
        let v2 = grid[(row + 1) * gridColumns + column + 1]
        let v3 = grid[(row + 1) * gridColumns + column]
        if (!Number.isFinite(v0)) v0 = scene.target - 1e6
        if (!Number.isFinite(v1)) v1 = scene.target - 1e6
        if (!Number.isFinite(v2)) v2 = scene.target - 1e6
        if (!Number.isFinite(v3)) v3 = scene.target - 1e6
        const x0 = (column + 0.5) * stepX
        const x1 = x0 + stepX
        const x2 = x1
        const x3 = x0
        const a = v0 >= scene.target
        const b = v1 >= scene.target
        const c = v2 >= scene.target
        const d = v3 >= scene.target
        const code = (a ? 1 : 0) | (b ? 2 : 0) | (c ? 4 : 0) | (d ? 8 : 0)
        if (code === 0 || code === 15) continue
        if (a !== b) edgePoint(0, x0, y0, x1, y0, x2, y3, x3, y3, v0, v1, v2, v3, scene.target)
        if (b !== c) edgePoint(1, x0, y0, x1, y0, x2, y3, x3, y3, v0, v1, v2, v3, scene.target)
        if (c !== d) edgePoint(2, x0, y0, x1, y0, x2, y3, x3, y3, v0, v1, v2, v3, scene.target)
        if (d !== a) edgePoint(3, x0, y0, x1, y0, x2, y3, x3, y3, v0, v1, v2, v3, scene.target)
        const centerAbove = (v0 + v1 + v2 + v3) / 4 >= scene.target
        if (code === 1 || code === 14) contourSegment(0, 3)
        else if (code === 2 || code === 13) contourSegment(0, 1)
        else if (code === 3 || code === 12) contourSegment(1, 3)
        else if (code === 4 || code === 11) contourSegment(1, 2)
        else if (code === 6 || code === 9) contourSegment(0, 2)
        else if (code === 7 || code === 8) contourSegment(2, 3)
        else if (code === 5) {
          if (centerAbove) { contourSegment(0, 1); contourSegment(2, 3) }
          else { contourSegment(0, 3); contourSegment(1, 2) }
        } else if (code === 10) {
          if (centerAbove) { contourSegment(0, 3); contourSegment(1, 2) }
          else { contourSegment(0, 1); contourSegment(2, 3) }
        }
      }
    }
    context.strokeStyle = theme.contour
    context.lineWidth = 1.6
    context.stroke()
  }

  function drawStatic(scene, theme) {
    context.lineWidth = 0.8
    context.strokeStyle = theme.grid
    context.beginPath()
    const xTicks = [0, scene.front, scene.rear, scene.length]
    for (let index = 0; index < xTicks.length; index += 1) {
      const x = xTicks[index]
      if (index && x === xTicks[index - 1]) continue
      context.moveTo(mapX(x), layout.top)
      context.lineTo(mapX(x), layout.bottom)
    }
    for (const y of [-scene.width / 2, 0, scene.width / 2]) {
      context.moveTo(layout.left, mapY(y))
      context.lineTo(layout.right, mapY(y))
    }
    context.stroke()

    if (typeof context.setLineDash === 'function') context.setLineDash([4, 3])
    context.strokeStyle = theme.outline
    context.beginPath()
    context.moveTo(mapX(scene.front), layout.top)
    context.lineTo(mapX(scene.front), layout.bottom)
    context.moveTo(mapX(scene.rear), layout.top)
    context.lineTo(mapX(scene.rear), layout.bottom)
    context.stroke()
    if (typeof context.setLineDash === 'function') context.setLineDash([])
    context.strokeStyle = theme.outline
    context.strokeRect(layout.left, layout.top, layout.mapWidth, layout.mapHeight)

    context.fillStyle = theme.secondary
    context.font = '10px sans-serif'
    context.textBaseline = 'middle'
    context.textAlign = 'right'
    const tickOffset = Math.max(12, layout.mapHeight / 2)
    const centerY = height / 2
    context.fillText(`${format(scene.width / 2)} m`, layout.left - 16, centerY - tickOffset)
    context.fillText('0', layout.left - 16, centerY)
    context.fillText(`−${format(scene.width / 2)} m`, layout.left - 16, centerY + tickOffset)
    context.textBaseline = 'top'
    context.textAlign = 'left'
    context.fillText('0', layout.left, layout.bottom + 16)
    context.textAlign = 'right'
    context.fillText(`${format(scene.length)} m`, layout.right, layout.bottom + 16)

    context.fillStyle = theme.text
    context.font = '600 10px sans-serif'
    context.textBaseline = 'bottom'
    const frontLabel = `前排 ${format(scene.front)} m`
    const rearLabel = `后排 ${format(scene.rear)} m`
    const frontWidth = context.measureText(frontLabel).width
    const rearWidth = context.measureText(rearLabel).width
    let frontLabelX = mapX(scene.front)
    let rearLabelX = mapX(scene.rear)
    const labelInset = 4
    const frontY = layout.top - 17
    frontLabelX = clamp(frontLabelX, frontWidth / 2 + labelInset, width - frontWidth / 2 - labelInset)
    rearLabelX = clamp(rearLabelX, rearWidth / 2 + labelInset, width - rearWidth / 2 - labelInset)
    const gap = (frontWidth + rearWidth) / 2 + 8
    const maxRear = width - labelInset - rearWidth / 2
    let rearY = frontY
    if (rearLabelX - frontLabelX < gap) {
      if (layout.top >= 45) rearY = frontY - 16
      else {
        frontLabelX = Math.min(frontLabelX, maxRear - gap)
        rearLabelX = Math.max(rearLabelX, frontLabelX + gap)
      }
    }
    context.textAlign = 'center'
    context.fillText(frontLabel, frontLabelX, frontY)
    context.fillText(rearLabel, rearLabelX, rearY)
  }

  function render(scene, dark, fast = false, showMapControls, activeMode = null) {
    if (typeof showMapControls === 'boolean') mapControlsVisible = showMapControls
    const gridChanged = prepareSpeakers(scene)
    const normalStep = Math.max(0.1, scene.length / 200, scene.width / 150)
    const requestedStep = fast
      ? Math.max(normalStep * 2, Math.sqrt(scene.length * scene.width * activeSpeakers.length / 24000))
      : normalStep
    const resolutionChanged = gridChanged || gridStep !== requestedStep && (!fast || gridChanged)
    if (resolutionChanged) calculateGrid(scene, requestedStep)

    setLayout(scene)
    const isDark = dark === true
    const fullDraw = !hasRendered || resolutionChanged || scene.front !== previousFront || scene.rear !== previousRear
      || scene.target !== previousTarget || isDark !== previousDark
    const theme = themeFor(isDark)
    if (fullDraw) {
      areaReadout = { ...coverage(scene), midline: midline(scene) }
      paintBackground(scene, isDark, fast)
      drawStatic(scene, theme)
      drawContour(scene, theme)
    }

    previousFront = scene.front
    previousRear = scene.rear
    previousTarget = scene.target
    previousDark = isDark
    hasRendered = true
    lastReadout = readout(scene)
    controls.draw(scene, isDark, layout, activeMode, mapControlsVisible, lastReadout)
    return lastReadout
  }

  function drawSidePreview(scene, dark, mode) {
    const source = scene.speakers.find((speaker) => speaker.id === scene.selectedId)
    const prepared = speakers.find((speaker) => speaker.id === scene.selectedId)
    const surface = dark ? '#202125' : '#ffffff'
    const ink = dark ? '#f5f5f7' : '#1d1d1f'
    const secondary = dark ? '#b4b4ba' : '#696a70'
    const rule = dark ? '#56575e' : '#c7c9d0'
    const accent = dark ? '#64d2ff' : '#007aff'
    const ground = height - 61
    const top = 48
    const left = 44
    const right = width - 22
    const maxHeight = Math.max(7.2, source ? source.height + 0.2 : 7.2)
    const heightScale = (ground - top - 8) / maxHeight
    const heightY = (metres) => ground - metres * heightScale

    overlayContext.fillStyle = surface
    overlayContext.fillRect(0, 0, width, height)
    overlayContext.strokeStyle = rule
    overlayContext.lineWidth = 1
    overlayContext.strokeRect(8.5, 8.5, width - 17, height - 17)
    overlayContext.fillStyle = ink
    overlayContext.font = '600 13px sans-serif'
    overlayContext.textAlign = 'left'
    overlayContext.textBaseline = 'middle'
    overlayContext.fillText(mode === 'tilt' ? '下倾测试 · 侧视示意' : '高度测试 · 侧视示意', 18, 25)
    overlayContext.font = '10px sans-serif'
    overlayContext.fillStyle = secondary
    overlayContext.textAlign = 'right'
    if (source) overlayContext.fillText(`#${source.id} · 下倾 ${format(source.tilt)}°`, width - 18, 24)
    overlayContext.textAlign = 'left'
    overlayContext.fillText(`音箱 ${source ? format(source.height) : '—'} m`, 18, 39)
    overlayContext.textAlign = 'right'
    overlayContext.fillText(`听音耳高 ${format(scene.ear)} m`, width - 18, 39)

    overlayContext.strokeStyle = rule
    overlayContext.lineWidth = 0.8
    overlayContext.beginPath()
    for (const metres of [0, 1, 2, 4, 6]) {
      if (metres > maxHeight) continue
      const y = heightY(metres)
      overlayContext.moveTo(left, y)
      overlayContext.lineTo(right, y)
      overlayContext.fillStyle = secondary
      overlayContext.font = '10px sans-serif'
      overlayContext.textAlign = 'right'
      overlayContext.textBaseline = 'middle'
      overlayContext.fillText(String(metres), left - 6, y)
    }
    overlayContext.stroke()
    const earY = heightY(scene.ear)
    overlayContext.strokeStyle = rule
    overlayContext.lineWidth = 1.5
    overlayContext.beginPath()
    overlayContext.moveTo(left, ground)
    overlayContext.lineTo(right, ground)
    overlayContext.moveTo(left, earY)
    overlayContext.lineTo(right, earY)
    overlayContext.stroke()
    let distance = NaN
    let level = NaN
    if (source) {
      const dx = scene.seatX - source.x
      const dy = scene.seatY - source.y
      distance = Math.hypot(dx, dy, source.height - scene.ear)
      if (prepared && prepared.active) {
        const pointSpeaker = {
          ...prepared,
          height: source.height,
          h: source.height - scene.ear,
          systemLevelDb: scene.systemLevelDb,
          cosTilt: Math.cos(source.tilt * DEGREE),
          sinTilt: Math.sin(source.tilt * DEGREE),
        }
        level = evaluateSpeaker(pointSpeaker, scene.seatX, scene.seatY)
      }

      const speakerX = left + 38
      const listenerX = right - 34
      const speakerY = heightY(source.height)
      overlayContext.strokeStyle = accent
      overlayContext.lineWidth = 1.7
      overlayContext.beginPath()
      overlayContext.moveTo(speakerX, speakerY)
      overlayContext.lineTo(listenerX - 4, earY - 4)
      overlayContext.stroke()
      overlayContext.beginPath()
      overlayContext.arc(listenerX, earY - 4, 4, 0, Math.PI * 2)
      overlayContext.moveTo(listenerX, earY)
      overlayContext.lineTo(listenerX, ground)
      overlayContext.stroke()
      const speakerAngle = source.tilt * DEGREE
      const cosAngle = Math.cos(speakerAngle)
      const sinAngle = Math.sin(speakerAngle)
      const halfWidth = 8
      const halfHeight = clamp(heightScale * 1.15, 12, 16)
      const sidePoint = (x, y) => [
        speakerX + x * cosAngle - y * sinAngle,
        speakerY + x * sinAngle + y * cosAngle,
      ]
      const outline = [
        [-halfWidth + 2, -halfHeight], [halfWidth - 2, -halfHeight],
        [halfWidth, -halfHeight + 2], [halfWidth, halfHeight - 2],
        [halfWidth - 2, halfHeight], [-halfWidth + 2, halfHeight],
        [-halfWidth, halfHeight - 2], [-halfWidth, -halfHeight + 2],
      ]
      overlayContext.globalAlpha = source.on ? 1 : 0.56
      overlayContext.beginPath()
      const firstPoint = sidePoint(outline[0][0], outline[0][1])
      overlayContext.moveTo(firstPoint[0], firstPoint[1])
      for (let index = 1; index < outline.length; index += 1) {
        const point = sidePoint(outline[index][0], outline[index][1])
        overlayContext.lineTo(point[0], point[1])
      }
      overlayContext.closePath()
      overlayContext.fillStyle = dark ? '#36393f' : '#e8ebf0'
      overlayContext.strokeStyle = dark ? '#a6aab3' : '#69717c'
      overlayContext.lineWidth = 1.2
      overlayContext.fill()
      overlayContext.stroke()

      const panel = [
        [-halfWidth + 2, -halfHeight + 3], [halfWidth - 4, -halfHeight + 3],
        [halfWidth - 4, halfHeight - 3], [-halfWidth + 2, halfHeight - 3],
      ]
      overlayContext.beginPath()
      const firstPanelPoint = sidePoint(panel[0][0], panel[0][1])
      overlayContext.moveTo(firstPanelPoint[0], firstPanelPoint[1])
      for (let index = 1; index < panel.length; index += 1) {
        const point = sidePoint(panel[index][0], panel[index][1])
        overlayContext.lineTo(point[0], point[1])
      }
      overlayContext.closePath()
      overlayContext.fillStyle = dark ? '#2a2d32' : '#d5dbe3'
      overlayContext.fill()

      const baffle = [
        [halfWidth - 4, -halfHeight + 3], [halfWidth - 1, -halfHeight + 3],
        [halfWidth - 1, halfHeight - 3], [halfWidth - 4, halfHeight - 3],
      ]
      overlayContext.beginPath()
      const firstBafflePoint = sidePoint(baffle[0][0], baffle[0][1])
      overlayContext.moveTo(firstBafflePoint[0], firstBafflePoint[1])
      for (let index = 1; index < baffle.length; index += 1) {
        const point = sidePoint(baffle[index][0], baffle[index][1])
        overlayContext.lineTo(point[0], point[1])
      }
      overlayContext.closePath()
      overlayContext.fillStyle = accent
      overlayContext.fill()
      overlayContext.strokeStyle = dark ? '#163041' : '#d9edff'
      overlayContext.lineWidth = 0.8
      for (let grilleY = -halfHeight + 5; grilleY <= halfHeight - 4; grilleY += 4) {
        const start = sidePoint(halfWidth - 3.5, grilleY)
        const end = sidePoint(halfWidth - 1.5, grilleY)
        overlayContext.beginPath()
        overlayContext.moveTo(start[0], start[1])
        overlayContext.lineTo(end[0], end[1])
        overlayContext.stroke()
      }

      const bracketBase = sidePoint(-halfWidth, 0)
      const hinge = sidePoint(-halfWidth - 5, 0)
      overlayContext.strokeStyle = secondary
      overlayContext.lineWidth = 1.5
      overlayContext.beginPath()
      overlayContext.moveTo(bracketBase[0], bracketBase[1])
      overlayContext.lineTo(hinge[0], hinge[1])
      overlayContext.stroke()
      overlayContext.fillStyle = surface
      overlayContext.strokeStyle = accent
      overlayContext.lineWidth = 1.2
      overlayContext.beginPath()
      overlayContext.arc(hinge[0], hinge[1], 3.5, 0, Math.PI * 2)
      overlayContext.fill()
      overlayContext.stroke()
      overlayContext.globalAlpha = 1
      overlayContext.fillStyle = ink
      overlayContext.font = '10px sans-serif'
      overlayContext.textAlign = 'center'
      overlayContext.textBaseline = 'bottom'
      overlayContext.fillText('听音点', listenerX, earY - 11)

      const arrowAngle = source.tilt * DEGREE
      const arrowX = speakerX + Math.cos(arrowAngle) * 11
      const arrowY = speakerY + Math.sin(arrowAngle) * 11
      const endX = arrowX + Math.cos(arrowAngle) * 23
      const endY = arrowY + Math.sin(arrowAngle) * 23
      overlayContext.strokeStyle = secondary
      overlayContext.lineWidth = 1
      overlayContext.setLineDash([3, 2])
      overlayContext.beginPath()
      overlayContext.moveTo(arrowX, arrowY)
      overlayContext.lineTo(endX, endY)
      overlayContext.stroke()
      overlayContext.setLineDash([])
      overlayContext.beginPath()
      overlayContext.moveTo(endX, endY)
      overlayContext.lineTo(endX - Math.cos(arrowAngle - 0.6) * 5, endY - Math.sin(arrowAngle - 0.6) * 5)
      overlayContext.moveTo(endX, endY)
      overlayContext.lineTo(endX - Math.cos(arrowAngle + 0.6) * 5, endY - Math.sin(arrowAngle + 0.6) * 5)
      overlayContext.stroke()
    }

    overlayContext.fillStyle = ink
    overlayContext.font = '600 11px sans-serif'
    overlayContext.textAlign = 'left'
    overlayContext.textBaseline = 'top'
    const levelText = Number.isFinite(level) ? `${format(level)} dB` : '—'
    overlayContext.fillText(`斜距 ${format(distance)} m  ·  单箱听音点 ${levelText}`, 18, height - 42)
    overlayContext.fillStyle = secondary
    overlayContext.font = '10px sans-serif'
    overlayContext.fillText('直达声估算，已计入朝向和下倾。', 18, height - 25)
  }

  function preview(scene, dark, mode, showMapControls) {
    if (typeof showMapControls === 'boolean') mapControlsVisible = showMapControls
    let seatReadout = lastReadout
    if (mode === 'seat') {
      const total = combinedAt(scene.seatX, scene.seatY)
      seatReadout = {
        total: format(total),
        targetDifference: Number.isFinite(total) ? total - scene.target : NaN,
      }
    }
    controls.draw(scene, dark === true, layout, mode, mapControlsVisible, seatReadout)
    if (mode === 'height' || mode === 'tilt') drawSidePreview(scene, dark === true, mode)
  }

  function position(px, py, movingSpeaker = false) {
    if (!layout || (!movingSpeaker && (px < layout.left || px > layout.right || py < layout.top || py > layout.bottom))) return null
    const x = (px - layout.left) / layout.mapWidth * layout.length
    const y = layout.sceneWidth / 2 - (py - layout.top) / layout.mapHeight * layout.sceneWidth
    if (movingSpeaker) return { x, y }
    return {
      x: Number(clamp(x, 0, layout.length).toFixed(1)),
      y: Number(clamp(y, -layout.sceneWidth / 2, layout.sceneWidth / 2).toFixed(1)),
    }
  }

  function hit(px, py) {
    return controls.hit(px, py)
  }

  return { render, preview, hit, position }
}

module.exports = { HEAT_COLORS, createField }
