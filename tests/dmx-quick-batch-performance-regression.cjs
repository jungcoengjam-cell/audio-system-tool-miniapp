'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')
const { spawnSync } = require('node:child_process')
const { performance } = require('node:perf_hooks')
const { createRuntime, clone } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const fixtureCount = 500
const actionCount = 100
const activeGroupCount = 100
const initiallyPlacedCount = fixtureCount - activeGroupCount
const root = path.resolve(__dirname, '..')

function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] || 0
}

function productionFrom(snapshotRoot, callback) {
  if (!snapshotRoot) return callback()
  const currentPage = path.join(root, 'pages/dmx-layout/dmx-layout.js')
  const snapshotPage = path.join(snapshotRoot, 'pages/dmx-layout/dmx-layout.js')
  assert(fs.existsSync(snapshotPage), 'The baseline DMX page is missing: ' + snapshotPage)
  const originalLoad = Module._load
  Module._load = function loadSnapshot(request, parent, isMain) {
    const resolved = Module._resolveFilename(request, parent, isMain)
    if (resolved === currentPage) return originalLoad.call(this, snapshotPage, parent, isMain)
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    return callback()
  } finally {
    Module._load = originalLoad
    delete require.cache[require.resolve(currentPage)]
    delete require.cache[require.resolve(snapshotPage)]
  }
}

