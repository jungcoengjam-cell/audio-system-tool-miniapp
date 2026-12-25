'use strict'

const assert = require('node:assert/strict')
const { createDelayedEnvironment } = require('./p2-safety-remediation/minimal/delayed-environment.cjs')

for (const route of ['audio-wiring/index', 'camera/camera', 'led-screen/led-screen']) {
  const env = createDelayedEnvironment()
  const { wx, effects, pending, flushNextTicks: flush } = env
  const led = route.startsWith('led-screen')
  const wiring = route.startsWith('audio-wiring')
  const path = led ? 'reportImagePath' : 'resultReportImagePath'
  const visible = led ? 'reportPreviewVisible' : 'resultReportPreviewVisible'
  const busy = led ? 'isGeneratingReport' : 'isGeneratingResultReport'
  const canvas = led ? 'reportCanvas' : 'resultReportCanvas'
  let theme = 'light'
  const access = []
  const vibration = []
  wx.getAppBaseInfo = () => ({ theme })
  wx.getSystemInfoSync = () => ({ theme })
  wx.getImageInfo = ({ src, success }) => success({ path: src, width: 384, height: 384 })
  wx.getFileSystemManager = () => ({ access: request => access.push(request), accessSync() {} })
  wx.vibrateShort = ({ type }) => vibration.push(type)
  const page = env.loadPage('pages/' + route + '.js')
  global.getCurrentPages = () => [page]
  page.onLoad()
  flush()
  page.onShow()
  flush()
  const changeTheme = () => {
    theme = theme === 'light' ? 'dark' : 'light'
    page._themeChangeHandler?.({ theme })
    flush()
  }
  const click = () => {
    page[led ? 'openSharePreview' : 'generateResultReportImage']({ type: 'tap' })
    page.hideResultActions()
    flush()
  }
  const close = () => {
    page[led ? 'closeReportPreview' : 'closeResultReportPreview'](true)
    flush()
    assert(!page.data[visible])
  }
  const prepare = () => {
    page.hideResultActions()
    page.toggleResultActions()
    assert.equal(pending.draws.length, 0, 'do not measure during the tap')
    if (pending.canvases[0]?.canvas) {
      assert(!page.data.resultActionsVisible)
      pending.canvases.shift().complete({ tempFilePath: 'wxfile://frame.png' })
    }
    assert(page.data.resultActionsVisible)
    assert.equal(pending.draws.length, 0, 'show the rail before drawing')
    flush()
    assert(!page.data[busy] && !page.data[visible])
  }
  const exportImage = () => {
    assert.equal(pending.draws.length, 1, route + ' draws the report once')
    env.finishDraw(0)
    assert.equal(pending.canvases.length, 1)
    const options = pending.canvases[0]
    assert.equal(options.fileType, 'png')
    assert.equal(options.width, page.data[canvas + 'Width'])
    assert.equal(options.height, page.data[canvas + 'Height'])
    return [options.width, options.height, options.destWidth, options.destHeight, options.quality]
  }
  const complete = name => {
    env.finishCanvas(0, 'wxfile://' + name + '.png')
    flush()
  }
  assert.equal(pending.draws.length + pending.canvases.length, 0, 'page load does not create a report')
  if (!led) page.setResultCanvas({ name: 'native result canvas' })
  prepare()
  const dimensions = exportImage()
  complete('ready')
  assert.equal(page.data[path], 'wxfile://ready.png')
  assert(!page.data[visible])
  assert.deepEqual([...effects.loading, ...effects.toasts, ...vibration], [])
  click()
  assert(page.data[visible])
  assert.equal(access.length + pending.draws.length, 0, 'fresh image opens without another request')
  close()
  prepare()
  assert.equal(access[0].path, 'wxfile://ready.png')
  access.shift().success()
  click()
  assert(page.data[visible])
  assert.equal(access.length + pending.draws.length, 0)
  close()
  prepare()
  click()
  page.setData({ projectDialogVisible: true })
  access.shift().success()
  flush()
  assert(page.data.projectDialogVisible && !page.data[visible], 'a late preview cannot cover the project dialog')
  page.setData({ projectDialogVisible: false })
  prepare()
  click()
  assert(!page.data[visible])
  access.shift().fail()
  flush()
  assert.deepEqual(exportImage(), dimensions)
  complete('replacement')
  assert(page.data[visible])
  assert.equal(page.data[path], 'wxfile://replacement.png')
  close()
  changeTheme()
  prepare()
  click()
  assert.deepEqual(exportImage(), dimensions)
  complete('joined')
  assert(page.data[visible] && page.data[path] === 'wxfile://joined.png')
  assert.deepEqual(effects.loading, [], 'joining an export must not put a modal over the page')
  close()
  changeTheme()
  prepare()
  exportImage()
  changeTheme()
  complete('stale-theme')
  assert.notEqual(page.data[path], 'wxfile://stale-theme.png')
  prepare()
  exportImage()
  page.onHide()
  page.onShow()
  flush()
  complete('hidden')
  assert(!page.data[visible] && page.data[path] !== 'wxfile://hidden.png')
  prepare()
  exportImage()
  env.finishCanvas(0, '', new Error('export failed'))
  flush()
  assert.deepEqual(effects.toasts, [], 'silent export failure is not a user action')
  assert(!page.data[busy])
  click()
  assert.deepEqual(exportImage(), dimensions, 'direct retry preserves original export dimensions')
  complete('retry')
  assert(page.data[visible] && page.data[path] === 'wxfile://retry.png')
  close()
  changeTheme()
  prepare()
  exportImage()
  if (wiring) {
    page.selectViewMode({ currentTarget: { dataset: { mode: page.data.viewMode === 'wiring' ? 'connectors' : 'wiring' } } })
  } else {
    const field = led ? 'wallWidthText' : 'groundWidthText'
    page.onFieldInput({ currentTarget: { dataset: { field } }, detail: { value: '7.5' } })
    page.onFieldBlur()
  }
  flush()
  complete('old-input')
  assert(!page.data[visible] && page.data[path] !== 'wxfile://old-input.png')
  assert.equal(pending.draws.length, 0, 'input changes do not start another export')
  page.hideResultActions()
  page.onUnload()
  console.log('PASS', route, 'toolbar preparation, cache, join, retry and cancellation')
}
