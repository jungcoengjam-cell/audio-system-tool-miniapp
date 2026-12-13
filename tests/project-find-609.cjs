'use strict'

const assert = require('node:assert/strict')
const { mock } = require('node:test')
const { readFileSync } = require('node:fs')
const { buildProjectContentView } = require('../pages/records/project-view-model')
const { createRuntime, workspace, model, stageLightingProductIndex } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const fixtures = [
  { stableId: 'secret-id', groupName: '面光', name: '主灯', fixtureModel: 'TL-SL323', addressText: 'A001', rangeText: 'A001–A002' },
  { stableId: 'other', groupName: '面光', addressText: 'B001', rangeText: 'B001–B002' },
]
const lines = ['pending', 'connected', 'checked'].map((status, i) => ({
  id: 'internal-' + i, code: 'A00' + (i + 1), fromDevice: '调音台', toDevice: '音箱', status, notes: '备注' + i,
}))
const search = (searchText, wiringPendingOnly = false) => buildProjectContentView({
  projectId: 'p', searchText, wiringPendingOnly, lightingFixtures: fixtures, wiringSchedule: { lines },
  records: [{ projectIds: ['p'], module: 'limiter', preferences: { amplifierModel: 'TC-22000', stableId: 'secret-id' } }],
})
for (const text of ['stableId', 'secret-id', 'fromDevice', 'internal-0', 'amplifierModel', 'groupName']) {
  assert.equal(search(text).visibleCount, 0, text)
}
for (const text of ['SH-200CS', 'TL-SL323', '主灯', 'a001-a002', 'A002']) {
  assert.deepEqual(search(text).visibleLightingFixtures, [fixtures[0]], text)
}
assert.equal(search('面光').visibleLightingFixtures.length, 2)
assert.equal(search('A001').visibleWiringLines.length, 1)
assert.equal(search('A001').visibleLightingFixtures.length, 1)
assert.equal(search('AK-2C2000').visibleRecords.length, 1)
for (const [i, text] of ['待施工', '已连接', '已核对'].entries()) {
  assert.deepEqual(search(text).visibleWiringLines.map(row => row.id), [lines[i].id])
}
assert.equal(search('调音台', true).visibleWiringLines.length, 2)
assert.equal(search('待核对').visibleWiringLines.length, 2)
assert.equal(search('备注1', true).visibleWiringLines[0].id, lines[1].id)
assert.equal(search('已核对', true).visibleWiringLines.length, 0)

const runtime = createRuntime()
const { createProject } = require('../utils/records')
const project = createProject('演出')
const other = createProject('会议')
const scheme = workspace.createLightingScheme({ startAddressText: '1', allocationMode: 'auto', groups: [{
  name: '面光 & 顶灯', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '200',
}] })
const calculated = workspace.calculateScheme(scheme)
assert(calculated.valid)
const [first, second, third] = calculated.result.fixtures
const layout = model.createDefaultStageLayout()
layout.positionsById[first.stableId] = { rodId: layout.internalRods[0].id, t: .2 }
layout.positionsById[second.stableId] = { kind: 'ground', x: .3, y: .7 }
calculated.scheme.layout = layout
for (const { id } of [project, other]) {
  const initial = workspace.readLightingWorkspace(id)
  assert(workspace.saveLightingScheme(id, calculated.scheme, initial.revision).ok)
}
let detail
const register = global.Page
global.Page = definition => { detail = definition }
require('../pages/records/project')
global.Page = register
const patches = []
detail.setData = (patch, done) => {
  assert(!Object.hasOwn(patch, 'lightingFixtures'))
  patches.push(patch)
  Object.assign(detail.data, patch)
  done?.()
}
detail.onLoad({ id: project.id })
detail.onShow()
const template = readFileSync(require.resolve('../pages/records/project.wxml'), 'utf8')
assert(template.includes('搜索匹配 {{matchedLightingFixtureCount}} 台'))
assert(template.includes('bindtap="openProjectLighting"'))
assert.equal(detail.data.matchedLightingFixtureCount, 200)
const route = value => {
  patches.length = 0
  detail.onProjectSearchInput(runtime.event({}, { value }))
  detail.openProjectLighting()
  return Object.fromEntries(new URLSearchParams(runtime.navigation.at(-1).url.split('?')[1]))
}
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
try {
  const before = workspace.readLightingWorkspace(project.id)
  const multi = route('SH-200CS')
  const bytes = patches.reduce((sum, patch) => sum + Buffer.byteLength(JSON.stringify(patch)), 0)
  assert(bytes < 1024)
  assert.equal(detail.data.matchedLightingFixtureCount, 200)
  assert.deepEqual(multi, { lightingContextId: project.id, fixtureQuery: 'SH-200CS' })
  const page = runtime.make('portrait', multi)
  assert.equal(page.data.searchResults.length, 200)
  assert(page.data.locateVisible && !page._canvasNode)
  page.onLocateResultTap(runtime.event({ fixtureId: second.stableId }))
  mock.timers.tick(300)
  assert(!page.data.locateVisible && page._canvasNode)
  assert.equal(page.data.highlightFixtureId, second.stableId)
  assert.equal(page._view.s, 1.65)
  page.onHide()
  page.onShow()
  assert(!page.data.locateVisible && !page.data.highlightFixtureId)
  assert.equal(route('面光 & 顶灯').fixtureQuery, '面光 & 顶灯')
  assert.equal(route(stageLightingProductIndex.get('TL-SL323').name).fixtureQuery, stageLightingProductIndex.get('TL-SL323').name)
  for (const fixture of [first, second, third]) {
    const options = route(fixture.addressText)
    assert.equal(options.fixtureId, fixture.stableId)
    detail.onHide()
    const stage = runtime.make('portrait', options)
    mock.timers.tick(300)
    if (fixture === third) {
      assert(!stage.data.highlightFixtureId)
      assert.match(runtime.toasts.at(-1).title, /尚未布置/)
    } else {
      assert.equal(stage.data.highlightFixtureId, fixture.stableId)
      assert.equal(stage._view.s, 1.65)
      mock.timers.tick(1800)
      assert.equal(stage.data.highlightFixtureId, '')
    }
    detail.onShow()
    assert.equal(detail.data.projectSearchText, fixture.addressText)
  }
  assert.deepEqual(workspace.readLightingWorkspace(project.id), before)
  const plain = runtime.make('portrait', route(''))
  assert(!plain.data.locateVisible && !plain.data.highlightFixtureId)
  const current = workspace.readLightingWorkspace()
  assert(workspace.switchLightingContext(project.id, current.scheme, current.revision, current.contextId).ok)
  const switched = runtime.make('portrait', multi)
  switched.selectLightingContext(runtime.event({ contextId: other.id }))
  assert.equal(switched.data.contextId, other.id)
  assert(!switched.data.locateVisible && !switched.data.searchText && !switched.data.searchResults.length)
  assert.equal(switched._canvasNode, runtime.mainCanvas)
  console.log('PASS project search, navigation, highlight, canvas, context switch. 200 matches, setData bytes:', bytes)
} finally {
  runtime.dispose()
  mock.timers.reset()
}
