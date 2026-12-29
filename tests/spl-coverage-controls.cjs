'use strict'

const assert = require('node:assert/strict')
const { createScene } = require('../pages/products/coverage/scene')
const { createControls, drawSpeakerCabinet } = require('../pages/products/coverage/controls')

const RAD = Math.PI / 180

function makeCanvas(width, height, dpr = 2) {
  const calls = { clear: [], transforms: [], fills: [], arcs: [], labels: [], strokes: 0, strokeStyles: [], strokeWidths: [], alphas: [], lines: [] }
  const context = {
    setTransform(...value) { calls.transforms.push(value) },
    clearRect(...value) { calls.clear.push(value) },
    fillRect(...value) { calls.fills.push({ rect: value, fillStyle: this.fillStyle }) },
    beginPath() {},
    moveTo(x, y) { calls.lines.push({ x, y }) },
    lineTo(x, y) { calls.lines.push({ x, y }) },
    arc(x, y, radius) { calls.arcs.push({ x, y, radius }) },
    fill() {},
    stroke() { calls.strokes += 1; calls.strokeStyles.push(this.strokeStyle); calls.strokeWidths.push(this.lineWidth); calls.alphas.push(this.globalAlpha) },
    fillText(value, x, y, maxWidth) {
      calls.labels.push({ text: String(value), x, y, maxWidth, font: this.font, fillStyle: this.fillStyle })
    },
    measureText(value) { return { width: String(value).length * 6 } },
    closePath() {},
  }
  return {
    canvas: {
      width: 0,
      height: 0,
      getContext(type) {
        assert.equal(type, '2d')
        return context
      },
    },
    calls,
    width,
    height,
    dpr,
  }
}

const cabinetMock = makeCanvas(288, 230)
drawSpeakerCabinet(cabinetMock.canvas.getContext('2d'), 100, 100, 0, 7, true, true, '#64d2ff')
const cabinetOutline = cabinetMock.calls.lines.slice(0, 9)
near(Math.max(...cabinetOutline.map((point) => point.x)) - Math.min(...cabinetOutline.map((point) => point.x)), 20)
near(Math.max(...cabinetOutline.map((point) => point.y)) - Math.min(...cabinetOutline.map((point) => point.y)), 23)
assert(cabinetMock.calls.strokeStyles.includes('#64d2ff'), 'selected speaker cabinet uses the cyan accent')
assert.equal(cabinetMock.calls.labels[0].text, '7', 'speaker number stays upright and readable')
assert(cabinetMock.calls.labels[0].font.includes('10px'), 'single-digit cabinet number is large enough')

const rotatedCabinetMock = makeCanvas(288, 230)
drawSpeakerCabinet(rotatedCabinetMock.canvas.getContext('2d'), 100, 100, Math.PI / 2, 12, false, false, '#007aff')
const rotatedOutline = rotatedCabinetMock.calls.lines.slice(0, 9)
near(rotatedOutline[0].x, 106)
near(rotatedOutline[0].y, 90)
assert(rotatedCabinetMock.calls.strokeStyles.includes('#737a82'), 'disabled cabinet has a subdued outline')
assert(rotatedCabinetMock.calls.alphas.every((alpha) => alpha === 0.56), 'disabled cabinet is visibly subdued')
assert(rotatedCabinetMock.calls.labels[0].font.includes('9px'), 'two-digit cabinet number fits the body')

function layoutFor(width, height, scene) {
  const availableWidth = width - 72
  const availableHeight = height - 60
  const scale = Math.min(availableWidth / scene.length, availableHeight / scene.width)
  const mapWidth = scene.length * scale
  const mapHeight = scene.width * scale
  const left = (width - mapWidth) / 2
  const top = (height - mapHeight) / 2
  return { left, right: left + mapWidth, top, bottom: top + mapHeight, mapWidth, mapHeight, length: scene.length, sceneWidth: scene.width }
}

function mapX(layout, x) {
  return layout.left + x / layout.length * layout.mapWidth
}

function mapY(layout, y) {
  return layout.top + (layout.sceneWidth / 2 - y) / layout.sceneWidth * layout.mapHeight
}

function coordinateLabelBox(label) {
  const width = label.text.length * 6 + 12
  return { left: label.x - width / 2, top: label.y - 10, width, height: 20 }
}

