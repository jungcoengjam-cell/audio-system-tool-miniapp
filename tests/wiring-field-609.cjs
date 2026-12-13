'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const markup = fs.readFileSync(require.resolve('../pages/project-wiring/workspace.wxml'), 'utf8')
const routes = [...markup.matchAll(/<scroll-view class="workspace-detail-(endpoint|port)" scroll-x[^>]*><view class="workspace-nowrap">{{detailLine\.(\w+)/g)]
assert.deepEqual(routes.map(([, kind, field]) => [kind, field]), [
  ['endpoint', 'fromEndpointLabel'], ['port', 'fromPort'], ['endpoint', 'toEndpointLabel'], ['port', 'toPort'],
])
assert.match(markup, /workspace-detail-direction">→/)
assert.match(markup, /detailLine\.circleLabel[\s\S]*?detailLine\.code/)
const { makePage, makeSchedule, actionEvent, workspaceLineIds, PROJECTS_KEY } = require('./project-wiring-d1-behavior-regression.cjs')
const { buildReportPayload } = require('../pages/records/report-model')
const { page, clock, storage, writeCounts, patches, toasts } = makePage(3)
const stored = () => storage.get(PROJECTS_KEY)[0].wiringSchedule
const original = stored().lines
const tap = (id) => page.onLineTap(actionEvent({ id }))
const change = (status) => page.selectLineStatus(actionEvent({ id: page.data.detailLine.id, status }))
const search = (value) => {
  page.onSearchInput(actionEvent({}, value))
  return page.data.groups.flatMap((group) => group.lines.map((line) => line.code))
}
page.onWorkspaceTab(actionEvent({ tab: 'lines' }))
const before = writeCounts.get(PROJECTS_KEY)
tap(original[0].id)
assert.equal(page.data.detailLine.code, 'A001')
change('pending')
assert.equal(writeCounts.get(PROJECTS_KEY), before)
page.closeLineDetails()
clock.advanceBy(300)
for (const [index, status] of ['pending', 'connected', 'checked'].entries()) {
  tap(original[index].id)
  change(status)
  assert.equal(page.data.detailLine.status, status)
  assert.deepEqual(stored().lines[index], { ...original[index], status })
  page.closeLineDetails()
  clock.advanceBy(300)
}
assert.deepEqual(page.data.statusCounts, { pending: 1, connected: 1, checked: 1 })
let detail
global.Page = (definition) => { detail = definition }
require('../pages/records/project')
detail.setData = (patch, callback) => { Object.assign(detail.data, patch); if (callback) callback() }
detail.onLoad({ id: page.projectId })
assert.equal(detail.data.wiringPendingCount, 2)
const report = (lines) => {
  const built = buildReportPayload({ ok: true, project: page.data.project, schedule: stored() }, lines.map(({ id }) => 'line:' + id), [])
  return built.pages[0].lines.find((line) => line.style === 'wiring-summary').statusCounts.map((entry) => entry.text)
}
assert.deepEqual(report(original), ['已核对 1', '已连接 1', '待施工 1'])
assert.deepEqual(report(original.slice(1)), ['已核对 1', '已连接 1', '待施工 0'])
assert.deepEqual(search('待核对'), ['A001', 'A002'])
assert.deepEqual(search('已连接'), ['A002'])
assert.equal(page.data.groups[0].lines[0].circleLabel, '2')
tap(original[1].id)
change('pending')
assert.deepEqual(workspaceLineIds(page), [])
assert.equal(page.data.detailLine.status, 'pending')
change('connected')
assert.deepEqual(workspaceLineIds(page), [original[1].id])
const save = wx.setStorageSync
wx.setStorageSync = (key, value) => {
  if (key === PROJECTS_KEY) throw new Error('storage full')
  save(key, value)
}
const lastToast = toasts.length
change('checked')
assert.equal(page.data.detailLine.status, 'connected')
assert.equal(stored().lines[1].status, 'connected')
assert.equal(toasts.length, lastToast + 1)
assert.doesNotMatch(toasts.at(-1), /成功|已保存/)
page.editDetailLine()
clock.advanceBy(300)
const notes = '西侧机柜\n' + '线'.repeat(295)
page.onDraftInput(actionEvent({ field: 'notes' }, notes))
page.saveLine()
assert.ok(page.data.saveError)
assert.equal(page.data.draft.notes, notes)
assert.equal(stored().lines[1].notes, '')
wx.setStorageSync = save
page.saveLine()
clock.advanceBy(300)
assert.deepEqual(stored().lines[1], { ...original[1], status: 'connected', notes })
page.onHide()
page.onShow()
assert.deepEqual(search('西侧机柜'), ['A002'])
tap(original[1].id)
assert.equal(page.data.detailLine.notes, notes)
page.editDetailLine()
clock.advanceBy(300)
assert.equal(page.data.draft.notes, notes)
page.closeEditor()
clock.advanceBy(300)
page.openNewLine()
assert.equal(page.data.draft.notes, '')
page.onDraftInput(actionEvent({ field: 'notes' }, '新建备注'))
page.onPairInput(actionEvent({ index: 0, field: 'fromPort' }, 'X'))
page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, 'Y'))
page.saveLine()
clock.advanceBy(300)
assert.equal(stored().lines[3].notes, '新建备注')
assert.equal(stored().lines[3].status, 'pending')
page.clearSearch()
const large = makeSchedule('A', 200)
large.lines.forEach((line, i) => {
  line.status = ['pending', 'connected', 'checked'][i % 3]
  line.notes = '标记-' + line.code
  line.fromLocation = '左台'
})
storage.get(PROJECTS_KEY)[0].wiringSchedule = large
page.refreshProjectWiring()
patches.length = 0
assert.equal(search('OUT').length, 200)
clock.advanceBy(500)
assert.equal(patches.filter((patch) => patch.keys.includes('groups')).length, 1)
assert.ok(!patches.some((patch) => patch.keys.includes('visibleLines')))
assert.ok(!JSON.stringify(patches).includes('标记-'))
const bytes = patches.reduce((sum, patch) => sum + Buffer.byteLength(JSON.stringify(patch.changes)), 0)
assert.equal(search('左台').length, 200)
assert.equal(search('Console A').length, 200)
assert.equal(search('待核对').length, 134)
assert.equal(search('已核对').length, 66)
assert.equal(search('待施工').length, 67)
assert.deepEqual(search('标记-A199'), ['A199'])
assert.deepEqual(search('a200'), ['A200'])
page.openProjectPicker()
const index = page.data.projectPickerProjects.findIndex((project) => project.id === 'project-B')
page.onProjectWheelChange({ detail: { value: [index] } })
page.confirmProjectPicker()
clock.advanceBy(500)
assert.equal(page.data.searchText, '')
assert.deepEqual(workspaceLineIds(page), [storage.get(PROJECTS_KEY)[1].wiringSchedule.lines[0].id])
page.onUnload()
console.log('Wiring field checks passed. Search bytes for 200 lines:', bytes)
