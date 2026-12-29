'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const markup = fs.readFileSync(require.resolve('../pages/project-wiring/workspace.wxml'), 'utf8')
const routes = [...markup.matchAll(/<scroll-view class="workspace-detail-(endpoint|port)" scroll-x[^>]*><view class="workspace-nowrap">{{detailLine\.(\w+)/g)]
assert.deepEqual(routes.map(([, kind, field]) => [kind, field]), [
  ['endpoint', 'fromDeviceLabel'], ['port', 'fromPort'], ['endpoint', 'toDeviceLabel'], ['port', 'toPort'],
])
assert.match(markup, /来源 · {{detailLine\.fromLocation \|\| '未填位置'}}/)
assert.match(markup, /去向 · {{detailLine\.toLocation \|\| '未填位置'}}/)
assert.match(markup, /workspace-detail-direction">→/)
assert.match(markup, /detailLine\.circleLabel[\s\S]*?detailLine\.code/)
assert.match(markup, />{{line\.circleLabel}}[\s\S]*?>{{line\.code}}[\s\S]*?wx:if="{{line\.hasNotes}}"[\s\S]*?{{line\.statusLabel}}<\/view>/)
assert.match(markup, /匹配 {{group\.matchedCount}}[\s\S]*?共 {{group\.lineCount}} 条/)
assert.match(markup, /data-delta="-1" bindtap="moveDetail">上一条/)
assert.match(markup, /data-delta="1" bindtap="moveDetail">下一条/)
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
const searchPatches = patches.filter((patch) => patch.keys.some((key) => key === 'groups' || key.startsWith('groups[')))
assert.equal(searchPatches.length, 1)
assert.ok(!searchPatches[0].keys.some((key) => key === 'devices' || key.startsWith('devices[')
  || key === 'deviceChoices' || key === 'fromDeviceChoices' || key === 'toDeviceChoices'))
assert.ok(!searchPatches[0].keys.includes('groups'))
assert.ok(!patches.some((patch) => patch.keys.includes('visibleLines')))
assert.ok(!JSON.stringify(patches).includes('标记-'))
const bytes = patches.reduce((sum, patch) => sum + Buffer.byteLength(JSON.stringify(patch.changes)), 0)
assert.ok(bytes < 1024, `unchanged 200-line search rows should not be resent (${bytes} bytes)`)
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

for (const countFirst of [true, false]) {
  const { page, storage, clock } = makePage(0)
  page.openNewLine()
  if (countFirst) page.onContinuousInput(actionEvent({ field: 'count' }, '8'))
  page.onPairInput(actionEvent({ index: 0, field: 'fromPort' }, 'OUT01'))
  page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, 'IN09'))
  if (!countFirst) page.onContinuousInput(actionEvent({ field: 'count' }, '8'))
  const expected = Array.from({ length: 8 }, (_, i) => ['OUT0' + (i + 1), 'IN' + String(i + 9).padStart(2, '0')])
  const ports = ({ fromPort, toPort }) => [fromPort, toPort]
  assert.deepEqual(page.data.draftPairs.map(ports), expected)
  page.saveLine()
  clock.advanceBy(300)
  assert.deepEqual(storage.get(PROJECTS_KEY)[0].wiringSchedule.lines.map(ports), expected)
  page.onUnload()
}

{
  const { page, storage, clock } = makePage(0)
  page.openNewLine()
  const count = (value) => page.onContinuousInput(actionEvent({ field: 'count' }, String(value)))
  page.onPairInput(actionEvent({ index: 0, field: 'fromPort' }, 'OUT01'))
  page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, 'IN01'))
  count(33)
  assert.match(page.data.entryError, /32/)
  count(1)
  page.openContinuous(actionEvent({ mode: 'append' }))
  page.onContinuousInput(actionEvent({ field: 'fromPort' }, 'OUT01'))
  page.onContinuousInput(actionEvent({ field: 'toPort' }, 'IN01'))
  count(32)
  assert.match(page.data.continuousError, /32/)
  count(31)
  assert.equal(page.data.continuousTotal, 32)
  assert.equal(page.data.continuousPairs.length, 31)
  count(3)
  page.fillContinuous()
  clock.advanceBy(300)
  assert.deepEqual(page.data.draftPairs.map(p => p.fromPort), ['OUT01', 'OUT01', 'OUT02', 'OUT03'])
  page.onPairInput(actionEvent({ index: 2, field: 'toPort' }, '手动'))
  page.openContinuous(actionEvent({ mode: 'last' }))
  count(3)
  page.fillContinuous()
  clock.advanceBy(300)
  page.openContinuous(actionEvent({ mode: 'append' }))
  page.onContinuousInput(actionEvent({ field: 'fromPort' }, 'AUX01'))
  page.onContinuousInput(actionEvent({ field: 'toPort' }, 'IN09'))
  count(2)
  page.fillContinuous()
  clock.advanceBy(300)
  page.saveLine()
  clock.advanceBy(300)
  const saved = storage.get(PROJECTS_KEY)[0].wiringSchedule.lines
  assert.deepEqual(saved.map(p => p.fromPort), ['OUT01', 'OUT01', 'OUT02', 'OUT03', 'OUT04', 'OUT05', 'AUX01', 'AUX02'])
  assert.deepEqual(saved.map(p => p.toPort), ['IN01', 'IN01', '手动', 'IN03', 'IN04', 'IN05', 'IN09', 'IN10'])
  page.onUnload()
}