function near(first, second, tolerance = 0.001) {
  assert(Math.abs(first - second) <= tolerance, `${first} not within ${tolerance} of ${second}`)
}

function shortestAngleDelta(first, second) {
  return ((second - first + 180) % 360 + 360) % 360 - 180
}

function findMapHandle(controls, scene, layout, width) {
  const speaker = scene.speakers.find((item) => item.id === scene.selectedId)
  const centerX = mapX(layout, speaker.x)
  const centerY = mapY(layout, speaker.y)
  const angle = -speaker.yaw * RAD
  for (let radius = 23; radius <= 62; radius += 1) {
    const x = centerX + Math.cos(angle) * radius
    const y = centerY + Math.sin(angle) * radius
    const result = controls.hit(x, y)
    if (result && result.mode === 'yaw') return { x, y, result, centerX, centerY, radius }
  }
  throw new Error(`No map yaw handle at width ${width}`)
}

function hasMapYawHit(controls, scene, layout) {
  const speaker = scene.speakers.find((item) => item.id === scene.selectedId)
  const centerX = mapX(layout, speaker.x)
  const centerY = mapY(layout, speaker.y)
  const angle = -speaker.yaw * RAD
  for (let radius = 23; radius <= 62; radius += 1) {
    const hit = controls.hit(centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius)
    if (hit && hit.mode === 'yaw') return true
  }
  return false
}

for (const width of [288, 343, 358, 390]) {
  const scene = createScene({ model: 'TS-803C', count: 1 })
  const mock = makeCanvas(width, 230, 3)
  const controls = createControls(mock.canvas, width, 230, mock.dpr)
  const layout = layoutFor(width, 230, scene)
  controls.draw(scene, false, layout)
  assert.equal(mock.canvas.width, width * 2, 'overlay uses capped DPR backing width')
  assert.equal(mock.canvas.height, (230 + 96) * 2, 'overlay includes the 96 px control strip')
  assert.deepEqual(mock.calls.transforms[0], [2, 0, 0, 2, 0, 0], 'overlay uses the same capped DPR transform')
  assert.deepEqual(mock.calls.clear[0], [0, 0, width, 326], 'draw clears only the lightweight overlay')
  assert(mock.calls.labels.some((item) => item.text === '水平朝向') && mock.calls.labels.some((item) => item.text === '下倾'),
    'both angle controls are labelled')
  assert(mock.calls.labels.some((item) => item.text === '高度'), 'height control is labelled')
  assert(mock.calls.labels.some((item) => item.text === '高度' && item.x === width - 68), 'height readout stays in its own section')
  assert(mock.calls.arcs.some((item) => item.x === width - 24 && item.radius === 12), 'height thumb has a 12px outer radius')
  assert(mock.calls.arcs.some((item) => item.x === width - 24 && item.radius === 6), 'height thumb has a 6px inner dot')
  assert(mock.calls.strokeWidths.includes(5), 'height rail uses a 5px stroke')
  for (const x of [width - 48, width - 24, width - 1]) {
    for (const y of [231, 278, 325]) {
      const railHit = controls.hit(x, y)
      assert.equal(railHit.mode, 'height', 'the entire rightmost 48px strip accepts height dragging')
      near(railHit.turn(x, y), scene.speakers[0].height, 0.001, 'pressing anywhere in the strip does not jump')
    }
  }
  assert.notEqual(controls.hit(width - 49, 231)?.mode, 'height', 'the adjacent angle section does not claim height')
  assert.notEqual(controls.hit(width - 24, 229)?.mode, 'height', 'the map does not claim the height strip')
  assert.notEqual(controls.hit(width - 24, 327)?.mode, 'height', 'outside the bottom bar does not claim height')
  assert(mock.calls.labels.some((item) => item.text === '听音点 — dB'),
    'the idle canvas identifies the listening-point readout without coordinates')
  assert(!mock.calls.labels.some((item) => item.text.startsWith('x ')),
    'the idle canvas hides coordinates that could be mistaken for speaker coordinates')
  assert.equal(hasMapYawHit(controls, scene, layout), false,
    'the map yaw handle is hidden unless map controls are explicitly requested')
  const seatLabelsStart = mock.calls.labels.length
  controls.draw(scene, false, layout, 'seat', true, { total: '90.7', targetDifference: 10.7 })
  const seatLabels = mock.calls.labels.slice(seatLabelsStart)
  const coordinateLabel = seatLabels.find((item) => item.text.startsWith('x '))
  assert.equal(seatLabels.find((item) => item.text.startsWith('听音点 ')).text, '听音点 90.7 dB  高 10.7',
    'the active listening-point drag expands its SPL readout')
  assert.equal(coordinateLabel.text, 'x 3.0 m · y +0.0 m',
    'the active listening-point drag shows both axes to one decimal place')
  assert.equal(coordinateLabel.font, '10px sans-serif', 'coordinate line keeps the compact secondary font')
  assert.equal(coordinateLabel.fillStyle, '#696a70', 'coordinate text uses the theme secondary color')
  assert(mock.calls.arcs.some((item) => item.radius === 5), 'the coordinate label background keeps rounded corners')
  const labelBox = coordinateLabelBox(coordinateLabel)
  assert(labelBox.left >= 4 && labelBox.left + labelBox.width <= width - 4,
    'coordinate background stays inside narrow canvas edges')
  assert(labelBox.top >= layout.top + 4 && labelBox.top + labelBox.height <= layout.bottom - 4,
    'coordinate background stays inside map height')
  controls.draw(scene, false, layout, null, true)
  const handle = findMapHandle(controls, scene, layout, width)
  assert.equal(handle.result.id, 1)
  assert.equal(handle.result.mode, 'yaw')
  for (const speaker of scene.speakers) {
    const speakerX = mapX(layout, speaker.x)
    const speakerY = mapY(layout, speaker.y)
    assert(!(labelBox.left < speakerX + 14 && labelBox.left + labelBox.width > speakerX - 14
      && labelBox.top < speakerY + 14 && labelBox.top + labelBox.height > speakerY - 14),
    'coordinate background avoids normal speaker markers')
  }
  assert(!(labelBox.left < handle.x + 16 && labelBox.left + labelBox.width > handle.x - 16
    && labelBox.top < handle.y + 16 && labelBox.top + labelBox.height > handle.y - 16),
  'coordinate background avoids the yaw handle')
}

