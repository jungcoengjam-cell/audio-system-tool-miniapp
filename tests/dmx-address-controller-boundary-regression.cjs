'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const Module = require('node:module')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const currentPagePath = path.join(root, 'pages/dmx-address/dmx-address.js')
const beforePagePath = path.join(root, 'tmp/architecture-continuation-2026-10-25/before/pages/dmx-address/dmx-address.js')
const frozenTracePath = path.join(root, 'tmp/architecture-continuation-2026-10-25/phase4-dmx/before-event-trace.json')
// The card gesture contract changed to selection. Keep exact traces for the unaffected flows.
const SHEET_TRACE_SHA256 = '05eac8012cd6259b09e4af30d1d710ca220c9a4fe472a0bacaee1b586d6730fe'
const FLOATING_TRACE_SHA256 = '0c2f996dadaadc21e0e6ebdff3e0f767c967d9830639c2fe3da5c7866362b83d'
const PRE_ANIMATION_BASELINE_SHA256 = '5645869d4b3ef2e8f8a38e8dfd577fae0332c27ff96b880f81b12bdecd47c262'

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function createTimerRuntime(name, events) {
  let nextId = 0
  const tasks = new Map()
  return {
    tasks,
    setTimeout(callback, delay) {
      const id = `${name}-${++nextId}`
      tasks.set(id, { callback, delay, cleared: false })
      events.push({ type: 'setTimeout', runtime: name, id, delay })
      return id
    },
    clearTimeout(id) {
      events.push({ type: 'clearTimeout', runtime: name, id: id ?? null })
      if (tasks.has(id)) tasks.get(id).cleared = true
    },
    run(id, force = false) {
      const task = tasks.get(id)
      if (!task) throw new Error(`unknown timer: ${id}`)
      events.push({ type: 'runTimeout', runtime: name, id, force, cleared: task.cleared })
      if (!task.cleared || force) task.callback()
      tasks.delete(id)
    },
  }
}

function createWxRuntime(name, selectorQueries, selectorQueryHistory, events) {
  const api = {}
  api.createSelectorQuery = function createSelectorQuery() {
    const record = { runtime: name, receiverMatches: this === api, selector: '', execCount: 0, callback: null, callbackRan: false }
    selectorQueries.push(record)
    selectorQueryHistory.push(record)
    const query = {
      in(page) { record.pageMatches = Boolean(page && page._qaName); return query },
      select(selector) { record.selector = selector; return query },
      boundingClientRect(callback) { record.callback = callback; return query },
      exec() { record.execCount += 1; return query },
    }
    return query
  }
  api.disableAlertBeforeUnload = function disableAlertBeforeUnload() {
    events.push({ type: 'disableAlertBeforeUnload', runtime: name, receiverMatches: this === api })
  }
  api.hideLoading = function hideLoading() {
    events.push({ type: 'hideLoading', runtime: name, receiverMatches: this === api })
  }
  return api
}

function makeDate(now) {
  return class RuntimeDate extends Date {
    static now() { return now() }
  }
}

function createEnvironment(sourcePath) {
  const timerEvents = []
  const selectorQueries = []
  const selectorQueryHistory = []
  const wxEvents = []
  const timerA = createTimerRuntime('initial', timerEvents)
  const timerB = createTimerRuntime('replacement', timerEvents)
  const clock = { now: 100 }
  const wxA = createWxRuntime('initial', selectorQueries, selectorQueryHistory, wxEvents)
  const wxB = createWxRuntime('replacement', selectorQueries, selectorQueryHistory, wxEvents)
  let definition = null
  const initialGlobalWx = global.wx
  const noOp = () => {}
  global.wx = new Proxy({
    getStorageSync: () => undefined,
    setStorageSync: noOp,
    removeStorageSync: noOp,
    hideLoading: noOp,
    getSystemInfoSync: () => ({ windowWidth: 390, windowHeight: 844, pixelRatio: 2 }),
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }),
    getMenuButtonBoundingClientRect: () => ({ left: 293, right: 380, top: 28, bottom: 60, width: 87, height: 32 }),
  }, { get: (target, key) => key in target ? target[key] : noOp })
  const sandbox = {
    Page(value) { definition = value },
    wx: wxA,
    Date: makeDate(() => clock.now),
    setTimeout: timerA.setTimeout,
    clearTimeout: timerA.clearTimeout,
    getCurrentPages: () => [],
    getApp: () => ({ globalData: { theme: 'light' } }),
    console,
    require: Module.createRequire(sourcePath),
    module: { exports: {} },
    exports: {},
  }
  try {
    vm.runInNewContext(fs.readFileSync(sourcePath, 'utf8'), sandbox, { filename: sourcePath, timeout: 10000 })
  } catch (error) {
    global.wx = initialGlobalWx
    throw error
  }
  assert.ok(definition && definition.data, `DMX page did not register from ${sourcePath}`)
  return {
    definition,
    sandbox,
    clock,
    timerA,
    timerB,
    timerEvents,
    selectorQueries,
    selectorQueryHistory,
    wxA,
    wxB,
    wxEvents,
    restoreHostWx() {
      if (initialGlobalWx === undefined) delete global.wx
      else global.wx = initialGlobalWx
    },
  }
}

