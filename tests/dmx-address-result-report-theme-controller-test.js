'use strict'

const assert = require('node:assert/strict')
const { createRuntime } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')
const { DARK_RESULT_COLORS, getResultImageTheme } = require('../pages/result-image-theme')

function testThemeGetter() {
  assert.equal(getResultImageTheme(), 'light', 'missing wx falls back to light')
  assert.deepEqual(DARK_RESULT_COLORS, {
    '#f5f5f7': '#111214', '#ffffff': '#1c1d20', '#e5e5ea': '#3b3e42',
    '#eaf7f5': '#18332f', '#c5e5de': '#2c6257', '#eef6ff': '#1b2d3e',
    '#d6e5f4': '#38536d', '#1d1d1f': '#f2f3f5', '#6e6e73': '#c4c7cc',
    '#087f70': '#5bd0b9', '#fff4e5': '#382817', '#8a5700': '#ffd08a',
    '#f0d4ad': '#70512d',
  }, 'shared limiter/gain palette retains all original dark color values')
  const receiverChecks = []
  const receiverApi = {
    getAppBaseInfo() {
      receiverChecks.push(this === receiverApi)
      return { theme: 'auto' }
    },
    getSystemInfoSync() {
      receiverChecks.push(this === receiverApi)
      return { theme: 'dark' }
    },
  }
  assert.equal(getResultImageTheme(receiverApi), 'dark')
  assert.deepEqual(receiverChecks, [true, true], 'theme getters retain the wx receiver')
  assert.equal(getResultImageTheme({
    getAppBaseInfo: () => ({ theme: 'dark' }),
    getSystemInfoSync: () => ({ theme: 'light' }),
  }), 'dark')
  assert.equal(getResultImageTheme({
    getAppBaseInfo: () => ({ theme: 'auto' }),
    getSystemInfoSync: () => ({ theme: 'dark' }),
  }), 'dark')
  assert.equal(getResultImageTheme({
    getAppBaseInfo: () => { throw new Error('unavailable') },
    getSystemInfoSync: () => ({ theme: 'light' }),
  }), 'light')
  assert.equal(getResultImageTheme({
    getAppBaseInfo: () => ({ theme: 'auto' }),
    getSystemInfoSync: () => { throw new Error('unavailable') },
  }), 'light')
  assert.equal(getResultImageTheme({}), 'light')
  assert.equal(getResultImageTheme({
    getAppBaseInfo: () => ({ theme: 'auto' }),
    getSystemInfoSync: () => ({ theme: 'auto' }),
  }), 'light')

}

