const { shorten, createStageGeometry, getSceneBounds, layoutFixturePoint, projectPointToRod } = require('./layout-model')
const { getFixtureProduct } = require('./fixture-visual')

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

function disc(ctx, x, y, radius, fill) {
  ctx.setFillStyle(fill)
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, 2 * Math.PI)
  ctx.fill()
}

function drawMetalRail(ctx, start, end, scale, purple, dark, active) {
  const vertical = start.x === end.x
  const thickness = Math.max(3, Math.min(8, 4 * scale))
  const edge = purple ? '#6346ac' : dark ? '#505e70' : '#758597'
  const face = purple ? '#9676ea' : dark ? '#8999ae' : '#a9b8c9'
  const shine = purple ? '#cebbff' : dark ? '#c4d0de' : '#edf4fc'
  const stripe = (width, color, offset = 0) => {
    const dx = vertical ? offset : 0
    const dy = vertical ? 0 : offset
    ctx.setLineWidth(width)
    ctx.setStrokeStyle(color)
    ctx.beginPath()
    ctx.moveTo(start.x + dx, start.y + dy)
    ctx.lineTo(end.x + dx, end.y + dy)
    ctx.stroke()
  }
  if (active) {
    stripe(thickness + 14, dark ? 'rgba(64,161,255,.2)' : 'rgba(28,133,255,.12)')
    stripe(thickness + 5, 'rgba(36,146,255,.32)')
  }
  stripe(thickness, edge)
  stripe(thickness * .65, face, -thickness * .08)
  stripe(thickness * .22, shine, -thickness * .2)
  for (const p of [start, end]) {
    disc(ctx, p.x, p.y, thickness * .93, edge)
    disc(ctx, p.x, p.y, thickness * .56, shine)
    disc(ctx, p.x, p.y, thickness * .28, face)
  }
}

function getStageLampType(fixture, ground = false) {
  const product = getFixtureProduct(fixture)
  const name = product?.name || [fixture.groupName, fixture.name, fixture.fixtureModel, fixture.model, fixture.fixtureType].join(' ')
  if (ground && /切割/.test(name)) return 'profile'
  return /摇头|moving/i.test(name) ? 'moving'
    : /平板|柔光板|panel/i.test(name) ? 'panel'
    : /par|染色灯/i.test(name) ? 'par' : classifyFixtureVisualType(product || fixture)
}

function drawStageLamp(ctx, point, fixture, color, size, dark, checked, focused, markers, report, ground = null) {
  const { x, y } = point
  const body = dark ? '#8391a5' : '#344253'
  const bezel = dark ? '#233043' : '#182331'
  const trim = dark ? '#d6e2ef' : '#90a1b6'
  const rect = (dx, dy, width, height, fill) => {
    ctx.setFillStyle(fill)
    ctx.fillRect(x + dx * size, y + dy * size, width * size, height * size)
  }
  const ring = size * .58 + 2
  if (markers) markers.push({ x, y, radius: Math.max(focused ? ring + 2 : size * .47 + 1,
    ground ? Math.hypot(ground.halfWidth, ground.bottom) + 1 : 0) })
  if (ground) {
    const { halfWidth, top, bottom } = ground
    const thickness = bottom - top
    ctx.setFillStyle(dark ? '#ffe0a1' : '#774400')
    ctx.beginPath()
    ctx.moveTo(x - halfWidth * .65, y + top)
    ctx.lineTo(x + halfWidth * .65, y + top)
    ctx.lineTo(x + halfWidth, y + bottom)
    ctx.lineTo(x - halfWidth, y + bottom)
    ctx.closePath()
    ctx.fill()
    ctx.setFillStyle(dark ? '#eaa52a' : '#ffc34d')
    ctx.beginPath()
    ctx.moveTo(x - halfWidth * .6, y + top + thickness * .25)
    ctx.lineTo(x + halfWidth * .6, y + top + thickness * .25)
    ctx.lineTo(x + halfWidth * .86, y + bottom - thickness * .22)
    ctx.lineTo(x - halfWidth * .86, y + bottom - thickness * .22)
    ctx.closePath()
    ctx.fill()
  }
  if (focused) {
    ctx.setStrokeStyle(dark ? '#8ac8ff' : '#005eb8')
    ctx.setLineWidth(2)
    ctx.beginPath()
    ctx.arc(x, y, ring, 0, 2 * Math.PI)
    ctx.stroke()
  }
  const polygon = (fill, ...coords) => {
    ctx.setFillStyle(fill)
    ctx.beginPath()
    ctx.moveTo(x + coords[0] * size, y + coords[1] * size)
    for (let i = 2; i < coords.length; i += 2) ctx.lineTo(x + coords[i] * size, y + coords[i + 1] * size)
    ctx.fill()
  }
  const type = ground ? ground.type : getStageLampType(fixture)
  if (size < 10) {
    disc(ctx, x, y, size * .48, body)
    disc(ctx, x, y, size * .34, color)
  } else if (type === 'profile') {
    polygon(body, -.34, -.14, -.1, -.46, .14, -.13, .07, -.07, -.1, -.3, -.25, -.08)
    polygon(dark ? '#64778e' : bezel, -.45, -.33, .32, .01, .24, .28, -.54, .09)
    polygon(body, -.42, -.27, .26, .01, .23, .1, -.45, -.1)
    polygon(trim, -.17, -.24, -.08, -.21, -.21, .2, -.3, .17)
    polygon(body, .03, -.19, .12, -.16, -.03, .31, -.12, .28)
    disc(ctx, x + size * .29, y + size * .13, size * .255, dark ? trim : bezel)
    disc(ctx, x + size * .29, y + size * .13, size * .206, color)
    disc(ctx, x + size * .33, y + size * .11, size * .103, '#e1f4ff')
  } else if (type === 'moving') {
    polygon(body, -.49, -.19, -.36, -.19, -.31, .17, .31, .17, .36, -.19, .49, -.19, .42, .23, .21, .33, -.21, .33, -.42, .23)
    polygon(bezel, -.28, .29, .28, .29, .36, .46, -.36, .46)
    rect(-.24, .32, .48, .055, trim)
    disc(ctx, x, y - size * .17, size * .3, bezel)
    disc(ctx, x, y - size * .17, size * .22, color)
    disc(ctx, x - size * .055, y - size * .24, size * .085, '#e9f4ff')
  } else if (type === 'panel') {
    polygon(body, -.43, -.45, .43, -.45, .3, -.25, -.3, -.25)
    polygon(body, -.43, .45, .43, .45, .3, .25, -.3, .25)
    for (const side of [-1, 1]) polygon(dark ? '#bac8d9' : bezel, .5 * side, -.35, .33 * side, -.22, .33 * side, .22, .5 * side, .35)
    rect(-.31, -.225, .62, .45, color)
    rect(-.24, -.15, .48, .3, '#d9f3ff')
  } else {
    rect(-.5, -.1, 1, .2, body)
    disc(ctx, x, y, size * .45, body)
    disc(ctx, x, y, size * .405, bezel)
    disc(ctx, x, y, size * .33, color)
    const count = report || size >= 16 ? 6 : 4
    for (let i = 0; i < count; i++) {
      const angle = i * Math.PI * 2 / count
      disc(ctx, x + Math.cos(angle) * size * .21, y + Math.sin(angle) * size * .21, size * .063, '#fff')
    }
    disc(ctx, x, y, size * .075, '#fff')
  }
  if (checked) {
    const r = Math.min(7, size * .29)
    const bx = x + size * .42, by = y - size * .42
    markers.push({ x: bx, y: by, radius: r + 1 })
    disc(ctx, bx, by, r + 1, dark ? '#1c1c1e' : '#fff')
    disc(ctx, bx, by, r, dark ? '#63d391' : '#218654')
    if (r >= 3) {
      ctx.beginPath()
      ctx.setStrokeStyle(dark ? '#102b21' : '#fff')
      ctx.setLineWidth(Math.max(1, r * .26))
      ctx.moveTo(bx - r * .5, by)
      ctx.lineTo(bx - r * .13, by + r * .38)
      ctx.lineTo(bx + r * .53, by - r * .4)
      ctx.stroke()
    }
  }
}

