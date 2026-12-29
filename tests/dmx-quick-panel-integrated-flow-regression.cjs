'use strict'

const assert = require('node:assert/strict')
const { createRuntime, clone, model } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const runtime = createRuntime()
runtime.seed([
  { name: '待布灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'A' },
  { name: '已布灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '2', targetUniverse: 'A' },
])

try {
  const main = runtime.make('main')
  const checked = main._calculationResult.fixtures.find(fixture => fixture.groupIndex === 1)
  main.toggleFixtureCheck(runtime.event({ stableId: checked.stableId }))
  main.onHide()
  const page = runtime.make('portrait')
  const contextId = page._contextId
  const groupA = page._fixtures.filter(fixture => fixture.groupIndex === 0)
  const groupB = page._fixtures.filter(fixture => fixture.groupIndex === 1)
  const [rodId, emptyRodId] = page._layout.internalRods.slice(0, 2).map(rod => rod.id)
  const layout = clone(page._layout)
  layout.positionsById = {
    [groupB[0].stableId]: { rodId, t: .2 },
    [groupB[1].stableId]: { rodId, t: .7 },
  }
  assert(page.saveLayoutOnly(layout))
  const original = clone(runtime.workspace.readLightingWorkspace(contextId).scheme)
  const revision = () => runtime.workspace.readLightingWorkspace(contextId).revision

  const beforeOpen = revision()
  page.openQuickPanel(emptyRodId)
  assert.equal(page.data.quickPanel, 'batch')
  assert.equal(revision(), beforeOpen, 'Opening an empty rod must not place anything')
  assert.equal(page.data.quickView.canUndoPlacement, false)
  page.closeQuickPanel(true)

  page.openQuickPanel(rodId)
  assert.equal(page.data.quickPanel, 'tour')
  assert.equal(page.data.quickView.previewItems[0].checked, true)
  page.onQuickModeChange(runtime.event({ mode: 'batch' }))
  assert.equal(page.data.quickView.groupIndex, 0, 'Batch advances to a group with unplaced fixtures')
  assert.equal(revision(), beforeOpen, 'Entering batch must not select or place fixtures')
  page.setQuickDirection(runtime.event({ reverse: 1 }))
  const target = id => page.onQuickTargetChange(runtime.event({}, {
    value: page.data.quickView.targetOptions.findIndex(option => option.id === id),
  }))
  target(emptyRodId)
  assert.equal(page.data.quickView.reverse, true)
  target(rodId)
  assert.equal(page.data.quickView.reverse, true)
  page.onQuickPreviewTap(runtime.event({ fixtureId: groupB[1].stableId }))
  assert.equal(page.data.quickView.addressScrollIntoView, 'quick-' + groupB[1].stableId)
  assert.equal(page.data.quickView.previewScrollIntoView, 'quick-preview-' + groupB[1].stableId)
  assert.equal(page.data.quickView.groupIndex, 0, 'Locating another group does not change the active group')
  assert.equal(revision(), beforeOpen, 'Tapping the preview only locates the fixture')
  const batchIds = [...groupA, ...groupB].map(fixture => fixture.stableId)
  assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds)
  for (const fixture of groupB) {
    const before = revision()
    page.onQuickFixtureTap(runtime.event({ id: fixture.stableId }))
    assert.equal(revision(), before + 1, 'Tapping another group on the current rod withdraws immediately')
    assert.equal(page._layout.positionsById[fixture.stableId], undefined)
    assert.equal(page.data.quickView.groupIndex, 0)
    assert.deepEqual(page._scheme.checksById, original.checksById, 'Withdrawal keeps check marks')
    assert.deepEqual(page.data.quickView.fixtures.map(item => item.id), batchIds, 'Other-group cells stay in place after withdrawal')
    assert.equal(page.data.quickView.fixtures.find(item => item.id === fixture.stableId).withdrawn, true)
    page.onQuickFixtureTap(runtime.event({ id: fixture.stableId }))
    assert.equal(revision(), before + 1, 'Tapping a withdrawn other-group cell must not write')
    page.undoQuickPanelPlacement()
    assert.deepEqual(page._layout.positionsById, original.layout.positionsById, 'Undo restores the exact position')
    assert.deepEqual(page.data.quickView.fixtures.map(item => item.id), batchIds, 'Undo restores the other-group cell in place')
    assert.equal(Boolean(page.data.quickView.fixtures.find(item => item.id === fixture.stableId).withdrawn), false)
  }

  const beforeAll = revision()
  page.placeAllQuickFixtures()
  assert.equal(revision(), beforeAll + 1, 'Place all saves the remaining group in one operation')
  assert.equal(page.data.quickPanel, 'batch', 'The panel stays open after placement')
  assert.equal(page.data.quickView.canUndoPlacement, true)
  assert.equal(page.data.quickUndoVisible, true)
  const filled = runtime.workspace.readLightingWorkspace(contextId).scheme
  for (const fixture of groupB) assert.deepEqual(filled.layout.positionsById[fixture.stableId], original.layout.positionsById[fixture.stableId])
  assert(filled.layout.positionsById[groupA[1].stableId].t < filled.layout.positionsById[groupA[0].stableId].t, 'Reverse placement follows address order')
  page.undoQuickPanelPlacement()
  const undone = runtime.workspace.readLightingWorkspace(contextId).scheme
  assert.deepEqual(undone.layout.positionsById, original.layout.positionsById, 'One panel undo restores the whole group')
  assert.deepEqual(undone.checksById, original.checksById)
  page.closeQuickPanel(true)

  page.openQuickPanel(rodId, groupB[0].stableId)
  const checkRevision = revision()
  runtime.state.selectorRects['.quick-overview-track'] = { left: 0, top: 0, width: 100, height: 12 }
  page.onQuickOverviewTap(runtime.event({}, { x: 72 }))
  assert.equal(page.data.quickView.current.id, groupB[1].stableId)
  assert.equal(page.data.quickView.checkedCount, 1, 'Preview selection does not mark a fixture')
  assert.equal(revision(), checkRevision)
  page.setQuickDirection(runtime.event({ reverse: 1 }))
  page.toggleQuickCheck()
  assert.equal(page.data.quickView.checkedCount, 2, 'Tour checks stay synchronized with the workspace')
  page.stepQuickTour(runtime.event({ step: -1 }))
  assert.equal(page.data.quickView.current.id, groupB[1].stableId)
  console.log('DMX quick panel integrated flow regression passed')
} finally {
  runtime.dispose()
}

{
  const dragRuntime = createRuntime()
  dragRuntime.seed([
    { name: 'B 组', fixtureSource: 'custom', fixtureModel: '', channelCount: '9', fixtureCount: '18', targetUniverse: 'B' },
    { name: '其他组', fixtureSource: 'custom', fixtureModel: '', channelCount: '2', fixtureCount: '1', targetUniverse: 'A' },
  ])
  dragRuntime.storage.get('audioTool.dmxAddress.preferences').allocationMode = 'manual'
  try {
    const main = dragRuntime.make('main')
    const checked = main._calculationResult.fixtures.find(fixture => fixture.addressText === 'B136')
    assert(checked)
    main.toggleFixtureCheck(dragRuntime.event({ stableId: checked.stableId }))
    main.onHide()
    const page = dragRuntime.make('portrait')
    const context = page._contextId
    const fixtures = page._fixtures.filter(fixture => fixture.groupIndex === 0)
    const [rodId, otherRodId] = page._layout.internalRods.slice(0, 2).map(rod => rod.id)
    const moved = fixtures.find(fixture => fixture.addressText === 'B136').stableId
    const [next, last] = fixtures.slice(16).map(fixture => fixture.stableId)
    assert.deepEqual(fixtures.slice(16).map(fixture => fixture.addressText), ['B145', 'B154'])
    const layout = clone(page._layout)
    layout.positionsById = Object.fromEntries(fixtures.slice(0, 16).map((fixture, index) =>
      [fixture.stableId, { rodId, t: index === 15 ? .94 : .08 + index * .055 }]))
    const other = page._fixtures.find(fixture => fixture.groupIndex === 1).stableId
    layout.positionsById[other] = { rodId: otherRodId, t: .4 }
    assert(page.saveLayoutOnly(layout))
    const rod = page.getGeometry().rods.find(item => item.id === rodId)
    const touchAt = t => {
      const point = model.pointOnRod(rod, t)
      return { clientX: page._canvasRect.left + point.x, clientY: page._canvasRect.top + point.y }
    }
    const start = touchAt(.94)
    const end = touchAt(.02)
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [end] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [end] })
    const saved = dragRuntime.workspace.readLightingWorkspace(context).scheme
    assert.equal(saved.layout.positionsById[moved].manual, true, 'A real drag marks the saved position as manual')
    assert(Math.abs(saved.layout.positionsById[moved].t - .02) < 1e-6)
    const original = clone(saved.layout.positionsById)
    const checks = clone(saved.checksById)
    page.onHide()
    page.onShow()
    assert.deepEqual(page._layout.positionsById, original, 'Manual positions survive reopening')
    const assertOriginal = () => {
      for (const [id, position] of Object.entries(original)) {
        assert.deepEqual(page._layout.positionsById[id], position, 'Automatic placement keeps every existing position')
      }
      assert.deepEqual(dragRuntime.workspace.readLightingWorkspace(context).scheme.checksById, checks)
    }
    page.openQuickPanel(rodId, moved)
    page.onQuickModeChange(dragRuntime.event({ mode: 'batch' }))
    const placedIds = fixtures.slice(0, 16).map(fixture => fixture.stableId)
    const batchIds = [next, last, ...placedIds]
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds,
      'Unplaced addresses precede placed addresses in group order')
    page.onQuickFixtureTap(dragRuntime.event({ id: moved }))
    assert.equal(page._layout.positionsById[moved], undefined, 'A placed address withdraws the manually positioned fixture')
    assert.deepEqual(page._scheme.checksById, checks)
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds, 'Withdrawal keeps address cells in place')
    assert.equal(page.data.quickView.fixtures.find(fixture => fixture.id === moved).placed, false)
    assert.equal(page.data.quickView.pendingCount, 3)
    page.undoQuickPanelPlacement()
    assert.deepEqual(page._layout.positionsById, original, 'Undo restores the exact manual position')
    assert.equal(page.data.quickView.fixtures.find(fixture => fixture.id === moved).placed, true)
    assert.equal(page.data.quickView.pendingCount, 2)
    assertOriginal()
    page.onQuickFixtureTap(dragRuntime.event({ id: next }))
    assert(page._layout.positionsById[next])
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds, 'Placement keeps address cells in place')
    assert.equal(page.data.quickView.fixtures.find(fixture => fixture.id === next).placed, true)
    assert.equal(page.data.quickView.pendingCount, 1)
    assertOriginal()
    page.placeAllQuickFixtures()
    assert(page._layout.positionsById[last])
    assert(page._layout.positionsById[next].t < page._layout.positionsById[last].t)
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds, 'Placing all keeps address cells in place')
    assert.equal(page.data.quickView.pendingCount, 0)
    assertOriginal()
    page.undoQuickPanelPlacement()
    assert.equal(page._layout.positionsById[last], undefined)
    assert.equal(page.data.quickView.fixtures.find(fixture => fixture.id === last).placed, false)
    assert.equal(page.data.quickView.pendingCount, 1)
    assertOriginal()
    page.undoQuickPanelPlacement()
    assert.deepEqual(page._layout.positionsById, original)
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds,
      'Undo keeps address cells in place')
    assert.equal(page.data.quickView.pendingCount, 2)
    page.closeQuickPanel(true)
    page.openQuickPanel(rodId, moved)
    page.onQuickModeChange(dragRuntime.event({ mode: 'batch' }))
    page.setQuickDirection(dragRuntime.event({ reverse: 1 }))
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds, 'Direction keeps address cells in place')
    page.placeAllQuickFixtures()
    assert(page._layout.positionsById[last].t < page._layout.positionsById[next].t, 'New fixtures follow reverse direction')
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), batchIds)
    assert.equal(page.data.quickView.pendingCount, 0)
    assertOriginal()
    page.undoQuickPanelPlacement()
    assert.deepEqual(page._layout.positionsById, original)
    assert.equal(page.data.quickView.pendingCount, 2)
    page.onQuickFixtureTap(dragRuntime.event({ id: moved }))
    page.closeQuickPanel(true)
    page.onHide()
    page.onShow()
    const reopened = dragRuntime.workspace.readLightingWorkspace(context).scheme
    const withoutMoved = clone(original)
    delete withoutMoved[moved]
    assert.deepEqual(page._layout.positionsById, withoutMoved, 'Withdrawal persists after reopening')
    assert.deepEqual(reopened.checksById, checks, 'Withdrawal and reopening retain verification')
    page.openQuickPanel(rodId, moved)
    page.onQuickModeChange(dragRuntime.event({ mode: 'batch' }))
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), [moved, next, last, ...placedIds.slice(0, 15)],
      'Reopening batch sorts by the latest placement state')
    assert.equal(page.data.quickView.pendingCount, 3)
    page.closeQuickPanel(true)
    console.log('DMX manually positioned fixture regression passed')
  } finally {
    dragRuntime.dispose()
  }
}
{
  const orderRuntime = createRuntime()
  orderRuntime.seed([
    { name: 'B 组', fixtureSource: 'custom', fixtureModel: '', channelCount: '9', fixtureCount: '6', targetUniverse: 'B' },
    { name: '其他组', fixtureSource: 'custom', fixtureModel: '', channelCount: '2', fixtureCount: '3', targetUniverse: 'A' },
  ])
  orderRuntime.storage.get('audioTool.dmxAddress.preferences').allocationMode = 'manual'
  try {
    const main = orderRuntime.make('main')
    const checkedFixture = main._calculationResult.fixtures.find(fixture => fixture.addressText === 'B001')
    const groundFixture = main._calculationResult.fixtures.find(fixture => fixture.addressText === 'A005')
    for (const fixture of [checkedFixture, groundFixture]) {
      main.toggleFixtureCheck(orderRuntime.event({ stableId: fixture.stableId }))
    }
    main.onHide()
    const page = orderRuntime.make('portrait')
    const contextId = page._contextId
    const fixtures = page._fixtures.filter(fixture => fixture.groupIndex === 0)
    const others = page._fixtures.filter(fixture => fixture.groupIndex === 1)
    const addresses = ['B001', 'B010', 'B019', 'B028', 'B037', 'B046']
    assert.deepEqual(fixtures.map(fixture => fixture.addressText), addresses)
    const ids = fixtures.map(fixture => fixture.stableId)
    const [rodId, otherRodId] = page._layout.internalRods.slice(0, 2).map(rod => rod.id)
    const layout = clone(page._layout)
    layout.positionsById = {
      [ids[3]]: { rodId, t: .12 },
      [ids[1]]: { rodId, t: .31 },
      [ids[0]]: { rodId, t: .52 },
      [ids[2]]: { rodId, t: .78 },
      [others[0].stableId]: { rodId, t: .93 },
      [others[1].stableId]: { rodId: otherRodId, t: .33 },
      [others[2].stableId]: { kind: 'ground', x: .26, y: .64 },
    }
    assert(page.saveLayoutOnly(layout))
    const original = clone(orderRuntime.workspace.readLightingWorkspace(contextId).scheme)
    const unrelated = Object.fromEntries(others.map(fixture => [fixture.stableId, layout.positionsById[fixture.stableId]]))
    const assertOrder = (items, expected, label) => {
      const sorted = items.filter(item => ids.includes(item.id)).sort((a, b) => a.t - b.t)
      assert.deepEqual(sorted.map(item => item.id), expected, label)
      const spots = items.filter(item => Number.isFinite(item.t)).map(item => item.t).sort((a, b) => a - b)
      assert(spots.every((t, index) => index === 0 || t - spots[index - 1] > .02), 'Rod positions must not overlap')
    }
    const positionsOnRod = () => Object.entries(page._layout.positionsById)
      .filter(([, position]) => position.rodId === rodId).map(([id, position]) => ({ id, t: position.t }))
    const assertUnrelated = () => {
      for (const [id, position] of Object.entries(unrelated)) {
        assert.deepEqual(page._layout.positionsById[id], position, 'Other groups, rods and ground keep their positions')
      }
    }
    const openBatch = () => {
      page.openQuickPanel(rodId)
      page.onQuickModeChange(orderRuntime.event({ mode: 'batch' }))
      assert.equal(page.data.quickView.groupIndex, 0)
    }
    const pick = id => page.onQuickFixtureTap(orderRuntime.event({ id }))
    const assertDisplayedPositions = () => {
      for (const item of page.data.quickView.previewItems) {
        assert.equal(page._layout.positionsById[item.id].t, item.t, 'The preview reflects the saved position')
      }
    }
    openBatch()
    assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id),
      [...ids.slice(4), ...ids.slice(0, 4), others[0].stableId],
      'Other groups on the current rod follow the active group')
    page.onQuickGroupChange(orderRuntime.event({}, { value: 1 }))
    const beforeElsewhere = orderRuntime.workspace.readLightingWorkspace(contextId).revision
    for (const fixture of others.slice(1)) page.onQuickFixtureTap(orderRuntime.event({ id: fixture.stableId }))
    assert.equal(orderRuntime.workspace.readLightingWorkspace(contextId).revision, beforeElsewhere, 'Other rods and ground cannot be withdrawn here')
    assert.deepEqual(page._layout.positionsById, original.layout.positionsById)
    page.closeQuickPanel(true)
    const assertOldPositions = () => {
      for (const id of ids.slice(0, 4)) {
        assert.deepEqual(page._layout.positionsById[id], original.layout.positionsById[id], 'Existing fixtures keep their physical positions')
      }
    }
    openBatch()
    page.placeAllQuickFixtures()
    assertOrder(positionsOnRod().filter(item => ids.slice(4).includes(item.id)), ids.slice(4), 'New fixtures follow forward address order')
    assertOldPositions()
    assertDisplayedPositions()
    assertUnrelated()
    assert(page.data.quickView.canUndoPlacement && page.data.quickUndoVisible)
    page.undoQuickPanelPlacement()
    let restored = orderRuntime.workspace.readLightingWorkspace(contextId).scheme
    assert.deepEqual(restored.layout.positionsById, original.layout.positionsById, 'Undo restores reordered old positions too')
    assert.deepEqual(restored.checksById, original.checksById, 'Undo retains existing checks')
    page.closeQuickPanel(true)

    openBatch()
    page.setQuickDirection(orderRuntime.event({ reverse: 1 }))
    page.placeAllQuickFixtures()
    assertOrder(positionsOnRod().filter(item => ids.slice(4).includes(item.id)), ids.slice(4).reverse(), 'New fixtures follow reverse address order')
    assertOldPositions()
    assertDisplayedPositions()
    assertUnrelated()
    page.undoQuickPanelPlacement()
    restored = orderRuntime.workspace.readLightingWorkspace(contextId).scheme
    assert.deepEqual(restored.layout.positionsById, original.layout.positionsById)
    assert.deepEqual(restored.checksById, original.checksById)
    page.closeQuickPanel(true)
    page.openQuickPanel(rodId, ids[0])
    page.toggleQuickCheck()
    page.toggleQuickCheck()
    page.closeQuickPanel(true)
    assert.deepEqual(page._layout.positionsById, original.layout.positionsById, 'Checking does not move fixtures')
    assert.deepEqual(orderRuntime.workspace.readLightingWorkspace(contextId).scheme.checksById, original.checksById)

    const sequential = clone(page._layout)
    for (const id of ids.slice(2)) delete sequential.positionsById[id]
    sequential.positionsById[ids[0]].t = .18
    sequential.positionsById[ids[1]].t = .42
    assert(page.saveLayoutOnly(sequential))
    for (let index = 2; index < ids.length; index += 1) {
      openBatch()
      pick(ids[index])
      const preview = clone(page.data.quickView.previewItems)
      assertOrder(preview, ids.slice(0, index + 1), 'Each tap places in address order')
      page.closeQuickPanel(true)
      assertOrder(positionsOnRod(), ids.slice(0, index + 1), 'Repeated additions keep the forward order')
      for (const item of preview) {
        if (ids.includes(item.id)) assert.equal(page._layout.positionsById[item.id].t, item.t, 'Each preview matches its submission')
      }
      assertUnrelated()
    }

    const spareRodId = page._layout.internalRods[2].id
    const nearEnd = clone(page._layout)
    for (const id of ids) delete nearEnd.positionsById[id]
    nearEnd.positionsById[ids[0]] = { rodId: spareRodId, t: .8 }
    assert(page.saveLayoutOnly(nearEnd))
    page.openQuickPanel(spareRodId)
    page.onQuickModeChange(orderRuntime.event({ mode: 'batch' }))
    pick(ids[1])
    const nearEndPreview = page.data.quickView.previewItems
    assert.equal(nearEndPreview.find(item => item.id === ids[0]).t, .8, 'A fixture with room to its right stays in place')
    assert(nearEndPreview.find(item => item.id === ids[1]).t > .8)
    page.closeQuickPanel(true)
    assert.equal(page._layout.positionsById[ids[0]].t, .8)
    assertUnrelated()

    page.onQuickGroup(orderRuntime.event({}, { value: 0 }))
    page.startPlacement()
    assert.equal(page.data.quickPending[0].id, ids[2])
    const beforeManual = clone(page._layout.positionsById)
    assert(page.placeQuickAt(rodId, .437))
    assert.deepEqual(page._layout.positionsById, { ...beforeManual, [ids[2]]: { rodId, t: .437 } },
      'An explicit canvas placement keeps its requested position and leaves other fixtures alone')
    page.finishPlacement()

    const empty = clone(page._layout)
    for (const id of ids) delete empty.positionsById[id]
    assert(page.saveLayoutOnly(empty))
    page.openPlacementPanel(rodId)
    for (let index = 0; index < ids.length; index += 1) {
      page.onPanelFixtureTap(orderRuntime.event({ fixtureId: ids[index] }))
      const preview = clone(page._pendingFixtureTap.previewLayout.positionsById)
      page.settlePendingFixtureTap()
      assertOrder(positionsOnRod(), ids.slice(0, index + 1), 'Adjustment panel placement keeps address order')
      assert.deepEqual(page._layout.positionsById, preview, 'Adjustment preview matches the committed positions')
      assertUnrelated()
    }
    console.log('DMX same-rod address order regression passed')
  } finally {
    orderRuntime.dispose()
  }
}
