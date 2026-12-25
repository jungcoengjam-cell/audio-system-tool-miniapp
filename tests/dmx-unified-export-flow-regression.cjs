'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const storage = new Map()
const routeEvents = []
let exportSequence = 0
let activeExportContext = null

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function setDataPath(target, dataPath, value) {
  const segments = dataPath.replace(/\[(\d+)\]/g, '.$1').split('.')
  let current = target
  segments.slice(0, -1).forEach((segment) => {
    if (!current[segment] || typeof current[segment] !== 'object') current[segment] = {}
    current = current[segment]
  })
  current[segments[segments.length - 1]] = value
}

function instantiateRegisteredPage(relativePath) {
  let definition = null
  global.Page = (value) => { definition = value }
  const absolute = path.join(root, relativePath)
  delete require.cache[require.resolve(absolute)]
  require(absolute)
  assert(definition, relativePath + ' did not register a Page')
  return {
    ...definition,
    data: clone(definition.data),
    setData(patch, callback) {
      Object.entries(patch).forEach(([key, value]) => setDataPath(this.data, key, value))
      if (callback) callback()
    },
  }
}

function createRecordingContext() {
  const calls = []
  const state = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    lineDashOffset: 0,
  }
  const fontSize = () => {
    const match = String(state.font).match(/([\d.]+)px/)
    return match ? Number(match[1]) : 16
  }
  return new Proxy({ calls, state }, {
    get(target, name) {
      if (name === 'measureText') {
        return (value) => ({
          width: require('../pages/common/layout-renderer').estimateExportTextWidth(String(value), fontSize()),
          actualBoundingBoxAscent: fontSize() * .82,
          actualBoundingBoxDescent: fontSize() * .24,
        })
      }
      if (name === 'fillText') {
        return (value, x, y) => {
          calls.push({
            op: 'fillText',
            text: String(value),
            x: Number(x),
            y: Number(y),
            fontSize: fontSize(),
            align: state.textAlign,
            width: require('../pages/common/layout-renderer').estimateExportTextWidth(String(value), fontSize()),
          })
        }
      }
      if (name === 'setTransform') return (...args) => calls.push({ op: 'setTransform', args })
      if (name in target) return target[name]
      return (...args) => calls.push({ op: String(name), args })
    },
    set(target, name, value) {
      state[name] = value
      return true
    },
  })
}

function createCanvasNode(context) {
  return {
    width: 0,
    height: 0,
    getContext(type) {
      assert.strictEqual(type, '2d')
      return context
    },
    requestAnimationFrame(callback) {
      callback(Date.now())
      return 1
    },
    cancelAnimationFrame() {},
  }
}

