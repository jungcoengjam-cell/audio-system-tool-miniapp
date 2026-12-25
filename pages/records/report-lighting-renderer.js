const { createStageGeometry, layoutFixturePoint } = require('../common/layout-model')
const {
  renderStageDiagram,
  wrapExportText,
  estimateExportTextWidth,
  getCanvasTheme,
  LAYOUT_GROUP_COLORS,
} = require('../common/report-modules').lighting()

function stageScreenPoint(point, view = {}) {
  const scale = Number.isFinite(view.s) && view.s > 0 ? view.s : 1
  return { x: point.x * scale + (Number(view.x) || 0), y: point.y * scale + (Number(view.y) || 0) }
}

function isGroundPosition(position) {
  return Boolean(position && (position.kind === 'ground' || position.ground === true))
}

function reportLightingPositionKey(position = {}) {
  const numberKey = (value) => Number.isFinite(Number(value)) ? String(Number(value)) : ''
  if (isGroundPosition(position)) {
    return JSON.stringify(['ground', numberKey(position.x), numberKey(position.y)])
  }
  const rodId = String(position.rodId || '')
  if (!rodId) return ''
  if (position.legacyPoint && typeof position.legacyPoint === 'object') {
    return JSON.stringify([
      'rod', rodId, 'legacyPoint', numberKey(position.legacyPoint.x), numberKey(position.legacyPoint.y),
    ])
  }
  return JSON.stringify(['rod', rodId, 't', numberKey(position.t)])
}

function reportLightingLabelCandidates(cluster, geometry, width, height, labelWidth, labelHeight) {
  const point = cluster.point
  const position = cluster.position || {}
  const rod = position.rodId
    ? (geometry.rods || []).find((item) => String(item.id) === String(position.rodId))
    : null
  const pad = 5
  const slots = []
  if (isGroundPosition(position)) {
    ;[
      { dx: 15, dy: 16 }, { dx: -15, dy: 16 }, { dx: 15, dy: -16 }, { dx: -15, dy: -16 },
      { dx: 28, dy: 0 }, { dx: -28, dy: 0 },
      { dx: 26, dy: 28 }, { dx: -26, dy: 28 }, { dx: 26, dy: -28 }, { dx: -26, dy: -28 },
      { dx: 40, dy: 14 }, { dx: -40, dy: 14 }, { dx: 40, dy: -14 }, { dx: -40, dy: -14 },
      { dx: 8, dy: 28 }, { dx: -8, dy: 28 }, { dx: 8, dy: -28 }, { dx: -8, dy: -28 },
      { dx: 8, dy: 40 }, { dx: -8, dy: 40 }, { dx: 8, dy: -40 }, { dx: -8, dy: -40 },
      { dx: 42, dy: 0 }, { dx: -42, dy: 0 },
      { dx: 22, dy: 58 }, { dx: -22, dy: 58 }, { dx: 22, dy: -58 }, { dx: -22, dy: -58 },
    ].forEach((offset) => slots.push({
      x: point.x + offset.dx,
      y: point.y + offset.dy,
      align: offset.dx < 0 ? 'right' : 'left',
      leaderX: offset.dx < 0 ? point.x - 8 : point.x + 8,
      leaderY: point.y + Math.sign(offset.dy || 1) * 7,
    }))
  } else if (rod && Math.abs(rod.x2 - rod.x1) >= Math.abs(rod.y2 - rod.y1)) {
    // For horizontal rods, fill short alternating lanes first. Sorting by the
    // fixture's actual X coordinate keeps every label tied to its physical lamp.
    const laneCount = rod.type === 'front' ? 3 : 8
    for (let lane = 0; lane < laneCount; lane += 1) {
      const frontTowardStage = rod.type === 'front'
        ? (geometry.apronDirection === 'bottom' ? -1 : 1)
        : 0
      const distance = frontTowardStage
        ? 28 + lane * 25
        : 28 + Math.floor(lane / 2) * (labelHeight + 5)
      const above = frontTowardStage ? frontTowardStage < 0 : lane % 2 === 0
      const xOffsets = rod.type === 'front' ? [-14, 0, 14] : [0]
      xOffsets.forEach((dx) => slots.push({
        x: point.x + dx,
        y: above ? point.y - distance : point.y + distance,
        align: 'center',
        leaderX: point.x + Math.sign(dx) * Math.min(7, Math.abs(dx)),
        leaderY: above ? point.y - 9 : point.y + 9,
      }))
    }
  } else {
    for (let lane = 0; lane < 8; lane += 1) {
      const towardStage = rod?.type === 'legacy-side'
        ? rod.side === 'left'
        : rod?.type === 'front'
          ? geometry.apronDirection === 'left'
          : false
      const fixedSide = rod?.type === 'front' || rod?.type === 'legacy-side'
      const distance = 22 + Math.floor(lane / 2) * (labelWidth + 7)
      const right = fixedSide ? towardStage : lane % 2 === 0
      const yOffset = fixedSide ? (lane % 2) * (labelHeight + 3) : (lane % 4 < 2 ? 0 : labelHeight + 3)
      slots.push({
        x: right ? point.x + distance : point.x - distance,
        y: point.y + yOffset,
        align: right ? 'left' : 'right',
        leaderX: right ? point.x + 8 : point.x - 8,
        leaderY: point.y,
      })
    }
  }
  return slots.map((slot) => {
    const left = slot.align === 'right' ? slot.x - labelWidth
      : slot.align === 'center' ? slot.x - labelWidth / 2 : slot.x
    const top = slot.y - labelHeight / 2
    return {
      ...slot,
      left,
      right: left + labelWidth,
      top,
      bottom: top + labelHeight,
      valid: left >= pad && left + labelWidth <= width - pad
        && top >= pad && top + labelHeight <= height - pad,
    }
  })
}