function drawAudienceRows(ctx, audience, apron, span, unit, dark, bounds, occupied) {
  const horizontal = apron === 'top' || apron === 'bottom'
  const direction = apron === 'bottom' || apron === 'right' ? 1 : -1
  const pitch = Math.min(25, Math.max(10, span / 20))
  const width = pitch * .72
  const aisle = horizontal ? 38 : 22
  const count = Math.min(14, Math.floor((span * .48 - aisle) / pitch))
  const seat = dark ? '#202936' : '#e4eaf1'
  const rim = dark ? '#354459' : '#c7d2de'
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < count; i++) {
      const across = aisle + pitch * (i + .5 + row * .35)
      const depth = Math.max(0, pitch - unit * .4) + pitch * (row * 1.12 - .68 * (across / (span * .5)) ** 2)
      for (const side of [-1, 1]) {
        const x = audience.x + (horizontal ? side * across : direction * depth)
        const y = audience.y + (horizontal ? direction * depth : side * across)
        if (x - width < bounds.x || y - width < bounds.y || x + width > bounds.x + bounds.width || y + width > bounds.y + bounds.height) continue
        if (occupied.some(b => x > b.left - width && x < b.right + width && y > b.top - width && y < b.bottom + width)) continue
        ctx.setFillStyle(seat)
        ctx.fillRect(x - width * .42, y - width * .42, width * .84, width * .84)
        ctx.setStrokeStyle(rim)
        ctx.setLineWidth(width * .18)
        ctx.beginPath()
        const edge = width * .45
        if (horizontal) {
          ctx.moveTo(x - edge, y)
          ctx.quadraticCurveTo(x - edge, y + direction * edge, x, y + direction * edge)
          ctx.quadraticCurveTo(x + edge, y + direction * edge, x + edge, y)
        } else {
          ctx.moveTo(x, y - edge)
          ctx.quadraticCurveTo(x + direction * edge, y - edge, x + direction * edge, y)
          ctx.quadraticCurveTo(x + direction * edge, y + edge, x, y + edge)
        }
        ctx.stroke()
      }
    }
  }
}

