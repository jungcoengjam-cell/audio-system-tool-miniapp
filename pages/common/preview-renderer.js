const { buildCameraScene, fitCameraScene } = require('./camera-scene')
const { getPresentedMinimumDistanceMeters } = require('./camera-presentation')

function adaptCanvas2dContext(context) {
  return {
    setFillStyle: (value) => { context.fillStyle = value },
    setStrokeStyle: (value) => { context.strokeStyle = value },
    setLineWidth: (value) => { context.lineWidth = value },
    setFontSize: (value) => { context.font = `${value}px -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif` },
    setFontWeight: (value) => { context.font = `${value} ${context.font}` },
    setLineCap: (value) => { context.lineCap = value }, setLineJoin: (value) => { context.lineJoin = value },
    createLinearGradient: (...args) => context.createLinearGradient?.(...args),
    setTextAlign: (value) => { context.textAlign = value },
    measureText: (value) => Number(context.measureText?.(String(value))?.width) || String(value).length * 7,
    setLineDash: (value) => context.setLineDash?.(value),
    supportsArc: typeof context.arc === 'function',
    beginPath: () => context.beginPath(), closePath: () => context.closePath(),
    moveTo: (...args) => context.moveTo(...args), lineTo: (...args) => context.lineTo(...args),
    arc: (...args) => context.arc(...args), rect: (...args) => context.rect(...args),
    clip: () => context.clip(), save: () => context.save(), restore: () => context.restore(),
    fill: () => context.fill(), stroke: () => context.stroke(),
    fillRect: (...args) => context.fillRect(...args), strokeRect: (...args) => context.strokeRect(...args),
    fillText: (...args) => context.fillText(...args),
  }
}

const DARK = {
  background: '#000000', text: '#eef2f6', muted: '#a9b8c1', ghost: '#50777d', ground: '#43858d',
  target: '#73d1da', groundFill: '#0c2227', dimension: '#48dce6', witness: '#438b93',
  h: '#4caafa', hFill: 'rgba(38,152,236,.14)',
  margin: '#e9b654', marginFill: 'rgba(229,177,80,.23)',
  body: ['#9ba8b5', '#cad3dd', '#77828e', '#1a222c'], bodyEdge: '#d4dde6',
  person: '#a0afbb', personBody: '#8395a2', neutral: '#aab9c5', lens: '#08141b',
}
const LIGHT = {
  background: '#f6f7f9', text: '#243746', muted: '#586e7a', ghost: '#6b9298', ground: '#42828a',
  target: '#087e87', groundFill: '#e5eeee', dimension: '#12828c', witness: '#4d929a',
  h: '#087bc9', hFill: 'rgba(38,152,236,.12)',
  margin: '#a86b00', marginFill: 'rgba(200,140,20,.17)',
  body: ['#8797a7', '#c4cfd8', '#778a9a', '#263a47'], bodyEdge: '#647b89',
  person: '#708894', personBody: '#8fa2ad', neutral: '#687c8c', lens: '#152a34',
}

function number(value) {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1') : '—'
}

function path(context, points, fill, stroke, lineWidth = 1, closed = true, dash = []) {
  if (!points.length) return
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  points.slice(1).forEach((point) => context.lineTo(point.x, point.y))
  if (closed) context.closePath()
  if (fill) { context.setFillStyle(fill); context.fill() }
  if (stroke) {
    context.setStrokeStyle(stroke); context.setLineWidth(lineWidth); context.setLineDash(dash); context.stroke(); context.setLineDash([])
  }
}

function text(context, value, x, y, color, size = 12, align = 'left', weight) {
  context.setFillStyle(color); context.setFontSize(size)
  if (weight) context.setFontWeight?.(weight)
  context.setTextAlign(align)
  context.fillText(value, x, y)
}