function reportLightingLabelOverlap(a, b) {
  return a.left < b.right + 3 && a.right + 3 > b.left
    && a.top < b.bottom + 3 && a.bottom + 3 > b.top
}

function collectReportLightingClusters(snapshot, geometry, view = { s: 1, x: 0, y: 0 }) {
  const fixtures = Array.isArray(snapshot.fixtures) ? snapshot.fixtures : []
  const positions = snapshot.layout?.positionsById || {}
  const byPosition = new Map()
  fixtures.forEach((fixture) => {
    const id = String(fixture.id || fixture.stableId || '')
    const position = positions[id]
    if (!id || !position) return
    const rod = position.rodId
      ? (geometry.rods || []).find((item) => String(item.id) === String(position.rodId))
      : null
    const worldPoint = isGroundPosition(position)
      ? layoutFixturePoint(geometry, null, position)
      : rod ? layoutFixturePoint(geometry, rod, position) : null
    if (!worldPoint) return
    const point = stageScreenPoint(worldPoint, view)
    const key = reportLightingPositionKey(position)
    const cluster = byPosition.get(key) || { fixtureIds: [], fixtures: [], point, position }
    cluster.fixtureIds.push(id)
    cluster.fixtures.push(fixture)
    byPosition.set(key, cluster)
  })
  let markIndex = 0
  return [...byPosition.values()].map((cluster) => {
    const stableMark = cluster.fixtureIds
      .map((fixtureId) => String(snapshot.positionMarkByFixtureId?.[fixtureId] || ''))
      .find((mark) => /^P\d+$/.test(mark)) || ''
    const positionMark = stableMark || (cluster.fixtureIds.length > 1 ? `P${++markIndex}` : '')
    return {
      ...cluster,
      representative: cluster.fixtures[0],
      label: positionMark || String(cluster.fixtures[0]?.reportLabel || cluster.fixtureIds[0]),
      positionMark,
    }
  })
}

function sortReportLightingClusters(clusters, geometry) {
  const rodOrder = new Map((geometry.rods || []).map((rod, index) => [String(rod.id), index]))
  return clusters.slice().sort((a, b) => {
    const aRod = a.position?.rodId ? rodOrder.get(String(a.position.rodId)) : Number.MAX_SAFE_INTEGER
    const bRod = b.position?.rodId ? rodOrder.get(String(b.position.rodId)) : Number.MAX_SAFE_INTEGER
    if (aRod !== bRod) return aRod - bRod
    const rod = a.position?.rodId
      ? (geometry.rods || []).find((item) => String(item.id) === String(a.position.rodId))
      : null
    if (rod && Math.abs(rod.x2 - rod.x1) >= Math.abs(rod.y2 - rod.y1)) return a.point.x - b.point.x
    if (rod) return a.point.y - b.point.y
    return a.point.y - b.point.y || a.point.x - b.point.x
  })
}

