const assert = require('node:assert/strict')

const seed = require('./qa-report-seed.cjs')
const reportModel = require('../../../pages/records/report-model')
const adapter = require('../../../pages/records/report-snapshot-adapter')
const { calculateDmxAddressPlan } = require('../../../utils/dmx-address')
const { createStageGeometry, layoutFixturePoint } = require('../../../pages/common/layout-model')
const {
  buildLightingExportPages,
  getCanvasTheme,
} = require('../../../pages/common/layout-renderer')
const { getReportLightingOverviewMetrics } = require('../../../pages/records/report-lighting-renderer')
const { drawReportPage } = require('../../../pages/records/report-renderer')

const NATIVE_MEASURE_FACTOR = 1.22

function createCanvasSpy(widthFactor = NATIVE_MEASURE_FACTOR) {
  const canvas = {
    calls: [],
    font: '16px sans-serif',
    createLinearGradient(...args) {
      this.calls.push({ method: 'createLinearGradient', args })
      return { addColorStop: (...stop) => this.calls.push({ method: 'addColorStop', args: stop }) }
    },
    measureText(value) {
      const size = Number(this.font.match(/([\d.]+)px/)?.[1]) || 16
      const width = [...String(value)].reduce((total, character) => (
        total + (character.codePointAt(0) <= 0xff ? size * 0.62 : size) * widthFactor
      ), 0)
      return { width }
    },
  }
  return new Proxy(canvas, {
    get(target, key) {
      if (key in target) return target[key]
      if (typeof key === 'symbol') return target[key]
      return (...args) => target.calls.push({ method: String(key), args })
    },
    set(target, key, value) {
      target[key] = value
      return true
    },
  })
}

function callText(canvas) {
  return canvas.calls.filter((call) => call.method === 'fillText').map((call) => String(call.args[0]))
}

function reportLineContent(line) {
  const columns = Array.isArray(line.columns) ? line.columns
    : line.columns && typeof line.columns === 'object' ? Object.values(line.columns) : []
  const cells = (line.cells || []).flatMap((cell) => [cell.label, cell.range, cell.positionMark, cell.status])
  return [line.text, ...columns, ...cells].filter(Boolean).map(String)
}

function legendCells(payload) {
  const pages = (payload.attachments || []).find((attachment) => attachment.id === 'dmx-details')?.pages || []
  return pages.flatMap((page) => page.lines)
    .filter((line) => line.style === 'fixture-legend')
    .flatMap((line) => line.cells || [])
}

function legendCell(payload, label) {
  return legendCells(payload).find((cell) => cell.label === label)
}

function drawReportText(payload, includeAttachments = false) {
  const calls = []
  const pages = includeAttachments
    ? includeAttachments === 'dmx-details'
      ? (payload.attachments || []).find((attachment) => attachment.id === 'dmx-details')?.pages || []
      : [...payload.pages, ...(payload.attachments || []).flatMap((attachment) => attachment.pages || [])]
    : payload.pages
  pages.forEach((page) => {
    const canvas = createCanvasSpy()
    drawReportPage(canvas, page, payload.project)
    calls.push(...canvas.calls)
  })
  return calls.filter((call) => call.method === 'fillText').map((call) => String(call.args[0]))
}

function positionMarks(result) {
  return Object.assign({}, ...(result?.tasks || []).map((task) => task.positionMarkByFixtureId || {}))
}

function drawEverySegment(task, segmentHeight = adapter.REPORT_SEGMENT_HEIGHT, widthFactor = NATIVE_MEASURE_FACTOR) {
  const segments = adapter.splitTaskIntoSegments(task, segmentHeight)
  assert.ok(segments.length > 0, `${task.title} should have at least one image segment`)
  const pages = segments.map((segment) => {
    assert.ok(segment.height <= segmentHeight, `${task.title} segment exceeds its canvas limit`)
    const canvas = createCanvasSpy(widthFactor)
    const drawn = task.drawSegment(canvas, segment.top, segment.height)
    assert.equal(drawn.fullHeight, task.height)
    assert.equal(drawn.width, task.width)
    assert.equal(drawn.height, segment.height)
    assert.ok(canvas.calls.some((call) => call.method === 'fillText'), `${task.title} must draw real report text`)
    assert.ok(canvas.calls.some((call) => call.method === 'fillRect' || call.method === 'beginPath'),
      `${task.title} must draw native report content`)
    return { segment, canvas }
  })
  assert.equal(segments.at(-1).top + segments.at(-1).height, task.height,
    `${task.title} must retain its final image segment`)
  return pages
}

function buildDmxResultText(preferences) {
  const result = calculateDmxAddressPlan({
    startAddress: preferences.startAddressText,
    groups: preferences.groups,
    allocationMode: preferences.allocationMode,
  })
  assert.ok(result && !result.error)
  const groupDomain = (group) => result.allocationMode === 'manual' ? ` · ${group.targetUniverse}域` : ''
  const groupLines = result.groups.flatMap((group) => [
    '', `${group.groupIndex + 1}. ${group.name} · ${group.fixtureCount} 台 · ${group.channelCount} CH/台${groupDomain(group)}`,
    ...group.fixtures.map((fixture) => `   #${fixture.fixtureIndex}  ${fixture.addressText}  占用 ${fixture.rangeText}`),
  ])
  const resultText = [
    '灯具地址码计算', `编址方式：${result.modeText}`, `起始位置：${result.startText}`,
    `规模：${result.totalGroups} 组 · ${result.totalFixtures} 台 · ${result.totalChannels} 个通道`,
    `已用范围：${result.startText} → ${result.endText}`, `下一可用：${result.nextText}`,
    ...groupLines, '', result.ruleText,
    ...result.warnings.map((warning) => `提醒：${warning}`),
    '现场复核：灯具通道模式必须与本次填写一致；换模式后应重新编址，并在控台 Patch、节点域号和灯具地址菜单中逐台核对。',
  ].join('\n')
  return resultText
}

function makeLongDmxRecord() {
  const preferences = {
    startAddressText: '1',
    allocationMode: 'auto',
    groupSummary: '巡演灯具组 × 3（共 36 台）',
    groups: Array.from({ length: 3 }, (_, index) => ({
      name: `巡演灯组${index + 1}`,
      fixtureSource: 'custom',
      fixtureModel: '',
      libraryChannelCount: '',
      customName: `巡演灯组${index + 1}`,
      customChannelCount: '6',
      channelCount: '6',
      fixtureCount: '12',
      targetUniverse: 'A',
    })),
  }
  return {
    id: 'record-report-long-dmx',
    module: 'dmxAddress',
    title: '巡演灯位完整地址',
    summary: '36 台 · A001 → A211',
    preferences,
    resultText: buildDmxResultText(preferences),
  }
}

const storage = seed.createReportQaStorage()
const storageReads = []
global.wx = { getStorageSync(key) { storageReads.push(key); return storage[key] } }

const source = reportModel.loadProjectReportSource(seed.projectId)
assert.equal(source.ok, true, source.error)
assert.equal(source.records.length, 8)
assert.equal(source.lighting.fixtures.length, 2)
const sections = reportModel.getProjectReportSections(source)
const items = sections.flatMap((section) => section.items)
const calculationItems = items.filter((item) => item.type === 'calculation')
const modules = new Set(calculationItems.map((item) => item.record.module))
assert.deepEqual([...modules].sort(), [
  'audioWiring', 'camera', 'cable', 'dmxAddress', 'gainStructure', 'ledScreen', 'limiter', 'spl',
].sort())
assert.deepEqual(items.filter((item) => item.type === 'wiring').map((item) => item.line.id), [
  'line-report-a-001', 'line-report-a-002',
])
assert.equal(items.filter((item) => item.type === 'lighting').length, 1)
assert.ok(storageReads.length > 0, 'seed should exercise the saved-record snapshot source')

const payload = reportModel.buildReportPayload(source, items.map((item) => item.id))
assert.ok(payload)
const payloadText = payload.pages.flatMap((page) => page.lines.flatMap(reportLineContent)).join('\n')
assert.ok(payloadText.includes('OUT 1') && payloadText.includes('IN L'))
assert.ok(payloadText.includes('OUT 2') && payloadText.includes('IN R'))
assert.equal(payload.attachments.length, 0, 'both optional report appendices are off by default')
assert.equal(payload.pages.flatMap((page) => page.lines).filter((line) => line.style === 'fixture-legend').length, 0,
  'the concise body uses grouped lighting rows instead of the former per-fixture legend')
