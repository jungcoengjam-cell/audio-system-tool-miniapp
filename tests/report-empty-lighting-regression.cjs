const assert = require('node:assert/strict')
const {
  buildReportPayload,
  getProjectReportSections,
  loadProjectReportSource,
  readLightingProjectContext,
} = require('../pages/records/report-model')
const { buildLightingTask } = require('../pages/records/report-snapshot-adapter')
const { drawReportPage } = require('../pages/records/report-renderer')
const { calculateScheme, WORKSPACE_KEY } = require('../pages/dmx-layout/lighting-workspace')

const projectId = 'report-empty-lighting-a'
const otherProjectId = 'report-empty-lighting-b'

function makeEmptyEntry(revision, layout = null) {
  return {
    revision,
    scheme: {
      version: 2,
      preferences: { startAddressText: '1', allocationMode: 'auto', groupSummary: '', groups: [] },
      groupIds: [],
      fixtureIdsByGroup: {},
      checksById: {},
      layout,
    },
  }
}

function makeFixtureEntry(project, fixtureId) {
  const groupId = `group-${project}`
  return {
    revision: 4,
    scheme: {
      version: 2,
      preferences: {
        startAddressText: '1',
        allocationMode: 'auto',
        groupSummary: '临时灯具 × 1',
        groups: [{
          name: '临时灯具',
          fixtureModel: '',
          fixtureSource: 'custom',
          fixtureCount: 1,
          channelCount: 6,
          targetUniverse: 'A',
        }],
      },
      groupIds: [groupId],
      fixtureIdsByGroup: { [groupId]: [fixtureId] },
      checksById: {},
      layout: {
        stageWidthText: '12',
        stageDepthText: '8',
        apronDirection: 'bottom',
        internalRods: [{ id: 'report-internal-1', distance: 4 }],
        frontRods: [],
        positionsById: {},
      },
    },
  }
}

function read(project, contexts) {
  return readLightingProjectContext(project, {
    getStorage: (key) => {
      assert.equal(key, WORKSPACE_KEY)
      return { version: 1, contexts }
    },
    calculateScheme,
  })
}

function reportSections(lighting) {
  return getProjectReportSections({
    ok: true,
    project: { id: projectId, name: '测试项目' },
    records: [],
    schedule: { devices: [], lines: [] },
    lighting,
  })
}

function makeLightingReport(lighting, id = projectId) {
  const source = {
    ok: true,
    project: { id, name: '测试项目' },
    records: [],
    schedule: { devices: [], lines: [] },
    lighting,
  }
  const selectedIds = [`lighting:${id}`]
  const draft = buildReportPayload(source, selectedIds)
  const lightingItem = getProjectReportSections(source).flatMap((section) => section.items)
    .find((item) => item.id === selectedIds[0])
  const plan = lightingItem ? buildLightingTask(lightingItem) : { ok: true, tasks: [] }
  const payload = plan.ok
    ? buildReportPayload(source, selectedIds, plan.tasks, {
      includeDmxDetails: true,
      lightingOverviewSnapshotsById: lightingItem ? { [lightingItem.id]: plan.overviewSnapshot } : {},
    })
    : draft
  return { source, plan, payload }
}

function legendCells(payload) {
  const detailPages = (payload.attachments || []).find((attachment) => attachment.id === 'dmx-details')?.pages || []
  return detailPages.flatMap((page) => page.lines)
    .filter((line) => line.style === 'fixture-legend')
    .flatMap((line) => line.cells || [])
}

function legendCell(payload, label) {
  return legendCells(payload).find((cell) => cell.label === label)
}

function renderReportText(payload, includeAttachments = false) {
  const calls = []
  const context = new Proxy({
    font: '16px sans-serif',
    measureText(value) { return { width: [...String(value)].length * 9 } },
  }, {
    get(target, key) {
      if (key in target) return target[key]
      if (typeof key === 'symbol') return target[key]
      return (...args) => calls.push({ method: String(key), args })
    },
    set(target, key, value) { target[key] = value; return true },
  })
  const pages = includeAttachments
    ? [...payload.pages, ...(payload.attachments || []).flatMap((attachment) => attachment.pages || [])]
    : payload.pages
  pages.forEach((page) => drawReportPage(context, page, payload.project))
  return calls.filter((call) => call.method === 'fillText').map((call) => String(call.args[0]))
}

