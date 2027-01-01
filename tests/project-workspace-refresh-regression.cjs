'use strict'

const assert = require('node:assert/strict')
const records = require('../utils/records')
const lighting = require('../pages/common/lighting-workspace')
const projectsKey = 'audioTool.projects.v1'
const recordsKey = 'audioTool.records.v1'
const keys = [projectsKey, recordsKey, 'audioTool.favorites.v1', 'audioTool.recovery.v1']
const storage = new Map()
const reads = new Map()
const patches = []
const messages = []
let failedRead
let failedWrite
global.wx = {
  getStorageSync(key) {
    reads.set(key, (reads.get(key) || 0) + 1)
    if (key === failedRead) throw Error('read failed')
    return structuredClone(storage.get(key))
  },
  setStorageSync(key, value) {
    if (key === failedWrite) throw Error('write failed')
    storage.set(key, structuredClone(value))
  },
  removeStorageSync: key => storage.delete(key),
  setNavigationBarTitle() {},
  showToast: ({ title }) => messages.push(title),
  navigateTo: options => options.fail(),
}
let page
global.Page = definition => {
  page = {
    ...definition,
    setData(patch, done) {
      patches.push(patch)
      Object.assign(this.data, patch)
      done?.()
    },
  }
}
require('../pages/records/project')
const project = records.createProject('原名')
records.createProject('重名')
storage.set(recordsKey, Array.from({ length: 100 }, (_, i) => ({
  id: 'r' + i, module: 'spl', title: '记录' + i, preferences: {}, resultText: '结果',
  projectIds: [project.id], createdAt: 1700000000000 + i,
})))
reads.clear()
page.onLoad({ id: project.id })
page.onShow()
assert.deepEqual(keys.map(key => reads.get(key)), [1, 1, 1, 1])
assert.equal(patches.filter(patch => patch.recordGroups).length, 1)
assert.equal(page.data.recordGroups[0].records.length, 100)
assert.equal(page.data.recordGroups[0].records[0].swipeOffset, 0)
assert.equal(page.data.recordGroups.reduce((total, group) => total + group.records.length, 0), 100)
reads.clear()
patches.length = 0
page.onShow()
assert.deepEqual(keys.map(key => reads.get(key)), [1, 1, 1, 1])
assert.equal(patches.length, 0)
page.onProjectSearchInput({ detail: { value: '记录99' } })
storage.get(projectsKey).find(item => item.id === project.id).name = '跨页更名'
page.onShow()
assert.equal(page.data.project.name, '跨页更名')
assert.equal(page.data.visibleRecordCount, 1)
assert.equal(page.data.recordGroups[0].records[0].id, 'r99')

failedRead = recordsKey
page.onShow()
assert.ok(page.data.workspaceError)
assert.equal(page.data.visibleRecordCount, 1)
failedRead = 'audioTool.dmxLightingWorkspace.v2'
page.onShow()
assert.equal(page.data.workspaceError, '')
assert.ok(page.data.project.lightingSummaryError)
failedRead = undefined
page.onShow()
assert.equal(page.data.project.lightingSummaryError, '')
assert.equal(page.openProjectWiring, undefined, 'the retired project wiring route is not exposed')
assert.equal(page.launchProjectModule, undefined, 'project details have no unbound calculator launch menu')
for (const method of ['openProjectLighting', 'openProjectLightingAddress', 'openProjectReport']) {
  page[method]()
  assert.equal(messages.pop(), '打开失败，请重试')
}

const before = structuredClone(storage.get(projectsKey))
for (const [method, draft, visible] of [
  ['saveProjectDetails', 'projectForm', 'editing'],
  ['saveRenameProject', 'renameDraft', 'renameVisible'],
]) {
  page.data[visible] = true
  for (const [name, read, write, expected] of [
    [' ', false, false, '项目名称为空或已存在'],
    ['重名', false, false, '项目名称为空或已存在'],
    ['新名', true, false, '项目读取失败，请重试'],
    ['新名', false, true, '项目保存失败，请重试'],
    ['新名', false, false, '项目不存在或已删除'],
  ]) {
    failedRead = read ? projectsKey : undefined
    failedWrite = write ? projectsKey : undefined
    if (expected.includes('已删除')) storage.set(projectsKey, [])
    const input = draft === 'renameDraft' ? name : { name, notes: '保留草稿' }
    page.data[draft] = structuredClone(input)
    page[method]()
    assert.equal(messages.pop(), expected)
    assert.equal(page.data[visible], true)
    assert.deepEqual(page.data[draft], input)
    assert.equal(page.data.project.name, '跨页更名')
    assert.deepEqual(storage.get(projectsKey), expected.includes('已删除') ? [] : before)
    storage.set(projectsKey, structuredClone(before))
  }
  page.data[visible] = false
}
assert.equal(records.updateProject(project.id, { name: '重名' }), null)
assert.equal(records.updateProject(project.id, { name: '恢复' }).name, '恢复')
const scheme = lighting.readLightingWorkspace(project.id)
assert.ok(scheme.ok)
storage.set(projectsKey, [])
assert.equal(lighting.readLightingWorkspace(project.id).ok, false)
assert.equal(lighting.saveLightingScheme(project.id, scheme.scheme, scheme.revision).ok, false)
page.onShow()
assert.equal(page.data.missing, true)
console.log('项目详情 100 条记录、跨页刷新、存储故障与跳转反馈通过')