const payloadWithDetails = reportModel.buildReportPayload(source, items.map((item) => item.id), [], {
  includeWiringDetails: true, includeDmxDetails: true,
})
const payloadDetailText = payloadWithDetails.attachments.flatMap((attachment) => attachment.pages)
  .flatMap((page) => page.lines.flatMap(reportLineContent)).join('\n')
assert.ok(payloadDetailText.includes('A001') && payloadDetailText.includes('A007'),
  'complete individual lighting addresses remain available in the optional DMX appendix')
const orderedSourceFixtureIds = source.lighting.scheme.groupIds
  .flatMap((groupId) => source.lighting.scheme.fixtureIdsByGroup[groupId])
source.lighting.fixtures.forEach((fixture) => {
  assert.ok(!payloadText.includes(fixture.stableId), 'lighting summary must omit internal fixture identifiers')
  const globalNumber = orderedSourceFixtureIds.indexOf(fixture.stableId) + 1
  assert.ok(payloadDetailText.includes(`#${globalNumber}`), 'the DMX appendix retains the readable global fixture number')
  assert.ok(payloadDetailText.includes(fixture.addressText) && payloadDetailText.includes(fixture.rangeText),
    'the DMX appendix retains each address and occupied range')
})
assert.ok(!payloadText.includes(calculationItems[0].record.resultText), 'main report text remains concise while image tasks carry tool results')
const gainItem = calculationItems.find((item) => item.record.module === 'gainStructure')
const gainConditions = ['输入级档位：', '工作条件：', 'DSP 标定：']
  .map((prefix) => gainItem.record.resultText.split(/\r\n|\r|\n/).find((line) => line.startsWith(prefix)))
assert.ok(gainConditions.every(Boolean), 'the saved Gain snapshot fixture must cover all three calculation conditions')
gainConditions.forEach((line) => assert.ok(payloadText.includes(line), `Gain report summary must retain saved condition: ${line}`))
const frozenGain = payload.selectedItems.find((item) => item.id === gainItem.id)
assert.equal(frozenGain.record.resultText, gainItem.record.resultText, 'adding summary conditions must not rewrite saved result text')
assert.deepEqual(frozenGain.record.preferences, gainItem.record.preferences, 'adding summary conditions must not recalculate or mutate saved inputs')

const pageDefinitions = []
global.Page = (definition) => pageDefinitions.push(definition)
const audioBridge = require('../../../pages/audio-wiring/report-bridge')
const audioPhotos = require('../../../pages/audio-wiring/wiring-photos')
const audioRenderer = require('../../../pages/audio-wiring/wiring-renderer')
assert.equal(pageDefinitions.length, 1)
assert.equal(pageDefinitions[0]._payload, undefined, 'requiring bridge code must not start a page lifecycle')

// Once the parent has frozen the source, adapter calls must not read storage or page state.
global.wx = new Proxy({}, { get() { throw new Error('snapshot adapter must not access wx or storage') } })
const nativeMeasureContext = createCanvasSpy(NATIVE_MEASURE_FACTOR)
const directItems = items.filter((item) => item.type === 'calculation' && item.record.module !== 'audioWiring')
let directImageCount = 0
for (const item of directItems) {
  const result = adapter.buildReportImageTasks(item, source.project.name, nativeMeasureContext)
  assert.equal(result.ok, true, `${item.record.module}: ${result.error || ''}`)
  assert.ok(Array.isArray(result.tasks) && result.tasks.length > 0, `${item.record.module} should produce native tool images`)
  result.tasks.forEach((task) => {
    drawEverySegment(task, 500)
    directImageCount += 1
  })
}
assert.ok(directImageCount >= 7, 'all seven direct-render tools should produce genuine native report images')

const lightingItem = items.find((item) => item.type === 'lighting')
const lightingResult = adapter.buildReportImageTasks(lightingItem, source.project.name)
assert.equal(lightingResult.ok, true, lightingResult.error)
assert.deepEqual(lightingResult.coveredFixtureIds, source.lighting.fixtures.map((fixture) => fixture.stableId))
assert.deepEqual(lightingResult.unplacedFixtureIds, [])
assert.equal(lightingResult.tasks.length, 1, 'the small lighting plan should fit one report diagram')
assert.equal(lightingResult.tasks[0].width, 654, 'the report diagram should use the report content width directly')
assert.ok(lightingResult.tasks[0].height <= 700, 'the compact report diagram should fit on one body page')
const lightingCanvas = createCanvasSpy()
const lightingTask = lightingResult.tasks[0]
lightingTask.drawSegment(lightingCanvas, 0, lightingTask.height)
const lightingTextCalls = lightingCanvas.calls.filter((call) => call.method === 'fillText')
assert.equal(lightingTask.title, '灯位总图', 'the body diagram receives the explicit overview title')
assert.ok(lightingCanvas.calls.some((call) => call.method === 'setFillStyle' && call.args[0] === '#17243b'),
  'global fixture numbers use high-contrast dark blue-gray text')
assert.ok(lightingCanvas.calls.some((call) => call.method === 'setFontSize' && call.args[0] === 12),
  'global fixture numbers use the overview label size that avoids collisions')
const reportFixtureIds = lightingItem.lighting.scheme.groupIds
  .flatMap((groupId) => lightingItem.lighting.scheme.fixtureIdsByGroup[groupId])
const lightingPayload = reportModel.buildReportPayload(source, [lightingItem.id], lightingResult.tasks)
const lightingBodyLines = lightingPayload.pages.flatMap((page) => page.lines)
const lightingDiagramIndex = lightingBodyLines.findIndex((line) => line.style === 'diagram')
const lightingSummaryIndex = lightingBodyLines.findIndex((line) => line.style === 'lighting-address-table-head')
assert.ok(lightingDiagramIndex >= 0 && lightingSummaryIndex > lightingDiagramIndex,
  'the report body places the native lighting overview before its grouped address index')
const lightingBodyText = drawReportText(lightingPayload)
assert.ok(lightingBodyText.indexOf(lightingTask.title) >= 0
  && lightingBodyText.indexOf(lightingTask.title) < lightingBodyText.indexOf('连续地址范围'),
  'the actual report renderer draws the overview diagram before the grouped address index')
assert.equal(legendCells(lightingPayload).length, 0, 'the default body omits optional individual fixture rows')
const lightingDetailsPayload = reportModel.buildReportPayload(source, [lightingItem.id], lightingResult.tasks, {
  includeDmxDetails: true,
})
const lightingDetailsPages = lightingDetailsPayload.attachments.find((attachment) => attachment.id === 'dmx-details').pages
const lightingDetailLines = lightingDetailsPages.flatMap((page) => page.lines)
const lightingDetailText = drawReportText(lightingDetailsPayload, 'dmx-details')
assert.equal(legendCells(lightingDetailsPayload).length, source.lighting.fixtures.length,
  'the optional DMX appendix retains each placed fixture address entry')
assert.ok(legendCells(lightingDetailsPayload).every((cell) => cell.status === ''),
  'fully placed rod fixtures do not receive redundant per-fixture position text')
