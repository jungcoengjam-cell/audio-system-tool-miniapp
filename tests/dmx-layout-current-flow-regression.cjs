'use strict'

const assert = require('node:assert/strict')
const { mock } = require('node:test')
const { createRuntime, clone, model, stageLightingProductIndex } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const cases = []
function test(name, body) { cases.push({ name, body }) }
function seedSingleGroup(runtime, fixtureCount = 4, fixtureModel = 'TL-SL323', channelCount = 2) {
  const product = stageLightingProductIndex.get(fixtureModel)
  assert(product, `Missing approved catalog fixture ${fixtureModel}`)
  runtime.seed([{
    name: product.name,
    fixtureSource: 'library',
    fixtureModel: product.model,
    channelCount: String(channelCount),
    libraryChannelCount: String(channelCount),
    fixtureCount: String(fixtureCount),
    targetUniverse: 'A',
  }])
}
function makeCurrentPage(runtime) {
  const page = runtime.make('portrait')
  assert.equal(page.route, 'pages/dmx-layout/dmx-layout', 'Use the registered portrait route for current-flow checks')
  return page
}
function currentScheme(runtime, contextId) {
  const latest = runtime.workspace.readLightingWorkspace(contextId)
  assert.equal(latest.ok, true, 'Expected the current synthetic workspace to remain readable')
  return latest.scheme
}
function currentRevision(runtime, contextId) {
  const latest = runtime.workspace.readLightingWorkspace(contextId)
  assert.equal(latest.ok, true, 'Expected the current synthetic workspace to remain readable')
  return latest.revision
}
function withControlledClock(body) {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() })
  try {
    return body({ advance: milliseconds => mock.timers.tick(milliseconds) })
  } finally {
    mock.timers.reset()
  }
}
function withVibrationSpy(body) {
  const originalVibrateShort = global.wx.vibrateShort
  const vibrationTypes = []
  global.wx.vibrateShort = options => vibrationTypes.push(options && options.type)
  try {
    return body(vibrationTypes)
  } finally {
    global.wx.vibrateShort = originalVibrateShort
  }
}
function placedOnCurrentTarget(page, fixtureId) {
  const row = (page.data.placementGroups || []).flatMap(group => group.fixtures || [])
    .find(fixture => fixture.id === String(fixtureId))
  assert(row, `Missing placement chip ${fixtureId}`)
  return row.placed && !row.placedElsewhere
}
function assertSelectedRodPreview(page, selectedFixture, rodId, expectedFixtureIds) {
  assert.equal(page.data.selectedRodId, rodId, 'The preview belongs to the active rod')
  assert.equal(page.data.selectedRodCount, expectedFixtureIds.length, 'The rod count reflects the visible preview')
  assert.deepEqual(page.data.previewItems.map(item => item.id).sort(),
    expectedFixtureIds.slice().sort(),
    'The rod preview contains the expected fixture identities')
  assert.equal(page.data.currentRodSelectedAddress, selectedFixture.addressText,
    'The selected address is visible in the current rod summary')
  assert.equal(placedOnCurrentTarget(page, selectedFixture.stableId), true,
    'The selected fixture row reflects its active-target preview state')
}

test('placement search filters the cached priority and remaining groups without rebuilding layout data', () => {
  const runtime = createRuntime()
  try {
    runtime.seed([
      { name: '已放灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '1', targetUniverse: 'A' },
      { name: '未放灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '1', targetUniverse: 'A' },
    ])
    const page = makeCurrentPage(runtime)
    const targetRodId = page._layout.internalRods[0].id
    runtime.place(page, 0)
    page.openPlacementPanel(targetRodId)
    const priorityAddress = page._fixtures[0].addressText
    const remainingAddress = page._fixtures[1].addressText
    const originalIds = page.data.placementGroups.flatMap(group => group.fixtures.map(fixture => fixture.id))
    assert.equal(originalIds.length, 2, 'Small fixture groups are present before filtering')
    assert.equal(page.data.placementGroups[0].renderId.startsWith('priority:'), true)
    assert.equal(page.data.placementGroups[1].renderId.startsWith('remaining:'), true)
    assert.equal(page.data.placementGroups[1].showPriorityDivider, true, 'Mixed priority and remaining groups show one divider')
    const unchangedOverview = JSON.stringify({
      layout: page.data.layout,
      previewItems: page.data.previewItems,
      groundPreviewItems: page.data.groundPreviewItems,
    })

    const search = (value) => {
      const start = page._qaPatches.length
      page.onPlacementFilterInput(runtime.event({}, { value }))
      return page._qaPatches.slice(start)
    }
    const remainingPatch = search(remainingAddress)
    assert.equal(remainingPatch.length, 1, 'A search produces one setData call')
    assert.deepEqual(Object.keys(remainingPatch[0]).sort(), ['placementFilterText', 'placementGroups'])
    assert.deepEqual(remainingPatch[0].placementGroups.flatMap(group => group.fixtures.map(fixture => fixture.id)), [page._fixtures[1].stableId])
    assert.equal(remainingPatch[0].placementGroups[0].renderId.startsWith('remaining:'), true)
    assert.equal(remainingPatch[0].placementGroups[0].showPriorityDivider, false,
      'Filtering out all priority fixtures removes the divider')
    assert.equal(JSON.stringify({
      layout: page.data.layout,
      previewItems: page.data.previewItems,
      groundPreviewItems: page.data.groundPreviewItems,
    }), unchangedOverview, 'Filtering does not resend or mutate layout and overview state')
    assert.equal(search(remainingAddress).length, 0, 'Repeating the exact search text skips setData')

    const priorityPatch = search(priorityAddress)
    assert.equal(priorityPatch.length, 1)
    assert.deepEqual(priorityPatch[0].placementGroups.flatMap(group => group.fixtures.map(fixture => fixture.id)), [page._fixtures[0].stableId])
    assert.equal(priorityPatch[0].placementGroups[0].renderId.startsWith('priority:'), true)
    const emptyPatch = search('no-such-fixture')
    assert.equal(emptyPatch.length, 1)
    assert.deepEqual(emptyPatch[0].placementGroups, [], 'No-match search renders an empty placement list')
    const restoredPatch = search('')
    assert.equal(restoredPatch.length, 1)
    assert.deepEqual(restoredPatch[0].placementGroups.flatMap(group => group.fixtures.map(fixture => fixture.id)), originalIds,
      'Clearing search restores the exact fixture identities and order')
    assert.equal(restoredPatch[0].placementGroups[1].showPriorityDivider, true,
      'Clearing search restores the mixed priority divider')

    search(remainingAddress)
    page.onPanelFixtureTap(runtime.event({ fixtureId: page._fixtures[1].stableId }))
    assert(page._pendingFixtureTap, 'The fixture tap remains pending before the double-tap window ends')
    const patchesBeforeSameInput = page._qaPatches.length
    page.onPlacementFilterInput(runtime.event({}, { value: remainingAddress }))
    assert.equal(page._pendingFixtureTap, null, 'Repeated input still settles the pending fixture tap first')
    assert(page._layout.positionsById[page._fixtures[1].stableId], 'Settling the pending tap places the fixture')
    assert(page._qaPatches.slice(patchesBeforeSameInput).some(patch => Array.isArray(patch.placementGroups)),
      'The placement update refreshes cached list state without a redundant filter patch')
    const placedRow = page.data.placementGroups.flatMap(group => group.fixtures)
      .find(fixture => fixture.id === page._fixtures[1].stableId)
    assert.equal(placedRow.placed && !placedRow.placedElsewhere, true, 'The refreshed search row reports its new placement state')
    assert.equal(page.data.placementGroups[0].renderId.startsWith('remaining:'), true, 'Placement does not reorder a fixture within the open panel session')

    const positionsBeforeArrange = clone(page._layout.positionsById)
    page.applySettingsLayout(clone(page._layout), new Set(), true)
    assert.notDeepEqual(page._layout.positionsById, positionsBeforeArrange, 'Uniform arrangement changes current positions')
    page.undoLayoutArrangement()
    assert.deepEqual(page._layout.positionsById, positionsBeforeArrange, 'Undo restores the saved arrangement')
    const undoSearchRows = page.data.placementGroups.flatMap(group => group.fixtures)
    assert.deepEqual(undoSearchRows.map(fixture => fixture.addressText), [remainingAddress], 'Undo keeps the current placement filter')
    assert.equal(undoSearchRows[0].placed && !undoSearchRows[0].placedElsewhere, true, 'Undo refreshes cached row placement state')
    const patchesBeforeSameAfterUndo = page._qaPatches.length
    page.onPlacementFilterInput(runtime.event({}, { value: remainingAddress }))
    assert.equal(page._qaPatches.length, patchesBeforeSameAfterUndo, 'The same raw query remains a no-op after undo refresh')
  } finally { runtime.dispose() }
})

test('500-fixture placement search sends only the matching list rows', () => {
  const runtime = createRuntime()
  try {
    runtime.seed([200, 200, 100].map((fixtureCount, index) => ({
      name: `大场景灯组 ${index + 1}`,
      fixtureSource: 'library',
      fixtureModel: 'TL-SL323',
      channelCount: '2',
      libraryChannelCount: '2',
      fixtureCount: String(fixtureCount),
      targetUniverse: 'A',
    })))
    const page = makeCurrentPage(runtime)
    page.openPlacementPanel(page._layout.internalRods[0].id)
    const fullPatch = [...page._qaPatches].reverse().find(patch => Array.isArray(patch.placementGroups))
    assert(fullPatch, 'Opening the placement panel produces the full-list baseline patch')
    const fullPatchBytes = Buffer.byteLength(JSON.stringify(fullPatch), 'utf8')
    assert.equal(fullPatch.placementGroups.reduce((count, group) => count + group.fixtures.length, 0), 500,
      'The reproducible large scene uses the supported 500-fixture limit')

    const start = page._qaPatches.length
    page.onPlacementFilterInput(runtime.event({}, { value: 'A001' }))
    const searchPatches = page._qaPatches.slice(start)
    assert.equal(searchPatches.length, 1)
    assert.deepEqual(Object.keys(searchPatches[0]).sort(), ['placementFilterText', 'placementGroups'])
    assert.deepEqual(searchPatches[0].placementGroups.flatMap(group => group.fixtures.map(fixture => fixture.addressText)), ['A001'])
    const searchPatchBytes = Buffer.byteLength(JSON.stringify(searchPatches[0]), 'utf8')
    assert(searchPatchBytes < fullPatchBytes / 20,
      `Search patch should be at least 20x smaller than the 500-fixture refresh (${searchPatchBytes}/${fullPatchBytes} bytes)`)
    console.log(`500-fixture placement search payload: ${fullPatchBytes} -> ${searchPatchBytes} bytes`)
  } finally { runtime.dispose() }
})

test('30 current-page fixture placements keep unique positions and preserve verified checks when unplaced', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 30)
    const addressPage = runtime.make('main')
    assert.equal(addressPage._calculationResult.fixtures.length, 30)
    const checkedFixture = addressPage._calculationResult.fixtures[0]
    runtime.checkMain(addressPage, checkedFixture)
    const checksBefore = clone(currentScheme(runtime, addressPage._contextId).checksById)
    assert(checksBefore[checkedFixture.stableId], 'Fixture check must be persisted through the real address Page first')

    const page = makeCurrentPage(runtime)
    assert.equal(page._fixtures.length, 30)
    const rodId = page._layout.internalRods[0].id
    page.openPlacementPanel(rodId)
    for (const fixture of page._fixtures) {
      const layoutBeforeSelection = clone(page._layout)
      const writesBeforeSelection = runtime.stats.writes
      page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
      assert.deepEqual(page._layout, layoutBeforeSelection, 'A tap stays pending until the double-tap window ends')
      assert.equal(runtime.stats.writes, writesBeforeSelection, 'The pending tap does not persist early')
      page.settlePendingFixtureTap()
      assert(page._layout.positionsById[fixture.stableId], 'A completed tap places the fixture on the locked rod')
    }

    let saved = currentScheme(runtime, page._contextId)
    const positions = Object.values(saved.layout.positionsById)
    assert.equal(positions.length, 30)
    assert.equal(new Set(positions.map(position => position.t)).size, 30, 'Each of the 30 placements needs its own rod coordinate')
    assert(positions.every(position => position.rodId === rodId && position.t >= 0 && position.t <= 1))
    assert.deepEqual(saved.checksById, checksBefore, 'Placement must not discard independently saved fixture checks')

    page.onPanelFixtureTap(runtime.event({ fixtureId: checkedFixture.stableId }))
    assert.deepEqual(page._layout.positionsById[checkedFixture.stableId], saved.layout.positionsById[checkedFixture.stableId],
      'A completed tap waits for the double-tap window before withdrawing')
    page.settlePendingFixtureTap()
    assert.equal(runtime.modals.length, 0, 'Withdrawing a current-target fixture does not open a confirmation')
    saved = currentScheme(runtime, page._contextId)
    assert.equal(Object.keys(saved.layout.positionsById).length, 29)
    assert.deepEqual(saved.checksById, checksBefore, 'Withdrawing must preserve checks')
  } finally { runtime.dispose() }
})