function dot(context, point, radius, fill, stroke) {
  if (context.supportsArc) {
    context.beginPath(); context.arc(point.x, point.y, radius, 0, Math.PI * 2)
    context.setFillStyle(fill); context.fill()
    if (stroke) { context.setStrokeStyle(stroke); context.setLineWidth(0.8); context.stroke() }
  } else {
    context.setFillStyle(fill); context.fillRect(point.x - radius, point.y - radius, radius * 2, radius * 2)
  }
}

function arrow(context, start, end, color) {
  path(context, [start, end], null, color, 1, false)
  const length = Math.hypot(end.x - start.x, end.y - start.y)
  if (length < 2) return
  const dx = (end.x - start.x) / length
  const dy = (end.y - start.y) / length
  const size = Math.min(5, length / 4)
  const head = (point, direction) => path(context, [point,
    { x: point.x + direction * dx * size - dy * 2, y: point.y + direction * dy * size + dx * 2 },
    { x: point.x + direction * dx * size + dy * 2, y: point.y + direction * dy * size - dx * 2 }], color)
  head(start, 1); head(end, -1)
}

function dimension(context, actualStart, actualEnd, offset, colors, label, labelOffset = { x: 0, y: 17 }) {
  const start = { x: actualStart.x + offset.x, y: actualStart.y + offset.y }
  const end = { x: actualEnd.x + offset.x, y: actualEnd.y + offset.y }
  path(context, [actualStart, start], null, colors.witness, 0.65, false)
  path(context, [actualEnd, end], null, colors.witness, 0.65, false)
  arrow(context, start, end, colors.dimension)
  if (label) text(context, label, (start.x + end.x) / 2 + labelOffset.x,
    (start.y + end.y) / 2 + labelOffset.y, colors.dimension, 12, 'center')
  return { start, end }
}

function drawPerson(context, person, project, scale, colors) {
  const h = person.height
  // Upright illustrative people face the orthographic viewer. Their height
  // and every joint still use world units and the same scene scale.
  const point = (y, z) => project({ x: person.x + y * h * Math.SQRT1_2,
    y: person.y + y * h * Math.SQRT1_2, z: z * h })
  const thickness = Math.max(0.45, h * 0.046 * scale)
  path(context, [point(-0.045, 0.53), point(-0.052, 0.06), point(-0.09, 0.025)], null, colors.person, thickness, false)
  path(context, [point(0.045, 0.53), point(0.052, 0.06), point(0.09, 0.025)], null, colors.person, thickness, false)
  path(context, [point(-0.065, 0.81), point(-0.135, 0.64), point(-0.145, 0.42)], null, colors.person, thickness * 0.8, false)
  path(context, [point(0.065, 0.81), point(0.135, 0.64), point(0.145, 0.42)], null, colors.person, thickness * 0.8, false)
  path(context, [point(-0.07, 0.82), point(0.07, 0.82), point(0.08, 0.52), point(-0.08, 0.52)], colors.personBody, colors.person, 0.5)
  path(context, [point(0, 0.82), point(0.06, 0.82), point(0.07, 0.53), point(0, 0.53)], colors.person)
  dot(context, point(0, 0.94), h * 0.065 * scale, colors.person)
}

function drawCamera(context, scene, project, colors) {
  const body = scene.body.map(project)
  ;[[0, 1, 3, 2], [1, 5, 7, 3], [2, 3, 7, 6], [4, 5, 7, 6]].forEach((indices, index) => {
    path(context, indices.map((i) => body[i]), colors.body[index], colors.bodyEdge, 0.7)
  })
  const radius = Math.max(1, Math.hypot(body[5].x - body[4].x, body[5].y - body[4].y) * 0.24)
  dot(context, project(scene.lens), radius, colors.lens, colors.ground)
  dot(context, project(scene.lens), radius * 0.35, colors.h)
}

function drawMarginRing(context, outer, inner, color) {
  // Four strips form one subtle ring, leaving its centre unfilled. They are
  // framing allowance, never additional optical frustum faces.
  for (let index = 0; index < 4; index += 1) {
    const next = (index + 1) % 4
    path(context, [outer[index], outer[next], inner[next], inner[index]], color)
  }
}