function makePage(definition, name) {
  const patches = []
  const callbacks = []
  const page = {
    ...definition,
    _qaName: name,
    data: clone(definition.data),
    _qaPatches: patches,
    _qaCallbacks: callbacks,
    _qaDeferCallbacks: false,
    setData(patch, callback) {
      const copied = clone(patch)
      patches.push(copied)
      Object.assign(this.data, copied)
      if (!callback) return
      if (this._qaDeferCallbacks) callbacks.push(() => callback.call(this))
      else callback.call(this)
    },
    flushCallbacks() {
      const pending = callbacks.splice(0)
      pending.forEach((callback) => callback())
      return pending.length
    },
  }
  return page
}

function runSheetScenario(page, runtime) {
  const finalized = []
  const steps = []
  page._pageAlive = true
  page._pageVisible = true
  page._contextId = 'context-A'
  page._workspaceRevision = 1
  page._sheetCloseTimers = Object.create(null)
  page._sheetCloseTokens = Object.create(null)
  page.data.fixtureSearchOpen = true
  page.data.fixtureSearchGroupIndex = 0
  page.data.fixtureSearchSelectedModel = 'fixture-a'
  page.data.fixturePickerClosing = false

  assert.equal(page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('initial')), true)
  const initialTimer = page._sheetCloseTimers.fixturePicker
  steps.push({ phase: 'initial-close', timer: initialTimer, token: page._sheetCloseTokens.fixturePicker })

  runtime.sandbox.setTimeout = runtime.timerB.setTimeout
  runtime.sandbox.clearTimeout = runtime.timerB.clearTimeout
  runtime.clock.now = 333
  runtime.sandbox.Date = makeDate(() => runtime.clock.now)
  runtime.sandbox.wx = runtime.wxB

  page.openSheetModal('fixturePicker', 'fixturePickerClosing')
  runtime.timerA.run(initialTimer, true)
  steps.push({ phase: 'runtime-replaced', closing: page.data.fixturePickerClosing, finalized: finalized.slice() })

  const cancelledClose = page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('cancelled-close'))
  assert.equal(cancelledClose, true)
  const cancelledCloseTimer = page._sheetCloseTimers.fixturePicker
  page.cancelSheetClose('fixturePicker', 'fixturePickerClosing')
  runtime.timerB.run(cancelledCloseTimer, true)
  steps.push({ phase: 'cancelled-close', closing: page.data.fixturePickerClosing, finalized: finalized.slice() })

  const staleRepeated = page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('stale-repeat'))
  assert.equal(staleRepeated, true)
  const staleRepeatedTimer = page._sheetCloseTimers.fixturePicker
  const latestRepeated = page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('latest-repeat'))
  assert.equal(latestRepeated, true)
  const latestRepeatedTimer = page._sheetCloseTimers.fixturePicker
  runtime.timerB.run(staleRepeatedTimer, true)
  steps.push({ phase: 'repeated-stale', finalized: finalized.slice(), closing: page.data.fixturePickerClosing })
  runtime.timerB.run(latestRepeatedTimer)
  steps.push({ phase: 'repeated-latest', finalized: finalized.slice(), closing: page.data.fixturePickerClosing })

  const hiddenTimerStarted = page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('hidden-late'))
  assert.equal(hiddenTimerStarted, true)
  const hiddenTimer = page._sheetCloseTimers.fixturePicker
  page.onHide()
  runtime.timerB.run(hiddenTimer, true)
  steps.push({ phase: 'hidden-late', alive: page._pageAlive, visible: page._pageVisible, finalized: finalized.slice() })

  page._pageAlive = true
  page._pageVisible = true
  page.data.fixturePickerClosing = false
  const unloadTimerStarted = page.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => finalized.push('unload-late'))
  assert.equal(unloadTimerStarted, true)
  const unloadTimer = page._sheetCloseTimers.fixturePicker
  page.onUnload()
  runtime.timerB.run(unloadTimer, true)
  steps.push({ phase: 'unload-late', alive: page._pageAlive, visible: page._pageVisible, finalized: finalized.slice() })

  return {
    steps,
    finalized,
    patches: page._qaPatches,
    timers: runtime.timerEvents.slice(),
    tokens: page._sheetCloseTokens,
    timerHandles: page._sheetCloseTimers,
    wxEvents: runtime.wxEvents.slice(),
  }
}