test('the first fixture tap previews the selected rod and address before one placement save', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2)
    const page = makeCurrentPage(runtime)
    const fixture = page._fixtures[0]
    const rodId = page._layout.internalRods[0].id
    page.openPlacementPanel(rodId)
    const localBefore = clone(page._layout)
    const savedBefore = clone(currentScheme(runtime, page._contextId).layout)
    const writesBefore = runtime.stats.writes
    const revisionBefore = currentRevision(runtime, page._contextId)

    assert.equal(page.data.selectedRodCount, 0)
    assert.deepEqual(page.data.previewItems, [])
    assert.equal(placedOnCurrentTarget(page, fixture.stableId), false)

    withControlledClock(clock => withVibrationSpy(vibrationTypes => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
      assert.deepEqual(vibrationTypes, ['light'], 'The first tap vibrates before placement persistence')
      assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
      assert.deepEqual(page._layout, localBefore, 'First-tap preview does not mutate the committed layout')
      assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore,
        'First-tap preview does not write layout storage')
      assert.equal(runtime.stats.writes, writesBefore, 'The placement is not persisted before gesture disambiguation')
      assert.equal(currentRevision(runtime, page._contextId), revisionBefore,
        'The first tap does not create a placement revision before disambiguation')

      page.updateLayoutData()
      assert(page._pendingFixtureTap, 'A no-argument layout refresh retains the pending fixture intent')
      assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
      assert.deepEqual(page._layout, localBefore, 'A layout refresh does not commit the pending placement')
      const commitPatchStart = page._qaPatches.length
      clock.advance(500)
      const commitPatches = page._qaPatches.slice(commitPatchStart)
        .filter(patch => Array.isArray(patch.previewItems))
      assert(commitPatches.length > 0, 'The completed timer commit refreshes the rod preview')
      assert(commitPatches.every(patch => patch.previewItems.some(item => item.id === fixture.stableId)
        && patch.selectedRodCount === 1), 'A successful timer commit never briefly refreshes the old empty preview')
      assert.deepEqual(vibrationTypes, ['light'], 'The delayed successful save does not add a second vibration')
    }))

    const savedAfter = currentScheme(runtime, page._contextId).layout
    assert.equal(page._layout.positionsById[fixture.stableId].rodId, rodId)
    assert.deepEqual(savedAfter, page._layout, 'The completed tap leaves local and persisted layouts consistent')
    assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 1,
      'A completed single tap saves the placement in one workspace revision')
    assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
  } finally { runtime.dispose() }
})

test('a same-address double tap verifies without a transient placement or withdrawal', () => {
  for (const initiallyPlaced of [false, true]) {
    const runtime = createRuntime()
    try {
      seedSingleGroup(runtime, 2)
      const page = makeCurrentPage(runtime)
      const fixture = page._fixtures[0]
      const rodId = page._layout.internalRods[0].id
      if (initiallyPlaced) runtime.place(page, 0)
      page.openPlacementPanel(rodId)
      const layoutBefore = clone(page._layout)
      const savedBefore = clone(currentScheme(runtime, page._contextId).layout)
      const writesBefore = runtime.stats.writes
      const revisionBefore = currentRevision(runtime, page._contextId)

      withControlledClock(clock => withVibrationSpy(vibrationTypes => {
        page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
        assert.deepEqual(vibrationTypes, ['light'], 'The first tap provides the only immediate double-tap feedback')
        if (initiallyPlaced) {
          assert.equal(page.data.selectedRodCount, 0, 'A single tap immediately previews withdrawing the current-rod fixture')
          assert.deepEqual(page.data.previewItems, [])
          assert.equal(page.data.currentRodSelectedAddress, '')
          assert.equal(placedOnCurrentTarget(page, fixture.stableId), false)
        } else {
          assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
        }
        assert.deepEqual(page._layout, layoutBefore, 'First-tap preview does not mutate the committed layout')
        assert.equal(currentRevision(runtime, page._contextId), revisionBefore,
          'The first tap does not create a placement revision before disambiguation')
        assert.equal(runtime.stats.writes, writesBefore, 'The first tap does not persist before the second tap')
        clock.advance(80)
        page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
        assert.deepEqual(vibrationTypes, ['light'], 'The same-address second tap does not vibrate again')
        clock.advance(500)
        assert.deepEqual(vibrationTypes, ['light'], 'Address verification does not add a delayed vibration')
      }))

      const savedAfter = currentScheme(runtime, page._contextId)
      assert.deepEqual(page._layout, layoutBefore, 'Double tap leaves the original placement state unchanged')
      assert.deepEqual(savedAfter.layout, savedBefore, 'Double tap performs no transient placement storage write')
      assert(savedAfter.checksById[fixture.stableId], 'Double tap verifies only the selected fixture address')
      assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 1,
        'Double tap saves the address check once and no placement')
      if (initiallyPlaced) {
        assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
      } else {
        assert.equal(page.data.selectedRodCount, 0, 'Unplaced address verification leaves the rod preview empty')
        assert.deepEqual(page.data.previewItems, [])
        assert.equal(page.data.currentRodSelectedAddress, '')
        assert.equal(placedOnCurrentTarget(page, fixture.stableId), false)
      }
    } finally { runtime.dispose() }
  }
})