const SCREEN_LIGHT = { horizontal: '#003D99', vertical: '#C32164', blue: '0,61,153', rose: '195,33,100',
  shared: 'rgba(76,99,124,.28)', setback: '#0064ad' }
const SCREEN_DARK = { horizontal: '#82B5FF', vertical: '#FF79B0', blue: '130,181,255', rose: '255,121,176',
  shared: 'rgba(169,184,193,.42)', setback: '#82B5FF' }

function drawCalculatedRange(context, scene, project, lens, palette) {
  const rim = (scene.outerFrame || scene.innerFrame).map(project)
  // The two visible faces meet at the same calculated frame. The back faces
  // would overlap them in this projection and obscure the directional colors.
  for (const face of [
    { index: 2, rgb: palette.blue, near: .43, middle: .21, far: .065 },
    { index: 1, rgb: palette.rose, near: .285, middle: .125, far: .04 },
  ]) {
    const a = rim[face.index], b = rim[(face.index + 1) % 4]
    const end = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const gradient = context.createLinearGradient?.(lens.x, lens.y, end.x, end.y)
    if (gradient) {
      const color = (alpha) => `rgba(${face.rgb},${alpha})`
      gradient.addColorStop(0, color(face.near))
      gradient.addColorStop(.55, color(face.middle))
      gradient.addColorStop(1, color(face.far))
    }
    path(context, [lens, a, b], gradient || `rgba(${face.rgb},.12)`, null)
  }
  path(context, [lens, rim[3]], null, `rgba(${palette.blue},.68)`, 1.05, false)
  path(context, [lens, rim[1]], null, `rgba(${palette.rose},.66)`, .85, false)
  path(context, [lens, rim[2]], null, palette.shared, .65, false)
}

function directionMark(context, y, vertical, color) {
  const x = 19, cy = y - 4
  context.save(); context.setLineCap?.('round'); context.setLineJoin?.('round')
  const line = (points) => path(context, points, null, color, 1.35, false)
  if (vertical) {
    line([{ x, y: cy - 6 }, { x, y: cy + 6 }])
    line([{ x: x - 3.2, y: cy - 2.8 }, { x, y: cy - 6 }, { x: x + 3.2, y: cy - 2.8 }])
    line([{ x: x - 3.2, y: cy + 2.8 }, { x, y: cy + 6 }, { x: x + 3.2, y: cy + 2.8 }])
  } else {
    line([{ x: x - 6, y: cy }, { x: x + 6, y: cy }])
    line([{ x: x - 2.8, y: cy - 3.2 }, { x: x - 6, y: cy }, { x: x - 2.8, y: cy + 3.2 }])
    line([{ x: x + 2.8, y: cy - 3.2 }, { x: x + 6, y: cy }, { x: x + 2.8, y: cy + 3.2 }])
  }
  context.restore()
}

function drawTargetHeight(context, scene, site, siteTop, width, colors) {
  const index = scene.ground ? 2 : 3
  const offset = Math.max(7, Math.min(16, width - 8 - site[index].x))
  const dimensionLine = dimension(context, siteTop[index], site[index], { x: offset, y: 0 }, colors)
  const label = scene.ground ? '目标最高' : '目标高'
  const value = `${number(scene.dimensions.top - scene.dimensions.bottom)} m`
  const labelX = width - 5
  context.setFontSize(10.5)
  const titleWidth = Number(context.measureText?.(label)) || Array.from(label).length * 10.5
  context.setFontSize(12)
  const valueWidth = Number(context.measureText?.(value)) || Array.from(value).length * 12
  const midY = (dimensionLine.start.y + dimensionLine.end.y) / 2
  const startX = (dimensionLine.start.x + dimensionLine.end.x) / 2
  const endX = labelX - Math.max(titleWidth, valueWidth) - 5
  if (endX > startX) path(context, [{ x: startX, y: midY }, { x: endX, y: midY }], null, colors.dimension, .65, false)
  text(context, label, labelX, midY - 5, colors.muted, 10.5, 'right')
  text(context, value, labelX, midY + 13, colors.dimension, 12, 'right')
}