source.lighting.fixtures.forEach((fixture) => {
  const index = reportFixtureIds.indexOf(fixture.stableId)
  const cell = legendCell(lightingDetailsPayload, `#${index + 1}`)
  assert.ok(cell?.range.includes(fixture.rangeText), 'the compact legend keeps the complete DMX range')
  assert.ok(cell.range.includes(fixture.addressText), 'the complete fixture address remains visible')
  const renderedCell = lightingDetailLines.flatMap((line) => line.wrappedCells || [])
    .find((entry) => entry.label === cell.label)
  assert.ok(renderedCell && renderedCell.rangeLines.every((text) => lightingDetailText.includes(text)),
    'the actual DMX appendix renderer draws every wrapped address-range line')
})
const reportLabels = new Map(reportFixtureIds.map((fixtureId, index) => [fixtureId, `#${index + 1}`]))
const lightingLayout = source.lighting.scheme.layout
const overviewMetrics = getReportLightingOverviewMetrics(654, lightingTask.height)
const lightingGeometry = createStageGeometry(lightingLayout, overviewMetrics.chartWidth, lightingTask.height)
source.lighting.fixtures.forEach((fixture) => {
  const savedPosition = fixture.position
  const rod = lightingGeometry.rods.find((entry) => String(entry.id) === String(savedPosition.rodId))
  assert.ok(rod, `native renderer must find the saved rod for fixture ${fixture.stableId}`)
  const point = layoutFixturePoint(lightingGeometry, rod, savedPosition)
  const expectedPoint = { x: overviewMetrics.chartX + point.x, y: point.y }
  const displayedLabel = lightingResult.positionMarkByFixtureId[fixture.stableId]
    || reportLabels.get(fixture.stableId)
  const labelCall = lightingTextCalls.find((call) => call.args[0] === displayedLabel)
  assert.ok(labelCall, `native renderer must draw ${displayedLabel} for fixture ${fixture.stableId}`)
  // drawSegment's spy records coordinates before the chartX canvas translation.
  const drawnLabelPoint = { x: overviewMetrics.chartX + labelCall.args[1], y: labelCall.args[2] }
  assert.ok(Math.hypot(drawnLabelPoint.x - expectedPoint.x, drawnLabelPoint.y - expectedPoint.y) < 80,
    `label ${displayedLabel} must track ${fixture.stableId}: drawn ${drawnLabelPoint.x},${drawnLabelPoint.y} expected ${expectedPoint.x},${expectedPoint.y}`)
  assert.ok(!lightingTextCalls.some((call) => String(call.args[0]).includes(fixture.rangeText)),
    'the project diagram leaves complete occupied ranges to the DMX appendix')
  const lenses = lightingCanvas.calls.filter((call) => call.method === 'arc'
    && Math.hypot(overviewMetrics.chartX + call.args[0] - expectedPoint.x, call.args[1] - expectedPoint.y) < 1)
  assert.equal(new Set(lenses.map(call => call.args[2])).size, 4,
    `PAR body, bezel, lens and centre must share the saved position (${fixture.stableId})`)
})

function lightingItemWithPosition(fixtureId, position) {
  const changed = structuredClone(lightingItem)
  const fixture = changed.lighting.fixtures.find((entry) => entry.stableId === fixtureId)
  fixture.position = position
  changed.lighting.scheme.layout.positionsById[fixtureId] = position
  return changed
}

const firstLightingFixture = source.lighting.fixtures[0]
for (const [label, position] of [
  ['legacy x/y position without rod', { x: 0.28, y: 0.32, zone: 'stage-left', row: 1, column: 1 }],
  ['unknown rod id', { rodId: 'historic-rod-no-longer-present', t: 0.4 }],
  ['out-of-range rod position', { rodId: lightingLayout.internalRods[0].id, t: 1.2 }],
]) {
  const invalidPosition = adapter.buildReportImageTasks(lightingItemWithPosition(firstLightingFixture.stableId, position), source.project.name)
  assert.equal(invalidPosition.ok, false, `${label} must not be rendered as a default fixture placement`)
  assert.match(invalidPosition.error, /历史位置无法还原/)
}

const groundFixtureId = firstLightingFixture.stableId
const groundFixture = source.lighting.fixtures.find((fixture) => fixture.stableId === groundFixtureId)
for (const [label, position] of [
  ['top-left', { kind: 'ground', x: 0, y: 0 }],
  ['top-right', { kind: 'ground', x: 1, y: 0 }],
  ['bottom-left', { kind: 'ground', x: 0, y: 1 }],
  ['bottom-right', { kind: 'ground', x: 1, y: 1 }],
  ['legacy ground flag', { ground: true, x: 0.25, y: 0.75 }],
]) {
  const groundItem = lightingItemWithPosition(groundFixtureId, position)
  groundItem.lighting.fixtures.forEach((fixture) => { fixture.checked = true })
  const groundResult = adapter.buildReportImageTasks(groundItem, source.project.name)
  assert.equal(groundResult.ok, true, `${label}: ${groundResult.error || ''}`)
  assert.deepEqual(groundResult.coveredFixtureIds, source.lighting.fixtures.map((fixture) => fixture.stableId),
    `${label} ground positions must remain in a mixed ground/rod image`)
  assert.deepEqual(groundResult.unplacedFixtureIds, [])

  const groundCanvas = createCanvasSpy()
  groundResult.tasks[0].drawSegment(groundCanvas, 0, groundResult.tasks[0].height)
  const groundText = callText(groundCanvas)
  const groundMarker = groundResult.positionMarkByFixtureId[groundFixtureId] || reportLabels.get(groundFixtureId)
  assert.ok(groundText.includes(groundMarker),
    `${label} marker ${groundMarker} must be drawn on the stage; drawn=${groundText.join('|')}`)
  assert.ok(!groundCanvas.calls.some((call) => call.method === 'setStrokeStyle'
    && call.args[0] === getCanvasTheme('light').success),
  `${label} exported image must not show the checked-address badge`)

  const layout = groundItem.lighting.scheme.layout
  const page = buildLightingExportPages({
    layout,
    fixtures: groundItem.lighting.fixtures.map((fixture) => ({ ...fixture, id: fixture.stableId })),
    contextLabel: `${source.project.name} · 已布置 2/2 台`,
  }, { width: 1120, height: 1160, maxDimension: 4096 })[0]
  const geometry = createStageGeometry(layout, page.diagramWidth, page.diagramHeight)
  const expectedGroundPoint = layoutFixturePoint(geometry, null, position)
  assert.equal(expectedGroundPoint.x, geometry.stage.left + position.x * geometry.stage.width,
    `${label} x must be preserved at the stage boundary`)
  assert.equal(expectedGroundPoint.y, geometry.stage.top + position.y * geometry.stage.height,
    `${label} y must be preserved at the stage boundary`)
}

for (const [label, position] of [
  ['NaN x', { kind: 'ground', x: NaN, y: 0.5 }],
  ['infinite y', { kind: 'ground', x: 0.5, y: Infinity }],
  ['negative x', { kind: 'ground', x: -0.01, y: 0.5 }],
  ['x above one', { kind: 'ground', x: 1.01, y: 0.5 }],
  ['string x', { kind: 'ground', x: '0.5', y: 0.5 }],
  ['null y', { ground: true, x: 0.5, y: null }],
  ['contradictory ground flag', { kind: 'ground', ground: false, x: 0.5, y: 0.5 }],
  ['ground and rod marker', { ground: true, kind: 'rod', rodId: lightingLayout.internalRods[0].id, t: 0.5, x: 0.5, y: 0.5 }],
  ['ground with rod fields', { kind: 'ground', rodId: lightingLayout.internalRods[0].id, t: 0.5, x: 0.5, y: 0.5 }],
]) {
  const invalidGround = adapter.buildReportImageTasks(lightingItemWithPosition(groundFixtureId, position), source.project.name)
  assert.equal(invalidGround.ok, false, `${label} must not be clamped or rendered as a valid position`)
  assert.match(invalidGround.error, /历史位置无法还原/)
}

const inconsistentGroundSnapshot = structuredClone(lightingItem)
inconsistentGroundSnapshot.lighting.fixtures[0].position = { kind: 'ground', x: 0.5, y: 0.5 }
const inconsistentGroundResult = adapter.buildReportImageTasks(inconsistentGroundSnapshot, source.project.name)
assert.equal(inconsistentGroundResult.ok, false)
assert.match(inconsistentGroundResult.error, /位置快照彼此不一致/,
  'the fixture position must still match the layout position snapshot')

for (const [label, invalidateLayout] of [
  ['missing saved stage width', (layout) => { delete layout.stageWidthText }],
  ['non-finite saved stage depth', (layout) => { layout.stageDepthText = 'unknown' }],
  ['unknown saved apron direction', (layout) => { layout.apronDirection = 'historic-direction' }],
  ['missing saved internal rod list', (layout) => { delete layout.internalRods }],
  ['missing saved front rod list', (layout) => { delete layout.frontRods }],
  ['invalid saved internal rod distance', (layout) => { layout.internalRods[0].distance = 0 }],
  ['invalid saved front rod distance', (layout) => { layout.frontRods[0].distance = 0 }],
]) {
  const invalidLayoutItem = structuredClone(lightingItem)
  invalidateLayout(invalidLayoutItem.lighting.scheme.layout)
  const invalidLayout = adapter.buildReportImageTasks(invalidLayoutItem, source.project.name)
  assert.equal(invalidLayout.ok, false, `${label} must not be replaced by renderer defaults`)
  assert.match(invalidLayout.error, /舞台尺寸、朝向或灯杆结构不完整/)
}