const scene = createScene({ model: 'TS-803C', count: 2 })
scene.speakers[0].yaw = -15
const mock = makeCanvas(343, 230)
const controls = createControls(mock.canvas, 343, 230, 2)
const layout = layoutFor(343, 230, scene)
controls.draw(scene, false, layout, null, true, { total: '87.8', targetDifference: 7.8 })
const cabinetIds = mock.calls.labels.map((item) => item.text).filter((text) => text === '1' || text === '2')
assert.deepEqual(cabinetIds, ['2', '1'], 'selected cabinet draws last and keeps its number legible')
const compactSeatLabel = mock.calls.labels.find((item) => item.text.startsWith('听音点 '))
assert.equal(compactSeatLabel.text, '听音点 87.8 dB', 'stationary readout identifies the listening point and omits target difference')
assert(!mock.calls.labels.some((item) => item.text.startsWith('x ')), 'stationary readout omits coordinates')
const yawLabelsStart = mock.calls.labels.length
controls.draw(scene, false, layout, 'yaw', true, { total: '87.8', targetDifference: 7.8 })
const yawLabels = mock.calls.labels.slice(yawLabelsStart)
assert(yawLabels.some((item) => item.text === '听音点 87.8 dB') && !yawLabels.some((item) => item.text.startsWith('x ')),
  'adjusting speaker direction keeps the compact listening-point readout')
const seatLabelsStart = mock.calls.labels.length
controls.draw(scene, false, layout, 'seat', true, { total: '87.8', targetDifference: 7.8 })
const seatLabels = mock.calls.labels.slice(seatLabelsStart)
const seatLevelLabel = seatLabels.find((item) => item.text.startsWith('听音点 87.8 dB'))
const seatCoordinateLabel = seatLabels.find((item) => item.text.startsWith('x '))
assert.equal(seatLevelLabel.text, '听音点 87.8 dB  高 7.8', 'dragging the listening point expands SPL and target difference')
assert.equal(seatCoordinateLabel.text, 'x 3.0 m · y +0.0 m', 'listening-point coordinates appear only during its drag')
const reachedLabelsStart = mock.calls.labels.length
controls.draw(scene, false, layout, 'seat', true, { total: '87.8', targetDifference: 0.01 })
assert(mock.calls.labels.slice(reachedLabelsStart).some((item) => item.text === '听音点 87.8 dB  达到目标'),
  'the expanded listening-point readout preserves the target-reached status')