function renderFocusedRod(ctx, snapshot, options = {}) {
  const { rod, fixtures, theme } = snapshot
  const { view, width, height } = options
  const dark = theme.background === '#000000'
  const labelColors = dark ? ['#c6a6ff', '#8ac8ff', '#62dddd'] : ['#6d1bd4', '#005dbb', '#007275']
  const length = Math.hypot(rod.x2 - rod.x1, rod.y2 - rod.y1)
  const start = stageScreenPoint({ x: 0, y: 0 }, view)
  const end = stageScreenPoint({ x: length, y: 0 }, view)
  ctx.setFillStyle(dark ? '#000000' : '#ffffff')
  ctx.fillRect(0, 0, width, height)
  drawMetalRail(ctx, start, end, Math.min(2, view.s), rod.type !== 'internal', dark, false)
  const placed = fixtures.map(fixture => {
    const position = snapshot.layout.positionsById[String(fixture.stableId)]
    const t = position.legacyPoint
      ? projectPointToRod(rod, layoutFixturePoint(snapshot.geometry, rod, position)) : Number(position.t)
    const progress = rod.type === 'legacy-side' ? (t - rod.startT) / (rod.endT - rod.startT) : t
    return { fixture, x: start.x + progress * (end.x - start.x) }
  }).sort((a, b) => a.x - b.x)
  const lanes = []
  placed.forEach(({ fixture, x }, index) => {
    if (x < -40 || x > width + 40) return
    const color = LAYOUT_GROUP_COLORS[Math.max(0, Number(fixture.groupIndex) || 0) % LAYOUT_GROUP_COLORS.length]
    const point = { x, y: start.y }
    const focused = [snapshot.selectedFixtureId, snapshot.highlightFixtureId, snapshot.draggingFixtureId]
      .includes(String(fixture.stableId))
    const gap = Math.min(index ? x - placed[index - 1].x : Infinity,
      index + 1 < placed.length ? placed[index + 1].x - x : Infinity)
    const size = Math.max(7, Math.min(30, gap * .8))
    drawStageLamp(ctx, point, fixture, color, size, dark, fixture.checked, focused, [], false)
    const label = String(fixture.addressText || '')
    const labelWidth = measureCanvasTextWidth(ctx, label, 13) + 8
    let lane = lanes.findIndex(right => right < x - labelWidth / 2)
    if (lane < 0) lane = lanes.length
    lanes[lane] = x + labelWidth / 2
    const y = start.y + 22 + size / 2 + lane * 17
    if (label && y < height - 8) {
      ctx.setFillStyle(labelColors[Math.max(0, Number(fixture.groupIndex) || 0) % labelColors.length])
      ctx.setFontSize(13)
      ctx.setTextAlign('center')
      ctx.fillText(label, x, y)
    }
  })
  ctx.setTextAlign('left')
}