const partiallyUnplacedItem = lightingItemWithPosition(firstLightingFixture.stableId, null)
const partialLightingResult = adapter.buildReportImageTasks(partiallyUnplacedItem, source.project.name)
assert.equal(partialLightingResult.ok, true, partialLightingResult.error)
assert.deepEqual(partialLightingResult.coveredFixtureIds, [source.lighting.fixtures[1].stableId])
assert.deepEqual(partialLightingResult.unplacedFixtureIds, [firstLightingFixture.stableId])
assert.equal(partialLightingResult.tasks.length, 1)
const partialCanvas = createCanvasSpy()
partialLightingResult.tasks[0].drawSegment(partialCanvas, 0, partialLightingResult.tasks[0].height)
const partialImageText = callText(partialCanvas).join('\n')
assert.ok(partialImageText.includes(reportLabels.get(source.lighting.fixtures[1].stableId)))
assert.ok(!partialImageText.includes(reportLabels.get(firstLightingFixture.stableId)), 'an unplaced fixture must not be drawn in the layout image')
assert.ok(source.lighting.fixtures.filter((fixture) => partialImageText.includes(fixture.rangeText)).length
  < source.lighting.fixtures.length,
  'the partial diagram keeps its address sidebar compact')
const unplacedSource = structuredClone(source)
unplacedSource.lighting.fixtures[0].position = null
unplacedSource.lighting.scheme.layout.positionsById[firstLightingFixture.stableId] = null
const unplacedPayload = reportModel.buildReportPayload(unplacedSource, [lightingItem.id], partialLightingResult.tasks, {
  includeDmxDetails: true,
})
const unplacedRenderLines = drawReportText(unplacedPayload)
const unplacedText = unplacedRenderLines.join('')
assert.ok(!unplacedText.includes(firstLightingFixture.stableId), 'the report text must omit internal fixture identity')
assert.equal(legendCell(unplacedPayload, reportLabels.get(firstLightingFixture.stableId))?.status, '未布置',
  'the compact legend distinguishes a genuine unplaced fixture')
assert.equal(unplacedRenderLines.filter((text) => text === '未布置').length, 1,
  'the grouped address index marks the partially unplaced fixture once')
assert.ok(unplacedPayload.pages.flatMap((page) => page.lines).some((line) => line.style === 'diagram'),
  'the partially placed report keeps the placed fixtures diagram')
const noPlacedFixtures = structuredClone(partiallyUnplacedItem)
noPlacedFixtures.lighting.fixtures[1].position = null
noPlacedFixtures.lighting.scheme.layout.positionsById[source.lighting.fixtures[1].stableId] = null
const emptyLightingResult = adapter.buildReportImageTasks(noPlacedFixtures, source.project.name)
assert.equal(emptyLightingResult.ok, true, emptyLightingResult.error)
assert.deepEqual(emptyLightingResult.coveredFixtureIds, [], 'an empty stage diagram must not count unplaced fixtures as image coverage')
assert.deepEqual(emptyLightingResult.unplacedFixtureIds, source.lighting.fixtures.map((fixture) => fixture.stableId))
assert.deepEqual(emptyLightingResult.tasks, [], 'a plan with no placed fixtures should keep its ledger without a blank diagram')
const emptyLightingSource = structuredClone(source)
emptyLightingSource.lighting = noPlacedFixtures.lighting
const emptyLightingPayload = reportModel.buildReportPayload(emptyLightingSource, [lightingItem.id], emptyLightingResult.tasks, {
  includeDmxDetails: true,
})
assert.equal(emptyLightingPayload.pages.flatMap((page) => page.lines).filter((line) => line.style === 'diagram').length, 0)
assert.ok(legendCells(emptyLightingPayload).every((cell) => cell.status === '未布置'))
assert.equal(drawReportText(emptyLightingPayload).filter((text) => text === '未布置').length, 1,
  'the default lighting index summarizes a fully unplaced group once and omits the stage diagram')
assert.equal(drawReportText(emptyLightingPayload, 'dmx-details').filter((text) => text === '未布置').length, source.lighting.fixtures.length,
  'the optional DMX appendix marks every unplaced fixture individually')
const noRodsLayoutItem = structuredClone(noPlacedFixtures)
noRodsLayoutItem.lighting.scheme.layout.internalRods = []
noRodsLayoutItem.lighting.scheme.layout.frontRods = []
const noRodsResult = adapter.buildReportImageTasks(noRodsLayoutItem, source.project.name)
assert.equal(noRodsResult.ok, true, noRodsResult.error || 'the layout editor permits explicitly empty rod lists')
assert.deepEqual(noRodsResult.coveredFixtureIds, [])

const groundWithoutRods = structuredClone(noPlacedFixtures)
groundWithoutRods.lighting.scheme.layout.internalRods = []
groundWithoutRods.lighting.scheme.layout.frontRods = []
groundWithoutRods.lighting.fixtures.forEach((fixture, index) => {
  const position = index === 0
    ? { kind: 'ground', x: 0.2, y: 0.3 }
    : { ground: true, x: 0.8, y: 0.7 }
  fixture.position = position
  groundWithoutRods.lighting.scheme.layout.positionsById[fixture.stableId] = position
})
const groundWithoutRodsResult = adapter.buildReportImageTasks(groundWithoutRods, source.project.name)
assert.equal(groundWithoutRodsResult.ok, true, groundWithoutRodsResult.error)
assert.deepEqual(groundWithoutRodsResult.coveredFixtureIds, source.lighting.fixtures.map((fixture) => fixture.stableId))
assert.deepEqual(groundWithoutRodsResult.unplacedFixtureIds, [])
const groundWithoutRodsCanvas = createCanvasSpy()
groundWithoutRodsResult.tasks[0].drawSegment(groundWithoutRodsCanvas, 0, groundWithoutRodsResult.tasks[0].height)
assert.ok(callText(groundWithoutRodsCanvas).includes(reportLabels.get(source.lighting.fixtures[0].stableId)))
assert.ok(source.lighting.fixtures.filter((fixture) => callText(groundWithoutRodsCanvas).includes(fixture.rangeText)).length
  < source.lighting.fixtures.length,
  'the ground diagram remains an overview rather than a repeated per-fixture ledger')
const groundWithoutRodsSource = structuredClone(source)
groundWithoutRodsSource.lighting = groundWithoutRods.lighting
const groundWithoutRodsPayload = reportModel.buildReportPayload(groundWithoutRodsSource,
  [lightingItem.id], groundWithoutRodsResult.tasks, { includeDmxDetails: true })
assert.ok(legendCells(groundWithoutRodsPayload).every((cell) => cell.status === '地面'),
  'valid ground fixtures remain placed on the diagram and use the short ground legend label')
assert.ok(legendCells(groundWithoutRodsPayload).every((cell) => !/\d+%|[XY]\s*[:：]/.test(`${cell.range} ${cell.status}`)),
  'the ground legend does not print coordinates or percentages')

const manyGroundFixtures = structuredClone(lightingItem)
const groupId = manyGroundFixtures.lighting.scheme.groupIds[0]
const templateFixture = manyGroundFixtures.lighting.fixtures[0]
const manyIds = Array.from({ length: 41 }, (_, index) => `fixture-page-${index + 1}`)
manyGroundFixtures.lighting.fixtures = manyIds.map((stableId, index) => {
  const position = {
    kind: 'ground',
    x: 0.04 + ((index % 7) / 6) * 0.92,
    y: 0.05 + (Math.floor(index / 7) / 5) * 0.9,
  }
  return {
    ...templateFixture,
    stableId,
    groupId,
    fixtureIndex: index + 1,
    addressText: `A${String(index + 1).padStart(3, '0')}`,
    rangeText: `A${String(index + 1).padStart(3, '0')}-A${String(index + 6).padStart(3, '0')}`,
    checked: true,
    position,
  }
})
manyGroundFixtures.lighting.scheme.preferences.groups[0].fixtureCount = manyIds.length
manyGroundFixtures.lighting.scheme.fixtureIdsByGroup[groupId] = manyIds
manyGroundFixtures.lighting.scheme.layout.positionsById = Object.fromEntries(
  manyGroundFixtures.lighting.fixtures.map((fixture) => [fixture.stableId, fixture.position]),
)
const pagedLightingResult = adapter.buildReportImageTasks(manyGroundFixtures, source.project.name)
assert.equal(pagedLightingResult.ok, true, pagedLightingResult.error)
const sparseOverviewTasks = pagedLightingResult.tasks.filter((task) => task.reportRole !== 'detail')
const sparseDetailTasks = pagedLightingResult.tasks.filter((task) => task.reportRole === 'detail')
assert.equal(sparseOverviewTasks.length, 1, '41 sparse fixtures keep one full-stage overview')
assert.ok(sparseDetailTasks.length < manyIds.length,
  'local detail diagrams are generated only for label collisions, not one per fixture')
