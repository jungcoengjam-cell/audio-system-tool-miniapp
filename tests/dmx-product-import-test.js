const assert = require('node:assert/strict')

const previousPage = global.Page
const previousWx = global.wx
const storage = new Map()
const writes = []
const routes = []
const toasts = []
let navigation
let retryDialog
let failRead = false
let failWrite = false
let page
const originalSetTimeout = global.setTimeout
const originalClearTimeout = global.clearTimeout
let importCloseTimer = null
global.setTimeout = (callback, delay, ...args) => {
  if (delay !== 180) return originalSetTimeout(callback, delay, ...args)
  importCloseTimer = { callback, args }
  return importCloseTimer
}
global.clearTimeout = (timer) => {
  if (timer === importCloseTimer) {
    importCloseTimer = null
    return
  }
  return originalClearTimeout(timer)
}
function finishImportCloseAnimation() {
  assert(importCloseTimer, 'successful DMX import must schedule its exit animation')
  const timer = importCloseTimer
  importCloseTimer = null
  timer.callback(...timer.args)
}

global.Page = (definition) => { page = definition }
global.wx = {
  getStorageSync(key) {
    if (key === 'audioTool.dmxAddress.preferences' && failRead) throw new Error('read failed')
    return storage.has(key) ? storage.get(key) : ''
  },
  setStorageSync(key, value) {
    if (key === 'audioTool.dmxAddress.preferences' && failWrite) throw new Error('write failed')
    writes.push(key)
    storage.set(key, value)
  },
  setNavigationBarTitle() {},
  navigateTo(options) { navigation = options; routes.push(options.url) },
  showModal(options) { retryDialog = options },
  showToast(options) { toasts.push(options.title) },
}

const products = require('../pages/products/utils/products')
const { dmxFixtures } = require('../data/stage-lighting')
const {
  DMX_PREFERENCES_KEY,
  buildDmxProductImport,
} = require('../pages/products/utils/dmx-product-import')
const multiModeFixture = dmxFixtures.find((fixture) => fixture.channelModes.length > 1)
const product = products.getProductDetail('lighting', multiModeFixture.model)
const detailPath = require.resolve('../pages/products/detail')
delete require.cache[detailPath]
require('../pages/products/detail')
page.data = { ...page.data }
page.setData = function setData(patch, callback) {
  this.data = { ...this.data, ...patch }
  if (callback) callback()
}

function reset(productDetail = product) {
  if (page?._dmxImportCloseTimer) global.clearTimeout(page._dmxImportCloseTimer)
  page.data = {
    product: null,
    dmxImportVisible: false,
    dmxImportClosing: false,
    dmxImportModes: [],
    dmxImportChannelCount: '',
    dmxImportFixtureCount: '1',
    dmxImportHasGroups: false,
    dmxImportExistingGroupCount: 0,
    dmxImportGroupsReadable: true,
    dmxImportAction: '',
    dmxImportError: '',
    dmxImportSubmitting: false,
    dmxImportAllocationHint: '',
  }
  page._productDetail = productDetail
  page._dmxImportSubmitting = false
  page._dmxImportOpenedSignature = ''
  page._dmxImportPageVisible = true
  page._dmxImportUnloaded = false
  page._dmxImportCloseRevision = 0
  page._dmxImportCloseTimer = null
  page._dmxImportNavigatePending = false
  writes.length = 0
  routes.length = 0
  toasts.length = 0
  failRead = false
  failWrite = false
}

function openPanel() {
  page.openCalculator({ currentTarget: { dataset: { module: 'dmxAddress' } } })
  assert.equal(page.data.dmxImportVisible, true)
}

function selectMode(value) {
  page.selectDmxImportMode({ currentTarget: { dataset: { channelCount: String(value) } } })
}

function selectAction(value) {
  page.selectDmxImportAction({ currentTarget: { dataset: { action: value } } })
}

const originalGroup = {
  id: 'group-1',
  name: '既有灯具组',
  fixtureSource: 'custom',
  fixtureModel: '',
  customName: '既有灯具组',
  customChannelCount: '8',
  channelCount: '8',
  fixtureCount: '2',
  targetUniverse: 'B',
}
const originalPreferences = {
  startAddressText: '25',
  allocationMode: 'manual',
  groups: [originalGroup],
  unrelatedPreference: 'keep-me',
}

