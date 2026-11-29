'use strict'

const assert = require('node:assert/strict')

const storage = new Map()
const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
global.wx = {
  getStorageSync(key) { return clone(storage.get(key)) },
  setStorageSync(key, value) { storage.set(key, clone(value)) },
  removeStorageSync(key) { storage.delete(key) },
  getStorageInfoSync() { return { keys: [...storage.keys()], currentSize: 0, limitSize: 10240 } },
  getSystemInfoSync() { return { theme: 'light' } },
}

const recordsPath = require.resolve('../utils/records')
const projectWiringPath = require.resolve('../utils/project-wiring')
const workspacePath = require.resolve('../pages/dmx-layout/lighting-workspace')
const dmxAddressPath = require.resolve('../utils/dmx-address')
const stageLightingPath = require.resolve('../data/stage-lighting')
const projectsPagePath = require.resolve('../pages/projects/projects')
;[projectsPagePath, workspacePath, recordsPath, projectWiringPath, dmxAddressPath, stageLightingPath]
  .forEach((file) => delete require.cache[file])

let projectsPageDefinition
global.Page = (definition) => { projectsPageDefinition = definition }
require(projectsPagePath)
assert.equal(require.cache[projectWiringPath], undefined,
  'the projects page cold load must not eagerly load the wiring model')
assert.equal(require.cache[dmxAddressPath], undefined,
  'the projects page cold load must not eagerly load the DMX calculator')
assert.equal(require.cache[stageLightingPath], undefined,
  'the projects page cold load must not eagerly load the lighting catalog')

const page = {
  ...projectsPageDefinition,
  data: clone(projectsPageDefinition.data),
  setData(patch, callback) {
    Object.assign(this.data, clone(patch))
    callback?.call(this)
  },
}
page.onShow()
assert.equal(page.data.workspaceError, '')
assert.equal(page.data.lightingWarning, '')
assert.equal(require.cache[projectWiringPath], undefined,
  'an empty-storage projects onShow must not load the project wiring model')
assert.equal(require.cache[dmxAddressPath], undefined,
  'initializing an empty lighting workspace must not load the DMX calculator')
assert.equal(require.cache[stageLightingPath], undefined,
  'initializing an empty lighting workspace must not load the lighting catalog')

const records = require(recordsPath)
const project = records.createProject('懒加载检查项目')
assert(project, 'the records API must still create a project')
assert.equal(require.cache[projectWiringPath], undefined,
  'ordinary project creation must not load the wiring model')
const emptyWiring = records.getProjectWiring(project.id)
assert.equal(emptyWiring.ok, true, emptyWiring.error)
assert.deepEqual(emptyWiring.schedule, { version: 1, revision: 0, nextNumber: 1, lines: [] })
assert.ok(require.cache[projectWiringPath], 'the first wiring read must load the existing model')

const workspace = require(workspacePath)
const emptyCalculation = workspace.calculateScheme(workspace.createLightingScheme())
assert.equal(emptyCalculation.ok, true)
assert.equal(emptyCalculation.valid, true)
assert.equal(emptyCalculation.result.totalFixtures, 0)
assert.equal(require.cache[dmxAddressPath], undefined,
  'an empty lighting calculation must not load the DMX calculator')
assert.equal(require.cache[stageLightingPath], undefined,
  'an empty lighting calculation must not load the lighting catalog')

const populatedScheme = workspace.createLightingScheme({
  startAddressText: '1',
  allocationMode: 'auto',
  groups: [{
    name: '检查灯组',
    fixtureSource: 'library',
    fixtureModel: 'TL-SE3401',
    channelCount: '16',
    fixtureCount: '2',
    targetUniverse: 'A',
  }],
})
const populatedCalculation = workspace.calculateScheme(populatedScheme)
assert.equal(populatedCalculation.ok, true, populatedCalculation.error)
assert.equal(populatedCalculation.valid, true, populatedCalculation.error)
assert.equal(populatedCalculation.result.totalFixtures, 2)
assert.ok(require.cache[dmxAddressPath], 'a populated calculation must load the DMX calculator')
assert.ok(require.cache[stageLightingPath], 'a populated calculation must load the lighting catalog')

console.log('Lighting workspace lazy-load regression passed: project cold load, empty onShow/calculation, and first wiring/fixture use.')