function installWx() {
  const stageContext = createRecordingContext()
  const exportContext = createRecordingContext()
  const stageCanvas = createCanvasNode(stageContext)
  const exportCanvas = createCanvasNode(exportContext)
  const actions = { previews: [], shares: [], saves: [], toasts: [], loading: [] }
  const wx = {
    getStorageSync(key) { return storage.get(key) },
    setStorageSync(key, value) { storage.set(key, clone(value)) },
    removeStorageSync(key) { storage.delete(key) },
    getStorageInfoSync() { return { currentSize: 0, limitSize: 10240 } },
    getSystemInfoSync() { return { theme: 'light', windowWidth: 390, windowHeight: 844, pixelRatio: 1, statusBarHeight: 24 } },
    getWindowInfo() {
      return {
        theme: 'light',
        windowWidth: 390,
        windowHeight: 844,
        pixelRatio: 1,
        statusBarHeight: 24,
        safeArea: { top: 24, bottom: 820 },
      }
    },
    getMenuButtonBoundingClientRect() { return { left: 300, top: 28, right: 380, bottom: 60 } },
    onThemeChange() {},
    offThemeChange() {},
    setNavigationBarTitle() {},
    enableAlertBeforeUnload() {},
    disableAlertBeforeUnload() {},
    showToast(options = {}) { actions.toasts.push(options) },
    showLoading(options = {}) { actions.loading.push({ kind: 'show', ...options }) },
    hideLoading() { actions.loading.push({ kind: 'hide' }) },
    vibrateShort() {},
    navigateTo(options) { routeEvents.push(options.url) },
    navigateBack() {},
    switchTab() {},
    previewImage(options) { actions.previews.push(options) },
    showShareImageMenu(options) { actions.shares.push(options) },
    saveImageToPhotosAlbum(options) {
      actions.saves.push(options)
      if (options.success) options.success()
    },
    createSelectorQuery() {
      const selections = []
      const query = {
        in() { return this },
        select(selector) {
          const selection = { selector, rect: null, fields: null }
          selections.push(selection)
          return {
            boundingClientRect(callback) { selection.rect = callback; return query },
            fields(_options, callback) { selection.fields = callback; return query },
          }
        },
        exec(callback) {
          selections.forEach((selection) => {
            if (selection.rect) selection.rect({ left: 0, top: 0, width: 760, height: 760 })
            if (selection.fields) {
              if (selection.selector === '#dmxLayoutExportCanvas') {
                selection.fields({ node: exportCanvas, width: 1120, height: 1160 })
              } else {
                selection.fields({ node: stageCanvas, width: 760, height: 760 })
              }
            }
          })
          if (callback) callback()
        },
      }
      return query
    },
    canvasToTempFilePath(options) {
      assert.strictEqual(options.canvas, exportCanvas, 'Export callback did not receive the export canvas')
      exportSequence += 1
      activeExportContext = exportContext
      const currentPath = 'temp://dmx-unified-' + exportSequence + '.png'
      setTimeout(() => options.success({ tempFilePath: currentPath }), 0)
    },
  }
  global.wx = wx
  return { wx, actions, exportContext, exportCanvas }
}

function makePreferences(counts, groupNames = []) {
  return {
    startAddressText: '1',
    allocationMode: 'auto',
    groupSummary: counts.map((count, index) => '测试组' + (index + 1) + '×' + count + '（1CH）').join('；'),
    groups: counts.map((count, index) => ({
      name: groupNames[index] || '测试组' + (index + 1),
      fixtureSource: 'custom',
      fixtureModel: '',
      libraryChannelCount: '',
      customName: groupNames[index] || '测试组' + (index + 1),
      customChannelCount: '1',
      channelCount: '1',
      fixtureCount: String(count),
    })),
  }
}

function assignPositions(layout, fixtures) {
  const rods = layout.internalRods.concat(layout.frontRods)
  const placedFixtures = fixtures.slice(0, Math.max(0, fixtures.length - 1))
  const countByRod = rods.map((_, rodIndex) => placedFixtures.filter((_, index) => index % rods.length === rodIndex).length)
  placedFixtures.forEach((fixture, index) => {
    const rodIndex = index % rods.length
    const order = Math.floor(index / rods.length)
    const count = countByRod[rodIndex]
    layout.positionsById[fixture.stableId] = {
      rodId: rods[rodIndex].id,
      t: count <= 1 ? .5 : .05 + (order / (count - 1)) * .9,
    }
  })
  return {
    placed: placedFixtures.length,
    unplaced: fixtures.slice(placedFixtures.length),
  }
}

function parseRouteQuery(url) {
  const query = String(url).split('?')[1] || ''
  return Object.fromEntries(new URLSearchParams(query).entries())
}

function findHandlerTag(wxml, className, eventName = 'bindtap') {
  const tags = [...wxml.matchAll(/<view\b[^>]*>/g)].map((match) => match[0])
  const tag = tags.find((candidate) => candidate.includes('class="' + className))
  assert(tag, 'WXML view class not found: ' + className)
  const match = tag.match(new RegExp('\\b' + eventName + '="([^"]+)"'))
  assert(match, 'WXML handler missing for ' + className)
  return match[1]
}