function getReportLightingLabelWidth(label, fontSize) {
  return Math.ceil(estimateExportTextWidth(label, fontSize) + 16)
}

function getReportLightingOverviewMetrics(width, height) {
  const canvasWidth = Number(width) > 0 ? Number(width) : 654
  const canvasHeight = Number(height) > 0 ? Number(height) : 420
  const padding = Math.max(8, Math.min(14, canvasWidth * .02))
  const gap = Math.max(10, Math.min(18, canvasWidth * .025))
  const sidebarWidth = Math.max(166, Math.min(196, canvasWidth * .30))
  const chartWidth = Math.max(280, canvasWidth - (padding * 2) - sidebarWidth - gap)
  return {
    canvasWidth,
    canvasHeight,
    padding,
    gap,
    chartWidth,
    sidebarWidth,
    chartX: padding,
    sidebarX: padding + chartWidth + gap,
    sidebarY: Math.max(28, Math.round(canvasHeight * .075)),
    sidebarHeight: Math.max(220, canvasHeight - Math.round(canvasHeight * .14)),
  }
}

function reportLightingTextRect(text, x, y, fontSize, align = 'left', padding = 3) {
  const measuredWidth = estimateExportTextWidth(text, fontSize) + 4
  const left = align === 'right' ? x - measuredWidth : align === 'center' ? x - measuredWidth / 2 : x
  return {
    left: left - 3,
    right: left + measuredWidth + 3,
    top: y - fontSize * .96 - padding,
    bottom: y + fontSize * .32 + padding,
  }
}

function reportLightingRectsOverlap(a, b, gap = 3) {
  return a.left < b.right + gap && a.right + gap > b.left
    && a.top < b.bottom + gap && a.bottom + gap > b.top
}

