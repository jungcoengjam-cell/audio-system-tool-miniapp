const assert = require('node:assert/strict')
const { HEAT_COLORS, createField: createFieldImpl } = require('../pages/products/coverage/field')
const { createScene, speakerSpec } = require('../pages/products/coverage/scene')
const { drawSpeakerCabinet } = require('../pages/products/coverage/controls')
const overlayByHeat = new WeakMap()

function makeCanvas(cssWidth = 390, cssHeight = 250) {
  const calls = {
    fullImageWrites: 0, dirtyImageWrites: 0, writtenPixels: 0, fills: 0, strokes: 0, clears: 0,
    labels: [], labelPoints: [], arcPoints: [], linePoints: [], dirtyRects: [], clearRects: [], fillPaths: [], strokePaths: [], fieldRect: null,
    dashes: [], lineTo: 0, lastFullImage: null,
  }
  const canvasReads = { width: 0, height: 0 }
  let path = []
  const context = {
    setTransform() {},
    createImageData(width, height) {
      return { width, height, data: new Uint8ClampedArray(width * height * 4) }
    },
    putImageData(image, _x, _y, dirtyX, dirtyY, dirtyWidth, dirtyHeight) {
      if (dirtyX === undefined) {
        calls.fullImageWrites += 1
        calls.writtenPixels += image.width * image.height
        calls.lastFullImage = Buffer.from(image.data)
      } else {
        calls.dirtyImageWrites += 1
        calls.writtenPixels += dirtyWidth * dirtyHeight
        calls.dirtyRects.push({ left: dirtyX, top: dirtyY, width: dirtyWidth, height: dirtyHeight })
      }
    },
    clearRect(x, y, width, height) { calls.clears += 1; calls.clearRects.push({ x, y, width, height }) },
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { calls.lineTo += 1; calls.linePoints.push([x, y]); path.push([x, y]) },
    rect() {},
    clip() {},
    save() {},
    restore() {},
    closePath() {},
    fill() {
      calls.fills += 1
      calls.fillPaths.push({ points: path.map((point) => point.slice()), color: this.fillStyle, alpha: this.globalAlpha })
    },
    stroke() {
      calls.strokes += 1
      calls.strokePaths.push({ points: path.map((point) => point.slice()), color: this.strokeStyle, alpha: this.globalAlpha })
    },
    fillRect() { calls.fills += 1 },
    strokeRect(x, y, width, height) {
      calls.strokes += 1
      calls.fieldRect = { x, y, width, height }
    },
    arc(x, y, radius) { calls.arcPoints.push({ x, y, radius }) },
    fillText(text, x, y) {
      calls.labels.push(String(text))
      calls.labelPoints.push({ text: String(text), x, y, align: this.textAlign, baseline: this.textBaseline, font: this.font })
    },
    measureText(text) { return { width: String(text).length * 5.5 } },
    setLineDash(value) { calls.dashes.push(value.slice()) },
  }
  let backingWidth = 0
  let backingHeight = 0
  const canvas = {
    get width() { canvasReads.width += 1; return backingWidth },
    set width(value) { backingWidth = value },
    get height() { canvasReads.height += 1; return backingHeight },
    set height(value) { backingHeight = value },
    getContext(type) {
      assert.equal(type, '2d')
      return context
    },
  }
  return { canvas, context, calls, canvasReads, cssWidth, cssHeight }
}

function createField(canvas, cssWidth, cssHeight, dpr) {
  const overlay = makeCanvas(cssWidth, cssHeight + 96)
  overlayByHeat.set(canvas, overlay)
  return createFieldImpl(canvas, cssWidth, cssHeight, dpr, overlay.canvas)
}

function makeScene() {
  return {
    length: 20,
    width: 12,
    front: 3,
    rear: 18,
    ear: 1.2,
    target: 80,
    systemLevelDb: 0,
    seatX: 3,
    seatY: 0,
    selectedId: 1,
    speakers: [
      { id: 1, model: 'A', group: '主扩', on: true, x: 1, y: 4.2, height: 5.2, yaw: -15, tilt: 18, horizontal: 90, vertical: 40, axisSpl: 105 },
      { id: 2, model: 'B', group: '主扩', on: true, x: 1, y: -4.2, height: 5.2, yaw: 15, tilt: 18, horizontal: 90, vertical: 40, axisSpl: 105 },
      { id: 3, model: 'C', group: '补声', on: false, x: 1.5, y: 0, height: 2.4, yaw: 0, tilt: 18, horizontal: 110, vertical: 60, axisSpl: 96 },
    ],
  }
}

function referenceSingle(speaker, scene, x, y) {
  const dx = x - speaker.x
  const dy = y - speaker.y
  const h = speaker.height - scene.ear
  const yaw = speaker.yaw * Math.PI / 180
  const tilt = speaker.tilt * Math.PI / 180
  const distance = Math.hypot(dx, dy, h)
  const u = dx * Math.cos(yaw) + dy * Math.sin(yaw)
  const v = dy * Math.cos(yaw) - dx * Math.sin(yaw)
  const z = u * Math.cos(tilt) + h * Math.sin(tilt)
  const p = h * Math.cos(tilt) - u * Math.sin(tilt)
  const azimuth = Math.atan2(v, z) * 180 / Math.PI
  const elevation = Math.atan2(p, Math.hypot(v, z)) * 180 / Math.PI
  const offAxisLoss = speaker.horizontal === 360 && speaker.vertical === 180
    ? 0
    : 6 * ((azimuth / (speaker.horizontal / 2)) ** 2 + (elevation / (speaker.vertical / 2)) ** 2)
  const distanceLoss = 20 * Math.log10(distance)
  return {
    level: speaker.axisSpl + scene.systemLevelDb - distanceLoss - offAxisLoss,
    distance,
    distanceLoss,
    offAxisLoss,
  }
}

function referenceTotal(speakers, scene, x, y) {
  const levels = speakers.filter((speaker) => speaker.on
    && Number.isFinite(speaker.horizontal) && speaker.horizontal > 0
    && Number.isFinite(speaker.vertical) && speaker.vertical > 0)
    .map((speaker) => referenceSingle(speaker, scene, x, y).level)
  if (!levels.length) return -Infinity
  const maximum = Math.max(...levels)
  const energy = levels.reduce((sum, level) => sum + 10 ** ((level - maximum) / 10), 0)
  return maximum + 10 * Math.log10(energy)
}

function referenceAudienceStats(scene) {
  const step = Math.max(0.1, scene.length / 200, scene.width / 150)
  const columns = Math.ceil(scene.length / step)
  const rows = Math.ceil(scene.width / step)
  const stepX = scene.length / columns
  const stepY = scene.width / rows
  const front = Math.max(0, Math.min(scene.length, scene.front))
  const rear = Math.max(0, Math.min(scene.length, scene.rear))
  const totalArea = Math.max(0, rear - front) * scene.width
  const result = { coverage: '0%', maxSpl: '—', minSpl: '—', spreadDb: '—' }
  if (!totalArea) return result
  const firstColumn = Math.max(0, Math.floor(front / stepX))
  const lastColumn = Math.min(columns - 1, Math.ceil(rear / stepX) - 1)
  let coveredArea = 0
  let maximum = -Infinity
  let minimum = Infinity
  for (let row = 0; row < rows; row += 1) {
    const y = scene.width / 2 - (row + 0.5) * stepY
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const x = (column + 0.5) * stepX
      const overlap = Math.min((column + 1) * stepX, rear) - Math.max(column * stepX, front)
      if (overlap <= 0) continue
      const level = referenceTotal(scene.speakers, scene, x, y)
      if (level >= scene.target) coveredArea += overlap * stepY
      if (!Number.isFinite(level)) continue
      if (level > maximum) maximum = level
      if (level < minimum) minimum = level
    }
  }
  if (coveredArea) result.coverage = `${(coveredArea * 100 / totalArea).toFixed(1)}%`
  if (Number.isFinite(maximum) && Number.isFinite(minimum)) {
    result.maxSpl = maximum.toFixed(1)
    result.minSpl = minimum.toFixed(1)
    result.spreadDb = (maximum - minimum).toFixed(1)
  }
  return result
}

function setOnly(scene, ids) {
  for (const speaker of scene.speakers) speaker.on = ids.includes(speaker.id)
}

function sideProfilePoints(harness, dark = false) {
  const color = dark ? '#36393f' : '#e8ebf0'
  const profile = harness.calls.fillPaths.filter((item) => item.color === color).at(-1)
  assert(profile, 'side preview paints a distinct enclosure profile')
  return profile.points
}

function profileCenter(points) {
  const total = points.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0])
  return [total[0] / points.length, total[1] / points.length]
}

function profileBounds(points) {
  return {
    left: Math.min(...points.map((point) => point[0])),
    right: Math.max(...points.map((point) => point[0])),
    top: Math.min(...points.map((point) => point[1])),
    bottom: Math.max(...points.map((point) => point[1])),
  }
}

function sideSpeakerY(height, cssHeight) {
  const ground = cssHeight - 61
  const scale = (ground - 48 - 8) / Math.max(7.2, height + 0.2)
  return ground - height * scale
}

function mapRect(field) {
  const rect = field.calls.fieldRect
  assert(rect, 'the field border was drawn for coordinate sampling')
  return {
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
    width: rect.width,
    height: rect.height,
  }
}

function pixelForWorld(scene, field, x, y) {
  const rect = mapRect(field)
  return {
    x: rect.left + x / scene.length * rect.width,
    y: rect.top + (scene.width / 2 - y) / scene.width * rect.height,
  }
}

function findMapYawHit(field, harness, scene) {
  const speaker = scene.speakers.find((item) => item.id === scene.selectedId)
  const center = pixelForWorld(scene, harness, speaker.x, speaker.y)
  const angle = -speaker.yaw * Math.PI / 180
  for (let radius = 23; radius <= 62; radius += 1) {
    const x = center.x + Math.cos(angle) * radius
    const y = center.y + Math.sin(angle) * radius
    const hit = field.hit(x, y)
    if (hit && hit.mode === 'yaw') return { hit, center, radius }
  }
  return null
}

