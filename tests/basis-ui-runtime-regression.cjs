'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const { getBasisTool, getBasisTools } = require('../utils/tool-registry')
const { TOOL_VISIBILITY_KEY } = require('../utils/tool-visibility')
const previousPage = global.Page
const previousWx = global.wx

function loadPage(relativePath) {
  const file = path.join(root, relativePath)
  let definition = null
  global.Page = (value) => { definition = value }
  delete require.cache[require.resolve(file)]
  require(file)
  assert(definition, `${relativePath} registers a page`)
  return {
    ...definition,
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(value, callback) {
      Object.assign(this.data, value)
      if (typeof callback === 'function') callback()
    },
  }
}

let storedVisibility
let visibilityReadThrows = false
let legacyImageApiCalls = 0
const selectorQuerySelections = []
const deferredSelectorQueries = []
let selectorRect = { width: 390, height: 844 }
let deferSelectorQueries = false
global.wx = {
  getStorageSync: (key) => {
    if (key === TOOL_VISIBILITY_KEY && visibilityReadThrows) throw new Error('storage unavailable')
    return key === TOOL_VISIBILITY_KEY ? storedVisibility : undefined
  },
  getWindowInfo: () => ({ windowWidth: selectorRect.width, windowHeight: selectorRect.height }),
  vibrateShort: () => {},
  getFileSystemManager: () => { legacyImageApiCalls += 1; return {} },
  previewImage: () => { legacyImageApiCalls += 1 },
  showToast: () => {},
  createSelectorQuery: () => {
    let selected = ''
    let rectCallback = null
    return {
      select(selector) { selected = selector; return this },
      boundingClientRect(callback) { rectCallback = callback; return this },
      exec(callback) {
        selectorQuerySelections.push(selected)
        const complete = () => {
          const rect = selectorRect
          if (rectCallback) rectCallback(rect)
          if (typeof callback === 'function') callback([rect])
        }
        if (deferSelectorQueries) deferredSelectorQueries.push(complete)
        else complete()
      },
    }
  },
}