function buildReportLightingDecorations(snapshot, geometry, view, plotWidth, height, detailLabels) {
  const decorations = []
  const fixedObstacles = []
  const markers = collectReportLightingClusters(snapshot, geometry, view).map((cluster) => ({
    left: cluster.point.x - 12,
    right: cluster.point.x + 12,
    top: cluster.point.y - 12,
    bottom: cluster.point.y + 12,
  }))
  const addText = (text, candidates, fontSize, color, avoidMarkers = true) => {
    const choices = candidates.map((candidate) => ({
      ...candidate,
      rect: reportLightingTextRect(text, candidate.x, candidate.y, fontSize, candidate.align, candidate.padding),
    }))
    const score = ({ rect, labelGap }) => {
      if (detailLabels && avoidMarkers && (rect.left < 0 || rect.right > plotWidth || rect.top < 0 || rect.bottom > height)) return Infinity
      return fixedObstacles.filter(other => reportLightingRectsOverlap(rect, other)).length
        + (avoidMarkers ? markers.filter(other => reportLightingRectsOverlap(rect, other)).length : 0)
        + (detailLabels && avoidMarkers ? detailLabels.filter(label => reportLightingRectsOverlap(label, rect, labelGap)).length : 0)
    }
    const selected = choices.find(choice => score(choice) === 0)
      || ((!detailLabels || !snapshot.detailIndex) && choices.sort((a, b) => score(a) - score(b))[0])
    if (!selected) return null
    const item = { text, x: selected.x, y: selected.y, align: selected.align || 'left', fontSize, color }
    decorations.push(item)
    fixedObstacles.push(selected.rect)
    return item
  }

  const headingY = detailLabels && geometry.apronDirection === 'top' ? 18 : 36
  addText(`舞台俯视图 · ${geometry.apronLabel.text}朝观众区`, [{ x: 0, y: headingY, align: 'left' }], 13, '#283a56', false)

  const stage = geometry.stage
  const scale = Number.isFinite(view.s) && view.s > 0 ? view.s : 1
  const origin = stageScreenPoint({ x: stage.left, y: stage.top }, view)
  const stageWidth = stage.width * scale
  const widthLabelPoint = stageScreenPoint({ x: 0, y: stage.top - 35 }, view)
  const widthLabelY = Math.max(16, Math.min(height - 16, widthLabelPoint.y))
  fixedObstacles.push(reportLightingTextRect(`${geometry.widthMeters} m`,
    origin.x + stageWidth / 2, widthLabelY, 16, 'center'))
  const depthLabelX = Math.max(28, Math.min(plotWidth - 12,
    stageScreenPoint({ x: stage.left - 36, y: stage.top + stage.height / 2 }, view).x))
  const depthLabelPoint = stageScreenPoint({ x: stage.left - 36, y: stage.top + stage.height / 2 }, view)
  const depthTextX = detailLabels && geometry.apronDirection === 'left'
    ? origin.x - 28 * scale + estimateExportTextWidth(`${geometry.depthMeters} m`, 16) / 2
    : Math.max(depthLabelX, depthLabelPoint.x)
  fixedObstacles.push(reportLightingTextRect(`${geometry.depthMeters} m`,
    depthTextX, depthLabelPoint.y, 16, 'right'))

  const frontRods = (geometry.rods || []).filter((rod) => rod.type === 'front')
  frontRods.forEach((rod) => {
    const horizontal = Math.abs(rod.x2 - rod.x1) >= Math.abs(rod.y2 - rod.y1)
    const { x: startX, y: startY } = stageScreenPoint({ x: rod.x1, y: rod.y1 }, detailLabels ? view : {})
    if (horizontal) {
      const labelX = Math.max(8, startX - 4)
      const labelName = addText(rod.label, [{ x: labelX, y: startY - 38, align: 'right' }], 10, '#7b35df')
      const labelDistance = addText(`${rod.distance} m`, [{ x: labelX, y: startY - 20, align: 'right' }], 9, '#7b35df')
      if (labelName && labelDistance) {
        decorations.push({
          type: 'leader', color: '#8a2bff',
          x1: startX, y1: startY - 1, x2: startX, y2: startY - 12,
          x3: labelX, y3: startY - 12,
        })
      }
      return
    }
    const align = geometry.apronDirection === 'left' ? 'right' : 'left'
    const x = geometry.apronDirection === 'left' ? startX - 4 : startX + 4
    addText(rod.label, [{ x, y: startY + 16, align }], 10, '#7b35df')
    addText(`${rod.distance} m`, [{ x, y: startY + 29, align }], 9, '#7b35df')
  })

  const rodCounts = snapshot.rodFixtureCounts || {}
  ;(geometry.rods || []).filter((rod) => rod.type !== 'front' && rod.type !== 'legacy-side').forEach((rod) => {
    const count = Math.max(0, Number(rodCounts[String(rod.id)]) || 0)
    const horizontal = Math.abs(rod.x2 - rod.x1) >= Math.abs(rod.y2 - rod.y1)
    const point = stageScreenPoint({ x: horizontal ? rod.x1 + 8 : rod.x1 + 10,
      y: horizontal ? rod.y1 - 9 : rod.y1 + 13 }, view)
    const candidates = [point]
    if (detailLabels) {
      const start = stageScreenPoint({ x: rod.x1, y: rod.y1 }, view)
      if (horizontal) {
        candidates.unshift({ x: start.x + 8, y: start.y - 16 }, { x: start.x + 8, y: start.y + 26 })
      } else {
        candidates.unshift(...['center', 'left', 'right'].map(align => ({ x: start.x, y: start.y - 10, align })),
          { x: start.x, y: start.y - 50, align: 'center' })
      }
    }
    addText(`${rod.label} · ${count} 台`, candidates, 10, '#6f8095')
  })

  const apronCandidates = geometry.apronDirection === 'bottom'
    ? [
      { x: stage.left + 12, y: stage.top + stage.height - 17, align: 'left' },
      ...[.25, .5, .75].map((ratio) => ({ x: stage.left + stage.width * ratio, y: stage.top + stage.height - 17, align: 'center' })),
    ]
    : geometry.apronDirection === 'top'
      ? [.25, .5, .75].map((ratio) => ({ x: stage.left + stage.width * ratio, y: stage.top + 25, align: 'center' }))
      : geometry.apronDirection === 'left'
        ? [.25, .5, .75].map((ratio) => ({ x: stage.left + 24, y: stage.top + stage.height * ratio, align: 'left' }))
        : [.25, .5, .75].map((ratio) => ({ x: stage.left + stage.width - 24, y: stage.top + stage.height * ratio, align: 'right' }))
  const apronLabels = detailLabels
    ? apronCandidates.map(p => ({ ...stageScreenPoint(p, view), align: p.align })) : apronCandidates
  if (detailLabels && (geometry.apronDirection === 'left' || geometry.apronDirection === 'right')) {
    apronLabels.unshift({ ...apronLabels[1], y: apronLabels[1].y + 3.5, padding: 0, labelGap: 2 })
  }
  addText('台口', apronLabels, 11, '#3f6f9e')

  const audience = stageScreenPoint(geometry.audience, view)
  if (detailLabels && !snapshot.detailIndex) audience.x = Math.max(28, Math.min(plotWidth - 28, audience.x))
  addText('观众区', [
    { x: audience.x, y: audience.y, align: 'center' },
    { x: audience.x - 72, y: audience.y + 15, align: 'center' },
    { x: audience.x + 72, y: audience.y + 15, align: 'center' },
    { x: audience.x, y: audience.y + 20, align: 'center' },
  ], 14, '#718095')
  return { decorations, fixedObstacles }
}

