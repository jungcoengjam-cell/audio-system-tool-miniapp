'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../../..')
const registry = require(path.join(root, 'utils/tool-registry'))
const visibility = require(path.join(root, 'utils/tool-visibility'))
const storage = new Map(), toasts = [], opened = []
let failWrite = false, failRead = false, modal
global.getApp = () => ({ globalData: { primaryNavigation: { restoreChecked: true } } })
global.wx = {
  getStorageSync: key => { if (failRead && key === visibility.TOOL_VISIBILITY_KEY) throw Error('read'); return storage.get(key) },
  setStorageSync: (key, value) => {
    if (failWrite && key === visibility.TOOL_VISIBILITY_KEY) throw Error('quota')
    storage.set(key, structuredClone(value))
  },
  removeStorageSync: key => storage.delete(key),
  getStorageInfoSync: () => ({ currentSize: 80, limitSize: 100 }),
  showToast: value => toasts.push(value),
  showModal: value => { modal = value },
  navigateTo: options => opened.push(options.url),
  vibrateShort() {},
}
function page(relative) {
  let definition
  global.Page = value => { definition = value }
  const file = path.join(root, relative)
  delete require.cache[require.resolve(file)]
  require(file)
  const result = { ...definition, data: structuredClone(definition.data) }
  result.setData = (next, callback) => { Object.assign(result.data, next); callback?.() }
  return result
}
const tools = page('pages/tools/tools.js'), settings = page('pages/settings/settings.js')
const basis = page('pages/index/index.js'), about = page('pages/settings/about.js')
const rows = () => settings.data.toolGroups.flatMap(group => group.rows)
const change = (id, value) => settings.onToolVisibilityChange({ currentTarget: { dataset: { id } }, detail: { value } })
const preserved = [
  ['audioTool.projects.v1', [{ id: 'kept-project' }]], ['audioTool.records.v1', [{ id: 'kept-record' }]],
  ['audioTool.favorites.v1', [{ id: 'kept-favorite' }]], ['audioTool.dmxLightingWorkspace.v2', { id: 'kept-lighting' }],
  ['audioTool.activeProject.v1', 'kept-legacy-id'], ['audioTool.audioWiring.preferences', { face: 'mating' }],
  ...['limiter', 'spl', 'cable', 'camera', 'ledScreen', 'gainStructure', 'dmxAddress'].map(id =>
    [`audioTool.${id}.preferences`, { kept: true }]),
]
preserved.forEach(([key, value]) => storage.set(key, value))
const before = JSON.stringify(preserved)
const basisBaseline = structuredClone(registry.getBasisTools())
const ids = registry.getTools().map(tool => tool.id)
assert.deepEqual(basis.data.basisTools, [], 'basis starts empty before visibility is read')
settings.onShow(); tools.onShow(); basis.onShow()
assert.equal(typeof settings.resetPreferences, 'undefined')
assert.equal(settings.data.visibilityRepairable, false)
assert.equal(settings.data.storageWarning, true)
assert.deepEqual(settings.data.toolGroups.map(({ title, enabled }) => ({ title, enabled })), [
  { title: '已启用的功能', enabled: true }, { title: '未启用的功能', enabled: false },
])
assert.deepEqual(settings.data.toolGroups[0].rows.map(tool => tool.id), ids)
assert.deepEqual(settings.data.toolGroups[1].rows, [])
assert.deepEqual(tools.data.tools.map(tool => tool.id), ids)
assert.equal(ids.length, 10)
assert.equal(ids.at(-1), 'productLibrary')
assert.deepEqual(registry.CATEGORY_FILTERS.slice(1).map(category => registry.getTools(category).length), [2, 3, 2, 1, 1, 1])
assert.deepEqual(basis.data.basisTools, basisBaseline)
settings.openAbout(); assert.equal(opened.at(-1), '/pages/settings/about')
about.onShow(); assert.equal(about.data.storageHealth.percent, 80)
basis.openSettings(); assert.equal(opened.at(-1), '/pages/settings/settings')