try {
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  reset()
  openPanel()
  assert.equal(page.data.dmxImportChannelCount, '', 'mode requires explicit selection')
  assert.deepEqual(page.data.dmxImportModes.map((mode) => mode.channelCount), multiModeFixture.channelModes)
  assert.equal(writes.length, 0, 'opening the import panel does not write')
  selectMode(multiModeFixture.channelModes[1])
  page.onDmxImportFixtureCountInput({ detail: { value: '3' } })
  selectAction('append')
  page.confirmDmxProductImport()
  page.confirmDmxProductImport()
  finishImportCloseAnimation()
  let saved = storage.get(DMX_PREFERENCES_KEY)
  assert.equal(writes.length, 1, 'duplicate confirm does not write twice')
  assert.equal(routes.length, 1)
  assert.equal(routes[0], '/pages/dmx-address/dmx-address?lightingCatalogImport=1', 'successful imports explicitly identify their legacy preferences on the new workspace entry')
  assert.deepEqual(saved.groups[0], originalGroup, 'append preserves every prior group field')
  assert.equal(saved.groups[1].fixtureModel, multiModeFixture.model)
  assert.equal(saved.groups[1].channelCount, String(multiModeFixture.channelModes[1]))
  assert.equal(saved.groups[1].fixtureCount, '3')
  assert.equal(saved.groups[1].targetUniverse, 'B', 'manual append follows the final group domain')
  assert.notEqual(saved.groups[1].id, saved.groups[0].id)
  assert.equal(saved.startAddressText, originalPreferences.startAddressText)
  assert.equal(saved.allocationMode, originalPreferences.allocationMode)
  assert.equal(saved.unrelatedPreference, originalPreferences.unrelatedPreference)
  for (let retry = 1; retry <= 2; retry++) {
    navigation.fail()
    assert.equal(retryDialog.title, '打开失败')
    assert.match(retryDialog.content, /已导入并保存/)
    retryDialog.success({ confirm: true })
    assert.equal(routes.length, retry + 1)
    assert.equal(routes.at(-1), routes[0])
    assert.equal(writes.length, 1, 'retrying navigation must not repeat the import')
    assert.equal(storage.get(DMX_PREFERENCES_KEY).groups.length, 2)
  }

  reset()
  openPanel()
  selectMode(multiModeFixture.channelModes[0])
  selectAction('append')
  page.confirmDmxProductImport()
  finishImportCloseAnimation()
  saved = storage.get(DMX_PREFERENCES_KEY)
  assert.equal(saved.groups.length, 3, 'same-model import appends again')
  assert.equal(new Set(saved.groups.map((group) => group.id)).size, 3, 'appended group ids remain unique')

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  openPanel()
  selectMode(multiModeFixture.channelModes[0])
  page.onDmxImportFixtureCountInput({ detail: { value: '4' } })
  selectAction('replace')
  page.confirmDmxProductImport()
  finishImportCloseAnimation()
  saved = storage.get(DMX_PREFERENCES_KEY)
  assert.equal(saved.groups.length, 1)
  assert.equal(saved.groups[0].fixtureCount, '4')
  assert.equal(saved.startAddressText, originalPreferences.startAddressText)
  assert.equal(saved.allocationMode, originalPreferences.allocationMode)
  assert.equal(saved.unrelatedPreference, originalPreferences.unrelatedPreference)

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  const beforeCancel = JSON.stringify(storage.get(DMX_PREFERENCES_KEY))
  openPanel()
  page.closeDmxProductImport()
  assert.equal(page.data.dmxImportClosing, true, 'cancel remains visible during its exit animation')
  finishImportCloseAnimation()
  assert.equal(writes.length, 0, 'cancel performs no write')
  assert.equal(JSON.stringify(storage.get(DMX_PREFERENCES_KEY)), beforeCancel)

  const singleModeProduct = { ...product, model: 'TEST-SINGLE-MODE', name: '单模式测试灯', channelModes: [8] }
  storage.set(DMX_PREFERENCES_KEY, { startAddressText: '1', allocationMode: 'auto' })
  reset(singleModeProduct)
  openPanel()
  assert.equal(page.data.dmxImportChannelCount, '')
  assert.equal(page.data.dmxImportModes.length, 1)
  assert.equal(page.data.dmxImportModes[0].channelCount, 8)
  selectMode(8)
  page.confirmDmxProductImport()
  finishImportCloseAnimation()
  assert.equal(writes.length, 1, 'single-mode fixture still requires an explicit tap')

  for (const invalidCount of ['', '0', '201', '1.5', '1e2', '-1']) {
    reset()
    openPanel()
    selectMode(multiModeFixture.channelModes[0])
    page.onDmxImportFixtureCountInput({ detail: { value: invalidCount } })
    selectAction('replace')
    page.confirmDmxProductImport()
    assert.equal(writes.length, 0, `invalid quantity ${invalidCount || '(empty)'} is rejected`)
    assert.equal(page.data.dmxImportVisible, true)
    assert.equal(page.data.dmxImportFixtureCount, invalidCount)
    assert.match(page.data.dmxImportError, /1–200/)
  }

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  openPanel()
  page.onDmxImportFixtureCountInput({ detail: { value: '2' } })
  selectAction('append')
  page.confirmDmxProductImport()
  assert.equal(writes.length, 0, 'missing mode is rejected')
  assert.match(page.data.dmxImportError, /选择一个有效的厂家通道模式/)

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  openPanel()
  selectMode(multiModeFixture.channelModes[0])
  selectAction('replace')
  storage.set(DMX_PREFERENCES_KEY, { ...originalPreferences, startAddressText: '26' })
  page.confirmDmxProductImport()
  assert.equal(writes.length, 0, 'stale panel cannot replace a changed draft')
  assert.equal(page.data.dmxImportVisible, true)
  assert.match(page.data.dmxImportError, /草稿在面板打开后已变化/)

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  openPanel()
  selectMode(multiModeFixture.channelModes[0])
  selectAction('replace')
  failRead = true
  page.confirmDmxProductImport()
  assert.equal(writes.length, 0, 'read failure blocks all writes')
  assert.equal(page.data.dmxImportVisible, true)
  assert.equal(page.data.dmxImportChannelCount, String(multiModeFixture.channelModes[0]))
  assert.equal(page.data.dmxImportAction, 'replace')
  assert.match(page.data.dmxImportError, /读取 DMX 设置失败/)

  reset()
  storage.set(DMX_PREFERENCES_KEY, JSON.parse(JSON.stringify(originalPreferences)))
  openPanel()
  selectMode(multiModeFixture.channelModes[0])
  page.onDmxImportFixtureCountInput({ detail: { value: '5' } })
  selectAction('append')
  failWrite = true
  page.confirmDmxProductImport()
  assert.equal(writes.length, 0)
  assert.equal(routes.length, 0)
  assert.equal(page.data.dmxImportVisible, true, 'write failure keeps the panel open')
  assert.equal(page.data.dmxImportChannelCount, String(multiModeFixture.channelModes[0]))
  assert.equal(page.data.dmxImportFixtureCount, '5')
  assert.equal(page.data.dmxImportAction, 'append')
  assert.match(page.data.dmxImportError, /保存失败/)

  const basePreferences = {
    startAddressText: '1',
    allocationMode: 'auto',
    groups: Array.from({ length: 20 }, (_, index) => ({
      name: `组${index + 1}`, channelCount: '1', fixtureCount: '1', targetUniverse: 'A',
    })),
  }
  const overGroupLimit = buildDmxProductImport({
    preferences: basePreferences,
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'append',
  })
  assert.equal(overGroupLimit.ok, false)
  assert.match(overGroupLimit.error, /最多保留 20 个/)
  const recoverByReplace = buildDmxProductImport({
    preferences: basePreferences,
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'replace',
  })
  assert.equal(recoverByReplace.ok, true, 'explicit replace can recover an over-limit draft')
  assert.equal(recoverByReplace.preferences.groups.length, 1)

  const tooManyFixtures = buildDmxProductImport({
    preferences: {
      startAddressText: '1',
      allocationMode: 'auto',
      groups: Array.from({ length: 3 }, (_, index) => ({
        name: `大组${index + 1}`, channelCount: '1', fixtureCount: '200', targetUniverse: 'A',
      })),
    },
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'append',
  })
  assert.equal(tooManyFixtures.ok, false)
  assert.match(tooManyFixtures.error, /最多支持 500 台/)

  const noSpace = buildDmxProductImport({
    preferences: {
      startAddressText: '1',
      allocationMode: 'manual',
      groups: [{ name: '满域', channelCount: '512', fixtureCount: '1', targetUniverse: 'A' }],
    },
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'append',
  })
  assert.equal(noSpace.ok, true, 'A full A domain must append into the next domain')
  assert.deepEqual(noSpace.result.fixtures.map((fixture) => fixture.addressText), ['A001', 'B001'])
  assert.equal(noSpace.preferences.groups.at(-1).targetUniverse, 'A',
    'The imported group keeps its selected starting domain when its fixture spills forward')

  const pastG = buildDmxProductImport({
    preferences: {
      startAddressText: '1',
      allocationMode: 'manual',
      groups: [{ name: '满 G 域', channelCount: '512', fixtureCount: '1', targetUniverse: 'G' }],
    },
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'append',
  })
  assert.equal(pastG.ok, false, 'A manual import past the final G slot must still be rejected')
  assert.match(pastG.error, /G512/)

  const appendToG = buildDmxProductImport({
    preferences: {
      startAddressText: '1',
      allocationMode: 'manual',
      groups: [{ name: '已有 G 域', channelCount: '1', fixtureCount: '1', targetUniverse: 'G' }],
    },
    product,
    channelCountText: String(multiModeFixture.channelModes[0]),
    fixtureCountText: '1',
    action: 'append',
  })
  assert.equal(appendToG.ok, true, 'A manual product import after a G-domain group remains valid')
  assert.equal(appendToG.preferences.groups.at(-1).targetUniverse, 'G',
    'Appending a product in manual mode must keep the last supported target domain')

  console.log('dmx-product-import-test: ok')
} finally {
  delete require.cache[detailPath]
  global.setTimeout = originalSetTimeout
  global.clearTimeout = originalClearTimeout
  if (previousPage === undefined) delete global.Page
  else global.Page = previousPage
  if (previousWx === undefined) delete global.wx
  else global.wx = previousWx
}