function planReportLightingOverview(snapshot = {}, options = {}) {
  const width = Number(options.width) > 0 ? Number(options.width) : 654
  const height = Number(options.height) > 0 ? Number(options.height) : 420
  const view = options.view || snapshot.view || { s: 1, x: 0, y: 0 }
  const plotWidth = Number(options.plotWidth) > 0 ? Number(options.plotWidth) : width
  const geometry = options.geometry || createStageGeometry(snapshot.layout || {}, plotWidth, height)
  const decorationLayout = buildReportLightingDecorations(snapshot, geometry, view, plotWidth, height)
  const clusters = sortReportLightingClusters(
    collectReportLightingClusters(snapshot, geometry, view), geometry,
  )
  const occupied = decorationLayout.fixedObstacles.slice()
  const placements = []
  const missingClusters = []
  const markerRects = clusters.map((cluster) => ({
    id: cluster.fixtureIds.join('|'),
    left: cluster.point.x - 11,
    right: cluster.point.x + 11,
    top: cluster.point.y - 11,
    bottom: cluster.point.y + 11,
  }))
  clusters.forEach((cluster) => {
    const fontSize = 12
    const labelWidth = getReportLightingLabelWidth(cluster.label, fontSize)
    const labelHeight = 20
    const candidates = reportLightingLabelCandidates(cluster, geometry, plotWidth, height, labelWidth, labelHeight)
    const ownId = cluster.fixtureIds.join('|')
    const selected = candidates.find((candidate) => candidate.valid
      && !occupied.some((other) => reportLightingLabelOverlap(candidate, other))
      && !markerRects.some((marker) => marker.id !== ownId && reportLightingLabelOverlap(candidate, marker)))
    if (!selected) {
      missingClusters.push(cluster)
      return
    }
    const placement = { ...selected, cluster, labelWidth, labelHeight }
    occupied.push(placement)
    placements.push(placement)
  })
  return { width, height, plotWidth, view, geometry, clusters, placements, missingClusters,
    decorations: decorationLayout.decorations, fixedObstacles: decorationLayout.fixedObstacles }
}

function reportOverviewText(ctx, text, x, y, width, fontSize, color) {
  const lines = []
  for (const segment of text.split(' · ')) {
    const joined = lines.length ? lines[lines.length - 1] + ' · ' + segment : ''
    if (joined && estimateExportTextWidth(joined, fontSize) <= width) lines[lines.length - 1] = joined
    else lines.push(...wrapExportText(segment, width, fontSize))
  }
  lines.splice(3)
  ctx.setFillStyle(color)
  ctx.setFontSize(fontSize)
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * (fontSize + 3)))
  return lines.length * (fontSize + 3)
}

