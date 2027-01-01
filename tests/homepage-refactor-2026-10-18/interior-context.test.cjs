'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')

const projectPagePath = path.resolve(__dirname, '../../pages/records/project.js')
const originalLoad = Module._load
const routes = []
const calls = { drafts: [], editors: [], updates: [], deletes: [] }
let pageDefinition
let lastActionSheet
let lastModal
global.Page = (definition) => { pageDefinition = definition }
global.wx = {
  showActionSheet(options) { lastActionSheet = options },
  showModal(options) { lastModal = options },
  navigateTo(options) { routes.push(options.url) },
  navigateBack(options) { routes.push(`back:${options.delta}`) },
  getStorageSync(key) { return storage.get(key) },
  setStorageSync(key, value) { storage.set(key, value) },
  removeStorageSync(key) { storage.delete(key) },
  showToast() {},
}
const storage = new Map()

const fakeModules = {
  limiter: { label: '限幅器', path: '/pages/limiter/limiter' },
  dmxAddress: { label: '灯光编址', path: '/pages/dmx-address/dmx-address' },
}
const mockRecords = {
  MODULES: fakeModules,
  getModuleMetadata: () => null,
  getProjectRecordView: (record) => record,
  getWorkspaceSnapshot: () => ({ ok: true, projects: [], records: [], favorites: [], recoveryEntries: [] }),
  deleteProject(id) { calls.deletes.push(id); return true },
  removeRecordFromProject: () => true,
  setActiveProject: (id) => ({ id }),
  updateProject(id, changes) { calls.updates.push({ id, changes }); return { id, ...changes } },
}
const mockContext = {
  openRecordEditor(record, sourceKind, projectId) { calls.editors.push({ record, sourceKind, projectId }); return 'editor-session' },
}

Module._load = function load(request, parent, isMain) {
  if (parent && parent.filename === projectPagePath && request === '../../utils/records') return mockRecords
  if (parent && parent.filename === projectPagePath && request === '../../utils/result-record-context') return mockContext
  if (parent && parent.filename === projectPagePath && request === '../dmx-layout/lighting-workspace') {
    return { readLightingWorkspace: () => ({ ok: true, exists: false, revision: 0, scheme: null }), calculateScheme: () => null }
  }
  return originalLoad.call(this, request, parent, isMain)
}

try {
  require(projectPagePath)
} finally {
  Module._load = originalLoad
}
assert.ok(pageDefinition, 'project page should register')

const projectId = 'project-stable-42'
const project = {
  id: projectId,
  name: '现场项目',
  isActive: false,
  recordCount: 2,
  wiringLineCount: 3,
  hasLighting: true,
  lightingFixtureCount: 4,
}
const instance = {
  ...pageDefinition,
  data: { ...pageDefinition.data, project, workspaceError: '', projectSearchText: '', projectViewFilter: 'all' },
  projectId,
  rawRecords: [{ id: 'record-stable-9', module: 'limiter', preferences: {}, projectIds: [projectId] }],
  setData(changes, callback) { this.data = { ...this.data, ...changes }; if (callback) callback() },
  refresh() {},
}

instance.openProjectReport()
assert.equal(routes.at(-1), `/pages/records/report?id=${encodeURIComponent(projectId)}`)

assert.equal(instance.launchProjectModule, undefined, 'project detail has no unbound calculator menu')
assert.equal(instance.openProjectCalculatorPicker, undefined, 'project detail has no unbound calculator picker')
const { openProjectDraft } = require('../../utils/result-record-context')
const draftSessionId = openProjectDraft('limiter', projectId)
assert(draftSessionId, 'the original project-draft API remains available to callers')
const draftRoute = new URL(routes.at(-1), 'https://tunebuddy.local')
assert.equal(draftRoute.pathname, '/pages/limiter/limiter')
assert.equal(draftRoute.searchParams.get('projectId'), projectId,
  'the project-draft API keeps the stable project ID')
assert.equal(draftRoute.searchParams.get('editorSessionId'), draftSessionId)
instance.openProjectLighting()
assert.equal(routes.at(-1), `/pages/dmx-layout/dmx-layout?lightingContextId=${encodeURIComponent(projectId)}`, 'lighting overview opens the project lighting map')
instance.openProjectLightingAddress()
assert.equal(routes.at(-1), `/pages/dmx-address/dmx-address?lightingProjectId=${encodeURIComponent(projectId)}`, 'separate lighting-address action opens the project address tool')

const projectTemplate = fs.readFileSync(path.resolve(__dirname, '../../pages/records/project.wxml'), 'utf8')
assert.match(projectTemplate, /class="interior-lighting-summary-main"[^>]*bindtap="openProjectLighting"/, 'summary main area opens the lighting map')
assert.match(projectTemplate, /class="interior-quiet-button interior-lighting-address"[^>]*catchtap="openProjectLightingAddress"/, 'address button has an independent non-bubbling tap action')
assert.match(projectTemplate, /<view wx:else class="interior-item interior-lighting-summary">\s*<view/, 'summary card itself has no tap handler')
assert.doesNotMatch(projectTemplate, /<view wx:else class="interior-item interior-lighting-summary"[^>]*bindtap=/, 'address button cannot bubble to a card-level map handler')

instance.onProjectItemTap({ currentTarget: { dataset: { id: 'record-stable-9' } } })
assert.equal(calls.editors.length, 1)
assert.equal(calls.editors[0].record.id, 'record-stable-9')
assert.equal(calls.editors[0].sourceKind, 'project-record')
assert.equal(calls.editors[0].projectId, projectId)
assert.equal(instance.data.comparisonMode, undefined, 'project detail no longer enters comparison mode')
instance.openManagementMenu()
assert.deepEqual(lastActionSheet.itemList, ['重命名', '编辑项目资料', '删除项目'], 'management menu no longer exposes record comparison')

instance.startRenameProject()
instance.onRenameInput({ detail: { value: '新项目名' } })
instance.saveRenameProject()
assert.deepEqual(calls.updates.at(-1), { id: projectId, changes: { name: '新项目名' } }, 'rename uses stable ID and only changes the name')

instance.confirmDeleteProject()
assert.match(lastModal.content, /移入回收站/)
assert.match(lastModal.content, /项目 > 回收站/)
assert.match(lastModal.content, /独立收藏不会删除/)
lastModal.success({ confirm: true })
assert.equal(calls.deletes.at(-1), projectId, 'recoverable delete targets the stable project ID')
assert.equal(routes.at(-1), 'back:1')

assert.doesNotMatch(projectTemplate, /openAddProjectModule|openProjectCalculatorPicker|openProjectModule/,
  'the project template has no unbound calculator menu')

console.log('project interior context passed (report, record edit, draft API, lighting, rename, recoverable delete by stable ID)')