function findButtonHandler(wxml, className) {
  const tags = [...wxml.matchAll(/<(?:button|image)\b[^>]*>/g)].map((match) => match[0])
  const tag = tags.find((candidate) => candidate.includes('class="' + className))
  assert(tag, 'WXML button/image class not found: ' + className)
  const match = tag.match(/\bbindtap="([^"]+)"/)
  assert(match, 'WXML action binding missing for ' + className)
  return match[1]
}

function assertBaseDiagramFloor(page, label) {
  const baseDerivedHeight = Math.max(100, 1160 - page.diagramTop - 48)
  const maxAvailableHeight = Math.max(100, 4096 - page.diagramTop - 48)
  const expectedMinimum = Math.min(baseDerivedHeight, maxAvailableHeight)
  assert(page.diagramHeight >= expectedMinimum,
    label + ': export diagram fell below the base-height-derived floor (' + page.diagramHeight + ' < ' + expectedMinimum + ')')
  return expectedMinimum
}

function runEmptyDiagramHeightCase() {
  const renderer = require('../pages/common/layout-renderer')
  const model = require('../pages/common/layout-model')
  const layout = model.createDefaultStageLayout('12', '8', (kind, index) => kind + '-' + (index + 1))
  const snapshot = { contextLabel: '空场景', layout, fixtures: [] }
  const page = renderer.buildLightingExportPages(snapshot, { width: 1120, height: 1160 })[0]
  const expectedMinimum = assertBaseDiagramFloor(page, 'empty diagram')
  const context = createRecordingContext()
  renderer.renderLightingExportPage(context, snapshot, page)
  assert(context.calls.some((call) => call.op === 'fillText' && call.text === '灯位图'), 'empty export omitted the diagram title')
  assert(context.calls.some((call) => call.op === 'stroke' || call.op === 'strokeRect'), 'empty export omitted stage/rod drawing')
  return { label: 'empty', diagramHeight: page.diagramHeight, baseDerivedMinimum: expectedMinimum, canvas: { width: page.width, height: page.height } }
}

function assertTextBounds(textCall, width, height) {
  const x = textCall.x
  const y = textCall.y
  const textWidth = textCall.width
  const left = textCall.align === 'center' ? x - textWidth / 2
    : textCall.align === 'right' ? x - textWidth
      : x
  const right = left + textWidth
  const top = y - textCall.fontSize * .82
  const bottom = y + textCall.fontSize * .24
  assert(Number.isFinite(x) && Number.isFinite(y), 'Non-finite Canvas text coordinate: ' + textCall.text)
  assert(left >= -1 && right <= width + 1, 'Clipped Canvas text horizontally: ' + JSON.stringify(textCall))
  assert(top >= -1 && bottom <= height + 1, 'Clipped Canvas text vertically: ' + JSON.stringify(textCall))
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 1500
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
  assert(predicate(), message)
}