test('different address taps commit in order and switching rods settles against the original rod', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 3)
    const page = makeCurrentPage(runtime)
    const [first, second] = page._fixtures
    const originalRodId = page._layout.internalRods[0].id
    const otherRodId = page._layout.frontRods[0].id
    page.openPlacementPanel(originalRodId)
    const writesBefore = runtime.stats.writes
    const revisionBefore = currentRevision(runtime, page._contextId)

    withControlledClock(clock => withVibrationSpy(vibrationTypes => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: first.stableId }))
      assert.deepEqual(vibrationTypes, ['light'], 'The first distinct address vibrates immediately')
      assertSelectedRodPreview(page, first, originalRodId, [first.stableId])
      assert.equal(currentRevision(runtime, page._contextId), revisionBefore,
        'The first address remains a preview before a second different code')
      clock.advance(80)
      page.onPanelFixtureTap(runtime.event({ fixtureId: second.stableId }))
      assert.deepEqual(vibrationTypes, ['light', 'light'], 'A second distinct address gets one immediate vibration')
      assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 1,
        'Only the first address is committed when the second code begins')
      assert.equal(page._layout.positionsById[first.stableId].rodId, originalRodId,
        'A different next address settles the prior tap on its captured rod')
      assert.equal(page._layout.positionsById[second.stableId], undefined,
        'The new address remains uncommitted until its own gesture is resolved')
      assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 1,
        'Only the first completed placement has been saved')
      assertSelectedRodPreview(page, second, originalRodId, [first.stableId, second.stableId])
      clock.advance(500)
      assert.deepEqual(vibrationTypes, ['light', 'light'], 'The second delayed save adds no vibration')
    }))

    assert.equal(page._layout.positionsById[second.stableId].rodId, originalRodId)
    assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 2,
      'Each distinct single tap creates one workspace revision')
    const positions = [first, second].map(fixture => page._layout.positionsById[fixture.stableId])
    assert.equal(new Set(positions.map(position => position.t)).size, 2, 'Different fixtures keep unique rod coordinates')
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, page._layout,
      'Both consecutive placements end with the same local and persisted layout')

    page.openPlacementPanel(originalRodId)
    const switchedFixture = page._fixtures[2]
    const revisionBeforeSwitch = currentRevision(runtime, page._contextId)
    withControlledClock(clock => withVibrationSpy(vibrationTypes => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: switchedFixture.stableId }))
      assert.deepEqual(vibrationTypes, ['light'], 'The rod-switch fixture receives immediate feedback')
      assertSelectedRodPreview(page, switchedFixture, originalRodId, [first.stableId, second.stableId, switchedFixture.stableId])
      assert.equal(currentRevision(runtime, page._contextId), revisionBeforeSwitch,
        'The switched fixture remains pending before the rod change')
      page.onSelectRod(runtime.event({ rodId: otherRodId }))
      assert.deepEqual(vibrationTypes, ['light'], 'Flushing the pending placement during rod switch adds no vibration')
      clock.advance(500)
      assert.deepEqual(vibrationTypes, ['light'], 'The flushed timer does not produce another vibration')
    }))
    const switchedPosition = page._layout.positionsById[switchedFixture.stableId]
    assert.equal(switchedPosition.rodId, originalRodId, 'Changing rods settles the pending tap on the old rod')
    assert.equal(currentRevision(runtime, page._contextId), revisionBeforeSwitch + 1,
      'Rod switching creates one placement revision')
    assert.deepEqual(page.data.previewItems, [], 'The new rod preview does not retain the old rod placement')
    assert.equal(page.data.selectedRodCount, 0)
    assert.equal(page.data.currentRodSelectedAddress, '')
    assert.equal(placedOnCurrentTarget(page, switchedFixture.stableId), false)
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, page._layout,
      'Switching rods leaves local and persisted placement state consistent')
  } finally { runtime.dispose() }
})

test('a failed tap save keeps preview state dirty and retry restores persisted consistency', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2)
    const page = makeCurrentPage(runtime)
    const fixture = page._fixtures[0]
    const rodId = page._layout.internalRods[0].id
    page.openPlacementPanel(rodId)
    const savedBefore = clone(currentScheme(runtime, page._contextId).layout)
    const writesBefore = runtime.stats.writes
    const revisionBefore = currentRevision(runtime, page._contextId)
    runtime.state.failWrites = true

    withControlledClock(clock => withVibrationSpy(vibrationTypes => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
      assert.deepEqual(vibrationTypes, ['light'], 'A tap vibrates before attempting the delayed save')
      assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
      assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore,
        'The pending preview leaves the last saved layout intact')
      clock.advance(500)
      assert.deepEqual(vibrationTypes, ['light'], 'A failed delayed save does not add a vibration')
    }))

    assert.equal(page._layout.positionsById[fixture.stableId].rodId, rodId,
      'A failed save retains the intended placement in the live editor')
    assert.equal(runtime.stats.writes, writesBefore, 'A rejected storage write is not counted as a save')
    assert.equal(currentRevision(runtime, page._contextId), revisionBefore,
      'A rejected placement save does not advance the workspace revision')
    assert.equal(page._layoutDirty, true)
    assert.equal(page.data.saveRetryVisible, true)
    assert.equal(runtime.toasts.at(-1).title, '位置未保存', 'Failed placement uses the placement-specific message')
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore,
      'Failed persistence does not change the stored layout')
    assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])

    runtime.state.failWrites = false
    page.retryLayoutSave()
    assert.equal(page._layoutDirty, false)
    assert.equal(page.data.saveRetryVisible, false)
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, page._layout,
      'Retry persists the retained placement and restores final consistency')
    assert.equal(currentRevision(runtime, page._contextId), revisionBefore + 1,
      'Retry stores the placement in one workspace revision')
    assertSelectedRodPreview(page, fixture, rodId, [fixture.stableId])
  } finally { runtime.dispose() }
})

test('a failed current-rod withdrawal uses the withdrawal-specific save message', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2)
    const page = makeCurrentPage(runtime)
    const fixture = page._fixtures[0]
    const rodId = page._layout.internalRods[0].id
    runtime.place(page, 0)
    page.openPlacementPanel(rodId)
    const localBefore = clone(page._layout)
    const savedBefore = clone(currentScheme(runtime, page._contextId).layout)
    const writesBefore = runtime.stats.writes
    runtime.state.failWrites = true

    withControlledClock(clock => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
      assert.equal(page.data.selectedRodCount, 0, 'A single tap immediately previews withdrawal')
      assert.deepEqual(page.data.previewItems, [])
      assert.equal(page.data.currentRodSelectedAddress, '')
      assert.equal(placedOnCurrentTarget(page, fixture.stableId), false)
      assert.deepEqual(page._layout, localBefore, 'The pending withdrawal leaves the committed layout unchanged')
      assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore,
        'The pending withdrawal leaves storage unchanged')
      clock.advance(500)
    })

    assert.equal(page._layout.positionsById[fixture.stableId], undefined)
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore,
      'A rejected withdrawal save keeps the last persisted placement')
    assert.equal(runtime.stats.writes, writesBefore, 'A failed withdrawal does not write storage')
    assert.equal(page._layoutDirty, true)
    assert.equal(runtime.toasts.at(-1).title, '撤出未保存', 'Failed withdrawal uses the withdrawal-specific message')
  } finally { runtime.dispose() }
})

test('single tap withdraws only on its source target before a later canvas target can place elsewhere', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2)
    const page = makeCurrentPage(runtime)
    const fixture = page._fixtures[0]
    const sourceRodId = page._layout.internalRods[0].id
    const destinationRodId = page._layout.frontRods[0].id
    const addressBefore = fixture.addressText
    runtime.place(page, 0, 0)
    page.openPlacementPanel(destinationRodId)

    const cancelBaseline = clone(currentScheme(runtime, page._contextId).layout)
    const writesBeforeCancel = runtime.stats.writes
    withVibrationSpy(vibrationTypes => {
      page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
      assert.deepEqual(vibrationTypes, [], 'A cross-rod single tap remains silent immediately')
      page.settlePendingFixtureTap()
      assert.deepEqual(vibrationTypes, [], 'Flushing a cross-rod tap stays silent')
    })
    assert.equal(runtime.modals.length, 0, 'Inspecting a cross-target fixture never opens a transfer confirmation')
    assert.equal(runtime.stats.writes, writesBeforeCancel, 'A cross-target tap remains pending and does not persist early')
    assert.deepEqual(page._layout.positionsById[fixture.stableId], cancelBaseline.positionsById[fixture.stableId],
      'a cross-target placed lamp stays on its original rod')
    page.settlePendingFixtureTap()
    let saved = currentScheme(runtime, page._contextId)
    assert.deepEqual(saved.layout, cancelBaseline, 'A cross-target tap leaves the complete public saved layout unchanged')
    assert.equal(runtime.stats.writes, writesBeforeCancel, 'Cross-target inspection must not write storage')
    assert.equal(saved.layout.positionsById[fixture.stableId].rodId, sourceRodId, 'The saved source position remains unchanged')
    assert.equal(Object.keys(saved.layout.positionsById).length, 1)

    page.closePlacementPanel()
    page.openPlacementPanel(sourceRodId)
    page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
    page.settlePendingFixtureTap()
    assert.equal(runtime.modals.length, 0, 'Withdrawing from the source target does not require a separate action or confirmation')
    assert.equal(page._layout.positionsById[fixture.stableId], undefined, 'confirmed unplace removes its position')
    assert.equal(page._scheme.checksById[fixture.stableId], undefined, 'the initial unchecked fixture stays unchecked')

    page.closePlacementPanel()
    page.openPlacementPanel(destinationRodId)
    page.onPanelFixtureTap(runtime.event({ fixtureId: fixture.stableId }))
    page.settlePendingFixtureTap()
    saved = currentScheme(runtime, page._contextId)
    assert.equal(saved.layout.positionsById[fixture.stableId].rodId, destinationRodId)
    assert.equal(Object.keys(saved.layout.positionsById).length, 1, 'the unplaced fixture is added to the new rod once')
    assert.equal(page._fixtures[0].addressText, addressBefore, 'Changing a layout position must not change address identity')

    withVibrationSpy(vibrationTypes => {
      page.assignFixtureToRod(page._fixtures[1], destinationRodId)
      assert.deepEqual(vibrationTypes, ['light'], 'A successful non-panel placement retains its light feedback')
    })
  } finally { runtime.dispose() }
})

