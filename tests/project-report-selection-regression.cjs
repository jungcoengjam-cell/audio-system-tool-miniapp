const assert = require('node:assert/strict')
const display = require('../pages/common/wiring-display')
let builds = 0
const buildDevices = display.buildWiringDevices
display.buildWiringDevices = (...args) => {
  builds++
  return buildDevices(...args)
}
const model = require('../pages/records/report-model')
const seed = require('./homepage-refactor-2026-10-18/revision-2/qa-report-seed.cjs')
const storage = seed.createReportQaStorage()
const project = storage['audioTool.projects.v1'][0]
storage['audioTool.records.v1'] = []
delete storage[model.LIGHTING_WORKSPACE_KEY]
const schedule = project.wiringSchedule
const original = schedule.lines[0]
let definition
global.Page = (page) => { definition = page }
global.wx = {
  getStorageSync: (key) => storage[key],
  createCanvasContext() { return {} },
  canvasToTempFilePath() {},
  showToast({ title }) { assert.fail(title) },
  vibrateShort() {},
}
require('../pages/records/report')
const bytes = (patch) => Buffer.byteLength(JSON.stringify(patch))
const event = (id) => ({ currentTarget: { dataset: { id } } })
for (const size of [20, 100, 200]) {
  schedule.lines = Array.from({ length: size }, (_, i) => ({
    ...original, id: 'wire-' + i, code: 'A' + String(i + 1).padStart(3, '0'),
    fromPort: 'OUT ' + i, toPort: 'IN ' + i, notes: '',
  }))
  schedule.nextNumber = size + 1
  const patches = []
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) {
      patches.push(patch)
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.')
        const key = keys.pop()
        const target = keys.reduce((obj, part) => obj[part], this.data)
        target[key] = value
      }
      callback?.()
    },
    renderReportPage() {}, // Stop after building the actual preview and attachment payload.
  }
  builds = 0
  page.onLoad({ id: project.id })
  assert.equal(builds, 1)
  assert.equal(page.data.pageError, '')
  assert.equal(page.data.projectName, project.name)
  assert.equal('project' in page.data, false)
  const [section] = page.data.selectionSections
  assert.equal(section.totalCount, size)
  assert.equal('items' in section, false)
  const [group] = section.groups
  const initial = Math.max(...patches.map(bytes))
  patches.length = 0
  builds = 0
  page.toggleReportItem(event(group.rows[0].id))
  assert.equal(builds, 0)
  assert.equal(group.rows[0].checked, false)
  assert.equal(group.selectedCount, size - 1)
  assert.equal(section.selectedCount, size - 1)
  assert.equal(page.data.selectedCount, size - 1)
  assert.deepEqual(patches.flatMap(Object.keys).filter((key) => key.startsWith('selectionSections')).sort(), [
    'selectionSections[0].groups[0].rows[0].checked',
    'selectionSections[0].groups[0].selectedCount',
    'selectionSections[0].selectedCount',
  ])
  const toggle = Math.max(...patches.map(bytes))
  const total = patches.reduce((sum, patch) => sum + bytes(patch), 0)
  page.toggleWiringGroupSelection(event(group.id))
  assert.equal(page.data.allSelected, true)
  assert.equal(group.selectedCount, size)
  page.toggleAllReportItems()
  assert.equal(page.data.hasSelection, false)
  assert.equal(group.selectedCount, 0)
  page.toggleAllReportItems()
  assert.equal(page.data.attachmentOptions[0].key, 'includeWiringDetails')
  page.toggleReportAttachment({ currentTarget: { dataset: { index: 0 } } })
  page.toggleReportItem(event(group.rows[0].id))
  assert.equal(builds, 0)
  page.generateReport()
  assert.equal(builds, 1)
  assert.equal(page.data.mode, 'rendering')
  assert.ok(page._buildingPayload.pages.length)
  assert.ok(page._buildingPayload.attachments[0].pages.length)
  const legacy = model.buildReportPayload(page.reportSource, page.data.selectedItemIds, [], { includeWiringDetails: true })
  const content = (payload) => JSON.stringify(payload, (key, value) => key === 'generatedAt' ? undefined : value)
  assert.equal(content(page._buildingPayload), content(legacy))
  console.log(size, { initial, toggle, total, deviceBuilds: { load: 1, toggle: 0, generate: 1 } })

  page.cancelReportGeneration()
  const remaining = page.data.selectedItemIds.slice(1)
  schedule.lines.splice(1, 1)
  project.name += '改'
  builds = 0
  page.generateReport()
  assert.equal(builds, 1)
  assert.equal(page.data.mode, 'select')
  assert.match(page.data.pageStatus, /已移除无法找到的内容/)
  assert.deepEqual(page.data.selectedItemIds, remaining)
  assert.equal(page.data.projectName, project.name)
  assert.equal(page.data.includeWiringDetails, true)
  page.toggleReportItem(event(remaining[0]))
  assert.equal(page.data.selectionSections[0].groups[0].rows[1].checked, false)
  assert.equal(builds, 1)
  project.name = project.name.slice(0, -1)
  schedule.lines = []
  page.generateReport()
  assert.equal(page.data.totalCount, 0)
  assert.equal(page.data.hasSelection, false)
  assert.equal(page.data.includeWiringDetails, false)
  assert.deepEqual(page.data.selectionSections, [])
}