function makePositionedFixtureEntry(project, fixtureIds, positionsById) {
  const groupId = `group-${project}`
  return {
    revision: 9,
    scheme: {
      version: 2,
      preferences: {
        startAddressText: '1',
        allocationMode: 'auto',
        groupSummary: `测试灯具 × ${fixtureIds.length}`,
        groups: [{
          name: '测试灯具',
          fixtureModel: '',
          fixtureSource: 'custom',
          fixtureCount: fixtureIds.length,
          channelCount: 6,
          targetUniverse: 'A',
        }],
      },
      groupIds: [groupId],
      fixtureIdsByGroup: { [groupId]: fixtureIds },
      checksById: {},
      layout: {
        stageWidthText: '12',
        stageDepthText: '8',
        apronDirection: 'bottom',
        internalRods: [{ id: 'report-internal-1', distance: 4 }],
        frontRods: [{ id: 'report-front-1', distance: 2 }],
        legacySideRods: [
          { id: 'report-left-1', distance: 1, startT: 0, endT: 1, side: 'left', positionIndex: 0 },
          { id: 'report-right-2', distance: 1, startT: 0, endT: 1, side: 'right', positionIndex: 1 },
        ],
        positionsById,
      },
    },
  }
}

for (const [label, emptyEntry] of [
  ['revision>0 empty scheme', makeEmptyEntry(3)],
  ['empty layout', makeEmptyEntry(5, { positionsById: {} })],
  ['all fixtures deleted with stale layout positions', makeEmptyEntry(8, {
    positionsById: { 'deleted-fixture': { x: 0.5, y: 0.5 } },
  })],
]) {
  const result = read(projectId, { [projectId]: emptyEntry })
  assert.equal(result.ok, true, `${label}: ${result.error || ''}`)
  assert.equal(result.lighting, null, `${label} must not create a lighting candidate`)
  assert(!reportSections(result.lighting).some((section) => section.key === 'lighting'),
    `${label} must not add a lighting section or report page`)
}

const unplaced = read(projectId, { [projectId]: makeFixtureEntry(projectId, 'fixture-unplaced') })
assert.equal(unplaced.ok, true, unplaced.error)
assert.equal(unplaced.lighting.fixtures.length, 1, 'a real fixture remains reportable before placement')
assert.equal(unplaced.lighting.fixtures[0].stableId, 'fixture-unplaced')
assert.equal(unplaced.lighting.fixtures[0].position, null, 'unplaced fixtures keep their empty position')
assert.equal(Object.hasOwn(unplaced.lighting.scheme.layout.positionsById, 'fixture-unplaced'), false,
  'a truly absent saved position is retained as unplaced')
assert.equal(reportSections(unplaced.lighting).find((section) => section.key === 'lighting').items.length, 1)
const unplacedReport = makeLightingReport(unplaced.lighting)
const unplacedPayload = unplacedReport.payload
const unplacedDiagram = unplacedReport.plan
assert.equal(unplacedDiagram.ok, true, unplacedDiagram.error)
assert.deepEqual(unplacedDiagram.tasks, [], 'a valid plan with no placed fixtures keeps its ledger without a blank stage image')
assert.deepEqual(unplacedDiagram.unplacedFixtureIds, ['fixture-unplaced'])
assert.equal(legendCell(unplacedPayload, '#1')?.status, '未布置', 'a missing position key is a genuine unplaced fixture')
assert.equal(unplacedPayload.pages.flatMap((page) => page.lines).filter((line) => line.style === 'diagram').length, 0)
assert.equal(renderReportText(unplacedPayload).filter((text) => text === '未布置').length, 1,
  'the body summarizes the unplaced group once without a repeated address list')