test('single-rod clear confirms against the active rod and preserves every unrelated scheme field', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 4)
    const addressPage = runtime.make('main')
    const checkedFixture = addressPage._calculationResult.fixtures[0]
    runtime.checkMain(addressPage, checkedFixture)
    const page = makeCurrentPage(runtime)
    const internalRodId = page._layout.internalRods[0].id
    const frontRodId = page._layout.frontRods[0].id
    page.assignFixtureToRod(page._fixtures[0], internalRodId)
    page.assignFixtureToRod(page._fixtures[1], frontRodId)
    page.openPlacementPanel()
    page.onSelectRod(runtime.event({ rodId: internalRodId }))

    const before = clone(currentScheme(runtime, page._contextId))
    const cancelWrites = runtime.stats.writes
    page.clearSelectedRodLayout()
    assert.equal(runtime.modals.length, 1)
    assert.equal(runtime.modals[0].title, '清空当前灯杆灯位')
    assert(runtime.modals[0].content.includes(page.data.selectedRodName), 'Confirmation must identify the active rod by name')
    runtime.answer(false)
    assert.equal(runtime.stats.writes, cancelWrites, 'Cancel must not write')
    assert.deepEqual(currentScheme(runtime, page._contextId), before, 'Cancel must preserve the complete public scheme')

    page.clearSelectedRodLayout()
    const writesBeforeConfirm = runtime.stats.writes
    runtime.answer(true)
    const after = currentScheme(runtime, page._contextId)
    assert(runtime.stats.writes > writesBeforeConfirm, 'Confirm must save the scoped clear')
    assert.equal(after.layout.positionsById[page._fixtures[0].stableId], undefined, 'The active rod position must be removed')
    assert.equal(after.layout.positionsById[page._fixtures[1].stableId].rodId, frontRodId, 'Other rod positions must remain')
    assert.deepEqual(after.preferences, before.preferences, 'Groups, mode, quantity and address settings must remain')
    assert.deepEqual(after.fixtureIdsByGroup, before.fixtureIdsByGroup, 'Fixture group membership must remain')
    assert.deepEqual(after.checksById, before.checksById, 'Checked state must remain')
  } finally { runtime.dispose() }
})

test('single-rod clear confirmation is inert after hide, rod change, layout change, or duplicate callback', () => {
  for (const staleAction of ['hide', 'rod-change', 'layout-change', 'duplicate']) {
    const runtime = createRuntime()
    try {
      seedSingleGroup(runtime, 4)
      const page = makeCurrentPage(runtime)
      const firstRodId = page._layout.internalRods[0].id
      const otherRodId = page._layout.frontRods[0].id
      runtime.place(page, 0)
      page.openPlacementPanel()
      page.onSelectRod(runtime.event({ rodId: firstRodId }))
      page.clearSelectedRodLayout()
      const confirmation = runtime.modals.shift()
      assert(confirmation)
      const writesBeforeStaleCallback = runtime.stats.writes
      if (staleAction === 'hide') page.onHide()
      if (staleAction === 'rod-change') page.onSelectRod(runtime.event({ rodId: otherRodId }))
      if (staleAction === 'layout-change') page.assignFixtureToRod(page._fixtures[1], otherRodId)
      const writesBeforeCallback = runtime.stats.writes
      confirmation.success({ confirm: true })
      if (staleAction === 'duplicate') {
        assert(runtime.stats.writes > writesBeforeCallback, 'The first current confirmation must save')
        const writesAfterFirstCallback = runtime.stats.writes
        confirmation.success({ confirm: true })
        assert.equal(runtime.stats.writes, writesAfterFirstCallback, 'Duplicate callback must not save twice')
        continue
      }
      assert.equal(runtime.stats.writes, writesBeforeCallback, `${staleAction} callback must not add a clear write`)
      if (staleAction === 'hide') assert.equal(writesBeforeStaleCallback, writesBeforeCallback, 'Hide must not trigger an implicit write')
      confirmation.success({ confirm: true })
      assert.equal(runtime.stats.writes, writesBeforeCallback, 'Duplicate callback must remain inert')
    } finally { runtime.dispose() }
  }
})

test('closing and reopening placement invalidates an old clear confirmation', async () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 4)
    const page = makeCurrentPage(runtime)
    runtime.place(page, 0)
    page.openPlacementPanel()
    page.clearSelectedRodLayout()
    const confirmation = runtime.modals.shift()
    assert(confirmation)
    page.closePlacementPanel()
    await new Promise(resolve => setTimeout(resolve, 220))
    assert.equal(page.data.placementVisible, false, 'The close lifecycle must finish before reopening')
    page.openPlacementPanel()
    const writesBeforeStaleCallback = runtime.stats.writes
    const savedBefore = clone(currentScheme(runtime, page._contextId).layout)
    confirmation.success({ confirm: true })
    assert.equal(runtime.stats.writes, writesBeforeStaleCallback, 'A confirmation from the prior panel session must not save')
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBefore, 'A stale callback must preserve all positions')
  } finally { runtime.dispose() }
})

test('clear modal respects native button limits and clears pending after native failure', () => {
  const runtime = createRuntime()
  const originalShowModal = global.wx.showModal
  const invalidRequests = []
  const nativeFailures = []
  let failNext = false
  let throwNext = false
  try {
    seedSingleGroup(runtime, 4)
    const addressPage = runtime.make('main')
    const checkedFixture = addressPage._calculationResult.fixtures[0]
    runtime.checkMain(addressPage, checkedFixture)
    const checksBeforeClear = clone(currentScheme(runtime, addressPage._contextId).checksById)
    assert(checksBeforeClear[checkedFixture.stableId], 'Full-clear preservation needs a real address-page check')
    const page = makeCurrentPage(runtime)
    const internalRodId = page._layout.internalRods[0].id
    const frontRodId = page._layout.frontRods[0].id
    runtime.place(page, 0, 0)
    page.assignFixtureToRod(page._fixtures[1], frontRodId)
    page.openPlacementPanel()
    page.onSelectRod(runtime.event({ rodId: internalRodId }))

    global.wx.showModal = (options) => {
      const confirmLength = Array.from(String(options.confirmText || '确定')).length
      const cancelLength = Array.from(String(options.cancelText || '取消')).length
      if (confirmLength > 4 || cancelLength > 4) {
        invalidRequests.push(options)
        options.fail?.({ errMsg: 'fail invalid button text' })
        return
      }
      if (throwNext) {
        throwNext = false
        throw new Error('simulated synchronous wx.showModal failure')
      }
      if (failNext) {
        failNext = false
        nativeFailures.push(options)
        options.fail?.({ errMsg: 'mock native failure' })
        return
      }
      originalShowModal(options)
    }

    let invalidFailureCount = 0
    global.wx.showModal({
      title: '验证平台限制',
      content: '',
      confirmText: '清空当前杆',
      cancelText: '取消',
      fail: () => { invalidFailureCount += 1 },
    })
    assert.equal(invalidFailureCount, 1, 'The strict wx.showModal stub must reject labels longer than four characters')
    assert.equal(invalidRequests.length, 1)
    const invalidCount = invalidRequests.length

    const writesBeforeFailure = runtime.stats.writes
    failNext = true
    page.clearSelectedRodLayout()
    assert.equal(nativeFailures.length, 1, 'The native failure must reach the clear request')
    assert.equal(invalidRequests.length, invalidCount, 'The clear request must use valid button labels')
    assert.equal(page._clearLayoutPending, false, 'Native failure must release the internal pending lock')
    assert.equal(page.data.clearLayoutPending, false, 'Native failure must release the rendered pending state')
    assert.equal(runtime.toasts.at(-1).title, '确认失败', 'a failed clear remains visible in a short toast')
    assert.equal(runtime.stats.writes, writesBeforeFailure, 'Native failure must not write layout storage')

    const writesBeforeThrow = runtime.stats.writes
    throwNext = true
    assert.doesNotThrow(() => page.clearSelectedRodLayout(), 'A synchronous native throw must be handled in the clear flow')
    assert.equal(page._clearLayoutPending, false, 'A synchronous throw must release the internal pending lock')
    assert.equal(page.data.clearLayoutPending, false, 'A synchronous throw must release the rendered pending state')
    assert.equal(runtime.toasts.at(-1).title, '确认失败', 'a synchronous clear failure remains visible in a short toast')
    assert.equal(runtime.stats.writes, writesBeforeThrow, 'Synchronous native failure must not write layout storage')

    page.clearSelectedRodLayout()
    assert.equal(runtime.modals.length, 1, 'A failed confirmation must be retryable')
    const rodConfirmation = runtime.modals.shift()
    assert.equal(rodConfirmation.confirmText, '确认清空')
    assert(Array.from(rodConfirmation.confirmText).length <= 4)
    assert(Array.from(rodConfirmation.cancelText).length <= 4)
    assert.equal(page.data.clearLayoutPending, true)
    rodConfirmation.success({ confirm: false })
    assert.equal(page.data.clearLayoutPending, false, 'Cancel must release pending state')
    assert.equal(runtime.stats.writes, writesBeforeFailure, 'Cancel after retry must remain inert')

    const modalErrorsBefore = runtime.toasts.length
    page.clearSelectedRodLayout()
    const staleFailure = runtime.modals.shift()
    assert(staleFailure)
    page.onHide()
    page.onShow()
    page.openPlacementPanel()
    page.onSelectRod(runtime.event({ rodId: internalRodId }))
    page.clearSelectedRodLayout()
    const currentConfirmation = runtime.modals.shift()
    assert(currentConfirmation)
    assert.equal(page.data.clearLayoutPending, true)
    staleFailure.fail({ errMsg: 'late native failure' })
    assert.equal(page.data.clearLayoutPending, true, 'An old failure must not release a newer request')
    assert.equal(runtime.toasts.length, modalErrorsBefore, 'An old failure must not show stale feedback')
    currentConfirmation.success({ confirm: false })
    assert.equal(page.data.clearLayoutPending, false)

    page.clearSelectedRodLayout()
    const currentRodConfirmation = runtime.modals.shift()
    currentRodConfirmation.success({ confirm: true })
    let saved = currentScheme(runtime, page._contextId)
    assert.equal(saved.layout.positionsById[page._fixtures[0].stableId], undefined)
    assert.equal(saved.layout.positionsById[page._fixtures[1].stableId].rodId, frontRodId)

    const fieldsBeforeFullClear = clone(saved)
    page.clearLayoutImage()
    const wholeImageConfirmation = runtime.modals.shift()
    assert(wholeImageConfirmation)
    assert.equal(wholeImageConfirmation.title, '清空整个灯位图')
    assert.equal(wholeImageConfirmation.confirmText, '确认清空')
    wholeImageConfirmation.success({ confirm: true })
    saved = currentScheme(runtime, page._contextId)
    assert.deepEqual(saved.layout.positionsById, {}, 'Full clear must only remove placement positions')
    assert.deepEqual(saved.preferences, fieldsBeforeFullClear.preferences)
    assert.deepEqual(saved.fixtureIdsByGroup, fieldsBeforeFullClear.fixtureIdsByGroup)
    assert(Object.keys(fieldsBeforeFullClear.checksById).length > 0, 'Full-clear preservation must start with at least one real check')
    assert.deepEqual(saved.checksById, fieldsBeforeFullClear.checksById)
  } finally {
    global.wx.showModal = originalShowModal
    runtime.dispose()
  }
})