change('camera', false); tools.onShow(); basis.onShow()
assert.deepEqual(settings.data.toolGroups[1].rows.map(tool => tool.id), ['camera'])
assert(!tools.data.tools.some(tool => tool.id === 'camera'))
assert(!basis.data.basisTools.some(tool => tool.id === 'camera'))
const restartedTools = page('pages/tools/tools.js'); restartedTools.onShow()
assert(!restartedTools.data.tools.some(tool => tool.id === 'camera'))
tools.onCategoryTap({ currentTarget: { dataset: { category: '视频' } } })
assert.deepEqual(tools.data.tools.map(tool => tool.id), ['ledScreen'])
change('camera', true); tools.onShow(); basis.onShow()
assert.deepEqual(settings.data.toolGroups[0].rows.map(tool => tool.id), ids)
assert.deepEqual(basis.data.basisTools, basisBaseline)
change('productLibrary', false); tools.onShow()
assert.deepEqual(settings.data.toolGroups[1].rows.map(tool => tool.id), ['productLibrary'])
tools.onCategoryTap({ currentTarget: { dataset: { category: '全部' } } })
assert.equal(tools.data.tools.at(-1).id, 'controlProtocol')
tools.onCategoryTap({ currentTarget: { dataset: { category: '资料' } } })
assert.deepEqual(tools.data.tools, [])
change('productLibrary', true); tools.onShow()
assert.deepEqual(tools.data.tools.map(tool => tool.id), ['productLibrary'])
assert.equal(settings.data.toolGroups[0].rows.at(-1).id, 'productLibrary')
for (const id of ids) change(id, false)
tools.onCategoryTap({ currentTarget: { dataset: { category: '全部' } } }); basis.onShow()
assert.deepEqual(tools.data.tools, []); assert.deepEqual(basis.data.basisTools, [])
assert.equal(typeof tools.openSettings, 'function')
assert.deepEqual(settings.data.toolGroups[1].rows.map(tool => tool.id), ids)

failWrite = true
const raw = JSON.stringify(storage.get(visibility.TOOL_VISIBILITY_KEY))
change('camera', true)
assert.equal(JSON.stringify(storage.get(visibility.TOOL_VISIBILITY_KEY)), raw)
assert(settings.data.toolGroups[1].rows.some(tool => tool.id === 'camera'))
assert.match(toasts.at(-1).title, /失败/)
failWrite = false; change('camera', true)
assert(settings.data.toolGroups[0].rows.some(tool => tool.id === 'camera'), 'failed switch can be retried')
assert.equal(visibility.setToolVisible('unknown-tool', true), false)
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 2, hiddenToolIds: ['camera'] })
assert.equal(visibility.readToolVisibility().ok, false)
assert.equal(visibility.setToolVisible('camera', true), false)
settings.onShow(); assert.equal(settings.data.visibilityRepairable, false)
assert.equal(visibility.repairToolVisibility(), false)
assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), { version: 2, hiddenToolIds: ['camera'] })
tools.onShow(); assert(tools.data.visibilityError); assert.equal(tools.data.tools.length, ids.length)
failRead = true; settings.onShow(); basis.onShow()
assert(settings.data.visibilityError); assert(basis.data.visibilityError)
assert.equal(settings.data.visibilityRepairable, false)
assert.equal(visibility.repairToolVisibility(), false)
assert.deepEqual(basis.data.basisTools, basisBaseline)
failRead = false; storage.delete(visibility.TOOL_VISIBILITY_KEY); settings.refreshToolVisibility()
assert.equal(settings.data.visibilityError, '')
assert.deepEqual(settings.data.toolGroups[0].rows.map(tool => tool.id), ids)

