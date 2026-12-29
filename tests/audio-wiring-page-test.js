const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { performance } = require('node:perf_hooks')

let pageDefinition = null
global.Page = (definition) => { pageDefinition = definition }

function imageInfoForPath(value) {
  const sizes = {
    'xlr-male-rear.png': [290, 512],
    'xlr-female-rear.png': [244, 512],
    'stereo35-rear.png': [141, 512],
    'trs635-rear.png': [119, 512],
    'ts-solder-open.png': [141, 512],
    'rca-rear.png': [512, 972],
    'terminal.png': [256, 256],
    'xlr-female-v1.png': [128, 128],
  }
  const name = String(value || '').split(/[\\/]/).at(-1)
  const [width, height] = sizes[name] || [384, 384]
  return { width, height }
}

function assertCanvasPhotoRotationScopes(calls, label, expectedRotations) {
  const stack = []
  const angles = []
  let translationCalls = 0
  let rotatedImageDraws = 0
  calls.forEach((call) => {
    if (call[0] === 'save') stack.push({ stage: 0, rotated: false })
    else if (call[0] === 'translate') {
      assert(stack.length > 0, `${label}: translate must be forwarded inside a saved Canvas state`)
      assert(call.slice(1).length >= 2 && call.slice(1).every(Number.isFinite),
        `${label}: translate must carry real finite Canvas coordinates`)
      assert.strictEqual(stack.at(-1).stage, 0, `${label}: each photo save must be followed by one translation`)
      stack.at(-1).stage = 1
      translationCalls += 1
    } else if (call[0] === 'rotate') {
      assert(stack.length > 0, `${label}: rotate must be forwarded inside a saved Canvas state`)
      assert(Number.isFinite(call[1]), `${label}: rotate must carry a finite angle`)
      assert.strictEqual(stack.at(-1).stage, 1, `${label}: rotation must immediately follow its translation`)
      stack.at(-1).stage = 2
      stack.at(-1).rotated = true
      angles.push(call[1])
    } else if (call[0] === 'drawImage' && stack.at(-1)?.rotated) {
      assert.strictEqual(stack.at(-1).stage, 2, `${label}: photo draw must immediately follow rotate`)
      stack.at(-1).stage = 3
      rotatedImageDraws += 1
    } else if (call[0] === 'restore') {
      const scope = stack.pop()
      assert(scope, `${label}: restore must not underflow Canvas state`)
      if (scope.rotated) assert.strictEqual(scope.stage, 3,
        `${label}: each photo follows save → translate → rotate → drawImage → restore`)
    }
  })
  assert.strictEqual(stack.length, 0, `${label}: save and restore calls are balanced`)
  assert.strictEqual(translationCalls, expectedRotations,
    `${label}: each rotated physical photo gets exactly one Canvas translation`)
  assert.strictEqual(angles.length, expectedRotations,
    `${label}: mock records each real photo rotation instead of silently accepting a no-op`)
  assert.strictEqual(rotatedImageDraws, expectedRotations,
    `${label}: each rotated physical photo reaches exactly one drawImage call`)
  angles.forEach((angle) => {
    assert.strictEqual(angle, Math.PI,
      `${label}: connector orientation passes Math.PI radians without mirroring`)
  })
}

function createRuntime(options = {}) {
  const runtime = {
    toasts: [], clipboard: [], saves: [], shares: [], previews: [], reportExports: [], reportTexts: [], reportLineWidths: [],
    reportDrawCallbacks: [], reportContextIds: [], removedThemeHandlers: [], pendingClipboardCallbacks: [],
    setDataPatches: [],
    screenQueries: 0, screenDraws: 0, screenTexts: [], transforms: [], screenCanvasCalls: [], scaleCalls: 0,
    reportCanvasCalls: [],
    screenPhotoDraws: 0, reportPhotoDraws: 0, imageInfoReads: [],
    screenNodeCreations: 0, deferNextScreenQuery: false, pendingScreenQueries: [], vibrations: 0,
    deferScreenImageLoad: Boolean(options.deferScreenImageLoad), pendingScreenImages: [],
    deferImageInfo: Boolean(options.deferImageInfo), pendingImageInfoCallbacks: [],
    deferNextPreviewQuery: false, pendingPreviewQueries: [], previewQueryCalls: 0,
    deferNextSetDataCallback: false, pendingSetDataCallbacks: [],
    measuredWidth: 319, throwNextScreenContext: false, throwNextImageSrc: false, page: null, canvasAttached: false,
    actionSheets: [], modals: [], navigations: [],
    storage: new Map(Object.entries(options.storage || {})), storageWrites: [],
    failStorageRead: Boolean(options.failStorageRead), failStorageWrite: Boolean(options.failStorageWrite),
    beforeStorageRead: options.beforeStorageRead || null,
    storageApiAvailable: options.storageApiAvailable !== false,
    previewMeasurements: options.previewMeasurements || null,
  }

  function createScreenContext() {
    const context = {
      font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
      textAlign: 'left', textBaseline: 'alphabetic',
      beginPath() {},
      save() { runtime.screenCanvasCalls.push(['save']) },
      restore() { runtime.screenCanvasCalls.push(['restore']) },
      translate(...args) { runtime.screenCanvasCalls.push(['translate', ...args]) },
      rotate(...args) { runtime.screenCanvasCalls.push(['rotate', ...args]) },
      rect(...args) { runtime.screenClips = (runtime.screenClips || []).concat([['rect', ...args]]) },
      clip() { runtime.screenClips = (runtime.screenClips || []).concat([['clip']]) },
      moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {},
      fill() {}, stroke() {}, arc() {},
      fillRect(...args) { runtime.screenDraws += 1; runtime.lastScreenFillRect = args },
      drawImage(...args) {
        runtime.screenCanvasCalls.push(['drawImage', ...args])
        runtime.screenPhotoDraws += 1
        runtime.screenImages = (runtime.screenImages || []).concat([args])
      },
      fillText(value, x, y) { runtime.screenTexts.push({ value, x, y, font: this.font }) },
      setTransform(...args) { runtime.transforms.push(args) },
      scale() { runtime.scaleCalls += 1 },
      setLineCap() {},
    }
    return context
  }

  function createScreenNode() {
    runtime.screenNodeCreations += 1
    const context = createScreenContext()
    return {
      id: runtime.screenNodeCreations,
      width: 0,
      height: 0,
      getContext(kind) {
        assert.strictEqual(kind, '2d')
        if (runtime.throwNextScreenContext) {
          runtime.throwNextScreenContext = false
          throw new Error('simulated 2D context failure')
        }
        return context
      },
      createImage() {
        const image = { onload: null, onerror: null, _src: '' }
        Object.defineProperty(image, 'src', {
          get() { return this._src },
          set(value) {
            if (runtime.throwNextImageSrc) {
              runtime.throwNextImageSrc = false
              throw new Error('simulated image src setter failure')
            }
            this._src = value
            if (runtime.deferScreenImageLoad) runtime.pendingScreenImages.push(this)
            else if (this.onload) this.onload()
          },
        })
        return image
      },
    }
  }

  runtime.attachScreenCanvas = () => {
    runtime.canvasAttached = true
    runtime.screenCanvasNode = createScreenNode()
  }
  runtime.detachScreenCanvas = () => { runtime.canvasAttached = false }
  runtime.snapshotScreenQuery = () => ({
    node: runtime.canvasAttached ? runtime.screenCanvasNode : null,
    width: runtime.canvasAttached && runtime.page ? runtime.measuredWidth : 0,
    height: runtime.canvasAttached && runtime.page ? runtime.page.data.diagramCanvasHeight : 0,
  })
  runtime.resolveNextScreenQuery = () => {
    const pending = runtime.pendingScreenQueries.shift()
    assert(pending, 'a deferred screen canvas query should exist')
    pending.callback([pending.result])
  }
  runtime.resolvePendingScreenImages = () => {
    const pending = runtime.pendingScreenImages.splice(0)
    pending.forEach((image) => image.onload && image.onload())
  }
  runtime.resolvePendingImageInfo = () => {
    const pending = runtime.pendingImageInfoCallbacks.splice(0)
    pending.forEach((value) => value.success({ path: value.src, ...imageInfoForPath(value.src) }))
  }
  runtime.resolveNextPreviewQuery = () => {
    const pending = runtime.pendingPreviewQueries.shift()
    assert(pending, 'a deferred preview layout query should exist')
    pending()
  }
  runtime.resolveNextSetDataCallback = () => {
    const pending = runtime.pendingSetDataCallbacks.shift()
    assert.strictEqual(typeof pending, 'function', 'a deferred page update callback should exist')
    pending()
  }

  function createReportContext(canvasId) {
    runtime.reportContextIds.push(canvasId)
    return {
      font: '10px sans-serif', fillStyle: '#000', strokeStyle: '#000', lineWidth: 1,
      textAlign: 'left', textBaseline: 'alphabetic',
      setFontSize(size) { this.font = `${size}px sans-serif` },
      setFillStyle(value) { this.fillStyle = value },
      setTextAlign(value) { this.textAlign = value },
      setTextBaseline(value) { this.textBaseline = value },
      fillText(value) { runtime.reportTexts.push(String(value)) }, beginPath() {}, moveTo() {}, lineTo() {}, quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {},
      fill() {}, setStrokeStyle(value) { this.strokeStyle = value },
      setLineWidth(value) { this.lineWidth = value; runtime.reportLineWidths.push(value) },
      stroke() {}, arc() {}, fillRect() {}, drawImage(...args) {
        runtime.reportCanvasCalls.push(['drawImage', ...args])
        runtime.reportPhotoDraws += 1
      },
      save() { runtime.reportCanvasCalls.push(['save']) },
      restore() { runtime.reportCanvasCalls.push(['restore']) },
      translate(...args) { runtime.reportCanvasCalls.push(['translate', ...args]) },
      rotate(...args) { runtime.reportCanvasCalls.push(['rotate', ...args]) },
      rect() {}, clip() {}, scale() {},
      draw(reserve, callback) {
        runtime.reportDrawCallbacks.push(callback)
      },
    }
  }

  global.wx = {
    getWindowInfo: () => ({ windowWidth: 375, pixelRatio: 2 }),
    getAppBaseInfo: () => ({ theme: 'light' }),
    getImageInfo(value) {
      runtime.imageInfoReads.push(value.src)
      if (runtime.deferImageInfo) {
        runtime.pendingImageInfoCallbacks.push(value)
        return
      }
      if (runtime.failNextImageInfo) {
        runtime.failNextImageInfo = false
        if (value.fail) value.fail(new Error('simulated getImageInfo failure'))
        return
      }
      if (value.success) value.success({ path: value.src, ...imageInfoForPath(value.src) })
    },
    ...(runtime.storageApiAvailable ? {
      getStorageSync(key) {
        if (runtime.failStorageRead) throw new Error('simulated storage read failure')
        if (runtime.beforeStorageRead) runtime.beforeStorageRead(key)
        return runtime.storage.get(key)
      },
      setStorageSync(key, value) {
        if (runtime.failStorageWrite) throw new Error('simulated storage write failure')
        runtime.storage.set(key, value)
        runtime.storageWrites.push({ key, value: JSON.parse(JSON.stringify(value)) })
      },
    } : {}),
    onThemeChange() {},
    offThemeChange(handler) { runtime.removedThemeHandlers.push(handler) },
    showToast(value) { runtime.toasts.push(value) },
    navigateTo(value) { runtime.navigations.push(value) },
    showActionSheet(value) { runtime.actionSheets.push(value) },
    showModal(value) { runtime.modals.push(value) },
    showLoading() {}, hideLoading() {}, vibrateShort() { runtime.vibrations += 1 },
    setClipboardData(value) {
      runtime.clipboard.push(value.data)
      if (runtime.deferClipboardCallback) runtime.pendingClipboardCallbacks.push(value)
      else if (value.success) value.success()
    },
    previewImage(value) { runtime.previews.push(value) },
    showShareImageMenu(value) { runtime.shares.push(value) },
    saveImageToPhotosAlbum(value) { runtime.saves.push(value.filePath); if (value.success) value.success() },
    createSelectorQuery() {
      let page = null
      const selections = []
      const query = {
        in(value) { page = value; return query },
        select(selector) {
          const selection = { selector, fields: null, callback: null }
          selections.push(selection)
          return {
            fields(value, callback) { selection.fields = value; selection.callback = callback; return query },
            boundingClientRect(callback) { selection.callback = callback; return query },
          }
        },
        exec(callback) {
          assert.strictEqual(page, runtime.page)
          if (selections.length === 1 && selections[0].selector === '#wiringDiagramCanvas') {
            runtime.screenQueries += 1
            assert.deepStrictEqual(selections[0].fields, { node: true, size: true })
            const result = runtime.snapshotScreenQuery()
            if (runtime.deferNextScreenQuery) {
              runtime.deferNextScreenQuery = false
              runtime.pendingScreenQueries.push({ callback, result })
            } else callback([result])
            return
          }
          runtime.previewQueryCalls += 1
          const defaults = () => {
            const width = 375
            const height = 800
            return {
              '.page-root': { rect: { top: 0, left: 0, width, height, right: width, bottom: height } },
              '.result-report-preview-overlay': {
                rect: { top: 0, left: 0, width, height, right: width, bottom: height },
                computedStyle: { paddingTop: '16px', paddingBottom: '22px' },
              },
              '.result-report-preview-sheet': {
                rect: { top: 200, left: 20, width: 335, height: 578, right: 355, bottom: 778 },
                computedStyle: { paddingTop: '10px', paddingBottom: '8px', borderTopWidth: '1px', borderBottomWidth: '1px' },
              },
              '.result-report-preview-header': { rect: { top: 210, left: 30, width: 315, height: 70 } },
              '.result-report-preview-actions': { rect: { top: 720, left: 30, width: 315, height: 56 } },
              '.result-report-preview-scroll': {
                rect: { top: 280, left: 30, width: 315, height: 440 },
                computedStyle: { borderTopWidth: '1px', borderBottomWidth: '1px', borderLeftWidth: '1px', borderRightWidth: '1px' },
              },
              '.result-report-preview-image': { rect: { top: 281, left: 31, width: 313, height: 417 } },
            }
          }
          const measurements = { ...defaults(), ...(runtime.previewMeasurements || {}) }
          const resolve = () => {
            selections.forEach((selection) => {
              if (selection.callback) selection.callback(measurements[selection.selector])
            })
            if (callback) callback()
          }
          if (runtime.deferNextPreviewQuery) {
            runtime.deferNextPreviewQuery = false
            runtime.pendingPreviewQueries.push(resolve)
          } else resolve()
        },
      }
      return query
    },
    createCanvasContext(canvasId) {
      assert.strictEqual(canvasId, 'resultReportCanvas', 'only the shared legacy export canvas should be used')
      return createReportContext(canvasId)
    },
    canvasToTempFilePath(value) { runtime.reportExports.push(value) },
  }
  return runtime
}

function createPage(runtime, options = {}) {
  const page = {
    data: JSON.parse(JSON.stringify(pageDefinition.data)),
    mutationCount: 0,
    setData(changes, callback) {
      this.data = { ...this.data, ...changes }
      this.mutationCount += 1
      runtime.setDataPatches.push(changes)
      if (Object.prototype.hasOwnProperty.call(changes, 'supported')) {
        if (changes.supported) {
          if (!runtime.canvasAttached) runtime.attachScreenCanvas()
        } else runtime.detachScreenCanvas()
      }
      if (callback) {
        if (runtime.deferNextSetDataCallback) {
          runtime.deferNextSetDataCallback = false
          runtime.pendingSetDataCallbacks.push(callback)
        } else callback()
      }
    },
  }
  for (const [key, value] of Object.entries(pageDefinition)) if (typeof value === 'function') page[key] = value
  runtime.page = page
  page.onLoad(options)
  assert.strictEqual(page.data.diagramError, '', 'diagramError must be declared on initial data')
  page.onShow()
  page.onReady()
  return page
}

function getPreferenceWriteCount(runtime) {
  return runtime.storageWrites.filter((entry) => entry.key === 'audioWiringPreferencesV1').length
}

function getStoredRecords(runtime) {
  const records = runtime.storage.get('audioTool.records.v1')
  return Array.isArray(records) ? records : []
}

function pointOnArea(area) {
  const points = area && area.pathPoints
  assert(Array.isArray(points) && points.length >= 2,
    'Canvas connection hit target must expose its actual full wire path')
  points.forEach((point, index) => {
    assert(Array.isArray(point) && point.length === 2 && point.every(Number.isFinite),
      `Canvas wire hit point ${index} must be finite`)
  })
  const segments = points.slice(1).map((end, index) => {
    const start = points[index]
    return { start, end, length: Math.hypot(end[0] - start[0], end[1] - start[1]) }
  }).filter((segment) => segment.length > 0)
  const totalLength = segments.reduce((sum, segment) => sum + segment.length, 0)
  assert(totalLength > 0, 'Canvas wire hit path must contain a drawable segment')
  let remaining = totalLength / 2
  for (const segment of segments) {
    if (remaining <= segment.length) {
      const ratio = remaining / segment.length
      return {
        x: segment.start[0] + ((segment.end[0] - segment.start[0]) * ratio),
        y: segment.start[1] + ((segment.end[1] - segment.start[1]) * ratio),
      }
    }
    remaining -= segment.length
  }
  const [x, y] = segments.at(-1).end
  return { x, y }
}

function findViewBlockEnd(source, openingIndex) {
  const viewTags = /<\/?view\b/g
  viewTags.lastIndex = openingIndex
  let depth = 0
  let match
  while ((match = viewTags.exec(source))) {
    if (match[0].startsWith('</')) {
      depth -= 1
      if (depth === 0) return match.index
    } else {
      depth += 1
    }
  }
  return -1
}

function selectProjectAction(runtime, page, confirm, projectName = '接线回归项目') {
  if (page.data.projectDialogVisible) page.closeProjectDialog(true)
  assert.strictEqual(page.saveToActiveProject(), true, 'ready wiring result should open project selection')
  const project = page.data.projectProjects.find((item) => item.name === projectName)
  assert(project, 'the existing project should appear in the project sheet')
  const revision = page.data.projectDialogRevision
  const selectEvent = { currentTarget: { dataset: { id: project.id, step: 'select', dialogRevision: revision } } }
  assert.strictEqual(page.selectProjectTarget(selectEvent), true, 'selecting a project should open its confirmation form')
  assert.strictEqual(page.data.projectDialogStep, 'confirm')
  const confirmEvent = { currentTarget: { dataset: { step: 'confirm', dialogRevision: revision } } }
  const handle = {
    success({ confirm } = {}) {
      if (confirm === true) return page.saveProjectTarget(confirmEvent)
      if (confirm === false) {
        const returned = page.returnToProjectSelection(confirmEvent)
        if (returned) page.closeProjectDialog(true)
        return returned
      }
      return false
    },
    event: confirmEvent,
  }
  if (confirm !== undefined) handle.success({ confirm })
  return handle
}

function choose(page, side, id) {
  page.openEndpointSelector({ currentTarget: { dataset: { side } } })
  const selected = page.selectEndpointOption({ currentTarget: { dataset: { id } } })
  if (page.data.selectorVisible) page.closeEndpointSelector(true)
  return selected
}

