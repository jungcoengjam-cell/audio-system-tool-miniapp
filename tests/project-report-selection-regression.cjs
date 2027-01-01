'use strict'

const assert = require('node:assert/strict')
const seed = require('./homepage-refactor-2026-10-18/revision-2/qa-report-seed.cjs')
const model = require('../pages/records/report-model')

let storage = seed.createReportQaStorage()
const oneShotReadFailures = new Map()
const persistentReadFailures = new Set()
const project = storage['audioTool.projects.v1'].find((item) => item.id === seed.projectId)
assert.ok(project.wiringSchedule?.lines?.length, 'fixture keeps a legacy schedule in project storage')

global.wx = {
  getStorageSync(key) {
    if (persistentReadFailures.has(key)) throw new Error(`mock read failure: ${key}`)
    const remaining = oneShotReadFailures.get(key) || 0
    if (remaining > 0) {
      oneShotReadFailures.set(key, remaining - 1)
      throw new Error(`mock one-shot read failure: ${key}`)
    }
    return storage[key]
  },
  createCanvasContext() { return {} },
  canvasToTempFilePath() {},
  showToast({ title }) { assert.fail(title) },
  vibrateShort() {},
}
let definition
global.Page = (page) => { definition = page }
require('../pages/records/report')

function makePage() {
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
        const key = keys.pop()
        const target = keys.reduce((object, part) => object[part], this.data)
        target[key] = value
      }
      callback?.()
    },
  }
  page.onLoad({ id: seed.projectId })
  return page
}

function useFreshStorage() {
  storage = seed.createReportQaStorage()
  oneShotReadFailures.clear()
  persistentReadFailures.clear()
}

function toggleDmxAttachment(page) {
  const index = page.data.attachmentOptions.findIndex((item) => item.key === 'includeDmxDetails')
  assert(index >= 0)
  page.toggleReportAttachment({ currentTarget: { dataset: { index } } })
}

const page = makePage()
assert.equal(page.data.pageError, '')
assert.equal(page.data.projectName, project.name)
assert.equal(Object.hasOwn(page.reportSource.project, 'wiringSchedule'), false)
assert.deepEqual(page.data.selectionSections.map((section) => section.key), ['calculation', 'lighting'])
assert.ok(page.data.selectedItemIds.every((id) => !id.startsWith('wiring:')))

const calculationId = model.getProjectReportSections(page.reportSource)
  .flatMap((section) => section.items).find((item) => item.type === 'calculation').id
page.updateSelection([calculationId])
assert.deepEqual(page.data.selectedItemIds, [calculationId])
assert.equal(page.data.selectedCount, 1)
assert.deepEqual(page.data.selectionSections.map((section) => [section.selectedCount, section.totalCount]), [[1, 8], [0, 1]])
assert.equal(page.data.totalCount, page.data.selectionSections.reduce((sum, section) => sum + section.items.length, 0))
assert.ok(page.data.selectionSections.every((section) => Array.isArray(section.items)))
assert.ok(page.data.selectionSections.every((section) => !Object.hasOwn(section, 'groups')))

page.toggleAllReportItems()
assert.equal(page.data.selectedCount, page.data.totalCount)
assert.equal(page.data.allSelected, true)
page.toggleAllReportItems()
assert.equal(page.data.hasSelection, false)
assert.deepEqual(page.data.selectedItemIds, [])
assert.deepEqual(page.data.selectionSections.map((section) => section.selectedCount), [0, 0])