test('invalid rod settings show every bad rod, locate the first, and clear only corrected feedback', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2)
    const page = makeCurrentPage(runtime)
    page.openLayoutSettings()
    const layoutBefore = clone(page._layout)
    const writesBefore = runtime.stats.writes
    assert.deepEqual(page.data.draftDimensions.map(item => item.key), ['stageWidthText', 'stageDepthText'])
    assert.deepEqual(page.data.draftRodSections.map(item => item.key), ['internalRods', 'frontRods'])
    assert.deepEqual(page.data.draftArrangements.map(item => item.value), ['preserve', 'uniform'])
    const firstRod = page.data.layoutDraft.internalRods[0]
    const secondRod = page.data.layoutDraft.frontRods[0]
    page.setData({ 'layoutDraft.internalRods[0].distanceText': '0' })
    page.setData({ 'layoutDraft.frontRods[0].distanceText': '201' })
    page.applyLayoutSettings()
    assert.match(page.data.layoutValidationErrorsById[firstRod.id], /大于 0/)
    assert.match(page.data.layoutValidationErrorsById[secondRod.id], /200 m/)
    assert.equal(page.data.layoutErrorScrollIntoView, `rod-error-${firstRod.id}`)
    assert.deepEqual(page._layout, layoutBefore, 'Invalid draft must not alter the last valid layout')
    assert.equal(runtime.stats.writes, writesBefore, 'Invalid draft must not save')
    assert.equal(page.data.layoutDraft.internalRods[0].distanceText, '0', 'Invalid input must remain editable in the draft')
    page.onDraftDistanceInput(runtime.event({ kind: 'internalRods', index: 0 }, { value: '1' }))
    assert.equal(page.data.layoutValidationErrorsById[firstRod.id], undefined, 'Editing the invalid rod must clear its stale feedback')
    assert.match(page.data.layoutValidationErrorsById[secondRod.id], /200 m/, 'Other invalid rods must remain visible')
    page.onDraftDistanceInput(runtime.event({ kind: 'frontRods', index: 0 }, { value: '1' }))
    assert.equal(page.data.layoutValidationErrorsById[secondRod.id], undefined, 'Correcting the remaining rod must clear its own feedback')
  } finally { runtime.dispose() }
})

test('a stale current-page layout cannot overwrite a newer saved layout (CAS conflict)', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 4)
    const stalePage = makeCurrentPage(runtime)
    const writerPage = makeCurrentPage(runtime)
    assert.equal(stalePage._contextId, writerPage._contextId)

    const moved = writerPage._fixtures[2]
    writerPage.assignFixtureToRod(moved, writerPage._layout.frontRods[0].id)
    const latestLayout = clone(currentScheme(runtime, writerPage._contextId).layout)
    const staleLayout = clone(stalePage._layout)
    const conflictingFixture = stalePage._fixtures[3]
    staleLayout.positionsById[conflictingFixture.stableId] = {
      rodId: staleLayout.internalRods[0].id,
      t: 0.25,
    }

    assert.equal(stalePage.saveLayoutOnly(staleLayout), false, 'Stale editor must reject a compare-and-swap save')
    assert.deepEqual(currentScheme(runtime, stalePage._contextId).layout, latestLayout, 'The newer saved layout must remain intact')
    assert.equal(stalePage._layoutDirty, true)
    assert.match(stalePage.data.saveNotice, /已在其他页面更新|避免覆盖最新布局/)
  } finally { runtime.dispose() }
})

test('a current portrait Page reloads saved positions after hide/show', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 4)
    const returningPage = makeCurrentPage(runtime)
    assert.equal(returningPage.saveLayoutOnly(clone(returningPage._layout)), true)
    returningPage.onHide()

    const writerPage = makeCurrentPage(runtime)
    const target = writerPage._fixtures[2]
    const targetRodId = writerPage._layout.frontRods[0].id
    writerPage.assignFixtureToRod(target, targetRodId)
    const savedLayout = clone(currentScheme(runtime, writerPage._contextId).layout)
    assert.equal(savedLayout.positionsById[target.stableId].rodId, targetRodId)

    returningPage.onShow()
    assert.deepEqual(returningPage._layout.positionsById, savedLayout.positionsById, 'Returning Page must load the latest persisted positions')
    assert.equal(returningPage._layoutDirty, false)
  } finally { runtime.dispose() }
})

test('export snapshot uses latest saved preferences and recomputed fixture addresses', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 2, 'TL-SK3101', 2)
    const page = makeCurrentPage(runtime)
    assert.equal(page.saveLayoutOnly(clone(page._layout)), true)
    runtime.place(page, 0, 0)
    const layoutBeforeModeChange = clone(currentScheme(runtime, page._contextId).layout)
    const before = page.buildExportSnapshot()
    assert(before)
    const beforeAddresses = before.fixtures.map(fixture => fixture.addressText)
    const beforeIds = before.fixtures.map(fixture => fixture.stableId)
    assert.deepEqual(beforeAddresses, ['A001', 'A003'], 'Independent mode-2 golden for two TL-SK3101 fixtures')

    const latest = runtime.workspace.readLightingWorkspace(page._contextId)
    assert.equal(latest.ok, true)
    const next = clone(latest.scheme)
    next.preferences.groups[0].channelCount = '5'
    next.preferences.groups[0].libraryChannelCount = '5'
    assert.equal(runtime.workspace.saveLightingScheme(latest.contextId, next, latest.revision).ok, true)
    assert.equal(page.saveLayoutOnly(clone(page._layout)), true)

    const refreshed = page.buildExportSnapshot()
    assert(refreshed)
    const expected = runtime.workspace.calculateScheme(currentScheme(runtime, page._contextId)).result
    const refreshedAddresses = refreshed.fixtures.map(fixture => fixture.addressText)
    assert.deepEqual(refreshedAddresses, ['A001', 'A006'], 'Independent mode-5 golden for two TL-SK3101 fixtures')
    assert.deepEqual(refreshedAddresses, expected.fixtures.map(fixture => fixture.addressText), 'Public workspace calculation cross-check')
    assert.deepEqual(refreshed.fixtures.map(fixture => fixture.stableId), beforeIds, 'Mode change must not change fixture identity')
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, layoutBeforeModeChange, 'Mode change must preserve the complete saved layout and positions')
    assert.notDeepEqual(refreshedAddresses, beforeAddresses,
      'The changed channel mode must produce changed fixture addresses in the export snapshot')
  } finally { runtime.dispose() }
})

test('failed layout save blocks back navigation and export until retry succeeds', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime, 4)
    const page = makeCurrentPage(runtime)
    assert.equal(page.saveLayoutOnly(clone(page._layout)), true, 'Start from a clean persisted layout')
    assert.equal(page._layoutDirty, false)
    const savedBeforeFailure = clone(currentScheme(runtime, page._contextId).layout)
    runtime.state.failWrites = true
    runtime.place(page, 0, 0)
    assert.equal(page._layoutDirty, true)
    assert.equal(runtime.stats.alertEnabled, true, 'Unsaved layout must register the page exit warning')
    assert.equal(page.data.saveRetryVisible, true)

    page.goBack()
    page.generateLayoutImage()
    assert.equal(runtime.navigation.length, 0, 'Failed save must prevent leaving with unsaved layout')
    assert.equal(runtime.exports.length, 0, 'Failed save must prevent exporting stale layout')
    assert.deepEqual(currentScheme(runtime, page._contextId).layout, savedBeforeFailure, 'Failed save and blocked actions must not alter public persisted layout')
    assert.equal(page.data.saveRetryVisible, true)

    runtime.state.failWrites = false
    page.retryLayoutSave()
    assert.equal(page._layoutDirty, false)
    assert.equal(runtime.stats.alertEnabled, false)
    assert.equal(page.data.saveRetryVisible, false)
    page.goBack()
    assert.equal(runtime.navigation.length, 1, 'Navigation can proceed after a successful retry')
    assert.equal(Object.keys(currentScheme(runtime, page._contextId).layout.positionsById).length, 1)
  } finally { runtime.dispose() }
})