function runGroupScenario(page) {
  page._pageAlive = true
  page._pageVisible = true
  page.data.groups = [{ _lightingGroupId: 'group-A' }, { _lightingGroupId: 'group-B' }]
  for (const method of ['onGroupLongPress', 'onGroupTouchStart', 'onGroupTouchMove', 'onGroupTouchEnd', 'onGroupTouchCancel']) {
    assert.equal(page[method], undefined)
  }
  for (const key of ['swipedGroupIndex', 'swipeDragIndex', 'swipeDragOffset', 'swipeDragging']) {
    assert.equal(key in page.data, false)
  }
  page.toggleGroupSelectionMode()
  page.toggleGroupSelection({ currentTarget: { dataset: { index: 1 } } })
  assert.deepEqual(page.data.pickedGroups, { 'group-B': true })
  page.toggleAllGroups()
  assert.equal(page.data.pickedCount, 2)
  page.toggleAllGroups()
  assert.equal(page.data.pickedCount, 0)
  page.toggleGroupSelectionMode()
  assert.equal(page.data.selecting, false)
  return { patches: page._qaPatches }
}

function runFloatingScenario(page, runtime, verifyAnimationLifecycle) {
  const timerEventStart = runtime.timerEvents.length
  const wxEventStart = runtime.wxEvents.length
  runtime.clock.now = 2000
  page._pageAlive = true
  page._pageVisible = true
  page._suppressFloatingOpenUntil = 0
  page._floatingTransitionId = 0
  page._floatingPositionRequestId = 0
  page._floatingTransitionTimer = null
  page._floatingOrigin = null
  page._floatingClosing = false
  page.data.windowWidth = 390
  page.data.windowHeight = 844
  page.data.overlaySafeTop = 76
  page.data.overlaySafeBottom = 12
  page.data.groupCards = [
    { groupIndex: 0, _lightingGroupId: 'group-A', fixtureChips: [], hasChannelGuide: false },
    { groupIndex: 1, _lightingGroupId: 'group-B', fixtureChips: [], hasChannelGuide: false },
  ]
  page._qaDeferCallbacks = true

  page.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
  page.openFloatingCard({ currentTarget: { dataset: { index: 1 } } })
  const [staleQuery, currentQuery] = runtime.selectorQueries.splice(0, 2)
  if (staleQuery.callback) {
    staleQuery.callbackRan = true
    staleQuery.callback({ left: 1, top: 2, width: 20, height: 30 })
  }
  if (currentQuery.callback) {
    currentQuery.callbackRan = true
    currentQuery.callback({ left: 6, top: 28, width: 180, height: 110 })
  }
  page.flushCallbacks()
  const openingTimer = page._floatingTransitionTimer
  if (verifyAnimationLifecycle) {
    assert.equal(openingTimer, null, 'Opening uses the committed card state without a second timer')
    assert.equal(page._qaPatches.filter(patch => patch.floatingVisible === true).length, 1, 'Only the latest measured card opens')
    assert.equal(page.data.floatingChipLimit, 0, 'An empty card has no chips to load')
  }
  page.closeFloatingCard()
  page.flushCallbacks()
  const closingTimer = page._floatingTransitionTimer
  let reopenedQuery
  if (verifyAnimationLifecycle) {
    assert.ok(closingTimer, 'the floating-card close timer starts after its closing view update commits')
    page.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    assert.equal(page._floatingClosing, true)
    assert.equal(runtime.selectorQueries.length, 0, 'opening is ignored during the floating-card close animation')
    if (openingTimer) runtime.timerB.run(openingTimer, true)
    assert.equal(page._floatingTransitionTimer, closingTimer, 'a stale opening callback cannot clear the active close timer')
    runtime.timerB.run(closingTimer, true)
    assert.equal(page.data.floatingVisible, false)
    assert.equal(page._floatingClosing, false)
    page.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    reopenedQuery = runtime.selectorQueries.shift()
    assert.ok(reopenedQuery, 'a fresh open can start after the close animation completes')
  } else {
    page.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    reopenedQuery = runtime.selectorQueries.shift()
    runtime.timerB.run(openingTimer, true)
    runtime.timerB.run(closingTimer, true)
  }
  if (reopenedQuery.callback) {
    reopenedQuery.callbackRan = true
    reopenedQuery.callback({ left: 12, top: 34, width: 190, height: 120 })
  }
  page.flushCallbacks()
  const finalOpeningTimer = page._floatingTransitionTimer
  if (verifyAnimationLifecycle) assert.equal(finalOpeningTimer, null, 'Reopening needs no follow-up timer')
  else runtime.timerB.run(finalOpeningTimer)

  assert.equal(page.data.floatingGroup._lightingGroupId, 'group-A')
  assert.equal(page.data.floatingVisible, true)
  assert.equal(runtime.selectorQueries.length, 0)
  assert.equal(runtime.wxEvents.filter((item) => item.type === 'createSelectorQuery').every((item) => item.runtime === 'replacement' && item.receiverMatches), true)
  return {
    patches: page._qaPatches,
    selectors: runtime.selectorQueryHistory.map(({ runtime: source, receiverMatches, selector, execCount, callbackRan, pageMatches }) => ({
      runtime: source, receiverMatches, selector, execCount, callbackRan, pageMatches,
    })),
    wxEvents: runtime.wxEvents.slice(wxEventStart),
    timers: runtime.timerEvents.slice(timerEventStart),
    state: {
      groupId: page.data.floatingGroup?._lightingGroupId || '',
      visible: page.data.floatingVisible,
      style: page.data.floatingStyle,
      closing: page._floatingClosing,
      transitionId: page._floatingTransitionId,
      positionRequestId: page._floatingPositionRequestId,
      timer: page._floatingTransitionTimer,
    },
  }
}