const allUnplacedEntry = makeFixtureEntry(projectId, 'fixture-unplaced-a')
const allUnplacedGroupId = allUnplacedEntry.scheme.groupIds[0]
allUnplacedEntry.scheme.fixtureIdsByGroup[allUnplacedGroupId].push('fixture-unplaced-b')
allUnplacedEntry.scheme.preferences.groups[0].fixtureCount = 2
allUnplacedEntry.scheme.groupSummary = '临时灯具 × 2'
const allUnplaced = read(projectId, { [projectId]: allUnplacedEntry })
assert.equal(allUnplaced.ok, true, allUnplaced.error)
const allUnplacedReport = makeLightingReport(allUnplaced.lighting)
assert.equal(allUnplacedReport.plan.ok, true, allUnplacedReport.plan.error)
assert.deepEqual(allUnplacedReport.plan.tasks, [], 'a fully unplaced group has no blank diagram page')
assert.deepEqual(allUnplacedReport.plan.unplacedFixtureIds, ['fixture-unplaced-a', 'fixture-unplaced-b'])
assert.deepEqual(legendCells(allUnplacedReport.payload).map((cell) => cell.status), ['未布置', '未布置'])
assert.equal(renderReportText(allUnplacedReport.payload).filter((text) => text === '未布置').length, 1,
  'the default body summarizes a fully unplaced group once')
assert.equal(renderReportText(allUnplacedReport.payload, true).filter((text) => text === '未布置').length, 3,
  'the optional appendix adds one detail status for each unplaced fixture')

const positionFixtureIds = [
  'fixture-internal', 'fixture-front', 'fixture-left', 'fixture-right',
  'fixture-internal-kind-marker', 'fixture-front-legacy-marker',
  'fixture-ground-kind', 'fixture-ground-legacy', 'fixture-unplaced-report',
]
const positionsById = {
  'fixture-internal': { rodId: 'report-internal-1', t: .25 },
  'fixture-front': { rodId: 'report-front-1', t: .5 },
  'fixture-left': { rodId: 'report-left-1', t: .4 },
  'fixture-right': { rodId: 'report-right-2', t: .6 },
  'fixture-internal-kind-marker': { kind: 'rod', rodId: 'report-internal-1', t: .75 },
  'fixture-front-legacy-marker': { ground: false, rodId: 'report-front-1', t: .75 },
  'fixture-ground-kind': { kind: 'ground', x: .25, y: .75 },
  'fixture-ground-legacy': { ground: true, x: .75, y: .25 },
}
const positionedEntry = makePositionedFixtureEntry(projectId, positionFixtureIds, positionsById)
const positionedStorageBefore = JSON.stringify(positionedEntry)
const positioned = read(projectId, { [projectId]: positionedEntry })
assert.equal(positioned.ok, true, positioned.error)
const positionedReport = makeLightingReport(positioned.lighting)
const positionedPayload = positionedReport.payload
assert.ok(positionedPayload, 'positioned lighting remains reportable')
assert.equal(positionedReport.plan.ok, true, positionedReport.plan.error)
assert.ok(positionedReport.plan.tasks.length > 0, 'placed rod and ground fixtures must produce an embedded diagram')
const positionedRenderText = renderReportText(positionedPayload)
const positionedReportText = positionedRenderText.join('\n')
const positionedLines = positionedPayload.pages.flatMap((page) => page.lines)
const positionedDiagramIndex = positionedLines.findIndex((line) => line.style === 'diagram')
const positionedIndexHeader = positionedLines.findIndex((line) => line.style === 'lighting-address-table-head')
assert.ok(positionedDiagramIndex >= 0 && positionedIndexHeader > positionedDiagramIndex,
  'the native overview diagram is ordered before the grouped address index')
assert.ok(positionedRenderText.indexOf('灯位总图') < positionedRenderText.indexOf('连续地址范围'),
  'actual report drawing renders the overview before the grouped address index')
assert.deepEqual(positionedPayload.attachments.map((attachment) => attachment.id), ['dmx-details'],
  'per-fixture status rows remain in the opted-in appendix')
assert.doesNotMatch(positionedReportText, /"rodId"|"kind":"ground"|"ground":true/,
  'report output must not expose raw position JSON')
assert.doesNotMatch(positionedReportText, /fixture-(?:internal|front|left|right|ground|unplaced-report)/,
  'report output must not expose internal fixture identity keys')