async function runCase(label, counts, groupNames = []) {
  storage.clear()
  routeEvents.length = 0
  exportSequence = 0
  activeExportContext = null
  const runtime = installWx()
  storage.set('audioTool.dmxAddress.preferences', makePreferences(counts, groupNames))

  const addressPage = instantiateRegisteredPage('pages/dmx-address/dmx-address.js')
  addressPage.onLoad({ lightingCatalogImport: true })
  assert(addressPage._calculationResult && addressPage._calculationResult.valid,
    label + ': source DMX Page did not load a valid address plan')

  const addressWxml = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxml'), 'utf8')
  const layoutEntryHandler = findHandlerTag(addressWxml, 'layout-entry')
  assert.strictEqual(typeof addressPage[layoutEntryHandler], 'function', 'WXML route handler is not callable')
  const workspaceApi = require('../pages/common/lighting-workspace')
  const model = require('../pages/common/layout-model')
  const current = workspaceApi.readLightingWorkspace(workspaceApi.TEMPORARY_CONTEXT_ID)
  assert(current.ok && current.scheme, label + ': imported lighting workspace unavailable')
  const calculated = workspaceApi.calculateScheme(current.scheme)
  assert(calculated.ok && calculated.valid, label + ': workspace calculation failed')
  const layout = model.createDefaultStageLayout('12', '8', (kind, index) => kind + '-' + (index + 1))
  const placement = assignPositions(layout, calculated.result.fixtures)
  calculated.scheme.layout = layout
  const saved = workspaceApi.saveLightingScheme(current.contextId, calculated.scheme, current.revision)
  assert(saved.ok, label + ': could not seed isolated workspace layout: ' + saved.error)
  const originalPositions = JSON.stringify(layout.positionsById)

  addressPage[layoutEntryHandler]()
  assert.strictEqual(routeEvents.length, 1, label + ': route handler did not navigate exactly once')
  assert(routeEvents[0].startsWith('/pages/dmx-layout/dmx-layout?lightingContextId='),
    label + ': WXML-bound route did not target the unified layout page')
  const routeQuery = parseRouteQuery(routeEvents[0])

  const layoutPage = instantiateRegisteredPage('pages/dmx-layout/dmx-layout.js')
  const layoutWxml = fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.wxml'), 'utf8')
  const shareHandler = findHandlerTag(layoutWxml, 'context-share')
  const imageTag = [...layoutWxml.matchAll(/<image\b[^>]*>/g)].map((match) => match[0])
    .find((tag) => tag.includes('class="export-image"'))
  assert(imageTag && imageTag.includes('src="{{layoutImagePath}}"'), 'Preview image is not bound to generated path')
  const previewHandlerMatch = imageTag.match(/\bbindtap="([^"]+)"/)
  assert(previewHandlerMatch, 'Preview image is missing its WXML-bound action')
  const shareImageHandler = findButtonHandler(layoutWxml, 'export-share')
  const saveImageHandler = findButtonHandler(layoutWxml, 'export-save-current')

  layoutPage.onLoad(routeQuery)
  assert.strictEqual(layoutPage.data.hasPlan, true, label + ': routed page did not load the plan')
  assert.strictEqual(layoutPage._contextId, routeQuery.lightingContextId)
  assert.strictEqual(layoutPage._fixtures.length, counts.reduce((sum, count) => sum + count, 0))
  assert.deepStrictEqual(Object.keys(layoutPage._layout.positionsById).sort(),
    Object.keys(layout.positionsById).sort(), label + ': saved placements changed while opening route')
  assert.strictEqual(placement.unplaced.length, 1)

  const positionsBefore = JSON.stringify(layoutPage._layout.positionsById)
  layoutPage[shareHandler]()
  const exportPage = layoutPage._exportPages[0]
  await waitFor(() => layoutPage.data.previewVisible, label + ': export did not reach the preview state')
  const imagePath = layoutPage.data.layoutImagePath
  assert.strictEqual(imagePath, 'temp://dmx-unified-1.png')
  assert.deepStrictEqual(layoutPage.data.layoutImagePaths, [imagePath])
  assert.strictEqual(layoutPage.data.isGeneratingImage, false)
  assert.strictEqual(layoutPage.data.exportCanvasActive, false)
  assert.strictEqual(activeExportContext, runtime.exportContext)
  assert.strictEqual(exportSequence, 1, label + ': export callback count was not exactly one')

  const textCalls = runtime.exportContext.calls.filter((call) => call.op === 'fillText')
  const outputTexts = new Set(textCalls.map((call) => call.text))
  const expectedAddresses = layoutPage._fixtures.map((fixture) => fixture.addressText)
  assert(outputTexts.has('灯位图'), label + ': output omitted the stage diagram title')
  assert(outputTexts.has('台口'), label + ': output omitted the apron/front direction')
  assert(outputTexts.has('观众区'), label + ': output omitted the audience boundary')
  for (const rodLabel of ['灯杆1', '灯杆2', '灯杆3']) {
    assert([...outputTexts].some((text) => text === rodLabel || text.startsWith(rodLabel + '（')),
      label + ': output omitted internal rod group ' + rodLabel)
  }
  assert(outputTexts.has('面光杆1'), label + ': output omitted the front-light rod label')
  assert(outputTexts.has('TuneBuddy'), label + ': output omitted the diagram footnote')
  assert.deepEqual(layoutPage._exportPages, [])
  const baseDerivedDiagramMinimum = assertBaseDiagramFloor(exportPage, label)
  assert.strictEqual('addressLayout' in exportPage, false,
    label + ': direct image export must not carry a duplicate address appendix layout')
  assert.strictEqual(exportPage.fixtureLegendTop, exportPage.diagramTop + exportPage.diagramHeight,
    label + ': direct tool legend must start immediately after the stage diagram')
  const fixtureLegend = exportPage.fixtureLegend || []
  const rodIds = new Set(['internalRods', 'frontRods', 'legacySideRods'].flatMap((key) => layoutPage._layout[key] || []).map((rod) => String(rod.id)))
  const placedGroupCounts = new Map()
  layoutPage._fixtures.forEach((fixture) => {
    const position = layoutPage._layout.positionsById[fixture.stableId]
    if (!position || !(position.kind === 'ground' || position.ground === true || position.rodId && rodIds.has(String(position.rodId)))) return
    const key = String(fixture.groupId || fixture.groupIndex || fixture.id || fixture.stableId)
    placedGroupCounts.set(key, (placedGroupCounts.get(key) || 0) + 1)
  })
  assert.deepStrictEqual(fixtureLegend.map((group) => [String(group.fixtures[0].groupId || group.fixtures[0].groupIndex || group.fixtures[0].id || group.fixtures[0].stableId), group.fixtures.length]),
    [...placedGroupCounts.entries()], label + ': legend must list only placed groups and fixture counts in group order')
  assert.strictEqual(outputTexts.has('灯具图例'), fixtureLegend.length > 0,
    label + ': legend title must be present only when a group is drawn')
  assert.strictEqual(exportPage.fixtureLegendTop, exportPage.diagramTop + exportPage.diagramHeight,
    label + ': legend must start in the reserved space below the diagram')
  assert(exportPage.height <= 4096, label + ': diagram and legend exceeded the image height limit')
  if (label === 'many-groups') assert([...outputTexts].some((text) => text.includes('…  1台')),
    label + ': long group name was not shortened while retaining its count')
  assert(![...outputTexts].some((text) => text.startsWith('完整地址清单') || text.includes('未上杆')),
    label + ': direct image export included address appendix text')
  assert(!outputTexts.has(placement.unplaced[0].addressText),
    label + ': direct image export included an unplaced fixture address')
  if (label === 'small') {
    const placedFixture = layoutPage._fixtures.find((fixture) => layoutPage._layout.positionsById[fixture.stableId])
    assert(placedFixture && outputTexts.has(placedFixture.addressText),
      label + ': output omitted the address label of a placed fixture')
  }
  assert(exportPage.width <= 4096 && exportPage.height <= 4096, label + ': export dimensions exceed the canvas bounds')
  textCalls.forEach((call) => assertTextBounds(call, exportPage.width, exportPage.height))
  assert.strictEqual(JSON.stringify(layoutPage._layout.positionsById), positionsBefore,
    label + ': export mutated in-memory placement positions')
  const storedAfterExport = workspaceApi.readLightingWorkspace(routeQuery.lightingContextId)
  assert(storedAfterExport.ok)
  assert.strictEqual(JSON.stringify(storedAfterExport.scheme.layout.positionsById), originalPositions,
    label + ': export mutated saved placement positions')

  layoutPage[previewHandlerMatch[1]]()
  assert.strictEqual(runtime.actions.previews.length, 1, label + ': preview action did not issue one request')
  assert.strictEqual(runtime.actions.previews[0].current, imagePath,
    label + ': preview action did not use the generated image path')
  assert.deepStrictEqual(runtime.actions.previews[0].urls, [imagePath],
    label + ': preview action did not retain the generated image URL')
  assert.strictEqual(typeof runtime.actions.previews[0].fail, 'function',
    label + ': preview action did not register native preview failure handling')
  layoutPage[shareImageHandler]()
  assert.strictEqual(runtime.actions.shares.length, 1)
  assert.strictEqual(runtime.actions.shares[0].path, imagePath,
    label + ': forward action did not use the generated image path')
  layoutPage[saveImageHandler]()
  assert.strictEqual(runtime.actions.saves.length, 1)
  assert.strictEqual(runtime.actions.saves[0].filePath, imagePath,
    label + ': save action did not use the generated image path')
  layoutPage.onUnload()
  if (typeof addressPage.onUnload === 'function') addressPage.onUnload()
  return {
    label,
    fixtures: expectedAddresses.length,
    placed: placement.placed,
    unplaced: placement.unplaced.length,
    canvas: { width: exportPage.width, height: exportPage.height },
    diagramHeight: exportPage.diagramHeight,
    baseDerivedDiagramMinimum,
    addressAppendix: false,
    textCalls: textCalls.length,
    actions: { preview: 1, forward: 1, save: 1 },
  }
}