{
  const { page, storage, clock } = makePage(0)
  page.openNewLine()
  page.openContinuous(actionEvent({ mode: 'append' }))
  for (const [field, value] of [['fromPort', 'A01'], ['toPort', 'B01'], ['count', '3']]) {
    page.onContinuousInput(actionEvent({ field }, value))
  }
  assert.equal(page.data.continuousTotal, 3)
  page.fillContinuous()
  clock.advanceBy(300)
  assert.deepEqual(page.data.draftPairs.map(p => p.fromPort), ['A01', 'A02', 'A03'])
  page.togglePairReview()
  page.onPairInput(actionEvent({ index: 0, field: 'fromPort' }, 'A09'))
  page.saveLine()
  clock.advanceBy(300)
  const saved = storage.get(PROJECTS_KEY)[0].wiringSchedule.lines
  assert.deepEqual(saved.map(p => p.fromPort), ['A09', 'A02', 'A03'])
  assert.deepEqual(saved.map(p => p.toPort), ['B01', 'B02', 'B03'])
  page.onUnload()
}

{
  const { page, storage, clock } = makePage(198)
  page.openNewLine()
  page.onPairInput(actionEvent({ index: 0, field: 'fromPort' }, 'OUT01'))
  page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, 'IN01'))
  page.onContinuousInput(actionEvent({ field: 'count' }, '3'))
  assert.match(page.data.entryError, /200/)
  page.onContinuousInput(actionEvent({ field: 'count' }, '2'))
  assert.equal(page.data.entryError, '')
  page.togglePairReview()
  page.onPairInput(actionEvent({ index: 1, field: 'toPort' }, '手动'))
  page.openContinuous(actionEvent({ mode: 'append' }))
  page.onContinuousInput(actionEvent({ field: 'fromPort' }, 'AUX01'))
  page.onContinuousInput(actionEvent({ field: 'toPort' }, 'IN09'))
  page.onContinuousInput(actionEvent({ field: 'count' }, '1'))
  assert.match(page.data.continuousError, /200/)
  page.closeContinuous()
  clock.advanceBy(300)
  page.saveLine()
  const saved = storage.get(PROJECTS_KEY)[0].wiringSchedule.lines
  assert.equal(saved.length, 200)
  assert.equal(saved.at(-1).toPort, '手动')
  page.onUnload()
}
{
  const { page, storage, clock } = makePage(1)
  const line = () => storage.get(PROJECTS_KEY)[0].wiringSchedule.lines[0]
  line().status = 'checked'
  page.refreshProjectWiring()
  page.onWorkspaceTab(actionEvent({ tab: 'lines' }))
  for (const status of ['checked', 'connected']) {
    page.onLineTap(actionEvent({ id: line().id }))
    page.editDetailLine()
    clock.advanceBy(300)
    page.onDraftInput(actionEvent({ field: 'notes' }, '仅改备注'))
    assert.equal(page.data.routeWarning, '')
    page.assignEndpoint('to', null)
    assert.match(page.data.routeWarning, /设备/)
    page.assignEndpoint('to', page._schedule.devices[1])
    assert.equal(page.data.routeWarning, '')
    page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, 'IN12'))
    assert.match(page.data.routeWarning, /端口/)
    page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, line().toPort))
    assert.equal(page.data.routeWarning, '')
    page.onPairInput(actionEvent({ index: 0, field: 'toPort' }, status === 'checked' ? 'IN08' : 'IN09'))
    if (status === 'connected') {
      page.selectDraftStatus(actionEvent({ index: 1 }))
      assert.equal(page.data.routeWarning, '')
    }
    page.saveLine()
    clock.advanceBy(300)
    assert.equal(line().status, status)
    assert.equal(line().toPort, status === 'checked' ? 'IN08' : 'IN09')
  }
  page.onUnload()
}

