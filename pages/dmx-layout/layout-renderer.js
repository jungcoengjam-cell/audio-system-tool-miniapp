const { shorten, createStageGeometry, getSceneBounds, layoutFixturePoint } = require('./layout-model')

const GROUP_COLORS = ['#5856d6', '#007aff', '#00a878', '#d97706', '#c24182', '#4759c9']
const LAYOUT_GROUP_COLORS = ['#8a2bff', '#007aff', '#00b8ba']
const LAYOUT_GROUP_BANDS = ['#f2edff', '#eaf3ff', '#e8f8f7']
const CANVAS_THEMES = {
light: { background: '#f5f5f7', text: '#1d1d1f', secondary: '#6e6e73', stage: '#ffffff', border: '#88888d', rail: '#7a808a', accent: '#007aff', side: '#00b8ba', selected: '#111111', markerText: '#ffffff', markerOutline: '#ffffff', success: '#248a3d' },
dark: { background: '#000000', text: '#ffffff', secondary: '#c7c7cc', stage: '#1c1c1e', border: '#88888d', rail: '#8e8e93', accent: '#0a84ff', side: '#63d391', selected: '#ffffff', markerText: '#ffffff', markerOutline: '#ffffff', success: '#63d391' },
}
const EXPORT_COLORS = {
light: { background: '#ffffff', title: '#17243b', secondary: '#55647b', card: '#f5f7fb', border: '#d7deea', heading: '#283a56', text: '#334155', footer: '#7b8492' },
dark: { background: '#000000', title: '#ffffff', secondary: '#c7c7cc', card: '#1c1c1e', border: '#444449', heading: '#f5f5f7', text: '#d1d1d6', footer: '#98989d' },
}
function getCanvasTheme(theme) {
return CANVAS_THEMES[theme === 'dark' ? 'dark' : 'light']
}
function getMarkerTextColor(hex) {
const value = String(hex || '').replace('#', '')
if (value.length !== 6) return '#ffffff'
const rgb = [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255)
const luminance = rgb.map((channel) => channel <= .03928 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4)
.reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0)
return (luminance + .05) / .05 >= 4.5 ? '#000000' : '#ffffff'
}
function stageScreenPoint(point, view = {}) {
  const scale = Number.isFinite(view.s) && view.s > 0 ? view.s : 1
  return { x: point.x * scale + (Number(view.x) || 0), y: point.y * scale + (Number(view.y) || 0) }
}

