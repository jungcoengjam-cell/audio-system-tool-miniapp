'use strict'

const assert = require('node:assert/strict')
const { createEnvironment } = require('./p2-safety/harness.cjs')

function exercise(name, native) {
  const { wx, loadPage, storage } = createEnvironment()
  storage.set('audioTool.limiter.preferences', {
    amplifierModel: 'TC-2350B', speakerModel: 'TS-803C', count: 1,
    wiring: 'parallel', mode: 'stereo', sensitivityVoltage: 1, highPassFrequency: 80,
  })
  storage.set('audioTool.gainStructure.preferences', {
    amplifierModel: 'TC-X2200B', stageValue: 1, mode: 'stereo', loadImpedance: null, targetPeakDbfs: -6,
  })
  storage.set('audioTool.spl.preferences', {
    speakerModel: 'TS-803C', distanceText: '4', speakerCount: 1, summationMode: 'distributed',
  })
  const timers = new Set()
  global.setTimeout = (fn, ms) => {
    const timer = { fn, ms }
    timers.add(timer)
    return timer
  }
  global.clearTimeout = timer => timers.delete(timer)
  let theme = 'light'
  const feedback = []
  wx.getAppBaseInfo = () => ({ theme })
  wx.vibrateShort = ({ type }) => feedback.push(type)
  wx.showToast = ({ title }) => feedback.push(title)
  const canvas = []
  const exports = []
  const access = []
  wx.canIUse = feature => native && feature === 'page-container'
  wx.getFileSystemManager = () => ({ access: request => access.push(request) })
  wx.createCanvasContext = id => {
    canvas.push(id)
    return new Proxy({
      measureText: value => ({ width: String(value).length * 12 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      draw: (_, done) => done(),
    }, { get: (target, key) => target[key] ?? (() => {}) })
  }
  wx.canvasToTempFilePath = request => exports.push(request)
  wx.showLoading = () => assert.fail('the close control must remain accessible')
  wx.previewImage = ({ current }) => assert.equal(current, 'wxfile://preview.png')
  const page = loadPage('pages/' + name + '/' + name + '.js')
  global.getCurrentPages = () => [page]
  page.onLoad()
  page.onShow()
  const cable = name === 'cable'
  const visible = cable ? 'resultReportPreviewVisible' : 'shareSheetVisible'
  const duration = cable || name === 'spl' ? 320 : 180
  const advance = () => {
    const timer = [...timers].find(item => item.ms === duration)
    assert(timer, name + ' slide timer')
    timers.delete(timer)
    timer.fn()
  }
  const ticks = []
  wx.nextTick = callback => ticks.push(callback)
  const prepare = () => {
    if (page.data.resultActionsVisible) page.hideResultActions()
    const prior = canvas.length
    page.toggleResultActions()
    assert(page.data.resultActionsVisible)
    assert.equal(canvas.length, prior, 'toolbar must render before measurement')
    ticks.shift()()
    assert(!page.data[visible] && !page.data.isGeneratingResultReport && !page.data.isCheckingResultReportCache)
  }
  const open = () => {
    page[cable ? 'generateResultReportImage' : 'openSharePreview']({ type: 'tap' })
    assert.equal(page.data[visible], true, name + ' opens immediately')
    page.hideResultActions()
  }
  const close = () => {
    page[cable ? 'closeResultReportPreview' : 'closeSharePreview']()
    assert.equal(page.data[visible], true, 'keep content until exit finishes')
  }
  const leave = () => {
    if (native) page.onPageContainerAfterLeave()
    else advance()
    assert.equal(page.data[visible], false)
  }
  assert.equal(canvas.length, 0, 'the page never prepares on load')
  prepare()
  const first = exports.shift()
  assert(first && first.fileType === 'png' && first.quality === 1)
  first.success({ tempFilePath: 'wxfile://preview.png' })
  assert.deepEqual(feedback, [], 'preparing must be silent')
  assert(!page.data[visible])
  const height = page.data.resultReportCanvasHeight
  const firstPatches = []
  const setData = page.setData
  page.setData = function (patch, done) {
    if (patch[visible] && !page.data[visible]) firstPatches.push(patch)
    setData.call(this, patch, done)
  }
  open()
  assert.equal(firstPatches[0].resultReportPreviewVisible, true, 'first visible frame contains the ready image')
  if (cable) assert.equal(firstPatches[0].cablePreviewState, '')
  assert.equal(page.data.resultReportImagePath, 'wxfile://preview.png')
  assert.equal(access.length + exports.length, 0, 'no repeat work when ready')
  page.previewResultReportImage()
  assert(page._nativeImagePreview)
  page.onHide()
  page.onShow()
  assert.equal(page.data[visible], true)
  assert.equal(page.data.resultReportImagePath, 'wxfile://preview.png')
  close()
  assert.equal(page.data.resultReportPreviewVisible, true)
  assert.equal(page.data.resultReportCanvasHeight, height)
  leave()
  const measured = canvas.length
  prepare()
  assert.equal(access.length, 1, 'check a saved file before opening')
  access.shift().success()
  open()
  assert.equal(canvas.length, measured)
  assert.equal(access.length, 0)
  assert.equal(page.data.resultReportPreviewVisible, true)
  close()
  leave()
  prepare()
  const stale = access.shift()
  open()
  assert(page.data.isGeneratingResultReport)
  close()
  leave()
  prepare()
  stale.success()
  assert(!page.data[visible])
  open()
  access.shift().fail()
  assert.equal(page.data[visible], true, 'missing cache regenerates in the same sheet')
  assert.equal(exports.length, 1)
  close()
  exports.shift().success({ tempFilePath: 'wxfile://stale.png' })
  assert.equal(page.data.isGeneratingResultReport, true, 'late export cannot replace the exiting view')
  leave()
  theme = 'dark'
  prepare()
  open()
  assert.equal(exports.length, 1, 'a fast tap joins the existing export')
  const joined = exports.shift()
  assert.equal(joined.destWidth, first.destWidth)
  assert.equal(joined.destHeight, first.destHeight)
  joined.fail()
  assert.equal(page.data.isGeneratingResultReport, false)
  page[cable ? 'generateResultReportImage' : 'retryResultReport']({ type: 'tap' })
  exports.shift().success({ tempFilePath: 'wxfile://dark.png' })
  close()
  leave()
  theme = 'light'
  feedback.length = 0
  prepare()
  exports.shift().fail()
  assert.deepEqual(feedback, [], 'background failure stays silent')
  open()
  assert.equal(exports.length, 1, 'direct opening retries immediately without a slide timer')
  exports.shift().success({ tempFilePath: 'wxfile://preview.png' })
  close()
  leave()
  theme = 'dark'
  prepare()
  const replaced = exports.shift()
  page._inputRevision++
  replaced.success({ tempFilePath: 'wxfile://old-input.png' })
  assert.notEqual(page.data.resultReportImagePath, 'wxfile://old-input.png')
  prepare()
  const hidden = exports.shift()
  page.onHide()
  page.onShow()
  hidden.success({ tempFilePath: 'wxfile://hidden.png' })
  assert.notEqual(page.data.resultReportImagePath, 'wxfile://hidden.png')
  assert(!page.data[visible])
  if (native) {
    prepare()
    open()
    const interrupted = exports.shift()
    page.onPageContainerBeforeLeave()
    page.onPageContainerAfterLeave()
    interrupted.success({ tempFilePath: 'wxfile://back.png' })
    assert(!page.data[visible] && !page.data.isGeneratingResultReport)
    assert.notEqual(page.data.resultReportImagePath, 'wxfile://back.png')
  }
  prepare()
  const inFlight = exports.shift()
  page.hideResultActions()
  prepare()
  assert.equal(exports.length, 0, 'showing the rail a second time joins its active generation')
  feedback.length = 0
  open()
  inFlight.success({ tempFilePath: 'wxfile://joined.png' })
  assert.equal(page.data.resultReportImagePath, 'wxfile://joined.png')
  assert.equal(page.data.resultReportPreviewVisible, true)
  assert.deepEqual(feedback, ['light'], 'only the explicit tap vibrates')
  close()
  leave()
  theme = 'light'
  page.toggleResultActions()
  open()
  ticks.shift()()
  assert.equal(exports.length, 1)
  const cold = firstPatches.at(-1)
  assert(cable ? cold.cablePreviewState === 'loading' : cold.isGeneratingResultReport,
    'a tap before the next tick starts in loading state without flashing the error branch')
  close()
  leave()
  exports.shift().success({ tempFilePath: 'wxfile://late.png' })
  delete wx.nextTick
  page.toggleResultActions()
  const deferred = [...timers].find(timer => timer.ms == null)
  assert(deferred)
  deferred.fn()
  page.hideResultActions()
  page.data.projectSheetVisible = true
  exports.shift().success({ tempFilePath: 'wxfile://during-save.png' })
  assert(!page.data[visible] && !page.data.isGeneratingResultReport && page.data.projectSheetVisible)
  page.data.projectSheetVisible = false
  theme = 'dark'
  open()
  assert.equal(exports.length, 1, 'the other theme cannot use a ready image')
  exports.shift().success({ tempFilePath: 'wxfile://fresh-dark.png' })
  assert.equal(page.data.resultReportImagePath, 'wxfile://fresh-dark.png')
  close()
  leave()
  console.log('PASS', name, native ? 'native' : 'CSS')
}

const { setTimeout, clearTimeout } = global
try {
  for (const name of ['limiter', 'gain-structure', 'spl', 'cable']) {
    if (name === 'limiter' || name === 'gain-structure') exercise(name, true)
    exercise(name, false)
  }
} finally {
  Object.assign(global, { setTimeout, clearTimeout })
}