function drawReportLightingOverviewSidebar(ctx, snapshot, metrics) {
  const x = metrics.sidebarX
  const y = metrics.sidebarY
  const width = metrics.sidebarWidth
  const height = metrics.sidebarHeight
  const innerX = x + 12
  const innerWidth = width - 24
  const boxY = y + height - 62
  ctx.setFillStyle('#fbfcfe')
  ctx.fillRect(x, y, width, height)
  ctx.setStrokeStyle('#d7deea')
  ctx.setLineWidth(1)
  ctx.strokeRect(x, y, width, height)
  ctx.setFillStyle('#283a56')
  ctx.setFontSize(16)
  ctx.fillText('布置概况', innerX, y + 23)
  ctx.beginPath()
  ctx.setStrokeStyle('#d7deea')
  ctx.moveTo(innerX, y + 34)
  ctx.lineTo(x + width - 12, y + 34)
  ctx.stroke()

  const total = Math.max(0, Number(snapshot.totalCount) || 0)
  const placed = Math.max(0, Number(snapshot.placedCount) || 0)
  const unplaced = Math.max(0, Number(snapshot.unplacedCount) || 0)
  ctx.setFillStyle('#17243b')
  ctx.setFontSize(28)
  ctx.fillText(`${total} 台`, innerX, y + 82)
  let cursorY = y + 104
  const groupBottom = y + 218
  const placedRows = Array.isArray(snapshot.placedSummaryRows) ? snapshot.placedSummaryRows : []
  let rowsDrawn = 0
  for (const row of placedRows) {
    if (rowsDrawn >= 2 || cursorY + 42 > groupBottom) break
    ctx.setFillStyle('#0066b3')
    ctx.setFontSize(13)
    ctx.fillText(`${row.count} 台 · ${row.rodLabel}`, innerX, cursorY + 12)
    cursorY += 18
    const detailText = `${row.numberText} · ${row.model} · ${row.addressText}`
    const detailHeight = reportOverviewText(ctx, detailText, innerX, cursorY + 10,
      innerWidth, 10, '#52647d')
    cursorY += detailHeight + 6
    rowsDrawn += 1
  }
  const remainingRows = Math.max(0, placedRows.length - rowsDrawn)
  if (remainingRows && cursorY + 14 < groupBottom) {
    ctx.setFillStyle('#6b7280')
    ctx.setFontSize(9)
    ctx.fillText(`另有 ${remainingRows} 个位置组，详见地址索引`, innerX, cursorY + 12)
    cursorY += 14
  }
  const emptyNames = Array.isArray(snapshot.emptyRodNames) ? snapshot.emptyRodNames : []
  const emptyY = Math.max(groupBottom + 5, Math.min(y + height - 106, cursorY + 8))
  ctx.setFillStyle('#52647d')
  ctx.setFontSize(11)
  const emptyTitle = emptyNames.length ? `${emptyNames.length} 根灯杆无灯` : '灯杆均有布置'
  ctx.fillText(emptyTitle, innerX, emptyY + 12)
  const emptyText = emptyNames.length ? `${emptyNames.join(' / ')}：0 台` : '已布置灯具均见总图'
  const emptyLines = wrapExportText(emptyText, innerWidth, 10)
  ctx.setFillStyle('#6b7280')
  ctx.setFontSize(10)
  if (emptyLines.length <= 2) {
    emptyLines.forEach((line, index) => ctx.fillText(line, innerX, emptyY + 28 + index * 13))
  } else {
    ctx.fillText(`${emptyNames.length} 根空杆，具体杆名见总图`, innerX, emptyY + 28)
  }

  ctx.setFillStyle('#fff4e5')
  ctx.fillRect(innerX, boxY, innerWidth, 48)
  ctx.setStrokeStyle('#f1d09a')
  ctx.strokeRect(innerX, boxY, innerWidth, 48)
  ctx.setFillStyle('#9a5b00')
  ctx.setFontSize(14)
  ctx.fillText(`未布置 ${unplaced} 台`, innerX + 8, boxY + 19)
  ctx.setFillStyle('#745a37')
  ctx.setFontSize(10)
  const unplacedText = String(snapshot.unplacedNumberText || '')
  const rangeFits = unplaced > 1 && estimateExportTextWidth(unplacedText, 10) <= innerWidth - 16
  ctx.fillText(rangeFits ? unplacedText : '编号见地址索引', innerX + 8, boxY + 40)
  if (!placed && !unplaced) {
    ctx.setFillStyle('#6b7280')
    ctx.setFontSize(11)
    ctx.fillText('此方案暂无灯具', innerX, y + 112)
  }
}

