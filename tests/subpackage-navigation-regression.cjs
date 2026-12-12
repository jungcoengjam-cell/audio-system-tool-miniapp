const assert = require('node:assert/strict')
const storage = new Map()
const writes = []
const routes = []
const toasts = []
const samples = []
let dialog
let definition
global.Page = (page) => { definition = page }
global.wx = {
  getAccountInfoSync: () => ({ miniProgram: { envVersion: 'trial' } }),
  getStorageSync: (key) => storage.get(key),
  setStorageSync(key, value) { storage.set(key, value); writes.push(key) },
  getWindowInfo: () => ({ windowWidth: 375, windowHeight: 800, pixelRatio: 2 }),
  navigateTo(options) { routes.push(options) },
  showToast({ title }) { toasts.push(title) },
  showModal(options) { dialog = options },
  setNavigationBarTitle() {},
}
console.info = (name, details) => {
  if (name.includes('/首次加载/')) samples.push(details)
}
function load(route) {
  definition = null
  require('..' + route)
  assert.ok(definition, route)
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, callback) { Object.assign(this.data, patch); callback?.() },
  }
}
const event = (dataset) => ({ currentTarget: { dataset } })
const tools = load('/pages/tools/tools')
const toolTap = (loadRoute) => tools.onToolNavigationTap(event({ loadRoute }))
toolTap('/pages/camera/camera')
toolTap('/pages/products/library')
assert.equal(routes.length, 1)
routes.at(-1).fail()
assert.deepEqual(toasts, ['打开失败，请重试'])
for (const [route, id] of [
  ['/pages/camera/camera', 'camera'],
  ['/pages/gain-structure/gain-structure', 'gainStructure'],
  ['/pages/led-screen/led-screen', 'ledScreen'],
  ['/pages/products/library', 'productLibrary'],
]) {
  toolTap(route)
  assert.equal(routes.at(-1).url, route)
  tools.onHide()
  const page = load(route)
  page.onLoad()
  page.onReady()
  const sample = samples.at(-1)
  assert.equal(sample.entry, id)
  assert.equal(sample.origin, '首页工具')
  assert.deepEqual(sample.stages.map((stage) => stage.phase), ['module', 'onLoad', 'onReady'])
  tools.onShow()
}
const listing = load('/pages/projects/projects')
listing.openProject(event({ id: 'project 1' }))
assert.equal(routes.at(-1).url, '/pages/records/project?id=project%201')
routes.at(-1).fail()
assert.equal(toasts.length, 2)

const project = load('/pages/records/project')
project.projectId = 'project 1'
const address = load('/pages/dmx-address/dmx-address')
address._contextId = project.projectId
address.prepareToLeavePage = () => false
address.openFixtureLayout()
address.prepareToLeavePage = () => true
address.openFixtureLayout()
assert.equal(toasts.at(-1), '请先完成有效编址')
address._calculationResult = { valid: true }
address.flushFixtureProgressWrite = () => {}
let layout
for (const [origin, open] of [
  ['项目详情', () => project.openProjectLighting()],
  ['灯具编址', () => address.openFixtureLayout()],
  ['灯具编址', () => address.onOpenCombinedExport()],
]) {
  const expected = samples.length
  const notices = toasts.length
  open()
  routes.at(-1).fail()
  assert.equal(toasts.length, notices + 1)
  assert.equal(toasts.at(-1), '打开失败，请重试')
  open()
  assert.equal(routes.at(-1).url, routes.at(-2).url)
  layout ||= load('/pages/dmx-layout/dmx-layout')
  layout.loadWorkspace = () => {}
  layout.onLoad({ lightingContextId: project.projectId })
  layout.onReady()
  assert.equal(samples.length, expected + 1)
  const sample = samples.at(-1)
  assert.equal(sample.origin, origin)
  assert.equal(sample.entry, 'dmxLayout')
  assert.equal(sample.entryRoute, '/pages/dmx-layout/dmx-layout')
  assert.equal(JSON.stringify(sample).includes('project 1'), false)
  assert.deepEqual(sample.stages.slice(-2).map((stage) => stage.phase), ['onLoad', 'onReady'])
}
assert.match(routes.at(-1).url, /&openExport=1$/)
const detail = load('/pages/products/detail')
detail.onLoad({ type: 'camera', model: 'TS-0650JSM' })
writes.length = 0
detail.openCalculator(event({ module: 'camera' }))
assert.equal(storage.get('audioTool.camera.preferences').cameraModel, 'TS-0650JSM')
const first = routes.at(-1)
first.fail()
assert.equal(dialog.title, '打开失败')
assert.match(dialog.content, /设置已保存/)
dialog.success({ confirm: true })
assert.notEqual(routes.at(-1), first)
assert.equal(routes.at(-1).url, '/pages/camera/camera')
assert.deepEqual(writes, ['audioTool.camera.preferences'])
routes.at(-1).fail()
const beforeCancel = routes.length
dialog.success({ confirm: false })
assert.equal(routes.length, beforeCancel)
assert.equal(samples.length, 7)
console.log('Subpackage navigation and load timing passed')