function drawReadableAnnotations(context, result, scene, geometry, width, height, colors, palette) {
  const { lens, ground, site, siteTop, project } = geometry
  directionMark(context, 32, false, palette.horizontal)
  text(context, `镜头横视角 ${number(result.horizontalFov)}°`, 31, 32, palette.horizontal, 12)
  if (scene.horizontalOnly) text(context, '纵视角未提供 · 垂直未校核', 12, 56, colors.muted, 12)
  else {
    directionMark(context, 56, true, palette.vertical)
    text(context, `镜头纵视角 ${number(result.verticalFov)}°`, 31, 56, palette.vertical, 12)
  }
  path(context, [{ x: 12, y: 76 }, { x: 24, y: 76 }], null, colors.neutral, 1.6, false)
  const pitch = scene.horizontalOnly ? '初始瞄准未校核' : result.presentationPitchLabel
    || `${scene.pitchDegrees < 0 ? '俯角' : scene.pitchDegrees > 0 ? '仰角' : '俯仰'} ${number(Math.abs(scene.pitchDegrees))}°`
  text(context, pitch, 31, 80, colors.text, 12)
  const right = width - 12
  text(context, `${scene.historical ? '旧版余量' : '取景余量'} ${number(result.marginPercent)}%`, right, 32, colors.margin, 12, 'right')
  if (scene.marginRatio > 0) {
    text(context, '目标框', right - 48, 55, colors.target, 10.5, 'right')
    text(context, '计算框', right, 55, colors.margin, 10.5, 'right')
    for (const [x, color] of [[right - 93, colors.target], [right - 43, colors.margin]]) {
      path(context, [{ x, y: 47 }, { x: x + 7, y: 47 }, { x: x + 7, y: 54 }, { x, y: 54 }], null, color, 1)
    }
  } else text(context, '目标框 · 无额外余量', right, 55, colors.target, 10.5, 'right')
  if (!scene.horizontalOnly) {
    const x = right - 83
    path(context, [{ x, y: 72 }, { x: x + 4.5, y: 72 }, { x: x + 4.5, y: 81 }, { x, y: 81 }], `rgba(${palette.blue},.32)`, null)
    path(context, [{ x: x + 4.5, y: 72 }, { x: x + 9, y: 72 }, { x: x + 9, y: 81 }, { x: x + 4.5, y: 81 }], `rgba(${palette.rose},.32)`, null)
    path(context, [{ x, y: 72 }, { x: x + 9, y: 72 }, { x: x + 9, y: 81 }, { x, y: 81 }], null, colors.muted, .65)
    text(context, '计算取景范围', right, 80, colors.text, 10.5, 'right')
  }

  const heightX = Math.max(5, lens.x - 27)
  const heightStart = { x: heightX, y: lens.y }, heightEnd = { x: heightX, y: ground.y }
  path(context, [lens, heightStart], null, colors.witness, .65, false, [2, 3])
  path(context, [ground, heightEnd], null, colors.witness, .65, false, [2, 3])
  arrow(context, heightStart, heightEnd, colors.dimension)
  const shortHeight = ground.y - lens.y < 44
  if (!shortHeight) text(context, '镜头中心高', heightX + 6, ground.y - 24, colors.muted, 10.5)
  const heightText = result.presentationHeightText || result.presentation?.heightDisplayText || `${number(result.cameraHeightMeters)} m`
  context.setFontSize(13)
  const heightWidth = Number(context.measureText?.(heightText)) || String(heightText).length * 7
  text(context, heightWidth > width * .46 ? '高度完整数值见图下结果文字' : shortHeight ? `高 ${heightText}` : heightText,
    shortHeight ? ground.x + 12 : heightX + 6, shortHeight ? ground.y + 14 : ground.y - 8, colors.dimension, 13)
  dimension(context, siteTop[1], siteTop[2], { x: 0, y: -14 }, colors, `宽 ${number(result.widthMeters)} m`, { x: 0, y: -15 })
  if (scene.ground) dimension(context, site[3], site[2], { x: 9, y: 22 }, colors, `纵深 ${number(result.depthMeters)} m`, { x: 15, y: 15 })
  drawTargetHeight(context, scene, site, siteTop, width, colors)

  const front = project(scene.frontCenter)
  const offsetY = Math.min(60, height - 24 - 41 - (ground.y + front.y) / 2)
  const start = { x: ground.x + 30, y: ground.y + offsetY }, end = { x: front.x + 30, y: front.y + offsetY }
  path(context, [ground, start], null, colors.witness, .7, false, [2.5, 3])
  path(context, [front, end], null, colors.witness, .7, false, [2.5, 3])
  arrow(context, start, end, palette.setback)
  dot(context, ground, 2.4, colors.background, palette.setback)
  dot(context, front, 2.4, colors.background, palette.setback)
  const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  path(context, [mid, { x: mid.x, y: mid.y + 20 }], null, palette.setback, .7, false)
  const distance = result.presentationDistanceText || result.presentation?.distanceText || `${number(getPresentedMinimumDistanceMeters(result))} m`
  text(context, distance, mid.x, mid.y + 41, palette.setback, 20, 'center', 600)
  const distanceLabel = result.horizontalOnly
    ? scene.ground ? '水平覆盖下界 · 前沿' : '水平覆盖下界 · 目标平面'
    : scene.ground ? '理论最小前沿退距' : '理论最小水平距离'
  text(context, distanceLabel,
    mid.x, mid.y + 58, colors.muted, 11, 'center')
}