assert.deepEqual(pagedLightingResult.coveredFixtureIds, manyIds)
assert.deepEqual(pagedLightingResult.unplacedFixtureIds, [])
const manyGroundCanvas = createCanvasSpy()
const sparseTaskText = []
pagedLightingResult.tasks.forEach((task) => {
  const canvas = createCanvasSpy()
  task.drawSegment(canvas, 0, task.height)
  sparseTaskText.push(...callText(canvas))
  if (task.reportRole !== 'detail') manyGroundCanvas.calls.push(...canvas.calls)
})
manyIds.forEach((id, index) => {
  const marker = pagedLightingResult.positionMarkByFixtureId?.[id] || `#${index + 1}`
  assert.ok(sparseTaskText.includes(marker),
    `fixture ${index + 1} retains its global number or collision point label across overview and local details`)
})
assert.ok(manyGroundFixtures.lighting.fixtures.filter((fixture) => callText(manyGroundCanvas).includes(fixture.rangeText)).length
  < manyGroundFixtures.lighting.fixtures.length,
  'the full-stage overview keeps its address sidebar compact')
const sparseSource = { ...source, lighting: manyGroundFixtures.lighting }
const sparseDefaultPayload = reportModel.buildReportPayload(sparseSource, [lightingItem.id], pagedLightingResult.tasks)
assert.equal(sparseDefaultPayload.pages.flatMap((page) => page.lines).filter((line) => line.style === 'diagram').length, 1,
  'default body output keeps only the full-stage lighting overview')
assert.deepEqual(sparseDefaultPayload.attachments, [], 'local collision details remain optional')
assert.equal(sparseDetailTasks.length, 7, 'the 41-fixture layout requires seven local diagrams')
for (const [includeLightingDetails, includeDmxDetails] of [[true, false], [false, true], [true, true]]) {
  const report = reportModel.buildReportPayload(sparseSource, [lightingItem.id], pagedLightingResult.tasks,
    { includeLightingDetails, includeDmxDetails })
  assert.deepEqual(report.attachments.map(a => a.id),
    [includeLightingDetails && 'lighting-details', includeDmxDetails && 'dmx-details'].filter(Boolean))
  const diagrams = report.attachments.find(a => a.id === 'lighting-details')?.pages
    .flatMap(page => page.lines).filter(line => line.style === 'diagram') || []
  assert.equal(diagrams.length, includeLightingDetails ? sparseDetailTasks.length : 0)
  diagrams.forEach((line, index) => assert.strictEqual(line.task, sparseDetailTasks[index]))
  assert.equal(legendCells(report).length, includeDmxDetails ? manyIds.length : 0)
  if (includeDmxDetails) assert.equal(report.attachments.find(a => a.id === 'dmx-details').pages
    .flatMap(page => page.lines).some(line => line.style === 'diagram'), false)
}

const denseGroundFixtures = structuredClone(manyGroundFixtures)
const denseIds = Array.from({ length: 51 }, (_, index) => `fixture-dense-${index + 1}`)
denseGroundFixtures.lighting.fixtures = denseIds.map((stableId, index) => {
  const placed = index % 2 === 0
  const position = placed ? { kind: 'ground', x: 0.5, y: 0.5 } : null
  return {
    ...templateFixture,
    stableId,
    groupId,
    fixtureIndex: index + 1,
    addressText: `A${String(index + 1).padStart(3, '0')}`,
    rangeText: `A${String(index + 1).padStart(3, '0')}-A${String(index + 6).padStart(3, '0')}`,
    position,
  }
})
denseGroundFixtures.lighting.scheme.preferences.groups[0].fixtureCount = denseIds.length
denseGroundFixtures.lighting.scheme.fixtureIdsByGroup[groupId] = denseIds
denseGroundFixtures.lighting.scheme.layout.positionsById = Object.fromEntries(
  denseGroundFixtures.lighting.fixtures.map((fixture) => [fixture.stableId, fixture.position]),
)
const denseResult = adapter.buildReportImageTasks(denseGroundFixtures, source.project.name)
assert.equal(denseResult.ok, true, denseResult.error)
assert.equal(denseResult.tasks.length, 1, 'co-located fixtures should be grouped into one marker, not dozens of image pages')
assert.deepEqual(denseResult.coveredFixtureIds, denseIds.filter((_, index) => index % 2 === 0))
assert.deepEqual(denseResult.unplacedFixtureIds, denseIds.filter((_, index) => index % 2 === 1))
const densePositionMarks = positionMarks(denseResult)
const denseCanvas = createCanvasSpy()
denseResult.tasks[0].drawSegment(denseCanvas, 0, denseResult.tasks[0].height)
assert.ok(callText(denseCanvas).includes('P1'), 'a dense same-position cluster should use a compact point key')
denseIds.filter((_, index) => index % 2 === 0).forEach((_, index) => {
  const fixtureId = denseIds[index * 2]
  assert.equal(densePositionMarks[fixtureId], 'P1',
    'each co-located fixture ledger row must map to the same visible point key')
})
assert.equal(Object.keys(densePositionMarks).length, 26,
  'a same-point key maps every placed global number, including non-consecutive numbers around unplaced fixtures')
const denseReportSource = structuredClone(source)
denseReportSource.lighting = denseGroundFixtures.lighting
const densePayload = reportModel.buildReportPayload(denseReportSource, [lightingItem.id], denseResult.tasks,
  { includeDmxDetails: true })
const denseCells = legendCells(densePayload)
assert.equal(denseCells.length, denseIds.length, 'the lighting ledger keeps every co-located and unplaced fixture')
denseCells.filter((_, index) => index % 2 === 0).forEach((cell) => {
  assert.equal(cell.positionMark, 'P1', 'every co-located ledger cell points to the same P1 marker')
})
denseCells.filter((_, index) => index % 2 === 1).forEach((cell) => {
  assert.equal(cell.status, '未布置', 'unplaced lamps receive one visible unplaced status')
  assert.equal(cell.positionMark, '', 'unplaced lamps do not receive a point marker')
})
const denseReportText = drawReportText(densePayload, 'dmx-details')
assert.equal(denseReportText.filter((text) => text === '未布置').length, 25,
  'the rendered dense report marks each truly unplaced fixture once')