test('reversed fixture batches retain stable interleave order and address identity', () => {
  const batchGroup = (groupIndex, count) => Array.from({ length: count }, (_, index) => ({
    groupIndex,
    fixtureIndex: index + 1,
    addressText: `${String.fromCharCode(65 + groupIndex)}${String(index + 1).padStart(3, '0')}`,
  })).reverse()
  const mixedA4B2 = model.interleaveBatchFixtures([...batchGroup(0, 4), ...batchGroup(1, 2)])
  assert.deepEqual(mixedA4B2.map(fixture => fixture.groupIndex), [0, 1, 0, 0, 1, 0])
  assert.deepEqual(mixedA4B2.filter(fixture => fixture.groupIndex === 0).map(fixture => fixture.fixtureIndex), [1, 2, 3, 4])
  const mixedA3B3C3 = model.interleaveBatchFixtures([...batchGroup(0, 3), ...batchGroup(1, 3), ...batchGroup(2, 3)])
  assert.deepEqual(mixedA3B3C3.map(fixture => fixture.groupIndex), [0, 1, 2, 0, 1, 2, 0, 1, 2])
  assert.deepEqual(mixedA4B2.map(fixture => `${fixture.groupIndex}:${fixture.fixtureIndex}:${fixture.addressText}`), [
    '0:1:A001', '1:1:B001', '0:2:A002', '0:3:A003', '1:2:B002', '0:4:A004',
  ], 'Independent interleave golden preserves ordered address identity')
  const mixedA6B2 = model.interleaveBatchFixtures([...batchGroup(0, 6), ...batchGroup(1, 2)])
  assert.deepEqual(mixedA6B2.map(fixture => fixture.groupIndex), [0, 0, 1, 0, 0, 1, 0, 0])
  assert.equal(new Set(mixedA3B3C3.map(fixture => `${fixture.groupIndex}:${fixture.fixtureIndex}`)).size, 9)
})