function checkPlacementHighlights() {
  const renderer = require('../pages/common/layout-renderer')
  const model = require('../pages/common/layout-model')
  const layout = model.createDefaultStageLayout('12', '8', (kind, index) => kind + '-' + index)
  layout.positionsById = { a: { rodId: layout.internalRods[0].id, t: .5 }, b: { kind: 'ground', x: .6, y: .375 } }
  const fixtures = ['a', 'b'].map((id, i) => ({
    stableId: id, groupIndex: i, addressText: i ? 'A003' : 'A001', reportLabel: id, checked: !i,
  }))
  for (const apronDirection of ['top', 'bottom', 'left', 'right']) {
    layout.apronDirection = apronDirection
    const geometry = model.createStageGeometry(layout, 370, 620)
    for (const theme of ['light', 'dark']) {
      const snapshot = { layout, fixtures, geometry, theme: renderer.getCanvasTheme(theme) }
      const plain = createRecordingContext()
      renderer.renderStageDiagram(plain, snapshot)
      for (const placementMode of ['', 'rod', 'ground']) {
        const ctx = createRecordingContext()
        const rodHitAreas = []
        renderer.renderStageDiagram(ctx, snapshot, { placementMode, rodHitAreas })
        assert.deepEqual(rodHitAreas.map(area => area.id).sort(), geometry.rods.map(rod => rod.id).sort())
        assert(rodHitAreas.every(a => a.left < a.right && a.top < a.bottom))
        const rails = ctx.calls.filter(c => c.op === 'setStrokeStyle' && c.args[0] === 'rgba(36,146,255,.32)')
        assert.equal(rails.length, placementMode === 'rod' ? geometry.rods.length : 0)
        const tint = theme === 'dark' ? '#112b43' : '#e6f3ff'
        assert.equal(ctx.calls.some(c => c.op === 'setFillStyle' && c.args[0] === tint), placementMode === 'ground')
        const horizontal = apronDirection === 'top' || apronDirection === 'bottom'
        const seats = ctx.calls.filter(c => c.op === 'quadraticCurveTo')
        const across = horizontal ? 0 : 1
        const center = horizontal ? geometry.audience.x : geometry.audience.y
        assert(seats.some(c => c.args[across] < center) && seats.some(c => c.args[across] > center),
          apronDirection + ': seating should flank the central aisle')
        assert(seats.every(c => Math.abs(c.args[across] - center) > 15), 'Keep the central aisle clear')
        const noninteractive = createRecordingContext()
        renderer.renderStageDiagram(noninteractive, snapshot, { placementMode })
        assert.deepEqual(noninteractive.calls, plain.calls, 'Placement highlights must stay off noninteractive diagrams')
      }
    }
  }
}