const crossGroupItem = structuredClone(lightingItem)
const crossGroupIds = ['cross-a-1', 'cross-a-2', 'cross-b-1', 'cross-b-2']
const crossGroupA = 'group-cross-a'
const crossGroupB = 'group-cross-b'
const crossGroupPositions = {
  'cross-a-1': { kind: 'ground', x: 0.5, y: 0.5 },
  'cross-a-2': { rodId: lightingLayout.internalRods[0].id, t: 0.25 },
  'cross-b-1': { kind: 'ground', x: 0.5, y: 0.5 },
  'cross-b-2': { kind: 'ground', x: 0.82, y: 0.77 },
}
crossGroupItem.lighting.scheme.groupIds = [crossGroupA, crossGroupB]
crossGroupItem.lighting.scheme.fixtureIdsByGroup = {
  [crossGroupA]: ['cross-a-1', 'cross-a-2'],
  [crossGroupB]: ['cross-b-1', 'cross-b-2'],
}
crossGroupItem.lighting.scheme.preferences.allocationMode = 'manual'
crossGroupItem.lighting.scheme.preferences.groups = [crossGroupA, crossGroupB].map((name, index) => ({
  name: index === 0 ? 'A 域顶光组' : 'B 域面光组',
  fixtureSource: 'custom',
  fixtureModel: '',
  customName: index === 0 ? 'A 域定制灯' : 'B 域定制灯',
  fixtureCount: 2,
  channelCount: 6,
  targetUniverse: index === 0 ? 'A' : 'B',
}))
crossGroupItem.lighting.fixtures = [
  ['cross-b-1', crossGroupB, 'B003', 'B003-B008', 1],
  ['cross-a-1', crossGroupA, 'A501', 'A501-A506', 1],
  ['cross-b-2', crossGroupB, 'B009', 'B009-B014', 2],
  ['cross-a-2', crossGroupA, 'A507', 'A507-A512', 2],
].map(([stableId, fixtureGroupId, addressText, rangeText, fixtureIndex]) => ({
  ...templateFixture,
  stableId,
  groupId: fixtureGroupId,
  fixtureIndex,
  addressText,
  rangeText,
  universeLabel: fixtureGroupId === crossGroupA ? 'A' : 'B',
  channelCount: 6,
  position: crossGroupPositions[stableId],
}))
crossGroupItem.lighting.scheme.layout.positionsById = crossGroupPositions
const crossGroupResult = adapter.buildReportImageTasks(crossGroupItem, source.project.name)
assert.equal(crossGroupResult.ok, true, crossGroupResult.error)
assert.deepEqual(crossGroupResult.coveredFixtureIds, ['cross-a-1', 'cross-a-2', 'cross-b-1', 'cross-b-2'])
assert.deepEqual(crossGroupResult.unplacedFixtureIds, [])
assert.deepEqual(positionMarks(crossGroupResult), { 'cross-a-1': 'P1', 'cross-b-1': 'P1' },
  'co-located placements in different groups share one point mark while preserving the saved global numbers')
const crossGroupCanvas = createCanvasSpy()
crossGroupResult.tasks.forEach((task) => task.drawSegment(crossGroupCanvas, 0, task.height))
const crossGroupDiagramText = callText(crossGroupCanvas)
assert.ok(crossGroupDiagramText.includes('P1'))
assert.ok(crossGroupDiagramText.includes('#2') && crossGroupDiagramText.includes('#4'))
assert.ok(!crossGroupDiagramText.includes('#1') && !crossGroupDiagramText.includes('#3'),
  'the shared physical point is labeled once with P1, not two overlapping fixture numbers')
const crossGroupSource = structuredClone(source)
crossGroupSource.lighting = crossGroupItem.lighting
const crossGroupPayload = reportModel.buildReportPayload(crossGroupSource, [lightingItem.id], crossGroupResult.tasks,
  { includeDmxDetails: true })
const crossGroupCells = legendCells(crossGroupPayload)
assert.deepEqual(crossGroupCells.map((cell) => cell.label), ['#1', '#2', '#3', '#4'],
  'the compact legend assigns global numbers in group order even when fixture snapshots are interleaved')
assert.deepEqual(crossGroupCells.map((cell) => [cell.range, cell.positionMark, cell.status]), [
  ['A501-A506', 'P1', '地面'],
  ['A507-A512', '', ''],
  ['B003-B008', 'P1', '地面'],
  ['B009-B014', '', '地面'],
], 'all groups preserve complete domain-qualified DMX ranges and distinguish shared P1 from ground status')
const crossGroupOutputText = drawReportText(crossGroupPayload, true)
assert.ok(crossGroupOutputText.indexOf(crossGroupResult.tasks[0].title) < crossGroupOutputText.indexOf('逐灯 DMX 地址表'))
assert.ok(crossGroupOutputText.includes('A501-A506') && crossGroupOutputText.includes('B003-B008'),
  'the actual body renderer draws full DMX ranges from both groups')
assert.ok(crossGroupOutputText.includes('P1') && crossGroupOutputText.includes('地面'))

const sharedLegacyPoint = structuredClone(lightingItem)
const sharedLegacyIds = sharedLegacyPoint.lighting.fixtures.map((fixture) => fixture.stableId)
sharedLegacyIds.forEach((fixtureId, index) => {
  const position = { rodId: lightingLayout.internalRods[0].id, t: index ? 0.75 : 0.25, legacyPoint: { x: 0.5, y: 0.5 } }
  const fixture = sharedLegacyPoint.lighting.fixtures.find((entry) => entry.stableId === fixtureId)
  fixture.position = position
  sharedLegacyPoint.lighting.scheme.layout.positionsById[fixtureId] = position
})
const sharedLegacyResult = adapter.buildReportImageTasks(sharedLegacyPoint, source.project.name)
assert.equal(sharedLegacyResult.ok, true, sharedLegacyResult.error)
assert.deepEqual(positionMarks(sharedLegacyResult), Object.fromEntries(sharedLegacyIds.map((id) => [id, 'P1'])),
  'legacyPoint geometry overrides rod t when assigning a co-located point key')
const sharedLegacySource = structuredClone(source)
sharedLegacySource.lighting = sharedLegacyPoint.lighting
const sharedLegacyPayload = reportModel.buildReportPayload(sharedLegacySource, [lightingItem.id], sharedLegacyResult.tasks,
  { includeDmxDetails: true })
const sharedLegacyCells = legendCells(sharedLegacyPayload)
assert.equal(sharedLegacyCells.length, sharedLegacyIds.length)
assert.ok(sharedLegacyCells.every((cell) => cell.positionMark === 'P1'),
  'legacy co-located fixtures keep their point key in the corresponding global-numbered legend cells')

const distinctLegacyPoint = structuredClone(sharedLegacyPoint)
const distinctLegacyIds = distinctLegacyPoint.lighting.fixtures.map((fixture) => fixture.stableId)
distinctLegacyIds.forEach((fixtureId, index) => {
  const position = { rodId: lightingLayout.internalRods[0].id, t: 0.5, legacyPoint: { x: index ? 0.75 : 0.25, y: 0.5 } }
  const fixture = distinctLegacyPoint.lighting.fixtures.find((entry) => entry.stableId === fixtureId)
  fixture.position = position
  distinctLegacyPoint.lighting.scheme.layout.positionsById[fixtureId] = position
})
const distinctLegacyResult = adapter.buildReportImageTasks(distinctLegacyPoint, source.project.name)
assert.equal(distinctLegacyResult.ok, true, distinctLegacyResult.error)
assert.deepEqual(positionMarks(distinctLegacyResult), {},
  'the same rod t with distinct legacyPoint coordinates must remain two separate markers')

const nearbyDense = structuredClone(manyGroundFixtures)
nearbyDense.lighting.fixtures = denseIds.slice(0, 3).map((stableId, index) => ({
  ...templateFixture,
  stableId,
  groupId,
  fixtureIndex: index + 1,
  addressText: `A${String(index + 1).padStart(3, '0')}`,
  rangeText: `A${String(index + 1).padStart(3, '0')}-A${String(index + 6).padStart(3, '0')}`,
  position: { kind: 'ground', x: 0.5 + index * 0.0001, y: 0.5 },
}))
nearbyDense.lighting.scheme.preferences.groups[0].fixtureCount = 3
nearbyDense.lighting.scheme.fixtureIdsByGroup[groupId] = denseIds.slice(0, 3)
nearbyDense.lighting.scheme.layout.positionsById = Object.fromEntries(
  nearbyDense.lighting.fixtures.map((fixture) => [fixture.stableId, fixture.position]),
)
const nearbyDenseResult = adapter.buildReportImageTasks(nearbyDense, source.project.name)
assert.equal(nearbyDenseResult.ok, true, nearbyDenseResult.error)
const nearbyOverviewTasks = nearbyDenseResult.tasks.filter((task) => task.reportRole !== 'detail')
const nearbyDetailTasks = nearbyDenseResult.tasks.filter((task) => task.reportRole === 'detail')
assert.equal(nearbyOverviewTasks.length, 1, 'nearby distinct placements retain one full-stage overview')
assert.ok(nearbyDetailTasks.length < nearbyDense.lighting.fixtures.length,
  'local diagrams are reserved for marker collisions instead of one page per fixture')