function createThemedRuntime(options) {
  const runtime = createRuntime(options)
  let theme = 'light'
  global.wx.getAppBaseInfo = () => ({ theme })
  global.wx.getSystemInfoSync = () => ({ theme, windowWidth: 390, windowHeight: 844, pixelRatio: 2 })
  runtime.seed([{
    name: '测试灯组', fixtureSource: 'library', fixtureModel: 'TL-SK3101',
    channelCount: '2', libraryChannelCount: '2', fixtureCount: '4', targetUniverse: 'A',
  }])
  return { ...runtime, setTheme(value) { theme = value } }
}
function testCurrentEntryAndThemeCache() {
  const runtime = createThemedRuntime()
  try {
    const address = runtime.make('main')
    assert.equal(typeof address.generateResultReportImage, 'undefined', 'retired address canvas must not be exposed')
    address.onOpenCombinedExport()
    const route = runtime.navigation.at(-1).url
    const url = new URL(route, 'https://tunebuddy.invalid')
    assert.equal(url.pathname, '/pages/dmx-layout/dmx-layout')
    assert.equal(url.searchParams.get('lightingContextId'), address._contextId)
    assert.equal(url.searchParams.get('openExport'), '1')
    const page = runtime.make('portrait', { lightingContextId: address._contextId })
    global.wx.getFileSystemManager = () => ({ access({ success }) { success() } })
    page.generateLayoutImage()
    assert.equal(page.data.previewVisible, true)
    assert.deepEqual(page.data.layoutImagePaths, ['qa-export-1.png'])
    const lightCalls = runtime.stats.drawCalls.filter(call => call.canvas === 'export')
    assert(lightCalls.some(call => call.method === 'fillRect' && call.fillStyle === '#ffffff'), 'light export background')
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 1, 'same theme and content should reuse the image')
    runtime.setTheme('dark')
    const drawCount = runtime.stats.drawCalls.length
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 2, 'a theme change must regenerate')
    assert.equal(page._layoutImageTheme, 'dark')
    const darkCalls = runtime.stats.drawCalls.slice(drawCount).filter(call => call.canvas === 'export')
    assert(darkCalls.some(call => call.method === 'fillRect' && call.fillStyle === '#000000'), 'dark export background')
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 2, 'matching dark image should be reused')
    global.wx.getFileSystemManager = () => ({ access({ fail }) { fail() } })
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 3, 'missing cached image must be rebuilt')
    global.wx.getFileSystemManager = () => ({ access({ success }) { success() } })
    const latest = runtime.workspace.readLightingWorkspace(page._contextId)
    assert.equal(latest.ok, true)
    const next = structuredClone(latest.scheme)
    next.preferences.groups[0].channelCount = '5'
    next.preferences.groups[0].libraryChannelCount = '5'
    const saved = runtime.workspace.saveLightingScheme(latest.contextId, next, latest.revision)
    assert.equal(saved.ok, true, saved.error)
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 4, 'changed address content must invalidate the cached image')
    assert.deepEqual(page._fixtures.slice(0, 2).map(fixture => fixture.addressText), ['A001', 'A006'])
    let preview
    global.wx.previewImage = options => { preview = options }
    page.previewImage()
    assert.equal(preview.current, page.data.layoutImagePath)
    assert.deepEqual(preview.urls, page.data.layoutImagePaths)
    const image = page.data.layoutImagePath
    page.onHide()
    page.onShow()
    assert.equal(page.data.previewVisible, true, 'native preview return must preserve the sheet')
    assert.equal(page.data.layoutImagePath, image)
  } finally { runtime.dispose() }
}
function testCanceledAndLateExports() {
  for (const interruption of ['cancel', 'hide', 'theme']) {
    const runtime = createThemedRuntime({ deferExports: true })
    try {
      const page = runtime.make('portrait')
      page.generateLayoutImage()
      assert.equal(page.data.isGeneratingImage, true)
      assert.equal(runtime.exports.length, 1)
      const pending = runtime.exports[0]
      if (interruption === 'cancel') page.cancelExportGeneration()
      if (interruption === 'hide') page.onHide()
      if (interruption === 'theme') runtime.setTheme('dark')
      pending.success({ tempFilePath: 'late-light.png' })
      assert.equal(page.data.isGeneratingImage, false, interruption)
      assert.deepEqual(page.data.layoutImagePaths, [], interruption + ': stale export was published')
      assert.equal(page.data.previewVisible, false, interruption)
      runtime.state.deferExports = false
      if (interruption === 'hide') page.onShow()
      page.generateLayoutImage()
      assert.equal(page.data.previewVisible, true, interruption + ': retry must succeed')
    } finally { runtime.dispose() }
  }
}
function testExportFailures() {
  for (const failure of ['canvas', 'native']) {
    const runtime = createThemedRuntime({ deferExports: true })
    try {
      const page = runtime.make('portrait')
      if (failure === 'canvas') runtime.state.selectorFields['#dmxLayoutExportCanvas'] = { node: null }
      page.generateLayoutImage()
      if (failure === 'native') {
        assert.equal(runtime.exports.length, 1)
        runtime.exports[0].fail({ errMsg: 'export failed' })
      }
      assert.equal(page.data.isGeneratingImage, false)
      assert.equal(page.data.previewVisible, false)
      assert.deepEqual(page.data.layoutImagePaths, [])
      assert(runtime.toasts.length > 0, failure + ': failure must be reported')
      delete runtime.state.selectorFields['#dmxLayoutExportCanvas']
      runtime.state.deferExports = false
      page.generateLayoutImage()
      assert.equal(page.data.previewVisible, true, failure + ': retry must succeed')
    } finally { runtime.dispose() }
  }
}
testThemeGetter()
testCurrentEntryAndThemeCache()
testCanceledAndLateExports()
testExportFailures()
console.log('DMX layout export theme, cache and lifecycle checks passed')
