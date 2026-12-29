'use strict'

const DEGREE = Math.PI / 180
const RAD_TO_DEGREE = 180 / Math.PI
const BAR_HEIGHT = 96
const HEIGHT_SECTION = 94
const HEIGHT_TRACK_TOP = 14
const HEIGHT_TRACK_BOTTOM = 82
const MAP_HANDLE_SIZE = 13
const DIAL_HANDLE_SIZE = 9
const CABINET_OUTLINE = [[-10, -6], [-7, -10], [6, -11.5], [10, -7.5], [10, 7.5], [6, 11.5], [-7, 10], [-10, 6]]

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value))
}

function drawSpeakerCabinet(context, x, y, angleRad, id, selected, on, accent) {
  const cosine = Math.cos(angleRad)
  const sine = Math.sin(angleRad)
  const point = (forward, side) => [x + forward * cosine - side * sine, y + forward * sine + side * cosine]

  context.globalAlpha = on ? 1 : 0.56
  context.beginPath()
  const first = point(CABINET_OUTLINE[0][0], CABINET_OUTLINE[0][1])
  context.moveTo(first[0], first[1])
  for (let index = 1; index <= CABINET_OUTLINE.length; index += 1) {
    const vertex = CABINET_OUTLINE[index % CABINET_OUTLINE.length]
    const next = point(vertex[0], vertex[1])
    context.lineTo(next[0], next[1])
  }
  context.fillStyle = on ? '#252b32' : '#555b62'
  context.strokeStyle = selected ? accent : on ? '#a1aab4' : '#737a82'
  context.lineWidth = selected ? 1.8 : 1.25
  context.fill()
  context.stroke()

  context.strokeStyle = selected ? accent : on ? '#d8e0e7' : '#a6adb4'
  context.lineWidth = 1.1
  context.beginPath()
  let grille = point(-4, -7)
  context.moveTo(grille[0], grille[1])
  grille = point(7, -7)
  context.lineTo(grille[0], grille[1])
  grille = point(7, 7)
  context.lineTo(grille[0], grille[1])
  grille = point(-4, 7)
  context.lineTo(grille[0], grille[1])
  context.stroke()

  context.fillStyle = '#ffffff'
  context.font = `700 ${String(id).length === 1 ? 10 : 9}px sans-serif`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.fillText(String(id), x, y + 0.4)
  context.globalAlpha = 1
}

