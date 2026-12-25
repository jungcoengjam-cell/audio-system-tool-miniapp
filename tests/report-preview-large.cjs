'use strict'

const assert = require('node:assert/strict')
const { createRuntime } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')
const { makePage } = require('./project-wiring-d1-behavior-regression.cjs')

function watchFiles() {
  const pending = []
  wx.getFileSystemManager = () => ({ access(request) { pending.push(request) } })
  return pending
}

async function checkLayout() {
  const runtime = createRuntime()
  runtime.seed()
  const page = runtime.make()
  const pending = watchFiles()
  try {
    assert.equal(runtime.exports.length, 0)
    runtime.place(page)
    assert.equal(runtime.exports.length, 0)
    page.generateLayoutImage()
    const image = page.data.layoutImagePath
    const original = runtime.exports[0]
    assert.deepEqual(page.data.layoutImageSizes, [{ width: original.destWidth, height: original.destHeight }])
    assert.equal(page._exportSnapshot, null)
    assert.deepEqual(page._exportPages, [])
    page.closePreview()
    assert(page.data.previewClosing && page.data.previewVisible)
    assert.equal(page.data.layoutImagePath, image)
    await new Promise(resolve => setTimeout(resolve, 350))
    assert(!page.data.previewVisible)
    assert.equal(page._canvasNode, runtime.mainCanvas)
    page.generateLayoutImage()
    page.generateLayoutImage()
    assert.equal(pending.length, 1)
    assert.equal(pending[0].path, image)
    pending.shift().success()
    assert(page.data.previewVisible)
    assert.equal(page._canvasNode, null)
    assert.equal(runtime.exports.length, 1)
    assert.equal(runtime.stats.loading, 1)
    page.closePreview()
    page.generateLayoutImage()
    pending.shift().fail()
    assert.equal(runtime.exports.length, 2)
    assert.notEqual(page.data.layoutImagePath, image)
    assert(page.data.previewVisible && !page.data.previewClosing)
    page.closePreview()
    await new Promise(resolve => setTimeout(resolve, 350))
    runtime.place(page, 1)
    assert.equal(runtime.exports.length, 2)
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 3)
    page.closePreview()
    await new Promise(resolve => setTimeout(resolve, 350))
    page.setData({ placementVisible: true })
    assert(page.toggleSelectedFixtureMark(page._fixtures[0].stableId))
    page.setData({ placementVisible: false })
    assert.equal(runtime.exports.length, 3)
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 4)
    wx.getAppBaseInfo = () => ({ theme: 'dark' })
    page.generateLayoutImage()
    assert.equal(runtime.exports.length, 5)
    page.generateLayoutImage()
    page.onHide()
    pending.shift().success()
    assert(!page.data.previewVisible)
    assert.equal(runtime.exports.length, 5)
  } finally { runtime.dispose() }
}

function checkWiring() {
  const { page, canvas, clock } = makePage(25)
  const pending = watchFiles()
  try {
    assert.equal(canvas.exports, 0)
    page.generateExport('lines')
    const images = page.data.reportImages
    assert(images.length > 1)
    assert(images.every(item => item.width > 0 && item.height > 0))
    page.nextReportPage()
    page.closeReportPreview()
    assert.equal(page.data.workspaceOverlayPhases.report, 'closing')
    assert.equal(page.data.reportImagePath, images[1].path)
    clock.advanceBy(240)
    assert(!page.data.reportPreviewVisible)
    page.generateExport('lines')
    page.generateExport('lines')
    assert.deepEqual(pending.map(item => item.path), images.map(item => item.path))
    pending.splice(0).reverse().forEach(item => item.success())
    assert.equal(canvas.exports, images.length)
    assert.equal(page.data.reportImagePath, images[0].path)
    assert(page.data.reportPreviewVisible)
    page.closeReportPreview()
    clock.advanceBy(240)
    page.generateExport('lines')
    const checks = pending.splice(0)
    checks[0].success()
    assert(!page.data.reportPreviewVisible, 'every page must be checked before reuse')
    checks.slice(1).forEach(item => item.fail())
    assert.equal(canvas.exports, images.length * 2)
    assert.notEqual(page.data.reportImagePath, images[0].path)
    page.closeReportPreview()
    clock.advanceBy(240)
    page.generateExport('lines')
    page.onHide()
    pending.splice(0).forEach(item => item.success())
    assert(!page.data.reportPreviewVisible)
  } finally { page.onUnload() }
}

checkLayout().then(() => {
  checkWiring()
  console.log('Large report previews passed: deferred export, dimensions, cache, regeneration, lifecycle and stage restore')
}).catch(error => {
  console.error(error)
  process.exitCode = 1
})
