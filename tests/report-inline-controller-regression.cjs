const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const seed = require('./homepage-refactor-2026-10-18/revision-2/qa-report-seed.cjs')
const reportModel = require('../pages/records/report-model')
const adapter = require('../pages/records/report-snapshot-adapter')

const trace = []
const planResults = new Map()
const payloadCalls = []
const renderedPayloads = []
const routes = []
const toasts = []
let rejectLightingPlan = false
let returnEmptyLightingPlan = false
let payloadError = ''
let forceDenseLightingDetails = false
let diagramDrawCount = 0
let exportCount = 0
let preflightBodyCount = 0

const originalBuildReportImageTasks = adapter.buildReportImageTasks
const originalBuildReportPayload = reportModel.buildReportPayload
adapter.buildReportImageTasks = (item, projectName, measureContext, lightingPlan) => {
  trace.push(`plan:${item.id}`)
  if (preflightBodyCount && item.record?.module === 'spl') {
    return { ok: true, tasks: [{ width: 750, height: adapter.REPORT_SEGMENT_HEIGHT + 1, drawSegment() {} }] }
  }
  if (rejectLightingPlan && item.type === 'lighting') return { ok: false, error: '灯位图测试错误' }
  let result = originalBuildReportImageTasks(item, projectName, measureContext, lightingPlan)
  if (returnEmptyLightingPlan && item.type === 'lighting' && result.ok) result = { ...result, tasks: [] }
  if (item.type === 'lighting' && result.ok) {
    result.tasks.forEach((task) => {
      const drawSegment = task.drawSegment
      task.drawSegment = (...args) => {
        diagramDrawCount += 1
        return drawSegment(...args)
      }
    })
    if (forceDenseLightingDetails) {
      const overview = result.tasks.find((task) => task.reportRole !== 'detail')
      if (overview) result = {
        ...result,
        tasks: [...result.tasks, {
          ...overview,
          title: '局部细节回归图',
          reportRole: 'detail',
          drawSegment: (...args) => overview.drawSegment(...args),
        }],
      }
    }
    planResults.set(item.id, result)
  }
  return result
}
reportModel.buildReportPayload = (...args) => {
  trace.push('payload')
  payloadCalls.push(args)
  const payload = payloadError
    ? { error: payloadError, pages: [], attachments: [] }
    : originalBuildReportPayload(...args)
  if (preflightBodyCount) payload.pages = Array(preflightBodyCount).fill(payload.pages[0])
  renderedPayloads.push(payload)
  return payload
}

function createCanvas() {
  const state = { calls: [], font: '16px sans-serif' }
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'measureText') {
        return (value) => ({ width: [...String(value)].reduce((width, character) => width + (character <= '\xff' ? 9 : 16), 0) })
      }
      if (key === 'draw') return (reserve, callback) => callback?.()
      if (typeof key === 'symbol') return target[key]
      return (...args) => target.calls.push({ method: String(key), args })
    },
    set(target, key, value) { target[key] = value; return true },
  })
}

function fixtureLegendCells(payload) {
  const pages = [
    ...(payload.pages || []),
    ...(payload.attachments || []).flatMap((attachment) => attachment.pages || []),
  ]
  return pages.flatMap((page) => page.lines)
    .filter((line) => line.style === 'fixture-legend')
    .flatMap((line) => line.wrappedCells || line.cells || [])
}

const storage = seed.createReportQaStorage()
const canvases = []
global.wx = {
  getStorageSync: (key) => storage[key],
  createCanvasContext() {
    const canvas = createCanvas()
    canvases.push(canvas)
    return canvas
  },
  canvasToTempFilePath(options) {
    exportCount += 1
    options.success({ tempFilePath: `temp://inline-report-${exportCount}.png` })
  },
  navigateTo(options) { routes.push(options.url) },
  showToast(options) { toasts.push(options) },
  vibrateShort() {},
}