const nearbyTextByTask = []
nearbyDenseResult.tasks.forEach((task) => {
  const canvas = createCanvasSpy()
  task.drawSegment(canvas, 0, task.height)
  const taskText = callText(canvas)
  nearbyTextByTask.push(...taskText)
  if (task.reportRole === 'detail') assert.ok(task.title.includes('局部'), 'local collision views have clear titles')
  else assert.equal(task.title, '灯位总图', 'the full-stage view has its own title')
})
const nearbyPositionMarks = positionMarks(nearbyDenseResult)
nearbyDense.lighting.fixtures.forEach((fixture, index) => {
  const marker = nearbyPositionMarks[fixture.stableId] || `#${index + 1}`
  assert.ok(nearbyTextByTask.includes(marker), `the overview or a local view preserves marker ${marker}`)
})

const audioItem = calculationItems.find((item) => item.record.module === 'audioWiring')
const audio = audioBridge.buildRecordModel(audioItem)
assert.equal(audio.ok, true, audio.error)
const unknownAudio = structuredClone(audioItem)
unknownAudio.record.preferences.outputId = 'historic-unknown-port'
assert.equal(audioBridge.buildRecordModel(unknownAudio).ok, false, 'unknown saved connector models must not use current defaults')
const editedAudioText = structuredClone(audioItem)
editedAudioText.record.resultText += '\n历史结果被改写'
assert.match(audioBridge.buildRecordModel(editedAudioText).error, /文本不一致/)
const photos = Object.fromEntries(audioPhotos.getModelPhotoSpecs(audio.model)
  .map((spec) => [spec.key, { width: spec.width, height: spec.height }]))
const audioCanvas = createCanvasSpy()
audioRenderer.drawWiringReport(audioCanvas, audio.model, 720, audio.height, { ...audio.options, photos })
assert.ok(callText(audioCanvas).length > 0, 'audio-wiring report renderer should draw its saved connection diagram')
assert.ok(audioCanvas.calls.filter((call) => call.method === 'drawImage').length >= 2,
  'audio-wiring report should use the native connector photos')

const wiring = require('../../../pages/project-wiring/report')
const wiringReport = wiring.buildScheduleReportPages(source.project.name, source.schedule, 'project')
assert.equal(wiringReport.lineCount, 2)
assert.ok(wiringReport.pages.length > 0)
const wiringCanvas = createCanvasSpy()
wiring.drawScheduleReport(wiringCanvas, wiringReport.pages[0], { theme: 'light' })
const wiringText = callText(wiringCanvas).join('\n')
assert.ok(wiringText.includes('OUT 1') && wiringText.includes('IN L'))
assert.ok(wiringText.includes('OUT 2') && wiringText.includes('IN R'))
assert.ok(wiringText.includes('18.') && wiringText.includes('5 m') && wiringText.includes('20') && wiringText.includes('m'))

const longRecord = makeLongDmxRecord()
assert.ok(longRecord.resultText.split('\n').length > adapter.MAX_RESULT_LINES)
const longResult = adapter.buildReportImageTasks({ id: 'record:long-dmx', type: 'calculation', record: longRecord }, '', nativeMeasureContext)
assert.equal(longResult.ok, true, longResult.error)
assert.ok(longResult.tasks.length > 1, 'long saved results must be paginated instead of truncated at 20 lines')
const longDrawText = longResult.tasks.flatMap((task) => drawEverySegment(task).flatMap(({ canvas }) => callText(canvas)))
assert.ok(longDrawText.some((line) => line.includes('A001')))
assert.ok(longDrawText.some((line) => line.includes('A211')), 'the last saved fixture address must appear in a generated image')

const manualDmx = makeLongDmxRecord()
manualDmx.id = 'record-report-manual-dmx'
manualDmx.preferences.allocationMode = 'manual'
manualDmx.preferences.groupSummary = '历史手动域编址'
manualDmx.preferences.groups = manualDmx.preferences.groups.slice(0, 1).map((group) => ({
  ...group, fixtureCount: '3', targetUniverse: 'D',
}))
manualDmx.resultText = buildDmxResultText(manualDmx.preferences)
const manualResult = adapter.buildReportImageTasks({ id: 'record:manual-dmx', type: 'calculation', record: manualDmx }, '', nativeMeasureContext)
assert.equal(manualResult.ok, true, manualResult.error)
const manualText = manualResult.tasks.flatMap((task) => drawEverySegment(task).flatMap(({ canvas }) => callText(canvas))).join('\n')
assert.ok(manualText.includes('D001') && manualText.includes('D013'), 'saved manual DMX domain and ranges must remain visible')
const unknownManualDmx = structuredClone(manualDmx)
unknownManualDmx.preferences.groups[0].targetUniverse = 'Z'
unknownManualDmx.resultText = buildDmxResultText(unknownManualDmx.preferences)
const unknownManualResult = adapter.buildReportImageTasks({ id: 'record:unknown-manual-dmx', type: 'calculation', record: unknownManualDmx })
assert.equal(unknownManualResult.ok, false)
assert.match(unknownManualResult.error, /手动编址.*域无法识别/)

const cameraItem = calculationItems.find((item) => item.record.module === 'camera')
const cameraTask = adapter.buildReportImageTasks(cameraItem, '', nativeMeasureContext).tasks[0]
const cameraSegments = adapter.splitTaskIntoSegments(cameraTask, 500)
assert.ok(cameraSegments.length > 1, 'a tall native tool image should be segmented at its original size')
assert.equal(cameraSegments.at(-1).top + cameraSegments.at(-1).height, cameraTask.height)
const translated = cameraSegments.map((segment) => {
  const canvas = createCanvasSpy()
  cameraTask.drawSegment(canvas, segment.top, segment.height)
  return canvas.calls.find((call) => call.method === 'translate')?.args
})
assert.deepEqual(translated, cameraSegments.map((segment) => [0, -segment.top]))

const badCamera = structuredClone(cameraItem)
badCamera.record.preferences.cameraCalculationVersion = 999
const badVersion = adapter.buildReportImageTasks(badCamera, '', nativeMeasureContext)
assert.equal(badVersion.ok, false)
assert.match(badVersion.error, /版本|无法识别|不支持/)
const badDmx = structuredClone(calculationItems.find((item) => item.record.module === 'dmxAddress'))
badDmx.record.resultText = `${badDmx.record.resultText}\n人为更改的历史结果`
const mismatch = adapter.buildReportImageTasks(badDmx)
assert.equal(mismatch.ok, false)
assert.match(mismatch.error, /不一致/)

const splItem = calculationItems.find((item) => item.record.module === 'spl')
const missingMeasurement = adapter.buildReportImageTasks(splItem)
assert.equal(missingMeasurement.ok, false, 'native text layout must refuse when no platform measurement context is supplied')
assert.match(missingMeasurement.error, /测量.*结果文字/)
const missingSavedInput = structuredClone(splItem)
delete missingSavedInput.record.preferences.distanceText
const missingInputResult = adapter.buildReportImageTasks(missingSavedInput, '', nativeMeasureContext)
assert.equal(missingInputResult.error, '这条记录缺少完整的历史输入，无法还原工具图片。',
  'user-visible snapshot errors must use plain Chinese instead of internal field names')
const wideMetrics = adapter.buildReportImageTasks(splItem, '', createCanvasSpy(1.55))
const narrowMetrics = adapter.buildReportImageTasks(splItem, '', createCanvasSpy(0.78))
assert.equal(wideMetrics.ok, true, wideMetrics.error)
assert.equal(narrowMetrics.ok, true, narrowMetrics.error)
assert.ok(wideMetrics.tasks[0].height > narrowMetrics.tasks[0].height,
  'report page height must follow the injected font metrics instead of a fixed character estimate')
drawEverySegment(wideMetrics.tasks[0], adapter.REPORT_SEGMENT_HEIGHT, 1.55)

const longLimiter = structuredClone(calculationItems.find((item) => item.record.module === 'limiter'))
const longReviewText = '超长现场复核文本'.repeat(36)
longLimiter.record.resultText += `\n额外事项：${longReviewText}`
const originalLongLimiter = structuredClone(longLimiter.record)
const longLimiterTasks = adapter.buildReportImageTasks(longLimiter, '', createCanvasSpy(1.42))
assert.equal(longLimiterTasks.ok, true, longLimiterTasks.error)
assert.ok(longLimiterTasks.tasks.length > 1, 'long saved limiter text must continue on another original-renderer page')
const longLimiterNativeText = drawEverySegment(longLimiterTasks.tasks[0], adapter.REPORT_SEGMENT_HEIGHT, 1.42)
  .flatMap(({ canvas }) => callText(canvas)).join('')