/** Draws a full stage overview for a project report, with all placed lamps on one view. */
function renderReportLightingOverview(ctx, snapshot = {}, options = {}) {
  const width = Number(options.width) > 0 ? Number(options.width) : 654
  const height = Number(options.height) > 0 ? Number(options.height) : 420
  const x = Number(options.x) || 0
  const y = Number(options.y) || 0
  const layout = snapshot.layout || {}
  const metrics = getReportLightingOverviewMetrics(width, height)
  const plotWidth = metrics.chartWidth
  const geometry = createStageGeometry(layout, plotWidth, height)
  const view = options.view || snapshot.view || { s: 1, x: 0, y: 0 }
  const plan = planReportLightingOverview(snapshot, { width, height, plotWidth, geometry, view })
  // Project decoration anchors after pagination so the indexed lamp labels stay fixed.
  const decorationLayout = buildReportLightingDecorations(snapshot, geometry, view, plotWidth, height, plan.placements)
  const clusters = plan.clusters
  const representatives = clusters.map((cluster) => ({
    ...cluster.representative,
    reportLabel: '',
  }))
  const positionsById = Object.fromEntries(clusters.map((cluster) => [
    String(cluster.representative.id || cluster.representative.stableId), cluster.position,
  ]))
  const drawSnapshot = {
    layout: { ...layout, positionsById },
    fixtures: representatives,
    geometry,
    theme: { ...getCanvasTheme('light'), text: '#34445a' },
  }
  ctx.save()
  try {
    ctx.translate(x, y)
    ctx.setFillStyle('#ffffff')
    ctx.fillRect(0, 0, width, height)
    ctx.save()
    try {
      ctx.translate(metrics.chartX, 0)
      ctx.beginPath()
      ctx.rect(0, 0, plotWidth, height)
      ctx.clip()
      renderStageDiagram(ctx, drawSnapshot, {
        view,
        background: '#ffffff',
        backgroundWidth: plotWidth,
        backgroundHeight: height,
        emptyRodDash: [5, 4],
        hideGrid: true,
        hideApronLabel: true,
        hideFrontDistance: true,
        hideAudienceLabel: true,
        hideRodLabels: true,
        reportLabels: true,
        reportObstacles: [...decorationLayout.fixedObstacles, ...plan.placements],
        exportMode: true,
      })
      decorationLayout.decorations.forEach((item) => {
        if (item.type === 'leader') {
          ctx.beginPath()
          ctx.setStrokeStyle(item.color)
          ctx.setLineWidth(1)
          ctx.moveTo(item.x1, item.y1)
          ctx.lineTo(item.x2, item.y2)
          if (Number.isFinite(item.x3) && Number.isFinite(item.y3)) ctx.lineTo(item.x3, item.y3)
          ctx.stroke()
          return
        }
        ctx.setFillStyle(item.color)
        ctx.setFontSize(item.fontSize)
        ctx.setTextAlign(item.align)
        ctx.fillText(item.text, item.x, item.y)
      })

      plan.placements.forEach((placement) => {
        ctx.beginPath()
        ctx.setStrokeStyle('#7b8798')
        ctx.setLineWidth(1)
        ctx.moveTo(placement.leaderX, placement.leaderY)
        if (placement.align === 'center') {
          ctx.lineTo(placement.x, placement.top + (placement.labelHeight / 2))
        } else {
          ctx.lineTo(placement.align === 'right' ? placement.right : placement.left,
            placement.top + (placement.labelHeight / 2))
        }
        ctx.stroke()
      })
      plan.placements.forEach((placement) => {
        const { cluster } = placement
        const groupColor = LAYOUT_GROUP_COLORS[Math.max(0, Number(cluster.representative.groupIndex) || 0) % LAYOUT_GROUP_COLORS.length]
        ctx.setFillStyle('#ffffff')
        ctx.fillRect(placement.left, placement.top, placement.labelWidth, placement.labelHeight)
        ctx.setStrokeStyle(groupColor)
        ctx.setLineWidth(1)
        ctx.strokeRect(placement.left, placement.top, placement.labelWidth, placement.labelHeight)
        ctx.setFillStyle(groupColor)
        ctx.setFontSize(12)
        ctx.setTextAlign('center')
        ctx.fillText(cluster.label, placement.left + placement.labelWidth / 2,
          placement.top + (placement.labelHeight / 2) + 4)
      })
    } finally {
      ctx.restore()
    }
    drawReportLightingOverviewSidebar(ctx, snapshot, metrics)
    ctx.setTextAlign('left')
  } finally {
    ctx.restore()
  }
  return {
    width,
    height,
    plotWidth,
    unrenderedFixtureIds: plan.missingClusters.flatMap((cluster) => cluster.fixtureIds),
  }
}


module.exports = {
  renderReportLightingOverview,
  planReportLightingOverview,
  getReportLightingOverviewMetrics,
  getReportLightingPositionKey: reportLightingPositionKey,
}