useFreshStorage()
oneShotReadFailures.set('audioTool.dmxLightingWorkspace.v2', 1)
const firstLightingFailure = makePage()
assert.equal(firstLightingFailure.data.lightingReadError, '灯位工作区读取失败，项目报告无法确认灯位内容。')
assert.equal(firstLightingFailure.data.totalCount, 8)
assert.equal(firstLightingFailure.data.selectedCount, 8, 'unconfirmed partial load initially selects available records')
assert.equal(firstLightingFailure.data.lightingFallbackConfirmed, false)
firstLightingFailure.generateReport()
assert.equal(firstLightingFailure.data.mode, 'select', 'partial export cannot start before explicit confirmation')
firstLightingFailure.retryLoadSource()
assert.equal(firstLightingFailure.data.lightingReadError, '', 'a recovered lighting read clears the warning')
assert.equal(firstLightingFailure.data.totalCount, 9)
assert.equal(firstLightingFailure.data.selectedCount, 1, 'untouched first-load recovery uses the lighting default')
assert.equal(firstLightingFailure.data.selectionSections.find((section) => section.key === 'lighting').selectedCount, 1)
assert.equal(firstLightingFailure.data.canIncludeDmxDetails, true, 'normal lighting attachments recover with the lighting candidate')
assert.equal(firstLightingFailure.refreshSourceForGeneration(), true, 'unchanged normal source passes the generation refresh')
storage['audioTool.dmxLightingWorkspace.v2'] = { version: 99, contexts: {} }
assert.equal(firstLightingFailure.refreshSourceForGeneration(), false, 'generation-time lighting damage refreshes candidates and blocks the stale report')
assert.match(firstLightingFailure.data.lightingReadError, /格式异常/)
assert.equal(firstLightingFailure.data.totalCount, 8)
assert.equal(firstLightingFailure.data.selectedCount, 0, 'a missing lighting selection is not silently replaced by calculation records')
assert.equal(firstLightingFailure.data.lightingFallbackConfirmed, false)

useFreshStorage()
persistentReadFailures.add('audioTool.dmxLightingWorkspace.v2')
const partialPage = makePage()
const partialSections = model.getProjectReportSections(partialPage.reportSource)
const partialCalculationIds = partialSections.find((section) => section.key === 'calculation').items.map((item) => item.id)
assert.equal(partialPage.data.canUsePartialReport, true)
assert.equal(partialPage.data.totalCount, 8)
assert.equal(partialPage.data.selectedCount, 8)
partialPage.reportSignature = 'cached-report'
partialPage._reportPages = [{ path: 'cached-page' }]
partialPage._reportPdfSignature = 'cached-pdf'
partialPage.updateSelection([partialCalculationIds[0]])
assert.equal(partialPage.data.selectionSections[0].selectedCount, 1, 'selection changes update the category count')
assert.equal(partialPage.reportSignature, '')
assert.deepEqual(partialPage._reportPages, [])
assert.equal(partialPage._reportPdfSignature, '', 'selection changes invalidate the cached PDF signature')
partialPage.updateSelection(partialCalculationIds)
partialPage.confirmLightingFallback()
assert.equal(partialPage.data.lightingFallbackConfirmed, true)
assert.equal(partialPage.refreshSourceForGeneration(), true, 'an unchanged, confirmed partial source passes the generation refresh')
const partialPayload = model.buildReportPayload(partialPage.reportSource, partialPage.data.selectedItemIds)
assert.ok(partialPayload.pages.length > 0, 'the confirmed remaining records produce report pages')
assert.equal(partialPayload.attachments.length, 0, 'unavailable lighting creates no lighting attachments')
assert.equal(partialPage.data.hasLightingContent, false, 'unavailable lighting does not enable attachment controls')
assert.ok(partialPage.data.selectedItemIds.some((id) => partialPage.reportSource.records
  .some((record) => id === `record:${record.id}` && record.module === 'audioWiring')),
'audio wiring records remain part of the explicitly selected calculation records')
partialPage.retryLoadSource()
assert.equal(partialPage.data.lightingReadError, '灯位工作区读取失败，项目报告无法确认灯位内容。', 'retry keeps a clear warning while lighting is still unavailable')
assert.equal(partialPage.data.lightingFallbackConfirmed, true, 'unchanged explicit fallback approval survives retry')
assert.deepEqual(partialPage.data.selectedItemIds, partialCalculationIds, 'explicitly accepted records remain selected')
persistentReadFailures.clear()
partialPage.retryLoadSource()
assert.equal(partialPage.data.lightingReadError, '', 'normal lighting recovery clears the warning')
assert.deepEqual(partialPage.data.selectedItemIds, partialCalculationIds, 'an explicit partial selection is preserved when lighting recovers')
assert.equal(partialPage.data.canIncludeDmxDetails, false, 'recovered lighting attachments remain unselected when the user selected only records')

useFreshStorage()
persistentReadFailures.add('audioTool.dmxLightingWorkspace.v2')
const partialClearPage = makePage()
partialClearPage.updateSelection([])
partialClearPage.retryLoadSource()
assert.deepEqual(partialClearPage.data.selectedItemIds, [], 'a deliberate clear remains empty across retry')
assert.equal(partialClearPage.data.hasSelection, false)
assert.equal(partialClearPage.data.lightingFallbackConfirmed, false, 'selection edits alone do not silently approve missing lighting')