function runScenario(label, snapshotRoot) {
  return productionFrom(snapshotRoot, () => {
    const runtime = createRuntime()
    const actionLatenciesMs = []
    let setDataCalls = 0
    let setDataPayloadBytes = 0
    let maxSetDataPayloadBytes = 0
    let sampledHeapPeakBytes = process.memoryUsage().heapUsed
    try {
      runtime.seed([
        { name: '压力测试灯组甲', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: '200', targetUniverse: 'A' },
        { name: '压力测试灯组乙', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: '200', targetUniverse: 'B' },
        { name: '压力测试灯组丙', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: String(activeGroupCount), targetUniverse: 'C' },
      ])
      const page = runtime.make('portrait')
      const contextId = page._contextId
      const targetId = String(page._layout.internalRods[0].id)
      const layout = clone(page._layout)
      layout.positionsById = {}
      page._fixtures.forEach((fixture) => {
        if (fixture.groupIndex >= 2) return
        const slot = (fixture.groupIndex === 0 ? 0 : 200) + fixture.fixtureIndex - 1
        layout.positionsById[String(fixture.stableId)] = { rodId: targetId, t: (slot + .5) / fixtureCount }
      })
      assert.equal(page.saveLayoutOnly(layout), true, label + ' seeds 400 existing lights on the target rod')
      page.openQuickPanel(targetId)
      assert.equal(page.data.quickPanel, 'tour')
      page.onQuickModeChange(runtime.event({ mode: 'batch' }))
      assert.equal(page.data.quickPanel, 'batch')
      assert.equal(page._fixtures.length, fixtureCount)
      assert.equal(page.data.quickView.fixtures.length, fixtureCount)
      assert.equal(page.data.quickView.pendingCount, activeGroupCount)
      assert.equal(page.data.quickView.previewItems.length, initiallyPlacedCount)

      const fixtureIds = page.data.quickView.fixtures.map(fixture => fixture.id)
      const panelGroupId = page._quickPanelPlacement.groupId
      const initialLayout = clone(runtime.workspace.readLightingWorkspace(contextId).scheme.layout.positionsById)
      page._qaPatches.length = 0
      sampledHeapPeakBytes = process.memoryUsage().heapUsed
      const expectedPositions = clone(initialLayout)
      const placementUndoEdits = []
      const measureAction = action => {
        const firstPatch = page._qaPatches.length
        const started = performance.now()
        action()
        actionLatenciesMs.push(performance.now() - started)
        for (const patch of page._qaPatches.slice(firstPatch)) {
          const bytes = Buffer.byteLength(JSON.stringify(patch), 'utf8')
          setDataCalls += 1
          setDataPayloadBytes += bytes
          maxSetDataPayloadBytes = Math.max(maxSetDataPayloadBytes, bytes)
        }
        page._qaPatches.length = firstPatch
        sampledHeapPeakBytes = Math.max(sampledHeapPeakBytes, process.memoryUsage().heapUsed)
      }
      const verifyStep = (expectedPlacedActive, expectedPositions, expectedRevision, stepLabel) => {
        const workspace = runtime.workspace.readLightingWorkspace(contextId)
        assert.equal(workspace.ok, true, stepLabel + ' has readable persisted workspace')
        assert.equal(workspace.revision, expectedRevision, stepLabel + ' writes one persisted revision')
        assert.deepEqual(page._layout.positionsById, expectedPositions, stepLabel + ' page layout matches expected undo state')
        assert.deepEqual(workspace.scheme.layout.positionsById, expectedPositions, stepLabel + ' persistence matches expected undo state')
        assert.deepEqual(page.data.quickView.fixtures.map(fixture => fixture.id), fixtureIds, stepLabel + ' keeps fixed card order')
        assert.equal(page.data.quickView.pendingCount, activeGroupCount - expectedPlacedActive, stepLabel + ' updates pending count')
        const expectedPreview = Object.entries(expectedPositions)
          .filter(([, position]) => position && String(position.rodId) === targetId)
          .map(([id, position]) => ({ id, t: Number(position.t) }))
          .sort((a, b) => a.t - b.t)
        assert.deepEqual(page.data.quickView.previewItems.map(({ id, t }) => ({ id, t })), expectedPreview,
          stepLabel + ' preview matches persisted positions and sort order')
        assert.equal(page.data.quickView.selectedRodCount, expectedPreview.length, stepLabel + ' count matches preview')
        assert.equal(page.data.quickView.previewItems.length, initiallyPlacedCount + expectedPlacedActive,
          stepLabel + ' preview has the expected fixture count')
        page.data.quickView.fixtures.forEach((fixture) => {
          const position = expectedPositions[fixture.id]
          assert.equal(fixture.placed, Boolean(position), stepLabel + ' card placed state matches ' + fixture.id)
          assert.equal(fixture.onCurrentRod, Boolean(position && String(position.rodId) === targetId),
            stepLabel + ' card target state matches ' + fixture.id)
          assert.equal(fixture.withdrawn, false, stepLabel + ' keeps active-group cards available')
        })
      }

      let revision = runtime.workspace.readLightingWorkspace(contextId).revision
      const activeFixtureIds = page.data.quickView.fixtures
        .filter(fixture => fixture.groupId === panelGroupId && !fixture.placed)
        .map(fixture => fixture.id)
      assert.equal(activeFixtureIds.length, activeGroupCount)
      for (let index = 0; index < actionCount; index += 1) {
        const expectedFixtureId = activeFixtureIds[index]
        const beforeRevision = revision
        measureAction(() => page.onQuickFixtureTap(runtime.event({ id: expectedFixtureId })))
        revision = runtime.workspace.readLightingWorkspace(contextId).revision
        assert.equal(revision, beforeRevision + 1, label + ' placement ' + (index + 1) + ' saves immediately')
        const positions = clone(runtime.workspace.readLightingWorkspace(contextId).scheme.layout.positionsById)
        const undoEdits = {}
        for (const id of activeFixtureIds) {
          const before = expectedPositions[id] || null
          const after = positions[id] || null
          if (!(before === after || before && after && before.rodId === after.rodId && before.t === after.t)) {
            undoEdits[id] = before && clone(before)
          }
          if (after) expectedPositions[id] = clone(after)
          else delete expectedPositions[id]
        }
        placementUndoEdits.push(undoEdits)
        assert.deepEqual(expectedPositions, positions, label + ' placement ' + (index + 1) + ' only changes active-group positions')
        assert.equal(page.data.quickView.selectedFixtureId, expectedFixtureId, label + ' keeps selected placed fixture')
        verifyStep(index + 1, expectedPositions, revision, label + ' placement ' + (index + 1))
      }

      for (let index = 0; index < actionCount; index += 1) {
        const expectedCount = actionCount - index - 1
        const beforeRevision = revision
        measureAction(() => page.undoQuickPanelPlacement())
        revision = runtime.workspace.readLightingWorkspace(contextId).revision
        assert.equal(revision, beforeRevision + 1, label + ' undo ' + (index + 1) + ' saves immediately')
        const undoEdits = placementUndoEdits.pop()
        Object.entries(undoEdits).forEach(([id, position]) => {
          if (position) expectedPositions[id] = clone(position)
          else delete expectedPositions[id]
        })
        verifyStep(expectedCount, expectedPositions, revision, label + ' undo ' + (index + 1))
      }

      assert.equal(page.data.quickView.canUndoPlacement, false, label + ' hides exhausted panel undo')
      assert.equal(page._quickPanelPlacement.groupId, panelGroupId)
      page.closeQuickPanel(true)
      assert.equal(page.data.placedFixtureCount, initiallyPlacedCount, label + ' refreshes the stage count on close')
      assert.equal(page.data.unplacedFixtureCount, activeGroupCount, label + ' refreshes the pending stage count on close')
      assert.equal(page.data.selectedFixtureId, '', label + ' leaves no selected fixture after close')
      assert.equal(page.data.quickCanUndo, false, label + ' refreshes stage undo state on close')
      assert.equal(page.data.quickUndoVisible, false, label + ' keeps panel undo hidden after close')
      assert.equal(page.data.quickSelected, null, label + ' clears the stage selection after close')
      page.onHide()
      page.onShow()
      assert.equal(runtime.workspace.readLightingWorkspace(contextId).revision, revision, label + ' return does not write a layout')
      assert.equal(page.data.placedFixtureCount, initiallyPlacedCount, label + ' return keeps stage count in sync')
      assert.equal(page.data.unplacedFixtureCount, activeGroupCount, label + ' return keeps pending count in sync')
      assert.equal(page.data.quickCanUndo, false, label + ' return keeps exhausted undo hidden')

      const sortedLatency = [...actionLatenciesMs].sort((a, b) => a - b)
      return {
        label,
        fixtureCount,
        initiallyPlacedCount,
        activeGroupCount,
        placementCount: actionCount,
        undoCount: actionCount,
        setDataCalls,
        setDataPayloadBytes,
        maxSetDataPayloadBytes,
        latencyMedianMs: percentile(sortedLatency, 0.5),
        latencyP95Ms: percentile(sortedLatency, 0.95),
        sampledNodeHeapPeakBytes: sampledHeapPeakBytes,
        environment: 'Node.js controller-runtime simulation. Heap and latency are not WeChat device measurements.',
      }
    } finally {
      runtime.dispose()
    }
  })
}