const definitions = []
global.Page = (definition) => definitions.push(definition)
delete require.cache[require.resolve('../pages/records/report')]
require('../pages/records/report')
const reportPageDefinition = definitions.at(-1)
assert.ok(reportPageDefinition, 'the normal report page must register')

function createReportPage() {
  const page = {
    ...reportPageDefinition,
    data: structuredClone(reportPageDefinition.data),
    setData(changes, callback) {
      for (const [path, value] of Object.entries(changes)) {
        const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
        const key = keys.pop()
        const target = keys.reduce((obj, part) => obj[part], this.data)
        target[key] = value
      }
      callback?.()
    },
  }
  page.onLoad({ id: seed.projectId })
  const items = reportModel.getProjectReportSections(page.reportSource).flatMap((section) => section.items)
  const selected = items.filter((item) => item.type === 'lighting')
  return { page, items, selected, selectedIds: selected.map((item) => item.id) }
}

function pageIdsOfType(page, type) {
  return reportModel.getProjectReportSections(page.reportSource).flatMap((section) => section.items)
    .filter((item) => item.type === type).map((item) => item.id)
}

const reportWxml = fs.readFileSync(path.join(__dirname, '../pages/records/report.wxml'), 'utf8')
function toggleAttachment(page, key) {
  const index = page.data.attachmentOptions.findIndex((option) => option.key === key)
  page.toggleReportAttachment({ currentTarget: { dataset: { index } } })
}
assert(reportWxml.includes('wx:for="{{attachmentOptions}}"') && reportWxml.includes('{{item.title}}')
  && reportWxml.includes('bindtap="toggleReportAttachment"') && reportWxml.includes('aria-disabled="{{!item.enabled}}"'))
assert(!reportWxml.includes('report-attachment-state'),
  'the checkbox itself communicates the attachment state without duplicate labels')
assert(reportWxml.includes('wx:if="{{totalCount > 1}}"') && reportWxml.includes('正文内容，已选 {{selectedCount}} 项，共 {{totalCount}} 项')
  && reportWxml.includes("attachmentOptions.length ? '正文已选' : '已选'")
  && !reportWxml.includes('report-section-count'),
  'all-select and the footer count refer to body candidates, with only the footer showing a visible count')
assert.equal((reportWxml.match(/<template is="report-selection-row"/g) || []).length, 2,
  'lighting and calculation rows reuse one accessible selection template')
const lightingSectionPosition = reportWxml.indexOf('class="report-section report-lighting-section"')
const attachmentSectionPosition = reportWxml.indexOf('class="report-attachments"')
const calculationSectionPosition = reportWxml.indexOf('class="report-section report-calculation-section"')
assert(lightingSectionPosition >= 0 && lightingSectionPosition < attachmentSectionPosition
  && attachmentSectionPosition < calculationSectionPosition,
  'the lighting choice comes first, its optional attachments follow, and long calculation candidates come last')