test('manual-domain fixture sorting includes E through G in address order', () => {
  const runtime = createRuntime()
  try {
    runtime.seed([
      { name: 'G 组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'G' },
      { name: 'E 组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'E' },
      { name: 'F 组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '1', targetUniverse: 'F' },
      { name: 'D 组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '1', targetUniverse: 'D' },
    ])
    const preferences = runtime.storage.get('audioTool.dmxAddress.preferences')
    preferences.allocationMode = 'manual'
    runtime.storage.set('audioTool.dmxAddress.preferences', preferences)
    const page = makeCurrentPage(runtime)
    const rodId = page._layout.internalRods[0].id
    page.openPlacementPanel(rodId)
    page._fixtures.slice().reverse().forEach((fixture) => page.assignFixtureToRod(fixture, rodId))

    const fixtureIdsBefore = page._fixtures.map((fixture) => fixture.stableId)
    const addressesBefore = page._fixtures.map((fixture) => fixture.addressText)
    page.sortSelectedRodByAddress()
    assert.match(runtime.modals[0].content, /A、B、C、D、E、F、G/)
    runtime.answer(true)
    const orderedAddresses = Object.entries(page._layout.positionsById)
      .filter(([, position]) => String(position.rodId) === String(rodId))
      .sort((a, b) => a[1].t - b[1].t)
      .map(([id]) => page._fixtures.find((fixture) => fixture.stableId === id).addressText)
    assert.deepEqual(orderedAddresses, ['D001', 'E001', 'E003', 'F001', 'G001', 'G003'])
    assert.deepEqual(page._fixtures.map((fixture) => fixture.stableId), fixtureIdsBefore,
      'Sorting must preserve stable fixture identities')
    assert.deepEqual(page._fixtures.map((fixture) => fixture.addressText), addressesBefore,
      'Sorting must not change fixture addresses')
  } finally { runtime.dispose() }
})

function tapCanvas(page, point) {
  page.onCanvasTouchStart({ touches: [point] })
  page.onCanvasTouchEnd({ touches: [], changedTouches: [point] })
}

function tapRodLabel(runtime, page, id) {
  runtime.drain(runtime.frames)
  const area = page._rodHitAreas.find(item => item.id === id)
  assert(area, 'Renderer must publish a hit area for the visible rod label')
  tapCanvas(page, { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 })
}

test('viewing never places lights, a missed target exits placement and a completed group stops', () => {
  const runtime = createRuntime()
  try {
    runtime.seed(['Front', 'Back'].map(name => ({
      name, fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'A',
    })))
    const page = makeCurrentPage(runtime)
    const { rods, stage } = page.getGeometry()
    const rod = model.pointOnRod(rods[0], .25)
    const floor = { x: stage.left + stage.width * .6, y: stage.top + stage.height * .375 }
    const revision = currentRevision(runtime, page._contextId)
    assert.equal(page.data.placementMode, '')
    tapCanvas(page, rod)
    tapCanvas(page, floor)
    page.startPlacement()
    assert.equal(page.data.placementMode, 'rod')
    tapCanvas(page, floor)
    assert.equal(page.data.placementMode, '')
    page.startPlacement()
    page.onPlacementModeTap(runtime.event({ mode: 'ground' }))
    assert.equal(page.data.placementMode, 'ground')
    tapCanvas(page, rod)
    assert.equal(page.data.placementMode, '')
    assert.equal(currentRevision(runtime, page._contextId), revision)
    assert.deepEqual(page._layout.positionsById, {})

    const [a, b, c] = page._fixtures.map(f => f.stableId)
    page.startPlacement()
    tapCanvas(page, rod)
    page.finishPlacement()
    assert.equal(page.data.placementMode, '')
    tapCanvas(page, model.pointOnRod(rods[0], .75))
    assert.deepEqual(Object.keys(page._layout.positionsById), [a])
    page.startPlacement()
    assert.equal(page.data.quickPending[0].id, b)
    tapCanvas(page, rod)
    assert.equal(page.data.placementMode, '')
    assert.equal(page.data.quickSelected.id, a)
    page.startPlacement()
    assert.equal(page.data.quickSelected, null)
    tapCanvas(page, model.pointOnRod(rods[0], .75))
    assert.equal(page.data.placementMode, '')
    assert.equal(page.data.quickPending.length, 0)
    tapCanvas(page, model.pointOnRod(rods[1], .5))
    assert.equal(currentRevision(runtime, page._contextId), revision + 2)
    page.startPlacement()
    assert.equal(page.data.quickPending[0].id, c)
    page.onHide()
    page.onShow()
    assert.equal(page.data.placementMode, '')
    const reopened = makeCurrentPage(runtime)
    assert.equal(reopened.data.placementMode, '')
    assert.deepEqual(reopened._layout.positionsById, page._layout.positionsById)
    reopened.startPlacement()
    assert.equal(reopened.data.quickPending[0].id, c)
  } finally { runtime.dispose() }
})

test('placement and fixture details crop only the native surface while preserving geometry and touch coordinates', () => {
  for (const [windowHeight, height, lift] of [[844, 620, 76], [460, 260, 56]]) {
    const runtime = createRuntime()
    try {
      seedSingleGroup(runtime)
      runtime.rect.height = height
      const page = makeCurrentPage(runtime)
      page.onResize({ size: { windowWidth: 390, windowHeight } })
      runtime.drain(runtime.frames)
      const geometry = clone(page.getGeometry())
      const point = model.pointOnRod(geometry.rods[0], .625)
      const touch = { clientX: point.x + runtime.rect.left, clientY: point.y + runtime.rect.top }
      const checkSurface = visibleHeight => {
        runtime.drain(runtime.frames)
        assert.equal(runtime.mainCanvas.height, visibleHeight * 2)
        assert.deepEqual(runtime.mainCanvas.context.transform, [2, 0, 0, 2, 0, 0])
        assert.deepEqual(page.canvasDimensions(), { width: runtime.rect.width, height })
        assert.deepEqual(page.getGeometry(), geometry)
        const logical = page.canvasPoint({}, touch)
        assert(Math.abs(logical.x - point.x) < 1e-6 && Math.abs(logical.y - point.y) < 1e-6)
      }
      checkSurface(height)
      page.startPlacement()
      checkSurface(height - lift)
      runtime.state.selectorFields['#dmxLayoutCanvas'] = { node: runtime.mainCanvas, width: runtime.rect.width, height: height - lift }
      page.measureCanvas(() => page.drawLayout())
      checkSurface(height - lift)
      tapCanvas(page, touch)
      const id = page._fixtures[0].stableId
      assert(Math.abs(page._layout.positionsById[id].t - .625) < 1e-12)
      delete runtime.state.selectorFields['#dmxLayoutCanvas']
      page.finishPlacement()
      checkSurface(height)
      tapCanvas(page, touch)
      assert.equal(page.data.quickSelected.id, id)
      checkSurface(height - lift)
      page.finishPlacement()
      checkSurface(height)
      assert.equal(Object.keys(page._layout.positionsById).length, 1)
    } finally { runtime.dispose() }
  }
})

test('a pinch or pan while placing does not consume the address and project switching ends placement', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    const other = require('../utils/records').createProject('New venue')
    const page = makeCurrentPage(runtime)
    const context = page._contextId
    const before = currentRevision(runtime, context)
    const rod = page.getGeometry().rods[0]
    const [a, b, c] = [.25, .5, .75].map(t => model.pointOnRod(rod, t))
    page.startPlacement()
    page.onQuickAddress(runtime.event({}, { value: 1 }))
    page.onCanvasTouchStart({ touches: [a] })
    page.onCanvasTouchMove({ touches: [b] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [b] })
    page.onCanvasTouchStart({ touches: [a, b] })
    page.onCanvasTouchMove({ touches: [a, c] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [a, c] })
    assert.equal(page.data.placementMode, 'rod')
    assert.equal(page.data.quickPending[0].id, page._fixtures[1].stableId)
    assert.equal(currentRevision(runtime, context), before)
    assert.deepEqual(page._layout.positionsById, {})
    page.selectLightingContext(runtime.event({ contextId: other.id }))
    assert.equal(page._contextId, other.id)
    assert.equal(page.data.placementMode, '')
    assert.deepEqual(page.data.quickPending, [])
  } finally { runtime.dispose() }
})

test('quick placement saves on tap and panel undo restores the last operation', () => {
  withControlledClock(({ advance }) => {
    const runtime = createRuntime()
    try {
      seedSingleGroup(runtime)
      const main = runtime.make('main')
      runtime.checkMain(main, main._calculationResult.fixtures[0])
      main.onHide()
      const page = runtime.make('portrait', {})
      const context = page._contextId
      const rod = page._layout.internalRods[0].id
      const ids = page._fixtures.map(fixture => fixture.stableId)
      const before = currentRevision(runtime, context)
      page.startPlacement()
      tapRodLabel(runtime, page, rod)
      assert.equal(page.data.placementMode, '')
      assert.equal(page.data.quickPanel, 'batch')
      assert.equal(page.data.quickView.pendingCount, ids.length, 'Opening does not automatically place any fixture')
      assert.equal(page.data.quickView.canUndoPlacement, false)
      assert.equal(currentRevision(runtime, context), before)
      page.setQuickDirection(runtime.event({ reverse: 1 }))
      page.onQuickFixtureTap(runtime.event({ id: ids[1] }))
      assert.equal(currentRevision(runtime, context), before + 1, 'A tap saves immediately')
      assert.equal(page.data.quickPanel, 'batch')
      assert.equal(page.data.quickView.reverse, true)
      assert.equal(page.data.quickView.canUndoPlacement, true)
      assert.equal(page.data.quickUndoVisible, true)
      assert.equal(page.data.quickView.addressScrollIntoView, '', 'Placing does not scroll the address grid')
      assert.equal(page.data.quickView.previewScrollIntoView, 'quick-preview-' + ids[1], 'The preview follows the new fixture')
      const first = clone(currentScheme(runtime, context).layout.positionsById)
      assert.equal(first[ids[1]].rodId, rod)
      page.onQuickFixtureTap(runtime.event({ id: ids[1] }))
      assert.equal(currentRevision(runtime, context), before + 2, 'Tapping a placed fixture withdraws it immediately')
      assert.equal(page._layout.positionsById[ids[1]], undefined)
      page.undoQuickPanelPlacement()
      assert.deepEqual(page._layout.positionsById, first, 'Undo restores the withdrawn position')
      const beforeAll = currentRevision(runtime, context)
      page.placeAllQuickFixtures()
      assert.equal(currentRevision(runtime, context), beforeAll + 1, 'Place all saves the remaining group once')
      const filled = currentScheme(runtime, context).layout.positionsById
      assert.deepEqual(ids.slice().reverse().map(id => filled[id].t), [.125, .375, .625, .875])
      assert(ids.every(id => filled[id].rodId === rod))
      advance(6999)
      assert.equal(page.data.quickUndoVisible, true)
      page.undoQuickPanelPlacement()
      assert.deepEqual(currentScheme(runtime, context).layout.positionsById, first, 'One undo restores the state before placing all')
      page.placeAllQuickFixtures()
      const afterAll = clone(currentScheme(runtime, context).layout.positionsById)
      const savedRevision = currentRevision(runtime, context)
      advance(7000)
      assert.equal(page.data.quickUndoVisible, false, 'Panel undo expires after seven seconds')
      page.undoQuickPanelPlacement()
      assert.equal(currentRevision(runtime, context), savedRevision, 'Expired panel undo cannot write')
      assert.deepEqual(currentScheme(runtime, context).layout.positionsById, afterAll)
      page.closeQuickPanel(true)
      tapRodLabel(runtime, page, rod)
      assert.equal(page.data.quickPanel, 'tour')
      assert.equal(page.data.quickView.checkedCount, 1)
      page.setQuickDirection(runtime.event({ reverse: 1 }))
      page.onQuickPreviewTap(runtime.event({ fixtureId: ids[1] }))
      page.toggleQuickCheck()
      assert.equal(page.data.quickView.checkedCount, 2)
      assert.deepEqual(currentScheme(runtime, context).layout.positionsById, afterAll, 'Checking never moves fixtures')
      page.closeQuickPanel(true)
      const checks = currentScheme(runtime, context).checksById
      assert.deepEqual(Object.keys(checks).sort(), ids.slice(0, 2).sort())
      main.onShow()
      assert.deepEqual(main._scheme.checksById, checks)
    } finally { runtime.dispose() }
  })
})

test('changing quick target or group expires panel undo and permits continuous placement', () => {
  const runtime = createRuntime()
  try {
    runtime.seed(['Front', 'Back'].map(name => ({
      name, fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'A',
    })))
    const page = makeCurrentPage(runtime)
    const context = page._contextId
    const [rod, otherRod] = page._layout.internalRods.map(item => item.id)
    const first = page._fixtures.find(fixture => fixture.groupIndex === 0).stableId
    const second = page._fixtures.find(fixture => fixture.groupIndex === 1).stableId
    page.openQuickPanel(rod)
    assert.equal(page.data.quickPanel, 'batch')
    page.onQuickFixtureTap(runtime.event({ id: first }))
    assert.equal(page.data.quickView.canUndoPlacement, true)
    page.setQuickDirection(runtime.event({ reverse: 1 }))
    assert.equal(page.data.quickView.canUndoPlacement, true, 'Changing direction keeps the current target undo')
    page.onQuickGroupChange(runtime.event({}, { value: 1 }))
    assert.equal(page.data.quickView.groupIndex, 1)
    assert.equal(page.data.quickView.canUndoPlacement, false, 'Changing group clears panel undo eligibility')
    const before = currentRevision(runtime, context)
    page.undoQuickPanelPlacement()
    assert.equal(currentRevision(runtime, context), before)
    page.onQuickFixtureTap(runtime.event({ id: second }))
    assert.equal(page.data.quickView.canUndoPlacement, true)
    assert.equal(page._layout.positionsById[second].rodId, rod)
    const target = id => page.onQuickTargetChange(runtime.event({}, {
      value: page.data.quickView.targetOptions.findIndex(option => option.id === id),
    }))
    target(otherRod)
    assert.equal(page.data.quickView.canUndoPlacement, false, 'A different rod cannot undo the previous rod')
    const saved = clone(page._layout.positionsById)
    page.undoQuickPanelPlacement()
    target(rod)
    assert.equal(page.data.quickView.canUndoPlacement, false, 'Returning does not revive the old panel undo')
    assert.deepEqual(page._layout.positionsById, saved)
    page.onQuickGroupChange(runtime.event({}, { value: 0 }))
    page.closeQuickPanel(true)
    page.openQuickPanel(rod)
    page.onQuickModeChange(runtime.event({ mode: 'batch' }))
    assert.equal(page.data.quickView.canUndoPlacement, false, 'Reopening starts without panel undo')
  } finally { runtime.dispose() }
})
test('quick placement advances, protects existing positions and isolates projects', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    const other = require('../utils/records').createProject('另一场演出')
    const page = runtime.make('portrait', {})
    const context = page._contextId
    const [first, second, third, fourth] = page._fixtures.map(fixture => fixture.stableId)
    const [rod, next] = page._layout.internalRods.map(item => item.id)
    const { stage, rods } = page.getGeometry()
    page.startPlacement()
    page.onPlacementModeTap(runtime.event({ mode: 'ground' }))
    tapCanvas(page, { x: stage.left + stage.width * .375, y: stage.top + stage.height * .375 })
    page.onPlacementModeTap(runtime.event({ mode: 'rod' }))
    tapCanvas(page, model.pointOnRod(rods[0], .8))
    const placed = currentScheme(runtime, context).layout.positionsById
    assert.equal(placed[first].kind, 'ground')
    assert(Math.abs(placed[first].x - .375) < 1e-6 && Math.abs(placed[first].y - .375) < 1e-6)
    assert.equal(placed[second].rodId, rod)
    assert.equal(page.applyQuickBatch(next, [first, third]), false)
    const originalSecond = clone(placed[second])
    page.openQuickPanel(rod)
    assert.equal(page.data.quickPanel, 'tour', 'An occupied rod opens its existing-light tour')
    page.onQuickModeChange(runtime.event({ mode: 'batch' }))
    assert.equal(page.data.quickPanel, 'batch', 'An occupied rod can switch to batch for unplaced lights')
    assert.equal(page.data.quickView.canUndoPlacement, false)
    const beforeTap = currentRevision(runtime, context)
    page.onQuickFixtureTap(runtime.event({ id: third }))
    assert.equal(currentRevision(runtime, context), beforeTap + 1, 'Tapping a pending fixture saves it immediately')
    assert.equal(page.data.quickView.previewItems.length, 2)
    const previewT = page.data.quickView.previewItems.find(item => item.id === third).t
    assert.equal(page.data.quickView.previewItems.find(item => item.id === third).pending, false)
    assert.equal(page.data.quickView.previewItems.find(item => item.id === second).pending, false)
    const filled = currentScheme(runtime, context).layout.positionsById
    assert.deepEqual(filled[second], originalSecond, 'Filling an occupied rod preserves the original lamp position')
    assert.equal(filled[third].rodId, rod)
    assert.equal(filled[third].t, previewT, 'Commit uses the exact previewed gap')
    page.closeQuickPanel(true)
    page.openQuickPanel(next)
    assert.equal(page.data.quickView.canUndoPlacement, false, 'Opening another target cannot undo the previous rod')
    page.placeAllQuickFixtures()
    const saved = currentScheme(runtime, context).layout.positionsById
    assert.deepEqual(saved[first], placed[first])
    assert.deepEqual(saved[second], originalSecond)
    assert.equal(saved[third].rodId, rod)
    assert.equal(saved[fourth].rodId, next)
    page.closeQuickPanel(true)
    assert.equal(page._canvasNode, runtime.mainCanvas)
    assert.deepEqual(page._layout.positionsById, saved)
    page.openQuickPanel('ground', first)
    page.onQuickModeChange(runtime.event({ mode: 'batch' }))
    assert.equal(page.data.quickPanel, 'tour', 'Ground placement remains in tour mode')
    page.toggleQuickCheck()
    page.closeQuickPanel(true)
    page.selectQuick(first)
    page.removeQuick()
    const withdrawn = currentScheme(runtime, context)
    assert(!withdrawn.layout.positionsById[first])
    assert(withdrawn.checksById[first])
    page.openQuickPanel(next)
    page.selectLightingContext(runtime.event({ contextId: other.id }))
    assert.equal(page._contextId, other.id)
    assert.equal(page.data.placementMode, '')
    assert.equal(page.data.quickPanel, '')
    assert.equal(page.data.quickCanUndo, false)
    assert.equal(page.data.quickSelected, null)
    assert.deepEqual(page.data.quickPending, [])
    assert(!page.getQuickModel().rows.some(row => row.fixtures.length))
    assert.deepEqual(currentScheme(runtime, context), withdrawn)
  } finally { runtime.dispose() }
})