useFreshStorage()
storage['audioTool.records.v1'] = []
const recoveredLighting = structuredClone(storage['audioTool.dmxLightingWorkspace.v2'])
storage['audioTool.dmxLightingWorkspace.v2'] = { version: 99, contexts: {} }
const malformedLightingSnapshot = JSON.stringify(storage['audioTool.dmxLightingWorkspace.v2'])
const emptyPartialPage = makePage()
assert.equal(emptyPartialPage.data.pageError, '')
assert.match(emptyPartialPage.data.lightingReadError, /格式异常/)
assert.equal(emptyPartialPage.data.totalCount, 0)
assert.equal(emptyPartialPage.data.canUsePartialReport, false)
assert.equal(emptyPartialPage.data.hasSelection, false)
assert.equal(JSON.stringify(storage['audioTool.dmxLightingWorkspace.v2']), malformedLightingSnapshot,
  'report loading leaves malformed lighting storage unchanged')
const reportWxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/records/report.wxml'), 'utf8')
assert.match(reportWxml, /!totalCount && !lightingReadError/, 'lighting errors replace the empty state instead of duplicating it')
storage['audioTool.dmxLightingWorkspace.v2'] = recoveredLighting
emptyPartialPage.retryLoadSource()
assert.equal(emptyPartialPage.data.lightingReadError, '')
assert.equal(emptyPartialPage.data.totalCount, 1, 'retry after an empty partial state can recover the lighting candidate')
assert.equal(emptyPartialPage.data.selectedCount, 1, 'untouched recovery from the empty partial state applies the lighting default')

useFreshStorage()
oneShotReadFailures.set('audioTool.projects.v1', 1)
const firstRecordFailure = makePage()
assert.ok(firstRecordFailure.data.pageError, 'project/record workspace read errors remain blocking')
assert.equal(firstRecordFailure.data.lightingReadError, '')
firstRecordFailure.retryLoadSource()
assert.equal(firstRecordFailure.data.pageError, '')
assert.equal(firstRecordFailure.data.totalCount, 9)
assert.equal(firstRecordFailure.data.selectedCount, 1, 'first successful project read applies the lighting default')

useFreshStorage()
const attachmentRetryPage = makePage()
const lightingId = `lighting:${seed.projectId}`
toggleDmxAttachment(attachmentRetryPage)
assert.equal(attachmentRetryPage._reportSelectionTouched, true, 'attachment toggles count as explicit report selection changes')
assert.equal(attachmentRetryPage.data.includeDmxDetails, true)
oneShotReadFailures.set('audioTool.projects.v1', 1)
attachmentRetryPage.generateReport()
assert.ok(attachmentRetryPage.data.pageError, 'generation remains blocked when project reads fail')
attachmentRetryPage.retryLoadSource()
assert.equal(attachmentRetryPage.data.pageError, '')
assert.deepEqual(attachmentRetryPage.data.selectedItemIds, [lightingId])
assert.equal(attachmentRetryPage.data.includeDmxDetails, true, 'retry preserves an attachment-only user change')
assert.equal(attachmentRetryPage.data.attachmentOptions[0].checked, true)

useFreshStorage()
const chainedReadRetryPage = makePage()
toggleDmxAttachment(chainedReadRetryPage)
oneShotReadFailures.set('audioTool.projects.v1', 1)
chainedReadRetryPage.generateReport()
oneShotReadFailures.set('audioTool.dmxLightingWorkspace.v2', 1)
chainedReadRetryPage.retryLoadSource()
assert.match(chainedReadRetryPage.data.lightingReadError, /读取失败/)
assert.equal(chainedReadRetryPage.data.selectedCount, 0)
chainedReadRetryPage.retryLoadSource()
assert.deepEqual(chainedReadRetryPage.data.selectedItemIds, [lightingId],
  'a prior selection survives a project read error followed by a temporary lighting read error')
assert.equal(chainedReadRetryPage.data.includeDmxDetails, true)

useFreshStorage()
const deferredLightingPage = makePage()
const calculationIds = deferredLightingPage._sections.find((section) => section.key === 'calculation')
  .items.map((item) => item.id)