// The normal report flow validates selected lighting and passes the same planned tasks
// into the body payload. Legacy project schedule data does not become report content.
{
  const startTrace = trace.length
  const startExports = exportCount
  const startCanvases = canvases.length
  const { page, selected, selectedIds } = createReportPage()
  assert.deepEqual(page.data.selectedItemIds, selectedIds,
    'valid lighting candidates are selected by default')
  assert.deepEqual(page.data.attachmentOptions.map(o => o.title), ['逐灯 DMX 地址表'])
  assert.equal(page.data.selectedCount, selectedIds.length)
  assert.equal(page.data.includeDmxDetails, false, 'per-fixture DMX appendix is off by default')
  assert.equal(page.data.canIncludeDmxDetails, true)
  assert.equal(page.data.hasLightingContent, true)
  const selectedLighting = selected.find((item) => item.type === 'lighting')
  page.updateSelection(selectedIds)
  forceDenseLightingDetails = true
  page.generateReport()

  assert.deepEqual(trace.slice(startTrace), [...selected.map((item) => `plan:${item.id}`), 'payload'],
    'the selected image plan must be checked before building the report body')
  assert.equal(payloadCalls.length, 1)
  assert.deepEqual(payloadCalls[0][1], selectedIds)
  const defaultOptions = payloadCalls[0][3]
  assert.equal(defaultOptions.includeDmxDetails, false, 'default exports leave the optional DMX attachment off')
  const plannedTasks = planResults.get(selectedLighting.id).tasks
  const overviewTasks = plannedTasks.filter((task) => task.reportRole !== 'detail')
  const detailTasks = plannedTasks.filter((task) => task.reportRole === 'detail')
  assert.strictEqual(defaultOptions.lightingOverviewSnapshotsById[selectedLighting.id],
    planResults.get(selectedLighting.id).overviewSnapshot,
    'the report body reuses the validated lighting overview snapshot from image preflight')
  assert.equal(payloadCalls[0][2].length, plannedTasks.length)
  plannedTasks.forEach((task, index) => assert.equal(payloadCalls[0][2][index], task,
    'the body must receive the exact preflighted lighting task'))

  const payload = renderedPayloads[0]
  assert.equal(payload.error, undefined, payload.error)
  assert.equal(Object.hasOwn(payload, 'selectedSchedule'), false,
    'report snapshots no longer carry a project line schedule')
  const bodyLines = payload.pages.flatMap((reportPage) => reportPage.lines).filter((line) => line.style !== 'diagram')
  assert.equal(payload.selectedTypes.includes('wiring'), false,
    'legacy project lines are not included in report candidates')
  assert.equal(payload.attachments.length, 0, 'default lighting selection creates no optional detail pages')
  assert.equal(bodyLines.some((line) => line.style === 'fixture-legend'), false,
    'per-fixture address rows are reserved for the optional DMX appendix')
  const bodyDiagrams = payload.pages.flatMap((reportPage) => reportPage.lines).filter((line) => line.style === 'diagram')
  assert.equal(bodyDiagrams.length, overviewTasks.length,
    'the default report body contains only overview diagrams')
  bodyDiagrams.forEach((line, index) => assert.equal(line.task, overviewTasks[index]))
  assert.equal(bodyDiagrams.some((line) => line.task.reportRole === 'detail'), false,
    'detail diagrams stay out of the body when the DMX appendix is off')
  const lightingBodyLines = payload.pages.flatMap((reportPage) => reportPage.lines)
  const firstDiagramIndex = lightingBodyLines.findIndex((line) => line.style === 'diagram')
  const addressGroupIndex = lightingBodyLines.findIndex((line) => line.style === 'lighting-address-group')
  assert.ok(payload.pages.some((reportPage) => reportPage.header.sectionTitleLines?.includes('灯位总图与地址索引')),
    'the printed page header titles the complete lighting overview')
  assert.ok(firstDiagramIndex >= 0 && addressGroupIndex > firstDiagramIndex,
    'normal report output places the lighting overview diagram before its grouped address index')
  const renderedBodyText = canvases.slice(startCanvases).flatMap((canvas) => canvas.calls)
    .filter((call) => call.method === 'fillText').map((call) => String(call.args[0]))
  assert.ok(renderedBodyText.includes('灯位总图与地址索引'),
    'the report canvas renders the grouped lighting overview title')

  assert.equal(page.data.mode, 'preview', page.data.pageStatus)
  assert.equal(page.data.isGenerating, false)
  const expectedPages = payload.pages.length + (payload.attachments || []).flatMap((attachment) => attachment.pages || []).length
  assert.equal(page.data.pageCount, expectedPages, 'the preview contains report body followed by any selected attachments')
  assert.equal(exportCount - startExports, expectedPages)
  assert.equal(diagramDrawCount, overviewTasks.length, 'only overview diagrams draw inside default body pages')
  assert.deepEqual(routes, [], 'lighting selection does not navigate to an image bridge')
  assert.equal(page._activeReportBridge, undefined)
  assert.equal(page._imageQueue, null, 'embedded lighting diagrams do not create a duplicate image queue')
  assert.equal(detailTasks.length > 0, true, 'the dense regression plan includes a local detail diagram')
  forceDenseLightingDetails = false
}