test('canvas taps place successive lights precisely, select a light and undo one placement', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    const page = runtime.make('portrait', {})
    const rod = page.getGeometry().rods[0]
    const [a, b, c] = page._fixtures.map(f => f.stableId)
    const touch = model.pointOnRod(rod, .75)
    page.startPlacement()
    tapCanvas(page, model.pointOnRod(rod, .5))
    tapCanvas(page, model.pointOnRod(rod, .25))
    tapCanvas(page, touch)
    const saved = currentScheme(runtime, page._contextId).layout.positionsById
    assert.deepEqual([a, b, c].map(id => saved[id].t), [.5, .25, .75])
    const before = currentRevision(runtime, page._contextId)
    tapCanvas(page, touch)
    assert.equal(page.data.quickSelected.id, c)
    assert.equal(page.data.placementMode, '')
    assert.equal(page._canvasNode, runtime.mainCanvas)
    assert(!page.data.placementVisible)
    assert.equal(page.data.quickPending.length, 1)
    page.onQuickPanelTap(runtime.event())
    assert.equal(page.data.quickView.current.id, c)
    page.closeQuickPanel()
    page.onHide()
    page.onShow()
    assert.equal(page.data.quickPanel, '')
    assert.equal(page.data.quickView, null)
    assert.equal(page.data.quickPanelClosing, false)
    assert.equal(currentRevision(runtime, page._contextId), before)
    assert.deepEqual(page._layout.positionsById, saved)
    assert.equal(page._canvasNode, runtime.mainCanvas)
    page.undoQuick()
    assert.deepEqual(currentScheme(runtime, page._contextId).layout.positionsById, { [a]: saved[a], [b]: saved[b] })
  } finally { runtime.dispose() }
})

for (const count of [65, 500]) test(count + ' fixtures send one full layout on drag release', () => {
  const runtime = createRuntime()
  try {
    runtime.seed((count === 65 ? [65] : [200, 200, 100]).map((size, index) => ({
      name: '灯组' + index, fixtureSource: 'library', fixtureModel: 'TL-SL323',
      channelCount: '2', libraryChannelCount: '2', fixtureCount: String(size), targetUniverse: 'A',
    })))
    const main = runtime.make('main')
    runtime.checkMain(main, main._calculationResult.fixtures[0])
    const page = makeCurrentPage(runtime)
    const { rods } = page.getGeometry()
    const layout = clone(page._layout)
    const id = page._fixtures[0].stableId
    layout.positionsById = Object.fromEntries(page._fixtures.map((fixture, i) =>
      [fixture.stableId, { rodId: rods[0].id, t: i ? .5 + .5 * i / count : .25 }]))
    assert(page.saveLayoutOnly(layout))
    const start = model.pointOnRod(rods[0], .25)
    const end = model.pointOnRod(rods[1], .75)
    const revision = currentRevision(runtime, page._contextId)
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [end] })
    assert.equal(currentRevision(runtime, page._contextId), revision)
    const offset = page._qaPatches.length
    page.onCanvasTouchEnd({ touches: [], changedTouches: [end] })
    const patches = page._qaPatches.slice(offset).filter(patch => patch.layout)
    assert.equal(patches.length, 1)
    assert.equal(Object.keys(patches[0].layout.positionsById).length, count)
    assert.equal(page.data.quickSelected.id, id)
    assert.equal(page.data.quickChecked, 1)
    assert.equal(currentRevision(runtime, page._contextId), revision + 1)
    assert.equal(currentScheme(runtime, page._contextId).layout.positionsById[id].rodId, rods[1].id)
    assert.equal(makeCurrentPage(runtime)._layout.positionsById[id].rodId, rods[1].id)
  } finally { runtime.dispose() }
})

test('canvas ground placement, dragging, cancellation, pinch and pan keep distinct effects', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    const page = makeCurrentPage(runtime)
    const { stage, rods } = page.getGeometry()
    const [ground, lamp] = page._fixtures.map(f => f.stableId)
    const floor = { x: stage.left + stage.width * .375, y: stage.top + stage.height * .375 }
    assert.equal(page.findRodAt(floor), null)
    page.startPlacement()
    page.onPlacementModeTap(runtime.event({ mode: 'ground' }))
    tapCanvas(page, { clientX: page._canvasRect.left + floor.x, clientY: page._canvasRect.top + floor.y })
    const placed = page._layout.positionsById[ground]
    assert.equal(placed.kind, 'ground')
    assert(Math.abs(placed.x - .375) < 1e-6 && Math.abs(placed.y - .375) < 1e-6)
    const start = model.pointOnRod(rods[0], .25)
    const end = model.pointOnRod(rods[1], .75)
    page.onPlacementModeTap(runtime.event({ mode: 'rod' }))
    tapCanvas(page, start)
    page.finishPlacement()
    const revision = currentRevision(runtime, page._contextId)
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [end] })
    assert.equal(page._layout.positionsById[lamp].rodId, rods[1].id)
    page.onCanvasTouchCancel({ touches: [] })
    assert.equal(page._layout.positionsById[lamp].rodId, rods[0].id)
    assert.equal(currentRevision(runtime, page._contextId), revision)
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [end] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [end] })
    const saved = currentScheme(runtime, page._contextId).layout.positionsById
    assert.equal(saved[lamp].rodId, rods[1].id)
    assert.equal(saved[lamp].t, .75)
    assert.deepEqual(saved[ground], placed)
    assert.equal(Object.keys(saved).length, 2)
    const moved = { x: start.x + 20, y: start.y + 10 }
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [moved] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [moved] })
    assert.equal(page._view.x, 20)
    page.onCanvasTouchStart({ touches: [moved, end] })
    page.onCanvasTouchMove({ touches: [moved, { x: end.x + 50, y: end.y }] })
    page.onCanvasTouchEnd({ touches: [moved], changedTouches: [end] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [moved] })
    assert(page._view.s > 1)
    assert.equal(currentRevision(runtime, page._contextId), revision + 1)
    assert.deepEqual(page._layout.positionsById, saved)
    assert.equal(page.data.quickPanel, '')
    assert(!page.data.placementVisible)
  } finally { runtime.dispose() }
})

test('the canvas search locates a moved ground light and keeps the next pending address', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    withControlledClock(({ advance }) => {
      const page = makeCurrentPage(runtime)
      const [first, next] = page._fixtures
      const { stage } = page.getGeometry()
      const start = { x: stage.left + stage.width * .25, y: stage.top + stage.height * .375 }
      const end = { x: stage.left + stage.width * .75, y: start.y }
      page.startPlacement()
      page.onPlacementModeTap(runtime.event({ mode: 'ground' }))
      tapCanvas(page, start)
      page.finishPlacement()
      page.onCanvasTouchStart({ touches: [start] })
      page.onCanvasTouchMove({ touches: [end] })
      page.onCanvasTouchEnd({ touches: [], changedTouches: [end] })
      const saved = currentScheme(runtime, page._contextId).layout.positionsById
      assert.equal(saved[first.stableId].kind, 'ground')
      assert.equal(saved[first.stableId].x, .75)
      const revision = currentRevision(runtime, page._contextId)
      page.openCanvasLocate()
      assert.equal(page._canvasNode, null)
      page.onSearchInput(runtime.event({}, { value: first.addressText }))
      page.searchFixture()
      assert.deepEqual(page.data.searchResults.map(row => row.id), [first.stableId])
      page.onLocateResultTap(runtime.event({ fixtureId: first.stableId }))
      advance(300)
      assert.equal(page.data.highlightFixtureId, first.stableId)
      assert.equal(page._canvasNode, runtime.mainCanvas)
      assert.equal(page.data.quickPending[0].id, next.stableId)
      assert.equal(currentRevision(runtime, page._contextId), revision)
      assert.deepEqual(page._layout.positionsById, saved)
    })
  } finally { runtime.dispose() }
})

test('rotating during a quick preview restores the canvas without placing lights', () => {
  const runtime = createRuntime()
  try {
    seedSingleGroup(runtime)
    const page = runtime.make('portrait', {})
    const before = currentRevision(runtime, page._contextId)
    page.openQuickPanel(page._layout.internalRods[0].id)
    assert.equal(page.data.quickPanel, 'batch')
    page.onResize({ size: { windowWidth: 844, windowHeight: 390 } })
    assert.equal(page.data.quickPanel, '')
    assert.equal(page._canvasNode, runtime.mainCanvas)
    assert.deepEqual(page._layout.positionsById, {})
    assert.equal(currentRevision(runtime, page._contextId), before)
  } finally { runtime.dispose() }
})

async function run() {
  const failures = []
  for (const item of cases) {
    try {
      await item.body()
      console.log(`PASS ${item.name}`)
    } catch (error) {
      failures.push({ name: item.name, error })
      console.log(`FAIL ${item.name}: ${error && error.stack || error}`)
    }
  }
  console.log(`SUMMARY current portrait-page flow ${cases.length - failures.length}/${cases.length} passed; failures=${failures.length}`)
  if (failures.length) process.exitCode = 1
}
run().catch((error) => { console.error(error); process.exitCode = 1 })