function audiencePixel(harness, scene, x, y) {
  const point = pixelForWorld(scene, harness, x, y)
  const pixelX = Math.floor(point.x * harness.canvas.width / harness.cssWidth)
  const pixelY = Math.floor(point.y * harness.canvas.height / harness.cssHeight)
  const offset = (pixelY * harness.canvas.width + pixelX) * 4
  return [...harness.calls.lastFullImage.subarray(offset, offset + 3)]
}

const centeredMapCases = [
  { length: 20, width: 12, cssWidth: 390, cssHeight: 250, name: '20×12 regular' },
  { length: 5, width: 5, cssWidth: 288, cssHeight: 230, name: '5×5 narrow' },
  { length: 8, width: 5, cssWidth: 343, cssHeight: 230, name: '8×5 regular' },
  { length: 100, width: 40, cssWidth: 320, cssHeight: 190, name: '100×40 wide' },
  { length: 24, width: 3, cssWidth: 286, cssHeight: 190, name: '24×3 short-height' },
  { length: 5, width: 12, cssWidth: 288, cssHeight: 230, name: '5×12 tall' },
  { length: 20, width: 12, cssWidth: 288, cssHeight: 190, name: '20×12 narrow' },
]
for (const testCase of centeredMapCases) {
  const centeredScene = makeScene()
  centeredScene.length = testCase.length
  centeredScene.width = testCase.width
  centeredScene.front = Math.min(1, testCase.length / 4)
  centeredScene.rear = testCase.length - Math.min(1, testCase.length / 4)
  centeredScene.seatX = testCase.length * 0.8
  centeredScene.seatY = testCase.width * 0.35
  centeredScene.selectedId = 1
  centeredScene.speakers = [{ ...centeredScene.speakers[0], x: testCase.length / 2, y: 0, yaw: 0, on: true }]
  const centeredHarness = makeCanvas(testCase.cssWidth, testCase.cssHeight)
  const centeredField = createField(centeredHarness.canvas, testCase.cssWidth, testCase.cssHeight, 2)
  centeredField.render(centeredScene, false)
  const rect = mapRect(centeredHarness)
  const rightMargin = testCase.cssWidth - rect.right
  const bottomMargin = testCase.cssHeight - rect.bottom
  assert(Math.abs(rect.left - rightMargin) < 0.05,
    `${testCase.name} field has equal left/right margins`)
  assert(Math.abs(rect.top - bottomMargin) < 0.05,
    `${testCase.name} field has equal top/bottom margins`)
  assert(Math.abs(rect.width / testCase.length - rect.height / testCase.width) < 0.0001,
    `${testCase.name} field uses one physical scale on both axes`)
  assert(rect.left >= 0 && rect.top >= 0 && rect.right <= testCase.cssWidth && rect.bottom <= testCase.cssHeight,
    `${testCase.name} border stays inside the canvas edges`)
  assert(centeredHarness.calls.linePoints.every(([x, y]) => (
    x >= rect.left - 0.05 && x <= rect.right + 0.05
    && y >= rect.top - 0.05 && y <= rect.bottom + 0.05
  )), `${testCase.name} grid ticks and contours stay inside the field border`)

  const centerPoint = pixelForWorld(centeredScene, centeredHarness, testCase.length / 2, 0)
  assert(Math.abs(centerPoint.x - testCase.cssWidth / 2) < 0.05
    && Math.abs(centerPoint.y - testCase.cssHeight / 2) < 0.05,
  `${testCase.name} world center maps to the canvas center`)
  assert.deepEqual(centeredField.position(testCase.cssWidth / 2, testCase.cssHeight / 2), {
    x: testCase.length / 2, y: 0,
  }, `${testCase.name} center position remains invertible`)
  assert.equal(centeredField.hit(testCase.cssWidth / 2, testCase.cssHeight / 2).id, 1,
    `${testCase.name} center speaker remains hittable`)
  for (const x of [0, testCase.length]) for (const y of [-testCase.width / 2, testCase.width / 2]) {
    const edge = pixelForWorld(centeredScene, centeredHarness, x, y)
    assert.deepEqual(centeredField.position(edge.x, edge.y), { x, y },
      `${testCase.name} room edge maps to its exact world coordinate`)
  }
  for (const label of centeredHarness.calls.labelPoints) {
    const bounds = textBounds(label)
    assert(bounds.left >= 0 && bounds.right <= testCase.cssWidth
      && bounds.top >= 0 && bounds.bottom <= testCase.cssHeight,
    `${testCase.name} axis and room labels stay inside the canvas`)
  }
  if (testCase.length === 24 && testCase.width === 3) {
    const verticalTicks = centeredHarness.calls.labelPoints.filter((label) => (
      label.align === 'right' && label.baseline === 'middle'
      && ['1.5 m', '0', '−1.5 m'].includes(label.text)
    ))
    assert.equal(verticalTicks.length, 3, 'the short field keeps all three vertical scale labels')
    for (let first = 0; first < verticalTicks.length; first += 1) {
      for (let second = first + 1; second < verticalTicks.length; second += 1) {
        assert(!boundsIntersect(textBounds(verticalTicks[first]), textBounds(verticalTicks[second])),
          'short-field vertical scale labels do not overlap')
      }
    }
  }
}

function blendedRgb(base, foreground, amount) {
  return [16, 8, 0].map((shift) => {
    const baseChannel = Number.parseInt(base.slice(1), 16) >>> shift & 255
    const foregroundChannel = Number.parseInt(foreground.slice(1), 16) >>> shift & 255
    return Math.round(baseChannel + (foregroundChannel - baseChannel) * amount)
  })
}

const fieldHarness = makeCanvas()
const field = createField(fieldHarness.canvas, fieldHarness.cssWidth, fieldHarness.cssHeight, 3)
const scene = makeScene()
const combined = { ...scene, speakers: scene.speakers.map((speaker) => ({ ...speaker, on: true })) }
fieldHarness.canvasReads.width = 0
fieldHarness.canvasReads.height = 0
let output = field.render(combined, false)
assert.ok(fieldHarness.canvasReads.width <= 1, 'full heatmap paint does not reread backing width for each pixel')
assert.ok(fieldHarness.canvasReads.height <= 1, 'full heatmap paint does not reread backing height for each row')
assert.equal(fieldHarness.canvas.width, fieldHarness.cssWidth * 2, 'device scale is capped at two')
const combinedAudienceStats = referenceAudienceStats(combined)
assert.equal(output.coverage, combinedAudienceStats.coverage)
assert.equal(output.coverage, '95.2%')
assert.deepEqual(
  [output.maxSpl, output.minSpl, output.spreadDb],
  [combinedAudienceStats.maxSpl, combinedAudienceStats.minSpl, combinedAudienceStats.spreadDb],
  'audience extrema use the unrounded total SPL grid samples',
)
assert.equal(output.total, referenceTotal(combined.speakers, combined, 3, 0).toFixed(1))
assert.equal(output.total, '87.8')
assert.ok(Math.abs(output.targetDifference - (referenceTotal(combined.speakers, combined, 3, 0) - combined.target)) < 1e-9,
  'the readout retains the unrounded difference from the selected target')
assert.deepEqual(output.contributions.map((item) => item.id), [1, 2, 3], 'contribution order follows the scene')
assert.deepEqual(output.contributions.map((item) => item.level), ['72.6', '72.6', '87.5'])
const selectedMetrics = referenceSingle(combined.speakers[0], combined, 3, 0)
assert.equal(output.distance, selectedMetrics.distance.toFixed(1))
assert.equal(output.distanceLoss, selectedMetrics.distanceLoss.toFixed(1))
assert.equal(output.offAxisLoss, selectedMetrics.offAxisLoss.toFixed(1))
assert.equal(output.status, '高于目标 7.8 dB')
const initialSeatLabels = overlayByHeat.get(fieldHarness.canvas).calls.labels
assert(initialSeatLabels.includes('听音点 87.8 dB'), 'the idle canvas labels the listening-point SPL')
assert(!initialSeatLabels.some((label) => label.startsWith('x ')),
  'the idle canvas hides listening coordinates to avoid confusion with speaker coordinates')

const defaultSystemScene = createScene({ model: 'TS-803C', count: 1 })
const defaultSystemResult = createField(makeCanvas().canvas, 390, 250, 1).render(defaultSystemScene, false)
assert.equal(defaultSystemScene.systemLevelDb, -10)
assert.equal(defaultSystemResult.total, '90.7', 'the default −10 dB system level is included at the front listening point')
assert.deepEqual([defaultSystemResult.maxSpl, defaultSystemResult.minSpl, defaultSystemResult.spreadDb],
  ['92.6', '81.3', '11.3'], 'the default single-speaker audience range uses the same SPL sampling grid')

const sampled = makeScene()
const cases = [
  { name: 'A+B', ids: [1, 2], coverage: '89.8%' },
  { name: 'A', ids: [1], coverage: '64.3%' },
  { name: 'B', ids: [2], coverage: '64.3%' },
  { name: 'C', ids: [3], coverage: '11.7%' },
  { name: 'A+B+C', ids: [1, 2, 3], coverage: '95.2%' },
  { name: 'all off', ids: [], coverage: '0%' },
]
for (const testCase of cases) {
  setOnly(sampled, testCase.ids)
  output = field.render(sampled, false)
  const expectedArea = referenceAudienceStats(sampled)
  assert.equal(output.coverage, expectedArea.coverage, `${testCase.name} coverage agrees with an independent calculation`)
  assert.equal(output.coverage, testCase.coverage)
  assert.deepEqual([output.maxSpl, output.minSpl, output.spreadDb],
    [expectedArea.maxSpl, expectedArea.minSpl, expectedArea.spreadDb],
    `${testCase.name} audience extrema match the effective sample range`)
}