// The DMX attachment remains independently selectable and invalidates preview and PDF caches.
{
  const { page, selectedIds } = createReportPage()
  assert.equal(page.data.includeDmxDetails, false)
  page.toggleAllReportItems()
  assert.equal(page.data.selectedCount, page.data.totalCount)
  assert.equal(page.data.includeDmxDetails, false,
    'select all does not turn on the DMX appendix')
  assert.equal(page.data.hasLightingContent, true)
  assert.equal(page.data.hasLightingContent, true)
  assert.ok(page.data.selectedItemIds.some((id) => pageIdsOfType(page, 'calculation').includes(id)),
    'calculation records remain manually selectable')
  page.toggleAllReportItems()
  assert.equal(page.data.selectedCount, 0)
  assert.equal(page.data.hasLightingContent, true, 'deselection keeps relevant options visible')
  assert.equal(page.data.hasLightingContent, true)
  assert.equal(page.data.canIncludeDmxDetails, false, 'deselected lighting disables its attachment')
}

{
  const { page, selectedIds } = createReportPage()
  toggleAttachment(page, 'includeDmxDetails')
  assert.equal(page.data.includeDmxDetails, true)
  assert.deepEqual(page.data.selectedItemIds, selectedIds,
    'attachment choices preserve the existing manual candidate selection')
  forceDenseLightingDetails = true
  page.generateReport()
  const payload = renderedPayloads.at(-1)
  const optedInOptions = payloadCalls.at(-1)[3]
  assert.equal(optedInOptions.includeDmxDetails, true, 'the DMX attachment reaches buildReportPayload')
  const lightingId = pageIdsOfType(page, 'lighting')[0]
  assert.strictEqual(optedInOptions.lightingOverviewSnapshotsById[lightingId],
    planResults.get(lightingId).overviewSnapshot,
    'the attachment build shares the prevalidated overview snapshot')
  assert.deepEqual((payload.attachments || []).map((attachment) => attachment.id),
    ['dmx-details'], 'the selected attachment is the DMX address table')
  const dmxDetails = payload.attachments.find((attachment) => attachment.id === 'dmx-details')
  const dmxDetailLines = dmxDetails.pages.flatMap((reportPage) => reportPage.lines)
  assert.deepEqual(dmxDetailLines.filter((line) => line.style === 'diagram')
    .map((line) => line.task.reportRole), [],
  'the selected DMX appendix contains addresses only, even when local diagrams are available')
  assert.equal(payload.pages.flatMap((reportPage) => reportPage.lines)
    .some((line) => line.style === 'diagram' && line.task.reportRole === 'detail'), false,
  'the body retains only the overview diagram when the DMX appendix is enabled')
  const lightingCells = fixtureLegendCells({ pages: [], attachments: [dmxDetails] })
  const selectedLighting = page.reportSource && reportModel.getProjectReportSections(page.reportSource)
    .flatMap((section) => section.items).find((item) => item.type === 'lighting')
  assert.equal(lightingCells.length, selectedLighting.lighting.fixtures.length,
    'the optional DMX appendix retains one complete legend entry per fixture')
  const renderedDetailText = canvases.flatMap((canvas) => canvas.calls)
    .filter((call) => call.method === 'fillText').map((call) => String(call.args[0]))
  const globalFixtureIds = selectedLighting.lighting.scheme.groupIds
    .flatMap((groupId) => selectedLighting.lighting.scheme.fixtureIdsByGroup[groupId])
  lightingCells.forEach((cell) => {
    assert.ok(cell.range, 'the optional DMX appendix keeps a complete address range per fixture')
    assert.ok(renderedDetailText.includes(cell.labelText), 'the actual canvas draws each fixture number and point key')
    assert.ok(cell.rangeLines.every((text) => renderedDetailText.includes(text)),
      'the actual canvas draws every line of each DMX range')
  })
  selectedLighting.lighting.fixtures.forEach((fixture) => {
    const label = `#${globalFixtureIds.indexOf(fixture.stableId) + 1}`
    const cell = lightingCells.find((entry) => entry.label === label)
    assert.ok(cell && cell.range.includes(fixture.rangeText),
      'the optional DMX appendix pairs each fixture number with its saved address range')
  })
  assert.equal(page.data.mode, 'preview', page.data.pageStatus)

  page.backToSelection()
  page._reportPdfPath = 'temp://stale-report.pdf'
  page._reportPdfSignature = page.reportSignature
  page.setData({ reportPdfPath: page._reportPdfPath })
  toggleAttachment(page, 'includeDmxDetails')
  assert.equal(page.data.includeDmxDetails, false)
  assert.equal(page.reportSignature, '', 'attachment changes invalidate the cached report signature')
  assert.deepEqual(page._reportPages, [], 'attachment changes discard cached preview pages')
  assert.equal(page.data.pageCount, 0)
  assert.equal(page.data.currentPagePath, '')
  assert.equal(page.data.reportPdfPath, '', 'attachment changes invalidate the old PDF')
  assert.equal(page._reportPdfPath, '')
  forceDenseLightingDetails = false
}