const globalFixtureIds = positioned.lighting.scheme.groupIds
  .flatMap((groupId) => positioned.lighting.scheme.fixtureIdsByGroup[groupId])
const reportNumberById = new Map(globalFixtureIds.map((id, index) => [id, `#${index + 1}`]))
assert.ok(positionedReportText.includes('#1'), 'the readable global fixture number remains available for site checks')
const channelSummaryCount = (positionedReportText.match(/6 CH\/台/g) || []).length
assert.ok(channelSummaryCount > 0 && channelSummaryCount < positioned.lighting.fixtures.length,
  'the grouped address index retains channel mode without repeating it per fixture')
for (const fixture of positioned.lighting.fixtures) {
  const cell = legendCell(positionedPayload, reportNumberById.get(fixture.stableId))
  assert.ok(cell, `the compact legend must contain ${reportNumberById.get(fixture.stableId)}`)
  assert.ok(cell.range.includes(fixture.addressText) && cell.range.includes(fixture.rangeText),
    `the legend keeps the complete address and DMX range for fixture ${fixture.fixtureIndex}`)
  assert.ok(!/灯杆|面光杆|左侧光|右侧光|约\d+%|[XY]约/.test(`${cell.range} ${cell.status}`),
    'the legend does not repeat rod names, rod percentages, or ground coordinates for placed fixtures')
}
assert.deepEqual({ status: legendCell(positionedPayload, '#7')?.status,
  positionMark: legendCell(positionedPayload, '#7')?.positionMark },
{ status: '地面', positionMark: '' }, 'a valid ground position is marked as ground without coordinate text')
assert.deepEqual({ status: legendCell(positionedPayload, '#8')?.status,
  positionMark: legendCell(positionedPayload, '#8')?.positionMark },
{ status: '地面', positionMark: '' }, 'the legacy ground flag is marked as ground without coordinate text')
assert.equal(legendCell(positionedPayload, '#9')?.status, '未布置', 'only a missing position is reported as unplaced')
assert.deepEqual(positionedPayload.selectedItems[0].lighting, positioned.lighting,
  'report text formatting must preserve the full lighting snapshot used by the position diagram')
assert.equal(positionedPayload.project.id, projectId, 'project identity remains in the report source snapshot')
const lightingDiagram = positionedReport.plan
assert.equal(lightingDiagram.ok, true, lightingDiagram.error)
const positionMarks = Object.assign({}, ...lightingDiagram.tasks.map((task) => task.positionMarkByFixtureId || {}))
assert.deepEqual(lightingDiagram.coveredFixtureIds, positionFixtureIds.filter((id) => id !== 'fixture-unplaced-report'),
  'position diagram continues to include every placed fixture')
assert.deepEqual(lightingDiagram.unplacedFixtureIds, ['fixture-unplaced-report'],
  'position diagram retains the unplaced fixture list')
const diagramText = []
const diagramCalls = []
lightingDiagram.tasks.forEach((task) => {
  const calls = []
  const canvas = new Proxy({}, {
    get(_target, property) {
      if (property === 'calls') return calls
      if (property === 'measureText') return (value) => ({ width: Array.from(String(value)).length * 8 })
      return (...args) => calls.push({ method: String(property), args })
    },
  })
  task.drawSegment(canvas, 0, task.height)
  diagramCalls.push(...calls)
  calls.filter((call) => call.method === 'fillText').forEach((call) => diagramText.push(String(call.args[0])))
  assert.ok(task.height <= 700 && task.width === 654, 'lighting diagrams must be compact native report blocks')
})
positionFixtureIds.filter((id) => id !== 'fixture-unplaced-report').forEach((id) => {
  const label = reportNumberById.get(id)
  assert.ok(diagramText.includes(label) || positionMarks[id],
    `position diagram and the ledger must keep the same global marker for ${id}; labels=${diagramText.join('|')}; methods=${[...new Set(diagramCalls.map((call) => call.method))].join(',')}`)
})
const overviewRangeCount = positioned.lighting.fixtures
  .filter((fixture) => diagramText.some((text) => text.includes(fixture.rangeText))).length