function summarizeSetDataPatches(patches) {
  const sizes = patches.map((patch) => Buffer.byteLength(JSON.stringify(patch)))
  return {
    calls: sizes.length,
    bytes: sizes.reduce((total, size) => total + size, 0),
    maxBytes: sizes.length ? Math.max(...sizes) : 0,
    modelBytes: patches.reduce((total, patch) => total + (Object.prototype.hasOwnProperty.call(patch, 'model')
      ? Buffer.byteLength(JSON.stringify({ model: patch.model })) : 0), 0),
  }
}

async function runPagePerformanceProbe() {
  const modelApi = require('../pages/audio-wiring/wiring-model')
  const pairs = []
  for (const output of modelApi.OUTPUT_OPTIONS) {
    for (const input of modelApi.INPUT_OPTIONS) {
      if (modelApi.getWiringModel(output.id, input.id).supported) pairs.push([output.id, input.id])
    }
  }
  assert.strictEqual(pairs.length, 63, 'the page probe exercises all 63 supported combinations')

  const runtime = createRuntime()
  const page = createPage(runtime)
  const initialPatchStats = summarizeSetDataPatches(runtime.setDataPatches.splice(0))
  runtime.screenCanvasCalls.length = 0
  runtime.screenTexts.length = 0
  runtime.screenImages = []
  runtime.screenClips = []
  if (global.gc) global.gc()
  const elapsedMs = []
  let totalSetDataCalls = 0
  let totalSetDataBytes = 0
  let maxSetDataBytes = 0
  let totalModelBytes = 0
  let totalCanvasDrawCalls = 0
  let closedSelectors = 0
  let peakHeapUsed = process.memoryUsage().heapUsed

  for (const [outputId, inputId] of pairs) {
    const start = performance.now()
    choose(page, 'output', outputId)
    choose(page, 'input', inputId)
    await new Promise((resolve) => setImmediate(resolve))
    elapsedMs.push(performance.now() - start)
    const model = page._wiringModel || page.data.model
    assert(model && model.supported, `${outputId} → ${inputId} stays supported through the real page methods`)
    assert.strictEqual(page.data.selectorVisible, false, `${outputId} → ${inputId} closes both selectors`)
    assert.strictEqual(page.data.outputId, outputId)
    const canonicalInputId = inputId === 'rcaStereo' ? 'rcaMono' : inputId === 'tsStereo' ? 'tsMono' : inputId
    assert.strictEqual(page.data.inputId, canonicalInputId, 'page keeps its established canonical visible input id')
    closedSelectors += 2

    const patchStats = summarizeSetDataPatches(runtime.setDataPatches.splice(0))
    totalSetDataCalls += patchStats.calls
    totalSetDataBytes += patchStats.bytes
    totalModelBytes += patchStats.modelBytes
    maxSetDataBytes = Math.max(maxSetDataBytes, patchStats.maxBytes)
    totalCanvasDrawCalls += runtime.screenDraws + runtime.screenCanvasCalls.length + runtime.screenTexts.length

    runtime.screenDraws = 0
    runtime.screenCanvasCalls.length = 0
    runtime.screenTexts.length = 0
    runtime.screenImages = []
    runtime.screenClips = []
    runtime.storageWrites.length = 0
    if (global.gc) global.gc()
    peakHeapUsed = Math.max(peakHeapUsed, process.memoryUsage().heapUsed)
  }

  elapsedMs.sort((a, b) => a - b)
  const percentile = (fraction) => elapsedMs[Math.min(elapsedMs.length - 1, Math.ceil(elapsedMs.length * fraction) - 1)]
  const result = {
    pageModule: process.env.AUDIO_WIRING_PAGE_SNAPSHOT_ROOT ? 'perf-before snapshot' : 'current',
    supportedPairs: pairs.length,
    selectorOpenCloseCycles: closedSelectors,
    initialSetData: initialPatchStats,
    pairSetData: {
      calls: totalSetDataCalls,
      bytes: totalSetDataBytes,
      maxPatchBytes: maxSetDataBytes,
      modelBytes: totalModelBytes,
    },
    selectionMs: {
      median: percentile(0.5),
      p95: percentile(0.95),
    },
    canvasCalls: totalCanvasDrawCalls,
    peakHeapUsedBytes: peakHeapUsed,
    environment: 'Node real Page definition with mocked WeChat APIs and Canvas, not device measurements',
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
}

function assertOnePairSuffix(label, context) {
  assert.strictEqual((String(label).match(/×2/g) || []).length, 1, `${context} shows ×2 once`)
}

function testStereoBreakoutConnectorCardLabels() {
  const xlrPage = createPage(createRuntime())
  choose(xlrPage, 'input', 'xlrBalanced')
  assert.strictEqual(xlrPage.data.outputEndpoint.displayConnectorType, 'XLR 线缆母头')
  assert.strictEqual(xlrPage.data.outputEndpoint.image, '/pages/audio-wiring/assets/overview/xlr-female-v1.png',
    'the output card shows the same female cable connector used on the Canvas')
  assert.strictEqual(xlrPage.data.inputEndpoint.displayConnectorType, 'XLR 线缆公头')
  assert.strictEqual(xlrPage.data.inputEndpoint.image, '/assets/home/module-audio-wiring-catalog.png',
    'the input card reuses the existing male XLR cable overview')

  ;['stereo35', 'stereo635'].forEach((outputId) => {
    const runtime = createRuntime()
    const page = createPage(runtime)
    choose(page, 'output', outputId)
    ;['xlrBalanced', 'rcaMono', 'terminalBalanced'].forEach((inputId) => {
      choose(page, 'input', inputId)
      assert.strictEqual(page.data.inputEndpoint.channelCount, 2)
      assertOnePairSuffix(page.data.inputEndpoint.displayConnectorType, `${outputId} → ${inputId} card`)
    })
  })
}

function testWiringPreferencesAndFirstUse() {
  const storageKey = 'audioWiringPreferencesV1'
  const { buildWiringText } = require('../pages/audio-wiring/wiring-model')
  const runtime = createRuntime()
  const page = createPage(runtime)
  assert.strictEqual(Object.prototype.hasOwnProperty.call(page.data, 'model'), false,
    'the complete connection model stays out of the view data payload')
  assert(page._wiringModel && page._wiringModel.supported,
    'the page instance retains the complete working model for drawing, copy, and project actions')
  assert.strictEqual(page.data.unsupportedReason, '')
  assert.strictEqual(page.data.outputId, 'xlrBalanced')
  assert.strictEqual(page.data.inputId, 'terminalBalanced')
  assert.deepStrictEqual(page.data.manualSelected, { output: false, input: false })
  assert.strictEqual(getPreferenceWriteCount(runtime), 0, 'onLoad must not save the default example as user-selected')
  assert.deepStrictEqual(getStoredRecords(runtime), [], 'onLoad and favorite synchronization must not save a wiring plan')
  assert.strictEqual(page.data.supported, true, 'the ready default example remains usable without a new confirmation gate')
  page.copyConnection()
  assert.strictEqual(runtime.clipboard.length, 1, 'the example can still be copied under the existing ready-model rule')
  assert.strictEqual(runtime.clipboard.at(-1),
    `默认示例，先核对实际两端接口。\n\n${buildWiringText(page._wiringModel)}`,
    'default clipboard text carries the example notice before the unchanged connection text')
  const defaultReport = startReport(page, runtime)
  assert(runtime.reportPhotoDraws >= 2,
    'the exported default solder diagram draws both real endpoint photos through the legacy canvas adapter')
  assert(runtime.reportTexts.join('').includes('默认示例，先核对实际两端接口。'),
    'a standalone report preserves the default-example warning')
  defaultReport.success({ tempFilePath: '/tmp/default-example.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/default-example.png')
  page.closeResultReportPreview(true)
  assert.strictEqual(getPreferenceWriteCount(runtime), 0, 'copying/exporting does not persist wiring preferences')
  assert.deepStrictEqual(getStoredRecords(runtime), [], 'copying/exporting does not persist a wiring plan')

  choose(page, 'output', 'xlrBalanced')
  assert.deepStrictEqual(page.data.manualSelected, { output: true, input: false },
    'reselecting the same output still records that the user checked it')
  assert.strictEqual(getPreferenceWriteCount(runtime), 1)
  assert.strictEqual(page.data.resultReportImagePath, '',
    'a changed example notice invalidates the old report image')
  page.copyConnection()
  assert.strictEqual(runtime.clipboard.at(-1),
    `仍有接口为默认示例，请核对实际两端接口。\n\n${buildWiringText(page._wiringModel)}`,
    'one-endpoint selection carries the remaining example notice in copied text')
  choose(page, 'input', 'terminalBalanced')
  assert.deepStrictEqual(page.data.manualSelected, { output: true, input: true })
  assert.strictEqual(page.data.resultReportImagePath, '',
    'removing the last example notice invalidates the cached report')
  page.copyConnection()
  assert.strictEqual(runtime.clipboard.at(-1), buildWiringText(page._wiringModel),
    'two manually checked endpoints copy only the original connection text')

  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.inputEndpoint.channelCount, 2)
  assert.strictEqual(page.data.inputSignalSummary, 'L/R 两路非平衡单声道')
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  const selectorOptions = page.data.selectorOptions
  const jackOptions = selectorOptions.slice(0, 3)
  assert.deepStrictEqual(jackOptions.slice(0, 3).map((option) => option.id), ['tsMono', 'trsBalanced', 'stereo635'])
  assert.strictEqual(jackOptions[0].selectorLabel, '大二芯 TS · 单声道')
  assert.strictEqual(jackOptions[0].selectorDetail, '非平衡 · 信号 / G · L/R 各一个')
  assert.strictEqual(jackOptions[1].selectorLabel, '大三芯 TRS · 平衡')
  assert.strictEqual(jackOptions[1].selectorDetail, '单声道 · + / − / G · L/R 各一个')
  assert.strictEqual(jackOptions[2].selectorLabel, '大三芯 TRS · 立体声')
  assert.strictEqual(jackOptions[2].selectorDetail, '双声道 · L / R / G')
  assert.strictEqual(jackOptions[0].groupTitle, '6.35 mm 接头')
  assert(jackOptions.slice(1).every((option) => option.groupStart === false))
  assert.deepStrictEqual(selectorOptions.map((option) => option.id), [
    'tsMono', 'trsBalanced', 'stereo635', 'xlrBalanced', 'terminalBalanced', 'rcaMono', 'stereo35',
  ])
  const stereo35Option = selectorOptions.find((option) => option.id === 'stereo35')
  assert.strictEqual(stereo35Option.selectorLabel, '3.5 mm 立体声')
  assert.strictEqual(stereo35Option.selectorDetail, '双声道 · L / R / G')
  assert.strictEqual(stereo35Option.groupTitle, '')
  assert(!selectorOptions.some((option) => ['rcaStereo', 'tsStereo'].includes(option.id)))
  page.closeEndpointSelector(true)
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
  const outputJackOptions = page.data.selectorOptions.filter((option) =>
    ['tsMono', 'trsBalanced', 'stereo635'].includes(option.id))
  assert.deepStrictEqual(outputJackOptions.map((option) => option.id), ['tsMono', 'trsBalanced', 'stereo635'])
  assert.strictEqual(outputJackOptions[0].groupTitle, '6.35 mm 接头')
  assert.strictEqual(page.data.selectorOptions.length, 7, 'the output selector keeps its original seven interfaces')
  assert.strictEqual(page.data.selectorOptions.find((option) => option.id === 'stereo35').selectorLabel,
    '3.5 mm 立体声', 'the 3.5 mm endpoint uses the plain stereo name in either selector')
  page.closeEndpointSelector(true)
  const writesBeforeRequirement = getPreferenceWriteCount(runtime)
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(getPreferenceWriteCount(runtime), writesBeforeRequirement,
    'fixed L/R split does not create an interactive stored choice')
  choose(page, 'input', 'xlrBalanced')
  assert.strictEqual(page.data.inputSignalSummary, 'L/R 两路平衡单声道')
  assert(page.data.inputEndpoint.connectorType.includes('×2'))
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready',
    'stereo35 to mono always preserves T and R without a confirmation step')

  const stored = runtime.storage.get(storageKey)
  assert.deepStrictEqual(Object.keys(stored).sort(),
    ['face', 'inputId', 'manualSelected', 'outputId', 'version', 'viewMode'].sort(),
    'the saved preference schema contains no requirements, results, copied text, or pin plan')
  assert.strictEqual(stored.version, 1)
  assert.strictEqual(stored.outputId, 'stereo35')
  assert.strictEqual(stored.inputId, 'tsMono')
  assert.strictEqual(stored.viewMode, 'connectors')
  assert.strictEqual(stored.face, 'solder')
  assert.deepStrictEqual(stored.manualSelected, { output: true, input: true })
  const { OUTPUT_OPTIONS, INPUT_OPTIONS } = require('../pages/audio-wiring/wiring-model')
  assert(OUTPUT_OPTIONS.some((option) => option.id === stored.outputId))
  assert(INPUT_OPTIONS.some((option) => option.id === stored.inputId))

  const malicious = { ...stored, selections: { sourceChannel: 'left', outputMode: 'coldReturn' } }
  const restoredRuntime = createRuntime({ storage: { [storageKey]: malicious } })
  const restoredPage = createPage(restoredRuntime)
  assert.strictEqual(restoredPage.data.outputId, 'stereo35')
  assert.strictEqual(restoredPage.data.inputId, 'tsMono')
  assert.strictEqual(restoredPage.data.viewMode, 'connectors')
  assert.strictEqual(restoredPage.data.face, 'solder')
  assert.deepStrictEqual(restoredPage.data.selections, { sourceChannel: 'both' },
    'fixed wiring identity is derived from endpoint IDs, not cached preference fields')
  assert.strictEqual(restoredPage.data.wiringStatus, 'ready')
  assert.strictEqual(restoredPage.data.supported, true)
  assert.strictEqual(restoredPage.data.showRestoredHint, true)

  assert.deepStrictEqual(restoredPage._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>L·T', 'R>R·T', 'S>L·S', 'S>R·S'], 'restored stereo-to-mono keeps the L/R split')
  const copiesBeforeRestoreAttempt = restoredRuntime.clipboard.length
  restoredPage.copyConnection()
  assert.strictEqual(restoredRuntime.clipboard.length, copiesBeforeRestoreAttempt + 1)
  const restoredFixedReport = startReport(restoredPage, restoredRuntime)
  restoredFixedReport.success({ tempFilePath: '/tmp/restored-fixed-t.png' })
  assert.strictEqual(restoredPage.data.resultReportImagePath, '/tmp/restored-fixed-t.png',
    'restored fixed stereo split remains ready to copy and export')

  const stereo635Runtime = createRuntime()
  const stereo635Page = createPage(stereo635Runtime)
  assert.strictEqual(choose(stereo635Page, 'output', 'stereo635'), true)
  assert.strictEqual(choose(stereo635Page, 'input', 'stereo635'), true)
  assert.strictEqual(stereo635Page.data.wiringStatus, 'ready')
  assert.deepStrictEqual(stereo635Page._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`), ['T>T', 'R>R', 'S>S'])
  assert(stereo635Page.data.outputEndpoint.displayConnectorType.includes('大三芯 TRS · 立体声'))
  assert(stereo635Page.data.inputEndpoint.displayConnectorType.includes('大三芯 TRS · 立体声'))
  assert.deepStrictEqual(runtime.storage.get(storageKey), stored,
    'the prior page keeps its saved preferences while a separate instance is tested')
  const stereo635RestoreRuntime = createRuntime({
    storage: { [storageKey]: stereo635Runtime.storage.get(storageKey) },
  })
  const stereo635Restored = createPage(stereo635RestoreRuntime)
  assert.strictEqual(stereo635Restored.data.outputId, 'stereo635', 'new endpoint IDs restore through v1 preferences')
  assert.strictEqual(stereo635Restored.data.inputId, 'stereo635')
  assert.deepStrictEqual(stereo635Restored._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>T', 'R>R', 'S>S'])

  const stereo35InputRuntime = createRuntime()
  const stereo35InputPage = createPage(stereo35InputRuntime)
  assert.strictEqual(choose(stereo35InputPage, 'output', 'stereo35'), true)
  assert.strictEqual(choose(stereo35InputPage, 'input', 'stereo35'), true)
  assert.strictEqual(stereo35InputPage.data.wiringStatus, 'ready')
  assert.deepStrictEqual(stereo35InputPage._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>T', 'R>R', 'S>S'])
  assert.strictEqual(stereo35InputPage.data.inputEndpoint.displayConnectorType, '3.5 mm 立体声')
  const stereo35InputRestored = createPage(createRuntime({
    storage: { [storageKey]: stereo35InputRuntime.storage.get(storageKey) },
  }))
  assert.strictEqual(stereo35InputRestored.data.inputId, 'stereo35')
  assert.deepStrictEqual(stereo35InputRestored._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>T', 'R>R', 'S>S'])

  const maliciousColdReturn = {
    ...stored,
    outputId: 'xlrBalanced',
    inputId: 'rcaStereo',
    selections: { outputMode: 'coldReturn', destinationChannel: 'both', sourceChannel: 'right' },
  }
  const coldRestoreRuntime = createRuntime({ storage: { [storageKey]: maliciousColdReturn } })
  const coldRestorePage = createPage(coldRestoreRuntime)
  assert.strictEqual(coldRestorePage.data.inputId, 'rcaMono',
    'a restored legacy double-RCA preference resolves to the current physical RCA input')
  assert.deepStrictEqual(coldRestorePage.data.selections, { outputMode: 'coldReturn' })
  assert.strictEqual(coldRestorePage.data.wiringStatus, 'ready',
    'restored supported IDs immediately rebuild their fixed plan without a choice state')
  assert.strictEqual(coldRestorePage.data.supported, true)
  assert.strictEqual(coldRestorePage._wiringModel.connections.length, 3,
    'a balanced mono source restores as one current RCA head')
  assert.strictEqual(getPreferenceWriteCount(coldRestoreRuntime), 0,
    'reading a legacy double-head preference does not migrate or rewrite storage')
  assert.deepStrictEqual(coldRestoreRuntime.storage.get(storageKey), maliciousColdReturn,
    'the full legacy preference value stays untouched in storage')

  const readyPreference = {
    version: 1,
    outputId: 'xlrBalanced',
    inputId: 'terminalBalanced',
    manualSelected: { output: true, input: true },
    viewMode: 'connectors',
    face: 'mating',
  }
  const restoredReadyRuntime = createRuntime({ storage: { [storageKey]: readyPreference } })
  const restoredReadyPage = createPage(restoredReadyRuntime)
  assert.strictEqual(getPreferenceWriteCount(restoredReadyRuntime), 0, 'restoration itself does not write preferences')
  assert(restoredReadyPage.data.showRestoredHint)
  restoredReadyPage.copyConnection()
  assert.strictEqual(restoredReadyRuntime.clipboard.at(-1),
    `已恢复上次接口，请按本次设备核对。\n\n${buildWiringText(restoredReadyPage._wiringModel)}`,
    'restored clipboard text carries the current-equipment notice')
  const restoredReadyReportStart = restoredReadyRuntime.reportTexts.length
  const restoredReadyReport = startReport(restoredReadyPage, restoredReadyRuntime)
  assert(restoredReadyRuntime.reportTexts.slice(restoredReadyReportStart).join('').includes('按本次设备核对'),
    'a restored report reminds users to check the current equipment')
  restoredReadyReport.success({ tempFilePath: '/tmp/restored-ready.png' })

  const invalidRuntime = createRuntime({ storage: { [storageKey]: {
    ...stored, outputId: 'unrecognized-endpoint', manualSelected: { output: 1, input: true },
  } } })
  const invalidPage = createPage(invalidRuntime)
  assert.strictEqual(invalidPage.data.outputId, 'xlrBalanced')
  assert.strictEqual(invalidPage.data.inputId, 'terminalBalanced')
  assert.deepStrictEqual(invalidPage.data.manualSelected, { output: false, input: false })
  assert(invalidPage.data.wiringStorageWarning.includes('无法识别'))
  const badVersionRuntime = createRuntime({ storage: { [storageKey]: { ...stored, version: 99 } } })
  const badVersionPage = createPage(badVersionRuntime)
  assert.strictEqual(badVersionPage.data.outputId, 'xlrBalanced')
  assert(badVersionPage.data.wiringStorageWarning)

  const missingApiRuntime = createRuntime({ storageApiAvailable: false })
  const missingApiPage = createPage(missingApiRuntime)
  assert(missingApiPage.data.wiringStorageWarning.includes('无法记住'))
  choose(missingApiPage, 'output', 'xlrBalanced')
  assert.strictEqual(missingApiPage.data.manualSelected.output, true,
    'missing storage APIs leave the current page interactive')
  assert.strictEqual(missingApiRuntime.storageWrites.length, 0)

  const readFailureRuntime = createRuntime({ failStorageRead: true })
  const readFailurePage = createPage(readFailureRuntime)
  assert(readFailurePage.data.wiringStorageWarning.includes('读取'))
  assert.strictEqual(readFailurePage.data.supported, true)
  const writeFailureRuntime = createRuntime({ failStorageWrite: true })
  const writeFailurePage = createPage(writeFailureRuntime)
  choose(writeFailurePage, 'input', 'terminalBalanced')
  assert.strictEqual(writeFailurePage.data.manualSelected.input, true)
  assert(writeFailurePage.data.wiringStorageWarning.includes('保存失败'))
}

function testWiringMainScreenStructure() {
  const wxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
  const wxss = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxss'), 'utf8')
  assert(wxml.startsWith('<view class="wiring-page page-root {{resultReportPreviewClosing ?'),
    'the cable-aligned preview can apply measured limits and closing state to its page root')
  const diagramStart = wxml.indexOf('<view class="diagram-card">')
  const diagramEnd = findViewBlockEnd(wxml, diagramStart)
  const endpointStart = wxml.indexOf('<view class="endpoint-row">')
  assert(diagramStart >= 0 && diagramEnd > diagramStart && endpointStart > diagramEnd,
    'the complete wiring diagram card must appear above endpoint selection')
  const diagram = wxml.slice(diagramStart, diagramEnd)
  const headingStart = wxml.indexOf('<view class="diagram-heading">', diagramStart)
  const headingEnd = findViewBlockEnd(wxml, headingStart)
  const actionStart = wxml.indexOf('<view class="wiring-action-rail result-actions ', headingStart)
  const actionEnd = findViewBlockEnd(wxml, actionStart)
  const mainStart = wxml.indexOf('<view class="diagram-main">', diagramStart)
  const mainEnd = findViewBlockEnd(wxml, mainStart)
  assert(headingStart >= diagramStart && headingEnd > headingStart
    && mainStart >= diagramStart && mainEnd > mainStart
    && actionStart > mainEnd && actionEnd < diagramEnd,
  'the four solution actions sit in the vertical right rail beside the diagram content')
  assert.strictEqual((diagram.match(/class="action-button"/g) || []).length, 4,
    'the right rail contains reset, share, favorite, and project actions')
  assert(!diagram.includes('connection-list') && !diagram.includes('connection-row')
    && !diagram.includes('selectConnectionRow') && !diagram.includes('{{connection.fromLabel}}')
    && !diagram.includes('{{connection.toLabel}}'),
  'the wiring card contains no clickable mapping-option rows')
  assert(!wxss.includes('.connection-list') && !wxss.includes('.connection-row'),
    'styles dedicated to the removed mapping-option rows are absent')
  assert(diagram.includes('class="wiring-route-guide">{{wiringGuide}}</view>')
    && !/class="wiring-route-guide"[^>]*(bindtap|role=)/.test(diagram),
  'the wiring guide remains informational text rather than an option control')
  assert(diagram.includes('aria-label="重置接线方案"')
    && diagram.includes('disabled="{{!outputId && !inputId && !manualSelected.output && !manualSelected.input}}"')
    && diagram.includes('bindtap="resetWiring"')
    && diagram.includes('aria-label="分享接线方案图片"')
    && diagram.includes('disabled="{{!supported || isGeneratingResultReport}}"')
    && diagram.includes('bindtap="generateResultReportImage"')
    && diagram.includes('aria-label="收藏当前接线方案"')
    && diagram.includes('aria-pressed="{{currentFavorite}}"')
    && diagram.includes('bindtap="toggleCurrentFavorite"')
    && diagram.includes('aria-label="保存接线方案到项目"'),
  'all four diagram actions should have accessible labels')
  assert(diagram.includes('disabled="{{!supported}}"') && diagram.includes('bindtap="saveToActiveProject"')
    && diagram.includes("{{currentFavorite ? 'icon-bookmark-active' : ''}}"),
  'action disabled states, handlers, and favorite state remain intact')
  const actionBlock = wxml.slice(actionStart, actionEnd)
  assert.deepStrictEqual([...actionBlock.matchAll(/aria-label="([^"]+)"/g)].slice(1).map((match) => match[1]),
    ['重置接线方案', '分享接线方案图片', '收藏当前接线方案', '保存接线方案到项目'],
    'the right rail preserves the original four-button order')
  const actionStyle = fs.readFileSync(require.resolve('../styles/result-actions.wxss'), 'utf8').match(/\.page-root \.result-actions\s*\{([^}]*)\}/)
  const buttonStyle = wxss.match(/\.action-button\.action-button\s*\{([^}]*)\}/)
  const headingStyle = wxss.match(/\.diagram-heading\s*\{([^}]*)\}/)
  assert(actionStyle && /position:\s*absolute/.test(actionStyle[1])
    && /top:\s*12px/.test(actionStyle[1]) && /right:\s*12px/.test(actionStyle[1])
    && /gap:\s*12px/.test(actionStyle[1]) && /flex-direction:\s*column/.test(actionStyle[1]),
  'the action rail floats at the top right with 12px gaps')
  assert(buttonStyle && /width:\s*44px/.test(buttonStyle[1]) && /height:\s*44px/.test(buttonStyle[1])
    && buttonStyle && /min-height:\s*44px/.test(buttonStyle[1]) && /max-height:\s*44px/.test(buttonStyle[1])
    && headingStyle && !/padding-right:\s*54px/.test(headingStyle[1]),
  'all action controls retain 44px touch targets and the title spans the full card')
  const guideStyle = wxss.match(/\.wiring-route-guide\s*\{([^}]*)\}/)
  const unsupportedStyle = wxss.match(/\.unsupported-state\s*\{([^}]*)\}/)
  assert(guideStyle && !/56px/.test(guideStyle[1])
    && unsupportedStyle && !/margin-right:\s*56px/.test(unsupportedStyle[1]),
  'the guide and unsupported state use the full result width')
  assert(!wxml.includes('wiring-state-banner') && !wxml.includes('explanation-card')
    && !wxml.includes('diagram-footnote') && !wxml.includes('wiring-actions-safe-area')
    && !wxml.includes('导出方案图片') && !wxml.includes('复制接法'),
  'the old reminders and fixed bottom export/copy row should be removed')
}

function testWiringRecordActionsAndRestore() {
  const recordsApi = require('../utils/records')
  const resultRecordContext = require('../utils/result-record-context')
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const project = recordsApi.createProject('接线回归项目')
  assert(project)
  const page = createPage(runtime)
  assert.deepStrictEqual(getStoredRecords(runtime), [], 'opening a ready default example must not create a record')
  const payload = page.getRecordPayload()
  assert.strictEqual(payload.module, 'audioWiring')
  assert.deepStrictEqual(Object.keys(payload.preferences),
    ['version', 'outputId', 'inputId', 'manualSelected', 'viewMode', 'face', 'selections'],
    'record preferences should append canonical selections after the six legacy fields')
  assert(payload.resultText.includes('结果性质：接线参考')
    && payload.resultText.includes('按具体设备型号说明书核对'))

  selectProjectAction(runtime, page, false)
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records, [],
    'canceling the native project confirmation should not save a record')

  const failedSave = selectProjectAction(runtime, page)
  runtime.failStorageWrite = true
  failedSave.success({ confirm: true })
  runtime.failStorageWrite = false
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records, [],
    'a failed local write should leave no project record')
  assert(page.data.projectError.includes('保存失败'),
    'a failed project write should keep the in-sheet error and allow retry')

  const hiddenConfirmation = selectProjectAction(runtime, page)
  const hiddenRequestId = page._projectSaveRequestId
  page.onHide()
  page.onShow()
  const resumedConfirmation = selectProjectAction(runtime, page)
  const resumedRequestId = page._projectSaveRequestId
  assert(resumedRequestId > hiddenRequestId, 'showing the page should allow a fresh project request')
  hiddenConfirmation.success({ confirm: true })
  assert.strictEqual(page._projectSaveRequestId, resumedRequestId,
    'a hidden request callback must not change the newer request token')
  assert.strictEqual(page.data.projectDialogStep, 'confirm',
    'a hidden confirmation callback must not alter the newer project sheet')
  assert.strictEqual(page._projectSavePending, false,
    'opening a confirmation form does not start a project write')
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records, [],
    'a project confirmation received after hide/show must not save the old request')
  assert.deepStrictEqual(recordsApi.getProjectRecords(project.id), [],
    'a stale hide/show callback must not attach a record to the project')
  resumedConfirmation.success({ confirm: false })
  assert.strictEqual(page._projectSavePending, false, 'canceling the replacement confirmation leaves no project write pending')

  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'terminalBalanced')
  page.toggleCurrentFavorite()
  assert.strictEqual(page.data.currentFavorite, true)
  assert.strictEqual(runtime.toasts.at(-1)?.title, '已收藏常用',
    'the first successful favorite action reports that the plan was saved')
  let snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  let records = snapshot.records
  assert.deepStrictEqual(records, [], 'saving a favorite does not create a project record')
  assert.strictEqual(snapshot.favorites.length, 1)
  const defaultFavorite = snapshot.favorites[0]
  const defaultFavoriteId = defaultFavorite.id
  assert.strictEqual(defaultFavorite.module, 'audioWiring')
  assert.strictEqual(defaultFavorite.favorite, true)
  assert.deepStrictEqual(defaultFavorite.projectIds, [])

  const staleSave = selectProjectAction(runtime, page)
  page.closeProjectDialog(true)
  choose(page, 'output', 'rcaMono')
  choose(page, 'input', 'tsMono')
  staleSave.success({ confirm: true })
  snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  records = snapshot.records
  assert.deepStrictEqual(records, [],
    'a confirmation callback from a closed sheet must not save its old wiring payload')
  assert.strictEqual(snapshot.favorites[0].id, defaultFavoriteId,
    'a stale project callback leaves the independent favorite intact')
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'terminalBalanced')
  assert.strictEqual(page.data.currentFavorite, true,
    'favorite state should resync when the original interface combination returns')

  selectProjectAction(runtime, page, true)
  snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  records = snapshot.records
  assert.strictEqual(records.length, 1, 'saving to a project creates its project record independently')
  assert.strictEqual(records[0].favorite, false)
  assert(records[0].projectIds.includes(project.id))
  assert.strictEqual(snapshot.favorites.length, 1)
  assert.strictEqual(snapshot.favorites[0].id, defaultFavoriteId,
    'saving a project does not merge or rewrite the independent favorite')

  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.deepStrictEqual(page.data.selections, { sourceChannel: 'both' })
  page.toggleCurrentFavorite()
  const splitPayload = page.getRecordPayload()
  assert.deepStrictEqual(splitPayload.preferences.selections, { sourceChannel: 'both' })
  snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  records = snapshot.records
  assert.strictEqual(records.filter((record) => record.preferences.outputId === 'stereo35').length, 0,
    'favoriting a fixed L/R stereo split does not create a project record')
  const splitFavorite = snapshot.favorites.find((favorite) => favorite.preferences.outputId === 'stereo35')
  assert(splitFavorite, 'the fixed L/R stereo-to-mono split has one independent favorite identity')
  assert.deepStrictEqual(splitFavorite.preferences.selections, { sourceChannel: 'both' })

  const tampered = {
    ...splitFavorite,
    preferences: { ...splitFavorite.preferences, selections: { sourceChannel: 'right', extra: 'ignored' } },
  }
  assert.strictEqual(recordsApi.restoreRecord(tampered), '/pages/audio-wiring/index')
  const originalTemporaryPreferences = { ...runtime.storage.get('audioWiringPreferencesV1'), temporaryMarker: 'restore-exactly' }
  runtime.storage.set('audioWiringPreferencesV1', originalTemporaryPreferences)
  assert.deepStrictEqual(runtime.storage.get('audioWiringPreferencesV1'), originalTemporaryPreferences,
    'the route helper leaves temporary preferences untouched before editor-context attachment')
  const sessionId = resultRecordContext.openRecordEditor(tampered, 'favorite')
  assert(sessionId)
  const editorSession = resultRecordContext.getSession(sessionId)
  assert(editorSession)
  assert.deepStrictEqual(editorSession.originalPreferences, originalTemporaryPreferences,
    'the favorite editor context captures the preexisting temporary preferences')
  assert(runtime.navigations.at(-1).url.includes(`editorSessionId=${encodeURIComponent(sessionId)}`))
  page.onHide()
  const restoredPage = createPage(runtime, { editorSessionId: sessionId })
  assert.strictEqual(restoredPage._resultEditorSessionId, sessionId,
    'the audio-wiring page attaches the saved favorite through its editor context')
  assert.strictEqual(restoredPage.data.editorSourceKind, 'favorite')
  assert.strictEqual(restoredPage.data.outputId, 'stereo35')
  assert.strictEqual(restoredPage.data.inputId, 'tsMono')
  assert.deepStrictEqual(restoredPage.data.selections, { sourceChannel: 'both' },
    'reopening derives fixed stereo split identity from the restored endpoint IDs')
  assert.strictEqual(restoredPage.data.wiringStatus, 'ready',
    'the fixed stereo split is ready without a stored user choice')
  assert.deepStrictEqual(restoredPage._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>L·T', 'R>R·T', 'S>L·S', 'S>R·S'])
  restoredPage.onUnload()
  assert.strictEqual(resultRecordContext.getSession(sessionId), null,
    'leaving the unchanged favorite editor closes its result context')
  assert.deepStrictEqual(runtime.storage.get('audioWiringPreferencesV1'), originalTemporaryPreferences,
    'leaving the favorite editor restores the exact preexisting temporary preferences')

  const staleCallbackPage = createPage(runtime)
  const unloadProject = recordsApi.createProject('接线卸载回调项目')
  assert(unloadProject)
  staleCallbackPage.resetWiring()
  choose(staleCallbackPage, 'output', 'xlrBalanced')
  choose(staleCallbackPage, 'input', 'terminalBalanced')
  const recordIdsBeforeUnload = recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records.map((record) => record.id)
  const unloadedConfirmation = selectProjectAction(runtime, staleCallbackPage, undefined, unloadProject.name)
  staleCallbackPage.onUnload()
  unloadedConfirmation.success({ confirm: true })
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records.map((record) => record.id),
    recordIdsBeforeUnload, 'a project confirmation received after unload must not create or alter a record')
  assert.deepStrictEqual(recordsApi.getProjectRecords(unloadProject.id), [],
    'a stale unload callback must not attach a record to the project')

  const invalidManualRecord = {
    ...splitFavorite,
    preferences: {
      ...splitFavorite.preferences,
      manualSelected: { output: 1, input: true },
    },
  }
  assert.strictEqual(recordsApi.restoreRecord(invalidManualRecord), '/pages/audio-wiring/index')
  const invalidManualOriginalPreferences = { ...runtime.storage.get('audioWiringPreferencesV1'), temporaryMarker: 'invalid-context-backup' }
  runtime.storage.set('audioWiringPreferencesV1', invalidManualOriginalPreferences)
  const invalidManualSessionId = resultRecordContext.openRecordEditor(invalidManualRecord, 'favorite')
  assert(invalidManualSessionId)
  const invalidManualSession = resultRecordContext.getSession(invalidManualSessionId)
  assert.deepStrictEqual(invalidManualSession.originalPreferences, invalidManualOriginalPreferences)
  const invalidManualPage = createPage(runtime, { editorSessionId: invalidManualSessionId })
  const invalidManualPreferences = invalidManualSession.preferences
  assert.deepStrictEqual(invalidManualPreferences.manualSelected, { output: 1, input: true },
    'the attached favorite context preserves invalid legacy field types for the original page validator')
  assert.strictEqual(invalidManualPage.data.outputId, 'xlrBalanced',
    'invalid restored manualSelected types must make the page fall back to default interfaces')
  assert.strictEqual(invalidManualPage.data.inputId, 'terminalBalanced')
  assert.strictEqual(invalidManualPage.data.showRestoredHint, false)
  assert(invalidManualPage.data.wiringStorageWarning.includes('无法识别'))
  invalidManualPage.onUnload()
  assert.deepStrictEqual(runtime.storage.get('audioWiringPreferencesV1'), invalidManualOriginalPreferences,
    'leaving the invalid favorite editor restores the original temporary preferences')
}

function testWiringResetInvalidatesPendingWork() {
  const recordsApi = require('../utils/records')
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  recordsApi.createProject('接线回归项目')
  const page = createPage(runtime)
  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  const { getWiringHitAreas } = require('../pages/audio-wiring/wiring-renderer')
  const areas = getWiringHitAreas(page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', selectedId: '', showTitle: false })
  assert(areas.length)
  const linePoint = pointOnArea(areas[0])
  page.onDiagramTap({ detail: linePoint })
  assert(page.data.selectedId)
  assert.strictEqual(page.data.selectedId, areas[0].id,
    'tapping the actual hit polyline selects its connection')
  page.onDiagramTap({ detail: linePoint })
  assert.strictEqual(page.data.selectedId, '', 'tapping the same line a second time clears emphasis')
  assert.strictEqual(page.data.selectedConnection, null,
    'clearing a line tap also clears its selected mapping')
  page.onDiagramTap({ detail: linePoint })
  assert.strictEqual(page.data.selectedId, areas[0].id,
    'a fresh tap on the same physical line can select it again before export')
  const pendingReport = startReport(page, runtime)
  const pendingProjectSave = selectProjectAction(runtime, page)

  page.resetWiring()
  assert.strictEqual(page.data.outputId, '')
  assert.strictEqual(page.data.inputId, '')
  assert.deepStrictEqual(page.data.manualSelected, { output: false, input: false })
  assert.deepStrictEqual(page.data.selections, {})
  assert.strictEqual(page.data.selectedId, '')
  assert.strictEqual(page.data.selectedConnection, null)
  assert.strictEqual(page.data.viewMode, 'connectors')
  assert.strictEqual(page.data.face, 'solder')
  assert.strictEqual(page.data.showRestoredHint, false)
  assert.strictEqual(page.data.supported, false, 'reset should leave both interfaces unselected')
  assert.strictEqual(page._wiringModel, null)
  assert.strictEqual(Object.prototype.hasOwnProperty.call(page.data, 'model'), false)
  assert.strictEqual(page.data.unsupportedReason, '')
  assert.strictEqual(page.data.hasBothEndpoints, false)
  assert.strictEqual(page.data.wiringStatus, 'incomplete')
  const storedPreferences = runtime.storage.get('audioWiringPreferencesV1')
  assert.deepStrictEqual(Object.keys(storedPreferences).sort(),
    ['face', 'inputId', 'manualSelected', 'outputId', 'version', 'viewMode'].sort())
  assert.deepStrictEqual(storedPreferences.manualSelected, { output: false, input: false })
  assert.strictEqual(storedPreferences.outputId, '')
  assert.strictEqual(storedPreferences.inputId, '')
  assert.strictEqual(storedPreferences.viewMode, 'connectors')
  assert.strictEqual(storedPreferences.face, 'solder')

  const mutationsAfterReset = page.mutationCount
  pendingReport.success({ tempFilePath: '/tmp/stale-after-wiring-reset.png' })
  pendingProjectSave.success({ confirm: true })
  assert.strictEqual(page.mutationCount, mutationsAfterReset,
    'reset should invalidate pending report and project callbacks')
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records, [],
    'reset should prevent a prior project confirmation from saving the old wiring plan')
  assert.strictEqual(page.data.resultReportImagePath, '')
  const reopenedPage = createPage(runtime)
  assert.strictEqual(reopenedPage.data.outputId, '', 'persisted reset should reopen with no output selected')
  assert.strictEqual(reopenedPage.data.inputId, '', 'persisted reset should reopen with no input selected')
  assert.deepStrictEqual(reopenedPage.data.outputEndpoint, {},
    'persisted reset should reopen with the output card prompt instead of an unknown placeholder')
  assert.strictEqual(reopenedPage._wiringModel, null)
  choose(reopenedPage, 'input', 'xlrBalanced')
  assert.strictEqual(reopenedPage.data.outputId, '', 'selecting only an input must leave output unselected')
  assert.deepStrictEqual(reopenedPage.data.outputEndpoint, {},
    'an input-only model should keep the output card prompt instead of showing an unknown endpoint')
  reopenedPage.onUnload()
  page.onUnload()
}

function testWiringFavoriteLegacyFallback() {
  const recordsApi = require('../utils/records')
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const project = recordsApi.createProject('接线旧记录保护')
  assert(project)
  const page = createPage(runtime)
  const payload = page.getRecordPayload()
  const legacyPreferences = { ...payload.preferences, viewMode: 'wiring', face: 'mating' }
  delete legacyPreferences.selections
  const legacyPayload = { ...payload, title: '旧接线标题', summary: '旧接线摘要', resultText: '旧接线正文', preferences: legacyPreferences }
  const legacyFavorite = recordsApi.saveRecord(legacyPayload, { favorite: true })
  const legacyProjectRecord = recordsApi.addRecordToProject(legacyPayload, project.id)
  const canonicalFavorite = recordsApi.saveRecord(payload, { favorite: true })
  assert(legacyFavorite && canonicalFavorite && legacyProjectRecord)
  assert.strictEqual(page.toggleCurrentFavorite(), true)
  let snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  let records = snapshot.records
  assert.strictEqual(runtime.toasts.at(-1)?.title, '当前兼容方案仍已收藏',
    'removing the exact canonical view reports the still-favorited compatible legacy view')
  assert(!snapshot.favorites.some((favorite) => favorite.id === canonicalFavorite.id),
    'toggling off the canonical favorite removes its exact independent snapshot')
  assert(snapshot.favorites.some((favorite) => favorite.id === legacyFavorite.id),
    'the separately saved compatible legacy favorite remains available')
  const preservedLegacy = snapshot.favorites.find((favorite) => favorite.id === legacyFavorite.id)
  assert.strictEqual(preservedLegacy.title, '旧接线标题')
  assert.strictEqual(preservedLegacy.summary, '旧接线摘要')
  assert.strictEqual(preservedLegacy.resultText, '旧接线正文')
  assert.deepStrictEqual(preservedLegacy.preferences, legacyPreferences,
    'removing the canonical favorite must not rewrite a compatible legacy favorite body or preferences')
  assert.strictEqual(page.data.currentFavorite, true,
    'the active compatible favorite state follows the remaining legacy snapshot')
  assert.strictEqual(page.toggleCurrentFavorite(), true)
  snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  records = snapshot.records
  assert.strictEqual(snapshot.favorites.length, 0,
    'the second click removes its compatible independent favorite snapshot')
  assert.strictEqual(records.length, 1, 'unfavoriting does not remove the associated project record')
  assert.strictEqual(records[0].id, legacyProjectRecord.id)
  assert.strictEqual(records[0].favorite, false)
  assert.strictEqual(records[0].title, '旧接线标题')
  assert.strictEqual(records[0].summary, '旧接线摘要')
  assert.strictEqual(records[0].resultText, '旧接线正文')
  assert.deepStrictEqual(records[0].preferences, legacyPreferences,
    'favorite toggles leave the project record text and signature unchanged')
  assert.deepStrictEqual(records[0].projectIds, [project.id])
  assert.strictEqual(page.data.currentFavorite, false)
  assert.strictEqual(runtime.toasts.at(-1)?.title, '已取消收藏')
  page.onUnload()

  const failedRuntime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const failedPage = createPage(failedRuntime)
  const failedPayload = failedPage.getRecordPayload()
  const failedLegacyPreferences = { ...failedPayload.preferences, viewMode: 'wiring', face: 'mating' }
  delete failedLegacyPreferences.selections
  const failedLegacy = recordsApi.saveRecord({ ...failedPayload,
    title: '旧视角收藏标题', summary: '旧视角收藏摘要', resultText: '旧视角收藏正文',
    preferences: failedLegacyPreferences,
  }, { favorite: true })
  assert(failedLegacy)
  const failedProject = recordsApi.createProject('旧视角收藏写入失败项目')
  const failedProjectRecord = failedProject && recordsApi.addRecordToProject({ ...failedPayload,
    title: '旧视角收藏标题', summary: '旧视角收藏摘要', resultText: '旧视角收藏正文',
    preferences: failedLegacyPreferences,
  }, failedProject.id)
  assert(failedProjectRecord)
  const recordBeforeFailure = JSON.parse(JSON.stringify(
    recordsApi.getRecords().find((record) => record.id === failedProjectRecord.id)))
  const favoriteBeforeFailure = JSON.parse(JSON.stringify(
    recordsApi.getFavorites().find((favorite) => favorite.id === failedLegacy.id)))
  const vibrationsBeforeFailure = failedRuntime.vibrations
  failedRuntime.failStorageWrite = true
  assert.strictEqual(failedPage.toggleCurrentFavorite(), false,
    'a failed write cannot report removal when the compatible legacy record still exists')
  assert.strictEqual(failedRuntime.toasts.at(-1)?.title, '保存失败，请检查本地存储')
  assert.strictEqual(failedRuntime.vibrations, vibrationsBeforeFailure,
    'a failed favorite write does not emit success haptics')
  assert.deepStrictEqual(recordsApi.getFavorites().find((favorite) => favorite.id === failedLegacy.id), favoriteBeforeFailure,
    'a failed legacy favorite write preserves the full independent snapshot')
  assert.deepStrictEqual(recordsApi.getRecords().find((record) => record.id === failedProjectRecord.id), recordBeforeFailure,
    'a failed favorite write leaves the associated project record untouched')
  failedRuntime.failStorageWrite = false
  assert.strictEqual(failedPage.toggleCurrentFavorite(), true,
    'the existing compatible legacy favorite can still be canceled after retry')
  assert.strictEqual(recordsApi.getFavorites().some((favorite) => favorite.id === failedLegacy.id), false,
    'a successful retry removes the independent favorite')
  assert.deepStrictEqual(recordsApi.getRecords().find((record) => record.id === failedProjectRecord.id), recordBeforeFailure,
    'canceling a favorite leaves its project record bytes unchanged')
  failedPage.onUnload()
}

function testFixedStereoRecordIdentityAndLegacyLookup() {
  const recordsApi = require('../utils/records')
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const project = recordsApi.createProject('立体声身份回归项目')
  assert(project)
  const page = createPage(runtime)
  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.deepStrictEqual(page._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>L·T', 'R>R·T', 'S>L·S', 'S>R·S'])
  const current = page.getRecordPayload()
  assert.deepStrictEqual(current.preferences.selections, { sourceChannel: 'both' },
    'the two-channel split is explicit in new record signatures')

  const legacyLeftPreferences = {
    ...current.preferences,
    viewMode: 'wiring',
    face: 'mating',
    selections: { sourceChannel: 'left' },
  }
  const legacyLeftPayload = {
    ...current,
    title: '旧版左声道接法',
    summary: '旧版摘要',
    resultText: '旧版完整正文',
    preferences: legacyLeftPreferences,
  }
  const legacyLeftFavorite = recordsApi.saveRecord(legacyLeftPayload, { favorite: true })
  assert(legacyLeftFavorite)
  assert.strictEqual(page.findCompatibleWiringRecord(current), null,
    'an old one-sided left-channel record cannot stand in for the new L/R split')
  assert.strictEqual(page.data.currentFavorite, false)

  const equivalentLegacyPayload = {
    ...current,
    title: '旧版双声道分线方案',
    summary: '旧版双声道摘要',
    resultText: '旧版双声道完整正文',
    preferences: { ...current.preferences, viewMode: 'wiring', face: 'mating' },
  }
  const equivalentLegacyFavorite = recordsApi.saveRecord(equivalentLegacyPayload, { favorite: true })
  const equivalentLegacyRecord = recordsApi.addRecordToProject(equivalentLegacyPayload, project.id)
  assert(equivalentLegacyFavorite && equivalentLegacyRecord)
  assert.strictEqual(page.findCompatibleWiringRecord(current).id, equivalentLegacyRecord.id,
    'an equivalent both-channel legacy signature still matches across old view/face fields')
  page.onShow()
  assert.strictEqual(page.data.currentFavorite, true)
  assert.strictEqual(equivalentLegacyRecord.favorite, false,
    'project records remain unfavorited when a matching independent snapshot exists')
  assert.strictEqual(page.saveToActiveProject(), true)
  assert.strictEqual(page.data.projectFrozenTitle, '旧版双声道分线方案')
  assert.strictEqual(page.data.projectFrozenSummary, '旧版双声道摘要')
  assert.strictEqual(page.data.projectFrozenResultText, '旧版双声道完整正文',
    'saving a compatible legacy plan uses its existing body instead of regenerating copy')
  page.closeProjectDialog(true)
  assert.deepStrictEqual(recordsApi.getFavorites().find((favorite) => favorite.id === legacyLeftFavorite.id), legacyLeftFavorite,
    'the old left-channel favorite keeps its saved text and preferences untouched')

  const incompatibleCases = [
    { sourceChannel: 'right' },
    {},
  ]
  incompatibleCases.forEach((selections, index) => {
    const isolatedRuntime = createRuntime()
    assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
    const isolatedPage = createPage(isolatedRuntime)
    choose(isolatedPage, 'output', 'stereo35')
    choose(isolatedPage, 'input', 'tsMono')
    const currentPayload = isolatedPage.getRecordPayload()
    const oldPreferences = {
      ...currentPayload.preferences,
      viewMode: index ? 'connectors' : 'wiring',
      face: index ? 'solder' : 'mating',
      selections,
    }
    const oldRecord = recordsApi.saveRecord({
      ...currentPayload,
      title: `不兼容旧接法${index}`,
      summary: '旧摘要保留',
      resultText: '旧正文保留',
      preferences: oldPreferences,
    }, { favorite: true })
    assert(oldRecord)
    assert.strictEqual(isolatedPage.findCompatibleWiringRecord(currentPayload), null,
      'old right or missing-source identity cannot match the new fixed L/R split')
    assert.strictEqual(isolatedPage.data.currentFavorite, false)
    isolatedPage.onUnload()
  })
  page.onUnload()
}

function testWiringProjectDialogGuardsAndLifecycle() {
  const recordsApi = require('../utils/records')
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const target = recordsApi.createProject('接线生命周期项目')
  assert(target)
  const page = createPage(runtime)
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'terminalBalanced')

  assert.strictEqual(page.saveToActiveProject(), true)
  const firstRevision = page._projectDialogRevision
  const staleSelect = { currentTarget: { dataset: { step: 'select', dialogRevision: firstRevision } } }
  const staleSearch = { currentTarget: { dataset: { step: 'select', dialogRevision: firstRevision } }, detail: { value: 'stale query' } }
  assert.strictEqual(page.closeProjectDialog(true), true)
  assert.strictEqual(page.saveToActiveProject(), true)
  assert(page._projectDialogRevision > firstRevision)
  page.onProjectSearch(staleSearch)
  assert.strictEqual(page.data.projectSearchText, '', 'search input from an earlier sheet revision is ignored')
  assert.strictEqual(page.openProjectCreateForm(staleSelect), false, 'stale selection actions cannot open create form')
  assert.strictEqual(page.selectProjectTarget({
    currentTarget: { dataset: { ...staleSelect.currentTarget.dataset, id: target.id } },
  }), false, 'stale selection actions cannot choose a target')

  const selectEvent = { currentTarget: { dataset: { step: 'select', dialogRevision: page._projectDialogRevision } } }
  assert.strictEqual(page.openProjectCreateForm(selectEvent), true)
  const createRevision = page._projectDialogRevision
  const createEvent = { currentTarget: { dataset: { step: 'create', dialogRevision: createRevision } } }
  page.onProjectNameInput({
    currentTarget: { dataset: { step: 'create', dialogRevision: createRevision } },
    detail: { value: '迟到创建项目' },
  })
  assert.strictEqual(page.returnToProjectSelection(createEvent), true)
  const currentSelectEvent = { currentTarget: { dataset: { step: 'select', dialogRevision: page._projectDialogRevision } } }
  assert.strictEqual(page.selectProjectTarget({
    currentTarget: { dataset: { ...currentSelectEvent.currentTarget.dataset, id: target.id } },
  }), true)
  const projectsBeforeLateCreate = recordsApi.getProjects().map((project) => project.id)
  assert.strictEqual(page.createProjectFromForm(createEvent), false,
    'a delayed create action from the previous dialog step cannot create a project')
  assert.deepStrictEqual(recordsApi.getProjects().map((project) => project.id), projectsBeforeLateCreate)

  const renameEvent = { currentTarget: { dataset: { step: 'confirm', dialogRevision: page._projectDialogRevision } } }
  assert(recordsApi.updateProject(target.id, { name: '改名后的接线项目' }))
  assert.strictEqual(page.saveProjectTarget(renameEvent), false)
  assert.strictEqual(page.data.projectDialogStep, 'select', 'renamed targets return to project selection')
  assert.strictEqual(page.data.projectSaving, false, 'renamed targets clear the saving state')
  assert.deepStrictEqual(recordsApi.getProjectRecords(target.id), [], 'renamed targets do not receive a stale save')

  const renamedSelect = { currentTarget: { dataset: { step: 'select', dialogRevision: page._projectDialogRevision, id: target.id } } }
  assert.strictEqual(page.selectProjectTarget(renamedSelect), true)
  const deleteEvent = { currentTarget: { dataset: { step: 'confirm', dialogRevision: page._projectDialogRevision } } }
  assert(recordsApi.deleteProject(target.id))
  assert.strictEqual(page.saveProjectTarget(deleteEvent), false)
  assert.strictEqual(page.data.projectDialogStep, 'select', 'deleted targets return to project selection')
  assert.strictEqual(page.data.projectSaving, false, 'deleted targets clear the saving state and leave close available')
  assert.strictEqual(page.data.projectTarget, null)
  assert.strictEqual(page.closeProjectDialog(true), true)
  page.onUnload()

  const hookRuntime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const hookProject = recordsApi.createProject('读存储时失效项目')
  assert(hookProject)
  const hookPage = createPage(hookRuntime)
  choose(hookPage, 'output', 'xlrBalanced')
  choose(hookPage, 'input', 'tsMono')
  assert.strictEqual(hookPage.data.wiringStatus, 'ready')
  assert.strictEqual(hookPage.saveToActiveProject(), true)
  const hookTarget = hookPage.data.projectProjects.find((project) => project.id === hookProject.id)
  const hookRevision = hookPage._projectDialogRevision
  assert.strictEqual(hookPage.selectProjectTarget({
    currentTarget: { dataset: { id: hookTarget.id, step: 'select', dialogRevision: hookRevision } },
  }), true)
  const hookConfirm = { currentTarget: { dataset: { step: 'confirm', dialogRevision: hookRevision } } }
  hookRuntime.beforeStorageRead = () => {
    if (!hookPage.data.projectSaving) return
    hookRuntime.beforeStorageRead = null
    hookPage.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    hookPage.selectEndpointOption({ currentTarget: { dataset: { id: 'rcaMono' } } })
  }
  assert.strictEqual(hookPage.saveProjectTarget(hookConfirm), false,
    'a selection change raised during project snapshot storage reads aborts the stale save')
  assert.strictEqual(hookPage.data.projectSaving, false)
  assert.strictEqual(hookPage._projectSavePending, false)
  assert.strictEqual(hookPage.data.projectSaveBlocked, true)
  assert.deepStrictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).records, [])
  assert.deepStrictEqual(recordsApi.getProjectRecords(hookProject.id), [])
  hookPage.closeEndpointSelector(true)
  assert.strictEqual(hookPage.closeProjectDialog(true), true,
    'invalidating a read-hook save leaves the close action available')
  hookPage.onUnload()

  const metadataRuntime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const metadataPage = createPage(metadataRuntime)
  assert.strictEqual(metadataPage.saveToActiveProject(), true)
  const metadataRevision = metadataPage._projectDialogRevision
  const metadataSearchInput = (dialogRevision, value) => metadataPage.onProjectSearch({
    currentTarget: { dataset: { step: 'select', dialogRevision } },
    detail: { value },
  })
  assert.strictEqual(metadataSearchInput(metadataRevision, '临时搜索'), undefined,
    'valid project search input does not return a boolean')
  assert.strictEqual(metadataPage.data.projectSearchText, '临时搜索')
  assert.strictEqual(metadataSearchInput(metadataRevision, ''), undefined,
    'clearing project search input does not return a boolean')
  assert.strictEqual(metadataPage.data.projectSearchText, '')
  assert.strictEqual(metadataSearchInput(metadataRevision - 1, '过期搜索'), undefined)
  assert.strictEqual(metadataPage.data.projectSearchText, '',
    'a stale project search event cannot replace the current query')
  const selectForCreate = { currentTarget: { dataset: { step: 'select', dialogRevision: metadataRevision } } }
  assert.strictEqual(metadataPage.openProjectCreateForm(selectForCreate), true)
  const metadataCreateRevision = metadataPage._projectDialogRevision
  const metadataCreateEvent = { currentTarget: { dataset: { step: 'create', dialogRevision: metadataCreateRevision } } }
  const focusEvent = {
    currentTarget: { dataset: { step: 'create', dialogRevision: metadataCreateRevision, field: 'projectNameText' } },
    timeStamp: 100,
  }
  metadataPage.beginProjectInputFocus(focusEvent)
  const focusEpisode = metadataPage.data.projectFocusEpisode
  metadataPage.onProjectKeyboardHeightChange({
    currentTarget: { dataset: { step: 'create', dialogRevision: metadataCreateRevision, field: 'projectNameText', focusEpisode: focusEpisode - 1 } },
    timeStamp: 101,
    detail: { height: 260, timeStamp: 101 },
  })
  assert.strictEqual(metadataPage.data.projectKeyboardOpen, false,
    'keyboard events from an earlier focus episode cannot resize the project sheet')
  metadataPage.onProjectKeyboardHeightChange({
    currentTarget: { dataset: { step: 'create', dialogRevision: metadataCreateRevision, field: 'projectNameText', focusEpisode } },
    timeStamp: 102,
    detail: { height: 260, timeStamp: 102 },
  })
  assert.strictEqual(metadataPage.data.projectKeyboardOpen, true,
    'the active project-name focus episode opens the keyboard-aware sheet')
  const metadataCreateNameInput = (dialogRevision, value) => metadataPage.onProjectNameInput({
    currentTarget: { dataset: { step: 'create', dialogRevision } },
    detail: { value },
  })
  assert.strictEqual(metadataCreateNameInput(metadataCreateRevision, 'abc'), undefined,
    'valid project-name input does not return a boolean')
  assert.strictEqual(metadataPage.data.projectNameText, 'abc')
  assert.strictEqual(metadataCreateNameInput(metadataCreateRevision, '替换项目名'), undefined)
  assert.strictEqual(metadataPage.data.projectNameText, '替换项目名')
  assert.strictEqual(metadataCreateNameInput(metadataCreateRevision, ''), undefined)
  assert.strictEqual(metadataPage.data.projectNameText, '')
  assert.strictEqual(metadataCreateNameInput(metadataCreateRevision, '音频新建记录项目'), undefined)
  assert.strictEqual(metadataPage.data.projectNameText, '音频新建记录项目')
  assert.strictEqual(metadataPage.createProjectFromForm(metadataCreateEvent), true,
    'a current create-form action creates and selects a project')
  const projectNameAfterCreate = metadataPage.data.projectNameText
  assert.strictEqual(metadataCreateNameInput(metadataCreateRevision, '过期创建项目名'), undefined)
  assert.strictEqual(metadataPage.data.projectNameText, projectNameAfterCreate,
    'a stale create-step input cannot change confirmation-step data')
  const createdProjectId = metadataPage.data.projectTarget.id
  const metadataConfirmRevision = metadataPage._projectDialogRevision
  const metadataConfirm = { currentTarget: { dataset: { step: 'confirm', dialogRevision: metadataConfirmRevision } } }
  const metadataConfigNameInput = (dialogRevision, value) => metadataPage.onProjectConfigNameInput({
    currentTarget: { dataset: { step: 'confirm', dialogRevision } },
    detail: { value },
  })
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision, '临时配置'), undefined,
    'valid configuration-name input does not return a boolean')
  assert.strictEqual(metadataPage.data.projectConfigName, '临时配置')
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision, '替换配置名'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigName, '替换配置名')
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision, ''), undefined)
  assert.strictEqual(metadataPage.data.projectConfigName, '')
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision, '左声道监听接法'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigName, '左声道监听接法')
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision - 1, '过期配置名'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigName, '左声道监听接法',
    'a stale configuration-name event cannot replace the current value')
  const metadataNoteInput = (dialogRevision, value) => metadataPage.onProjectConfigNoteInput({
    currentTarget: { dataset: { step: 'confirm', dialogRevision } },
    detail: { value },
  })
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision, 'abc'), undefined,
    'a valid note input callback does not return a boolean')
  assert.strictEqual(metadataPage.data.projectConfigNote, 'abc',
    'valid note input is retained in page data')
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision, '替换后的备注'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigNote, '替换后的备注',
    'replacing a note updates page data')
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision, ''), undefined)
  assert.strictEqual(metadataPage.data.projectConfigNote, '',
    'deleting the note to an empty value is retained in page data')
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision, '施工前复核输入端说明书'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigNote, '施工前复核输入端说明书')
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision - 1, '过期事件备注'), undefined,
    'an expired note input callback does not return a boolean')
  assert.strictEqual(metadataPage.data.projectConfigNote, '施工前复核输入端说明书',
    'an expired note event cannot overwrite the current value')
  assert.strictEqual(metadataPage.saveProjectTarget(metadataConfirm), true,
    'the project form saves a wiring record with its per-project name and note')
  assert.strictEqual(metadataPage.data.projectDialogStep, 'success')
  const savedProjectRecord = recordsApi.getProjectRecords(createdProjectId)[0]
  const savedProjectView = recordsApi.getProjectRecordView(savedProjectRecord, createdProjectId)
  assert.strictEqual(savedProjectView.title, '左声道监听接法')
  assert.strictEqual(savedProjectView.projectNote, '施工前复核输入端说明书')
  assert.strictEqual(savedProjectView.hasProjectMetadata, true)
  assert.strictEqual(metadataConfigNameInput(metadataConfirmRevision, '保存后过期配置'), undefined)
  assert.strictEqual(metadataNoteInput(metadataConfirmRevision, '保存后过期备注'), undefined)
  assert.strictEqual(metadataPage.data.projectConfigName, '左声道监听接法',
    'inputs from the completed save step cannot change configuration metadata')
  assert.strictEqual(metadataPage.data.projectConfigNote, '施工前复核输入端说明书',
    'inputs from the completed save step cannot change note metadata')
  metadataPage.onUnload()

  const legacyRuntime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const legacyPage = createPage(legacyRuntime)
  const legacyPayload = legacyPage.getRecordPayload()
  const legacyPreferences = { ...legacyPayload.preferences, viewMode: 'wiring', face: 'mating' }
  delete legacyPreferences.selections
  const legacyFavorite = recordsApi.saveRecord({ ...legacyPayload, preferences: legacyPreferences }, { favorite: true })
  const legacyProject = recordsApi.createProject('兼容记录变化项目')
  const legacyRecord = legacyProject && recordsApi.addRecordToProject({ ...legacyPayload,
    preferences: legacyPreferences,
  }, legacyProject.id)
  assert(legacyFavorite && legacyRecord && legacyProject)
  assert.strictEqual(legacyPage.saveToActiveProject(), true)
  const legacyTarget = legacyPage.data.projectProjects.find((project) => project.id === legacyProject.id)
  const legacyRevision = legacyPage._projectDialogRevision
  assert.strictEqual(legacyPage.selectProjectTarget({
    currentTarget: { dataset: { step: 'select', dialogRevision: legacyRevision, id: legacyTarget.id } },
  }), true)
  const legacyConfirm = { currentTarget: { dataset: { step: 'confirm', dialogRevision: legacyRevision } } }
  legacyRuntime.beforeStorageRead = (key) => {
    if (!legacyPage.data.projectSaving || key !== 'audioTool.records.v1') return
    legacyRuntime.beforeStorageRead = null
    legacyRuntime.storage.set('audioTool.records.v1',
      (legacyRuntime.storage.get('audioTool.records.v1') || []).filter((record) => record.id !== legacyRecord.id))
  }
  assert.strictEqual(legacyPage.saveProjectTarget(legacyConfirm), false,
    'a legacy-compatible record disappearing during forced refresh aborts the frozen save')
  assert.strictEqual(legacyPage.data.projectSaving, false)
  assert.strictEqual(legacyPage._projectSavePending, false)
  assert.strictEqual(legacyPage.data.projectSaveBlocked, true)
  assert(legacyPage.data.projectError.includes('兼容记录已变化'))
  assert.strictEqual(legacyPage.data.projectDialogStep, 'confirm')
  assert.deepStrictEqual(recordsApi.getProjectRecords(legacyProject.id), [],
    'the invalidated compatibility signature is not written to the project')
  assert.strictEqual(legacyPage.closeProjectDialog(true), true,
    'aborting a compatibility-record save leaves the dialog close action available')
  legacyPage.onUnload()
}

function testWiringResetStorageWarnings() {
  const missingStorageRuntime = createRuntime({ storageApiAvailable: false })
  const missingStoragePage = createPage(missingStorageRuntime)
  const missingStorageWarning = missingStoragePage.data.wiringStorageWarning
  assert(missingStorageWarning.includes('无法记住'))
  missingStoragePage.resetWiring()
  assert.strictEqual(missingStoragePage.data.wiringStorageWarning, missingStorageWarning,
    'reset must preserve the storage-unavailable warning when preferences cannot be written')
  assert.strictEqual(getPreferenceWriteCount(missingStorageRuntime), 0)
  missingStoragePage.onUnload()

  const failedStorageRuntime = createRuntime()
  const failedStoragePage = createPage(failedStorageRuntime)
  failedStorageRuntime.failStorageWrite = true
  failedStoragePage.resetWiring()
  assert(failedStoragePage.data.wiringStorageWarning.includes('保存失败'),
    'reset must retain the existing save-failure warning when the write throws')
  assert.strictEqual(getPreferenceWriteCount(failedStorageRuntime), 0)
  failedStoragePage.onUnload()
}

function testSelectorCloseGeometryAndHelpRemoval() {
  const runtime = createRuntime()
  const page = createPage(runtime)
  const report = startReport(page, runtime)
  report.success({ tempFilePath: '/tmp/help-cache.png' })
  page.closeResultReportPreview(true)
  const screenQueries = runtime.screenQueries
  const screenDraws = runtime.screenDraws
  const savedSelection = { ...page.data.selections }
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
  assert.strictEqual(page.data.selectorVisible, true)
  assert.strictEqual(page.data.selectorHelpVisible, undefined, 'the removed help panel has no page state')
  assert.strictEqual(runtime.screenQueries, screenQueries, 'the selector does not query the covered canvas')
  assert.strictEqual(runtime.screenDraws, screenDraws, 'the covered diagram stays hidden while the selector is open')
  assert.deepStrictEqual(page.data.selections, savedSelection)
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/help-cache.png')
  page.closeEndpointSelector(true)
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/help-cache.png')
  const wxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
  const wxss = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxss'), 'utf8')
  const sharedWxss = fs.readFileSync(require.resolve('../app.wxss'), 'utf8')
  const closeGlyphRule = /\.panel-close-icon::before,\.panel-close-icon::after\s*\{([^}]*)\}/s.exec(sharedWxss)
  const closeGlyphAfterRule = /(?:^|})\s*\.panel-close-icon::after\s*\{([^}]*)\}/s.exec(sharedWxss)
  const js = fs.readFileSync(require.resolve('../pages/audio-wiring/index.js'), 'utf8')
  assert(!wxml.includes('当前为默认示例；正式制作前，请核对并选择实际两端接口。'), 'removed the old full-page state reminder')
  assert(wxml.includes('role="button" aria-label="关闭接口选择"'), 'the selector close has an accessible label')
  assert(wxml.includes('class="panel-close-icon" aria-hidden="true"')
    && closeGlyphRule
    && /\bwidth:\s*18px\b/.test(closeGlyphRule[1])
    && /\bheight:\s*2px\b/.test(closeGlyphRule[1])
    && /\bbackground:\s*currentColor\b/.test(closeGlyphRule[1])
    && /\btransform:\s*translate\(-50%,-50%\) rotate\(45deg\)/.test(closeGlyphRule[1])
    && closeGlyphAfterRule
    && /\btransform:\s*translate\(-50%,-50%\) rotate\(-45deg\)/.test(closeGlyphAfterRule[1]),
  'the shared close glyph is CSS drawn and hidden from assistive technology')
  assert(!wxml.includes('selector-help') && !wxml.includes('识别说明'))
  assert(!wxml.includes('wiring-critical-notes') && !wxss.includes('.wiring-critical-notes')
    && !wxss.includes('.wiring-critical-note'),
  'the yellow critical-notes reminder is removed from the page without changing model notes')
  assert(wxml.includes('wx:if="{{wiringStorageWarning}}"') && wxss.includes('.wiring-storage-warning'),
    'storage failure warnings remain visible')
  assert(!wxss.includes('.selector-help-') && !js.includes('selectorHelpVisible')
    && !js.includes('openEndpointHelp') && !js.includes('closeEndpointHelp'),
  'removed selector help state, handlers, and styles together')
  assert(/\.selector-close\s*\{[^}]*width:\s*44px;[^}]*min-width:\s*44px;[^}]*max-width:\s*44px;[^}]*height:\s*44px;[^}]*min-height:\s*44px;[^}]*max-height:\s*44px;[^}]*flex:\s*0\s+0\s+44px;/s.test(wxss),
    'close target cannot shrink below its required 44 by 44 pixels')
  assert(/\.selector-title\s*\{[^}]*min-width:\s*0;[^}]*flex:\s*1\s+1\s+auto;/s.test(wxss),
    'long selector title yields width before the close target')
}

function finishReportDraw(runtime) {
  const callback = runtime.reportDrawCallbacks.shift()
  assert.strictEqual(typeof callback, 'function', 'report canvas should queue a draw completion')
  callback()
  const task = runtime.reportExports.at(-1)
  assert(task, 'report export should begin after drawing')
  return task
}

function startReport(page, runtime) {
  const previousCount = runtime.reportExports.length
  page.generateResultReportImage()
  assert.strictEqual(page.data.isGeneratingResultReport, true)
  const task = finishReportDraw(runtime)
  assert.strictEqual(runtime.reportExports.length, previousCount + 1)
  return task
}

function testSupportedOptionsAndCopy(page, runtime) {
  const { OUTPUT_OPTIONS, INPUT_OPTIONS, buildWiringText, getFixedWiringSelections } = require('../pages/audio-wiring/wiring-model')
  const { getWiringHitAreas } = require('../pages/audio-wiring/wiring-renderer')
  assert.strictEqual(page.data.outputId, 'xlrBalanced')
  assert.strictEqual(page.data.inputId, 'terminalBalanced')
  assert.strictEqual(page.data.supported, true)
  assert.strictEqual(page.data.outputSignalSummary, '平衡单声道')

  let supportedCount = 0
  const visibleInputOptions = INPUT_OPTIONS.filter((input) => !['rcaStereo', 'tsStereo'].includes(input.id))
  assert.strictEqual(visibleInputOptions.length, 7)
  OUTPUT_OPTIONS.forEach((output) => visibleInputOptions.forEach((input) => {
    choose(page, 'output', output.id)
    choose(page, 'input', input.id)
    const pair = output.id + '|' + input.id
    assert.strictEqual(page.data.wiringStatus, 'ready', pair)
    assert.strictEqual(page.data.supported, true, pair)
    assert(page._wiringModel.connections.length > 0, pair + ' has a fixed wiring plan')
    assert.deepStrictEqual(page.data.selections, getFixedWiringSelections(output.id, input.id), pair)
    assert.deepStrictEqual(page._wiringModel.requirements, [], pair + ' has no confirmation requirements')
    supportedCount += 1
  }))
  assert.strictEqual(supportedCount, 49, 'the visible 7 × 7 selector combinations are ready')

  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'rcaMono')
  assert.strictEqual(page.data.outputSignalSummary, '立体声非平衡')
  assert.strictEqual(page.data.outputSignalPortLabel, '立体声模拟 L/R')
  assert.strictEqual(page.data.outputSignalTypeLabel, '非平衡')
  assert.strictEqual(page.data.inputEndpoint.channelCount, 2,
    'a stereo output automatically selects two physical RCA inputs')
  assert(!page.data.outputSignalPortLabel.includes('LINE'))
  assert(page._wiringModel.output.signalLabel.includes('L/R'))
  page.copyConnection()
  assert.strictEqual(runtime.clipboard.at(-1), buildWiringText(page._wiringModel))

  const areas = getWiringHitAreas(page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', showTitle: false })
  assert(Array.isArray(areas[0].pathPoints) && areas[0].pathPoints.length >= 2,
    'Canvas exposes the complete physical wire path as its hit target')
  const point = pointOnArea(areas[0])
  page.onDiagramTouchStart({ touches: [{ x: point.x, y: point.y, pageX: point.x + 32, pageY: point.y + 480 }] })
  page.onDiagramTouchEnd({ changedTouches: [{ x: point.x, y: point.y, pageX: point.x + 32, pageY: point.y + 480 }] })
  assert.strictEqual(page.data.selectedConnection.id, areas[0].id)
}

function testFixedWiringRules(page, runtime) {
  const { buildWiringText, getWiringModel, getFixedWiringSelections } = require('../pages/audio-wiring/wiring-model')
  const { getWiringHitAreas } = require('../pages/audio-wiring/wiring-renderer')
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(page.data.supported, true)
  assert.deepStrictEqual(page.data.selections, { outputMode: 'coldReturn' })
  assert.deepStrictEqual(page._wiringModel.connections.map((wire) => wire.fromPin + '>' + wire.toPin), ['2>T', '3>S', '1>S'])
  assert(page.data.criticalNotes.some((note) => note.includes('输入端汇接')))
  const staleColdOpen = getWiringModel('xlrBalanced', 'tsMono', { outputMode: 'coldOpen' })
  assert.strictEqual(staleColdOpen.status, 'ready')
  assert.deepStrictEqual(staleColdOpen.connections.map((wire) => wire.fromPin + '>' + wire.toPin), ['2>T', '3>S', '1>S'])
  assert.deepStrictEqual(staleColdOpen.requirements, [])
  page.copyConnection()
  const coldReturnText = buildWiringText(page._wiringModel)
  assert.strictEqual(runtime.clipboard.at(-1), coldReturnText)
  assert.strictEqual(coldReturnText.split('\n').filter((line) => line.startsWith('- ')).length, 3)

  const reportTextStart = runtime.reportTexts.length
  const coldReturnExport = startReport(page, runtime)
  const coldReturnReportText = runtime.reportTexts.slice(reportTextStart).join('')
  assert(coldReturnReportText.includes('仅在两台设备手册允许时施工。'))
  assert(coldReturnReportText.includes('冷端') && coldReturnReportText.includes('汇接'))
  assert(!coldReturnReportText.includes(page.data.criticalNotes[0]),
    'compact share keeps short applicable conditions without repeating long critical notes')
  coldReturnExport.success({ tempFilePath: '/tmp/cold-return.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/cold-return.png')
  page.closeResultReportPreview(true)

  const areas = getWiringHitAreas(page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', showTitle: false })
  const point = pointOnArea(areas[0])
  page.onDiagramTap({ detail: point })
  assert(page.data.selectedConnection)

  const canvasConnection = page._wiringModel.connections[1]
  const originalConnections = JSON.stringify(page._wiringModel.connections)
  const writesBeforeCanvasSelection = getPreferenceWriteCount(runtime)
  const vibrationsBeforeCanvasSelection = runtime.vibrations
  const canvasAreas = getWiringHitAreas(page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', selectedId: '', showTitle: false })
  const canvasArea = canvasAreas.find((area) => area.id === canvasConnection.id)
  assert(canvasArea, 'every visible connection has a Canvas hit target')
  const canvasPoint = pointOnArea(canvasArea)
  page.onDiagramTap({ detail: canvasPoint })
  assert.strictEqual(page.data.selectedId, canvasConnection.id)
  assert.strictEqual(page.data.selectedConnection.mappingText,
    `${canvasConnection.fromLabel} → ${canvasConnection.toLabel}`,
    'tapping the visible Canvas wire selects its existing model connection')
  page.onDiagramTap({ detail: canvasPoint })
  assert.strictEqual(page.data.selectedId, '', 'tapping the selected Canvas wire again clears its emphasis')
  assert.strictEqual(page.data.selectedConnection, null)
  assert.strictEqual(runtime.vibrations, vibrationsBeforeCanvasSelection + 2,
    'Canvas wire selection and toggle keep the established light haptic feedback')
  assert.strictEqual(getPreferenceWriteCount(runtime), writesBeforeCanvasSelection,
    'wire selection does not change saved endpoint preferences')
  assert.strictEqual(JSON.stringify(page._wiringModel.connections), originalConnections,
    'wire selection preserves the fixed electrical mapping and connection order')

  choose(page, 'input', 'rcaMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.deepStrictEqual(page.data.selections, { outputMode: 'coldReturn' })
  assert.strictEqual(page._wiringModel.connections.length, 3,
    'a balanced mono output uses one physical RCA input without a double-head selector option')
  assert.strictEqual(getWiringModel('xlrBalanced', 'rcaMono', { outputMode: 'coldOpen' }).status, 'ready',
    'stale cold-open values cannot alter the fixed route')
  const legacyDualModel = getWiringModel('xlrBalanced', 'rcaStereo', {
    outputMode: 'coldReturn', destinationChannel: 'both',
  })
  assert.strictEqual(legacyDualModel.status, 'ready')
  assert.strictEqual(legacyDualModel.connections.length, 6,
    'the hidden legacy dual-RCA model remains available for existing records')

  runtime.deferNextScreenQuery = true
  page.renderDiagram()
  assert.strictEqual(runtime.pendingScreenQueries.length, 1)
  const staleExport = startReport(page, runtime)
  choose(page, 'input', 'terminalBalanced')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(page.data.selectedId, '')
  assert.strictEqual(page.data.selectedConnection, null)
  assert.strictEqual(page.data.resultReportImagePath, '')
  const drawsAfterSelection = runtime.screenDraws
  runtime.resolveNextScreenQuery()
  assert.strictEqual(runtime.screenDraws, drawsAfterSelection,
    'endpoint changes invalidate the old screen canvas query')
  const mutationsBeforeStaleExport = page.mutationCount
  staleExport.success({ tempFilePath: '/tmp/stale-fixed-route.png' })
  assert.strictEqual(page.data.resultReportImagePath, '')
  assert.strictEqual(page.mutationCount, mutationsBeforeStaleExport,
    'endpoint changes invalidate an in-flight report export')

  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.deepStrictEqual(page.data.selections, { sourceChannel: 'both' })
  assert.deepStrictEqual(page._wiringModel.unconnectedPins, [])
  assert.deepStrictEqual(page._wiringModel.connections.map((wire) => `${wire.fromPin}>${wire.toPin}`),
    ['T>L·T', 'R>R·T', 'S>L·S', 'S>R·S'])

  choose(page, 'output', 'rcaMono')
  choose(page, 'input', 'tsStereo')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(page.data.inputId, 'tsMono', 'legacy dual-input option events resolve to the physical TS input')
  assert.deepStrictEqual(page.data.selections, {})
  assert.strictEqual(page._wiringModel.connections.length, 2)
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'rcaStereo')
  assert.strictEqual(page.data.inputId, 'rcaMono', 'legacy double-RCA events resolve to the physical RCA input')
  assert.deepStrictEqual(page.data.selections, { outputMode: 'coldReturn' })
  assert.strictEqual(page._wiringModel.connections.length, 3)
  assert.strictEqual(runtime.storage.get('audioWiringPreferencesV1').inputId, 'rcaMono',
    'a deliberate legacy event writes the current canonical preference')
  choose(page, 'input', 'terminalBalanced')
  assert.deepStrictEqual(page.data.selections, {},
    'changing endpoint IDs recomputes only applicable fixed record-identity fields')

  const wxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
  const js = fs.readFileSync(require.resolve('../pages/audio-wiring/index.js'), 'utf8')
  assert(!wxml.includes('{{criticalNotes}}'), 'the yellow critical-notes copy is not rendered on the page')
  assert(wxml.includes('wiring-route-guide'))
  assert(!/wiring-requirement|needs-choice|selectWiringRequirement|clearWiringRequirement/.test(wxml))
  assert(!/selectWiringRequirement|clearWiringRequirement/.test(js),
    'the page no longer carries confirmation handlers')
  assert.strictEqual(page.data.requirements, undefined, 'the page data has no confirmation-card state')
  assert.strictEqual(page.selectWiringRequirement, undefined)
  assert.strictEqual(page.clearWiringRequirement, undefined)
  assert.deepStrictEqual(getFixedWiringSelections('', 'tsMono'), {},
    'incomplete endpoint IDs do not create a routing or record identity')
}

function testScreenCanvasApiAndResize(page, runtime) {
  assert(runtime.screenDraws > 0, 'the 2D screen renderer should draw the initial diagram')
  const { getModelPhotoSpecs } = require('../pages/audio-wiring/wiring-photos')
  const photoSpecs = getModelPhotoSpecs(page._wiringModel)
  const photoSpecsByPath = new Map(photoSpecs.map((spec) => [spec.path, spec]))
  assert(runtime.screenPhotoDraws > 0, 'the default solder diagram draws its complete endpoint photos')
  assert((runtime.screenImages || []).every((args) => args.length === 5),
    'screen photos use full-source drawImage calls with no source crop rectangle')
  ;(runtime.screenImages || []).forEach((args) => {
    const spec = photoSpecsByPath.get(args[0] && args[0]._src)
    assert(spec, 'the screen draws only loaded solder photos for the current model')
    assert(Math.abs((args[3] / args[4]) - (spec.width / spec.height)) < 1e-8,
      'the screen preserves each complete photo’s source aspect ratio')
  })
  assert(!(runtime.screenClips || []).some((call) => call[0] === 'clip'),
    'complete solder photos are not clipped to cropped detail rectangles')
  assert.strictEqual(runtime.reportContextIds.length, 0)
  assert.deepStrictEqual(runtime.transforms.at(-1), [2, 0, 0, 2, 0, 0])
  assert.strictEqual(runtime.screenCanvasNode.width, Math.round(page.data.diagramCanvasWidth * 2))
  assert.strictEqual(runtime.screenCanvasNode.height, Math.round(page.data.diagramCanvasHeight * 2))
  assert.strictEqual(runtime.scaleCalls, 0, 'DPR transform must not accumulate with scale()')
  assert(runtime.screenTexts.some((item) => /(?:500|600) /.test(item.font)), 'renderer font assignment must reach the native context')
  assert(!runtime.reportContextIds.includes('wiringDiagramCanvas'))

  const mutationsBeforeStableRedraw = page.mutationCount
  page.renderDiagram()
  assert.strictEqual(page.mutationCount, mutationsBeforeStableRedraw, 'a successful stable redraw must not write unchanged diagramError')

  runtime.measuredWidth = 287
  const mutationsBeforeResize = page.mutationCount
  page.onResize()
  assert.strictEqual(page.mutationCount, mutationsBeforeResize + 1, 'a size-changing resize should write the new measured canvas dimensions once')
  assert.strictEqual(page.data.diagramCanvasWidth, 287)
  assert.strictEqual(runtime.screenCanvasNode.width, 574)
  assert(runtime.transforms.every((value) => value[0] === 2 && value[3] === 2))
}

async function testPhotoRotationCanvasForwarding() {
  const runtime = createRuntime()
  const page = createPage(runtime)
  choose(page, 'output', 'stereo635')
  choose(page, 'input', 'terminalBalanced')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(page.data.outputId, 'stereo635')
  assert.strictEqual(page.data.inputId, 'terminalBalanced')

  runtime.screenCanvasCalls.length = 0
  page.renderDiagram()
  await new Promise((resolve) => setImmediate(resolve))
  assertCanvasPhotoRotationScopes(runtime.screenCanvasCalls, 'screen stereo635 → terminal drawing', 3)
  assert.strictEqual(runtime.screenCanvasCalls.filter((call) => call[0] === 'drawImage').length, 3,
    'the rotated screen diagram draws its stereo plug and both physical terminal inputs once')

  runtime.reportCanvasCalls.length = 0
  const reportTask = startReport(page, runtime)
  assertCanvasPhotoRotationScopes(runtime.reportCanvasCalls, 'report stereo635 → terminal drawing', 3)
  assert.strictEqual(runtime.reportCanvasCalls.filter((call) => call[0] === 'drawImage').length, 3,
    'the rotated share report draws its stereo plug and both physical terminal inputs once')
  reportTask.success({ tempFilePath: '/tmp/rotated-photo-wiring.png' })
  page.closeResultReportPreview(true)
  page.onUnload()
}

function testLegacyDualInputPreferenceAliases() {
  const storageKey = 'audioWiringPreferencesV1'
  const { OUTPUT_OPTIONS } = require('../pages/audio-wiring/wiring-model')
  const cases = [
    ['rcaStereo', 'rcaMono'],
    ['tsStereo', 'tsMono'],
  ]
  OUTPUT_OPTIONS.forEach((output) => cases.forEach(([legacyId, visibleId]) => {
    const preferences = {
      version: 1,
      outputId: output.id,
      inputId: legacyId,
      manualSelected: { output: true, input: true },
      viewMode: 'wiring',
      face: 'mating',
    }
    const runtime = createRuntime({ storage: { [storageKey]: preferences } })
    const page = createPage(runtime)
    assert.strictEqual(page.data.outputId, output.id)
    assert.strictEqual(page.data.inputId, visibleId, `${output.id} restores ${legacyId} as ${visibleId}`)
    assert.strictEqual(page.data.inputEndpoint.id, visibleId)
    assert.strictEqual(page.data.wiringStatus, 'ready')
    assert.strictEqual(page.data.supported, true)
    assert.deepStrictEqual(page.data.manualSelected, { output: true, input: true })
    assert.strictEqual(page.data.showRestoredHint, true)
    const expectedConnectionCount = ['stereo35', 'stereo635'].includes(output.id)
      ? 4
      : ['xlrBalanced', 'trsBalanced', 'terminalBalanced'].includes(output.id) ? 3 : 2
    assert.strictEqual(page._wiringModel.connections.length, expectedConnectionCount,
      `${output.id} restores ${legacyId} using the current single- or dual-head routing`)
    assert.strictEqual(page.data.inputEndpoint.channelCount === 2,
      ['stereo35', 'stereo635'].includes(output.id),
    `${output.id} determines whether the physical ${visibleId} input has one or two heads`)
    assert.strictEqual(getPreferenceWriteCount(runtime), 0,
      `loading ${legacyId} for ${output.id} does not rewrite the old preference`)
    assert.deepStrictEqual(runtime.storage.get(storageKey), preferences)

    page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    const selectorIds = page.data.selectorOptions.map((option) => option.id)
    assert(selectorIds.includes(visibleId), `${visibleId} remains available for the restored selection`)
    assert(!selectorIds.includes(legacyId), `${legacyId} is not shown as a separate input choice`)
    page.closeEndpointSelector(true)
    page.onUnload()
  }))
}

function testLegacyDualRecordIsPreservedAndNotReused() {
  const recordsApi = require('../utils/records')
  const storageKey = 'audioWiringPreferencesV1'
  const runtime = createRuntime()
  assert.strictEqual(recordsApi.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  const legacyPreferences = {
    version: 1,
    outputId: 'stereo35',
    inputId: 'rcaStereo',
    manualSelected: { output: true, input: true },
    viewMode: 'wiring',
    face: 'mating',
    selections: { sourceChannel: 'both', destinationChannel: 'both' },
  }
  const oldRecord = recordsApi.saveRecord({
    module: 'audioWiring',
    title: '历史双 RCA 记录',
    summary: '历史摘要保持原样',
    resultText: '历史正文保持原样',
    preferences: legacyPreferences,
  }, { favorite: true })
  assert(oldRecord)
  const oldRecordSnapshot = JSON.parse(JSON.stringify(oldRecord))
  const oldPreferences = {
    version: 1,
    outputId: 'stereo35',
    inputId: 'rcaStereo',
    manualSelected: { output: true, input: true },
    viewMode: 'wiring',
    face: 'mating',
  }
  runtime.storage.set(storageKey, oldPreferences)

  const page = createPage(runtime)
  assert.strictEqual(page.data.inputId, 'rcaMono')
  assert.strictEqual(page.data.inputEndpoint.channelCount, 2)
  assert.strictEqual(page.data.currentFavorite, false,
    'the newly canonical physical RCA plan does not inherit the hidden legacy record identity')
  assert.strictEqual(getPreferenceWriteCount(runtime), 0)
  assert.deepStrictEqual(runtime.storage.get(storageKey), oldPreferences)
  const currentPayload = page.getRecordPayload()
  assert.strictEqual(currentPayload.preferences.inputId, 'rcaMono')
  assert.notDeepStrictEqual(currentPayload.preferences, oldRecordSnapshot.preferences)
  assert.strictEqual(recordsApi.getRecordByPayload(currentPayload), null,
    'a current canonical payload cannot resolve to the old double-RCA record')

  assert.strictEqual(page.toggleCurrentFavorite(), true)
  const snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  const preservedOld = snapshot.favorites.find((record) => record.id === oldRecord.id)
  const currentFavorite = recordsApi.getFavoriteByPayload(currentPayload)
  assert.strictEqual(recordsApi.getRecordByPayload(currentPayload), null,
    'a standalone wiring favorite is not promoted to a project calculation record')
  assert.deepStrictEqual(preservedOld, oldRecordSnapshot,
    'using the new canonical plan leaves historical text, preferences, and favorite untouched')
  assert(currentFavorite && currentFavorite.id !== oldRecord.id)
  assert.strictEqual(currentFavorite.preferences.inputId, 'rcaMono')

  page.onUnload()
  assert.strictEqual(recordsApi.removeFavorite(oldRecord.id), true)
  assert.strictEqual(recordsApi.removeFavorite(currentFavorite.id), true)
  const afterCleanup = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  assert.strictEqual(afterCleanup.records.length, 0)
  assert.strictEqual(afterCleanup.favorites.length, 0)
}

function testCanvasRemountAndModalRecovery(page, runtime) {
  const firstNodeId = runtime.screenCanvasNode.id
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.supported, true)
  assert.strictEqual(page.data.wiringStatus, 'ready')
  assert.strictEqual(runtime.screenCanvasNode.id, firstNodeId,
    'known routes stay on the same ready canvas without a confirmation-state unmount')
  choose(page, 'input', 'terminalBalanced')
  assert.strictEqual(page.data.supported, true)
  assert.strictEqual(runtime.screenCanvasNode.id, firstNodeId)

  runtime.deferNextScreenQuery = true
  page.renderDiagram()
  assert.strictEqual(runtime.pendingScreenQueries.length, 1)
  const queriesBeforeSheet = runtime.screenQueries
  const drawsBeforeSheet = runtime.screenDraws
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
  assert.strictEqual(page.data.selectorVisible, true)
  page.renderDiagram()
  assert.strictEqual(runtime.screenQueries, queriesBeforeSheet, 'render requests must not query while selector sheet is open')
  assert.strictEqual(runtime.screenDraws, drawsBeforeSheet, 'screen canvas must not draw while selector sheet is open')
  page.closeEndpointSelector(true)
  assert.strictEqual(page.data.selectorVisible, false)
  assert(runtime.screenQueries > queriesBeforeSheet, 'closing selector must requery and redraw the canvas')
  assert(runtime.screenDraws > drawsBeforeSheet)
  const drawsAfterClose = runtime.screenDraws
  runtime.resolveNextScreenQuery()
  assert.strictEqual(runtime.screenDraws, drawsAfterClose, 'query started before opening selector must not draw after it closes')
  const wxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
  assert(wxml.includes('<canvas type="2d" id="wiringDiagramCanvas"'))
  assert(wxml.includes('hidden="{{selectorVisible || resultReportPreviewVisible || projectDialogVisible || diagramError}}"'))
  assert(wxml.includes('style="height:{{diagramCanvasHeight}}px;"'))
}

function testStaleQueriesAndVisibility() {
  const runtime = createRuntime()
  require('../pages/audio-wiring/index')
  const page = createPage(runtime)
  runtime.deferNextScreenQuery = true
  page.renderDiagram()
  assert.strictEqual(runtime.pendingScreenQueries.length, 1)
  const drawsBeforeHide = runtime.screenDraws
  page.onHide()
  runtime.resolveNextScreenQuery()
  assert.strictEqual(runtime.screenDraws, drawsBeforeHide, 'late query after hide must not draw')
  page.onShow()
  assert(runtime.screenDraws > drawsBeforeHide, 'onShow must requery and redraw')

  runtime.deferNextScreenQuery = true
  page.renderDiagram()
  const drawsBeforeSwitch = runtime.screenDraws
  page.onResize()
  const drawsAfterLatest = runtime.screenDraws
  assert(drawsAfterLatest > drawsBeforeSwitch, 'latest resize query should draw')
  runtime.resolveNextScreenQuery()
  assert.strictEqual(runtime.screenDraws, drawsAfterLatest, 'late query after a fast resize must be ignored')

  runtime.deferNextScreenQuery = true
  page.renderDiagram()
  const drawsBeforeUnload = runtime.screenDraws
  page.onUnload()
  const mutationsBeforeLate = page.mutationCount
  runtime.resolveNextScreenQuery()
  assert.strictEqual(runtime.screenDraws, drawsBeforeUnload)
  assert.strictEqual(page.mutationCount, mutationsBeforeLate, 'late query after unload must not write page state')
}

function testDrawingFailureRecovery(page, runtime) {
  runtime.throwNextScreenContext = true
  page.renderDiagram()
  assert.strictEqual(page.data.diagramError, '接线图暂时无法显示')
  const queriesBeforeRetry = runtime.screenQueries
  page.retryDiagram()
  assert.strictEqual(page.data.diagramError, '')
  assert(runtime.screenQueries > queriesBeforeRetry, 'retry must reacquire the 2D canvas node')
}

function testExportLifecycle(page, runtime) {
  const success = startReport(page, runtime)
  const pendingExportCount = runtime.reportExports.length
  page.generateResultReportImage()
  assert.strictEqual(runtime.reportExports.length, pendingExportCount)
  success.success({ tempFilePath: '/tmp/wiring-success.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/wiring-success.png')
  assert.strictEqual(page.data.resultReportPreviewVisible, true)
  const queriesDuringPreview = runtime.screenQueries
  const drawsDuringPreview = runtime.screenDraws
  page.renderDiagram()
  assert.strictEqual(runtime.screenQueries, queriesDuringPreview, 'render requests must not query while report preview is open')
  assert.strictEqual(runtime.screenDraws, drawsDuringPreview, 'screen canvas must stay hidden while report preview is open')
  const queriesWhilePreviewOpen = runtime.screenQueries
  page.closeResultReportPreview(true)
  assert(runtime.screenQueries > queriesWhilePreviewOpen, 'closing report preview must restore the 2D screen diagram')
  page.generateResultReportImage()
  assert.strictEqual(page.data.resultReportPreviewVisible, true)
  page.previewResultReportImage()
  page.saveResultReportImage()
  page.shareResultReportImage()
  assert.strictEqual(runtime.previews.at(-1).current, '/tmp/wiring-success.png')
  assert.strictEqual(runtime.saves.at(-1), '/tmp/wiring-success.png')
  assert.strictEqual(runtime.shares.at(-1).path, '/tmp/wiring-success.png')

  page.closeResultReportPreview(true)
  page.onHide()
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/wiring-success.png', 'successful image should survive hide')
  const hiddenMutations = page.mutationCount
  assert.strictEqual(page.generateResultReportImage(), false, 'cached report generation is ignored while hidden')
  assert.strictEqual(page.mutationCount, hiddenMutations)
  page.onShow()
  page.generateResultReportImage()
  assert.strictEqual(page.data.resultReportPreviewVisible, true, 'cached image should reopen after returning to the page')
  page.closeResultReportPreview(true)
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  page.selectEndpointOption({ currentTarget: { dataset: { id: 'invalid-option-id' } } })
  assert.strictEqual(page.data.selectorVisible, true, 'invalid selector events retain the mask through the close animation')
  assert.strictEqual(page.data.selectorClosing, true)
  assert.strictEqual(page.data.resultReportImagePath, '', 'invalid selector events should invalidate a cached export')
  page.closeEndpointSelector(true)

  assert.strictEqual(page.data.resultReportImagePath, '')
  const failed = startReport(page, runtime)
  failed.fail({ errMsg: 'simulated export failure' })
  assert.strictEqual(page.data.isGeneratingResultReport, false)
  assert.strictEqual(page.data.resultReportImagePath, '')
  const retry = startReport(page, runtime)
  retry.success({ tempFilePath: '/tmp/wiring-retry.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/wiring-retry.png')

  page.closeResultReportPreview(true)
  choose(page, 'output', 'rcaMono')
  choose(page, 'input', 'tsMono')
  const oldTask = startReport(page, runtime)
  choose(page, 'output', 'xlrBalanced')
  choose(page, 'input', 'terminalBalanced')
  const currentTask = startReport(page, runtime)
  const beforeOldCallback = page.mutationCount
  oldTask.success({ tempFilePath: '/tmp/stale.png' })
  assert.strictEqual(page.mutationCount, beforeOldCallback)
  currentTask.success({ tempFilePath: '/tmp/current.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/current.png')

  page.closeResultReportPreview(true)
  choose(page, 'output', 'rcaMono')
  choose(page, 'input', 'tsMono')
  const hiddenTask = startReport(page, runtime)
  page.onHide()
  const beforeHiddenCallback = page.mutationCount
  hiddenTask.success({ tempFilePath: '/tmp/hidden-stale.png' })
  assert.strictEqual(page.mutationCount, beforeHiddenCallback)
  page.onShow()
  page.closeResultReportPreview(true)
  const unloadTask = startReport(page, runtime)
  page.onUnload()
  const beforeUnloadCallback = page.mutationCount
  unloadTask.success({ tempFilePath: '/tmp/unload-stale.png' })
  assert.strictEqual(page.mutationCount, beforeUnloadCallback)
  assert.strictEqual(page.generateResultReportImage(), false, 'cached report generation is ignored after unload')
  assert.strictEqual(page.mutationCount, beforeUnloadCallback)
  assert.strictEqual(runtime.removedThemeHandlers.length, 1)
  assert(runtime.reportContextIds.every((id) => id === 'resultReportCanvas'), 'export continues through shared legacy canvas')
}

function testReportPreviewCloseAnimationRaces() {
  const originalSetTimeout = global.setTimeout
  const originalClearTimeout = global.clearTimeout
  const timers = new Map()
  const cleared = []
  const delays = []
  let nextTimerId = 0
  global.setTimeout = (callback, delay) => {
    const id = ++nextTimerId
    timers.set(id, callback)
    delays.push(delay)
    return id
  }
  global.clearTimeout = (id) => {
    cleared.push(id)
    timers.delete(id)
  }
  try {
    const runtime = createRuntime()
    const page = createPage(runtime)
    const report = startReport(page, runtime)
    report.success({ tempFilePath: '/tmp/animated-close.png' })
    const wxml = fs.readFileSync(require.resolve('../templates/result-report-preview.wxml'), 'utf8')
    const pageWxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
    assert(wxml.includes('bindtap="closeResultReportPreview"'), 'both mask and close button use the guarded close action')
    assert(pageWxml.includes("resultReportPreviewClosing ? 'result-report-preview-closing'"))

    const event = { currentTarget: { dataset: { action: 'close' } }, detail: { x: 18, y: 22, timeStamp: 401 } }
    const vibrationsBefore = runtime.vibrations
    assert.strictEqual(page.closeResultReportPreview(event), true)
    assert.strictEqual(page.data.resultReportPreviewVisible, true,
      'a tap event object starts the animation instead of being treated as an immediate-close flag')
    assert.strictEqual(page.data.resultReportPreviewClosing, true)
    assert.deepStrictEqual(delays, [320])
    assert.strictEqual(runtime.vibrations, vibrationsBefore + 1)
    const firstTimer = nextTimerId
    assert.strictEqual(page.closeResultReportPreview(event), false, 'repeated taps do not schedule duplicate close timers')
    assert.strictEqual(nextTimerId, firstTimer)
    assert.strictEqual(page.previewResultReportImage(), false)
    assert.strictEqual(page.shareResultReportImage(), false)
    assert.strictEqual(page.saveResultReportImage(), false)
    assert.strictEqual(runtime.previews.length + runtime.shares.length + runtime.saves.length, 0,
      'report actions stay disabled while the closing sheet covers the page')

    const staleAfterReopen = timers.get(firstTimer)
    page.generateResultReportImage()
    assert.strictEqual(page.data.resultReportPreviewVisible, true)
    assert.strictEqual(page.data.resultReportPreviewClosing, false,
      'opening the cached preview cancels the close transition')
    assert(cleared.includes(firstTimer))
    staleAfterReopen()
    assert.strictEqual(page.data.resultReportPreviewVisible, true,
      'the cleared close callback cannot close a reopened preview')

    page.closeResultReportPreview(event)
    const staleAfterEndpointChange = timers.get(nextTimerId)
    const endpointTimer = nextTimerId
    page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    assert.strictEqual(page.data.resultReportPreviewVisible, false)
    assert.strictEqual(page.data.resultReportPreviewClosing, false)
    assert(cleared.includes(endpointTimer), 'endpoint changes cancel an active preview close timer')
    staleAfterEndpointChange()
    assert.strictEqual(page.data.resultReportPreviewVisible, false)
    page.closeEndpointSelector(true)

    page.generateResultReportImage()
    page.closeResultReportPreview(event)
    const finishTimer = nextTimerId
    const finishClose = timers.get(finishTimer)
    const drawsBeforeFinish = runtime.screenDraws
    finishClose()
    assert.strictEqual(page.data.resultReportPreviewVisible, false)
    assert.strictEqual(page.data.resultReportPreviewClosing, false)
    assert(runtime.screenDraws > drawsBeforeFinish, 'the diagram redraws after the current close animation finishes')

    page.generateResultReportImage()
    page.closeResultReportPreview(event)
    const hiddenTimer = nextTimerId
    const finishAfterHide = timers.get(hiddenTimer)
    page.onHide()
    assert.strictEqual(page.data.resultReportPreviewVisible, false, 'hide immediately completes a closing preview')
    assert.strictEqual(page.data.resultReportPreviewClosing, false)
    assert.strictEqual(page.data.resultReportImagePath, '/tmp/animated-close.png',
      'hide preserves the completed image cache')
    assert(cleared.includes(hiddenTimer))
    const hiddenMutations = page.mutationCount
    finishAfterHide()
    assert.strictEqual(page.mutationCount, hiddenMutations, 'a stale close timer cannot mutate after hide')

    page.onShow()
    page.generateResultReportImage()
    page.closeResultReportPreview(event)
    const unloadTimer = nextTimerId
    const finishAfterUnload = timers.get(unloadTimer)
    page.onUnload()
    assert(cleared.includes(unloadTimer))
    const unloadMutations = page.mutationCount
    finishAfterUnload()
    assert.strictEqual(page.mutationCount, unloadMutations, 'a stale close timer cannot set page data after unload')
    assert.strictEqual(page.generateResultReportImage(), false,
      'an unloaded page cannot reopen a cached preview')
    assert.strictEqual(page.mutationCount, unloadMutations)
  } finally {
    global.setTimeout = originalSetTimeout
    global.clearTimeout = originalClearTimeout
  }
}

function testEndpointSelectorAnimationRaces() {
  const originalSetTimeout = global.setTimeout
  const originalClearTimeout = global.clearTimeout
  const timers = new Map()
  const cleared = []
  const delays = []
  let nextTimerId = 0
  global.setTimeout = (callback, delay) => {
    const id = ++nextTimerId
    timers.set(id, callback)
    delays.push(delay)
    return id
  }
  global.clearTimeout = (id) => {
    cleared.push(id)
    timers.delete(id)
  }
  try {
    const runTimer = (id) => {
      const callback = timers.get(id)
      assert.strictEqual(typeof callback, 'function', 'an active selector close timer should exist')
      timers.delete(id)
      callback()
    }
    const wxml = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxml'), 'utf8')
    const wxss = fs.readFileSync(require.resolve('../pages/audio-wiring/index.wxss'), 'utf8')
    assert(wxml.includes("selectorClosing ? 'selector-closing' : 'selector-opening'"))
    assert(wxss.includes('wiring-selector-mask-in 320ms')
      && wxss.includes('wiring-selector-mask-out 320ms')
      && wxss.includes('wiring-selector-panel-in 320ms')
      && wxss.includes('wiring-selector-panel-out 320ms'),
    'selector mask and panel animate in both directions over 320ms')
    assert(wxss.includes('@media (prefers-reduced-motion: reduce)')
      && wxss.includes('animation-duration: 1ms;'),
    'selector transitions reduce to a near-instant change for reduced-motion users')

    const runtime = createRuntime()
    const page = createPage(runtime)
    const closeTap = { currentTarget: { dataset: { source: 'close' } }, detail: { x: 17, y: 19, timeStamp: 110 } }
    const maskTap = { currentTarget: { dataset: { source: 'mask' } }, detail: { x: 8, y: 9, timeStamp: 111 } }
    const outputBefore = page.data.outputId
    const drawsBeforeOpen = runtime.screenDraws
    assert.strictEqual(page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } }), true)
    assert.strictEqual(page.data.selectorVisible, true)
    assert.strictEqual(page.data.selectorClosing, false)
    assert.strictEqual(runtime.screenDraws, drawsBeforeOpen, 'the covered canvas remains paused during selector entry')
    assert.strictEqual(page.closeEndpointSelector(closeTap), true,
      'a close-button event starts the animated close instead of being treated as immediate')
    assert.strictEqual(page.data.selectorVisible, true)
    assert.strictEqual(page.data.selectorClosing, true)
    assert.deepStrictEqual(delays, [320])
    const firstCloseTimer = nextTimerId
    const staleFirstClose = timers.get(firstCloseTimer)
    assert.strictEqual(page.closeEndpointSelector(maskTap), false, 'repeated close events cannot start a second timer')
    assert.strictEqual(nextTimerId, firstCloseTimer)
    const writesWhileClosing = getPreferenceWriteCount(runtime)
    assert.strictEqual(page.selectEndpointOption({ currentTarget: { dataset: { id: 'stereo35' } } }), false,
      'endpoint rows are inert while the selector is exiting')
    assert.strictEqual(page.data.outputId, outputBefore)
    assert.strictEqual(getPreferenceWriteCount(runtime), writesWhileClosing)

    assert.strictEqual(page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } }), true,
      'reopening during close starts a fresh selector session')
    assert(cleared.includes(firstCloseTimer))
    staleFirstClose()
    assert.strictEqual(page.data.selectorVisible, true, 'a stale close timer cannot close the reopened selector')
    assert.strictEqual(page.data.selectorSide, 'input')
    assert.strictEqual(page.data.selectorClosing, false)

    const writesBeforeCurrent = getPreferenceWriteCount(runtime)
    assert.strictEqual(page.selectEndpointOption({ currentTarget: { dataset: { id: page.data.inputId } } }), true,
      'selecting the currently shown endpoint is accepted')
    assert.strictEqual(page.data.selectorVisible, true)
    assert.strictEqual(page.data.selectorClosing, true)
    assert.strictEqual(page.data.manualSelected.input, true,
      'manual selection state updates before the close animation ends')
    assert.strictEqual(getPreferenceWriteCount(runtime), writesBeforeCurrent + 1,
      'the selected endpoint preference is persisted before its exit animation completes')
    assert.strictEqual(page.selectEndpointOption({ currentTarget: { dataset: { id: 'rcaMono' } } }), false,
      'a second option tap cannot replace a selection during the close animation')
    const currentSelectionTimer = nextTimerId
    runTimer(currentSelectionTimer)
    assert.strictEqual(page.data.selectorVisible, false)
    assert.strictEqual(page.data.selectorClosing, false)

    page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    const drawsBeforeChange = runtime.screenDraws
    const writesBeforeChange = getPreferenceWriteCount(runtime)
    assert.strictEqual(page.selectEndpointOption({ currentTarget: { dataset: { id: 'stereo35' } } }), true,
      'selecting a new output is accepted')
    assert.strictEqual(page.data.outputId, 'stereo35', 'new endpoint data changes immediately')
    assert.strictEqual(getPreferenceWriteCount(runtime), writesBeforeChange + 1,
      'new endpoint data is stored without waiting for the visual transition')
    assert.strictEqual(runtime.screenDraws, drawsBeforeChange,
      'canvas redraw waits until the selector has fully exited')
    const changedSelectionTimer = nextTimerId
    runTimer(changedSelectionTimer)
    assert.strictEqual(page.data.selectorVisible, false)
    assert(runtime.screenDraws > drawsBeforeChange, 'the page diagram redraws after option selection exits')

    page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    assert.strictEqual(page.closeEndpointSelector(maskTap), true, 'mask taps share the animated close path')
    const maskTimer = nextTimerId
    runTimer(maskTimer)
    assert.strictEqual(page.data.selectorVisible, false)
    assert.strictEqual(page.closeEndpointSelector(true), false,
      'the explicit immediate path does nothing after the selector is already hidden')
    page.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    const timersBeforeImmediate = nextTimerId
    assert.strictEqual(page.closeEndpointSelector(true), true)
    assert.strictEqual(page.data.selectorVisible, false, 'only literal true requests an immediate close')
    assert.strictEqual(nextTimerId, timersBeforeImmediate)

    const resetRuntime = createRuntime()
    const resetPage = createPage(resetRuntime)
    resetPage.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    resetPage.closeEndpointSelector(closeTap)
    const resetTimer = nextTimerId
    const staleResetClose = timers.get(resetTimer)
    assert.strictEqual(resetPage.resetWiring(), true)
    assert.strictEqual(resetPage.data.selectorVisible, false)
    assert.strictEqual(resetPage.data.selectorClosing, false)
    assert(cleared.includes(resetTimer), 'reset cancels an in-flight selector timer')
    const resetMutations = resetPage.mutationCount
    staleResetClose()
    assert.strictEqual(resetPage.mutationCount, resetMutations, 'a pre-reset callback cannot update the reset page')

    const hideRuntime = createRuntime()
    const hidePage = createPage(hideRuntime)
    hidePage.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    hidePage.closeEndpointSelector(closeTap)
    const hideTimer = nextTimerId
    const staleHideClose = timers.get(hideTimer)
    hidePage.onHide()
    assert.strictEqual(hidePage.data.selectorVisible, false, 'hide immediately removes the selector mask')
    assert.strictEqual(hidePage.data.selectorClosing, false)
    assert(cleared.includes(hideTimer))
    const hideMutations = hidePage.mutationCount
    staleHideClose()
    assert.strictEqual(hidePage.mutationCount, hideMutations, 'a close timer cannot mutate after hide')

    const unloadRuntime = createRuntime()
    const unloadPage = createPage(unloadRuntime)
    unloadPage.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    unloadPage.closeEndpointSelector(closeTap)
    const unloadTimer = nextTimerId
    const staleUnloadClose = timers.get(unloadTimer)
    unloadPage.onUnload()
    assert(cleared.includes(unloadTimer))
    const unloadMutations = unloadPage.mutationCount
    const unloadDraws = unloadRuntime.screenDraws
    staleUnloadClose()
    assert.strictEqual(unloadPage.mutationCount, unloadMutations, 'a close timer cannot set page data after unload')
    assert.strictEqual(unloadRuntime.screenDraws, unloadDraws, 'a close timer cannot redraw after unload')

    const delayedCloseRuntime = createRuntime()
    const delayedClosePage = createPage(delayedCloseRuntime)
    delayedClosePage.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    delayedCloseRuntime.deferNextSetDataCallback = true
    delayedClosePage.closeEndpointSelector(closeTap)
    assert.strictEqual(delayedCloseRuntime.pendingSetDataCallbacks.length, 1)
    assert.strictEqual(timers.size, 0, 'the close clock starts only after the closing state reaches the view')
    delayedClosePage.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    delayedCloseRuntime.resolveNextSetDataCallback()
    assert.strictEqual(timers.size, 0, 'a late close-state callback cannot schedule a timer for the reopened selector')
    assert.strictEqual(delayedClosePage.data.selectorVisible, true)
    assert.strictEqual(delayedClosePage.data.selectorClosing, false)
    assert.strictEqual(delayedClosePage.data.selectorSide, 'input')

    const delayedSelectionRuntime = createRuntime()
    const delayedSelectionPage = createPage(delayedSelectionRuntime)
    delayedSelectionPage.openEndpointSelector({ currentTarget: { dataset: { side: 'output' } } })
    const delayedSelectionWritesBefore = getPreferenceWriteCount(delayedSelectionRuntime)
    delayedSelectionRuntime.deferNextSetDataCallback = true
    delayedSelectionPage.selectEndpointOption({ currentTarget: { dataset: { id: 'stereo35' } } })
    assert.strictEqual(delayedSelectionRuntime.pendingSetDataCallbacks.length, 1)
    assert.strictEqual(delayedSelectionPage.data.outputId, 'stereo35', 'selection state itself is applied immediately')
    const delayedSelectionWrites = getPreferenceWriteCount(delayedSelectionRuntime)
    assert.strictEqual(delayedSelectionWrites, delayedSelectionWritesBefore + 1,
      'the new endpoint preference persists before its delayed view callback')
    assert.strictEqual(delayedSelectionRuntime.storage.get('audioWiringPreferencesV1').outputId, 'stereo35',
      'the persisted preference contains the endpoint selected before reopening')
    delayedSelectionPage.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
    delayedSelectionRuntime.resolveNextSetDataCallback()
    assert.strictEqual(getPreferenceWriteCount(delayedSelectionRuntime), delayedSelectionWrites,
      'a stale selection callback cannot write again after a new selector session starts')
    assert.strictEqual(delayedSelectionPage.data.selectorVisible, true)
    assert.strictEqual(delayedSelectionPage.data.selectorClosing, false)
    assert.strictEqual(delayedSelectionPage.data.selectorSide, 'input')

    delayedSelectionRuntime.deferNextSetDataCallback = true
    delayedSelectionPage.selectEndpointOption({ currentTarget: { dataset: { id: 'rcaMono' } } })
    const writesBeforeUnloadCallback = getPreferenceWriteCount(delayedSelectionRuntime)
    delayedSelectionPage.onUnload()
    const unloadBeforeSelectionCallback = delayedSelectionPage.mutationCount
    delayedSelectionRuntime.resolveNextSetDataCallback()
    assert.strictEqual(getPreferenceWriteCount(delayedSelectionRuntime), writesBeforeUnloadCallback,
      'a delayed endpoint callback cannot write preferences after unload')
    assert.strictEqual(delayedSelectionPage.mutationCount, unloadBeforeSelectionCallback,
      'a delayed endpoint callback cannot close or mutate an unloaded page')
  } finally {
    global.setTimeout = originalSetTimeout
    global.clearTimeout = originalClearTimeout
  }
}

function testReportUsesCurrentView() {
  const { getReportHeight, getWiringHitAreas } = require('../pages/audio-wiring/wiring-renderer')
  const runtime = createRuntime()
  const page = createPage(runtime)
  const areas = getWiringHitAreas(page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', selectedId: '', showTitle: false })
  assert(areas.length > 0)
  const point = pointOnArea(areas[0])
  page.onDiagramTap({ detail: point })
  assert.strictEqual(page.data.selectedId, areas[0].id)
  const expectedHeight = getReportHeight(720, page._wiringModel, {
    layout: 'solder-wiring', compact: true, viewMode: 'connectors', face: 'solder',
    selectedId: areas[0].id, theme: 'light',
    preferenceNotice: '默认示例，先核对实际两端接口。',
  })
  assert.strictEqual(page.data.resultReportCanvasHeight, expectedHeight,
    'report height uses the unified solder layout, highlight, and theme as the current diagram')
  runtime.reportTexts.length = 0
  runtime.reportLineWidths.length = 0
  const task = startReport(page, runtime)
  const exportedText = runtime.reportTexts.join('').replace(/\s/g, '')
  const normalizeReportText = (value) => String(value).replace(/\s/g, '')
  assert(exportedText.includes(normalizeReportText('接线参考 · 焊接端示意'))
    && exportedText.includes(normalizeReportText(`输出端：${page._wiringModel.output.label}`))
    && exportedText.includes(normalizeReportText(`输入端：${page._wiringModel.input.label}`)),
  'the compact report names both endpoints and the unified solder diagram')
  assert(!exportedText.includes('适用说明') && !exportedText.includes('参考与适用边界'),
    'the compact report omits the long notes and sources sections')
  page._wiringModel.criticalNotes.forEach((note) => assert(exportedText.includes(note),
    `the compact report retains critical note: ${note}`))
  assert(runtime.reportLineWidths.some((width) => width > 2.2), 'report diagram carries the selected connection highlight')
  assert(!runtime.reportTexts.some((value) => value.includes('接线对应') || value.includes('对应关系')),
    'compact report does not repeat the diagram connection list')
  assert(runtime.reportPhotoDraws > 0, 'compact report draws the loaded rear-contact photos')
  task.success({ tempFilePath: '/tmp/current-solder-view.png' })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/current-solder-view.png')
}

function testResponsiveSharePreviewLayout() {
  const runtime = createRuntime()
  const page = createPage(runtime)
  const task = startReport(page, runtime)
  task.success({ tempFilePath: '/tmp/large-font-preview.png' })
  assert.strictEqual(page.data.resultReportPreviewVisible, true)
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/large-font-preview.png')
  assert.strictEqual(page.data.resultReportPreviewStyle, '',
    'the shared 86vh/flex panel owns preview geometry without page-level pixel overrides')
  assert.strictEqual(runtime.previewQueryCalls, 0,
    'opening a result preview does not schedule an obsolete selector-query measurement')
  const openRevision = page._reportPreviewLayoutRevision
  page.onHide()
  assert.strictEqual(page.data.resultReportPreviewStyle, '', 'hiding the page invalidates pending preview measurements')
  assert(page._reportPreviewLayoutRevision > openRevision,
    'hide advances the preview-layout revision so any earlier work is stale')
  const hiddenRevision = page._reportPreviewLayoutRevision
  page.onShow()
  assert.strictEqual(page.data.resultReportPreviewVisible, true,
    'show restores the same result preview rather than regenerating or hiding it')
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/large-font-preview.png')
  assert.strictEqual(page.data.resultReportPreviewStyle, '',
    'show retains CSS-owned geometry and leaves no stale inline height')
  assert(page._reportPreviewLayoutRevision > hiddenRevision,
    'show advances the preview-layout revision after hide')
  assert.strictEqual(runtime.previewQueryCalls, 0,
    'hide/show does not enqueue or resolve obsolete preview geometry work')
  const shownRevision = page._reportPreviewLayoutRevision
  page.data.resultReportPreviewStyle = '--cable-report-scroll-height:999px'
  page.onResize()
  assert.strictEqual(page.data.resultReportPreviewStyle, '',
    'resize clears a stale legacy inline height while CSS adapts to the viewport')
  assert(page._reportPreviewLayoutRevision > shownRevision,
    'resize advances the preview-layout revision without geometry queries')
  assert.strictEqual(runtime.previewQueryCalls, 0)
  page.closeResultReportPreview(true)
  assert.strictEqual(page.data.resultReportPreviewStyle, '')
  assert.strictEqual(page.data.resultReportPreviewVisible, false)
  assert.strictEqual(runtime.previewQueryCalls, 0,
    'closing a preview does not start geometry work')
  page.onUnload()
}

function testModalAndLateInteractionCallbacks() {
  const runtime = createRuntime()
  require('../pages/audio-wiring/index')
  const page = createPage(runtime)

  const pendingReport = startReport(page, runtime)
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  assert.strictEqual(page.data.selectorVisible, true)
  assert.strictEqual(page.data.isGeneratingResultReport, false, 'opening selector cancels an in-flight report')
  const mutationsBeforeLateReport = page.mutationCount
  pendingReport.success({ tempFilePath: '/tmp/late-selector-report.png' })
  assert.strictEqual(page.mutationCount, mutationsBeforeLateReport, 'late report callback must not mutate an open selector')
  assert.strictEqual(page.data.resultReportPreviewVisible, false)
  assert.strictEqual(page.data.selectorVisible, true)

  page.closeEndpointSelector(true)
  const areas = require('../pages/audio-wiring/wiring-renderer').getWiringHitAreas(
    page._wiringModel, page.data.diagramCanvasWidth, page.data.diagramCanvasHeight,
    { layout: 'solder-wiring', showTitle: false },
  )
  const point = pointOnArea(areas[0])
  page.onDiagramTouchStart({ touches: [{ x: point.x, y: point.y }] })
  page.onHide()
  const mutationsBeforeHiddenTouch = page.mutationCount
  page.onDiagramTouchEnd({ changedTouches: [{ x: point.x, y: point.y }] })
  assert.strictEqual(page.mutationCount, mutationsBeforeHiddenTouch, 'late touch end after hide must not mutate page state')

  page.onShow()
  page.onDiagramTouchStart({ touches: [{ x: point.x, y: point.y }] })
  page.onHide()
  page.onShow()
  const mutationsBeforeReshownTouch = page.mutationCount
  page.onDiagramTouchEnd({ changedTouches: [{ x: point.x, y: point.y }] })
  assert.strictEqual(page.mutationCount, mutationsBeforeReshownTouch, 'touch start before hide must be cleared so late touch end after show cannot select a wire')

  const completedReport = startReport(page, runtime)
  completedReport.success({ tempFilePath: '/tmp/cached-selector-report.png' })
  page.closeResultReportPreview(true)
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/cached-selector-report.png', 'opening selector must preserve completed report cache')
  page.closeEndpointSelector(true)
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/cached-selector-report.png', 'cancelling selector must preserve completed report cache')
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  page.selectEndpointOption({ currentTarget: { dataset: { id: page.data.inputId } } })
  page.closeEndpointSelector(true)
  assert.strictEqual(page.data.resultReportImagePath, '',
    'confirming the default endpoint updates report notice and invalidates the old image')
  const partialSelectionReport = startReport(page, runtime)
  partialSelectionReport.success({ tempFilePath: '/tmp/partial-selection.png' })
  page.closeResultReportPreview(true)
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  page.selectEndpointOption({ currentTarget: { dataset: { id: page.data.inputId } } })
  page.closeEndpointSelector(true)
  assert.strictEqual(page.data.resultReportImagePath, '/tmp/partial-selection.png',
    'reconfirming an already checked endpoint leaves the report cache intact')

  page.onShow()
  runtime.deferClipboardCallback = true
  const toastCount = runtime.toasts.length
  page.copyConnection()
  const clipboard = runtime.pendingClipboardCallbacks.pop()
  page.onUnload()
  clipboard.success()
  assert.strictEqual(runtime.toasts.length, toastCount, 'clipboard callback after unload must not show a toast')
}

async function testScreenPhotoCacheRetriesAfterSynchronousSrcFailure() {
  const { getModelPhotoSpecs, getLoadedScreenPhotos, loadScreenSolderPhotos } = require('../pages/audio-wiring/wiring-photos')
  const model = require('../pages/audio-wiring/wiring-model').getWiringModel('xlrBalanced', 'terminalBalanced')
  const specs = getModelPhotoSpecs(model)
  assert(!specs.some((spec) => spec.key.startsWith('overview-'))
    && specs.some((spec) => spec.key === 'xlr-female-rear')
    && specs.some((spec) => spec.key === 'terminal-block'),
  'the solder-photo loader requires the actual soldering photos only')
  let failOnce = true
  let attempts = 0
  const canvas = {
    createImage() {
      const image = { onload: null, onerror: null }
      Object.defineProperty(image, 'src', {
        set() {
          attempts += 1
          if (failOnce) {
            failOnce = false
            throw new Error('sync src failure')
          }
          this.onload()
        },
      })
      return image
    },
  }
  await assert.rejects(loadScreenSolderPhotos(canvas, model), /sync src failure/)
  assert.strictEqual(getLoadedScreenPhotos(canvas, model), null,
    'a synchronous src setter error cannot leave a rejected promise in the cache')
  const photos = await loadScreenSolderPhotos(canvas, model)
  assert.deepStrictEqual(Object.keys(photos).sort(), specs.map((spec) => spec.key).sort(),
    'retry loads every required endpoint image after the synchronous source error')
  assert.deepStrictEqual(Object.keys(getLoadedScreenPhotos(canvas, model)).sort(), specs.map((spec) => spec.key).sort())
  const completedAttempts = attempts
  await loadScreenSolderPhotos(canvas, model)
  assert.strictEqual(attempts, completedAttempts, 'loaded image objects are reused after a successful retry')
}

async function testReportPhotoPathsAreNormalizedAndValidated() {
  const { loadReportSolderPhotos } = require('../pages/audio-wiring/wiring-photos')
  const { getWiringModel } = require('../pages/audio-wiring/wiring-model')
  createRuntime()
  const model = getWiringModel('xlrBalanced', 'terminalBalanced')
  const relativePaths = [
    'pages/audio-wiring/assets/solder/xlr-female-rear.png',
    './pages/audio-wiring/assets/terminal.png',
  ]
  let pathIndex = 0
  global.wx.getImageInfo = (options) => {
    const path = relativePaths[pathIndex++]
    options.success({ path, ...imageInfoForPath(path) })
  }
  const photos = await loadReportSolderPhotos(model)
  assert.deepStrictEqual(Object.values(photos), [
    '/pages/audio-wiring/assets/solder/xlr-female-rear.png',
    '/pages/audio-wiring/assets/terminal.png',
  ], 'solder photos resolve package-relative paths with the required leading slash')

  const xlrPairModel = getWiringModel('xlrBalanced', 'xlrBalanced')
  const xlrPairPaths = [
    'pages/audio-wiring/assets/solder/xlr-female-rear.png',
    'pages/audio-wiring/assets/solder/xlr-male-rear.png',
  ]
  pathIndex = 0
  global.wx.getImageInfo = (options) => options.success({
    path: xlrPairPaths[pathIndex++], width: 256, height: 256,
  })
  const xlrPairPhotos = await loadReportSolderPhotos(xlrPairModel)
  assert.deepStrictEqual(Object.values(xlrPairPhotos), [
    '/pages/audio-wiring/assets/solder/xlr-female-rear.png',
    '/pages/audio-wiring/assets/solder/xlr-male-rear.png',
  ], 'report normalization covers both XLR solder photos')

  const externalPaths = ['wxfile://tmp/audio-wiring.png', 'https://tmp/audio-wiring-rca.png']
  pathIndex = 0
  global.wx.getImageInfo = (options) => options.success({
    tempFilePath: externalPaths[pathIndex++], width: 384, height: 384,
  })
  const externalModel = getWiringModel('stereo35', 'rcaMono')
  const externalPhotos = await loadReportSolderPhotos(externalModel)
  assert.deepStrictEqual(Object.values(externalPhotos), externalPaths,
    'temporary URI paths are preserved without adding a slash or changing their protocol')

  global.wx.getImageInfo = (options) => options.success({ path: '', tempFilePath: '', width: 384, height: 384 })
  await assert.rejects(loadReportSolderPhotos(model), /incomplete/,
    'a missing resolved path fails instead of silently drawing the package path')
  global.wx.getImageInfo = (options) => options.success({ path: '/pages/audio-wiring/assets/terminal.png', width: 0, height: 384 })
  await assert.rejects(loadReportSolderPhotos(model), /incomplete/,
    'zero image dimensions fail instead of exporting an unresolved endpoint image')
}

function testReportPhotoFailureCanRetry() {
  const runtime = createRuntime()
  runtime.failNextImageInfo = true
  const page = createPage(runtime)
  page.generateResultReportImage()
  assert.strictEqual(page.data.isGeneratingResultReport, false, 'report photo failure clears the pending export state')
  assert.strictEqual(runtime.reportContextIds.length, 0, 'report rendering waits for image info success')
  assert(runtime.toasts.some((item) => item.title === '接头照片读取失败，请重试'))
  const retry = startReport(page, runtime)
  assert(runtime.reportPhotoDraws > 0, 'a report retries successfully after image-info failure')
  retry.success({ tempFilePath: '/tmp/photo-retry.png' })
}

async function testLatePhotoLoadsCannotDrawAnOldWiringChoice() {
  const runtime = createRuntime({ deferScreenImageLoad: true })
  const page = createPage(runtime)
  assert.strictEqual(runtime.screenDraws, 0, 'screen waits until every required photo has loaded')
  choose(page, 'output', 'stereo35')
  choose(page, 'input', 'tsMono')
  assert.strictEqual(page.data.wiringStatus, 'ready')
  const pendingPaths = runtime.pendingScreenImages.map((image) => image._src).sort()
  assert(pendingPaths.some((path) => path.endsWith('/stereo35-rear.png')))
  assert(pendingPaths.some((path) => path.endsWith('/ts-solder-open.png')),
    'the shared screen loader waits for each current endpoint solder photo')
  assert(pendingPaths.some((path) => /\/xlr-(?:male|female)-rear\.png$/.test(path)))
  assert(pendingPaths.some((path) => path.endsWith('/terminal.png')))
  runtime.resolvePendingScreenImages()
  await new Promise((resolve) => setImmediate(resolve))
  assert(runtime.screenDraws > 0, 'the current photo combination draws after its images resolve')
  assert(runtime.screenImages.every((args) => !/\/(?:xlr-(?:male|female)-rear|terminal)\.(?:png)$/.test(String(args[0]._src))),
    'late image callbacks for the old XLR choice cannot draw over the current stereo output')
  assert(runtime.screenImages.some((args) => String(args[0]._src).endsWith('/stereo35-rear.png')))
  assert(runtime.screenImages.some((args) => String(args[0]._src).endsWith('/ts-solder-open.png')),
    'the current TS photo is drawn after its image resolves')
}

function testLateReportImageInfoCannotRenderBehindSelector() {
  const runtime = createRuntime({ deferImageInfo: true })
  const page = createPage(runtime)
  page.generateResultReportImage()
  assert(runtime.pendingImageInfoCallbacks.length > 0, 'report waits for local image path resolution')
  page.openEndpointSelector({ currentTarget: { dataset: { side: 'input' } } })
  runtime.resolvePendingImageInfo()
  assert.strictEqual(runtime.reportContextIds.length, 0,
    'image-info callbacks arriving behind the selector cannot start a report draw')
  assert.strictEqual(runtime.reportExports.length, 0)
  page.onUnload()
}

async function run() {
  const pageModulePath = process.env.AUDIO_WIRING_PAGE_SNAPSHOT_ROOT
    ? path.join(path.resolve(process.env.AUDIO_WIRING_PAGE_SNAPSHOT_ROOT), 'pages/audio-wiring/index.js')
    : require.resolve('../pages/audio-wiring/index')
  require(pageModulePath)
  if (process.env.AUDIO_WIRING_PERF_ONLY === '1') {
    await runPagePerformanceProbe()
    return
  }
  await testScreenPhotoCacheRetriesAfterSynchronousSrcFailure()
  await testReportPhotoPathsAreNormalizedAndValidated()
  await testPhotoRotationCanvasForwarding()
  testWiringPreferencesAndFirstUse()
  testLegacyDualInputPreferenceAliases()
  testStereoBreakoutConnectorCardLabels()
  testWiringMainScreenStructure()
  testLegacyDualRecordIsPreservedAndNotReused()
  testWiringRecordActionsAndRestore()
  testWiringFavoriteLegacyFallback()
  testFixedStereoRecordIdentityAndLegacyLookup()
  testWiringProjectDialogGuardsAndLifecycle()
  testWiringResetInvalidatesPendingWork()
  testWiringResetStorageWarnings()
  testSelectorCloseGeometryAndHelpRemoval()
  const runtime = createRuntime()
  const page = createPage(runtime)
  testScreenCanvasApiAndResize(page, runtime)
  testSupportedOptionsAndCopy(page, runtime)
  testFixedWiringRules(page, runtime)
  testCanvasRemountAndModalRecovery(page, runtime)
  testDrawingFailureRecovery(page, runtime)
  testExportLifecycle(page, runtime)
  testEndpointSelectorAnimationRaces()
  testReportPreviewCloseAnimationRaces()
  testReportUsesCurrentView()
  testResponsiveSharePreviewLayout()
  testModalAndLateInteractionCallbacks()
  testStaleQueriesAndVisibility()
  await testLatePhotoLoadsCannotDrawAnOldWiringChoice()
  testLateReportImageInfoCannotRenderBehindSelector()
  testReportPhotoFailureCanRetry()
  console.log('audio wiring page tests passed (strict 2D canvas/selector query/export mocks; WeChat native layers and album permissions not exercised)')
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