function createControls(canvas, cssWidth, cssHeight, dpr) {
  const width = cssWidth
  const height = cssHeight
  const ratio = Math.min(dpr || 1, 2)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round((height + BAR_HEIGHT) * ratio)
  const context = canvas.getContext('2d')
  context.setTransform(ratio, 0, 0, ratio, 0, 0)

  let currentScene = null
  let currentLayout = null
  let mapPositions = []
  let selectedSpeaker = null
  let selectedPosition = null
  let lastAngleBar = null
  let measuredSeatTag = ''
  let measuredSeatLevelWidth = 0
  let measuredSeatCoordinatesWidth = 0

  function mapX(x) {
    return currentLayout.left + x / currentLayout.length * currentLayout.mapWidth
  }

  function mapY(y) {
    return currentLayout.top + (currentLayout.sceneWidth / 2 - y) / currentLayout.sceneWidth * currentLayout.mapHeight
  }

  function pointInScene(x, y) {
    return {
      x: Number(clamp((x - currentLayout.left) / currentLayout.mapWidth * currentLayout.length, 0, currentLayout.length).toFixed(1)),
      y: Number(clamp(currentLayout.sceneWidth / 2 - (y - currentLayout.top) / currentLayout.mapHeight * currentLayout.sceneWidth,
        -currentLayout.sceneWidth / 2, currentLayout.sceneWidth / 2).toFixed(1)),
    }
  }

  function minimumHeight(scene) {
    return Math.max(22, Math.round(scene.ear * 10) + 1) / 10
  }

  function heightTrackY(value, minimum) {
    const progress = clamp((value - minimum) / (7 - minimum), 0, 1)
    return height + HEIGHT_TRACK_BOTTOM - progress * (HEIGHT_TRACK_BOTTOM - HEIGHT_TRACK_TOP)
  }

  function avoidCircle(radius, centerX, centerY, unitX, unitY, obstacleX, obstacleY, clearance) {
    const dx = obstacleX - centerX
    const dy = obstacleY - centerY
    if ((centerX + unitX * radius - obstacleX) ** 2 + (centerY + unitY * radius - obstacleY) ** 2 >= clearance ** 2) return radius
    const along = dx * unitX + dy * unitY
    const across = Math.max(0, dx * dx + dy * dy - along * along)
    return Math.min(radius, along - Math.sqrt(Math.max(0, clearance ** 2 - across)) - 2)
  }

  function yawHandle(speaker, positions) {
    const centerX = mapX(speaker.x)
    const centerY = mapY(speaker.y)
    const angle = -speaker.yaw * DEGREE
    const unitX = Math.cos(angle)
    const unitY = Math.sin(angle)
    let radius = 62
    if (unitX > 0) radius = Math.min(radius, (width - MAP_HANDLE_SIZE - centerX) / unitX)
    else if (unitX < 0) radius = Math.min(radius, (MAP_HANDLE_SIZE - centerX) / unitX)
    if (unitY > 0) radius = Math.min(radius, (height - MAP_HANDLE_SIZE - 2 - centerY) / unitY)
    else if (unitY < 0) radius = Math.min(radius, (MAP_HANDLE_SIZE - centerY) / unitY)

    for (const position of positions) {
      if (position.id === speaker.id) continue
      radius = avoidCircle(radius, centerX, centerY, unitX, unitY, position.x, position.y, MAP_HANDLE_SIZE + 12)
    }
    const seatX = mapX(currentScene.seatX)
    const seatY = mapY(currentScene.seatY)
    radius = avoidCircle(radius, centerX, centerY, unitX, unitY, seatX, seatY, MAP_HANDLE_SIZE + 14)
    if (radius < MAP_HANDLE_SIZE + 9) return null
    return { x: centerX + unitX * radius, y: centerY + unitY * radius, radius }
  }

  function drawArrow(startX, startY, endX, endY, color, lineWidth, headSize) {
    const angle = Math.atan2(endY - startY, endX - startX)
    context.strokeStyle = color
    context.lineWidth = lineWidth
    context.beginPath()
    context.moveTo(startX, startY)
    context.lineTo(endX, endY)
    context.moveTo(endX, endY)
    context.lineTo(endX - headSize * Math.cos(angle - 0.6), endY - headSize * Math.sin(angle - 0.6))
    context.moveTo(endX, endY)
    context.lineTo(endX - headSize * Math.cos(angle + 0.6), endY - headSize * Math.sin(angle + 0.6))
    context.stroke()
  }

  function drawSeat(scene, theme, readout, activeMode) {
    const movingSpeaker = activeMode === 'move' ? selectedSpeaker : null
    const showCoordinates = Boolean(movingSpeaker) || activeMode === 'seat'
    const x = mapX(scene.seatX)
    const y = mapY(scene.seatY)
    context.fillStyle = theme.surface
    context.strokeStyle = theme.seat
    context.lineWidth = 2
    context.beginPath()
    context.arc(x, y, 8, 0, Math.PI * 2)
    context.fill()
    context.stroke()
    context.strokeStyle = theme.seat
    context.lineWidth = 1.6
    context.beginPath()
    context.moveTo(x - 12, y)
    context.lineTo(x + 12, y)
    context.moveTo(x, y - 12)
    context.lineTo(x, y + 12)
    context.stroke()
    context.beginPath()
    context.arc(x, y, 6, 0, Math.PI * 2)
    context.stroke()
    context.beginPath()
    context.arc(x, y, 2, 0, Math.PI * 2)
    context.fillStyle = theme.seat
    context.fill()

    let levelLabel
    if (movingSpeaker) {
      levelLabel = `音箱 #${movingSpeaker.id}`
    } else {
      let differenceLabel = ''
      const difference = readout && readout.targetDifference
      if (activeMode === 'seat' && Number.isFinite(difference)) {
        if (difference >= 0) differenceLabel = difference < 0.05 ? '达到目标' : `高 ${difference.toFixed(1)}`
        else differenceLabel = difference > -0.1 ? '低 <0.1' : `低 ${Math.abs(difference).toFixed(1)}`
      }
      const total = readout ? readout.total : '—'
      levelLabel = `听音点 ${total} dB${differenceLabel ? `  ${differenceLabel}` : ''}`
    }
    let coordinatesLabel = ''
    if (showCoordinates) {
      const coordinateX = movingSpeaker ? movingSpeaker.x : scene.seatX
      const coordinateY = movingSpeaker ? movingSpeaker.y : scene.seatY
      const yLabel = coordinateY >= 0 ? `+${coordinateY.toFixed(1)}` : `−${Math.abs(coordinateY).toFixed(1)}`
      coordinatesLabel = `x ${coordinateX.toFixed(1)} m · y ${yLabel} m`
    }
    const tagKey = `${levelLabel}\n${coordinatesLabel}`
    if (tagKey !== measuredSeatTag) {
      measuredSeatTag = tagKey
      context.font = '600 11px sans-serif'
      measuredSeatLevelWidth = context.measureText(levelLabel).width
      measuredSeatCoordinatesWidth = 0
      if (showCoordinates) {
        context.font = '10px sans-serif'
        measuredSeatCoordinatesWidth = context.measureText(coordinatesLabel).width
      }
    }
    const labelHeight = showCoordinates ? 36 : 22
    const labelWidth = Math.max(measuredSeatLevelWidth, measuredSeatCoordinatesWidth) + 14
    const anchorX = movingSpeaker ? mapX(movingSpeaker.x) : x
    const anchorY = movingSpeaker ? mapY(movingSpeaker.y) : y
    const gap = showCoordinates ? 30 : 16
    const centerLeft = clamp(anchorX - labelWidth / 2, 4, width - labelWidth - 4)
    const mapTop = currentLayout.top + 4
    const mapBottom = currentLayout.bottom - labelHeight - 4
    const mapHasRoom = mapBottom >= mapTop
    const topMinimum = mapHasRoom ? mapTop : 4
    const topMaximum = mapHasRoom ? mapBottom : height - labelHeight - 4
    const sideTop = clamp(anchorY - labelHeight / 2, topMinimum, topMaximum)
    const candidates = [
      { left: centerLeft, top: anchorY - labelHeight - gap },
      { left: centerLeft, top: anchorY + gap },
      { left: anchorX - labelWidth - gap, top: sideTop },
      { left: anchorX + gap, top: sideTop },
    ]
    let labelTop = null
    let labelLeft = centerLeft
    for (const candidate of candidates) {
      const candidateRight = candidate.left + labelWidth
      if (candidate.left < 4 || candidateRight > width - 4
        || candidate.top < 4 || candidate.top + labelHeight > height - 4) continue
      if (mapHasRoom) {
        if (candidate.top < mapTop || candidate.top > mapBottom) continue
      } else if (candidate.top < currentLayout.top + 4
        && candidate.top + labelHeight > currentLayout.top - 24) {
        continue
      }
      if (movingSpeaker && candidate.left < x + 14 && candidateRight > x - 14
        && candidate.top < y + 14 && candidate.top + labelHeight > y - 14) continue
      let blocked = false
      for (const position of mapPositions) {
        if (candidate.left < position.x + 14 && candidateRight > position.x - 14
          && candidate.top < position.y + 14 && candidate.top + labelHeight > position.y - 14) {
          blocked = true
          break
        }
        if (position.handleX !== null && position.handleX !== undefined
          && candidate.left < position.handleX + MAP_HANDLE_SIZE + 3
          && candidateRight > position.handleX - MAP_HANDLE_SIZE - 3
          && candidate.top < position.handleY + MAP_HANDLE_SIZE + 3
          && candidate.top + labelHeight > position.handleY - MAP_HANDLE_SIZE - 3) {
          blocked = true
          break
        }
      }
      if (!blocked) {
        labelLeft = candidate.left
        labelTop = candidate.top
        break
      }
    }
    if (labelTop === null) {
      const preferBelow = anchorY < currentLayout.top + currentLayout.mapHeight / 2
      const fallback = candidates[preferBelow ? 1 : 0]
      labelLeft = centerLeft
      labelTop = clamp(fallback.top, topMinimum, topMaximum)
    }

    const radius = Math.min(5, labelWidth / 2, labelHeight / 2)
    context.globalAlpha = 0.95
    context.fillStyle = theme.surface
    context.strokeStyle = theme.divider
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(labelLeft + radius, labelTop)
    context.lineTo(labelLeft + labelWidth - radius, labelTop)
    context.arc(labelLeft + labelWidth - radius, labelTop + radius, radius, -Math.PI / 2, 0)
    context.lineTo(labelLeft + labelWidth, labelTop + labelHeight - radius)
    context.arc(labelLeft + labelWidth - radius, labelTop + labelHeight - radius, radius, 0, Math.PI / 2)
    context.lineTo(labelLeft + radius, labelTop + labelHeight)
    context.arc(labelLeft + radius, labelTop + labelHeight - radius, radius, Math.PI / 2, Math.PI)
    context.lineTo(labelLeft, labelTop + radius)
    context.arc(labelLeft + radius, labelTop + radius, radius, Math.PI, Math.PI * 1.5)
    context.closePath()
    context.fill()
    context.stroke()
    context.globalAlpha = 1
    context.fillStyle = theme.text
    context.font = '600 11px sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'top'
    context.fillText(levelLabel, labelLeft + labelWidth / 2, labelTop + 5)
    if (showCoordinates) {
      context.fillStyle = theme.secondary
      context.font = '10px sans-serif'
      context.fillText(coordinatesLabel, labelLeft + labelWidth / 2, labelTop + 22)
    }
  }

  function drawMapYawHandle(speaker, theme, positions) {
    const centerX = mapX(speaker.x)
    const centerY = mapY(speaker.y)
    const angle = -speaker.yaw * DEGREE
    const unitX = Math.cos(angle)
    const unitY = Math.sin(angle)
    const handle = yawHandle(speaker, positions)
    let endRadius = handle ? handle.radius - MAP_HANDLE_SIZE - 2 : 28
    if (!handle && unitY > 0) endRadius = Math.max(0, Math.min(endRadius, (height - 9 - centerY) / unitY))
    const startRadius = Math.min(9, endRadius / 3)
    if (endRadius > 0) {
      drawArrow(centerX + unitX * startRadius, centerY + unitY * startRadius,
        centerX + unitX * endRadius, centerY + unitY * endRadius, theme.seat, 2,
        handle ? 8 : Math.min(8, endRadius / 2))
    }
    if (!handle) return null
    context.fillStyle = theme.surface
    context.strokeStyle = theme.seat
    context.lineWidth = 2.5
    context.beginPath()
    context.arc(handle.x, handle.y, MAP_HANDLE_SIZE, 0, Math.PI * 2)
    context.fill()
    context.stroke()
    context.fillStyle = theme.seat
    context.beginPath()
    context.arc(handle.x, handle.y, 9, 0, Math.PI * 2)
    context.fill()
    context.fillStyle = theme.surface
    context.beginPath()
    context.arc(handle.x, handle.y, 2.2, 0, Math.PI * 2)
    context.fill()
    return handle
  }

  function drawArcArrow(cx, cy, radius, angle, theme) {
    const endX = cx + Math.cos(angle) * radius
    const endY = cy + Math.sin(angle) * radius
    const tangent = angle + Math.PI / 2
    context.strokeStyle = theme.secondary
    context.lineWidth = 1.1
    context.beginPath()
    context.moveTo(endX, endY)
    context.lineTo(endX - Math.cos(tangent - 0.55) * 6, endY - Math.sin(tangent - 0.55) * 6)
    context.moveTo(endX, endY)
    context.lineTo(endX - Math.cos(tangent + 0.55) * 6, endY - Math.sin(tangent + 0.55) * 6)
    context.stroke()
  }

  function drawDial(cx, cy, radius, value, kind, theme, enabled, active = false) {
    const alpha = enabled ? 1 : 0.44
    context.globalAlpha = alpha
    context.strokeStyle = active ? theme.seat : theme.track
    context.lineWidth = active ? 4 : 3
    context.beginPath()
    if (kind === 'yaw') context.arc(cx, cy, radius, 0, Math.PI * 2)
    else context.arc(cx, cy, radius, 0, 55 * DEGREE)
    context.stroke()
    let handleX
    let handleY
    if (kind === 'yaw') {
      const angle = value * DEGREE
      handleX = cx + Math.cos(angle) * radius
      handleY = cy - Math.sin(angle) * radius
      context.strokeStyle = theme.seat
      context.lineWidth = 2
      context.beginPath()
      context.moveTo(cx, cy)
      context.lineTo(handleX, handleY)
      context.stroke()
    } else {
      const angle = clamp(value, 0, 55) * DEGREE
      handleX = cx + Math.cos(angle) * radius
      handleY = cy + Math.sin(angle) * radius
      context.strokeStyle = theme.secondary
      context.lineWidth = 1.1
      context.beginPath()
      context.moveTo(cx - 4, cy)
      context.lineTo(cx + radius + 3, cy)
      context.stroke()
      context.strokeStyle = theme.seat
      context.lineWidth = 2
      context.beginPath()
      context.moveTo(cx, cy)
      context.lineTo(handleX, handleY)
      context.stroke()
      drawArcArrow(cx, cy, radius, 55 * DEGREE, theme)
    }
    context.fillStyle = theme.surface
    context.strokeStyle = theme.seat
    context.lineWidth = 2
    context.beginPath()
    context.arc(handleX, handleY, DIAL_HANDLE_SIZE, 0, Math.PI * 2)
    context.fill()
    context.stroke()
    context.fillStyle = theme.seat
    context.beginPath()
    context.arc(handleX, handleY, 7, 0, Math.PI * 2)
    context.fill()
    context.globalAlpha = 1
  }

  function drawHeightControl(scene, theme, selected, activeMode) {
    const top = height
    const trackX = width - 24
    const trackTop = top + HEIGHT_TRACK_TOP
    const trackBottom = top + HEIGHT_TRACK_BOTTOM
    const minHeight = minimumHeight(scene)
    const current = selected ? clamp(selected.height, minHeight, 7) : (minHeight + 7) / 2
    const thumbY = heightTrackY(current, minHeight)
    const active = activeMode === 'height'
    const infoX = width - 68

    context.fillStyle = theme.text
    context.font = '600 10px sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText('高度', infoX, top + 34)
    context.font = '600 12px sans-serif'
    context.fillStyle = selected ? theme.seat : theme.secondary
    context.fillText(selected ? current.toFixed(1) + ' m' : '— m', infoX, top + 55)
    context.globalAlpha = selected ? 1 : 0.44
    context.strokeStyle = active ? theme.seat : theme.track
    context.lineWidth = active ? 6 : 5
    context.lineCap = 'round'
    context.beginPath()
    context.moveTo(trackX, trackTop)
    context.lineTo(trackX, trackBottom)
    context.stroke()
    context.lineCap = 'butt'
    context.strokeStyle = theme.secondary
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(trackX - 4, trackTop)
    context.lineTo(trackX + 4, trackTop)
    context.moveTo(trackX - 4, trackBottom)
    context.lineTo(trackX + 4, trackBottom)
    context.stroke()
    context.fillStyle = theme.surface
    context.strokeStyle = selected ? theme.seat : theme.secondary
    context.lineWidth = active ? 2.5 : 2
    context.beginPath()
    context.arc(trackX, thumbY, 12, 0, Math.PI * 2)
    context.fill()
    context.stroke()
    context.fillStyle = selected ? theme.seat : theme.secondary
    context.beginPath()
    context.arc(trackX, thumbY, 6, 0, Math.PI * 2)
    context.fill()
    context.globalAlpha = 1
  }

  function drawAngleBar(scene, theme, selected, activeMode) {
    const top = height
    context.fillStyle = theme.bar
    context.fillRect(0, top, width, BAR_HEIGHT)
    context.strokeStyle = theme.divider
    context.lineWidth = 1
    context.beginPath()
    context.moveTo(0, top + 0.5)
    context.lineTo(width, top + 0.5)
    const angleWidth = width - HEIGHT_SECTION
    context.moveTo(angleWidth / 2, top + 15)
    context.lineTo(angleWidth / 2, top + 82)
    context.moveTo(angleWidth, top + 15)
    context.lineTo(angleWidth, top + 82)
    context.stroke()

    const sectionWidth = angleWidth / 2
    const yawStart = 0
    const tiltStart = sectionWidth
    const yawX = yawStart + sectionWidth * 0.24
    const tiltX = tiltStart + sectionWidth * 0.1
    const yawInfoX = yawStart + sectionWidth * 0.72
    const tiltInfoX = tiltStart + sectionWidth * 0.72
    const yawDialY = top + 49
    const tiltDialY = top + 34
    const yawRadius = Math.min(15, sectionWidth * 0.15)
    const tiltRadius = Math.min(34, sectionWidth * 0.34)
    const yaw = selected ? selected.yaw : 0
    const tilt = selected ? selected.tilt : 0
    context.fillStyle = theme.text
    context.font = '600 10px sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText('水平朝向', yawInfoX, top + 34)
    context.fillText('下倾', tiltInfoX, top + 34)
    context.font = '600 12px sans-serif'
    context.fillStyle = selected ? theme.seat : theme.secondary
    context.fillText(selected ? formatAngle(yaw) : '—°', yawInfoX, top + 55)
    context.fillText(selected ? formatAngle(tilt) : '—°', tiltInfoX, top + 55)
    drawDial(yawX, yawDialY, yawRadius, yaw, 'yaw', theme, Boolean(selected))
    drawDial(tiltX, tiltDialY, tiltRadius, tilt, 'tilt', theme, Boolean(selected), activeMode === 'tilt')
    drawHeightControl(scene, theme, selected, activeMode)
  }

  function formatAngle(value) {
    const rounded = Math.round(value)
    return (rounded < 0 ? '−' : '') + Math.abs(rounded) + '°'
  }

  function draw(scene, dark, layout, activeMode, showMapControls = false, seatReadout) {
    currentScene = scene
    currentLayout = layout
    const theme = dark
      ? { bar: '#1c1c1e', surface: '#202125', text: '#f5f5f7', secondary: '#b4b4ba', divider: '#3b3e42', track: '#56575e', seat: '#64d2ff' }
      : { bar: '#ffffff', surface: '#ffffff', text: '#1d1d1f', secondary: '#696a70', divider: '#e5e5ea', track: '#c7c9d0', seat: '#007aff' }
    if (activeMode === 'height' || activeMode === 'tilt') {
      context.clearRect(0, 0, width, height + BAR_HEIGHT)
      selectedSpeaker = scene.speakers.find((speaker) => speaker.id === scene.selectedId) || null
      selectedPosition = null
      mapPositions.length = 0
      drawAngleBar(scene, theme, selectedSpeaker, activeMode)
      lastAngleBar = null
      return
    }

    mapPositions.length = scene.speakers.length
    let selectedHandle = null
    let selectedIndex = -1
    for (let index = 0; index < scene.speakers.length; index += 1) {
      const speaker = scene.speakers[index]
      const position = mapPositions[index] || (mapPositions[index] = {})
      position.id = speaker.id
      position.x = mapX(speaker.x)
      position.y = mapY(speaker.y)
      position.handleX = null
      position.handleY = null
      if (speaker.id === scene.selectedId) selectedIndex = index
    }
    selectedSpeaker = selectedIndex >= 0 ? scene.speakers[selectedIndex] : null
    selectedPosition = selectedIndex >= 0 ? mapPositions[selectedIndex] : null
    const barId = selectedSpeaker ? selectedSpeaker.id : null
    const barYaw = selectedSpeaker ? selectedSpeaker.yaw : null
    const barTilt = selectedSpeaker ? selectedSpeaker.tilt : null
    const barHeight = selectedSpeaker ? selectedSpeaker.height : null
    const keepAngleBar = activeMode === 'move' && lastAngleBar && lastAngleBar.id === barId
      && lastAngleBar.yaw === barYaw && lastAngleBar.tilt === barTilt && lastAngleBar.height === barHeight
      && lastAngleBar.ear === scene.ear && lastAngleBar.dark === dark
    context.clearRect(0, 0, width, keepAngleBar ? height : height + BAR_HEIGHT)
    if (selectedSpeaker && showMapControls) {
      selectedHandle = drawMapYawHandle(selectedSpeaker, theme, mapPositions)
      if (selectedIndex >= 0 && selectedHandle) {
        selectedPosition.handleX = selectedHandle.x
        selectedPosition.handleY = selectedHandle.y
      }
    }
    for (let index = 0; index < scene.speakers.length; index += 1) {
      if (index === selectedIndex) continue
      const speaker = scene.speakers[index]
      drawSpeakerCabinet(context, mapX(speaker.x), mapY(speaker.y), -speaker.yaw * DEGREE,
        speaker.id, false, speaker.on, theme.seat)
    }
    if (selectedSpeaker) {
      drawSpeakerCabinet(context, mapX(selectedSpeaker.x), mapY(selectedSpeaker.y), -selectedSpeaker.yaw * DEGREE,
        selectedSpeaker.id, true, selectedSpeaker.on, theme.seat)
    }
    drawSeat(scene, theme, seatReadout, activeMode)
    if (!keepAngleBar) {
      drawAngleBar(scene, theme, selectedSpeaker, activeMode)
      lastAngleBar = { id: barId, yaw: barYaw, tilt: barTilt, height: barHeight, ear: scene.ear, dark }
    }
  }

  function turnYaw(startYaw, startRaw) {
    let current = startYaw
    let previous = startRaw
    return (px, py, centerX, centerY) => {
      const raw = Math.atan2(centerY - py, px - centerX) * RAD_TO_DEGREE
      let delta = raw - previous
      if (delta > 180) delta -= 360
      else if (delta < -180) delta += 360
      current += delta
      previous = raw
      return normalizeYaw(current)
    }
  }

  function normalizeYaw(value) {
    const normalized = ((value + 180) % 360 + 360) % 360 - 180
    return normalized === -180 && value > 0 ? 180 : normalized
  }

  function turnTilt(startTilt, startRaw, centerX, centerY) {
    let current = startTilt
    let previous = startRaw
    return (px, py) => {
      const raw = Math.atan2(py - centerY, px - centerX) * RAD_TO_DEGREE
      let delta = raw - previous
      if (delta > 180) delta -= 360
      else if (delta < -180) delta += 360
      current = clamp(current + delta, 0, 55)
      previous = raw
      return current
    }
  }

  function hit(px, py) {
    if (!currentScene || !currentLayout) return null

    let nearest = null
    let nearestDistance = 400
    for (const position of mapPositions) {
      const distance = (px - position.x) ** 2 + (py - position.y) ** 2
      if (distance <= nearestDistance) {
        nearestDistance = distance
        nearest = position
      }
    }
    const seatX = mapX(currentScene.seatX)
    const seatY = mapY(currentScene.seatY)
    const seatDistance = (px - seatX) ** 2 + (py - seatY) ** 2
    if (seatDistance <= 14 ** 2 && seatDistance < nearestDistance) {
      return { ...pointInScene(px, py), id: null, mode: 'seat' }
    }
    if (nearest && nearestDistance <= 14 ** 2) return { ...pointInScene(px, py), id: nearest.id }

    const mapPoint = currentLayout.left <= px && px <= currentLayout.right
      && currentLayout.top <= py && py <= currentLayout.bottom
      ? pointInScene(px, py)
      : null

    if (!selectedSpeaker) return mapPoint ? { ...mapPoint, id: null } : null

    const angleWidth = width - HEIGHT_SECTION
    const sectionWidth = angleWidth / 2
    const yawX = sectionWidth * 0.24
    const tiltX = sectionWidth + sectionWidth * 0.1
    const yawDialY = height + 49
    const tiltDialY = height + 34
    const yawRadius = Math.min(15, sectionWidth * 0.15)
    const tiltRadius = Math.min(34, sectionWidth * 0.34)
    const minHeight = minimumHeight(currentScene)
    if (px >= width - 48 && px <= width && py >= height && py <= height + BAR_HEIGHT) {
      const startPointerY = py
      const startHeight = selectedSpeaker.height
      return {
        mode: 'height',
        id: selectedSpeaker.id,
        turn: (_nextX, nextY) => clamp(Number((startHeight + (startPointerY - nextY)
          * (7 - minHeight) / (HEIGHT_TRACK_BOTTOM - HEIGHT_TRACK_TOP)).toFixed(1)), minHeight, 7),
      }
    }
    const yawHandleX = yawX + Math.cos(selectedSpeaker.yaw * DEGREE) * yawRadius
    const yawHandleY = yawDialY - Math.sin(selectedSpeaker.yaw * DEGREE) * yawRadius
    if ((px - yawHandleX) ** 2 + (py - yawHandleY) ** 2 <= 20 ** 2) {
      const turn = turnYaw(selectedSpeaker.yaw, Math.atan2(yawDialY - py, px - yawX) * RAD_TO_DEGREE)
      return { mode: 'yaw', id: selectedSpeaker.id, turn: (nextX, nextY) => turn(nextX, nextY, yawX, yawDialY) }
    }

    const tiltAngle = clamp(selectedSpeaker.tilt, 0, 55) * DEGREE
    const tiltHandleX = tiltX + Math.cos(tiltAngle) * tiltRadius
    const tiltHandleY = tiltDialY + Math.sin(tiltAngle) * tiltRadius
    if ((px - tiltHandleX) ** 2 + (py - tiltHandleY) ** 2 <= 20 ** 2) {
      return {
        mode: 'tilt',
        id: selectedSpeaker.id,
        turn: turnTilt(selectedSpeaker.tilt, Math.atan2(py - tiltDialY, px - tiltX) * RAD_TO_DEGREE, tiltX, tiltDialY),
      }
    }

    if (selectedPosition && selectedPosition.handleX !== null
      && (px - selectedPosition.handleX) ** 2 + (py - selectedPosition.handleY) ** 2 <= 18 ** 2) {
      const initialRaw = Math.atan2(selectedPosition.y - py, px - selectedPosition.x) * RAD_TO_DEGREE
      const turn = turnYaw(selectedSpeaker.yaw, initialRaw)
      return { mode: 'yaw', id: selectedSpeaker.id, turn: (nextX, nextY) => turn(nextX, nextY, selectedPosition.x, selectedPosition.y) }
    }

    if (!mapPoint) return null
    const nearestId = nearest && nearestDistance <= 400 ? nearest.id : null
    return { ...mapPoint, id: nearestId }
  }

  return { draw, hit }
}

module.exports = { createControls, drawSpeakerCabinet, BAR_HEIGHT }