function runScenario(sourcePath) {
  const runtime = createEnvironment(sourcePath)
  try {
    const sheetPage = makePage(runtime.definition, 'sheet')
    const sheet = runSheetScenario(sheetPage, runtime)

    const groupPage = makePage(runtime.definition, 'group')
    const group = runGroupScenario(groupPage, runtime)

    const floatingPage = makePage(runtime.definition, 'floating')
    const floating = runFloatingScenario(floatingPage, runtime, sourcePath === currentPagePath)

    return { sheet, group, floating }
  } finally {
    runtime.restoreHostWx()
  }
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

const trace = runScenario(process.argv.includes('--capture-before') ? beforePagePath : currentPagePath)
const actualDigest = digest(trace)

if (process.argv.includes('--capture-before')) {
  fs.mkdirSync(path.dirname(frozenTracePath), { recursive: true })
  fs.writeFileSync(frozenTracePath, `${JSON.stringify(trace, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify({ captured: frozenTracePath, sha256: actualDigest }, null, 2))
} else {
  assert.equal(digest(trace.sheet), SHEET_TRACE_SHA256, 'sheet lifecycle trace changed')
  assert.equal(digest(trace.floating), FLOATING_TRACE_SHA256, 'floating-card lifecycle trace changed')
  if (process.argv.includes('--compare-before')) {
    const beforeTrace = runScenario(beforePagePath)
    assert.equal(digest(beforeTrace), PRE_ANIMATION_BASELINE_SHA256, 'historical pre-animation trace changed')
    assert.deepEqual(trace.sheet, beforeTrace.sheet, 'unrelated sheet lifecycle behavior changed')
    assert.deepEqual(trace.floating.selectors, beforeTrace.floating.selectors, 'floating-card selector queries changed')
    assert.deepEqual(trace.floating.wxEvents, beforeTrace.floating.wxEvents, 'floating-card platform calls changed')
    assert.deepEqual(trace.floating.state, { ...beforeTrace.floating.state, style: 'left:16px;top:324px;width:358px;height:196px;' },
      'floating-card final state must match the current four-column layout')
    console.log(JSON.stringify({
      currentSha256: actualDigest,
      beforeSha256: digest(beforeTrace),
      unaffectedFlowsMatched: true,
      approvedDifference: 'ignore reopen during floating-card close animation',
    }, null, 2))
  } else {
    console.log(JSON.stringify({ sha256: actualDigest, frozenTrace: 'matched' }, null, 2))
  }
}