const longLimiterContinuationText = longLimiterTasks.tasks.slice(1)
  .flatMap((task) => drawEverySegment(task, adapter.REPORT_SEGMENT_HEIGHT, 1.42))
  .flatMap(({ canvas }) => callText(canvas)).join('')
assert.equal((longLimiterNativeText.match(/超长/g) || []).length, 36,
  'the specialized limiter renderer must receive the complete unsplit snapshot')
assert.equal((longLimiterContinuationText.match(/超长/g) || []).length, 36,
  'generic limiter continuation must independently preserve the complete original paragraph')
assert.deepEqual(longLimiter.record, originalLongLimiter, 'rendering must not rewrite the saved limiter snapshot')

const gainSnapshot = structuredClone(gainItem)
const originalGainRecord = structuredClone(gainSnapshot.record)
const gainTasksResult = adapter.buildReportImageTasks(gainSnapshot, '', createCanvasSpy(1.22))
assert.equal(gainTasksResult.ok, true, gainTasksResult.error)
assert.ok(gainTasksResult.tasks.length >= 2, 'gain report should retain its native image and concise narrative supplement')
const gainNativeText = drawEverySegment(gainTasksResult.tasks[0], adapter.REPORT_SEGMENT_HEIGHT, 1.22)
  .flatMap(({ canvas }) => callText(canvas)).join('')
assert.ok(gainNativeText.includes('平均电平随节目内容与动态变化'),
  'native gain DSP input table must receive the whole saved value rather than a first-page fragment')
assert.ok(gainNativeText.includes('不要重复衰减。'),
  'native gain warning must retain its complete ending punctuation')
assert.ok(!gainNativeText.includes('不要重复衰减。减。'), 'native warning must not acquire an orphan continuation fragment')
const gainSupplementCanvases = gainTasksResult.tasks.slice(1)
  .flatMap((task) => drawEverySegment(task, adapter.REPORT_SEGMENT_HEIGHT, 1.22))
  .map(({ canvas }) => canvas)
const gainSupplementText = gainSupplementCanvases.flatMap(callText)
assert.ok(gainSupplementText.join('').includes('结果边界：系统对齐衰减只建立电气基准'),
  'gain supplements should retain the first complete narrative paragraph')
assert.ok(gainSupplementText.join('').includes('现场复核：用测试信号、电平表和功放指示灯核对；理论值不替代实际校准。'),
  'gain supplements should retain the last complete narrative paragraph')
assert.ok(!gainSupplementText.some((line) => line.trim() === '减。'),
  'generic gain continuation must not contain an orphan fragment from the native warning')
assert.ok(!gainSupplementText.some((line) => line.startsWith('DSP 输入表目标：')
  || line.startsWith('输入级档位：') || line.startsWith('工作条件：') || line.startsWith('DSP 标定：')),
  'supplement pages must not duplicate conditions already in the summary or specialized image')
assert.deepEqual(gainSnapshot.record, originalGainRecord, 'rendering must preserve every saved gain input and result line')

const flowStorage = seed.createReportQaStorage()
const flowWorkspace = flowStorage['audioTool.dmxLightingWorkspace.v2']
const flowScheme = flowWorkspace.contexts[seed.projectId].scheme
const flowFixtureId = flowScheme.fixtureIdsByGroup[flowScheme.groupIds[0]][0]
flowScheme.layout.positionsById[flowFixtureId] = { kind: 'ground', x: 0, y: 1 }
const flowCanvases = []
const flowWx = {
  getStorageSync: (key) => flowStorage[key],
  createCanvasContext() {
    const canvas = createCanvasSpy()
    canvas.draw = (reserve, callback) => callback?.()
    flowCanvases.push(canvas)
    return canvas
  },
  canvasToTempFilePath(options) { options.success({ tempFilePath: `temp://ground-report-${flowCanvases.length}.png` }) },
  showToast() {},
  vibrateShort() {},
}
const flowDefinitions = []
const previousWx = global.wx
const previousPage = global.Page
global.wx = flowWx
global.Page = (definition) => flowDefinitions.push(definition)
delete require.cache[require.resolve('../../../pages/records/report')]
require('../../../pages/records/report')
const flowPageDefinition = flowDefinitions[0]
assert.ok(flowPageDefinition, 'the normal project report page must register')
const flowPage = {
  ...flowPageDefinition,
  data: structuredClone(flowPageDefinition.data),
  setData(changes, callback) {
    this.data = { ...this.data, ...changes }
    callback?.()
  },
}
flowPage.onLoad({ id: seed.projectId })
const flowReportItems = reportModel.getProjectReportSections(flowPage.reportSource).flatMap((section) => section.items)
const flowLightingItem = flowReportItems.find((item) => item.type === 'lighting')
const flowWiringItems = flowReportItems.filter((item) => item.type === 'wiring')
assert.ok(flowLightingItem, 'the seeded project must produce a lighting report candidate')
flowPage.updateSelection([...flowWiringItems, flowLightingItem].map((item) => item.id))
flowPage.generateReport()
assert.equal(flowPage.data.mode, 'preview', flowPage.data.pageStatus)
assert.equal(flowPage.data.isGenerating, false)
assert.equal(flowPage.data.pageCount, flowPage._buildingPayload.pages.length,
  'the normal report flow must keep wiring and lighting diagrams inside the report body pages')
assert.deepEqual(flowPage._buildingPayload.attachments, [],
  'the normal report flow leaves both optional appendices off by default')
assert.ok(flowPage._buildingPayload.pages.flatMap((page) => page.lines).some((line) => line.style === 'diagram'),
  'the normal report payload must contain the preflighted lighting diagram')
const flowWiringRows = flowPage._buildingPayload.pages.flatMap((page) => page.lines)
  .filter((line) => line.style === 'wiring-table-row')
assert.equal(flowWiringRows.length, flowWiringItems.length, 'the body must include one row per selected project line')
flowWiringItems.forEach((item) => {
  const row = flowWiringRows.find((line) => line.columns.title.includes(item.line.code))
  assert.ok(row && row.columns.title.includes(item.line.code)
    && row.columns.route.includes(item.line.fromPort) && row.columns.route.includes(item.line.toPort)
    && row.cells.find((cell) => cell.key === 'length').lines.join('') === `${item.line.lengthText} m`
    && row.cells.find((cell) => cell.key === 'status').lines.join('') === item.statusText,
  `the route row prints its own length and construction status for ${item.line.code}`)
})
const flowLightingFixture = flowPage.reportSource.lighting.fixtures[0]
const flowGlobalFixtureIds = flowPage.reportSource.lighting.scheme.groupIds
  .flatMap((groupId) => flowPage.reportSource.lighting.scheme.fixtureIdsByGroup[groupId])
const flowLightingRows = flowPage._buildingPayload.pages.flatMap((page) => page.lines)
  .filter((line) => line.style === 'lighting-address-group')
const flowFixtureNumber = `#${flowGlobalFixtureIds.indexOf(flowLightingFixture.stableId) + 1}`
assert.ok(flowLightingRows.some((line) => line.fixtureRange.includes(flowFixtureNumber)
  && line.addressRange.includes(flowLightingFixture.addressText)),
  'the default body index keeps the fixture number and grouped complete address span')
assert.ok(!/約\d+%|[XY]\s*[:：]/.test(JSON.stringify(flowLightingRows)),
  'the grouped body index does not repeat coordinates or percentages')
assert.ok(flowCanvases.some((canvas) => canvas.calls.some((call) => call.method === 'clip')),
  'the normal report renderer must draw the embedded diagram inside a body canvas')
assert.ok(flowPage.data.reportPages.every((page) => !page.itemId), 'wiring and lighting must not be appended as duplicate image pages')
assert.equal(flowPage._activeReportBridge, undefined, 'a wiring-plus-lighting report must not open any bridge')
assert.equal(flowPage._imageQueue, null, 'body diagrams must not create a duplicate image queue')
global.wx = previousWx
global.Page = previousPage

console.log(`Report snapshot adapter: PASS (${directImageCount} direct native images, audio-wiring connector photos, ${wiringReport.lineCount} wiring lines, lighting addresses, complete long DMX pages)`)