{
  const { page, storage, clock, writeCounts, modals } = makePage(4)
  const lines = storage.get(PROJECTS_KEY)[0].wiringSchedule.lines
  lines[1].notes = '桥架'
  lines[1].status = 'connected'
  lines[3].status = 'checked'
  page.refreshProjectWiring()
  const tab = tab => page.onWorkspaceTab(actionEvent({ tab }))
  const query = value => page.onSearchInput(actionEvent({}, value))
  tab('lines')
  const key = page.data.groups[0].key
  page.toggleGroup(actionEvent({ key }))
  assert.equal(page.data.groups[0].collapsed, true)
  query('桥架')
  const group = page.data.groups[0]
  assert.deepEqual([group.collapsed, group.matchedCount, group.lineCount], [false, 1, 4])
  const row = group.lines[0]
  assert.deepEqual([row.circleLabel, row.code, row.fromPort, row.toPort, row.statusLabel, row.hasNotes],
    ['2', 'A002', 'OUT-2', 'IN-2', '已连接', true])
  for (const [deleteType, id, warning] of [['group', key, /含\s*3\s*条未显示/], ['line', row.id, /A002[\s\S]*OUT-2[\s\S]*IN-2/]]) {
    page.deleteWorkspaceRecord(actionEvent({ deleteType, id, projectId: page.projectId, revision: page._schedule.revision }))
    const modal = modals.shift()
    assert.match(modal.content, warning)
    modal.success({ confirm: false })
    clock.advanceBy(300)
  }
  tab('devices')
  assert.equal(page.data.searchText, '')
  query('Console')
  tab('lines')
  assert.equal(page.data.searchText, '桥架')
  page.clearSearch()
  assert.equal(page.data.groups[0].collapsed, true)
  page.toggleGroup(actionEvent({ key }))
  tab('devices')
  assert.equal(page.data.searchText, 'Console')
  const device = page.data.devices[0]
  for (const field of ['Device', 'DeviceId']) {
    const value = lines[2]['from' + field]
    lines[2]['from' + field] = lines[2]['to' + field]
    lines[2]['to' + field] = value
  }
  const schedule = storage.get(PROJECTS_KEY)[0].wiringSchedule
  const duplicate = { ...schedule.devices[0], id: 'second-console' }
  schedule.devices.push(duplicate)
  lines[0].fromDeviceId = duplicate.id
  page.refreshProjectWiring()
  page.showRelatedLines(actionEvent({ deviceKey: device.key, id: device.id, projectId: page.projectId, revision: page._schedule.revision }))
  assert.deepEqual(new Set(workspaceLineIds(page)), new Set(lines.slice(1).map(line => line.id)))
  assert.deepEqual(page.data.uncheckedCounts, { pending: 1, connected: 1 })
  page.toggleUnchecked()
  query('OUT')
  assert.deepEqual(new Set(workspaceLineIds(page)), new Set([lines[1].id, lines[2].id]))
  query('桥架')
  assert.deepEqual(workspaceLineIds(page), [lines[1].id])
  assert.deepEqual(page.data.uncheckedCounts, { pending: 0, connected: 1 })
  page.clearSearch()
  assert.deepEqual(page.data.uncheckedCounts, { pending: 1, connected: 1 })
  page.clearRelatedDevice()
  assert.deepEqual(page.data.uncheckedCounts, { pending: 2, connected: 1 })
  const order = workspaceLineIds(page)
  assert.equal(order.length, 3)
  const writes = writeCounts.get(PROJECTS_KEY) || 0
  page.onLineTap(actionEvent({ id: order[0] }))
  const move = delta => page.moveDetail(actionEvent({ delta }))
  move(1)
  assert.equal(page.data.detailLine.id, order[1])
  move(-1)
  assert.equal(page.data.detailLine.id, order[0])
  assert.equal(writeCounts.get(PROJECTS_KEY) || 0, writes)
  page.selectLineStatus(actionEvent({ id: order[0], status: 'checked' }))
  assert.deepEqual(workspaceLineIds(page), order.slice(1))
  move(1)
  assert.equal(page.data.detailLine.id, order[1])
  move(1)
  assert.equal(page.data.detailLine.id, order[2])
  assert.equal(writeCounts.get(PROJECTS_KEY), writes + 1)
  page.onUnload()
}
console.log('Wiring field checks passed. Search bytes for 200 lines:', bytes)