const readoutCacheScene = makeScene()
const readoutCacheField = createField(makeCanvas().canvas, 390, 250, 1)
readoutCacheField.render(readoutCacheScene, false)
function assertReadoutCacheMatchesFresh(label, fast = false) {
  const actual = readoutCacheField.render(readoutCacheScene, false, fast)
  const fresh = createField(makeCanvas().canvas, 390, 250, 1).render(readoutCacheScene, false, fast)
  assert.deepEqual(actual, fresh, label)
}
const originalCacheMin = Math.min
const originalCacheMax = Math.max
const originalCacheAtan2 = Math.atan2
let stableSceneMathCalls = 0
let stableSceneTrigCalls = 0
let seatOnlyOutput
Math.min = (...args) => { stableSceneMathCalls += 1; return originalCacheMin(...args) }
Math.max = (...args) => { stableSceneMathCalls += 1; return originalCacheMax(...args) }
Math.atan2 = (...args) => { stableSceneTrigCalls += 1; return originalCacheAtan2(...args) }
try {
  readoutCacheScene.seatX = 4.2
  seatOnlyOutput = readoutCacheField.render(readoutCacheScene, false)
} finally {
  Math.min = originalCacheMin
  Math.max = originalCacheMax
  Math.atan2 = originalCacheAtan2
}
const freshSeatOnlyOutput = createField(makeCanvas().canvas, 390, 250, 1).render(readoutCacheScene, false)
assert.deepEqual(seatOnlyOutput, freshSeatOnlyOutput, 'seat-only readout keeps audience statistics equal to a fresh field')
assert(stableSceneMathCalls < 1000, 'seat-only updates do not rescan the audience grid for coverage')
assert(stableSceneTrigCalls < 100, 'seat-only updates reuse the unchanged midline readout')
readoutCacheScene.speakers[0].group = '延时'
assertReadoutCacheMatchesFresh('group-only readout matches a fresh field')
readoutCacheScene.speakers[0].x += 0.1
assertReadoutCacheMatchesFresh('speaker-position changes rebuild audience statistics')
readoutCacheScene.speakers[1].on = false
assertReadoutCacheMatchesFresh('speaker activation changes rebuild audience statistics')
readoutCacheScene.systemLevelDb = -6
assertReadoutCacheMatchesFresh('system power changes rebuild audience statistics')
readoutCacheScene.front = 4
assertReadoutCacheMatchesFresh('front-row changes rebuild audience statistics')
readoutCacheScene.rear = 16
assertReadoutCacheMatchesFresh('rear-row changes rebuild audience statistics')
readoutCacheScene.target = 82
assertReadoutCacheMatchesFresh('target changes rebuild audience statistics')
readoutCacheScene.speakers[0].y += 0.1
assertReadoutCacheMatchesFresh('fast drag preview matches a fresh field', true)
assertReadoutCacheMatchesFresh('final exact render after fast preview matches a fresh field')

const systemSingle = makeScene()
systemSingle.speakers = [{ ...systemSingle.speakers[0] }]
const systemSingleHarness = makeCanvas()
const systemSingleField = createField(systemSingleHarness.canvas, systemSingleHarness.cssWidth, systemSingleHarness.cssHeight, 1)
const ratedSingle = systemSingleField.render(systemSingle, false)
systemSingle.systemLevelDb = -10
const writesBeforeLevelChange = systemSingleHarness.calls.fullImageWrites
const reducedSingle = systemSingleField.render(systemSingle, false)
assert.equal(systemSingleHarness.calls.fullImageWrites, writesBeforeLevelChange + 1,
  'changing the system level recalculates the cached heat grid')
assert.equal(reducedSingle.total, referenceTotal(systemSingle.speakers, systemSingle, systemSingle.seatX, systemSingle.seatY).toFixed(1))
assert.equal(Number((Number(ratedSingle.total) - Number(reducedSingle.total)).toFixed(1)), 10,
  'one active speaker receives the system offset exactly once')
const reducedSingleStats = referenceAudienceStats(systemSingle)
assert.deepEqual([reducedSingle.maxSpl, reducedSingle.minSpl, reducedSingle.spreadDb],
  [reducedSingleStats.maxSpl, reducedSingleStats.minSpl, reducedSingleStats.spreadDb],
  'single-speaker audience extrema include the system level')
const freshReducedHarness = makeCanvas()
const freshReduced = createField(freshReducedHarness.canvas, freshReducedHarness.cssWidth, freshReducedHarness.cssHeight, 1)
  .render(systemSingle, false)
assert.deepEqual(reducedSingle, freshReduced, 'level refresh readout matches a fresh field')
assert.deepEqual(systemSingleHarness.calls.lastFullImage, freshReducedHarness.calls.lastFullImage,
  'level refresh heatmap matches a fresh field')

const systemMulti = makeScene()
systemMulti.speakers = systemMulti.speakers.slice(0, 2).map((speaker) => ({ ...speaker, on: true }))
const systemMultiField = createField(makeCanvas().canvas, 390, 250, 1)
const ratedMulti = systemMultiField.render(systemMulti, false)
systemMulti.systemLevelDb = -12
const reducedMulti = systemMultiField.render(systemMulti, false)
assert.equal(reducedMulti.total, referenceTotal(systemMulti.speakers, systemMulti, systemMulti.seatX, systemMulti.seatY).toFixed(1))
assert.equal(Number((Number(ratedMulti.total) - Number(reducedMulti.total)).toFixed(1)), 12,
  'a shared system offset applies once to each active speaker before multi-speaker summation')
assert.deepEqual(reducedMulti.contributions.map((item) => item.level),
  systemMulti.speakers.map((speaker) => referenceSingle(speaker, systemMulti, systemMulti.seatX, systemMulti.seatY).level.toFixed(1)))
const reducedMultiStats = referenceAudienceStats(systemMulti)
assert.equal(reducedMulti.coverage, reducedMultiStats.coverage)
assert.notEqual(reducedMulti.midline, ratedMulti.midline,
  'the system level changes the target-crossing range on the center line')
systemMulti.speakers.forEach((speaker) => { speaker.on = false })
const systemOff = systemMultiField.render(systemMulti, false)
assert.deepEqual([systemOff.coverage, systemOff.maxSpl, systemOff.minSpl, systemOff.spreadDb], ['0%', '—', '—', '—'],
  'all-off scenes retain zero coverage and have no audience SPL extrema')

assert.deepStrictEqual(HEAT_COLORS, [
  '#654394', '#705ac5', '#526fde', '#348fea', '#21afd5', '#1bc2bc', '#35b66c', '#86c84b',
  '#c7d64a', '#f1d348', '#ffb139', '#fb8a34', '#f25b38', '#da3748', '#b32155', '#801848',
], 'the exported heat colors have the fixed UI palette order')
const boundaryScene = makeScene()
boundaryScene.front = 0
boundaryScene.rear = 20
boundaryScene.speakers = [{
  id: 1, on: true, x: 0.05, y: 5.95, height: 2.2, yaw: 0, tilt: 0,
  horizontal: 360, vertical: 180, axisSpl: 68,
}]
const boundaryHarness = makeCanvas()
const boundaryField = createField(boundaryHarness.canvas, boundaryHarness.cssWidth, boundaryHarness.cssHeight, 1)
boundaryField.render(boundaryScene, false)
assert.deepEqual(audiencePixel(boundaryHarness, boundaryScene, 0.05, 5.95),
  blendedRgb('#f8f9fc', HEAT_COLORS[2], 0.78), 'the exact −12 dB boundary begins the target-relative second color')
boundaryScene.systemLevelDb = -3
boundaryField.render(boundaryScene, false)
assert.deepEqual(audiencePixel(boundaryHarness, boundaryScene, 0.05, 5.95),
  blendedRgb('#f8f9fc', HEAT_COLORS[1], 0.78), 'a 3 dB level change crosses the exact −15 dB color boundary')

const allOn = makeScene()
allOn.speakers.forEach((speaker) => { speaker.on = true })
const expectedPoints = [
  [3, 0, '87.8'],
  [10, 0, '87.3'],
  [18, 0, '82.8'],
  [6, 5, '83.1'],
]
for (const [x, y, expected] of expectedPoints) {
  allOn.seatX = x
  allOn.seatY = y
  const result = field.render(allOn, false)
  assert.equal(result.total, referenceTotal(allOn.speakers, allOn, x, y).toFixed(1))
  assert.equal(result.total, expected)
  if (x === 6 && y === 5) {
    assert.ok(Number(result.contributions[0].level) > Number(result.contributions[1].level) + 3)
  }
}
assert.equal(allOn.speakers[0].on && allOn.speakers[1].on, true)
const aAtSide = referenceSingle(allOn.speakers[0], allOn, 6, 5).level
const bAtSide = referenceSingle(allOn.speakers[1], allOn, 6, 5).level
assert.ok(aAtSide > bAtSide + 3, 'position and yaw produce the expected left/right side-seat difference')

const missing = makeScene()
missing.speakers = [{ ...missing.speakers[0], horizontal: null, vertical: null }]
missing.seatX = 6
output = field.render(missing, false)
assert.equal(output.coverage, '0%')
assert.equal(output.midline, '—')
assert.equal(output.total, '—')
assert.equal(output.status, '无有效音箱')
assert.equal(Number.isFinite(output.targetDifference), false)
assert(overlayByHeat.get(fieldHarness.canvas).calls.labels.includes('听音点 — dB'),
  'a seat with no valid source shows no invented sound level')
assert(!overlayByHeat.get(fieldHarness.canvas).calls.labels.some((label) => label.startsWith('x ')),
  'an invalid idle readout does not expose unlabeled coordinates')
assert.deepEqual(output.contributions, [{ id: 1, level: '—' }])
assert.deepEqual([output.distance, output.distanceLoss, output.offAxisLoss], ['—', '—', '—'])

const missingAxisSpl = makeScene()
missingAxisSpl.speakers = [{ ...missingAxisSpl.speakers[0], axisSpl: null }]
output = field.render(missingAxisSpl, false)
assert.equal(output.coverage, '0%')
assert.equal(output.total, '—', 'an empty axis SPL is not coerced into 0 dB')
assert.deepEqual(output.contributions, [{ id: 1, level: '—' }])

