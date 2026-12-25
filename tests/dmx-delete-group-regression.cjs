'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRuntime, clone } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const groups = [
  { name: '平板灯', fixtureSource: 'library', fixtureModel: 'TL-SK3101', channelCount: '2', libraryChannelCount: '2', fixtureCount: '3', targetUniverse: 'A' },
  { name: '成像灯', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: '2', targetUniverse: 'B' },
  { name: '走廊平板灯', fixtureSource: 'library', fixtureModel: 'TL-SK3101', channelCount: '2', libraryChannelCount: '2', fixtureCount: '2', targetUniverse: 'A' },
  { name: '舞台成像灯', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: '1', targetUniverse: 'B' },
]

async function run() {
  const template = fs.readFileSync(path.join(__dirname, '../pages/dmx-address/dmx-address.wxml'), 'utf8')
  assert.doesNotMatch(template, /onGroup(?:LongPress|Touch(?:Start|Move|End|Cancel))|group-swipe-wrap|swipe-delete/,
    'Group cards must not bind delete gestures')
  const runtime = createRuntime()
  runtime.seed(groups)
  try {
    const project = require('../utils/records').createProject('删除弹窗切换回归')
    assert(project, 'Project switch regression uses a real project context')
    const page = runtime.make('main')
    const withPlacements = clone(runtime.workspace.readLightingWorkspace().scheme)
    withPlacements.layout = { internalRods: [], frontRods: [], legacySideRods: [], positionsById: {} }
    for (const groupIndex of [0, 1, 3]) {
      const groupId = withPlacements.groupIds[groupIndex]
      const fixtureId = withPlacements.fixtureIdsByGroup[groupId][0]
      withPlacements.layout.positionsById[fixtureId] = { kind: 'ground', x: 0.2 + groupIndex / 10, y: 0.4 }
    }
    page.commitLightingScheme(withPlacements)
    const initial = clone(runtime.workspace.readLightingWorkspace().scheme)
    const [firstId, secondId, thirdId, fourthId] = initial.groupIds
    const firstFixture = initial.fixtureIdsByGroup[firstId][0]
    const secondFixture = initial.fixtureIdsByGroup[secondId][0]
    const fourthFixture = initial.fixtureIdsByGroup[fourthId][0]
    page.toggleFixtureCheck(runtime.event({ stableId: firstFixture }))
    const checked = clone(runtime.workspace.readLightingWorkspace().scheme)

    for (const method of ['onGroupLongPress', 'onGroupTouchStart', 'onGroupTouchMove', 'onGroupTouchEnd', 'onGroupTouchCancel']) {
      assert.equal(page[method], undefined, 'Cards must not handle delete gestures')
    }
    assert.equal('swipedGroupIndex' in page.data, false)
    assert.equal('swipeDragIndex' in page.data, false)
    assert.equal(runtime.modals.length, 0)
    page.toggleGroupSelectionMode()
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    page.deletePickedGroups()
    assert.equal(page.data.deleteDialog.title, '删除第 01 组？')
    assert(page.data.deleteDialog.content.includes(page.data.groupCards[0].primaryName))
    assert(page.data.deleteDialog.content.includes('TL-SK3101'))
    assert(page.data.deleteDialog.content.includes('3 台'))
    const writesBeforeCancel = runtime.stats.writes
    const schemeBeforeCancel = clone(runtime.workspace.readLightingWorkspace().scheme)
    page.cancelDeleteDialog()
    assert.equal(page.data.deleteDialogClosing, true, 'Cancel must animate the dialog closed')
    assert.equal(runtime.stats.writes, writesBeforeCancel, 'Cancel must not write the scheme')
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme, schemeBeforeCancel)
    page.finishDeleteDialogClose()
    page.toggleGroupSelectionMode()
    page.openFloatingCard(runtime.event({ index: 0 }, {}, { type: 'tap' }))
    assert.equal(page.data.floatingVisible, true, 'A normal tap should open fixture details')
    page.editFloatingGroup()
    assert.equal(page.data.pendingChange.kind, 'edit')
    page.cancelPendingChange()
    page.editFloatingGroup()
    page.onPendingQuantityInput(runtime.event({}, { value: '5' }))
    page.onPendingQuantityBlur()
    const createSelectorQuery = wx.createSelectorQuery
    wx.createSelectorQuery = () => {
      let callback
      const query = {
        in() { return query },
        selectAll() { return query },
        boundingClientRect(fn) { callback = fn; return query },
        exec() {
          callback(page.data.groupCards.map((card, index) => ({
            dataset: { groupId: card._lightingGroupId }, left: index * 120, top: 0,
          })))
        },
      }
      return query
    }
    page.deleteGroupFromEdit()
    assert.equal(page.data.pendingChange.deleteLevel, 'readdress')
    assert.equal(page.data.pendingChange.deletePreview.numberText, '01')
    assert.equal(page.data.pendingChange.deleteSummary.fixtureCount, 3, 'Delete must use the saved group')
    assert.equal(page.data.pendingChange.deleteSummary.checkedCount, 1)
    assert.equal(page.data.addressDetailsExpanded, false)
    page.toggleAddressDetails()
    assert.equal(page.data.addressDetailsExpanded, true)
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme, checked, 'Preview must not persist')
    page.confirmPendingChange()
    page.finishPendingChangeClose()
    wx.createSelectorQuery = createSelectorQuery
    assert.equal(page.data.undoDeleteAvailable, true)
    assert.deepEqual(page.data.deleteCardOffsets[secondId], { x: 120, y: 0 })
    assert.equal(runtime.workspace.readLightingWorkspace().scheme.groupIds.length, 3)
    assert.equal(runtime.toasts.length, 0, 'Delete should use the undo row without a duplicate toast')
    page.undoDelete()
    let restored = runtime.workspace.readLightingWorkspace().scheme
    assert.deepEqual(restored.groupIds, initial.groupIds)
    assert.deepEqual(restored.fixtureIdsByGroup, checked.fixtureIdsByGroup)
    assert.deepEqual(restored.checksById, checked.checksById)
    assert.deepEqual(restored.layout.positionsById[firstFixture], checked.layout.positionsById[firstFixture])

    page.toggleGroupSelectionMode()
    assert.equal(page.data.selecting, true)
    const noSelectionWrites = runtime.stats.writes
    page.deletePickedGroups()
    assert.equal(page.data.deleteDialog, null, 'Deleting with no selected groups must do nothing')
    assert.equal(runtime.stats.writes, noSelectionWrites)
    page.toggleGroupSelection(runtime.event({ index: 1 }))
    page.toggleGroupSelection(runtime.event({ index: 3 }))
    assert.equal(page.data.pickedCount, 2)
    assert.deepEqual(Object.keys(page.data.pickedGroups).sort(), [secondId, fourthId].sort())
    const batchBeforeCancel = clone(runtime.workspace.readLightingWorkspace().scheme)
    const batchWritesBeforeCancel = runtime.stats.writes
    page.deletePickedGroups()
    assert.equal(page.data.pendingChange, null, 'Batch delete opens only the custom confirmation')
    assert(page.data.deleteDialog.title.includes('2 组'))
    assert(page.data.deleteDialog.content.includes('共 3 台'))
    assert.equal((page.data.deleteDialog.content.match(/共 \d+ 台/g) || []).length, 1, 'Batch copy must state the total once')
    page.cancelDeleteDialog()
    assert.equal(runtime.stats.writes, batchWritesBeforeCancel)
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme, batchBeforeCancel)
    assert.equal(page.data.selecting, true, 'Cancel must keep selection mode')
    assert.equal(page.data.pickedCount, 2, 'Cancel must preserve selected groups')
    page.finishDeleteDialogClose()
    page.deletePickedGroups()
    const revisionBeforeConfirm = page._workspaceRevision
    page.confirmDeleteDialog()
    assert.equal(page.data.deleteDialogClosing, true, 'Confirm must commit while the dialog animates closed')
    assert.equal(page.data.pendingChange, null, 'One confirmation commits directly')
    assert.notEqual(page._workspaceRevision, revisionBeforeConfirm)
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [firstId, thirdId])
    assert.equal(page.data.undoDeleteAvailable, true)
    page.finishDeleteDialogClose()
    const unchangedFixture = initial.fixtureIdsByGroup[firstId][1]
    const readdressedFixture = initial.fixtureIdsByGroup[thirdId][0]
    page.toggleFixtureCheck(runtime.event({ stableId: unchangedFixture }))
    page.toggleFixtureCheck(runtime.event({ stableId: readdressedFixture }))
    const survivingChecks = clone(runtime.workspace.readLightingWorkspace().scheme.checksById)
    page.undoDelete()
    restored = runtime.workspace.readLightingWorkspace().scheme
    assert.deepEqual(restored.groupIds, initial.groupIds, 'Batch undo must restore original group order')
    assert.equal(restored.checksById[firstFixture].fingerprint, checked.checksById[firstFixture].fingerprint, 'Batch undo must restore the deleted group check')
    assert.equal(restored.checksById[unchangedFixture].fingerprint, survivingChecks[unchangedFixture].fingerprint, 'Batch undo must retain new checks when the fixture address is unchanged')
    assert.equal(restored.checksById[readdressedFixture], undefined, 'A check for a fixture whose address changed must be invalidated')
    assert.deepEqual(restored.layout.positionsById[secondFixture], initial.layout.positionsById[secondFixture])
    assert.deepEqual(restored.layout.positionsById[fourthFixture], initial.layout.positionsById[fourthFixture])

    page.toggleGroupSelectionMode()
    page.toggleAllGroups()
    assert.equal(page.data.pickedCount, 4)
    page.deletePickedGroups()
    assert(page.data.deleteDialog.title.includes('4 组'))
    page.confirmDeleteDialog()
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [], 'Select all can delete the full plan')
    page.finishDeleteDialogClose()
    page.undoDelete()
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, initial.groupIds)

    page.toggleGroupSelectionMode()
    for (const index of [1, 2, 3]) page.toggleGroupSelection(runtime.event({ index }))
    page.deletePickedGroups()
    page.confirmDeleteDialog()
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [firstId])
    page.finishDeleteDialogClose()
    page.toggleGroupSelectionMode()
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    page.deletePickedGroups()
    assert.equal(page.data.pendingChange, null)
    assert(page._pendingDelete.pending.deleteAddressText)
    assert(page.data.deleteDialog.content.includes(page._pendingDelete.pending.deleteAddressText), 'Last-group dialog must explain the empty plan')
    page.confirmDeleteDialog()
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [])
    page.finishDeleteDialogClose()
    page.undoDelete()
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [firstId])

    page.toggleGroupSelectionMode()
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    page.deletePickedGroups()
    page.commitLightingScheme(clone(page._scheme))
    const refreshedRevision = page._workspaceRevision
    const writesAfterRefresh = runtime.stats.writes
    page.confirmDeleteDialog()
    assert.equal(page.data.deleteDialogClosing, true, 'A stale confirmation closes through the dialog transition')
    assert.equal(page._workspaceRevision, refreshedRevision, 'A stale confirmation must not submit its deletion')
    assert.equal(runtime.stats.writes, writesAfterRefresh)
    assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme.groupIds, [firstId])
    page.finishDeleteDialogClose()

    page.toggleGroupSelectionMode()
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    page.deletePickedGroups()
    const projectIndex = page.data.contextRows.findIndex((row) => row.id === project.id)
    assert(projectIndex >= 0, 'The new project is available in the context picker')
    page.onLightingContextChange(runtime.event({}, { value: projectIndex }))
    assert.equal(page._contextId, project.id)
    assert.equal(page.data.deleteDialog, null, 'Project switch must clear the stale dialog')
    assert.equal(page.data.deleteDialogClosing, false)
    assert.equal(page.data.selecting, false)
    page.onLightingContextChange(runtime.event({}, { value: 0 }))
    assert.equal(page._contextId, 'temporary')
    page.toggleGroupSelectionMode()
    page.toggleGroupSelection(runtime.event({ index: 0 }))
    page.deletePickedGroups()
    page.onHide()
    assert.equal(page.data.deleteDialog, null, 'Hiding the page must clear the stale dialog')
    assert.equal(page.data.deleteDialogClosing, false)
    console.log('DMX delete group regression passed')
  } finally {
    runtime.dispose()
  }
}

run().catch((error) => {
  console.error(error.stack || error)
  process.exitCode = 1
})