assert.ok(overviewRangeCount < positioned.lighting.fixtures.length,
  'the overview sidebar stays compact while the DMX appendix carries all individual ranges')
assert.equal(reportNumberById.get('fixture-unplaced-report'), '#9', 'unplaced lamps still occupy their global ledger number')
assert.equal(positionedRenderText.filter((text) => text === '未布置').length, 1,
  'the actual report body summarizes the unplaced status once')
assert.equal(JSON.stringify(positionedEntry), positionedStorageBefore, 'report generation must not mutate saved position data')

const unknownPositionEntry = makePositionedFixtureEntry(projectId, ['fixture-unknown-position'], {
  'fixture-unknown-position': { rodId: 'missing-rod', t: .5 },
})
const unknownPosition = read(projectId, { [projectId]: unknownPositionEntry })
assert.equal(unknownPosition.ok, true, unknownPosition.error)
const unknownReport = makeLightingReport(unknownPosition.lighting)
assert.equal(unknownReport.plan.ok, false, 'an unknown historical rod must block image generation')
assert.match(unknownReport.plan.error, /历史位置无法还原/)
assert.equal(unknownReport.plan.unplacedFixtureIds, undefined,
  'an unknown historical rod must not enter the genuine unplaced list')
assert.match(unknownReport.payload.error, /历史位置无法还原/)
assert.deepEqual(unknownReport.payload.pages, [], 'a damaged saved position blocks report generation without partial pages')
assert.deepEqual(unknownReport.payload.attachments, [], 'a damaged saved position cannot leave partial detail appendices')

for (const invalidField of ['side', 'positionIndex']) {
  const invalidLegacyRodEntry = makePositionedFixtureEntry(projectId, ['fixture-invalid-legacy-position'], {
    'fixture-invalid-legacy-position': { rodId: 'report-left-1', t: .5 },
  })
  delete invalidLegacyRodEntry.scheme.layout.legacySideRods[0][invalidField]
  const invalidLegacyRod = read(projectId, { [projectId]: invalidLegacyRodEntry })
  assert.equal(invalidLegacyRod.ok, true, invalidLegacyRod.error)
  const invalidLegacyReport = makeLightingReport(invalidLegacyRod.lighting)
  if (invalidLegacyReport.plan.ok) {
    assert.ok(!invalidLegacyReport.plan.unplacedFixtureIds?.includes('fixture-invalid-legacy-position'),
      'an invalid legacy side rod is never reclassified as unplaced')
    assert.equal(legendCell(invalidLegacyReport.payload, '#1')?.status, '位置待核对',
      `a legacy side rod without valid ${invalidField} metadata keeps its explicit status`)
  } else {
    assert.match(invalidLegacyReport.payload.error, /历史位置无法还原/,
      `an unrenderable legacy side rod without ${invalidField} metadata blocks the report`)
    assert.deepEqual(invalidLegacyReport.payload.pages, [])
    assert.deepEqual(invalidLegacyReport.payload.attachments, [])
  }
}

const unplacedWithBrokenLayout = structuredClone(unplaced.lighting)
delete unplacedWithBrokenLayout.scheme.layout.stageWidthText
const brokenUnplacedReport = makeLightingReport(unplacedWithBrokenLayout)
assert.equal(brokenUnplacedReport.plan.ok, false, 'an incomplete layout blocks even a genuinely empty position snapshot')
assert.match(brokenUnplacedReport.payload.error, /灯位历史位置无法还原|舞台尺寸|位置快照/,
  'a missing layout field is reported as an error instead of proving the fixture is unplaced')
assert.deepEqual(brokenUnplacedReport.payload.pages, [], 'an incomplete layout blocks partial report output')

const allPlacedIds = positionFixtureIds.slice(0, -1)
const allPlacedPositions = Object.fromEntries(allPlacedIds.map((id) => [id, positionsById[id]]))
const allPlacedContext = read(projectId, {
  [projectId]: makePositionedFixtureEntry(projectId, allPlacedIds, allPlacedPositions),
})
assert.equal(allPlacedContext.ok, true, allPlacedContext.error)
const fullyPlacedReport = makeLightingReport(allPlacedContext.lighting)
assert.equal(fullyPlacedReport.plan.ok, true, fullyPlacedReport.plan.error)
assert.deepEqual(fullyPlacedReport.plan.unplacedFixtureIds, [], 'all placed fixtures remain image-covered')
assert.deepEqual(fullyPlacedReport.plan.coveredFixtureIds, allPlacedIds)
assert.ok(legendCells(fullyPlacedReport.payload).every((cell) => cell.status !== '未布置'),
  'a fully placed report has no unplaced legend markers')