// Only malformed version 1 values may be repaired, after confirmation.
for (const corrupt of [{ version: 1, hiddenToolIds: 'camera' }, { version: 1 },
  { version: 1, hiddenToolIds: ['camera', 7] }]) {
  storage.set(visibility.TOOL_VISIBILITY_KEY, corrupt)
  settings.onShow()
  assert.equal(settings.data.visibilityRepairable, true)
  settings.repairToolVisibility()
  assert.match(modal.content, /仅重置工具显示/)
  modal.success({ confirm: false })
  assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), corrupt)
  settings.repairToolVisibility(); failWrite = true
  modal.success({ confirm: true }); failWrite = false
  assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), corrupt)
  assert.equal(settings.data.visibilityRepairable, true)
  assert.match(toasts.at(-1).title, /失败/)
  settings.repairToolVisibility(); modal.success({ confirm: true })
  assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), { version: 1, hiddenToolIds: [] })
  assert.equal(settings.data.visibilityRepairable, false)
  assert.deepEqual(settings.data.toolGroups[0].rows.map(tool => tool.id), ids)
}
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: 'camera' })
settings.onShow(); settings.repairToolVisibility()
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: ['camera'] })
modal.success({ confirm: true })
assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), { version: 1, hiddenToolIds: ['camera'] },
  'a valid value restored while the dialog is open is preserved')
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: 'camera' })
settings.onShow(); settings.repairToolVisibility()
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 2, hiddenToolIds: ['camera'] })
modal.success({ confirm: true })
assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), { version: 2, hiddenToolIds: ['camera'] })
storage.set(visibility.TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: 'camera' })
settings.onShow(); settings.repairToolVisibility(); failRead = true
modal.success({ confirm: true }); failRead = false
assert.deepEqual(storage.get(visibility.TOOL_VISIBILITY_KEY), { version: 1, hiddenToolIds: 'camera' })
storage.delete(visibility.TOOL_VISIBILITY_KEY); settings.onShow()
assert.equal(JSON.stringify(preserved.map(([key]) => [key, storage.get(key)])), before,
  'settings and visibility never alter saved data or calculator preferences')
assert.deepEqual(registry.getBasisTools(), basisBaseline)

const seed = require('./qa-report-seed.cjs')
const lightingSeed = seed.createReportQaStorage()
storage.clear()
Object.entries(lightingSeed).forEach(([key, value]) => storage.set(key, structuredClone(value)))
const lighting = require(path.join(root, 'pages/common/lighting-workspace'))
const savedProject = lighting.readLightingWorkspace(seed.projectId)
assert(savedProject.ok, savedProject.error)
const temporary = lighting.switchLightingContext('temporary', savedProject.scheme, savedProject.revision, seed.projectId)
assert(temporary.ok, temporary.error)
const empty = lighting.readLightingWorkspace('temporary')
assert(lighting.saveLightingScheme('temporary', savedProject.scheme, empty.revision).ok)
const lightingBefore = structuredClone(storage.get(lighting.WORKSPACE_KEY))
const progressBefore = structuredClone(storage.get('audioTool.dmxAddress.progress'))
settings.onShow(); change('productLibrary', false); settings.openAbout(); about.onShow(); change('productLibrary', true)
assert.deepEqual(storage.get(lighting.WORKSPACE_KEY), lightingBefore, 'settings preserve temporary and project lighting')
assert.deepEqual(storage.get('audioTool.dmxAddress.progress'), progressBefore)
assert.equal(rows().find(tool => tool.id === 'productLibrary').id, 'productLibrary')

const wxml = fs.readFileSync(path.join(root, 'pages/settings/settings.wxml'), 'utf8')
assert.match(wxml, /open-type="feedback"/)
assert.match(wxml, /bindchange="onToolVisibilityChange"/)
assert.match(wxml, /wx:if="\{\{visibilityRepairable\}\}"[^>]*bindtap="repairToolVisibility"[^>]*>修复功能设置/)
assert.match(wxml, /bindtap="openAbout"/)
assert.doesNotMatch(wxml, /resetPreferences|恢复默认/)
const basisWxml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8')
const basisWxss = fs.readFileSync(path.join(root, 'pages/index/index.wxss'), 'utf8')
assert.match(basisWxml, /visibilityReady && !basisTools\.length/)
assert.match(basisWxml, /class="home-secondary-button basis-settings-button"/)
assert.match(basisWxml, /class="basis-visibility-warning"/)
assert.match(basisWxss, /basis-settings-button\{[^}]*min-height:44px/)
assert.match(basisWxss, /var\(--theme-warning-soft\)/)
assert.match(basisWxss, /var\(--theme-warning\)/)
console.log('settings visibility PASS: grouped switches, ordering, retry, navigation and data preservation')