const changedIdScene = makeScene()
changedIdScene.speakers = [{ ...changedIdScene.speakers[0] }]
const changedIdHarness = makeCanvas()
const changedIdField = createField(changedIdHarness.canvas, changedIdHarness.cssWidth, changedIdHarness.cssHeight, 1)
changedIdField.render(changedIdScene, false)
const beforeChangedId = changedIdHarness.calls.fullImageWrites
changedIdScene.speakers[0].id = 19
changedIdScene.selectedId = 19
output = changedIdField.render(changedIdScene, false)
assert.equal(changedIdHarness.calls.fullImageWrites, beforeChangedId,
  'changing only a speaker identity does not recalculate the heatmap')
assert.deepEqual(output.contributions.map((item) => item.id), [19])

const spherical = makeScene()
spherical.speakers = [{ ...spherical.speakers[0], x: 0, y: 0, height: 2.2, yaw: 0, tilt: 0, horizontal: 360, vertical: 180, axisSpl: 100 }]
spherical.seatX = 5
spherical.seatY = 2
const sphereField = createField(makeCanvas().canvas, 390, 250, 1)
const sphereFirst = sphereField.render(spherical, false)
assert.equal(sphereFirst.offAxisLoss, '0.0')
spherical.speakers[0].yaw = 137
spherical.speakers[0].tilt = 82
const sphereRotated = sphereField.render(spherical, false)
assert.equal(sphereRotated.offAxisLoss, '0.0')
assert.equal(sphereRotated.total, sphereFirst.total, '360° × 180° coverage ignores orientation')
spherical.speakers[0].vertical = 90
const oneAxisFull = sphereField.render(spherical, false)
assert.ok(Number(oneAxisFull.offAxisLoss) > 0, 'one full angular axis alone does not disable off-axis loss')

const barelyBelow = makeScene()
barelyBelow.speakers = [{ ...barelyBelow.speakers[0], x: 0, y: 0, height: 2.2, yaw: 0, tilt: 0, horizontal: 360, vertical: 180, axisSpl: 100 }]
barelyBelow.seatX = 1
barelyBelow.seatY = 0
barelyBelow.target = 96.999
const belowHarness = makeCanvas(390, 250)
const belowField = createField(belowHarness.canvas, 390, 250, 1)
const below = belowField.render(barelyBelow, false)
assert.ok(referenceTotal(barelyBelow.speakers, barelyBelow, barelyBelow.seatX, barelyBelow.seatY) < barelyBelow.target)
assert.equal(below.total, '97.0', 'display rounding can place the readout on the target while the strict internal result is below')
assert.equal(below.status, '低于目标 <0.1 dB')
belowField.preview(barelyBelow, false, 'seat')
assert(overlayByHeat.get(belowHarness.canvas).calls.labels.includes('听音点 97.0 dB'),
  'the stationary canvas keeps the listening-point SPL concise')
belowField.preview(barelyBelow, false, 'seat')
assert(overlayByHeat.get(belowHarness.canvas).calls.labels.includes('听音点 97.0 dB  低 <0.1')
  && overlayByHeat.get(belowHarness.canvas).calls.labels.includes('x 1.0 m · y +0.0 m'),
  'dragging the listening point expands its coordinates and preserves the low-under-0.1 dB status')

const hitScene = makeScene()
const hitHarness = makeCanvas()
const hitField = createField(hitHarness.canvas, hitHarness.cssWidth, hitHarness.cssHeight, 1)
hitField.render(hitScene, false)
const speakerPoint = pixelForWorld(hitScene, hitHarness, 1, 4.2)
const speakerHit = hitField.hit(speakerPoint.x, speakerPoint.y)
assert.equal(speakerHit.id, 1)
assert.equal(speakerHit.x, 1)
assert.equal(speakerHit.y, 4.2)
const seatPoint = pixelForWorld(hitScene, hitHarness, hitScene.seatX, hitScene.seatY)
const seatHit = hitField.hit(seatPoint.x, seatPoint.y)
assert.equal(seatHit.id, null, 'a direct click on the current seat prioritizes seat placement over nearby speakers')
assert.equal(seatHit.x, 3)
assert.equal(seatHit.y, 0)
assert.deepEqual(hitField.position(seatPoint.x, seatPoint.y), { x: 3, y: 0 },
  'locked drags can map positions without a nearest-speaker hit lookup')
hitScene.seatX = 1.6
hitField.render(hitScene, false)
const closeSpeakerPoint = pixelForWorld(hitScene, hitHarness, 1.5, 0)
assert.equal(hitField.hit(closeSpeakerPoint.x, closeSpeakerPoint.y).id, 3,
  'a direct click on a speaker remains a speaker hit when it is nearer than the seat')
assert.equal(hitField.hit(0, 0), null, 'the plot margins do not report field coordinates')
assert.equal(hitField.position(0, 0), null, 'position lookup stays within the stage rectangle')

const mapControlScene = createScene({ model: 'TS-803C', count: 1 })
mapControlScene.seatX = 8
const mapControlHarness = makeCanvas(343, 262)
const mapControlField = createField(mapControlHarness.canvas, 343, 262, 2)
mapControlField.render(mapControlScene, false)
assert.equal(findMapYawHit(mapControlField, mapControlHarness, mapControlScene), null,
  'field render hides the map yaw handle by default')
mapControlField.render(mapControlScene, false, false, true)
const visibleMapYaw = findMapYawHit(mapControlField, mapControlHarness, mapControlScene)
assert(visibleMapYaw, 'passing true to field render exposes the map yaw handle')
const requestedYaw = 12
const adjustedMapYaw = visibleMapYaw.hit.turn(
  visibleMapYaw.center.x + Math.cos(requestedYaw * Math.PI / 180) * visibleMapYaw.radius,
  visibleMapYaw.center.y - Math.sin(requestedYaw * Math.PI / 180) * visibleMapYaw.radius,
)
assert(Math.abs(adjustedMapYaw - requestedYaw) < 1,
  'the explicitly enabled map yaw handle still adjusts speaker direction')

const barScene = makeScene()
const barHarness = makeCanvas(343, 262)
const barField = createField(barHarness.canvas, 343, 262, 2)
barField.render(barScene, false)
const barOverlay = overlayByHeat.get(barHarness.canvas)
const fullLinesBefore = barOverlay.calls.lineTo
barField.preview(barScene, false, null, true)
const fullLines = barOverlay.calls.lineTo - fullLinesBefore
const moveLinesBefore = barOverlay.calls.lineTo
const moveLabelsBefore = barOverlay.calls.labels.length
barField.preview(barScene, false, 'move', true)
assert.deepEqual(barOverlay.calls.clearRects.at(-1), { x: 0, y: 0, width: 343, height: 262 },
  'moving the same speaker clears only the map, preserving the angle bar')
assert(barOverlay.calls.lineTo - moveLinesBefore < fullLines,
  'moving the same speaker issues fewer path commands than a full overlay draw')
assert(!barOverlay.calls.labels.slice(moveLabelsBefore).includes('水平朝向'),
  'moving the same speaker does not redraw the unchanged angle bar')

function expectBarRedraw(dark, reason) {
  const labelsBefore = barOverlay.calls.labels.length
  barField.preview(barScene, dark, 'move', true)
  assert.deepEqual(barOverlay.calls.clearRects.at(-1), { x: 0, y: 0, width: 343, height: 358 }, reason)
  assert(barOverlay.calls.labels.slice(labelsBefore).includes('水平朝向'), reason)
}

barScene.selectedId = 2
expectBarRedraw(false, 'changing the selected speaker redraws the angle bar')
barScene.speakers[1].yaw += 10
expectBarRedraw(false, 'changing the selected speaker yaw redraws the angle bar')
barScene.speakers[1].tilt += 2
expectBarRedraw(false, 'changing the selected speaker tilt redraws the angle bar')
barScene.speakers[1].height += 0.1
expectBarRedraw(false, 'changing the selected speaker height redraws the angle bar')
barScene.ear += 0.1
expectBarRedraw(false, 'changing ear height redraws the height scale')
expectBarRedraw(true, 'changing the theme redraws the angle bar')
barField.preview(barScene, true, 'tilt', true)
expectBarRedraw(true, 'leaving an active angle control redraws its neutral state')