deferredLightingPage.updateSelection([lightingId, calculationIds[0]])
toggleDmxAttachment(deferredLightingPage)
oneShotReadFailures.set('audioTool.dmxLightingWorkspace.v2', 1)
deferredLightingPage.generateReport()
assert.match(deferredLightingPage.data.lightingReadError, /读取失败/)
assert.deepEqual(deferredLightingPage.data.selectedItemIds, [calculationIds[0]], 'temporarily unavailable lighting is not included in partial candidates')
assert.equal(deferredLightingPage.data.includeDmxDetails, false)
deferredLightingPage.updateSelection([calculationIds[0], calculationIds[1]])
deferredLightingPage.retryLoadSource()
assert.deepEqual(deferredLightingPage.data.selectedItemIds, [calculationIds[0], calculationIds[1], lightingId],
  'recovered lighting selection merges with calculation changes made during the partial state')
assert.equal(deferredLightingPage.data.includeDmxDetails, true, 'the original DMX attachment intent returns with lighting')
assert.equal(deferredLightingPage.data.attachmentOptions[0].checked, true)
assert.equal(deferredLightingPage.data.lightingReadError, '')

useFreshStorage()
const confirmedPartialPage = makePage()
confirmedPartialPage.updateSelection([lightingId, calculationIds[0]])
toggleDmxAttachment(confirmedPartialPage)
oneShotReadFailures.set('audioTool.dmxLightingWorkspace.v2', 1)
confirmedPartialPage.generateReport()
confirmedPartialPage.confirmLightingFallback()
confirmedPartialPage.retryLoadSource()
assert.deepEqual(confirmedPartialPage.data.selectedItemIds, [calculationIds[0]],
  'confirming calculation-only export relinquishes deferred lighting selection')
assert.equal(confirmedPartialPage.data.includeDmxDetails, false)
assert.equal(confirmedPartialPage.data.lightingReadError, '')

useFreshStorage()
const removedLightingPage = makePage()
removedLightingPage.updateSelection([lightingId, calculationIds[0]])
toggleDmxAttachment(removedLightingPage)
oneShotReadFailures.set('audioTool.dmxLightingWorkspace.v2', 1)
removedLightingPage.generateReport()
const restoredLightingStorage = structuredClone(storage['audioTool.dmxLightingWorkspace.v2'])
storage['audioTool.dmxLightingWorkspace.v2'] = { ...restoredLightingStorage, contexts: {} }
removedLightingPage.retryLoadSource()
assert.deepEqual(removedLightingPage.data.selectedItemIds, [calculationIds[0]],
  'a valid source without this project lighting discards the deferred lighting selection')
assert.equal(removedLightingPage.data.attachmentOptions.length, 0)
storage['audioTool.dmxLightingWorkspace.v2'] = restoredLightingStorage
removedLightingPage.retryLoadSource()
assert.deepEqual(removedLightingPage.data.selectedItemIds, [calculationIds[0]],
  'later valid lighting data does not resurrect a discarded selection')
assert.equal(removedLightingPage.data.includeDmxDetails, false)

useFreshStorage()
const changedReportSourcePage = makePage()
changedReportSourcePage.removeReportFile = (filePath) => {
  changedReportSourcePage.removedPdfPaths = [...(changedReportSourcePage.removedPdfPaths || []), filePath]
  return Promise.resolve()
}
changedReportSourcePage.reportSignature = 'cached-signature'
changedReportSourcePage._reportPages = [{ path: 'cached-page' }]
changedReportSourcePage._reportPdfPath = 'memory://cached-report.pdf'
changedReportSourcePage._reportPdfSignature = 'cached-signature'
changedReportSourcePage.data.reportPdfPath = 'memory://cached-report.pdf'
storage['audioTool.records.v1'][0].resultText += '\n生成前记录发生变化'
changedReportSourcePage.generateReport()
assert.equal(changedReportSourcePage.data.mode, 'select')
assert.match(changedReportSourcePage.data.pageStatus, /项目内容有变化/)
assert.equal(changedReportSourcePage._reportPdfPath, '')
assert.deepEqual(changedReportSourcePage._reportPages, [])
assert.deepEqual(changedReportSourcePage.removedPdfPaths, ['memory://cached-report.pdf'])

console.log('Project report selection regression passed (legacy schedule excluded, current candidate selection retained).')