function drawPreviewAtSize(context, result, width, height, view = 'spatial', theme = 'dark') {
  if (!context || !result || !(Number(width) > 0) || !(Number(height) > 0)) return
  const colors = theme === 'light' ? LIGHT : DARK
  context.setFillStyle(colors.background); context.fillRect(0, 0, width, height)
  const scene = buildCameraScene(result)
  if (!scene) { text(context, '当前条件无法生成有限三维截面', width / 2, height / 2, colors.muted, 12, 'center'); return }
  const { project, scale } = fitCameraScene(scene, width - 56, height)
  const site = scene.site.map(project)
  const siteTop = scene.siteTop.map(project)
  const lens = project(scene.lens)
  const ground = project(scene.groundProjection)
  const palette = theme === 'light' ? SCREEN_LIGHT : SCREEN_DARK
  if (scene.ground) {
    path(context, site, colors.groundFill, colors.ground, 0.9)
    path(context, siteTop, null, colors.ghost, 0.65, true, [3, 4])
    site.forEach((point, index) => path(context, [point, siteTop[index]], null, colors.ghost, 0.65, false, [3, 4]))
  } else {
    path(context, [site[0], site[3], siteTop[3], siteTop[0]], null, colors.ghost, 0.8, true, [3, 4])
  }
  if (!scene.horizontalOnly) drawCalculatedRange(context, scene, project, lens, palette)
  else scene.sections.forEach((section) => path(context, section.points.map(project),
    colors.hFill, colors.h, 1))
  scene.people.sort((a, b) => (b.x - b.y) - (a.x - a.y)).forEach((person) => drawPerson(context, person, project, scale, colors))
  const inner = scene.innerFrame.map(project)
  if (scene.outerFrame) {
    const outer = scene.outerFrame.map(project)
    drawMarginRing(context, outer, inner, colors.marginFill)
    path(context, outer, null, colors.margin, 1.4)
  }
  path(context, inner, null, colors.target, 1.1)
  dot(context, ground, 1.8, colors.neutral)
  drawCamera(context, scene, project, colors)
  drawReadableAnnotations(context, result, scene, { lens, ground, site, siteTop, project }, width, height, colors, palette)
}

module.exports = { adaptCanvas2dContext, drawPreviewAtSize }