const movingTagScene = makeScene()
movingTagScene.selectedId = 2
const movingTagSpeaker = movingTagScene.speakers[1]
const movingTagHarness = makeCanvas(343, 262)
const movingTagField = createField(movingTagHarness.canvas, 343, 262, 2)
movingTagField.render(movingTagScene, false)
const movingTagOverlay = overlayByHeat.get(movingTagHarness.canvas)
function expectMovingSpeakerTag(y, reason) {
  movingTagSpeaker.x = 2.2
  movingTagSpeaker.y = y
  const labelsBefore = movingTagOverlay.calls.labels.length
  movingTagField.preview(movingTagScene, false, 'move', true)
  const labels = movingTagOverlay.calls.labels.slice(labelsBefore)
  const coordinates = `x 2.2 m · y ${y >= 0 ? '+' : '−'}${Math.abs(y).toFixed(1)} m`
  assert.equal(labels.filter((label) => /^音箱 #/.test(label)).length, 1, reason)
  assert(labels.includes('音箱 #2') && labels.includes(coordinates)
    && !labels.some((label) => /^听音点 /.test(label)), reason)
}
expectMovingSpeakerTag(0.8, 'moving second speaker shows a uniquely identified positive coordinate tag')
expectMovingSpeakerTag(-0.8, 'moving second speaker distinguishes its negative coordinate from the seat')
Object.assign(movingTagSpeaker, { x: movingTagScene.length, y: movingTagScene.width / 2 })
const edgeTagStart = movingTagOverlay.calls.labels.length
movingTagField.preview(movingTagScene, false, 'move', true)
const edgeTagPoint = movingTagOverlay.calls.labelPoints.slice(edgeTagStart)
  .find((item) => item.text === 'x 20.0 m · y +6.0 m')
assert(edgeTagPoint, 'edge speaker keeps a coordinate tag')
const edgeTagWidth = movingTagOverlay.context.measureText(edgeTagPoint.text).width + 14
assert(edgeTagPoint.x - edgeTagWidth / 2 >= 4
  && edgeTagPoint.x + edgeTagWidth / 2 <= movingTagOverlay.cssWidth - 4
  && edgeTagPoint.y - 22 >= 4
  && edgeTagPoint.y + 14 <= movingTagOverlay.cssHeight - 4,
'corner speaker tag remains inside the overlay canvas')
const fastMoveTagStart = movingTagOverlay.calls.labels.length
movingTagField.render(movingTagScene, false, true, true, 'move')
assert(movingTagOverlay.calls.labels.slice(fastMoveTagStart).includes('音箱 #2')
  && movingTagOverlay.calls.labels.slice(fastMoveTagStart).includes('x 20.0 m · y +6.0 m'),
'the 120 ms fast render keeps the active move coordinate tag')
const releasedTagStart = movingTagOverlay.calls.labels.length
movingTagField.render(movingTagScene, false, false, true, null)
const releasedTagLabels = movingTagOverlay.calls.labels.slice(releasedTagStart)
assert(!releasedTagLabels.includes('音箱 #2')
  && releasedTagLabels.some((label) => /^听音点 .* dB$/.test(label))
  && !releasedTagLabels.some((label) => label.startsWith('x ')),
  'the final render returns to a compact listening-point readout without coordinates')

const nearSeatScene = makeScene()
nearSeatScene.seatX = nearSeatScene.speakers[0].x + 0.3
nearSeatScene.seatY = nearSeatScene.speakers[0].y + 0.2
const nearSeatHarness = makeCanvas(343, 262)
const nearSeatField = createField(nearSeatHarness.canvas, 343, 262, 2)
nearSeatField.render(nearSeatScene, false)
const nearSeatOverlay = overlayByHeat.get(nearSeatHarness.canvas)
let nearSeatLabelsStart = nearSeatOverlay.calls.labels.length
nearSeatField.preview(nearSeatScene, false, 'seat')
let nearSeatLabels = nearSeatOverlay.calls.labels.slice(nearSeatLabelsStart)
assert(nearSeatLabels.some((label) => /^听音点 .* dB/.test(label))
  && nearSeatLabels.some((label) => label.startsWith('x '))
  && !nearSeatLabels.some((label) => /^音箱 #/.test(label)),
  'a nearby speaker does not change the listening-point tag identity while dragging the seat')
nearSeatLabelsStart = nearSeatOverlay.calls.labels.length
nearSeatField.render(nearSeatScene, false, false, true, null)
nearSeatLabels = nearSeatOverlay.calls.labels.slice(nearSeatLabelsStart)
assert(nearSeatLabels.some((label) => /^听音点 .* dB$/.test(label))
  && !nearSeatLabels.some((label) => label.startsWith('x ')),
  'releasing a nearby seat drag hides its coordinates again')

const edgeBarScene = makeScene()
Object.assign(edgeBarScene, { length: 5, width: 40, front: 0.5, rear: 4.5, seatX: 4, seatY: 0 })
edgeBarScene.speakers = [{ ...edgeBarScene.speakers[0], x: 1, y: -20, yaw: -90 }]
const edgeBarHarness = makeCanvas(320, 190)
const edgeBarField = createField(edgeBarHarness.canvas, 320, 190, 1)
edgeBarField.render(edgeBarScene, false)
const edgeBarOverlay = overlayByHeat.get(edgeBarHarness.canvas)
const edgePathsBefore = edgeBarOverlay.calls.strokePaths.length
edgeBarField.preview(edgeBarScene, false, 'move', true)
const edgeArrow = edgeBarOverlay.calls.strokePaths.slice(edgePathsBefore)
  .find((path) => path.color === '#007aff' && path.points.length === 6 && path.points[0][1] > 150)
assert(edgeArrow && edgeArrow.points.every((point) => point[1] < 189),
  'a downward arrow without room for its handle stays above the preserved angle bar')

const previewScene = makeScene()
const previewHarness = makeCanvas(343, 262)
const previewField = createField(previewHarness.canvas, 343, 262, 2)
previewField.render(previewScene, false)
const previewOverlay = overlayByHeat.get(previewHarness.canvas)
const heatWritesBeforePreview = previewHarness.calls.fullImageWrites + previewHarness.calls.dirtyImageWrites
const heatPixelsBeforePreview = previewHarness.calls.writtenPixels
const overlayClearsBeforePreview = previewOverlay.calls.clears
previewScene.speakers[0].x += 0.5
previewScene.seatX = 5
const previewSnapshot = JSON.stringify(previewScene)
const originalPreviewHypot = Math.hypot
const originalPreviewLog10 = Math.log10
let previewHypotCalls = 0
let previewLog10Calls = 0
Math.hypot = (...args) => { previewHypotCalls += 1; return originalPreviewHypot(...args) }
Math.log10 = (...args) => { previewLog10Calls += 1; return originalPreviewLog10(...args) }
try {
  previewField.preview(previewScene, false)
} finally {
  Math.hypot = originalPreviewHypot
  Math.log10 = originalPreviewLog10
}
assert.equal(JSON.stringify(previewScene), previewSnapshot, 'preview does not modify scene data')
assert.equal(previewHypotCalls, 0, 'preview does not evaluate acoustic distances')
assert.equal(previewLog10Calls, 0, 'preview does not evaluate acoustic levels')
assert.equal(previewHarness.calls.fullImageWrites + previewHarness.calls.dirtyImageWrites, heatWritesBeforePreview,
  'preview performs no heat-canvas image writes')
assert.equal(previewHarness.calls.writtenPixels, heatPixelsBeforePreview, 'preview transfers zero heat pixels')
assert.equal(previewOverlay.calls.clears, overlayClearsBeforePreview + 1, 'preview redraws only the transparent control canvas')

const seatPreviewScene = createScene({ model: 'TS-803C', count: 1 })
const seatPreviewHarness = makeCanvas(343, 262)
const seatPreviewField = createField(seatPreviewHarness.canvas, 343, 262, 2)
seatPreviewField.render(seatPreviewScene, false)
const seatPreviewOverlay = overlayByHeat.get(seatPreviewHarness.canvas)
const seatPreviewWrites = seatPreviewHarness.calls.fullImageWrites + seatPreviewHarness.calls.dirtyImageWrites
const seatPreviewPixels = seatPreviewHarness.calls.writtenPixels
seatPreviewScene.seatX = 4.2
seatPreviewScene.seatY = -0.6
const expectedSeatPreview = referenceTotal(seatPreviewScene.speakers, seatPreviewScene, 4.2, -0.6)
const originalSeatPreviewHypot = Math.hypot
const originalSeatPreviewLog10 = Math.log10
let seatPreviewHypotCalls = 0
let seatPreviewLog10Calls = 0
Math.hypot = (...args) => { seatPreviewHypotCalls += 1; return originalSeatPreviewHypot(...args) }
Math.log10 = (...args) => { seatPreviewLog10Calls += 1; return originalSeatPreviewLog10(...args) }
try {
  seatPreviewField.preview(seatPreviewScene, false, 'seat')
} finally {
  Math.hypot = originalSeatPreviewHypot
  Math.log10 = originalSeatPreviewLog10
}
const seatPreviewLevel = seatPreviewOverlay.calls.labels.find((text) => text.startsWith('听音点 ' + expectedSeatPreview.toFixed(1) + ' dB  '))
assert(seatPreviewLevel, 'seat drag preview refreshes the SPL and target difference line')
assert(seatPreviewOverlay.calls.labels.includes('x 4.2 m · y −0.6 m'),
  'seat drag preview refreshes both coordinate values on the second line')
assert.equal(seatPreviewHypotCalls, 2, 'seat drag preview evaluates only the selected point for one active speaker')
assert.equal(seatPreviewLog10Calls, 2, 'seat drag preview computes only one source level and its one-source sum')
assert.equal(seatPreviewHarness.calls.fullImageWrites + seatPreviewHarness.calls.dirtyImageWrites, seatPreviewWrites,
  'seat drag preview does not recalculate or write the heatmap')
assert.equal(seatPreviewHarness.calls.writtenPixels, seatPreviewPixels, 'seat drag preview transfers no heat pixels')

const heatRefreshScene = makeScene()
const fastHarness = makeCanvas(343, 262)
const fastHeatField = createField(fastHarness.canvas, 343, 262, 2)
fastHeatField.render(heatRefreshScene, false)
const heatWritesBeforeFast = fastHarness.calls.fullImageWrites
heatRefreshScene.speakers[0].x += 0.1
const originalFill = Uint32Array.prototype.fill
const originalSet = Uint32Array.prototype.set
let fastFillCalls = 0
let fastSetCalls = 0
Uint32Array.prototype.fill = function countedFill(...args) {
  fastFillCalls += 1
  return originalFill.apply(this, args)
}
Uint32Array.prototype.set = function countedSet(...args) {
  fastSetCalls += 1
  return originalSet.apply(this, args)
}
try {
  fastHeatField.render(heatRefreshScene, false, true)
} finally {
  Uint32Array.prototype.fill = originalFill
  Uint32Array.prototype.set = originalSet
}
assert.ok(fastFillCalls > 100, 'fast heatmap uses bulk typed-array fills for scaled cell blocks')
assert.ok(fastSetCalls > 100, 'fast heatmap copies cached row blocks instead of looping over physical pixels')
assert.equal(fastHarness.calls.fullImageWrites, heatWritesBeforeFast + 1, 'fast refresh writes the heat raster once')

const releaseScene = makeScene()
releaseScene.speakers = [
  { ...releaseScene.speakers[0], x: 1, y: 0, on: true },
  { ...releaseScene.speakers[1], x: 8, y: 0, on: true },
]
releaseScene.seatX = 3
const releaseHarness = makeCanvas(343, 262)
const releaseField = createField(releaseHarness.canvas, 343, 262, 2)
releaseField.render(releaseScene, false)
releaseScene.speakers[0].x = 2
releaseField.preview(releaseScene, false)
releaseScene.seatX = 4
releaseField.preview(releaseScene, false)
releaseScene.speakers[0].x = 1
releaseScene.seatX = 5
const releaseResult = releaseField.render(releaseScene, false)
const freshReleaseHarness = makeCanvas(343, 262)
const freshReleaseResult = createField(freshReleaseHarness.canvas, 343, 262, 2).render(releaseScene, false)
assert.deepEqual(releaseResult, freshReleaseResult, 'release after several previews matches a fresh exact calculation')
assert.deepEqual(releaseHarness.calls.lastFullImage, freshReleaseHarness.calls.lastFullImage,
  'release heat bitmap matches fresh exact render after preview positions were skipped')

const rotationScene = makeScene()
const rotationHarness = makeCanvas(343, 262)
const rotationField = createField(rotationHarness.canvas, 343, 262, 2)
rotationField.render(rotationScene, false)
const dialX = ((343 - 94) / 2) * 0.24
const dialY = 262 + 49
const yawAngle = rotationScene.speakers[0].yaw * Math.PI / 180
const yawRadius = 15
const yawHandle = { x: dialX + Math.cos(yawAngle) * yawRadius, y: dialY - Math.sin(yawAngle) * yawRadius }
const yawHit = rotationField.hit(yawHandle.x, yawHandle.y)
assert.equal(yawHit.mode, 'yaw', 'the controls hit API exposes the horizontal rotation handle')
assert.equal(yawHit.id, rotationScene.selectedId)
const nextYaw = 25
rotationScene.speakers[0].yaw = yawHit.turn(
  dialX + Math.cos(nextYaw * Math.PI / 180) * yawRadius,
  dialY - Math.sin(nextYaw * Math.PI / 180) * yawRadius,
)
assert.equal(Math.round(rotationScene.speakers[0].yaw), nextYaw)
const rotationHeatWrites = rotationHarness.calls.fullImageWrites
const rotationHeatPixels = rotationHarness.calls.writtenPixels
const originalRotationHypot = Math.hypot
const originalRotationLog10 = Math.log10
let rotationHypotCalls = 0
let rotationLog10Calls = 0
Math.hypot = (...args) => { rotationHypotCalls += 1; return originalRotationHypot(...args) }
Math.log10 = (...args) => { rotationLog10Calls += 1; return originalRotationLog10(...args) }
try {
  rotationField.preview(rotationScene, false)
} finally {
  Math.hypot = originalRotationHypot
  Math.log10 = originalRotationLog10
}
assert.equal(rotationHypotCalls, 0, 'rotation preview does not recalculate sound')
assert.equal(rotationLog10Calls, 0, 'rotation preview does not recalculate sound pressure')
assert.equal(rotationHarness.calls.fullImageWrites, rotationHeatWrites, 'rotation preview does not write the heat canvas')
assert.equal(rotationHarness.calls.writtenPixels, rotationHeatPixels, 'rotation preview transfers zero heat pixels')
const rotatedResult = rotationField.render(rotationScene, false)
const freshRotationHarness = makeCanvas(343, 262)
const freshRotatedResult = createField(freshRotationHarness.canvas, 343, 262, 2).render(rotationScene, false)
assert.deepEqual(rotatedResult, freshRotatedResult, 'release after rotating matches a fresh exact calculation')
assert.deepEqual(rotationHarness.calls.lastFullImage, freshRotationHarness.calls.lastFullImage,
  'release after rotating matches a fresh exact heat bitmap')

const topCabinetHarness = makeCanvas(288, 190)
drawSpeakerCabinet(topCabinetHarness.context, 82, 76, 0, 1, true, true, '#007aff')
const topCabinetOutline = topCabinetHarness.calls.fillPaths.find((item) => item.color === '#252b32').points
const zeroSideScene = makeScene()
zeroSideScene.speakers = [{ ...zeroSideScene.speakers[0], height: 5.2, tilt: 0 }]
const zeroSideHarness = makeCanvas(288, 190)
const zeroSideField = createField(zeroSideHarness.canvas, 288, 190, 1)
const zeroSideOverlay = overlayByHeat.get(zeroSideHarness.canvas)
zeroSideField.preview(zeroSideScene, false, 'height')
const zeroSideProfile = sideProfilePoints(zeroSideOverlay)
assert.notDeepEqual(zeroSideProfile, topCabinetOutline,
  'the 0° side preview uses an independent profile instead of the top-view cabinet icon')
const zeroSideBounds = profileBounds(zeroSideProfile)
assert(zeroSideBounds.bottom - zeroSideBounds.top > (zeroSideBounds.right - zeroSideBounds.left) * 1.4,
  'the side profile reads as a slim upright enclosure at 0°')
const zeroSideCenter = profileCenter(zeroSideProfile)
assert(Math.abs(zeroSideCenter[0] - 82) < 0.001, 'the side enclosure stays at the speaker cross-section x position')
assert(Math.abs(zeroSideCenter[1] - sideSpeakerY(5.2, 190)) < 0.001,
  'the side enclosure is centered on the height preview speaker position')
const zeroSideBaffle = zeroSideOverlay.calls.fillPaths
  .filter((item) => item.color === '#007aff' && item.points.length === 4).at(-1).points
assert(profileCenter(zeroSideBaffle)[0] > zeroSideCenter[0], 'the highlighted baffle faces right toward the listener')
const zeroSideGrille = zeroSideOverlay.calls.strokePaths.filter((item) => item.color === '#d9edff'
  && item.points.length === 2)
assert(zeroSideGrille.length >= 3 && zeroSideGrille.every((item) => item.points[0][0] > zeroSideCenter[0]),
  'the right-facing baffle has a visible grille')

for (const height of [2.2, 7]) {
  zeroSideScene.speakers[0].height = height
  zeroSideField.preview(zeroSideScene, false, 'height')
  const profile = sideProfilePoints(zeroSideOverlay)
  const bounds = profileBounds(profile)
  const center = profileCenter(profile)
  assert(Math.abs(center[1] - sideSpeakerY(height, 190)) < 0.001,
    `the ${height.toFixed(1)} m side profile follows the selected speaker height`)
  if (height === 2.2) {
    assert(bounds.bottom < 190 - 61, 'the low-height profile stays above the ground baseline in a 190 px preview')
  } else {
    assert(bounds.top > 42, 'the 7 m profile stays clear of the side preview headings in a 190 px preview')
  }
}

const heightScene = makeScene()
const heightHarness = makeCanvas(288, 230)
const heightField = createField(heightHarness.canvas, 288, 230, 2)
heightField.render(heightScene, false)
const heightOverlay = overlayByHeat.get(heightHarness.canvas)
const minimumHeight = 2.2
const heightHandleX = 288 - 24
const heightHandleY = 230 + 82 - ((heightScene.speakers[0].height - minimumHeight) / (7 - minimumHeight)) * 68
const heightHit = heightField.hit(heightHandleX, heightHandleY)
assert.equal(heightHit.mode, 'height', 'the controls hit API exposes the vertical height slider')
assert.equal(heightHit.id, heightScene.selectedId)
heightScene.speakers[0].height = heightHit.turn(heightHandleX, heightHandleY - 12)
assert.equal(heightScene.speakers[0].height, 6, 'height slider changes speaker height in 0.1 m steps')
const heatWritesBeforeHeight = heightHarness.calls.fullImageWrites + heightHarness.calls.dirtyImageWrites
const heatPixelsBeforeHeight = heightHarness.calls.writtenPixels
heightScene.systemLevelDb = -6
const labelsBeforeHeightPreview = heightOverlay.calls.labels.length
const labelPointsBeforeHeightPreview = heightOverlay.calls.labelPoints.length
heightField.preview(heightScene, false, 'height')
const heightPreviewLabels = heightOverlay.calls.labels.slice(labelsBeforeHeightPreview)
const heightPreviewLabelPoints = heightOverlay.calls.labelPoints.slice(labelPointsBeforeHeightPreview)
const selectedContribution = referenceSingle(heightScene.speakers[0], heightScene, heightScene.seatX, heightScene.seatY)
assert.equal(heightHarness.calls.fullImageWrites + heightHarness.calls.dirtyImageWrites, heatWritesBeforeHeight,
  'height preview never writes the heat canvas')
assert.equal(heightHarness.calls.writtenPixels, heatPixelsBeforeHeight, 'height preview transfers zero heat pixels')
assert(heightOverlay.calls.labels.some((text) => text.includes(`单箱听音点 ${selectedContribution.level.toFixed(1)} dB`)),
  'height preview displays the selected speaker contribution at the listening point')
assert(heightOverlay.calls.labels.includes('高度测试 · 侧视示意'))
assert(heightOverlay.calls.labels.includes('音箱 6.0 m'))
assert(heightOverlay.calls.labels.includes('听音耳高 1.2 m'))
assert(heightOverlay.calls.labels.includes('水平朝向') && heightOverlay.calls.labels.includes('下倾'),
  'the height preview leaves the bottom angle controls available')
const pressedHeightProfile = sideProfilePoints(heightOverlay)
const pressedHeightCenter = profileCenter(pressedHeightProfile)
assert(Math.abs(pressedHeightCenter[1] - sideSpeakerY(6, heightHarness.cssHeight)) < 0.001,
  'the height drag preview moves the side enclosure with the speaker')
assert(heightOverlay.calls.dashes.some((dash) => dash[0] === 3 && dash[1] === 2)
  && heightOverlay.calls.dashes.some((dash) => dash.length === 0),
'the side preview keeps its dashed tilt arrow')
const ground = heightHarness.cssHeight - 61
const earY = ground - heightScene.ear * ((ground - 48 - 8) / 7.2)
assert(heightOverlay.calls.strokePaths.some((path) => path.points.length === 2
  && Math.abs(path.points[0][0] - 82) < 0.001
  && Math.abs(path.points[0][1] - sideSpeakerY(6, heightHarness.cssHeight)) < 0.001
  && Math.abs(path.points[1][0] - (heightHarness.cssWidth - 22 - 34 - 4)) < 0.001
  && Math.abs(path.points[1][1] - (earY - 4)) < 0.001),
'the solid ray to the listening point remains visible in the side preview')
assert(heightPreviewLabels.some((text) => text.startsWith('#1 ·'))
  && !heightPreviewLabelPoints.some((point) => point.text === '1' && Math.abs(point.x - 82) < 20),
  'the selected speaker number stays in the heading and is not repeated on the side enclosure')
let releasedHeightProfile
for (const height of [2.2, 2.5, 7]) {
  heightScene.speakers[0].height = height
  heightField.preview(heightScene, true, 'height')
  releasedHeightProfile = sideProfilePoints(heightOverlay, true)
  const profileCenterNow = profileCenter(releasedHeightProfile)
  assert(Math.abs(profileCenterNow[1] - sideSpeakerY(height, heightHarness.cssHeight)) < 0.001,
    `height preview positions the ${height.toFixed(1)} m side enclosure correctly`)
  assert(heightOverlay.calls.labels.includes(`音箱 ${height.toFixed(1)} m`),
    `height preview labels the ${height.toFixed(1)} m speaker height without overlap`)
  assert(heightOverlay.calls.labelPoints.every((point) => point.x >= 0 && point.x <= heightHarness.cssWidth),
    'height preview text remains inside a narrow overlay canvas')
}
const heightResult = heightField.render(heightScene, true)
heightField.preview(heightScene, true, 'height')
assert.deepEqual(sideProfilePoints(heightOverlay, true), releasedHeightProfile,
  'the height profile after release matches the last pressed preview position')
const freshHeightHarness = makeCanvas(288, 230)
const freshHeightResult = createField(freshHeightHarness.canvas, 288, 230, 2).render(heightScene, true)
assert.deepEqual(heightResult, freshHeightResult, 'height release readout matches a fresh exact calculation')
assert.deepEqual(heightHarness.calls.lastFullImage, freshHeightHarness.calls.lastFullImage,
  'height release heatmap matches a fresh exact render')

const tiltScene = makeScene()
const tiltHarness = makeCanvas(288, 230)
const tiltField = createField(tiltHarness.canvas, 288, 230, 2)
tiltField.render(tiltScene, false)
const tiltOverlay = overlayByHeat.get(tiltHarness.canvas)
const heatWritesBeforeTilt = tiltHarness.calls.fullImageWrites + tiltHarness.calls.dirtyImageWrites
const heatPixelsBeforeTilt = tiltHarness.calls.writtenPixels
tiltScene.systemLevelDb = -3
tiltField.preview(tiltScene, false, 'tilt')
const profilePointsAtInitialTilt = sideProfilePoints(tiltOverlay)
const profileCenterAtInitialTilt = profileCenter(profilePointsAtInitialTilt)
const angleSectionWidth = (288 - 94) / 2
const tiltDialX = angleSectionWidth + angleSectionWidth * 0.1
const tiltDialY = 230 + 34
const tiltDialRadius = Math.min(34, angleSectionWidth * 0.34)
const initialTilt = tiltScene.speakers[0].tilt * Math.PI / 180
const tiltHandleX = tiltDialX + Math.cos(initialTilt) * tiltDialRadius
const tiltHandleY = tiltDialY + Math.sin(initialTilt) * tiltDialRadius
const tiltHit = tiltField.hit(tiltHandleX, tiltHandleY)
assert.equal(tiltHit.mode, 'tilt', 'the controls hit API exposes the downward-tilt handle')
assert.equal(tiltHit.id, tiltScene.selectedId)
const nextTilt = 42
tiltScene.speakers[0].tilt = tiltHit.turn(
  tiltDialX + Math.cos(nextTilt * Math.PI / 180) * tiltDialRadius,
  tiltDialY + Math.sin(nextTilt * Math.PI / 180) * tiltDialRadius,
)
assert.equal(Math.round(tiltScene.speakers[0].tilt), nextTilt)
const expectedTiltContribution = referenceSingle(tiltScene.speakers[0], tiltScene, tiltScene.seatX, tiltScene.seatY)
tiltField.preview(tiltScene, true, 'tilt')
assert.equal(tiltHarness.calls.fullImageWrites + tiltHarness.calls.dirtyImageWrites, heatWritesBeforeTilt,
  'tilt preview never writes the heat canvas')
assert.equal(tiltHarness.calls.writtenPixels, heatPixelsBeforeTilt, 'tilt preview transfers zero heat pixels')
assert(tiltOverlay.calls.labels.includes('下倾测试 · 侧视示意'))
assert(tiltOverlay.calls.labels.some((text) => text.includes(`单箱听音点 ${expectedTiltContribution.level.toFixed(1)} dB`)),
  'tilt preview uses the updated tilt for the selected speaker contribution')
const profilePointsAtNewTilt = sideProfilePoints(tiltOverlay, true)
const profileCenterAtNewTilt = profileCenter(profilePointsAtNewTilt)
assert(Math.abs(profileCenterAtNewTilt[0] - profileCenterAtInitialTilt[0]) < 0.001
  && Math.abs(profileCenterAtNewTilt[1] - profileCenterAtInitialTilt[1]) < 0.001,
'tilting rotates the side enclosure around its acoustic center')
const tiltDelta = (nextTilt - 18) * Math.PI / 180
for (let index = 0; index < profilePointsAtInitialTilt.length; index += 1) {
  const [x, y] = profilePointsAtInitialTilt[index]
  const relativeX = x - profileCenterAtInitialTilt[0]
  const relativeY = y - profileCenterAtInitialTilt[1]
  const expectedX = profileCenterAtNewTilt[0] + relativeX * Math.cos(tiltDelta) - relativeY * Math.sin(tiltDelta)
  const expectedY = profileCenterAtNewTilt[1] + relativeX * Math.sin(tiltDelta) + relativeY * Math.cos(tiltDelta)
  assert(Math.abs(profilePointsAtNewTilt[index][0] - expectedX) < 0.001
    && Math.abs(profilePointsAtNewTilt[index][1] - expectedY) < 0.001,
  'positive tilt rotates every enclosure vertex clockwise around the speaker center')
}
const releasedTilt = tiltField.render(tiltScene, true)
tiltField.preview(tiltScene, true, 'tilt')
assert.deepEqual(sideProfilePoints(tiltOverlay, true), profilePointsAtNewTilt,
  'the tilt profile after release matches the last pressed preview angle')
const freshTiltHarness = makeCanvas(288, 230)
const freshTilt = createField(freshTiltHarness.canvas, 288, 230, 2).render(tiltScene, true)
assert.deepEqual(releasedTilt, freshTilt, 'tilt release readout matches a fresh exact calculation')
assert.deepEqual(tiltHarness.calls.lastFullImage, freshTiltHarness.calls.lastFullImage,
  'tilt release heatmap matches a fresh exact render')

const missingHeightScene = makeScene()
missingHeightScene.speakers[0].horizontal = null
const missingHeightHarness = makeCanvas(343, 262)
const missingHeightField = createField(missingHeightHarness.canvas, 343, 262, 1)
missingHeightField.render(missingHeightScene, false)
missingHeightField.preview(missingHeightScene, false, 'height')
assert(overlayByHeat.get(missingHeightHarness.canvas).calls.labels.some((text) => text.includes('单箱听音点 —')),
  'height preview shows no invented SPL for a speaker with missing coverage angles')

const offHeightScene = makeScene()
offHeightScene.speakers[0].on = false
const offHeightHarness = makeCanvas(343, 262)
const offHeightField = createField(offHeightHarness.canvas, 343, 262, 1)
offHeightField.render(offHeightScene, false)
offHeightField.preview(offHeightScene, false, 'height')
assert(overlayByHeat.get(offHeightHarness.canvas).calls.labels.some((text) => text.includes('单箱听音点 —')),
  'height preview shows no invented SPL for a switched-off selected speaker')
assert.equal(overlayByHeat.get(offHeightHarness.canvas).calls.fillPaths
  .filter((item) => item.color === '#e8ebf0').at(-1).alpha, 0.56,
'the independent side enclosure retains the disabled-speaker fade')

const multiHeightScene = makeScene()
multiHeightScene.selectedId = 2
const multiHeightHarness = makeCanvas(343, 262)
const multiHeightField = createField(multiHeightHarness.canvas, 343, 262, 1)
multiHeightField.render(multiHeightScene, false)
multiHeightField.preview(multiHeightScene, false, 'height')
const secondContribution = referenceSingle(multiHeightScene.speakers[1], multiHeightScene,
  multiHeightScene.seatX, multiHeightScene.seatY)
assert(overlayByHeat.get(multiHeightHarness.canvas).calls.labels.some((text) => (
  text.includes(`单箱听音点 ${secondContribution.level.toFixed(1)} dB`)
)), 'height preview reads the selected speaker in a multi-speaker scene')

const narrowScene = makeScene()
narrowScene.length = 100
narrowScene.width = 100
narrowScene.front = 3.01
narrowScene.rear = 3.09
narrowScene.speakers = [{
  id: 1, on: true, x: 1, y: 0, height: 2.2, yaw: 142, tilt: 58,
  horizontal: 360, vertical: 180, axisSpl: 200,
}]
const narrowField = createField(makeCanvas(288, 230).canvas, 288, 230, 1)
assert.equal(narrowField.render(narrowScene, false).coverage, '100.0%',
  'a narrow audience region gets area-weighted coverage even when no grid center falls inside it')

const narrowRows = makeScene()
narrowRows.front = 19.4
narrowRows.rear = 20
const narrowHarness = makeCanvas(288, 230)
createField(narrowHarness.canvas, narrowHarness.cssWidth, narrowHarness.cssHeight, 1).render(narrowRows, false)
const rearText = narrowHarness.calls.labelPoints.find((item) => item.text === '后排 20.0 m')
assert.ok(rearText)
const rearTextWidth = '后排 20.0 m'.length * 5.5
assert.ok(rearText.align === 'right'
  ? rearText.x - rearTextWidth >= 0
  : rearText.align === 'left'
    ? rearText.x + rearTextWidth <= narrowHarness.cssWidth
    : rearText.x + rearTextWidth / 2 <= narrowHarness.cssWidth,
  'the rear-row label stays inside a narrow canvas')
const frontText = narrowHarness.calls.labelPoints.find((item) => item.text === '前排 19.4 m')
assert.ok(frontText)
assert.equal(frontText.y - rearText.y, 16, 'short row spacing stacks labels only when both rows fit above the map')

function textBounds(label) {
  const textWidth = String(label.text).length * 5.5
  const textHeight = 12
  const left = label.align === 'right' ? label.x - textWidth
    : label.align === 'center' ? label.x - textWidth / 2 : label.x
  const top = label.baseline === 'top' ? label.y
    : label.baseline === 'middle' ? label.y - textHeight / 2
      : label.baseline === 'bottom' ? label.y - textHeight : label.y - textHeight * 0.8
  return { left, top, right: left + textWidth, bottom: top + textHeight }
}

function boundsIntersect(first, second) {
  return first.left < second.right && first.right > second.left
    && first.top < second.bottom && first.bottom > second.top
}

const coverageMapSpec = speakerSpec('TK-M10')
const edgeLabelScene = {
  length: 5, width: 5, front: 0.5, rear: 5, ear: 1.2, target: 98, systemLevelDb: -3,
  seatX: 3, seatY: 0, selectedId: 5,
  speakers: [
    { id: 1, group: '主扩', x: 0.3, y: -2.5, yaw: 45, tilt: 18, height: 5.2 },
    { id: 2, group: '主扩', x: 0.3, y: 2.5, yaw: -45, tilt: 18, height: 5.2 },
    { id: 3, group: '延时', x: 0, y: 0, yaw: 0, tilt: 18, height: 5.2 },
    { id: 4, group: '补声', x: 3.4, y: -2.5, yaw: 90, tilt: 18, height: 5.2 },
    { id: 5, group: '补声', x: 3.6, y: 2.5, yaw: -92, tilt: 3, height: 2.2 },
  ].map((speaker) => ({ ...speaker, model: 'TK-M10', on: true, ...coverageMapSpec })),
}
const edgeLabelHarness = makeCanvas(375, 217.5)
const edgeLabelField = createField(edgeLabelHarness.canvas, edgeLabelHarness.cssWidth, edgeLabelHarness.cssHeight, 1)
const edgeLabelReadout = edgeLabelField.render(edgeLabelScene, false)
assert.equal(edgeLabelReadout.coverage, '100.0%')
assert.equal(edgeLabelReadout.total, '110.8')
const frontRowLabel = edgeLabelHarness.calls.labelPoints.find((item) => item.text === '前排 0.5 m')
const middleZeroLabel = edgeLabelHarness.calls.labelPoints.find((item) => item.text === '0' && item.baseline === 'middle')
const bottomZeroLabel = edgeLabelHarness.calls.labelPoints.find((item) => item.text === '0' && item.baseline === 'top')
assert.ok(frontRowLabel && middleZeroLabel && bottomZeroLabel)
const edgeMapPoint = (x, y) => pixelForWorld(edgeLabelScene, edgeLabelHarness, x, y)
const labelSpeakers = edgeLabelScene.speakers.map((speaker) => {
  const point = edgeMapPoint(speaker.x, speaker.y)
  return { id: speaker.id, bounds: { left: point.x - 14, top: point.y - 14, right: point.x + 14, bottom: point.y + 14 } }
})
const frontLabelBox = textBounds(frontRowLabel)
const middleZeroBox = textBounds(middleZeroLabel)
assert(!boundsIntersect(frontLabelBox, labelSpeakers.find((speaker) => speaker.id === 2).bounds),
  'the front-row label clears the #2 cabinet marker at the upper field edge')
assert(!boundsIntersect(middleZeroBox, labelSpeakers.find((speaker) => speaker.id === 3).bounds),
  'the middle y-axis zero clears the center speaker marker')
const bottomZeroBox = textBounds(bottomZeroLabel)
const edgeLabelLayout = {
  bottom: pixelForWorld(edgeLabelScene, edgeLabelHarness, 0, -2.5).y,
}
assert.equal(bottomZeroBox.top - edgeLabelLayout.bottom, 16, 'the x-axis origin label sits 16px below the map edge')
assert(bottomZeroBox.bottom <= edgeLabelHarness.cssHeight, 'the x-axis origin label remains inside the canvas')

const noTopStackScene = { ...narrowRows, speakers: narrowRows.speakers.map((speaker) => ({ ...speaker })) }
const noTopStackHarness = makeCanvas(288, 190)
createField(noTopStackHarness.canvas, noTopStackHarness.cssWidth, noTopStackHarness.cssHeight, 1).render(noTopStackScene, false)
const noTopFront = noTopStackHarness.calls.labelPoints.find((item) => item.text === '前排 19.4 m')
const noTopRear = noTopStackHarness.calls.labelPoints.find((item) => item.text === '后排 20.0 m')
assert.ok(noTopFront && noTopRear)
assert.equal(noTopFront.y, noTopRear.y, 'labels with little top clearance stay on one row')
assert(noTopFront.x < noTopRear.x, 'the paired labels keep front before rear')
assert(!boundsIntersect(textBounds(noTopFront), textBounds(noTopRear)), 'same-row labels keep a readable gap')
for (const label of [noTopFront, noTopRear]) {
  const bounds = textBounds(label)
  assert(bounds.left >= 0 && bounds.right <= noTopStackHarness.cssWidth && bounds.top >= 0,
    'same-row labels stay within a short canvas')
}

const clampedNearScene = { ...narrowRows, front: 14.2, rear: 20, speakers: narrowRows.speakers.map((speaker) => ({ ...speaker })) }
const clampedNearHarness = makeCanvas(288, 190)
createField(clampedNearHarness.canvas, clampedNearHarness.cssWidth, clampedNearHarness.cssHeight, 1).render(clampedNearScene, false)
const clampedNearFront = clampedNearHarness.calls.labelPoints.find((item) => item.text === '前排 14.2 m')
const clampedNearRear = clampedNearHarness.calls.labelPoints.find((item) => item.text === '后排 20.0 m')
assert.ok(clampedNearFront && clampedNearRear)
assert.equal(clampedNearFront.y, clampedNearRear.y, 'edge-clamped labels without a second row use horizontal placement')
assert(!boundsIntersect(textBounds(clampedNearFront), textBounds(clampedNearRear)),
  'front and rear labels stay separate after their anchors clamp near the right edge')

const wideEdgeScene = {
  ...edgeLabelScene, length: 100, width: 40, front: 0.5, rear: 100, seatX: 50,
  speakers: [
    { ...edgeLabelScene.speakers[0], id: 1, x: 0, y: -20 },
    { ...edgeLabelScene.speakers[1], id: 2, x: 100, y: 20 },
  ],
}
const wideEdgeHarness = makeCanvas(320, 190)
createField(wideEdgeHarness.canvas, wideEdgeHarness.cssWidth, wideEdgeHarness.cssHeight, 1).render(wideEdgeScene, false)
const longSideLabel = wideEdgeHarness.calls.labelPoints.find((item) => item.text === '−20.0 m')
const longRearLabel = wideEdgeHarness.calls.labelPoints.find((item) => item.text === '后排 100.0 m')
assert.ok(longSideLabel && longRearLabel)
for (const label of [longSideLabel, longRearLabel]) {
  const bounds = textBounds(label)
  assert(bounds.left >= 0 && bounds.right <= wideEdgeHarness.cssWidth && bounds.top >= 0
    && bounds.bottom <= wideEdgeHarness.cssHeight, 'long wide-room labels remain inside the map canvas')
}
for (const speaker of wideEdgeScene.speakers) {
  const point = pixelForWorld(wideEdgeScene, wideEdgeHarness, speaker.x, speaker.y)
  assert(point.x - 14 >= 0 && point.x + 14 <= wideEdgeHarness.cssWidth
    && point.y - 14 >= 0 && point.y + 14 <= wideEdgeHarness.cssHeight,
  `edge speaker #${speaker.id} marker remains fully visible`)
}

const fastScene = makeScene()
fastScene.speakers = [{ ...fastScene.speakers[0] }]
const fastField = createField(makeCanvas().canvas, 390, 250, 1)
const originalFastAtan2 = Math.atan2
let fastCalls = 0
Math.atan2 = (...args) => {
  fastCalls += 1
  return originalFastAtan2(...args)
}
let fastSamples
let fullSamples
try {
  fastField.render(fastScene, false)
  fastCalls = 0
  fastScene.speakers[0].x += 0.1
  fastField.render(fastScene, false, true)
  fastSamples = fastCalls
  fastCalls = 0
  fastScene.speakers[0].x += 0.1
  fastField.render(fastScene, false, false)
  fullSamples = fastCalls
} finally {
  Math.atan2 = originalFastAtan2
}
assert.ok(fastSamples < fullSamples / 2, 'fast speaker movement uses fewer field samples')

const denseFastScene = makeScene()
denseFastScene.speakers = Array.from({ length: 16 }, (_, index) => ({
  ...denseFastScene.speakers[0],
  id: index + 1,
  x: 1 + (index % 4) * 0.8,
  y: -4.5 + Math.floor(index / 4) * 3,
  on: true,
}))
const denseFastField = createField(makeCanvas(343, 262).canvas, 343, 262, 2)
denseFastField.render(denseFastScene, false, true)
const originalDenseAtan2 = Math.atan2
let denseFastAtan2Calls = 0
Math.atan2 = (...args) => {
  denseFastAtan2Calls += 1
  return originalDenseAtan2(...args)
}
try {
  denseFastScene.speakers[0].x += 0.1
  denseFastField.render(denseFastScene, false, true)
} finally {
  Math.atan2 = originalDenseAtan2
}
assert.ok(denseFastAtan2Calls < 59000,
  '16-speaker fast refresh caps grid source evaluations near 24,000 plus selected-seat and midline readouts')

const large = makeScene()
large.length = 100
large.width = 100
large.front = 3
large.rear = 18
large.speakers = [{ ...large.speakers[0] }]
const originalAtan2 = Math.atan2
let largeSampleCalls = 0
Math.atan2 = (...args) => {
  largeSampleCalls += 1
  return originalAtan2(...args)
}
try {
  createField(makeCanvas(390, 250).canvas, 390, 250, 1).render(large, false)
} finally {
  Math.atan2 = originalAtan2
}
assert.ok(largeSampleCalls < 48000, 'large field dimensions scale the calculation grid instead of exploding sample count')

console.log('SPL coverage field tests passed')