const invalidLabelsStart = mock.calls.labels.length
controls.draw(scene, false, layout, 'seat', true, { total: '—', targetDifference: NaN })
const invalidSeatLabels = mock.calls.labels.slice(invalidLabelsStart)
assert(invalidSeatLabels.some((item) => item.text === '听音点 — dB')
  && invalidSeatLabels.some((item) => item.text === 'x 3.0 m · y +0.0 m'),
  'an invalid active listening point keeps a clear label and its coordinates')
const seatTagWidth = Math.max(seatLevelLabel.text.length, seatCoordinateLabel.text.length) * 6 + 14
const seatTagBounds = {
  left: seatCoordinateLabel.x - seatTagWidth / 2,
  top: seatCoordinateLabel.y - 22,
  right: seatCoordinateLabel.x + seatTagWidth / 2,
  bottom: seatCoordinateLabel.y + 14,
}
for (const speaker of scene.speakers) {
  const speakerX = mapX(layout, speaker.x)
  const speakerY = mapY(layout, speaker.y)
  assert(!(seatTagBounds.left < speakerX + 14 && seatTagBounds.right > speakerX - 14
    && seatTagBounds.top < speakerY + 14 && seatTagBounds.bottom > speakerY - 14),
  'two-speaker seat readout avoids both cabinet markers')
}

const speakerCenter = controls.hit(mapX(layout, scene.speakers[0].x), mapY(layout, scene.speakers[0].y))
assert.equal(speakerCenter.id, scene.speakers[0].id, 'speaker center remains the highest-priority map hit')
const frontPoint = {
  x: mapX(layout, scene.speakers[0].x) + Math.cos(15 * RAD) * 10,
  y: mapY(layout, scene.speakers[0].y) + Math.sin(15 * RAD) * 10,
}
assert.equal(controls.hit(frontPoint.x, frontPoint.y).id, scene.speakers[0].id, 'front cabinet face remains hit-testable')
const seatPoint = controls.hit(mapX(layout, scene.seatX), mapY(layout, scene.seatY))
assert.equal(seatPoint.id, null, 'seat cross remains selectable above the yaw arrow')
const ordinary = controls.hit(mapX(layout, 8.04), mapY(layout, 2.03))
assert.deepEqual({ x: ordinary.x, y: ordinary.y, id: ordinary.id }, { x: 8, y: 2, id: null }, 'map hit rounds coordinates to 0.1 m')

const mapHandle = findMapHandle(controls, scene, layout, 343)
const mapDownX = mapHandle.x + 3
const mapDownY = mapHandle.y - 4
const mapDrag = controls.hit(mapDownX, mapDownY)
assert.equal(mapDrag.mode, 'yaw')
assert.equal(mapDrag.id, 1)
near(mapDrag.turn(mapDownX, mapDownY), -15, 0.001, 'off-center map-handle press has no first-frame jump')

const dialScene = createScene({ model: 'TS-803C', count: 1 })
dialScene.speakers[0].yaw = 179
dialScene.speakers[0].tilt = 18
const dialMock = makeCanvas(288, 230)
const dialControls = createControls(dialMock.canvas, 288, 230, 2)
const dialLayout = layoutFor(288, 230, dialScene)
dialControls.draw(dialScene, true, dialLayout, 'height')
assert.equal(dialControls.hit(mapX(dialLayout, dialScene.speakers[0].x), mapY(dialLayout, dialScene.speakers[0].y)).id, null,
  'height test view skips map marker hit work while retaining lower controls')