try {
  const indexPage = loadPage('pages/index/index.js')
  let indexSetDataCalls = 0
  const setIndexData = indexPage.setData
  indexPage.setData = function (value, callback) {
    indexSetDataCalls += 1
    return setIndexData.call(this, value, callback)
  }
  assert.deepEqual(indexPage.data.basisTools, [])
  assert.deepEqual(indexPage.data.basisGroups, [])
  storedVisibility = { version: 1, hiddenToolIds: getBasisTools().map(({ id }) => id) }
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 1, 'the first page show applies an all-hidden state even when both lists start empty')
  assert.deepEqual(indexPage.data.basisTools, [])
  assert.deepEqual(indexPage.data.basisGroups, [])
  assert.equal(indexPage.data.visibilityReady, true)
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 1, 'an unchanged all-hidden state skips equivalent setData')

  storedVisibility = undefined
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 2, 'showing tools after settings updates the directory')
  assert.deepEqual(indexPage.data.basisTools, getBasisTools(), 'the flat visible entries remain unchanged')
  assert.deepEqual(indexPage.data.basisGroups.map(({ category }) => category), ['布线', '音频', '视频'],
    'the directory groups entries in source category order')
  assert.deepEqual(indexPage.data.basisGroups.flatMap(({ tools }) => tools), indexPage.data.basisTools,
    'grouping preserves every visible entry and its order')
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 2, 'an unchanged visible state skips equivalent setData')

  storedVisibility = { version: 1, hiddenToolIds: ['camera', 'ledScreen'] }
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 3, 'a changed visibility selection updates the directory')
  assert.deepEqual(indexPage.data.basisGroups.map(({ category }) => category), ['布线', '音频'],
    'an entirely hidden category leaves no empty group')
  assert(indexPage.data.basisGroups.every(({ tools }) => tools.length > 0))
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 3, 'an unchanged partial visibility state skips equivalent setData')

  visibilityReadThrows = true
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 4, 'a storage read failure updates the visible fallback and error state')
  assert.notEqual(indexPage.data.visibilityError, '')
  assert.deepEqual(indexPage.data.basisTools, getBasisTools(), 'a read failure retains the existing show-all fallback')
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 4, 'an unchanged storage error skips equivalent setData')
  visibilityReadThrows = false
  storedVisibility = { version: 1, hiddenToolIds: ['camera'] }
  indexPage.onShow()
  assert.equal(indexSetDataCalls, 5, 'recovered storage clears the error and applies the latest setting')
  assert.equal(indexPage.data.visibilityError, '')
  assert.equal(indexPage.data.basisTools.some(({ id }) => id === 'camera'), false)

  storedVisibility = undefined
  indexPage.onShow()
  const defaultStateSetDataCalls = indexSetDataCalls
  for (let show = 0; show < 10; show += 1) indexPage.onShow()
  assert.equal(indexSetDataCalls - defaultStateSetDataCalls, 0,
    'ten consecutive onShow calls with default settings submit no equivalent setData updates')

  visibilityReadThrows = true
  const firstErrorPage = loadPage('pages/index/index.js')
  let firstErrorSetDataCalls = 0
  const setFirstErrorData = firstErrorPage.setData
  firstErrorPage.setData = function (value, callback) {
    firstErrorSetDataCalls += 1
    return setFirstErrorData.call(this, value, callback)
  }
  firstErrorPage.onShow()
  assert.equal(firstErrorSetDataCalls, 1, 'the first page show applies a storage error state')
  assert.notEqual(firstErrorPage.data.visibilityError, '')
  firstErrorPage.onShow()
  assert.equal(firstErrorSetDataCalls, 1, 'an unchanged first-show error state skips equivalent setData')
  visibilityReadThrows = false

  const detailPage = loadPage('pages/basis/detail.js')
  detailPage.onLoad({ tool: 'cable' })
  assert.equal(Object.hasOwn(detailPage.data, 'activeTab'), false, 'an article opens directly without a reading-mode state')
  assert.equal(detailPage.data.article.what, getBasisTool('cable').basis.what)
  assert.equal(detailPage.data.basisTool.path, getBasisTool('cable').path)
  assert.equal(detailPage.data.article.figure.src, '/pages/basis/assets/cable.svg')
  assert.equal(detailPage.data.article.figure.fallbackSrc, '/pages/basis/assets/cable.png')
  assert.equal(detailPage.data.figureSrc, '/pages/basis/assets/cable.svg', 'SVG loads before the PNG fallback')
  assert.equal(detailPage.data.figureUsingFallback, false)

  const detailWxml = fs.readFileSync(path.join(root, 'pages/basis/detail.wxml'), 'utf8')
  const detailJs = fs.readFileSync(path.join(root, 'pages/basis/detail.js'), 'utf8')
  assert.doesNotMatch(detailWxml, /data-reading-tab|data-reading-panel|activeTab|selectReadingTab/,
    'the complete article renders directly without quick, figure, or full reading tabs')
  assert.doesNotMatch(detailJs, /activeTab|selectReadingTab|\bvibrate\(/,
    'article reading and figure zoom do not use the removed tab state or haptic action')
  const articleFields = ['what', 'inputs', 'method', 'limits', 'sourceSummary']
  const articleFieldPositions = articleFields.map((field) => detailWxml.indexOf(`data-basis-field="${field}"`))
  const figurePosition = detailWxml.indexOf('src="{{figureSrc}}"')
  assert(articleFieldPositions.every((position) => position >= 0), 'all complete article fields remain addressable')
  assert(articleFieldPositions.every((position, index) => index === 0 || position > articleFieldPositions[index - 1]),
    'article fields retain the requested purpose, parameters, method, limits, and sources order')
  assert(figurePosition > articleFieldPositions[0] && figurePosition < articleFieldPositions[1],
    'the article figure follows its introduction and precedes parameters')
  assert.match(detailWxml, /article\.figure/)
  assert.match(detailWxml, /article\.inputRows/)
  assert.match(detailWxml, /article\.methodSections/)
  assert.match(detailWxml, /article\.limitRows/)
  assert.match(detailWxml, /article\.sourceRows/)
  assert.match(detailWxml, /data-basis-formula-id="\{\{segment\.id\}\}"/)
  assert(detailWxml.includes('binderror="onFigureImageError"') && detailWxml.includes('src="{{figureSrc}}"'),
    'figure decode errors switch the image source through the page controller')
  assert(detailWxml.includes('bindtap="openFigureZoom"')
    && /<view\b[^>]*id="basis-zoom-stage"[^>]*bindtap="onFigureViewerTap"/.test(detailWxml),
    'the figure opens and a single tap anywhere on the viewer stage, including blank space, closes it')
  const figureImageButtonStart = detailWxml.indexOf('class="basis-figure-image-button"')
  const figureCaptionStart = detailWxml.indexOf('class="basis-figure-caption"')
  assert(figureImageButtonStart >= 0 && figureCaptionStart > figureImageButtonStart
    && !detailWxml.slice(figureImageButtonStart, figureCaptionStart).includes('basis-figure-caption'),
  'the figure caption stays outside the image hit target at full panel width')
  assert(/<page-container\b[^>]*id="basis-figure-viewer"[^>]*show="\{\{figureZoomOpen\}\}"/.test(detailWxml)
    && detailWxml.includes('bindbeforeleave="onFigureViewerBeforeLeave"')
    && detailWxml.includes('bindafterenter="onFigureViewerAfterEnter"')
    && /<movable-area\b[^>]*class="basis-zoom-area"[^>]*scale-area/.test(detailWxml)
    && /<movable-view\b[^>]*class="basis-zoom-content"[^>]*direction="all"[^>]*scale=/.test(detailWxml)
    && detailWxml.includes('scale-min="1"') && detailWxml.includes('scale-max="4"')
    && detailWxml.includes('wx:if="{{figureZoomFrame}}"')
    && detailWxml.includes('width:{{figureZoomFrame.areaWidth}}px;height:{{figureZoomFrame.areaHeight}}px;')
    && detailWxml.includes('width:{{figureZoomFrame.imageWidth}}px;height:{{figureZoomFrame.imageHeight}}px;')
    && /id="basis-zoom-stage" class="basis-zoom-stage"[^>]*bindtouchstart="onFigureViewerTouchStart"[^>]*bindtouchmove="onFigureViewerTouchMove"[^>]*bindtouchcancel="onFigureViewerTouchCancel"/.test(detailWxml),
  'the image viewer measures an ordinary stage, then gives native movable components explicit sizes')
  assert(!/id="basis-zoom-(close|scale|reset)"/.test(detailWxml)
    && !detailJs.includes('zoomFigure') && !detailJs.includes('resetFigureZoom')
    && !detailWxml.includes('basis-zoom-footer') && !detailWxml.includes('basis-zoom-header'),
  'the image-only viewer has no header, caption, zoom buttons, or close button')
  assert(!detailJs.includes('wx.previewImage') && !detailJs.includes('copyFile'),
    'the figure viewer does not copy the image or call the native image preview API')
  assert(!detailWxml.includes('bindscale=') && !detailJs.includes('onFigureZoomScale'),
    'pinch zoom does not write high-frequency scale events into page state')

  detailPage.onFigureImageError({ currentTarget: { dataset: { imageSrc: '/pages/basis/assets/cable.svg' } }, detail: { errMsg: 'SVG decode failed' } })
  assert.equal(detailPage.data.figureSrc, '/pages/basis/assets/cable.png', 'SVG failure switches to its PNG fallback')
  assert.equal(detailPage.data.figureUsingFallback, true)
  detailPage.onFigureImageError({ currentTarget: { dataset: { imageSrc: '/pages/basis/assets/cable.svg' } } })
  assert.equal(detailPage.data.figureSrc, '/pages/basis/assets/cable.png', 'a stale SVG error cannot invalidate the active PNG fallback')
  assert.equal(detailPage.data.figureImageFailed, false)
  detailPage.onFigureImageError({ currentTarget: { dataset: { imageSrc: '/pages/basis/assets/cable.png' } }, detail: { errMsg: 'PNG decode failed' } })
  assert.equal(detailPage.data.figureImageFailed, true, 'fallback failure exposes the figure error state')
  detailPage.retryFigureImage()
  assert.equal(detailPage.data.figureSrc, '/pages/basis/assets/cable.svg', 'retry returns to the SVG source')
  assert.equal(detailPage.data.figureUsingFallback, false)
  assert.equal(detailPage.data.figureImageFailed, false)

  selectorRect = { width: 390, height: 844 }
  detailPage.openFigureZoom()
  assert.equal(detailPage.data.figureZoomOpen, true, 'the native zoom viewer opens')
  assert.equal(detailPage.data.figureZoomFrame, null, 'the movable components wait for a measured stage')
  detailPage.onFigureViewerAfterEnter()
  assert.deepEqual(detailPage.data.figureZoomFrame, {
    areaWidth: 390,
    areaHeight: 844,
    imageWidth: 390,
    imageHeight: 291,
    x: 0,
    y: 277,
  }, 'a 390px wide stage displays the 750:560 image at full width and centers it')
  assert.equal(selectorQuerySelections.at(-1), '#basis-zoom-stage', 'measurement targets the ordinary stage rather than the native movable-area')
  detailPage.onFigureViewerTouchStart({ touches: [{ pageX: 100, pageY: 100 }] })
  detailPage.onFigureViewerTouchMove({ touches: [{ pageX: 120, pageY: 100 }] })
  detailPage.onFigureViewerTap()
  detailPage.onFigureViewerTap()
  assert.equal(detailPage.data.figureZoomOpen, true, 'late tap events after a drag cannot close the viewer')
  detailPage.onFigureViewerTouchStart({ touches: [{ pageX: 120, pageY: 100 }] })
  detailPage.onFigureViewerTap()
  assert.equal(detailPage.data.figureZoomOpen, false, 'a fresh single tap closes the viewer after a drag')

  selectorRect = { width: 390, height: 280 }
  detailPage.openFigureZoom()
  detailPage.onFigureViewerAfterEnter()
  assert.deepEqual(detailPage.data.figureZoomFrame, {
    areaWidth: 390,
    areaHeight: 280,
    imageWidth: 375,
    imageHeight: 280,
    x: 8,
    y: 0,
  }, 'a short stage fits the image to its height and centers it without overflow')
  detailPage.onFigureViewerTouchStart({ touches: [{ pageX: 80, pageY: 80 }, { pageX: 330, pageY: 250 }] })
  detailPage.onFigureViewerTap()
  detailPage.onFigureViewerTap()
  assert.equal(detailPage.data.figureZoomOpen, true, 'multiple tap events after a pinch gesture cannot close the viewer')
  detailPage.onFigureViewerTouchStart({ touches: [{ pageX: 100, pageY: 100 }] })
  detailPage.onFigureViewerTap()
  assert.equal(detailPage.data.figureZoomOpen, false, 'a new single-finger tap closes after a pinch')

  deferSelectorQueries = true
  selectorRect = { width: 320, height: 700 }
  detailPage.openFigureZoom()
  detailPage.onFigureViewerAfterEnter()
  const staleQuery = deferredSelectorQueries.shift()
  detailPage.closeFigureZoom()
  detailPage.openFigureZoom()
  detailPage.onFigureViewerAfterEnter()
  const currentQuery = deferredSelectorQueries.shift()
  staleQuery()
  assert.equal(detailPage.data.figureZoomFrame, null, 'a late measurement from a closed viewer cannot set its frame')
  currentQuery()
  assert.equal(detailPage.data.figureZoomFrame.areaWidth, 320, 'the reopened viewer accepts only its own measured frame')
  deferSelectorQueries = false
  detailPage.closeFigureZoom()

  const previousSetTimeout = global.setTimeout
  const previousClearTimeout = global.clearTimeout
  let measurementWatchdog = null
  try {
    global.setTimeout = (callback) => { measurementWatchdog = callback; return 999 }
    global.clearTimeout = () => {}
    deferSelectorQueries = true
    selectorRect = { width: 402, height: 780 }
    detailPage.openFigureZoom()
    detailPage.onFigureViewerAfterEnter()
    assert.equal(detailPage.data.figureZoomFrame, null, 'a selector query that has not returned leaves the image unmounted')
    measurementWatchdog()
    assert.equal(detailPage.data.figureZoomFrame.areaWidth, 402, 'the window-size watchdog prevents a hung native query from leaving a black viewer')
  } finally {
    deferSelectorQueries = false
    global.setTimeout = previousSetTimeout
    global.clearTimeout = previousClearTimeout
  }
  detailPage.closeFigureZoom()

  detailPage.openFigureZoom()
  detailPage.onFigureViewerAfterEnter()
  detailPage.onFigureViewerBeforeLeave()
  assert.equal(detailPage.data.figureZoomOpen, false, 'native viewer dismissal returns to the figure panel')
  assert.equal(detailPage.data.figureZoomFrame, null, 'native dismissal clears the measured image frame')
  detailPage.openFigureZoom()
  detailPage.onFigureViewerAfterEnter()
  detailPage.onHide()
  assert.equal(detailPage.data.figureZoomOpen, false, 'leaving the article closes an open figure viewer')
  assert.equal(detailPage.data.figureZoomFrame, null, 'hiding the article clears the measured figure frame')
  detailPage.openFigureZoom()
  detailPage.closeFigureZoom()
  assert.equal(detailPage.data.figureZoomOpen, false, 'closing the viewer clears its measured frame')
  assert.equal(detailPage.data.figureZoomFrame, null)
  assert.equal(detailPage.data.basisTool.path, getBasisTool('cable').path, 'closing zoom returns to the same complete article')
  assert.equal(legacyImageApiCalls, 0, 'the page never uses file-copy or previewImage APIs')
} finally {
  delete require.cache[require.resolve(path.join(root, 'pages/index/index.js'))]
  delete require.cache[require.resolve(path.join(root, 'pages/basis/detail.js'))]
  if (previousPage === undefined) delete global.Page
  else global.Page = previousPage
  if (previousWx === undefined) delete global.wx
  else global.wx = previousWx
}

console.log('Basis UI runtime regression checks passed (category grouping, SVG fallback, measured viewer layout, gesture guards, and dismissal).')
