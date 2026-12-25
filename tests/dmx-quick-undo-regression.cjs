'use strict'

const assert = require('node:assert/strict')
const { mock } = require('node:test')
const { createRuntime } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

function withControlledClock(body) {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  try { body(milliseconds => mock.timers.tick(milliseconds)) }
  finally { mock.timers.reset() }
}

function chooseScope(runtime, page, title) {
  page.showQuickUndoMenu()
  const sheet = runtime.modals.shift()
  const tapIndex = sheet.itemList.findIndex(item => item.startsWith(title))
  assert(tapIndex >= 0, 'Missing scope: ' + title)
  sheet.success({ tapIndex })
  return sheet.itemList
}

for (const mode of ['portrait', 'landscape']) {
  const runtime = createRuntime()
  try {
    runtime.seed()
    const page = runtime.make(mode)
    const [a, b, c, d] = page._fixtures.map(f => f.stableId)
    const [rod, otherRod] = page._layout.internalRods.map(r => r.id)
    runtime.place(page, 0)
    const original = JSON.parse(JSON.stringify(page._layout))
    const checks = JSON.parse(JSON.stringify(page._scheme.checksById || {}))

    page.startPlacement()
    assert(page.placeQuickAt(rod, .25))
    assert(page.placeQuickAt(otherRod, .75))
    page.finishPlacement()
    assert.equal(page._quickSession.active, false)
    assert.equal(Object.keys(page._layout.positionsById).length, 3)
    const scopes = chooseScope(runtime, page, '撤销本次布灯')
    assert(scopes.some(s => s === '撤销本次布灯 · 2 台'))
    assert(scopes.some(s => s.startsWith('撤出当前组') && s.endsWith('3 台')))
    assert(scopes.some(s => s.startsWith('撤出当前杆') && s.endsWith('1 台')))
    assert.deepEqual(page._layout.positionsById, original.positionsById)
    assert.equal(page.data.quickCanRestore, true)
    assert.match(page.data.quickUndoHint, /2 台/)
    assert(page.undoQuick())
    assert.equal(Object.keys(page._layout.positionsById).length, 3)
    assert.match(page.data.quickUndoHint, /已恢复 2 台/)

    chooseScope(runtime, page, '撤出当前杆')
    assert(!page._layout.positionsById[c])
    assert(page._layout.positionsById[a] && page._layout.positionsById[b])
    assert(page.undoQuick())
    chooseScope(runtime, page, '撤出当前组')
    assert.deepEqual(page._layout.positionsById, {})
    assert(page.undoQuick())

    chooseScope(runtime, page, '清空全图')
    let modal = runtime.modals.shift()
    assert.match(modal.content, /3 台/)
    modal.success({ confirm: false })
    assert.equal(Object.keys(page._layout.positionsById).length, 3)
    chooseScope(runtime, page, '清空全图')
    runtime.answer(true)
    assert.deepEqual(page._layout.positionsById, {})
    assert.deepEqual(page._layout.internalRods, original.internalRods)
    assert.deepEqual(page._scheme.checksById || {}, checks)
    assert(page.undoQuick())
    assert.equal(Object.keys(page._layout.positionsById).length, 3)

    page.startPlacement()
    assert(page.placeQuickAt(rod, .5))
    assert(page._layout.positionsById[d])
    assert.equal(page._quickSession.active, false, 'complete group ends the session')
    chooseScope(runtime, page, '撤销本次布灯')
    assert(!page._layout.positionsById[d])
    assert(page._layout.positionsById[a] && page._layout.positionsById[b] && page._layout.positionsById[c])

    page.showQuickUndoMenu()
    const staleSheet = runtime.modals.shift()
    page._contextId = 'different-context'
    staleSheet.success({ tapIndex: 0 })
    assert.equal(Object.keys(page._layout.positionsById).length, 3)
    console.log('PASS quick undo ' + mode)
  } finally { runtime.dispose() }
}

withControlledClock(advance => {
  const runtime = createRuntime()
  try {
    runtime.seed()
    const page = runtime.make('portrait')
    const rod = page._layout.internalRods[0].id
    assert.equal(page.data.quickUndoVisible, false)

    page.startPlacement()
    assert(page.placeQuickAt(rod, .2))
    assert.equal(page.data.quickUndoVisible, true)
    advance(5000)
    assert(page.placeQuickAt(rod, .4), 'a later placement refreshes the expiry')
    advance(6999)
    assert.equal(page.data.quickUndoVisible, true)
    advance(1)
    assert.equal(page.data.quickUndoVisible, false)
    assert.equal(page.data.quickCanUndo, true, 'expiry hides the control without clearing undo history')

    assert(page.undoQuick())
    assert.equal(page.data.quickUndoVisible, true, 'remaining history stays briefly available after undo')
    advance(7000)
    assert.equal(page.data.quickUndoVisible, false)
    assert(page.undoQuick())
    assert.equal(page.data.quickCanUndo, false)
    assert.equal(page.data.quickUndoVisible, false, 'the final undo hides immediately')

    assert(page.placeQuickAt(rod, .6))
    page.showQuickUndoMenu()
    const sheet = runtime.modals.shift()
    const clearAll = sheet.itemList.findIndex(item => item.startsWith('清空全图'))
    assert(clearAll >= 0)
    sheet.success({ tapIndex: clearAll })
    runtime.answer(true)
    assert.equal(page.data.quickUndoVisible, true)
    assert.match(page.data.quickUndoHint, /可恢复/)
    advance(7000)
    assert.equal(page.data.quickUndoVisible, false)
    assert.equal(page.data.quickUndoHint, '')

    assert(page.undoQuick())
    const placedId = Object.keys(page._layout.positionsById)[0]
    page.selectQuick(placedId)
    assert(page.removeQuick(), 'removing a selected fixture starts the undo lifetime')
    assert.equal(page.data.quickUndoVisible, true)
    assert(page._quickUndoTimer)
    page.onHide()
    assert.equal(page._quickUndoTimer, null)
    assert.equal(page.data.quickUndoVisible, false)
    assert.equal(page.data.quickUndoHint, '')
    console.log('PASS quick undo visibility lifetime')
  } finally { runtime.dispose() }
})

withControlledClock(() => {
  const runtime = createRuntime()
  try {
    runtime.seed()
    const page = runtime.make('portrait')
    page.startPlacement()
    runtime.state.failWrites = true
    assert.equal(page.placeQuickAt(page._layout.internalRods[0].id, .2), false)
    assert.equal(page.data.quickUndoVisible, false)
    assert.equal(page.data.quickCanUndo, false)
    assert.equal(page._quickUndoTimer, null)
    console.log('PASS failed quick save leaves undo hidden')
  } finally { runtime.dispose() }
})