const angleWidth = 288 - 94
const section = angleWidth / 2
const yawX = section * 0.24
const dialY = 230 + 49
const yawRadius = Math.min(15, section * 0.15)
const yawXPoint = yawX + Math.cos(179 * RAD) * yawRadius
const yawYPoint = dialY - Math.sin(179 * RAD) * yawRadius
const offCenterX = yawXPoint + 2
const offCenterY = yawYPoint + 3
const dialYaw = dialControls.hit(offCenterX, offCenterY)
assert.equal(dialYaw.mode, 'yaw')
near(dialYaw.turn(offCenterX, offCenterY), 179, 0.001, 'off-center dial press keeps its starting yaw')
const centeredYaw = dialControls.hit(yawXPoint, yawYPoint)
const across = centeredYaw.turn(yawX + Math.cos(-179 * RAD) * yawRadius, dialY - Math.sin(-179 * RAD) * yawRadius)
assert(Math.abs(shortestAngleDelta(179, across)) <= 3, 'yaw crosses ±180 without a long spin')
const backAcross = centeredYaw.turn(yawX + Math.cos(179 * RAD) * yawRadius, dialY - Math.sin(179 * RAD) * yawRadius)
near(backAcross, 179, 0.001, 'yaw drag reverses smoothly across ±180')

const tilt = 18
const tiltX = section + section * 0.1
const tiltY = 230 + 34
const tiltRadius = Math.min(34, section * 0.34)
assert(tiltX + tiltRadius + 10 < section + section * 0.72, 'tilt arc and handle leave a clear gap before its readout')
const tiltHandleX = tiltX + Math.cos(tilt * RAD) * tiltRadius
const tiltHandleY = tiltY + Math.sin(tilt * RAD) * tiltRadius
const tiltDownX = tiltHandleX + 3
const tiltDownY = tiltHandleY + 2
const tiltHit = dialControls.hit(tiltDownX, tiltDownY)
assert.equal(tiltHit.mode, 'tilt')
near(tiltHit.turn(tiltDownX, tiltDownY), tilt, 0.001, 'off-center tilt press keeps its starting value')
assert(dialMock.calls.arcs.some((item) => item.x === tiltX && item.y === tiltY && item.radius === tiltRadius),
  'tilt dial uses the wider 0–55° arc in the upper half of its panel')
const tiltStartRaw = Math.atan2(tiltDownY - tiltY, tiltDownX - tiltX)
near(tiltHit.turn(tiltX + Math.cos(tiltStartRaw + 10 * RAD) * tiltRadius, tiltY + Math.sin(tiltStartRaw + 10 * RAD) * tiltRadius), 28, 0.2)
near(tiltHit.turn(tiltX, tiltY - 30), 0, 0.001, 'tilt clamps at 0°')
near(tiltHit.turn(tiltX + Math.cos(55 * RAD) * tiltRadius, tiltY + Math.sin(55 * RAD) * tiltRadius), 55, 0.001, 'tilt reaches 55° and reverses')

const tiltPreviewMock = makeCanvas(288, 230)
const tiltPreviewControls = createControls(tiltPreviewMock.canvas, 288, 230, 2)
const tiltPreviewScene = createScene({ model: 'TS-803C', count: 2 })
const tiltPreviewLayout = layoutFor(288, 230, tiltPreviewScene)
tiltPreviewControls.draw(tiltPreviewScene, false, tiltPreviewLayout, 'tilt')
assert(!tiltPreviewMock.calls.labels.some((item) => item.text === '1' || item.text === '2'), 'tilt preview redraw skips all map cabinet labels')
assert(!tiltPreviewMock.calls.labels.some((item) => item.text.startsWith('x ')), 'tilt side preview keeps its existing coordinate-free layout')
assert(tiltPreviewMock.calls.strokeStyles.includes('#007aff'), 'tilt preview keeps the adjusted control highlighted')
assert.equal(tiltPreviewControls.hit(mapX(tiltPreviewLayout, 1), mapY(tiltPreviewLayout, 4.2)).id, null,
  'tilt preview skips map hit data while preserving lower control hits')

const heightScene = createScene({ model: 'TS-803C', count: 1 })
heightScene.ear = 2.5
heightScene.speakers[0].height = 5.2
const heightMock = makeCanvas(288, 230)
const heightControls = createControls(heightMock.canvas, 288, 230, 2)
const heightLayout = layoutFor(288, 230, heightScene)
heightControls.draw(heightScene, false, heightLayout)
const trackX = 288 - 24
const trackTop = 230 + 14
const trackBottom = 230 + 82
const minimumHeight = 2.6
const thumbY = trackBottom - (5.2 - minimumHeight) / (7 - minimumHeight) * (trackBottom - trackTop)
const heightDownX = trackX - 4
const heightDownY = thumbY + 3
const heightHit = heightControls.hit(heightDownX, heightDownY)
assert.equal(heightHit.mode, 'height')
assert.equal(heightHit.id, 1)
near(heightHit.turn(heightDownX, heightDownY), 5.2, 0.001, 'off-center height press has no first-frame jump')
near(heightHit.turn(heightDownX, heightDownY - 18), 6.4, 0.1, 'dragging upward raises speaker height in 0.1 m steps')
near(heightHit.turn(heightDownX, heightDownY + 200), minimumHeight, 0.001, 'height clamps above ear level plus 0.1 m')
near(heightHit.turn(heightDownX, heightDownY - 200), 7, 0.001, 'height clamps at 7 m')
heightControls.draw(heightScene, false, heightLayout, 'height')
assert(heightMock.calls.strokeWidths.includes(6), 'the active height rail uses a 6px stroke')