// Old project schedules remain in storage but never enter report source or output.
{
  const storedProject = storage['audioTool.projects.v1'].find((item) => item.id === seed.projectId)
  assert.ok(storedProject?.wiringSchedule?.lines?.length, 'fixture retains historical project wiring for exclusion coverage')
  const { page } = createReportPage()
  assert.equal(Object.hasOwn(page.reportSource, 'schedule'), false)
  assert.equal(Object.hasOwn(page.reportSource.project, 'wiringSchedule'), false)
  assert.deepEqual(page.data.selectionSections.map((section) => section.key), ['calculation', 'lighting'])
  page.generateReport()
  const payload = renderedPayloads.at(-1)
  assert.equal(payload.selectedTypes.includes('wiring'), false)
  assert.equal(Object.hasOwn(payload, 'selectedSchedule'), false)
  assert.equal(JSON.stringify(payload).includes(storedProject.wiringSchedule.lines[0].id), false)
}

// A project with only historical wiring data opens as a genuinely empty report.
{
  const originalRecords = structuredClone(storage['audioTool.records.v1'])
  const originalLighting = structuredClone(storage['audioTool.dmxLightingWorkspace.v2'])
  const originalProject = structuredClone(storage['audioTool.projects.v1'].find((item) => item.id === seed.projectId))
  const payloadCount = payloadCalls.length
  const exportStart = exportCount
  const routeStart = routes.length
  try {
    storage['audioTool.records.v1'] = []
    const lighting = structuredClone(originalLighting)
    delete lighting.contexts[seed.projectId]
    storage['audioTool.dmxLightingWorkspace.v2'] = lighting

    const { page } = createReportPage()
    assert.ok(originalProject.wiringSchedule.lines.length > 0)
    assert.equal(page.data.totalCount, 0)
    assert.equal(page.data.hasSelection, false)
    assert.deepEqual(page.data.selectionSections, [])
    assert.equal(Object.hasOwn(page.reportSource.project, 'wiringSchedule'), false)
    page.generateReport()
    assert.equal(payloadCalls.length, payloadCount, 'a schedule alone never builds a report payload')
    assert.equal(exportCount, exportStart, 'an empty report creates no preview images')
    assert.equal(routes.length, routeStart, 'an empty report does not open an image bridge')
  } finally {
    storage['audioTool.records.v1'] = originalRecords
    storage['audioTool.dmxLightingWorkspace.v2'] = originalLighting
  }
}