const compareIndex = process.argv.indexOf('--compare')
const baselineRoot = compareIndex >= 0 ? path.resolve(process.argv[compareIndex + 1] || '') : ''
if (compareIndex >= 0) assert(baselineRoot, 'Pass a snapshot directory after --compare')

const scenarioIndex = process.argv.indexOf('--scenario')
if (scenarioIndex >= 0) {
  const label = process.argv[scenarioIndex + 1]
  const scenarioRoot = process.argv[scenarioIndex + 2] ? path.resolve(process.argv[scenarioIndex + 2]) : null
  process.stdout.write(JSON.stringify(runScenario(label, scenarioRoot)) + '\n')
} else {
  const runIsolated = (label, snapshotRoot) => {
    const args = [__filename, '--scenario', label]
    if (snapshotRoot) args.push(snapshotRoot)
    const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    assert.equal(child.status, 0, label + ' pressure scenario failed\n' + child.stderr + child.stdout)
    return JSON.parse(child.stdout.trim())
  }
  let results
  let samples = []
  if (baselineRoot) {
    for (let round = 0; round < 3; round += 1) {
      const order = round % 2 ? ['current', 'baseline'] : ['baseline', 'current']
      for (const label of order) {
        const sample = runIsolated(label, label === 'baseline' ? baselineRoot : null)
        samples.push({ round: round + 1, ...sample })
      }
    }
    results = ['baseline', 'current'].map(label => {
      const runs = samples.filter(sample => sample.label === label)
      const aggregate = { label, runs: runs.length }
      for (const key of [
        'setDataCalls', 'setDataPayloadBytes', 'maxSetDataPayloadBytes',
        'latencyMedianMs', 'latencyP95Ms', 'sampledNodeHeapPeakBytes',
      ]) aggregate[key] = percentile(runs.map(run => run[key]), 0.5)
      return aggregate
    })
  } else {
    results = [runIsolated('current', null)]
  }
  console.log(JSON.stringify(baselineRoot ? { summary: results, interleavedSamples: samples } : results, null, 2))

  if (baselineRoot) {
    const outputFile = path.join(root, 'tmp/dmx-quick-batch-performance-results.json')
    fs.mkdirSync(path.dirname(outputFile), { recursive: true })
    fs.writeFileSync(outputFile, JSON.stringify({
      source: 'tests/dmx-quick-batch-performance-regression.cjs',
      snapshotRoot: path.relative(root, baselineRoot),
      summary: results,
      interleavedSamples: samples,
    }, null, 2) + '\n')
    console.log('Saved simulated comparison to ' + path.relative(root, outputFile))
  }
}
