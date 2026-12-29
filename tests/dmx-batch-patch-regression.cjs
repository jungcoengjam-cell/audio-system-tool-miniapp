'use strict'

const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const { createRuntime } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const groups = [200, 200, 100].map((count, index) => ({
  name: `灯组 ${index + 1}`, fixtureSource: 'library', fixtureModel: 'TL-SL323',
  channelCount: '2', libraryChannelCount: '2', fixtureCount: String(count), targetUniverse: 'A',
}))

function runScenario(page, event, { verifyPatches = false, capture = false, onStep } = {}) {
  assert.equal(page._calculationResult.fixtures.length, 500)
  const states = []
  function step(name, action) {
    page._qaPatches.length = 0
    const start = performance.now()
    action()
    const elapsed = performance.now() - start
    const patches = page._qaPatches
    if (onStep) onStep(name, elapsed, patches)
    if (capture) states.push({
      selected: page.data.batchSelectedItems.map(item => ({ ...item })),
      total: page.data.batchSelectedTotal,
      rows: page.data.fixtureSearchResults.map(item => [item.model, item.batchSelected]),
      layout: [page.data.fixtureSearchResultsHeight, page.data.fixtureBatchFooterHeight, page.data.batchSelectedListHeight],
      groups: page.data.groups.map(item => [item.fixtureModel, item.fixtureCount]),
    })
    return patches
  }
  step('open', () => page.openBatchFixtureSearch())
  const [a, b] = page.data.fixtureSearchResults.filter(item => item.model !== 'TL-SL323').slice(0, 2).map(item => item.model)
  assert(a && b)
  const toggle = model => page.toggleBatchFixture(event({ model }))
  const quantity = (model, delta) => page.adjustBatchQuantity(event({ model, delta }))
  const aIndex = page.data.fixtureSearchResults.findIndex(item => item.model === a)
  const patches = step('select', () => toggle(a))
  if (verifyPatches) {
    assert.equal(patches.length, 1)
    assert.equal(patches[0][`fixtureSearchResults[${aIndex}].batchSelected`], true)
    assert(!Object.hasOwn(patches[0], 'fixtureSearchResults'))
  }
  step('select', () => toggle(b))
  const quantityPatches = step('quantity', () => quantity(a, 2))
  if (verifyPatches) assert.deepEqual(Object.keys(quantityPatches[0]).sort(), ['batchSelectedItems[0].quantity', 'batchSelectedTotal'])
  assert.equal(page.data.batchSelectedTotal, 4)
  const noChange = step('clamp', () => quantity(b, -1))
  if (verifyPatches) assert.equal(noChange.length, 0)
  step('filter', () => { page.data.fixtureSearchKeyword = b; page.applyFixtureSearch() })
  assert(!page.data.fixtureSearchResults.some(item => item.model === a))
  const hidden = step('remove-hidden', () => toggle(a))
  if (verifyPatches) assert(!Object.keys(hidden[0]).some(key => key.startsWith('fixtureSearchResults[')))
  assert.equal(page.data.batchSelectedTotal, 1)
  step('clear', () => { page.data.fixtureSearchKeyword = ''; page.applyFixtureSearch() })
  step('select', () => toggle(a))
  step('quantity', () => quantity(a, 2))
  step('confirm', () => page.confirmBatchAdd())
  assert.equal(page.data.groups.reduce((sum, item) => sum + Number(item.fixtureCount), 0), 504)
  return states
}

if (require.main === module) {
  const runtime = createRuntime()
  runtime.seed(groups)
  try {
    const page = runtime.make('main')
    runScenario(page, runtime.event, { verifyPatches: true })
    page.toggleGroupSelectionMode()
    page.data.groups[0]._lightingGroupId = 'group.with[brackets]'
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    assert.equal(page.data.pickedGroups['group.with[brackets]'], true)
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    assert(!Object.hasOwn(page.data.pickedGroups, 'group.with[brackets]'))
    assert.equal(page.data.pickedCount, 0)
    console.log('DMX batch patch regression passed: 500 fixtures, selection, hidden removal, quantity, confirmation and group keys.')
  } finally {
    runtime.dispose()
  }
}

module.exports = { groups, runScenario }