// Initial projects with only calculation records keep the all-selected flow and no attachments.
{
  const originalLighting = structuredClone(storage['audioTool.dmxLightingWorkspace.v2'])
  try {
    const lighting = structuredClone(originalLighting)
    delete lighting.contexts[seed.projectId]
    storage['audioTool.dmxLightingWorkspace.v2'] = lighting

    const { page } = createReportPage()
    const calculationIds = pageIdsOfType(page, 'calculation')
    assert.deepEqual(page.data.selectedItemIds, calculationIds,
      'calculation-only projects keep every record selected by default')
    assert.equal(page.data.selectedCount, page.data.totalCount)
    assert.deepEqual(page.data.attachmentOptions, [])
    assert.equal(page.data.hasLightingContent, false)
    assert.equal(page.data.canIncludeDmxDetails, false)
  } finally {
    storage['audioTool.dmxLightingWorkspace.v2'] = originalLighting
  }
}

// Refreshing a report after its selected lighting source disappears clears stale output.
{
  const { page } = createReportPage()
  page.generateReport()
  assert.equal(page.data.mode, 'preview', page.data.pageStatus)
  page.backToSelection()
  page._reportPdfPath = 'temp://stale-source.pdf'
  page._reportPdfSignature = page.reportSignature
  page.setData({ reportPdfPath: page._reportPdfPath })

  const originalLighting = structuredClone(storage['audioTool.dmxLightingWorkspace.v2'])
  try {
    const lighting = structuredClone(originalLighting)
    delete lighting.contexts[seed.projectId]
    storage['audioTool.dmxLightingWorkspace.v2'] = lighting
    page.generateReport()

    assert.deepEqual(page.data.selectedItemIds, [])
    assert.equal(page.data.canIncludeDmxDetails, false)
    assert.equal(page.data.hasLightingContent, false)
    assert.equal(page.data.mode, 'select', 'changed source requires a refreshed selection')
    assert.equal(page.data.pageCount, 0)
    assert.equal(page.data.reportPdfPath, '')
    assert.equal(page._reportPdfPath, '')
    assert.match(page.data.pageStatus, /项目内容有变化/)
  } finally {
    storage['audioTool.dmxLightingWorkspace.v2'] = originalLighting
  }
}

// A valid lighting plan may contain no diagram task when every fixture is unplaced.
// The saved lighting ledger still renders in the body, with no red image error.
{
  returnEmptyLightingPlan = true
  const startPayloads = payloadCalls.length
  const { page, selected, selectedIds } = createReportPage()
  page.updateSelection(selectedIds.filter((id) => selected.some((item) => item.id === id)))
  page.generateReport()
  assert.equal(payloadCalls.length, startPayloads + 1)
  assert.equal(page.data.mode, 'preview', page.data.pageStatus)
  const lightingSection = page.data.selectionSections.find((section) => section.key === 'lighting')
  assert.equal(lightingSection.items[0].imageError, '')
  returnEmptyLightingPlan = false
}

// An invalid selected image plan is visible in selection and blocks payload building.
{
  rejectLightingPlan = true
  const startPayloads = payloadCalls.length
  const { page, selectedIds } = createReportPage()
  page.updateSelection(selectedIds)
  page.generateReport()
  assert.equal(payloadCalls.length, startPayloads, 'payload creation must wait for every selected plan to pass')
  assert.equal(page.data.mode, 'select')
  assert.match(page.data.pageStatus, /无法按保存快照生成原生工具图片/)
  const lightingSection = page.data.selectionSections.find((section) => section.key === 'lighting')
  assert.equal(lightingSection.items[0].imageError, '灯位图测试错误')
  assert.ok(toasts.some((toast) => toast.title === '请先取消勾选无法生成图片的项目'))
  rejectLightingPlan = false
}