const emptyScene = { ...createScene({ model: 'TS-803C', count: 1 }), speakers: [], selectedId: null }
const emptyMock = makeCanvas(288, 230)
const emptyControls = createControls(emptyMock.canvas, 288, 230, 2)
const emptyLayout = layoutFor(288, 230, emptyScene)
emptyControls.draw(emptyScene, false, emptyLayout)
assert(emptyMock.calls.labels.some((item) => item.text === '—°') && emptyMock.calls.labels.some((item) => item.text === '— m'),
  'empty scene keeps the angle and height controls understandable')
assert.equal(emptyControls.hit(288 - 24, 230 + 49), null, 'empty controls do not claim a drag')
assert.equal(emptyControls.hit(mapX(emptyLayout, 1), mapY(emptyLayout, 0)).id, null, 'empty map has no fake speaker marker')

const crowded = createScene({ model: 'TS-803C', count: 1 })
const crowdedLayout = layoutFor(343, 230, crowded)
const first = crowded.speakers[0]
const centerX = mapX(crowdedLayout, first.x)
const centerY = mapY(crowdedLayout, first.y)
crowded.seatX = first.x + 62 / crowdedLayout.mapWidth * crowded.length
crowded.seatY = first.y
const crowdedMock = makeCanvas(343, 230)
const crowdedControls = createControls(crowdedMock.canvas, 343, 230, 2)
crowdedControls.draw(crowded, false, crowdedLayout)
assert.equal(crowdedControls.hit(mapX(crowdedLayout, crowded.seatX), centerY).id, null,
  'seat remains selectable even where the yaw direction passes nearby')
const angleHit = crowdedControls.hit(343 - 24, 230 + 82 - 18)
assert.equal(angleHit.mode, 'height', 'the full height rail remains available in crowded scenes')

const edgeScene = createScene({ model: 'TS-803C', count: 1 })
edgeScene.seatX = edgeScene.length
edgeScene.seatY = edgeScene.width / 2
const edgeMock = makeCanvas(343, 230)
const edgeControls = createControls(edgeMock.canvas, 343, 230, 2)
const edgeLayout = layoutFor(343, 230, edgeScene)
edgeControls.draw(edgeScene, false, edgeLayout, 'seat', true, { total: '90.7', targetDifference: 10.7 })
const topSeatY = mapY(edgeLayout, edgeScene.seatY)
let edgeLabel = edgeMock.calls.labels.find((item) => item.text.startsWith('x '))
let edgeBox = coordinateLabelBox(edgeLabel)
assert.equal(edgeLabel.text, 'x 20.0 m · y +6.0 m')
assert(edgeBox.top > topSeatY, 'a seat at the top edge moves its coordinate label below the cross')
assert(edgeBox.left + edgeBox.width <= 339, 'a seat at the right edge clamps the label horizontally')

const frontLabelScene = createScene({ model: 'TS-803C', count: 1 })
frontLabelScene.seatX = 3
frontLabelScene.seatY = 5.5
const frontLabelMock = makeCanvas(343, 230)
createControls(frontLabelMock.canvas, 343, 230, 2).draw(frontLabelScene, false,
  layoutFor(343, 230, frontLabelScene), 'seat', true, { total: '90.7', targetDifference: 10.7 })
const frontCoordinateLabel = frontLabelMock.calls.labels.find((item) => item.text.startsWith('x '))
const frontCoordinateBox = coordinateLabelBox(frontCoordinateLabel)
assert(frontCoordinateBox.top >= layoutFor(343, 230, frontLabelScene).top + 4,
  'the coordinate label stays inside the map and clear of front-row axis labels')