// Reports and legends use different scales. Compare operation order and paint colors.
const signature = calls => calls.map(({ op, args }) => op.endsWith('Style') ? op + ':' + args[0] : op).join('|')

function checkReportSymbols(layout, rod, fixture, icon, rail) {
  // Force both a shared P mark and a zoomed collision detail in the project report.
  const rows = Array.from({ length: 10 }, (_, i) => ({
    ...fixture, stableId: 'f' + i, groupId: 'g', fixtureIndex: i + 1, channelCount: 1,
    globalIndex: i + 1, startAddress: i + 1, endAddress: i + 1,
    addressText: 'A' + String(i + 1).padStart(3, '0'), rangeText: 'A' + String(i + 1).padStart(3, '0'),
    position: { rodId: rod.id, t: .5 + Math.max(0, i - 1) * .001 }, checked: true,
  }))
  const positionsById = Object.fromEntries(rows.map(f => [f.stableId, f.position]))
  const scheme = {
    layout: { ...layout, positionsById }, preferences: { groups: [{ name: fixture.groupName, fixtureCount: rows.length }] },
    groupIds: ['g'], fixtureIdsByGroup: { g: rows.map(f => f.stableId) },
  }
  const result = require('../pages/records/report-snapshot-adapter').buildReportImageTasks({
    type: 'lighting', lighting: { fixtures: rows, scheme },
  })
  assert(result.ok, result.error)
  assert(result.overviewSnapshot.detailSnapshots.some(detail => detail.view.s > 1))
  assert.deepEqual(new Set(result.tasks.map(t => t.reportRole)), new Set(['overview', 'detail']))
  const labels = new Set()
  for (const task of result.tasks) {
    const ctx = createRecordingContext()
    task.drawSegment(ctx, 0, task.height)
    const ops = signature(ctx.calls)
    assert(ops.includes(icon), task.title + ' must use the same PAR symbol as the legend')
    assert(ops.includes(rail), task.title + ' must use the canvas metal rail and end cap')
    assert.equal(ops.split(icon).length - 1, new Set(task.coveredFixtureIds.map(id => positionsById[id].t)).size,
      'Draw each distinct position exactly once')
    assert(!ops.includes('#218654'), 'Report must omit interactive check badges')
    assert.equal(ctx.calls.filter(c => c.text === '布置概况').length, 1)
    if (task.reportRole === 'overview') {
      assert(ctx.calls.filter(c => c.op === 'quadraticCurveTo').length > 2, 'Report must retain seating')
    }
    ctx.calls.forEach(c => { if (c.text) labels.add(c.text) })
  }
  assert(labels.has('P1') && !labels.has('#1') && !labels.has('#2'))
  for (let i = 3; i <= rows.length; i++) assert(labels.has('#' + i))
}