// A malformed legacy lighting overview is reported as a specific payload error;
// the page must not replace it with a generic empty-report message or open partial pages.
{
  payloadError = '灯位总图概览生成失败，未生成项目报告。'
  const startPayloads = payloadCalls.length
  const startExports = exportCount
  const { page, selectedIds } = createReportPage()
  page.generateReport()
  assert.equal(payloadCalls.length, startPayloads + 1)
  assert.equal(exportCount, startExports, 'a malformed lighting overview exports no partial report page')
  assert.equal(page.data.mode, 'select')
  assert.equal(page.data.pageStatus, payloadError,
    'the selection page preserves the specific legacy lighting error')
  assert.ok(toasts.some((toast) => toast.title === '灯位内容暂不可用于报告'))
  assert.equal(page.data.includeDmxDetails, false)
  payloadError = ''
}

// Mixed reports retain the real audio-wiring bridge while selected project wiring is inline.
{
  const { page, items, selectedIds } = createReportPage()
  const audioItem = items.find((item) => item.record?.module === 'audioWiring')
  page.updateSelection([...selectedIds, audioItem.id])
  const routeStart = routes.length
  page.generateReport()
  assert.equal(page._buildingImagePlan.bridges.audioWiring.length, 1)
  assert.match(page.data.pageEstimateText, /工具图至少 1 页。预计至少 .*工具图分页待测量/)
  assert.equal(routes.length, routeStart + 1)
  assert.ok(routes.at(-1).startsWith('/pages/audio-wiring/report-bridge?'))
  const active = page._activeReportBridge
  page.applyReportBridgeResult({
    ok: true, bridge: active.bridge, ticket: active.ticket, revision: active.revision, fingerprint: page._sourceFingerprint,
    items: [{ id: audioItem.id, pages: [1, 2].map(i => ({ path: 'temp://audio-' + i, width: 750, height: 500 })) }],
  }, active)
  assert.equal(page.data.mode, 'preview')
  assert.ok(page.data.pageEstimateText.includes(`工具图 2 页。预计 ${page.data.pageCount} 页`))
  assert.doesNotMatch(page.data.pageEstimateText, /至少|待测量/)
  assert.match(page.data.pageEstimateText, /JPEG.*32 MiB/)
}

// Count actual tool segments before drawing and preserve preview-only behavior above the PDF page limit.
{
  const { page, items } = createReportPage()
  const lighting = items.find(item => item.type === 'lighting')
  const spl = items.find(item => item.record?.module === 'spl')
  page.updateSelection([lighting.id, spl.id])
  toggleAttachment(page, 'includeDmxDetails')
  let draws = 0
  let modal
  wx.showModal = options => { modal = options }
  page.renderReportPage = () => { draws++ }
  returnEmptyLightingPlan = true
  preflightBodyCount = 118
  page.generateReport()
  assert.equal(draws, 0)
  assert.match(modal.content, /正文 118 页 · 附件 1 页 · 工具图 2 页。预计 121 页/)
  assert.match(modal.title, /120/)
  modal.complete({ confirm: false })
  assert.equal(page.data.mode, 'select')
  assert.equal(page.data.includeDmxDetails, true)
  assert.deepEqual(page.data.selectedItemIds, [lighting.id, spl.id])
  page.generateReport()
  modal.complete({ confirm: true })
  assert.equal(draws, 1)
  page.cancelReportGeneration()
  modal = null
  toggleAttachment(page, 'includeDmxDetails')
  page.generateReport()
  assert.equal(draws, 2)
  assert.equal(modal, null)
  assert.match(page.data.pageEstimateText, /正文 118 页 · 附件 0 页 · 工具图 2 页。预计 120 页/)
  preflightBodyCount = 0
  returnEmptyLightingPlan = false
}