edgeScene.seatY = -edgeScene.width / 2
edgeControls.draw(edgeScene, false, edgeLayout, 'seat', true, { total: '90.7', targetDifference: 10.7 })
const bottomSeatY = mapY(edgeLayout, edgeScene.seatY)
edgeLabel = edgeMock.calls.labels.filter((item) => item.text.startsWith('x ')).at(-1)
edgeBox = coordinateLabelBox(edgeLabel)
assert(edgeBox.top + edgeBox.height < bottomSeatY,
  'a seat at the bottom edge moves its coordinate label above the cross')

edgeScene.seatX = 12.34
edgeScene.seatY = -1.26
edgeControls.draw(edgeScene, false, edgeLayout, 'seat', true, { total: '90.7', targetDifference: 10.7 })
edgeLabel = edgeMock.calls.labels.filter((item) => item.text.startsWith('x ')).at(-1)
assert.equal(edgeLabel.text, 'x 12.3 m · y −1.3 m', 'coordinate label updates after seat movement and preserves negative y')

const narrowCoordinateScene = createScene({ model: 'TS-803C', count: 1 })
narrowCoordinateScene.length = 100
narrowCoordinateScene.width = 2
narrowCoordinateScene.seatX = 100
narrowCoordinateScene.seatY = 1
const narrowCoordinateMock = makeCanvas(320, 190, 2)
const narrowCoordinateControls = createControls(narrowCoordinateMock.canvas, 320, 190, 2)
const narrowCoordinateLayout = layoutFor(320, 190, narrowCoordinateScene)
narrowCoordinateControls.draw(narrowCoordinateScene, false, narrowCoordinateLayout, 'seat', true,
  { total: '90.7', targetDifference: 10.7 })
const narrowCoordinateLabel = narrowCoordinateMock.calls.labels.find((item) => item.text.startsWith('x '))
const narrowCoordinateBox = coordinateLabelBox(narrowCoordinateLabel)
assert(narrowCoordinateBox.left >= 4
  && narrowCoordinateBox.left + narrowCoordinateBox.width <= 316,
'maximum scene length keeps the coordinate pill within the minimum-width map canvas')
assert(narrowCoordinateBox.top >= 4
  && narrowCoordinateBox.top + narrowCoordinateBox.height <= 186,
'maximum scene length keeps the coordinate pill within the minimum-height map canvas')
assert.equal(narrowCoordinateLabel.maxWidth, undefined, 'the label text uses the measured width without a platform-specific maximum-width draw')

for (const width of [286, 356, 396]) {
  const themedScene = createScene({ model: 'TS-803C', count: 1 })
  themedScene.seatX = themedScene.length
  themedScene.seatY = themedScene.width / 2
  const themedMock = makeCanvas(width, 230)
  const themedControls = createControls(themedMock.canvas, width, 230, 2)
  const themedLayout = layoutFor(width, 230, themedScene)
  const idleStart = themedMock.calls.labels.length
  themedControls.draw(themedScene, true, themedLayout, null, true, { total: '90.7', targetDifference: 10.7 })
  const idleLabel = themedMock.calls.labels.slice(idleStart).find((item) => item.text === '听音点 90.7 dB')
  assert(idleLabel && idleLabel.fillStyle === '#f5f5f7',
    'dark stationary readout stays compact and uses the light text color at canvas width ' + width)
  const seatStart = themedMock.calls.labels.length
  themedControls.draw(themedScene, true, themedLayout, 'seat', true, { total: '90.7', targetDifference: 10.7 })
  const seatLabels = themedMock.calls.labels.slice(seatStart)
  const coordinate = seatLabels.find((item) => item.text === 'x 20.0 m · y +6.0 m')
  assert(seatLabels.some((item) => item.text === '听音点 90.7 dB  高 10.7')
    && coordinate && coordinate.fillStyle === '#b4b4ba',
    'dark active readout keeps coordinate hierarchy at canvas width ' + width)
  const coordinateBox = coordinateLabelBox(coordinate)
  assert(coordinateBox.left >= 4 && coordinateBox.left + coordinateBox.width <= width - 4
    && coordinate.y - 22 >= 4 && coordinate.y + 14 <= 230 - 4,
    'dark edge coordinate tag stays visible at canvas width ' + width)
}

console.log('SPL coverage overlay controls passed')