function checkPictureSymbols() {
  const renderer = require('../pages/common/layout-renderer')
  const model = require('../pages/common/layout-model')
  const layout = model.createDefaultStageLayout()
  const rod = layout.internalRods[0]
  layout.positionsById = {
    a: { rodId: rod.id, t: .25 }, b: { kind: 'ground', x: .3, y: .375 },
    c: { rodId: rod.id, t: .75 }, d: { kind: 'ground', x: .7, y: .625 },
  }
  const fixtures = ['LED PAR', '摇头灯', '平板柔光灯', '成像灯'].map((groupName, groupIndex) => ({
    stableId: 'abcd'[groupIndex], groupName, groupIndex, addressText: 'A00' + (2 * groupIndex + 1),
  }))
  for (const theme of ['light', 'dark']) {
    const snapshot = { layout, fixtures, theme: renderer.getCanvasTheme(theme) }
    const [page] = renderer.buildLightingExportPages(snapshot, { includeFixtureLegend: true })
    const geometry = model.createStageGeometry(layout, page.diagramWidth, page.diagramHeight)
    const canvas = createRecordingContext()
    renderer.renderStageDiagram(canvas, { ...snapshot, geometry }, { rodHitAreas: [], view: { s: 1, x: page.diagramX, y: page.diagramTop } })
    const picture = createRecordingContext()
    renderer.renderLightingExportPage(picture, snapshot, page, theme)
    const marked = createRecordingContext()
    renderer.renderLightingExportPage(marked, {
      ...snapshot, fixtures: fixtures.map(f => ({ ...f, checked: true })),
      selectedRodId: rod.id, selectedFixtureId: 'a', highlightFixtureId: 'b', draggingFixtureId: 'a',
    }, page, theme)
    assert.deepEqual(marked.calls, picture.calls, 'Export must omit all selection, drag and check indicators')
    const title = picture.calls.findIndex(call => call.text === '灯具图例')
    assert(title > 0)
    const diagram = picture.calls.slice(0, title)
    assert(diagram.filter(c => c.op === 'quadraticCurveTo').length > 2, 'PNG should retain auditorium seating')
    let parIcon
    const icons = new Set()
    const canvasOps = signature(canvas.calls), pictureOps = signature(diagram)
    let start = title + 1
    for (const fixture of fixtures) {
      const address = (layout.positionsById[fixture.stableId].kind === 'ground' ? '地 · ' : '') + fixture.addressText
      assert(diagram.some(call => call.text === address))
      const end = picture.calls.findIndex((call, i) => i >= start && call.text?.includes(fixture.groupName))
      assert(end > start)
      const icon = signature(picture.calls.slice(start, end - 2))
      const color = renderer.LAYOUT_GROUP_COLORS[fixture.groupIndex % renderer.LAYOUT_GROUP_COLORS.length]
      assert(icon.includes(color))
      assert(canvasOps.includes(icon), 'Canvas and legend disagree for ' + fixture.groupName)
      assert(pictureOps.includes(icon), 'Export and legend disagree for ' + fixture.groupName)
      if (theme === 'light' && fixture.groupIndex === 0) parIcon = icon
      icons.add(icon.replaceAll(color, 'group'))
      start = end + 1
    }
    assert.equal(icons.size, fixtures.length, 'Different fixture types need distinct shapes')
    const { x1, y1 } = geometry.rods[0]
    const rail = calls => calls.filter(c => ['moveTo', 'arc'].includes(c.op)
      && c.args[0] === x1 + page.diagramX && Math.abs(c.args[1] - y1 - page.diagramTop) < 1)
    const layers = rail(canvas.calls)
    assert(layers.filter(c => c.op === 'moveTo').length > 1, 'Metal rails need layered strokes')
    assert(layers.filter(c => c.op === 'arc').length > 1, 'End caps need concentric layers')
    assert.deepEqual(rail(diagram), layers)
    if (theme === 'light') {
      const firstStroke = canvas.calls.indexOf(layers[0]) - 2
      const endCap = canvas.calls.indexOf(layers.at(-1)) + 2
      checkReportSymbols(layout, rod, fixtures[0], parIcon, signature(canvas.calls.slice(firstStroke, endCap)))
    }
    const report = createRecordingContext()
    const labeled = { ...snapshot, fixtures: fixtures.map(f => ({ ...f, reportLabel: f.stableId })) }
    renderer.renderLightingReportPage(report, labeled, renderer.buildLightingReportPages(labeled)[0], theme)
    assert(report.calls.some(c => c.text === 'a'))
    assert(!report.calls.some(c => c.text === 'A001' || c.text === '灯具图例'))
  }
}

async function main() {
  checkPictureSymbols()
  checkPlacementHighlights()
  const empty = runEmptyDiagramHeightCase()
  const small = await runCase('small', [4, 4])
  const single = await runCase('single', [1])
  const onePerRod = await runCase('one-per-rod', [1, 1, 1, 1])
  const dense = await runCase('dense', [200, 200, 100])
  const many = await runCase('many-groups', Array.from({ length: 20 }, () => 1), [
    '超长灯具组名称'.repeat(12), ...Array.from({ length: 19 }, (_, index) => '多组' + (index + 2)),
  ])
  process.stdout.write(JSON.stringify({
    status: 'PASS',
    flow: 'address WXML route -> layout Page -> WXML share binding -> real draw/export callback -> preview/forward/save',
    cases: [empty, small, single, onePerRod, dense, many],
  }) + '\n')
}

main().catch((error) => {
  process.stderr.write((error && error.stack) || String(error))
  process.stderr.write('\n')
  process.exitCode = 1
})