// Two fixtures share the last of 31 positions. Use the real layout, captions,
// pagination, preview renderer and selection refresh for every apron direction.
{
  const scheme = storage['audioTool.dmxLightingWorkspace.v2'].contexts[seed.projectId].scheme
  scheme.preferences.groups[0].fixtureCount = '65'
  const ids = Array.from({ length: 65 }, (_, i) => 'dense-' + i)
  scheme.fixtureIdsByGroup[scheme.groupIds[0]] = ids
  for (const direction of ['top', 'bottom', 'left', 'right']) {
    scheme.layout.apronDirection = direction
    scheme.layout.positionsById = Object.fromEntries(ids.slice(0, 32).map((id, i) => [
      id, { rodId: scheme.layout.internalRods[0].id, t: .5 + Math.min(i, 30) * .001 },
    ]))
    const { page } = createReportPage()
    const snapshot = page._lightingPlan.snapshot
    const points = new Set(snapshot.unlabeledFixtureIds.map(id => scheme.layout.positionsById[id].t))
    assert.equal(points.size, snapshot.unlabeledFixtureIds.length - 1)
    assert.equal(snapshot.unlabeledPointCount, points.size)
    const option = page.data.attachmentOptions.find(o => o.title === '灯位局部图')
    assert.equal(option.checked, false)
    assert.equal(option.subtitle, `${points.size} 个点位需要查看局部图 · 可附 ${snapshot.detailCount} 张`)
    const selected = pageIdsOfType(page, 'lighting')
    page.updateSelection(selected)
    for (const [maps, dmx] of [[false, false], [true, false], [true, true], [false, true]]) {
      if (maps !== page.data.includeLightingDetails) toggleAttachment(page, 'includeLightingDetails')
      if (dmx !== page.data.includeDmxDetails) toggleAttachment(page, 'includeDmxDetails')
      assert.equal(page.reportSignature, '')
      assert.equal(page.data.reportPdfPath, '')
      page.generateReport()
      assert.equal(page.data.mode, 'preview', page.data.pageStatus)
      assert.equal(JSON.parse(page.reportSignature).includeLightingDetails, maps)
      assert.equal(page._buildingImagePlan.lightingOverviewSnapshotsById[selected[0]], snapshot)
      const { pages, attachments } = page._buildingPayload
      const badges = pages.flatMap(p => p.lines).flatMap(l => l.badges || []).map(b => b.text).join('')
      assert.equal(badges.includes('见灯位局部图'), maps)
      assert.equal(badges.includes('未直接标注'), !maps)
      assert.deepEqual(page.data.reportChapters.map(c => c.title),
        ['正文', maps && '灯位局部图', dmx && '逐灯 DMX 地址表'].filter(Boolean))
      const diagrams = attachments.flatMap(a => a.pages).flatMap(p => p.lines).filter(l => l.style === 'diagram')
      assert.deepEqual(diagrams.map(l => l.diagramTitle), maps ? snapshot.detailSnapshots.map(d => d.detailTitle) : [])
      assert.deepEqual(diagrams.flatMap(l => l.task.coveredFixtureIds).sort(), maps ? [...snapshot.unlabeledFixtureIds].sort() : [])
      const cells = fixtureLegendCells({ attachments })
      assert.equal(cells.length, dmx ? 65 : 0)
      if (dmx) assert.notEqual(cells[30].range, cells[31].range)
      page.backToSelection()
      page.setData({ reportPdfPath: 'temp://cached.pdf' })
    }
    toggleAttachment(page, 'includeLightingDetails')
    page.updateSelection([])
    toggleAttachment(page, 'includeLightingDetails')
    assert.equal(page.data.includeLightingDetails, false)
    page.updateSelection(selected)
    toggleAttachment(page, 'includeLightingDetails')
    scheme.layout.positionsById = {}
    page.generateReport()
    assert.equal(page.data.mode, 'select')
    assert.equal(page.data.includeLightingDetails, false)
    assert.deepEqual(page.data.attachmentOptions.map(o => o.title), ['逐灯 DMX 地址表'])
  }
}

adapter.buildReportImageTasks = originalBuildReportImageTasks
reportModel.buildReportPayload = originalBuildReportPayload
console.log('Inline report controller checks passed (historical schedule exclusion, calculations, lighting, empty reports, PDF limits, and audio bridge).')
