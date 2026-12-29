'use strict'

const assert = require('node:assert/strict')
const { createRuntime, clone } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')
const aliasApi = require('../utils/model-alias-search')

const bytes = value => Buffer.byteLength(JSON.stringify(value))
const chipFields = ['accessibleLabel', 'addressText', 'checked', 'color', 'id', 'placed', 'placedElsewhere', 'placedTextColor', 'shortRodName']
for (const count of [100, 200]) {
  const runtime = createRuntime()
  try {
    runtime.seed([{
      name: '舞台灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323',
      channelCount: '2', libraryChannelCount: '2', fixtureCount: String(count), targetUniverse: 'A',
    }])
    const main = runtime.make('main')
    const first = main._calculationResult.fixtures[0]
    runtime.checkMain(main, first)
    const page = runtime.make('portrait')
    assert.equal(page.data.quickChecked, 1, 'The canvas keeps verified marks before management opens')
    assert.equal(page.data.quickPending.length, count)
    assert.deepEqual(Object.keys(page.data.quickPending[0]).sort(), ['address', 'id'])
    assert.equal(page.data.quickPending[0].id, first.stableId)
    assert.equal(page.data.placementGroups.length, 0, 'Closed management defers its full fixture payload')
    page.openCanvasManagement()
    const initial = page.data.placementGroups[0].fixtures
    assert.equal(initial.length, count)
    assert.equal(initial[0].checked, true, 'Opening management restores verified marks')
    assert.deepEqual(Object.keys(initial[0]).sort(), chipFields)
    assert.equal(page._scheme.checksById[first.stableId].fingerprint, JSON.stringify(['TL-SL323', 2, 'A', 1, 2]))
    const layout = clone(page._layout)
    const [source, other] = layout.internalRods
    layout.positionsById = Object.fromEntries(page._fixtures.map((fixture, i) =>
      [fixture.stableId, { rodId: source.id, t: (i + 1) / (count + 1) }]))
    assert.equal(page.saveLayoutOnly(layout), true)
    page.openPlacementPanel(source.id)
    const patch = page._qaPatches.findLast(item => item.previewItems?.length === count)
    assert(patch)
    assert.equal(page._qaPatches.some(item => 'selectedRodOverview' in item), false)
    assert.equal(patch.selectedRodCount, count)
    const rows = patch.placementGroups[0].fixtures
    const fullRows = page._unfilteredPlacementGroups[0].fixtures
    assert.equal(fullRows.length, count)
    assert.equal(rows.length, count)
    rows.forEach((row, index) => {
      const fixture = page._fixtures[index]
      assert.equal(fullRows[index].fixtureModel, 'TL-SL323')
      assert.deepEqual(Object.keys(row).sort(), chipFields)
      for (const field of chipFields) assert.equal(row[field], fullRows[index][field])
      assert.equal(row.checked, index === 0)
      assert.equal(row.id, fixture.stableId)
      assert.match(row.accessibleLabel, /已放在当前灯杆/)
      const preview = patch.previewItems[index]
      assert.equal(preview.id, row.id)
      assert.equal(preview.addressText, fixture.addressText)
      assert.equal(preview.scrollId, 'preview-' + row.id)
      assert.equal(preview.t, layout.positionsById[row.id].t)
    })
    const legacyPreview = patch.previewItems.map((item, i) => ({ ...item, groupName: fullRows[i].groupName, index: i + 1 }))
    const legacyBytes = bytes({ ...patch, placementGroups: page._unfilteredPlacementGroups, previewItems: legacyPreview, selectedRodOverview: legacyPreview })
    assert(bytes(patch) < legacyBytes * 0.5)
    console.log(count + ' fixtures, reconstructed previous / actual patch bytes', legacyBytes, bytes(patch))
    const search = value => page.onPlacementFilterInput(runtime.event({}, { value }))
    search('A001')
    assert.deepEqual(page.data.placementGroups[0].fixtures, [rows[0]])
    page.onResize({ size: { windowWidth: 844, windowHeight: 390 } })
    assert.deepEqual(page.data.placementGroups[0].fixtures, [rows[0]])
    assert.deepEqual(page.data.previewItems, patch.previewItems)
    page.onSelectRod(runtime.event({ rodId: other.id }))
    assert.equal(page.data.previewItems.length, 0)
    const elsewhere = page.data.placementGroups[0].fixtures[0]
    assert(elsewhere.placedElsewhere && elsewhere.shortRodName && elsewhere.checked)
    page.onSelectRod(runtime.event({ rodId: source.id }))
    page.onResize({ size: { windowWidth: 390, windowHeight: 844 } })
    search('TL-SL323')
    assert.deepEqual(page.data.placementGroups[0].fixtures, rows)
    search('no such fixture')
    assert.deepEqual(page.data.placementGroups, [])
    search('')
    assert.deepEqual(page.data.placementGroups, patch.placementGroups)
    const exported = page.buildExportSnapshot()
    assert.deepEqual(exported.fixtures.map(item => item.stableId), rows.map(row => row.id))
    assert.equal(exported.fixtures.at(-1).fixtureModel, 'TL-SL323')
  } finally { runtime.dispose() }
}

{
  const pageFactoryPath = require.resolve('../pages/dmx-layout/page-factory')
  const originalFindModelAliasMatches = aliasApi.findModelAliasMatches
  const runtime = createRuntime()
  let aliasLookupCalls = 0
  try {
    aliasApi.findModelAliasMatches = (model, query) => {
      aliasLookupCalls += 1
      return originalFindModelAliasMatches(model, query)
    }
    delete require.cache[pageFactoryPath]
    runtime.seed(['A', 'B', 'C'].map((targetUniverse, index) => ({
      name: '舞台灯组 ' + (index + 1), fixtureSource: 'library', fixtureModel: 'TL-SL323',
      channelCount: '2', libraryChannelCount: '2', fixtureCount: String(index === 2 ? 100 : 200), targetUniverse,
    })))
    const page = runtime.make('portrait')
    page.openPlacementPanel(page._layout.internalRods[0].id)
    assert.equal(page._fixtures.length, 500)
    const search = (value, expectedRows) => {
      aliasLookupCalls = 0
      page.onPlacementFilterInput(runtime.event({}, { value }))
      const rows = page.data.placementGroups.flatMap((group) => group.fixtures)
      assert.equal(rows.length, expectedRows, value + ': visible fixture count is unchanged')
      assert.equal(aliasLookupCalls, 1, value + ': aliases are looked up once for the one distinct fixture model')
    }
    search('no-such-fixture', 0)
    search('SH-200CS', 500)
    search('A001', 1)
    console.log('PASS 500 fixture placement search performs one alias lookup per distinct model')
  } finally {
    aliasApi.findModelAliasMatches = originalFindModelAliasMatches
    delete require.cache[pageFactoryPath]
    runtime.dispose()
  }
}