assert.ok(!renderReportText(fullyPlacedReport.payload).includes('未布置'),
  'the fully placed PDF output has no unplaced status')

const isolated = read(projectId, {
  [otherProjectId]: makeFixtureEntry(otherProjectId, 'fixture-other-project'),
})
assert.equal(isolated.ok, true, isolated.error)
assert.equal(isolated.lighting, null, 'another project lighting context must not leak into this report')
assert(!reportSections(isolated.lighting).some((section) => section.key === 'lighting'))

const invalidEmpty = makeEmptyEntry(-1)
const invalid = read(projectId, { [projectId]: invalidEmpty })
assert.equal(invalid.ok, false, 'empty content must not suppress invalid-entry checks')

const project = { id: projectId, name: '单线路项目', venueName: '', projectDate: '', engineer: '' }
const schedule = {
  version: 1,
  revision: 2,
  nextNumber: 2,
  devices: [],
  lines: [{
    id: 'line-1',
    code: 'L1',
    fromDevice: '调光台',
    toDevice: '调光柜',
    spec: 'DMX512',
    lengthText: '12',
  }],
}
const recordsApi = {
  getWorkspaceSnapshot: () => ({ ok: true, projects: [project], records: [] }),
  getProjectWiring: () => ({ ok: true, schedule }),
  getProjectRecordView: (record) => record,
}
const emptyWorkspaceContexts = { [projectId]: makeEmptyEntry(12, { positionsById: {} }) }
const contextBeforeRead = JSON.stringify(emptyWorkspaceContexts)
function loadWithContexts(contexts) {
  return loadProjectReportSource(projectId, {
    recordsApi,
    lightingOptions: {
      getStorage: (key) => {
        assert.equal(key, WORKSPACE_KEY)
        return { version: 1, contexts }
      },
      calculateScheme,
    },
  })
}
const noLightingSource = loadWithContexts({})
const emptyWorkspaceSource = loadWithContexts(emptyWorkspaceContexts)
assert.equal(noLightingSource.ok, true, noLightingSource.error)
assert.equal(emptyWorkspaceSource.ok, true, emptyWorkspaceSource.error)
assert.equal(emptyWorkspaceSource.lighting, null)
assert.equal(JSON.stringify(emptyWorkspaceContexts), contextBeforeRead, 'report loading must not mutate lighting storage')

const selectedIds = ['line:line-1', `lighting:${projectId}`]
const baselinePayload = buildReportPayload(noLightingSource, selectedIds)
const emptyWorkspacePayload = buildReportPayload(emptyWorkspaceSource, selectedIds)
assert.deepEqual(emptyWorkspacePayload.selectedItems, baselinePayload.selectedItems,
  'a stale lighting candidate id must not add an item to a line-only report')
assert.deepEqual(emptyWorkspacePayload.selectedTypes, baselinePayload.selectedTypes)
assert.equal(emptyWorkspacePayload.pages.length, baselinePayload.pages.length,
  'an empty lighting workspace must not add report pages')
function pagesWithoutGenerationTimestamp(pages) {
  const stablePages = JSON.parse(JSON.stringify(pages))
  stablePages.forEach((page) => {
    if (page.header) delete page.header.generatedAt
  })
  return stablePages
}
assert.deepEqual(pagesWithoutGenerationTimestamp(emptyWorkspacePayload.pages),
  pagesWithoutGenerationTimestamp(baselinePayload.pages),
  'an empty lighting workspace must not change report page content, size, or order')
assert.deepEqual(emptyWorkspacePayload.selectedIds, ['line:line-1'])

console.log('Project lighting report regression passed (placement labels, addresses, diagram snapshot, invalid positions, storage immutability, selection, and project isolation).')