function estimateExportTextWidth(value, fontSize) {
  return Array.from(String(value || '')).reduce((width, character) => {
    if (/\s/.test(character)) return width + fontSize * .36
    if (/[\u2e80-\u9fff\uf900-\ufaff]/.test(character)) return width + fontSize
    if (/[.,:;!'|]/.test(character)) return width + fontSize * .38
    return width + fontSize * .62
  }, 0)
}

function measureCanvasTextWidth(ctx, value, fontSize) {
  const text = String(value || '')
  const size = Number(fontSize) > 0 ? Number(fontSize) : 16
  if (typeof ctx.setFontSize === 'function') {
    try { ctx.setFontSize(size) } catch (_) {}
  }
  if (typeof ctx.measureText === 'function') {
    try {
      const metrics = ctx.measureText(text)
      const width = Number(typeof metrics === 'number' ? metrics : metrics && metrics.width)
      if (Number.isFinite(width) && width > 0) return width
    } catch (_) {}
  }
  return Math.max(estimateExportTextWidth(text, size), Array.from(text).length * size)
}

function wrapExportText(value, maxWidth, fontSize) {
  const text = String(value || '')
  if (!text) return ['']
  const lines = []
  let line = ''
  Array.from(text).forEach((character) => {
    const candidate = line + character
    if (line && estimateExportTextWidth(candidate, fontSize) > maxWidth) {
      lines.push(line)
      line = character
    } else {
      line = candidate
    }
  })
  if (line) lines.push(line)
  return lines
}

function drawStageLine(ctx, view, x1, y1, x2, y2) {
  const start = stageScreenPoint({ x: x1, y: y1 }, view)
  const end = stageScreenPoint({ x: x2, y: y2 }, view)
  ctx.beginPath()
  ctx.moveTo(start.x, start.y)
  ctx.lineTo(end.x, end.y)
  ctx.stroke()
}

function classifyFixtureVisualType(fixture = {}) {
  const label = [fixture.fixtureType, fixture.fixtureModel, fixture.model, fixture.groupName, fixture.name]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  if (/(摇头|moving|beam|hybrid|wash|aura)/i.test(label)) return 'moving'
  if (/(成像|追光|聚光|profile|follow\s?spot|ellipsoidal)/i.test(label)) return 'profile'
  return 'soft'
}

function isGroundPosition(position) {
  return Boolean(position && (position.kind === 'ground' || position.ground === true))
}

function drawAddressSetBadge(ctx, point, fixtureSize, theme) {
  const radius = Math.max(5, Math.min(8, Number(fixtureSize) * .38))
  const x = point.x + radius * 1.35
  const y = point.y - radius * 1.35
  ctx.beginPath()
  ctx.setFillStyle(theme.stage)
  ctx.setStrokeStyle(theme.success)
  ctx.setLineWidth(1.5)
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.setFillStyle(theme.success)
  ctx.setFontSize(Math.max(8, radius * 1.65))
  ctx.setTextAlign('center')
  ctx.fillText('✓', x, y + radius * .36)
  ctx.setTextAlign('left')
}

function drawFixtureMiniature(ctx, point, type, color, size) {
  const unit = Math.max(5, Number(size) || 12)
  const centerX = point.x
  const centerY = point.y
  const lineWidth = Math.max(1, unit * .075)
  const baseWidth = unit * .38
  const baseHeight = Math.max(1.5, unit * .12)
  const headCenterY = centerY - unit * .27
  const headHeight = unit * .3
  const headWidth = type === 'soft' ? unit * .82 : unit * .68
  const baseTop = centerY + unit * .22

  ctx.setLineWidth(lineWidth)
  ctx.setStrokeStyle(color)
  ctx.setFillStyle('#ffffff')
  ctx.fillRect(centerX - baseWidth / 2, baseTop, baseWidth, baseHeight)
  ctx.strokeRect(centerX - baseWidth / 2, baseTop, baseWidth, baseHeight)

  ctx.beginPath()
  ctx.moveTo(centerX - unit * .28, headCenterY + headHeight * .22)
  ctx.lineTo(centerX - unit * .22, centerY + unit * .09)
  ctx.lineTo(centerX - unit * .13, baseTop)
  ctx.moveTo(centerX + unit * .28, headCenterY + headHeight * .22)
  ctx.lineTo(centerX + unit * .22, centerY + unit * .09)
  ctx.lineTo(centerX + unit * .13, baseTop)
  ctx.stroke()

  if (type === 'moving') {
    ctx.beginPath()
    ctx.moveTo(centerX - headWidth * .47, headCenterY - headHeight * .1)
    ctx.lineTo(centerX + headWidth * .39, headCenterY - headHeight * .35)
    ctx.lineTo(centerX + headWidth * .47, headCenterY + headHeight * .34)
    ctx.lineTo(centerX - headWidth * .37, headCenterY + headHeight * .2)
    ctx.closePath()
    ctx.setFillStyle('#ffffff')
    ctx.fill()
    ctx.setStrokeStyle(color)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(centerX + unit * .22, headCenterY - unit * .03, Math.max(1, unit * .09), 0, Math.PI * 2)
    ctx.setFillStyle(color)
    ctx.fill()
  } else {
    ctx.setFillStyle('#ffffff')
    ctx.fillRect(centerX - headWidth / 2, headCenterY - headHeight / 2, headWidth, headHeight)
    ctx.setStrokeStyle(color)
    ctx.strokeRect(centerX - headWidth / 2, headCenterY - headHeight / 2, headWidth, headHeight)
    if (type === 'profile') {
      ctx.beginPath()
      ctx.arc(centerX, headCenterY, Math.max(1, unit * .1), 0, Math.PI * 2)
      ctx.setFillStyle(color)
      ctx.fill()
    } else {
      const lensSize = Math.max(1, unit * .08)
      ;[-1, 0, 1].forEach((offset) => {
        ctx.setFillStyle(color)
        ctx.fillRect(centerX + offset * unit * .2 - lensSize / 2, headCenterY - lensSize / 2, lensSize, lensSize)
      })
    }
  }
}

function renderStageDiagram(ctx, snapshot, options = {}) {
  const geometry = snapshot.geometry
  if (!geometry?.stage) return
  const theme = snapshot.theme || CANVAS_THEMES.light
  const view = options.view || { s: 1, x: 0, y: 0 }
  const scale = Number.isFinite(view.s) && view.s > 0 ? view.s : 1
  const stage = geometry.stage
  const origin = stageScreenPoint({ x: stage.left, y: stage.top }, view)
  const stageWidth = stage.width * scale
  const stageHeight = stage.height * scale
  const pixelRatio = Number(options.pixelRatio) > 0 ? Number(options.pixelRatio) : 1
  const text = (value, x, y, size = 18, color = theme.text, align = 'left') => {
    ctx.setFillStyle(color)
    ctx.setTextAlign(align)
    // Canvas text is specified in device pixels and should remain legible while zooming.
    ctx.setFontSize(size * pixelRatio)
    ctx.fillText(String(value), x, y)
  }
  const annotations = []
  const viewportWidth = Number(options.backgroundWidth) || geometry.canvasWidth
  const viewportHeight = Number(options.backgroundHeight) || geometry.canvasHeight
  const annotationOffsets = (xOffsets, yOffsets) => {
    const offsets = []
    yOffsets.forEach((dy) => xOffsets.forEach((dx) => offsets.push({ dx, dy })))
    return offsets
  }
  const queueAnnotation = (value, x, y, size, color, align, priority, offsets = [{ dx: 0, dy: 0 }]) => {
    annotations.push({ value: String(value), x, y, size, color, align, priority, offsets, order: annotations.length })
  }
  const annotationBounds = (item, x, y, fontSize, width) => {
    const left = item.align === 'right' ? x - width : item.align === 'center' ? x - width / 2 : x
    return { left, right: left + width, top: y - fontSize * .96, bottom: y + fontSize * .32 }
  }
  const drawAnnotations = () => {
    const reserved = []
    annotations.sort((a, b) => b.priority - a.priority || a.order - b.order).forEach((item) => {
      const fontSize = item.size * pixelRatio
      const width = measureCanvasTextWidth(ctx, item.value, fontSize)
      for (const offset of item.offsets) {
        const x = item.x + offset.dx
        const y = item.y + offset.dy
        const bounds = annotationBounds(item, x, y, fontSize, width)
        const inset = 6 * pixelRatio
        if (bounds.left < inset || bounds.right > viewportWidth - inset
          || bounds.top < inset || bounds.bottom > viewportHeight - inset) continue
        const overlaps = reserved.some((other) => bounds.left < other.right + 4 * pixelRatio
          && bounds.right + 4 * pixelRatio > other.left
          && bounds.top < other.bottom + 4 * pixelRatio
          && bounds.bottom + 4 * pixelRatio > other.top)
        if (overlaps) continue
        text(item.value, x, y, item.size, item.color, item.align)
        reserved.push(bounds)
        break
      }
    })
  }
  if (options.background) {
    ctx.setFillStyle(options.background)
    ctx.fillRect(options.backgroundX || 0, options.backgroundY || 0, options.backgroundWidth || geometry.canvasWidth, options.backgroundHeight || geometry.canvasHeight)
  }
  if (!options.hideGrid && geometry.pixelsPerMeter * scale >= 22) {
    const gridStep = geometry.pixelsPerMeter * .5
    const viewportWidth = Number(options.backgroundWidth) || geometry.canvasWidth
    const viewportHeight = Number(options.backgroundHeight) || geometry.canvasHeight
    const worldLeft = -((Number(view.x) || 0) / scale)
    const worldTop = -((Number(view.y) || 0) / scale)
    const worldRight = (viewportWidth - (Number(view.x) || 0)) / scale
    const worldBottom = (viewportHeight - (Number(view.y) || 0)) / scale
    const firstX = stage.left + Math.floor((worldLeft - stage.left) / gridStep) * gridStep
    const firstY = stage.top + Math.floor((worldTop - stage.top) / gridStep) * gridStep
    const gridViewport = options.gridViewport
    const canClipGrid = gridViewport
      && typeof ctx.save === 'function'
      && typeof ctx.restore === 'function'
      && typeof ctx.rect === 'function'
      && typeof ctx.clip === 'function'
    if (canClipGrid) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(gridViewport.x, gridViewport.y, gridViewport.width, gridViewport.height)
      ctx.clip()
    }
    ctx.setStrokeStyle(options.gridColor || (theme.background === '#000000' ? '#111214' : '#f3f5f8'))
    ctx.setLineWidth(Math.max(.5, scale))
    for (let x = firstX; x <= worldRight; x += gridStep) drawStageLine(ctx, view, x, worldTop, x, worldBottom)
    for (let y = firstY; y <= worldBottom; y += gridStep) drawStageLine(ctx, view, worldLeft, y, worldRight, y)
    if (canClipGrid) ctx.restore()
  }
  ctx.setFillStyle(theme.stage)
  ctx.setStrokeStyle(theme.border)
  ctx.setLineWidth(Math.max(1, 2 * scale))
  ctx.fillRect(origin.x, origin.y, stageWidth, stageHeight)
  ctx.strokeRect(origin.x, origin.y, stageWidth, stageHeight)

  if (!options.hideGrid && geometry.pixelsPerMeter * scale >= 22) {
    ctx.setStrokeStyle(options.gridColor || (theme.background === '#000000' ? '#17171a' : '#eef0f4'))
    ctx.setLineWidth(Math.max(.5, scale))
    for (let distance = .5; distance < geometry.widthMeters; distance += .5) {
      const x = stage.left + distance * geometry.pixelsPerMeter
      if (x < stage.left + stage.width) drawStageLine(ctx, view, x, stage.top, x, stage.top + stage.height)
    }
    for (let distance = .5; distance < geometry.depthMeters; distance += .5) {
      const y = stage.top + distance * geometry.pixelsPerMeter
      if (y < stage.top + stage.height) drawStageLine(ctx, view, stage.left, y, stage.left + stage.width, y)
    }
  }

  const margin = 28
  ctx.setStrokeStyle(theme.accent)
  ctx.setLineWidth(Math.max(1, 1.5 * scale))
  const widthY = stage.top - margin
  drawStageLine(ctx, view, stage.left, widthY, stage.left + stage.width, widthY)
  drawStageLine(ctx, view, stage.left, widthY - 5, stage.left, widthY + 5)
  drawStageLine(ctx, view, stage.left + stage.width, widthY - 5, stage.left + stage.width, widthY + 5)
  const widthText = `${geometry.widthMeters} m`
  const widthFontSize = 16 * pixelRatio
  const widthTextWidth = measureCanvasTextWidth(ctx, widthText, widthFontSize)
  const annotationInset = 6 * pixelRatio
  const widthLabelPoint = stageScreenPoint({ x: 0, y: widthY - 7 }, view)
  const widthMinX = annotationInset + widthTextWidth / 2
  const widthMaxX = viewportWidth - annotationInset - widthTextWidth / 2
  const widthMinY = annotationInset + widthFontSize * .96
  const widthMaxY = viewportHeight - annotationInset - widthFontSize * .32
  const widthLabelX = widthMinX <= widthMaxX
    ? Math.max(widthMinX, Math.min(widthMaxX, origin.x + stageWidth / 2))
    : viewportWidth / 2
  const widthLabelY = widthMinY <= widthMaxY
    ? Math.max(widthMinY, Math.min(widthMaxY, widthLabelPoint.y))
    : Math.max(widthFontSize * .96, Math.min(viewportHeight - widthFontSize * .32, widthLabelPoint.y))
  queueAnnotation(widthText, widthLabelX, widthLabelY, 16, theme.text, 'center', 120,
    annotationOffsets([0, -24 * pixelRatio, 24 * pixelRatio], [0, 18 * pixelRatio, -18 * pixelRatio, 36 * pixelRatio, -36 * pixelRatio]))
  const depthX = stage.left - margin
  drawStageLine(ctx, view, depthX, stage.top, depthX, stage.top + stage.height)
  drawStageLine(ctx, view, depthX - 5, stage.top, depthX + 5, stage.top)
  drawStageLine(ctx, view, depthX - 5, stage.top + stage.height, depthX + 5, stage.top + stage.height)
  const depthLabel = stageScreenPoint({ x: depthX - 8, y: stage.top + stage.height / 2 }, view)
  const depthText = `${geometry.depthMeters} m`
  const canvasWidth = Number(options.backgroundWidth) || geometry.canvasWidth
  const depthLabelMinX = measureCanvasTextWidth(ctx, depthText, 16 * pixelRatio) + 8 * pixelRatio
  depthLabel.x = Math.min(canvasWidth - 12 * pixelRatio, Math.max(depthLabelMinX, depthLabel.x))
  queueAnnotation(depthText, depthLabel.x, depthLabel.y, 16, theme.text, 'right', 120)

  const apron = geometry.apronDirection
  ctx.setStrokeStyle(options.apronColor || theme.accent)
  ctx.setLineWidth(Math.max(3, 4 * scale))
  const apronLine = apron === 'bottom'
    ? { x1: stage.left, y1: stage.top + stage.height, x2: stage.left + stage.width, y2: stage.top + stage.height }
    : apron === 'top'
      ? { x1: stage.left, y1: stage.top, x2: stage.left + stage.width, y2: stage.top }
      : apron === 'left'
        ? { x1: stage.left, y1: stage.top, x2: stage.left, y2: stage.top + stage.height }
        : { x1: stage.left + stage.width, y1: stage.top, x2: stage.left + stage.width, y2: stage.top + stage.height }
  drawStageLine(ctx, view, apronLine.x1, apronLine.y1, apronLine.x2, apronLine.y2)
  const apronPoint = stageScreenPoint(geometry.apronLabel, view)
  const apronXShift = apron === 'left' ? -12 : apron === 'right' ? 12 : 0
  const apronYShift = apron === 'top' ? -8 : apron === 'bottom' ? 21 : 5
  if (!options.hideApronLabel) {
    queueAnnotation(
      geometry.apronLabel.text,
      apronPoint.x + apronXShift * scale,
      apronPoint.y + apronYShift * scale,
      17,
      theme.accent,
      'center',
      110,
      annotationOffsets([0, -34 * pixelRatio, 34 * pixelRatio, -68 * pixelRatio, 68 * pixelRatio], [0, -22 * pixelRatio, 22 * pixelRatio, -44 * pixelRatio, 44 * pixelRatio, 66 * pixelRatio]),
    )
  }
  const frontRods = geometry.rods.filter((rod) => rod.type === 'front')
  if (!options.hideFrontDistance) frontRods.forEach((rod) => {
    const value = `${Number(rod.distance).toFixed(1)} m`
    ctx.setStrokeStyle(theme.secondary)
    ctx.setLineWidth(Math.max(1, scale))
    if (apron === 'bottom' || apron === 'top') {
      const x = stage.left + Math.min(24, stage.width * .08)
      const apronY = apron === 'bottom' ? stage.top + stage.height : stage.top
      drawStageLine(ctx, view, x, apronY, x, rod.y1)
      drawStageLine(ctx, view, x - 4, apronY, x + 4, apronY)
      drawStageLine(ctx, view, x - 4, rod.y1, x + 4, rod.y1)
      const label = stageScreenPoint({ x: x + 10, y: (apronY + rod.y1) / 2 }, view)
      queueAnnotation(value, label.x, label.y + 4 * scale, 13, theme.text, 'left', 100,
        annotationOffsets([0, 28 * pixelRatio, -28 * pixelRatio, 56 * pixelRatio, -56 * pixelRatio], [0, -20 * pixelRatio, 20 * pixelRatio, -40 * pixelRatio, 40 * pixelRatio]))
    } else {
      const y = stage.top + Math.min(24, stage.height * .08)
      const apronX = apron === 'right' ? stage.left + stage.width : stage.left
      drawStageLine(ctx, view, apronX, y, rod.x1, y)
      drawStageLine(ctx, view, apronX, y - 4, apronX, y + 4)
      drawStageLine(ctx, view, rod.x1, y - 4, rod.x1, y + 4)
      const label = stageScreenPoint({ x: (apronX + rod.x1) / 2, y: y + 15 }, view)
      queueAnnotation(value, label.x, label.y, 13, theme.text, 'center', 100,
        annotationOffsets([0, 32 * pixelRatio, -32 * pixelRatio, 64 * pixelRatio, -64 * pixelRatio], [0, -20 * pixelRatio, 20 * pixelRatio, -40 * pixelRatio, 40 * pixelRatio]))
    }
  })
  const frontDistance = frontRods.length ? Math.max(...frontRods.map((rod) => rod.distance)) : .3
  const curveDepth = frontDistance + .85
  const curve = apron === 'bottom'
    ? { start: { x: stage.left - 18, y: stage.top + stage.height + curveDepth * geometry.pixelsPerMeter }, control: { x: stage.left + stage.width / 2, y: stage.top + stage.height + (curveDepth + .42) * geometry.pixelsPerMeter }, end: { x: stage.left + stage.width + 18, y: stage.top + stage.height + curveDepth * geometry.pixelsPerMeter } }
    : apron === 'top'
      ? { start: { x: stage.left - 18, y: stage.top - curveDepth * geometry.pixelsPerMeter }, control: { x: stage.left + stage.width / 2, y: stage.top - (curveDepth + .42) * geometry.pixelsPerMeter }, end: { x: stage.left + stage.width + 18, y: stage.top - curveDepth * geometry.pixelsPerMeter } }
      : apron === 'right'
        ? { start: { x: stage.left + stage.width + curveDepth * geometry.pixelsPerMeter, y: stage.top - 18 }, control: { x: stage.left + stage.width + (curveDepth + .42) * geometry.pixelsPerMeter, y: stage.top + stage.height / 2 }, end: { x: stage.left + stage.width + curveDepth * geometry.pixelsPerMeter, y: stage.top + stage.height + 18 } }
        : { start: { x: stage.left - curveDepth * geometry.pixelsPerMeter, y: stage.top - 18 }, control: { x: stage.left - (curveDepth + .42) * geometry.pixelsPerMeter, y: stage.top + stage.height / 2 }, end: { x: stage.left - curveDepth * geometry.pixelsPerMeter, y: stage.top + stage.height + 18 } }
  const curveStart = stageScreenPoint(curve.start, view)
  const curveControl = stageScreenPoint(curve.control, view)
  const curveEnd = stageScreenPoint(curve.end, view)
  ctx.setStrokeStyle(theme.secondary)
  ctx.setLineWidth(Math.max(1, scale))
  ctx.setLineDash([6 * scale, 5 * scale], 0)
  ctx.beginPath()
  ctx.moveTo(curveStart.x, curveStart.y)
  ctx.quadraticCurveTo(curveControl.x, curveControl.y, curveEnd.x, curveEnd.y)
  ctx.stroke()
  ctx.setLineDash([], 0)
  const audience = stageScreenPoint(geometry.audience, view)
  if (!options.hideAudienceLabel) {
    queueAnnotation(geometry.audience.text, audience.x, audience.y, 16, theme.secondary, 'center', 80,
      annotationOffsets([0, -34 * pixelRatio, 34 * pixelRatio, -68 * pixelRatio, 68 * pixelRatio], [0, -24 * pixelRatio, 24 * pixelRatio, -48 * pixelRatio, 48 * pixelRatio, 72 * pixelRatio]))
  }

  const fixtureById = new Map((snapshot.fixtures || []).map((fixture) => [String(fixture.id || fixture.stableId), fixture]))
  const positions = snapshot.layout?.positionsById || {}
  const placedByRod = new Map()
  const placedOnGround = []
  Object.entries(positions).forEach(([fixtureId, position]) => {
    const fixture = fixtureById.get(String(fixtureId))
    if (!fixture || !position) return
    if (isGroundPosition(position)) {
      placedOnGround.push({ fixture, position })
      return
    }
    if (!position.rodId) return
    const list = placedByRod.get(String(position.rodId)) || []
    list.push({ fixture, position })
    placedByRod.set(String(position.rodId), list)
  })
  const addressLabelLayout = (rod, point, lane = 0) => {
    const verticalRod = Math.abs(rod.x2 - rod.x1) < Math.abs(rod.y2 - rod.y1)
    const align = verticalRod ? (rod.side === 'left' ? 'right' : 'left') : 'center'
    const baseFontSize = Number(options.addressFontSize) > 0 ? Number(options.addressFontSize) : options.reportLabels ? 15 : 12
    const fontSize = baseFontSize * pixelRatio
    const laneGap = fontSize + 2 * pixelRatio
    const x = point.x + (verticalRod ? (rod.side === 'left' ? -10 - lane * laneGap : 14 + lane * laneGap) * scale : 0)
    const y = point.y + (verticalRod ? 4 * scale : (24 * scale + lane * laneGap))
    return { x, y, align, fontSize: baseFontSize, verticalRod, side: rod.side }
  }
  const fixtureLabel = (fixture) => {
    if (options.reportLabels) return String(fixture.reportLabel || '')
    return String(fixture.addressText || '')
  }
  geometry.rods.forEach((rod) => {
    const front = rod.type === 'front'
    const legacySide = rod.type === 'legacy-side'
    const placed = (placedByRod.get(String(rod.id)) || []).slice().sort((a, b) => Number(a.position.t) - Number(b.position.t))
    const selectedRod = String(rod.id) === String(snapshot.selectedRodId || '')
    const rodColor = selectedRod ? theme.accent : front || legacySide ? (options.frontRodColor || '#8a2bff')
      : options.emptyRodColor && !placed.length ? options.emptyRodColor : theme.rail
    ctx.setStrokeStyle(rodColor)
    ctx.setLineWidth(Math.max(3, (selectedRod ? 7 : 5) * scale))
    if (!placed.length && options.emptyRodDash && typeof ctx.setLineDash === 'function') ctx.setLineDash(options.emptyRodDash, 0)
    drawStageLine(ctx, view, rod.x1, rod.y1, rod.x2, rod.y2)
    if (!placed.length && options.emptyRodDash && typeof ctx.setLineDash === 'function') ctx.setLineDash([], 0)
    const start = stageScreenPoint({ x: rod.x1, y: rod.y1 }, view)
    const end = stageScreenPoint({ x: rod.x2, y: rod.y2 }, view)
    ctx.setFillStyle(rodColor)
    ctx.setStrokeStyle(theme.stage)
    ctx.setLineWidth(Math.max(1, 1.5 * scale))
    ;[start, end].forEach((point) => {
      ctx.beginPath()
      ctx.arc(point.x, point.y, Math.max(3, 5 * scale), 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    })
    const labelPoint = stageScreenPoint({ x: (rod.x1 + rod.x2) / 2, y: (rod.y1 + rod.y2) / 2 }, view)
    if (!options.hideRodLabels) {
      const labelOffsets = selectedRod || front || legacySide
        ? annotationOffsets([0, -36 * pixelRatio, 36 * pixelRatio, -72 * pixelRatio, 72 * pixelRatio], [0, -22 * pixelRatio, 22 * pixelRatio, -44 * pixelRatio, 44 * pixelRatio])
        : scale >= 4
          ? annotationOffsets([0, -48 * pixelRatio, 48 * pixelRatio, -72 * pixelRatio, 72 * pixelRatio], [0])
        : [{ dx: 0, dy: 0 }]
      queueAnnotation(rod.label, labelPoint.x, labelPoint.y - 10 * scale, 14, rodColor, 'center',
        selectedRod ? 105 : front ? 90 : legacySide ? 60 : 95, labelOffsets)
    }
    const span = Math.hypot(end.x - start.x, end.y - start.y)
    const gap = placed.length > 1 ? span / (placed.length - 1) : span
    const labelEvery = options.forceAllAddresses
      ? 1
      : placed.length > 28 ? Math.max(1, Math.ceil(25 / Math.max(1, gap / 24))) : 1
    const labelLaneCount = options.forceAllAddresses
      ? Math.max(1, Math.floor(Number(options.addressLabelLaneCount) || 1))
      : 1
    const fixtureSizeScale = Number(options.fixtureSizeScale) > 0 ? Number(options.fixtureSizeScale) : 1
    const miniatureSize = (options.fixedReportFixtureSize
      ? Math.min(22, Math.max(5, gap * .78))
      : Math.min(22 * scale, Math.max(5 * scale, gap * .78))) * fixtureSizeScale
    placed.forEach(({ fixture, position }, index) => {
      const point = stageScreenPoint(layoutFixturePoint(geometry, rod, position), view)
      const color = LAYOUT_GROUP_COLORS[Math.max(0, Number(fixture.groupIndex) || 0) % LAYOUT_GROUP_COLORS.length]
      const highlighted = String(fixture.id || fixture.stableId) === String(snapshot.highlightFixtureId || '')
      const selected = String(fixture.id || fixture.stableId) === String(snapshot.selectedFixtureId || '')
      const dragging = String(fixture.id || fixture.stableId) === String(snapshot.draggingFixtureId || '')
      const size = miniatureSize + (highlighted || dragging ? 4 * scale : 0)
      drawFixtureMiniature(ctx, point, classifyFixtureVisualType(fixture), color, size)
      if (!options.exportMode && fixture.checked) drawAddressSetBadge(ctx, point, size, theme)
      if (highlighted || selected || dragging) {
        ctx.setStrokeStyle(highlighted || dragging ? theme.accent : theme.text)
        ctx.setLineWidth(Math.max(2, 2.5 * scale))
        ctx.beginPath()
        ctx.arc(point.x, point.y, size * .7 + 4 * scale, 0, Math.PI * 2)
        ctx.stroke()
      }
      if (index % labelEvery === 0 || highlighted || selected) {
        const lane = options.forceAllAddresses ? index % labelLaneCount : 0
        const label = addressLabelLayout(rod, point, lane)
        const offsets = label.verticalRod
          ? annotationOffsets([0, label.side === 'left' ? -14 * pixelRatio : 14 * pixelRatio, label.side === 'left' ? -28 * pixelRatio : 28 * pixelRatio, label.side === 'left' ? 14 * pixelRatio : -14 * pixelRatio], [0, -12 * pixelRatio, 12 * pixelRatio])
          : annotationOffsets([0], [0, -14 * pixelRatio, 14 * pixelRatio, -28 * pixelRatio, 28 * pixelRatio, -42 * pixelRatio, 42 * pixelRatio])
        const value = fixtureLabel(fixture)
        if (value) queueAnnotation(value, label.x, label.y,
          options.fixtureLabelFontSize || label.fontSize, options.fixtureLabelColor || color, label.align,
          options.fixtureLabelPriority || (highlighted || selected || dragging ? 116 : 45), offsets)
      }
    })
  })
  placedOnGround.forEach(({ fixture, position }) => {
    const worldPoint = layoutFixturePoint(geometry, null, position)
    const point = stageScreenPoint(worldPoint, view)
    const color = LAYOUT_GROUP_COLORS[Math.max(0, Number(fixture.groupIndex) || 0) % LAYOUT_GROUP_COLORS.length]
    const selected = String(fixture.id || fixture.stableId) === String(snapshot.selectedFixtureId || '')
    const highlighted = String(fixture.id || fixture.stableId) === String(snapshot.highlightFixtureId || '')
    const dragging = String(fixture.id || fixture.stableId) === String(snapshot.draggingFixtureId || '')
    const fixtureSizeScale = Number(options.fixtureSizeScale) > 0 ? Number(options.fixtureSizeScale) : 1
    const size = (options.fixedReportFixtureSize
      ? 16
      : 16 * scale + (highlighted || dragging ? 4 * scale : 0)) * fixtureSizeScale
    drawFixtureMiniature(ctx, point, classifyFixtureVisualType(fixture), color, size)
    if (highlighted || selected || dragging) {
      ctx.setStrokeStyle(theme.accent)
      ctx.setLineWidth(Math.max(2, 2.5 * scale))
      ctx.beginPath()
      ctx.arc(point.x, point.y, size * .7 + 4 * scale, 0, Math.PI * 2)
      ctx.stroke()
    }
    if (!options.exportMode && fixture.checked) drawAddressSetBadge(ctx, point, size, theme)
    const label = stageScreenPoint({ x: worldPoint.x + 14, y: worldPoint.y + 19 }, view)
    const value = fixtureLabel(fixture)
    if (value) queueAnnotation(options.reportLabels ? value : `地 · ${value}`, label.x, label.y,
      options.fixtureLabelFontSize || 12, options.fixtureLabelColor || color, 'left',
      options.fixtureLabelPriority || (highlighted || selected || dragging ? 116 : 65),
      annotationOffsets([0, 14 * pixelRatio, -14 * pixelRatio, 28 * pixelRatio, -28 * pixelRatio], [0, -12 * pixelRatio, 12 * pixelRatio, -24 * pixelRatio, 24 * pixelRatio]))
  })
  if (snapshot.siteLabel) {
    const site = stageScreenPoint({ x: stage.left + 8, y: stage.top + 24 }, view)
    const siteLines = wrapExportText(snapshot.siteLabel, Math.max(40, stageWidth - 16 * scale), 13 * pixelRatio)
    siteLines.forEach((line, index) => queueAnnotation(line, site.x, site.y + index * 16 * scale, 13, theme.secondary, 'left', 10))
  }
  drawAnnotations()
  ctx.setTextAlign('left')
}

function groupExportFixtures(fixtures) {
  const groups = new Map()
  fixtures.forEach((fixture) => {
    const key = String(fixture.groupId || fixture.groupIndex || fixture.id || fixture.stableId)
    const entry = groups.get(key) || { name: String(fixture.groupName || fixture.name || '未命名灯具组'), model: String(fixture.fixtureModel || fixture.model || ''), fixtures: [] }
    entry.fixtures.push(fixture)
    groups.set(key, entry)
  })
  return [...groups.values()]
}

function buildLightingExportPages(snapshot = {}, options = {}) {
  const baseWidth = Math.max(720, Math.min(4096, Number(options.width) || 1120))
  const baseHeight = Math.max(900, Math.min(4096, Number(options.height) || 1160))
  const maxDimension = Math.max(baseWidth, baseHeight, Math.min(4096, Number(options.maxDimension) || 4096))
  const layout = snapshot.layout || {}
  const geometry = snapshot.geometry || createStageGeometry(layout, baseWidth - 72, baseHeight - 170)
  const fixtureById = new Map((snapshot.fixtures || []).map((fixture) => [String(fixture.id || fixture.stableId), fixture]))
  const positions = layout.positionsById || {}
  const countsByRod = new Map()
  Object.entries(positions).forEach(([fixtureId, position]) => {
    if (!fixtureById.has(String(fixtureId)) || !position || !position.rodId) return
    const count = countsByRod.get(String(position.rodId)) || 0
    countsByRod.set(String(position.rodId), count + 1)
  })
  let maxRodCount = 0
  let maxRodLengthMeters = 0
  ;(geometry.rods || []).forEach((rod) => {
    const count = countsByRod.get(String(rod.id)) || 0
    const rodLengthMeters = Math.hypot(rod.x2 - rod.x1, rod.y2 - rod.y1) / Math.max(.001, geometry.pixelsPerMeter)
    if (count > maxRodCount) {
      maxRodCount = count
      maxRodLengthMeters = rodLengthMeters
    } else if (count === maxRodCount) {
      maxRodLengthMeters = Math.max(maxRodLengthMeters, rodLengthMeters)
    }
  })
  const projectName = String(snapshot.contextLabel || '临时设置')
  const projectLines = wrapExportText(projectName, baseWidth - 96, 22)
  const diagramTop = 112 + Math.max(0, projectLines.length - 1) * 28
  const sceneBounds = getSceneBounds(geometry)
  const sceneWidthMeters = sceneBounds.width / Math.max(.001, geometry.pixelsPerMeter)
  const sceneHeightMeters = sceneBounds.height / Math.max(.001, geometry.pixelsPerMeter)
  const targetScale = maxRodCount > 1 && maxRodLengthMeters > 0
    ? ((maxRodCount - 1) * 24) / maxRodLengthMeters
    : 0
  const requestedDiagramWidth = Math.ceil(sceneWidthMeters * targetScale + 148)
  const requestedDiagramHeight = Math.ceil(sceneHeightMeters * targetScale + 148)
  const width = Math.min(maxDimension, Math.max(baseWidth, requestedDiagramWidth + 72))
  const fixtureLegend = options.includeFixtureLegend
    ? groupExportFixtures((snapshot.fixtures || []).filter((fixture) => {
      const position = positions[String(fixture.id || fixture.stableId)]
      return isGroundPosition(position) || position && (geometry.rods || []).some((rod) => String(rod.id) === String(position.rodId))
    }))
    : []
  const legendReserve = fixtureLegend.length ? 8 + 32 * Math.ceil(fixtureLegend.length / 2) : 0
  const availableDiagramHeight = Math.max(100, maxDimension - diagramTop - legendReserve - 48)
  const baseDiagramHeight = Math.max(100, baseHeight - diagramTop - 48)
  const diagramHeight = Math.min(availableDiagramHeight, Math.max(requestedDiagramHeight, baseDiagramHeight))
  const height = Math.min(maxDimension, Math.max(baseHeight, diagramTop + diagramHeight + legendReserve + 48))
  const diagramWidth = width - 72
  const availableScale = Math.max(.001, Math.min(
    (diagramWidth - 148) / Math.max(.001, sceneWidthMeters),
    (diagramHeight - 148) / Math.max(.001, sceneHeightMeters),
  ))
  const addressSpacing = maxRodCount > 1 ? Math.max(1, (maxRodLengthMeters * availableScale) / (maxRodCount - 1)) : 32
  const addressFontSize = Math.max(8, Math.min(12, addressSpacing * .36))
  const addressLabelLaneCount = maxRodCount > 80 ? 5 : maxRodCount > 32 ? 3 : 1
  return [{
    number: 1,
    total: 1,
    width,
    height,
    title: '灯位图',
    projectLines,
    diagramTop,
    diagramWidth,
    diagramHeight,
    diagramX: 36,
    footerY: height - 24,
    addressFontSize,
    addressLabelLaneCount,
    fixtureLegend,
    fixtureLegendTop: diagramTop + diagramHeight,
  }]
}

function renderLightingExportPage(ctx, snapshot, page = {}, theme = 'light') {
  const dark = theme === 'dark'
  const colors = EXPORT_COLORS[dark ? 'dark' : 'light']
  const diagramTheme = getCanvasTheme(theme)
  const width = page.width || 1120
  const height = page.height || 1160
  const diagramTop = Number(page.diagramTop) || 112
  const diagramX = Number(page.diagramX) || 36
  const diagramWidth = Number(page.diagramWidth) || width - 72
  const diagramHeight = Number(page.diagramHeight) || height - diagramTop - 48
  ctx.setFillStyle(colors.background)
  ctx.fillRect(0, 0, width, height)
  ctx.setTextAlign('center')
  ctx.setFillStyle(colors.title)
  ctx.setFontSize(42)
  ctx.fillText('灯位图', width / 2, 54)
  ctx.setFillStyle(colors.secondary)
  ctx.setFontSize(22)
  ;(page.projectLines || [String(snapshot.contextLabel || '临时设置')]).forEach((line, index) => {
    ctx.fillText(line, width / 2, 94 + index * 28)
  })
  const geometry = createStageGeometry(snapshot.layout || {}, diagramWidth, diagramHeight)
  renderStageDiagram(ctx, {
    ...snapshot,
    geometry,
    theme: diagramTheme,
    siteLabel: '',
    selectedRodId: '',
    selectedFixtureId: '',
    highlightFixtureId: '',
    draggingFixtureId: '',
  }, {
    view: { s: 1, x: diagramX, y: diagramTop },
    backgroundWidth: width,
    backgroundHeight: height,
    gridViewport: { x: diagramX, y: diagramTop, width: diagramWidth, height: diagramHeight },
    frontRodColor: '#8a2bff',
    forceAllAddresses: true,
    addressFontSize: page.addressFontSize || 12,
    addressLabelLaneCount: page.addressLabelLaneCount || 1,
    exportMode: true,
  })
  if (page.fixtureLegend && page.fixtureLegend.length) {
    const groups = page.fixtureLegend
    const columnWidth = (width - 72) / 2
    ctx.setTextAlign('left')
    ctx.setFillStyle(colors.title)
    ctx.setFontSize(20)
    ctx.fillText('灯具图例', 36, page.fixtureLegendTop + 22)
    groups.forEach((group, index) => {
      const fixture = group.fixtures[0]
      const x = 36 + (index % 2) * columnWidth
      const y = page.fixtureLegendTop + 45 + Math.floor(index / 2) * 32
      const color = LAYOUT_GROUP_COLORS[Math.max(0, Number(fixture.groupIndex) || 0) % LAYOUT_GROUP_COLORS.length]
      drawFixtureMiniature(ctx, { x: x + 15, y: y - 8 }, classifyFixtureVisualType(fixture), color, 20)
      ctx.setFillStyle(colors.text)
      ctx.setFontSize(15)
      const label = group.model && !group.name.includes(group.model) ? `${group.name} · ${group.model}` : group.name
      ctx.fillText(`${shorten(label, Math.floor((columnWidth - 130) / 16))}  ${group.fixtures.length}台`, x + 34, y)
    })
  }
  ctx.setFillStyle(colors.footer)
  ctx.setTextAlign('center')
  ctx.setFontSize(14)
  ctx.fillText('TuneBuddy', width / 2, Number(page.footerY) || height - 24)
  ctx.setTextAlign('left')
}

function reportFixturePoint(position, geometry, rodsById) {
  const rod = position && position.rodId ? rodsById.get(String(position.rodId)) : null
  return isGroundPosition(position)
    ? layoutFixturePoint(geometry, null, position)
    : rod ? layoutFixturePoint(geometry, rod, position) : null
}

function reportFixtureLabelLayout(fixture, position, point, rodsById, fontSize) {
  const rod = position && position.rodId ? rodsById.get(String(position.rodId)) : null
  if (!point) return null
  const value = String(fixture.reportLabel || '')
  const textWidth = estimateExportTextWidth(value, fontSize)
  let x; let y; let align; let radius
  if (isGroundPosition(position)) {
    x = point.x + 14; y = point.y + 19; align = 'left'; radius = 8
  } else {
    const verticalRod = Math.abs(rod.x2 - rod.x1) < Math.abs(rod.y2 - rod.y1)
    radius = 11
    if (verticalRod) {
      align = rod.side === 'left' ? 'right' : 'left'; x = point.x + (rod.side === 'left' ? -10 : 14); y = point.y + 4
    } else {
      align = 'center'; x = point.x; y = point.y + 41
    }
  }
  const left = align === 'right' ? x - textWidth : align === 'center' ? x - textWidth / 2 : x
  return { marker: [point.x - radius, point.y - radius, point.x + radius, point.y + radius],
    label: [left, y - fontSize * .96, left + textWidth, y + fontSize * .32] }
}

function reportBoxesOverlap(a, b) {
  return a[0] < b[2] + 3 && a[2] + 3 > b[0] && a[1] < b[3] + 3 && a[3] + 3 > b[1]
}

function buildLightingReportPages(snapshot = {}) {
  const width = 654; const titleHeight = 30; const diagramHeight = 520; const height = 550
  const layout = snapshot.layout || {}
  const positions = layout.positionsById || {}
  const geometry = createStageGeometry(layout, width, diagramHeight)
  const rodsById = new Map((geometry.rods || []).map((rod) => [String(rod.id), rod]))
  const fixtures = snapshot.fixtures || []
  if (!fixtures.length) return []
  const fixturesByPoint = new Map()
  for (const fixture of fixtures) {
    const id = String(fixture.id || fixture.stableId || '')
    const position = positions[id]
    const point = reportFixturePoint(position, geometry, rodsById)
    if (!point) return []
    const key = `${point.x}:${point.y}`
    const cluster = fixturesByPoint.get(key) || {
      ids: [], representativeId: id, position, point, reportLabel: fixture.reportLabel,
    }
    cluster.ids.push(id)
    fixturesByPoint.set(key, cluster)
  }
  let pointIndex = 0
  const clusters = [...fixturesByPoint.values()].map((cluster) => ({
    ...cluster,
    displayLabel: cluster.ids.length > 1 ? `P${++pointIndex}` : String(cluster.reportLabel || ''),
  }))
  const labelLayouts = clusters.map((cluster) => reportFixtureLabelLayout(
    { reportLabel: cluster.displayLabel }, cluster.position, cluster.point, rodsById, 15,
  ))
  const pageEntries = []
  clusters.forEach((cluster, index) => {
    const current = labelLayouts[index]
    let pageIndex = 0
    for (; pageIndex < pageEntries.length; pageIndex += 1) {
      const collides = pageEntries[pageIndex].some((otherIndex) => {
        const other = labelLayouts[otherIndex]
        return reportBoxesOverlap(current.marker, other.marker)
          || reportBoxesOverlap(current.label, other.label)
          || reportBoxesOverlap(current.label, other.marker)
          || reportBoxesOverlap(current.marker, other.label)
      })
      if (!collides) break
    }
    if (!pageEntries[pageIndex]) pageEntries[pageIndex] = []
    pageEntries[pageIndex].push(index)
  })

  return pageEntries.map((indices, index) => {
    const fixtureClusters = indices.map((clusterIndex) => {
      const { ids, representativeId, displayLabel } = clusters[clusterIndex]
      return { fixtureIds: ids, representativeId, displayLabel }
    })
    const positionMarkByFixtureId = Object.fromEntries(fixtureClusters
      .filter((cluster) => cluster.fixtureIds.length > 1)
      .flatMap((cluster) => cluster.fixtureIds.map((fixtureId) => [fixtureId, cluster.displayLabel])))
    return {
      width,
      height,
      title: pageEntries.length > 1 ? `灯位图 · 分图 ${index + 1}/${pageEntries.length}` : '灯位图',
      diagramTop: titleHeight,
      diagramHeight,
      geometry,
      fixtureClusters,
      positionMarkByFixtureId,
    }
  })
}

function renderLightingReportPage(ctx, snapshot = {}, page = {}, theme = 'light') {
  const dark = theme === 'dark'
  const colors = EXPORT_COLORS[dark ? 'dark' : 'light']
  const { width, height, diagramTop, diagramHeight, geometry } = page
  const fixtureById = new Map((snapshot.fixtures || []).map((fixture) => [String(fixture.id || fixture.stableId), fixture]))
  const fixtures = (page.fixtureClusters || []).map((cluster) => {
    const fixture = fixtureById.get(String(cluster.representativeId))
    return fixture ? { ...fixture, id: String(cluster.representativeId), reportLabel: cluster.displayLabel } : null
  }).filter(Boolean)
  renderStageDiagram(ctx, {
    ...snapshot,
    fixtures,
    geometry,
    theme: getCanvasTheme(theme),
  }, {
    view: { s: 1, x: 0, y: diagramTop },
    background: colors.background,
    backgroundWidth: width,
    backgroundHeight: height,
    gridViewport: { x: 0, y: diagramTop, width, height: diagramHeight },
    frontRodColor: '#8a2bff',
    forceAllAddresses: true,
    fixtureLabelFontSize: 15,
    reportLabels: true,
    fixtureLabelColor: '#17243b',
    fixtureLabelPriority: 130,
    exportMode: true,
  })
  ctx.setTextAlign('center')
  ctx.setFillStyle(colors.title)
  ctx.setFontSize(20)
  ctx.fillText(String(page.title || '灯位图'), width / 2, 21)
  return { height }
}

module.exports = {
  renderStageDiagram,
  classifyFixtureVisualType,
  drawFixtureMiniature,
  wrapExportText,
  estimateExportTextWidth,
  buildLightingExportPages,
  renderLightingExportPage,
  buildLightingReportPages,
  renderLightingReportPage,
  getCanvasTheme,
  getMarkerTextColor,
  GROUP_COLORS,
  LAYOUT_GROUP_COLORS,
  LAYOUT_GROUP_BANDS,
  CANVAS_THEMES,
}