function renderStageDiagram(ctx, snapshot, options = {}) {
  const geometry = snapshot.geometry
  if (!geometry?.stage) return
  const theme = snapshot.theme || CANVAS_THEMES.light
  const interactive = !!options.rodHitAreas
  const picture = options.exportMode && !options.reportLabels
  const stageSymbols = interactive || options.exportMode
  const dark = theme.background === '#000000'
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
  const markers = []
  const labels = []
  const touchesMarker = ({ left, right, top, bottom }) => markers.some(({ x, y, radius }) =>
    Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom)) < radius)
  const drawAnnotations = () => {
    const reserved = options.rodHitAreas ? options.rodHitAreas.slice() : []
    const pad = Math.max(1.5, 2.5 * scale)
    labels.forEach(({ start, end }) => reserved.push({
      left: start.x - pad, right: end.x + pad, top: start.y - pad, bottom: end.y + pad,
    }))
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
        const gap = 4 * pixelRatio
        const overlaps = reserved.some((other) => bounds.left < other.right + gap
          && bounds.right + gap > other.left
          && bounds.top < other.bottom + gap
          && bounds.bottom + gap > other.top)
        if (overlaps || stageSymbols && touchesMarker(bounds)) continue
        const ruleX = origin.x - margin * scale
        const ruleY = origin.y - margin * scale
        const overWidthLine = options.reportLabels && item === widthAnnotation && bounds.top <= ruleY && bounds.bottom >= ruleY
        if (overWidthLine || stageSymbols && bounds.right >= ruleX && (item === depthAnnotation
          || sideStage && direction < 0 && bounds.left <= ruleX)) {
          ctx.setFillStyle(options.background || (dark ? '#000000' : '#ffffff'))
          ctx.fillRect(bounds.left - 2, bounds.top, width + 4, bounds.bottom - bounds.top)
        }
        text(item.value, x, y, item.size, item.color, item.align)
        reserved.push(bounds)
        break
      }
    })
    if (stageSymbols && (!options.hideAudienceLabel || options.reportLabels)) {
      const span = apron === 'bottom' || apron === 'top' ? stageWidth : stageHeight
      const bounds = options.gridViewport || { x: 0, y: 0, width: viewportWidth, height: viewportHeight }
      if (options.reportLabels) {
        reserved.push(...(options.reportObstacles || []))
        markers.forEach(({ x, y, radius }) => reserved.push({
          left: x - radius, right: x + radius, top: y - radius, bottom: y + radius,
        }))
      }
      drawAudienceRows(ctx, audience, apron, span, geometry.pixelsPerMeter * scale, dark, bounds, reserved)
    }
  }
  if (options.background) {
    ctx.setFillStyle(options.background)
    ctx.fillRect(options.backgroundX || 0, options.backgroundY || 0, options.backgroundWidth || geometry.canvasWidth, options.backgroundHeight || geometry.canvasHeight)
  }
  if (!options.hideGrid && geometry.pixelsPerMeter * scale >= 22) {
    const gridStep = geometry.pixelsPerMeter * (stageSymbols ? 1 : .5)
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
    ctx.setStrokeStyle(options.gridColor || (stageSymbols ? dark ? '#10151b' : '#f1f4f8' : dark ? '#111214' : '#f3f5f8'))
    ctx.setLineWidth(stageSymbols ? .5 : Math.max(.5, scale))
    for (let x = firstX; x <= worldRight; x += gridStep) drawStageLine(ctx, view, x, worldTop, x, worldBottom)
    for (let y = firstY; y <= worldBottom; y += gridStep) drawStageLine(ctx, view, worldLeft, y, worldRight, y)
    if (canClipGrid) ctx.restore()
  }
  const ground = interactive && options.placementMode === 'ground'
  const spatial = interactive && !options.exportMode
  const deck = spatial ? dark ? '#26333e' : '#dce5ed' : stageSymbols ? dark ? '#19212c' : '#f5f8fc' : theme.stage
  ctx.setFillStyle(ground ? dark ? '#112b43' : '#e6f3ff' : deck)
  ctx.setStrokeStyle(spatial && ground ? theme.accent : stageSymbols ? dark ? '#647489' : '#9eafc1' : theme.border)
  ctx.setLineWidth(stageSymbols ? 1.2 : Math.max(1, 2 * scale))
  ctx.fillRect(origin.x, origin.y, stageWidth, stageHeight)
  if (spatial) {
    const pixelsPerMeter = geometry.pixelsPerMeter * scale
    const tileMeters = pixelsPerMeter >= 32 ? 1 : pixelsPerMeter >= 16 ? 2 : 4
    const tileHeight = geometry.pixelsPerMeter * scale * tileMeters
    const tileWidth = tileHeight * 2
    const firstRow = Math.max(0, Math.floor(-origin.y / tileHeight))
    const lastRow = Math.min(Math.ceil(stageHeight / tileHeight), Math.ceil((viewportHeight - origin.y) / tileHeight))
    ctx.setFillStyle(ground ? dark ? '#163249' : '#dcecff' : dark ? '#293743' : '#d8e2eb')
    ctx.setStrokeStyle(ground ? dark ? '#244158' : '#c5d9ed' : dark ? '#33434f' : '#c7d4df')
    ctx.setLineWidth(1)
    ctx.beginPath()
    for (let row = firstRow; tileHeight >= 8 && row < lastRow; row++) {
      const top = origin.y + row * tileHeight
      const bottom = Math.min(origin.y + stageHeight, top + tileHeight)
      const shift = row % 2 ? tileWidth / 2 : 0
      const firstColumn = Math.max(0, Math.floor((-origin.x + shift) / tileWidth))
      const lastColumn = Math.ceil((Math.min(origin.x + stageWidth, viewportWidth) - origin.x + shift) / tileWidth)
      for (let column = firstColumn; column < lastColumn; column++) {
        const left = Math.max(origin.x, origin.x + column * tileWidth - shift)
        const right = Math.min(origin.x + stageWidth, origin.x + (column + 1) * tileWidth - shift)
        if (right <= left || bottom <= top) continue
        if ((row + column) % 2 === 0) ctx.fillRect(left, top, right - left, bottom - top)
        ctx.moveTo(left, bottom)
        ctx.lineTo(right, bottom)
        if (left > origin.x) {
          ctx.moveTo(left, top)
          ctx.lineTo(left, bottom)
        }
      }
    }
    ctx.stroke()
    const inset = Math.min(3, stageWidth / 4, stageHeight / 4)
    ctx.setStrokeStyle(ground ? dark ? '#345471' : '#b3cce3' : dark ? '#465966' : '#b7c8d6')
    ctx.setLineWidth(1)
    ctx.strokeRect(origin.x + inset, origin.y + inset, stageWidth - inset * 2, stageHeight - inset * 2)
    ctx.setStrokeStyle(ground ? theme.accent : dark ? '#647489' : '#9eafc1')
    ctx.setLineWidth(1.2)
  }
  ctx.strokeRect(origin.x, origin.y, stageWidth, stageHeight)

  if (!options.hideGrid && geometry.pixelsPerMeter * scale >= 22) {
    ctx.setStrokeStyle(options.gridColor || (spatial ? ground ? dark ? '#203b51' : '#d0e1f2' : dark ? '#303e49' : '#cedae4' : stageSymbols ? dark ? '#2c3a49' : '#dfe7f1' : dark ? '#17171a' : '#eef0f4'))
    ctx.setLineWidth(stageSymbols ? .55 : Math.max(.5, scale))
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
  ctx.setStrokeStyle(stageSymbols ? dark ? '#6599ca' : '#6895c2' : theme.accent)
  ctx.setLineWidth(stageSymbols ? 1 : Math.max(1, 1.5 * scale))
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
  const widthAnnotation = annotations[annotations.length - 1]
  const depthX = stage.left - margin
  drawStageLine(ctx, view, depthX, stage.top, depthX, stage.top + stage.height)
  drawStageLine(ctx, view, depthX - 5, stage.top, depthX + 5, stage.top)
  drawStageLine(ctx, view, depthX - 5, stage.top + stage.height, depthX + 5, stage.top + stage.height)
  const depthLabel = stageScreenPoint({ x: depthX - 8, y: stage.top + stage.height / 2 }, view)
  const depthText = `${geometry.depthMeters} m`
  const canvasWidth = Number(options.backgroundWidth) || geometry.canvasWidth
  const depthLabelMinX = measureCanvasTextWidth(ctx, depthText, 16 * pixelRatio) + 8 * pixelRatio
  depthLabel.x = Math.min(canvasWidth - 12 * pixelRatio, Math.max(depthLabelMinX, depthLabel.x))
  if (options.reportLabels && geometry.apronDirection === 'left') depthLabel.x = origin.x - margin * scale + (depthLabelMinX - 8) / 2
  queueAnnotation(depthText, depthLabel.x, depthLabel.y, 16, theme.text, 'right', 120,
    options.rodHitAreas ? annotationOffsets([0], [0, -24, 24, -32, 32, -48, 48, -58, 58, -stageHeight / 2 - 8, stageHeight / 2 + 22]) : undefined)
  const depthAnnotation = annotations[annotations.length - 1]

  const apron = geometry.apronDirection
  const horizontal = apron === 'bottom' || apron === 'top'
  const sideStage = stageSymbols && !horizontal
  const direction = apron === 'bottom' || apron === 'right' ? 1 : -1
  const frontRods = geometry.rods.filter((rod) => rod.type === 'front')
  const sideGap = sideStage && frontRods.length
    ? Math.min(...frontRods.map(rod => rod.distance)) * geometry.pixelsPerMeter * scale : Infinity
  const lip = Math.max(3, Math.min(7, 4 * scale))
  if (stageSymbols) {
    const span = horizontal ? stageWidth : stageHeight
    const depth = horizontal ? stageHeight : stageWidth
    const band = Math.min(lip * 1.8, span / 12, depth / 12)
    const strip = (across, fromBack, width, height, fill) => {
      const along = direction > 0 ? fromBack : depth - fromBack - height
      ctx.setFillStyle(fill)
      if (horizontal) ctx.fillRect(origin.x + across, origin.y + along, width, height)
      else ctx.fillRect(origin.x + along, origin.y + across, height, width)
    }
    const edge = dark ? '#3c5068' : '#bfccda'
    const glint = dark ? '#687e96' : '#e3eaf1'
    strip(0, 0, span, band * .72, edge)
    strip(0, band * .72, span, 1, glint)
    for (const x of [0, span - band]) {
      strip(x, 0, band, depth, edge)
      strip(x + band * .35, 0, band * .3, depth, glint)
    }
    strip(0, depth, span, lip + 1, dark ? '#10467d' : '#8cbdeb')
    strip(0, depth + 1, span, 1, dark ? '#70bcff' : '#c3e4ff')
  }
  ctx.setStrokeStyle(options.apronColor || theme.accent)
  ctx.setLineWidth(stageSymbols ? 2.5 : Math.max(3, 4 * scale))
  const apronLine = apron === 'bottom'
    ? { x1: stage.left, y1: stage.top + stage.height, x2: stage.left + stage.width, y2: stage.top + stage.height }
    : apron === 'top'
      ? { x1: stage.left, y1: stage.top, x2: stage.left + stage.width, y2: stage.top }
      : apron === 'left'
        ? { x1: stage.left, y1: stage.top, x2: stage.left, y2: stage.top + stage.height }
        : { x1: stage.left + stage.width, y1: stage.top, x2: stage.left + stage.width, y2: stage.top + stage.height }
  drawStageLine(ctx, view, apronLine.x1, apronLine.y1, apronLine.x2, apronLine.y2)
  if (stageSymbols) {
    const center = stageScreenPoint({ x: (apronLine.x1 + apronLine.x2) / 2, y: (apronLine.y1 + apronLine.y2) / 2 }, view)
    const dx = horizontal ? 0 : direction
    const dy = horizontal ? direction : 0
    ctx.setFillStyle(theme.accent)
    ctx.beginPath()
    ctx.moveTo(center.x - dy * 8, center.y - dx * 8)
    ctx.lineTo(center.x + dx * (lip + 4), center.y + dy * (lip + 4))
    ctx.lineTo(center.x + dy * 8, center.y + dx * 8)
    ctx.fill()
  }
  const apronPoint = stageScreenPoint(geometry.apronLabel, view)
  const apronXShift = apron === 'left' ? -12 : apron === 'right' ? 12 : 0
  const apronYShift = apron === 'top' ? -8 : apron === 'bottom' ? 21 : 5
  if (!options.hideApronLabel && sideStage) {
    const edge = direction > 0 ? origin.x + stageWidth : origin.x
    const x = edge + direction * Math.min(34, sideGap / 2 + (sideGap < 46 ? 1 : 3))
    queueAnnotation(geometry.apronLabel.text, x, apronPoint.y + 5, sideGap < 46 ? 12 : sideGap < 64 ? 13 : 17, theme.accent, 'center', 110,
      annotationOffsets([0], [0, -22, 22, -44, 44]))
  } else if (!options.hideApronLabel) {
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
      queueAnnotation(value, label.x, label.y + 4 * scale, 13, theme.text, 'left', interactive ? 44 : 100,
        annotationOffsets([0, 28 * pixelRatio, -28 * pixelRatio, 56 * pixelRatio, -56 * pixelRatio], [0, -20 * pixelRatio, 20 * pixelRatio, -40 * pixelRatio, 40 * pixelRatio]))
    } else {
      const y = stage.top + Math.min(24, stage.height * .08)
      const apronX = apron === 'right' ? stage.left + stage.width : stage.left
      drawStageLine(ctx, view, apronX, y, rod.x1, y)
      drawStageLine(ctx, view, apronX, y - 4, apronX, y + 4)
      drawStageLine(ctx, view, rod.x1, y - 4, rod.x1, y + 4)
      const label = stageScreenPoint({ x: (apronX + rod.x1) / 2, y: y + 15 }, view)
      queueAnnotation(value, label.x, label.y, sideStage && sideGap < 64 ? 11 : 13, theme.text, 'center', 100,
        sideStage ? annotationOffsets([0, -direction * 2], [0, 10, 16, -24, -36, 44])
          : annotationOffsets([0, 32 * pixelRatio, -32 * pixelRatio, 64 * pixelRatio, -64 * pixelRatio], [0, -20 * pixelRatio, 20 * pixelRatio, -40 * pixelRatio, 40 * pixelRatio]))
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
  if (!stageSymbols) {
    ctx.setStrokeStyle(theme.secondary)
    ctx.setLineWidth(Math.max(1, scale))
    ctx.setLineDash([6 * scale, 5 * scale], 0)
    ctx.beginPath()
    ctx.moveTo(curveStart.x, curveStart.y)
    ctx.quadraticCurveTo(curveControl.x, curveControl.y, curveEnd.x, curveEnd.y)
    ctx.stroke()
    ctx.setLineDash([], 0)
  }
  const audience = stageScreenPoint(geometry.audience, view)
  if (!options.hideAudienceLabel && sideStage) {
    const size = Math.min(16, Math.max(11, Math.floor(geometry.pixelsPerMeter * scale * .67)))
    const inset = size * 1.5 + 7
    const x = Math.max(inset, Math.min(viewportWidth - inset, audience.x + direction * 3))
    queueAnnotation(geometry.audience.text, x, audience.y + 5, size, theme.secondary, 'center', 80,
      annotationOffsets([0], [0, -18, 18]))
  } else if (!options.hideAudienceLabel) {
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
  const labelColors = dark ? ['#c6a6ff', '#8ac8ff', '#62dddd'] : ['#6d1bd4', '#005dbb', '#007275']
  const addressColor = color => options.fixtureLabelColor || (stageSymbols ? labelColors[LAYOUT_GROUP_COLORS.indexOf(color)] : color)
  // Measure the actual projected spacing, including nearby ground lights in enlarged report views.
  const clearance = new Map()
  if (options.exportMode) {
    const points = []
    const addPoint = (rod, position) => {
      const { x, y } = layoutFixturePoint(geometry, rod, position)
      let nearest = 56
      for (const other of points) {
        if (Math.abs(x - other.x) * scale >= 56 || Math.abs(y - other.y) * scale >= 56) continue
        const distance = Math.hypot(x - other.x, y - other.y) * scale
        nearest = Math.min(nearest, distance)
        if (distance < clearance.get(other.position)) clearance.set(other.position, distance)
      }
      clearance.set(position, nearest)
      points.push({ x, y, position })
    }
    geometry.rods.forEach(rod => (placedByRod.get(String(rod.id)) || []).forEach(({ position }) => addPoint(rod, position)))
    placedOnGround.forEach(({ position }) => addPoint(null, position))
  }
  const groundFeet = spatial ? new Map() : null
  if (spatial) {
    const dx = Math.min(4, Math.max(2, 3 * scale))
    const dy = Math.min(11, Math.max(5, 9 * scale))
    const shadows = []
    const rails = []
    const shadow = (point, radius) => {
      const r = Math.min(12, Math.max(2, radius))
      const x = point.x + dx
      const y = point.y + dy
      if (x + r * 1.2 >= 0 && x - r * 1.2 <= viewportWidth && y + r * 1.2 >= 0 && y - r * 1.2 <= viewportHeight) {
        shadows.push({ x, y, r })
      }
    }
    for (const rod of geometry.rods) {
      const start = stageScreenPoint({ x: rod.x1, y: rod.y1 }, view)
      const end = stageScreenPoint({ x: rod.x2, y: rod.y2 }, view)
      const placed = placedByRod.get(String(rod.id)) || []
      rails.push({ start, end })
      const span = Math.hypot(end.x - start.x, end.y - start.y)
      const gap = placed.length > 1 ? span / (placed.length - 1) : span
      const radius = Math.min(22 * scale, Math.max(5 * scale, gap * .78)) * .36
      for (const { position } of placed) shadow(stageScreenPoint(layoutFixturePoint(geometry, rod, position), view), radius)
    }
    for (const { fixture, position } of placedOnGround) {
      const id = String(fixture.id || fixture.stableId)
      const emphasized = id === String(snapshot.highlightFixtureId || '') || id === String(snapshot.draggingFixtureId || '')
      const size = (options.fixedReportFixtureSize ? 16 : 16 * scale + (emphasized ? 4 * scale : 0))
        * (Number(options.fixtureSizeScale) > 0 ? Number(options.fixtureSizeScale) : 1)
      const type = getStageLampType(fixture, true)
      const profile = type === 'profile' && size >= 10
      groundFeet.set(position, {
        type, halfWidth: Math.max(9, size) * .56,
        top: size * (profile ? .23 : .34), bottom: size * (profile ? .43 : .55),
      })
    }
    for (const [width, color] of [
      [Math.min(10, Math.max(5, 6 * scale)), dark ? 'rgba(0,0,0,.15)' : 'rgba(38,56,73,.08)'],
      [Math.min(5, Math.max(2, 3 * scale)), dark ? 'rgba(0,0,0,.23)' : 'rgba(38,56,73,.14)'],
    ]) {
      ctx.setLineWidth(width)
      ctx.setStrokeStyle(color)
      ctx.beginPath()
      for (const { start, end } of rails) {
        ctx.moveTo(start.x + dx, start.y + dy)
        ctx.lineTo(end.x + dx, end.y + dy)
      }
      ctx.stroke()
    }
    if (shadows.length) for (const [factor, color] of [
      [1.15, dark ? 'rgba(0,0,0,.18)' : 'rgba(38,56,73,.10)'],
      [.78, dark ? 'rgba(0,0,0,.25)' : 'rgba(38,56,73,.16)'],
    ]) {
      ctx.setFillStyle(color)
      ctx.beginPath()
      for (const { x, y, r } of shadows) {
        ctx.moveTo(x + r * factor, y)
        ctx.arc(x, y, r * factor, 0, 2 * Math.PI)
      }
      ctx.fill()
    }
    if (placedOnGround.length) {
      ctx.setFillStyle(dark ? 'rgba(0,0,0,.4)' : 'rgba(38,56,73,.22)')
      ctx.beginPath()
      for (const { position } of placedOnGround) {
        const point = stageScreenPoint(layoutFixturePoint(geometry, null, position), view)
        const { halfWidth, bottom } = groundFeet.get(position)
        const y = point.y + bottom
        ctx.moveTo(point.x - halfWidth * .95, y - .5)
        ctx.lineTo(point.x + halfWidth * .95, y - .5)
        ctx.lineTo(point.x + halfWidth * .8, y + Math.max(1, Math.min(2.2, halfWidth * .2)))
        ctx.lineTo(point.x - halfWidth * .8, y + Math.max(1, Math.min(2.2, halfWidth * .2)))
        ctx.closePath()
      }
      ctx.fill()
    }
  }
  geometry.rods.forEach((rod) => {
    const front = rod.type === 'front'
    const legacySide = rod.type === 'legacy-side'
    const placed = (placedByRod.get(String(rod.id)) || []).slice().sort((a, b) => Number(a.position.t) - Number(b.position.t))
    const selectedRod = String(rod.id) === String(snapshot.selectedRodId || '')
    const rodColor = selectedRod ? theme.accent : front || legacySide ? (options.frontRodColor || '#8a2bff')
      : options.emptyRodColor && !placed.length ? options.emptyRodColor : theme.rail
    const start = stageScreenPoint({ x: rod.x1, y: rod.y1 }, view)
    const end = stageScreenPoint({ x: rod.x2, y: rod.y2 }, view)
    if (stageSymbols) {
      const dashed = !placed.length && options.emptyRodDash
      if (dashed) ctx.setLineDash(dashed, 0)
      drawMetalRail(ctx, start, end, scale, front || legacySide, dark, interactive && options.placementMode === 'rod')
      if (dashed) ctx.setLineDash([], 0)
    } else {
      ctx.setStrokeStyle(rodColor)
      ctx.setLineWidth(Math.max(3, (selectedRod ? 7 : 5) * scale))
      if (!placed.length && options.emptyRodDash && typeof ctx.setLineDash === 'function') ctx.setLineDash(options.emptyRodDash, 0)
      drawStageLine(ctx, view, rod.x1, rod.y1, rod.x2, rod.y2)
      if (!placed.length && options.emptyRodDash && typeof ctx.setLineDash === 'function') ctx.setLineDash([], 0)
      ctx.setFillStyle(rodColor)
      ctx.setStrokeStyle(theme.stage)
      ctx.setLineWidth(Math.max(1, 1.5 * scale))
      ;[start, end].forEach((point) => {
        ctx.beginPath()
        ctx.arc(point.x, point.y, Math.max(3, 5 * scale), 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      })
    }
    const labelPoint = stageScreenPoint({ x: (rod.x1 + rod.x2) / 2, y: (rod.y1 + rod.y2) / 2 }, view)
    if (options.rodHitAreas && !options.hideRodLabels) {
      labels.push({ rod, start, end })
    } else if (!options.hideRodLabels) {
      const labelOffsets = selectedRod || front || legacySide || options.exportMode
        ? annotationOffsets([0, -36 * pixelRatio, 36 * pixelRatio, -72 * pixelRatio, 72 * pixelRatio], [0, -22 * pixelRatio, 22 * pixelRatio, -44 * pixelRatio, 44 * pixelRatio])
        : scale >= 4
          ? annotationOffsets([0, -48 * pixelRatio, 48 * pixelRatio, -72 * pixelRatio, 72 * pixelRatio], [0])
        : [{ dx: 0, dy: 0 }]
      const labelColor = options.exportMode ? (front || legacySide ? labelColors[0] : EXPORT_COLORS[dark ? 'dark' : 'light'].secondary) : rodColor
      queueAnnotation(rod.label, labelPoint.x, labelPoint.y - 10 * scale, 14, labelColor, 'center',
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
      const size = options.reportLabels ? Math.max(10, Math.min(22, clearance.get(position) * .9))
        : picture ? Math.min(32, Math.max(5, clearance.get(position) * .78))
        : miniatureSize + (highlighted || dragging ? 4 * scale : 0)
      const ring = interactive ? size * .58 + 2 : size * .7 + 4 * scale
      if (stageSymbols) {
        drawStageLamp(ctx, point, fixture, color, size, dark, interactive && fixture.checked, interactive && (highlighted || selected || dragging), markers, options.reportLabels)
      } else {
        drawFixtureMiniature(ctx, point, classifyFixtureVisualType(fixture), color, size)
        if (!options.exportMode && fixture.checked) drawAddressSetBadge(ctx, point, size, theme)
        if (highlighted || selected || dragging) {
          ctx.setStrokeStyle(highlighted || dragging ? theme.accent : theme.text)
          ctx.setLineWidth(Math.max(2, 2.5 * scale))
          ctx.beginPath()
          ctx.arc(point.x, point.y, ring, 0, Math.PI * 2)
          ctx.stroke()
        }
      }
      if (index % labelEvery === 0 || highlighted || selected) {
        const lane = options.forceAllAddresses ? index % labelLaneCount : 0
        const label = addressLabelLayout(rod, point, lane)
        const value = fixtureLabel(fixture)
        let offsets
        if (interactive && !label.verticalRod) {
          const radius = highlighted || selected || dragging ? ring + 2 : size * .47 + 1
          const above = -Math.max(radius, fixture.checked ? size * .42 + Math.min(7, size * .29) + 1 : 0) - 6
          const below = radius + 13
          label.y = point.y
          const rows = front && apron === 'bottom' ? [above] : front && apron === 'top' ? [below] : [below, above]
          offsets = annotationOffsets([0], rows).concat(annotationOffsets([-8, 8, -16, 16], rows))
          if (front) offsets.push(...annotationOffsets([0, -8, 8], [apron === 'bottom' ? below : above]))
        } else if (interactive) {
          label.fontSize = 11
          const side = label.side === 'left' ? -1 : 1
          const width = measureCanvasTextWidth(ctx, value, label.fontSize)
          const gap = Math.max(13, size * .5 + 2)
          label.x = point.x + side * gap
          offsets = annotationOffsets([0, -side * (2 * gap + width), side * (7 - gap), -side * (gap + width + 7)], [0, 15, -15])
        } else if (picture) {
          label.fontSize = Math.max(label.fontSize, Math.min(16, clearance.get(position) * .29))
          const padding = Math.max(0, (size - 22) / 2) + Math.max(0, label.fontSize - 12)
          if (label.verticalRod) label.x += label.side === 'left' ? -padding : padding
          else label.y += padding
          const steps = [0, 18, -18, 36, -36, 54, -54, 72, -72, 90, -90]
          offsets = label.verticalRod ? annotationOffsets(steps, [0, -8, 8, -28, 28]) : annotationOffsets([0, -8, 8], steps)
        } else {
          offsets = label.verticalRod
            ? annotationOffsets([0, label.side === 'left' ? -14 * pixelRatio : 14 * pixelRatio, label.side === 'left' ? -28 * pixelRatio : 28 * pixelRatio, label.side === 'left' ? 14 * pixelRatio : -14 * pixelRatio], [0, -12 * pixelRatio, 12 * pixelRatio])
            : annotationOffsets([0], [0, -14 * pixelRatio, 14 * pixelRatio, -28 * pixelRatio, 28 * pixelRatio, -42 * pixelRatio, 42 * pixelRatio])
        }
        if (value) queueAnnotation(value, label.x, label.y,
          options.fixtureLabelFontSize || label.fontSize, addressColor(color), label.align,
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
    const size = options.reportLabels ? Math.max(10, Math.min(16, clearance.get(position) * .9))
      : picture ? Math.min(22, Math.max(5, clearance.get(position) * .78)) : (options.fixedReportFixtureSize
      ? 16
      : 16 * scale + (highlighted || dragging ? 4 * scale : 0)) * fixtureSizeScale
    if (stageSymbols) {
      drawStageLamp(ctx, point, fixture, color, size, dark, interactive && fixture.checked, interactive && (highlighted || selected || dragging), markers, options.reportLabels, groundFeet?.get(position))
    } else {
      drawFixtureMiniature(ctx, point, classifyFixtureVisualType(fixture), color, size)
      if (highlighted || selected || dragging) {
        ctx.setStrokeStyle(theme.accent)
        ctx.setLineWidth(Math.max(2, 2.5 * scale))
        ctx.beginPath()
        ctx.arc(point.x, point.y, size * .7 + 4 * scale, 0, Math.PI * 2)
        ctx.stroke()
      }
      if (!options.exportMode && fixture.checked) drawAddressSetBadge(ctx, point, size, theme)
    }
    const label = stageScreenPoint({ x: worldPoint.x + 14, y: worldPoint.y + 19 }, view)
    const value = fixtureLabel(fixture)
    if (value) queueAnnotation(options.reportLabels ? value : `${interactive ? '地面 ' : '地 · '}${value}`, label.x, label.y,
      options.fixtureLabelFontSize || (picture && clearance.get(position) >= 48 ? 15 : interactive ? 11 : 12), addressColor(color), 'left',
      options.fixtureLabelPriority || (highlighted || selected || dragging ? 116 : interactive ? 40 : 65),
      interactive
        ? annotationOffsets([0, -4, 8, -76, -70], [-15, -7, -5, -3, 0, -24, 12])
        : picture
        ? annotationOffsets([0, 14, -14, 28, -28, -62, -90], [0, -12, 12, -24, 24, 40, -48])
        : annotationOffsets([0, 14 * pixelRatio, -14 * pixelRatio, 28 * pixelRatio, -28 * pixelRatio], [0, -12 * pixelRatio, 12 * pixelRatio, -24 * pixelRatio, 24 * pixelRatio]))
  })
  if (snapshot.siteLabel) {
    const site = stageScreenPoint({ x: stage.left + 8, y: stage.top + 24 }, view)
    const siteLines = wrapExportText(snapshot.siteLabel, Math.max(40, stageWidth - 16 * scale), 13 * pixelRatio)
    siteLines.forEach((line, index) => queueAnnotation(line, site.x, site.y + index * 16 * scale, 13, theme.secondary, 'left', 10))
  }
  labels.forEach(({ rod, start, end }) => {
    const hits = options.rodHitAreas
    if (end.x < 0 || end.y < 0 || start.x > viewportWidth || start.y > viewportHeight) return
    const vertical = start.x === end.x
    const half = Math.ceil(measureCanvasTextWidth(ctx, rod.label, 12) / 2) + 8
    const x = Math.min(viewportWidth - half - 4, Math.max(half + 4, start.x))
    const lift = Math.max(28, 15 * scale + 14)
    const y = start.y - lift
    const candidates = vertical
      ? [[x, y], [x, end.y + 28], [x, y - 30], [x, end.y - 28]]
      : [[Math.max(half + 4, start.x - half - 18), start.y], [x, y], [x, start.y + lift],
        [half + 4, start.y - 23], [half + 4, start.y + 23],
        [x, start.y - 23], [x, start.y + 23]]
    const middle = vertical ? viewportHeight / 2 : viewportWidth / 2
    for (const delta of [0, -72, 72, -144, 144]) {
      const p = middle + delta
      if (vertical && p >= start.y && p <= end.y) candidates.push([x, p])
      if (!vertical && p >= start.x && p <= end.x) candidates.push([p, y], [p, start.y + lift])
    }
    for (const [cx, cy] of candidates) {
      const left = cx - half, right = cx + half, top = cy - 14, bottom = cy + 14
      if (left < 3 || right > viewportWidth - 3 || top < 2 || bottom > viewportHeight - 2) continue
      if (hits.some(h => left < h.right + 2 && right > h.left - 2 && top < h.bottom + 2 && bottom > h.top - 2)) continue
      if (touchesMarker({ left, right, top: cy - 12, bottom: cy + 12 })) continue
      ctx.setFillStyle(dark ? '#193b60' : '#e0eeff')
      ctx.beginPath()
      ctx.arc(right - 12, cy, 12, -Math.PI / 2, Math.PI / 2)
      ctx.arc(left + 12, cy, 12, Math.PI / 2, Math.PI * 1.5)
      ctx.fill()
      text(rod.label, cx, cy + 4, 12, dark ? '#8ac8ff' : '#005eb8', 'center')
      hits.push({ id: String(rod.id), left, top, right, bottom })
      break
    }
  })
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
      drawStageLamp(ctx, { x: x + 15, y: y - 8 }, fixture, color, 24, dark)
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
    emptyRodDash: [5, 4],
    fixtureLabelColor: colors.title,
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
  renderFocusedRod,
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
