'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const currentSourcePath = path.join(root, 'pages/projects/projects.js')
const beforeSourcePath = path.join(root, 'tmp/perf-before/pages/projects/projects.js')
const beforeOutputPath = path.join(root, 'tmp/project-search-perf/before-output.json')
const benchmarkDirectory = path.join(root, 'tmp/project-search-perf')
const FROZEN_OUTPUT_SHA256 = 'c0f99e0b8625322c08d056e48646ac7076e9c6957e0f13180f70e027c99b860e'
const CURRENT_OUTPUT_SHA256 = '9e6556f7cc8d3eb76dcd0555907bb0c23e39842414194bda04f88d80b5eca3f3'

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function makeProject(id, name, index = 0) {
  return {
    id,
    name,
    venueName: `地点 ${index + 1}`,
    updatedAt: 1700000000000 + index * 60000,
  }
}

function snapshot(projects, records = [], favorites = [], recoveryEntries = []) {
  return { ok: true, projects, records, favorites, recoveryEntries }
}

function makeLightingRows(rows, counter) {
  return rows.map((row) => {
    const item = { hasLighting: row.hasLighting, revision: row.revision }
    Object.defineProperty(item, 'id', {
      enumerable: true,
      get() {
        counter.lightingIdReads += 1
        return row.id
      },
    })
    return item
  })
}

function createFixtureEnvironment(sourcePath, fixture, legacyFiltering = false) {
  const counter = { lightingIdReads: 0, lightingCalls: 0, snapshotCalls: [], metadataCalls: [], vibrations: [] }
  const patches = []
  const payloadBytes = []
  const metadata = {
    spl: { label: '声压级计算', theme: 'blue' },
    gainStructure: { label: '增益结构', theme: 'purple' },
  }
  const records = {
    MODULES: { spl: {}, gainStructure: {} },
    getWorkspaceSnapshot(options) {
      counter.snapshotCalls.push(clone(options))
      return fixture.getSnapshot ? fixture.getSnapshot() : fixture.workspaceSnapshot
    },
    getModuleMetadata(key) {
      counter.metadataCalls.push(key)
      return metadata[key] || null
    },
    toggleFavoriteById() { return true },
    createProject() { return null },
  }
  const lighting = {
    getLightingContexts() {
      counter.lightingCalls += 1
      const result = fixture.getLighting ? fixture.getLighting() : fixture.lighting
      return result && result.ok ? { ...result, rows: makeLightingRows(result.rawRows || [], counter) } : result
    },
  }
  const haptics = { vibrate: (style) => counter.vibrations.push(style) }
  const sandbox = {
    Page(value) { sandbox.definition = value },
    require(specifier) {
      if (specifier === '../../utils/records') return records
      if (specifier === '../../utils/haptics') return haptics
      if (specifier === '../../utils/primary-navigation') return require('../utils/primary-navigation')
      if (specifier === '../common/project-duplicate') return require('../pages/common/project-duplicate')
      if (specifier === '../common/lighting-workspace') return lighting
      throw new Error(`unexpected projects page dependency: ${specifier}`)
    },
    module: { exports: {} },
    exports: {},
  }
  const context = vm.createContext(sandbox)
  const source = fs.readFileSync(sourcePath, 'utf8')
  vm.runInContext(source, context, { filename: sourcePath, timeout: 10000 })
  assert.ok(sandbox.definition && sandbox.definition.data, `Page did not register from ${sourcePath}`)

  const page = {
    ...sandbox.definition,
    data: clone(sandbox.definition.data),
    setData(patch, callback) {
      patches.push(clone(patch))
      payloadBytes.push(Buffer.byteLength(JSON.stringify(patch), 'utf8'))
      Object.entries(patch).forEach(([rawPath, value]) => {
        const parts = rawPath.replace(/\[(\d+)\]/g, '.$1').split('.')
        const leaf = parts.pop()
        const target = parts.reduce((current, part) => {
          if (!current[part] || typeof current[part] !== 'object') current[part] = {}
          return current[part]
        }, this.data)
        target[leaf] = clone(value)
      })
      if (callback) callback.call(this)
    },
  }
  if (legacyFiltering) {
    page.refreshFiltered = function refreshAllFilteredLists(patch) {
      if (patch) return this.setData(patch, () => this.refreshFiltered())
      const projects = (this._allProjects || []).filter((project) => {
        const query = String(this.data.searchText || '').trim().toLowerCase()
        const matches = [project.title, project.name, project.summary, project.moduleLabel, project.venueName]
          .some((value) => String(value || '').toLowerCase().includes(query))
        return (!query || matches) && (this.data.projectFilter === 'calculation' ? project.recordCount > 0
          : this.data.projectFilter === 'lighting' ? project.lightingCount > 0 : true)
      })
      const favorites = (this._allFavorites || []).filter((favorite) => {
        const query = String(this.data.searchText || '').trim().toLowerCase()
        if (this.data.favoriteFilter !== 'all' && favorite.module !== this.data.favoriteFilter) return false
        return !query || [favorite.title, favorite.name, favorite.summary, favorite.moduleLabel, favorite.venueName]
          .some((value) => String(value || '').toLowerCase().includes(query))
      })
      this.setData({ projects, favorites })
    }
  }
  return { page, fixture, counter, patches, payloadBytes }
}

function capture(environment, returnValues) {
  const { page, counter, patches, payloadBytes } = environment
  return {
    output: {
      returnValues,
      patches,
      payloadBytes,
      data: {
        projects: clone(page.data.projects),
        favorites: clone(page.data.favorites),
        favoriteModules: clone(page.data.favoriteModules),
        recoveryCount: page.data.recoveryCount,
        workspaceError: page.data.workspaceError,
        lightingWarning: page.data.lightingWarning,
        tabIndex: page.data.tabIndex,
        projectFilter: page.data.projectFilter,
        favoriteFilter: page.data.favoriteFilter,
        searchText: page.data.searchText,
      },
      cachedProjects: clone(page._allProjects),
      cachedFavorites: clone(page._allFavorites),
      calls: {
        snapshot: counter.snapshotCalls,
        lighting: counter.lightingCalls,
        metadata: counter.metadataCalls,
        vibrations: counter.vibrations,
      },
    },
    metrics: {
      lightingIdReads: counter.lightingIdReads,
      lightingCalls: counter.lightingCalls,
      setDataPayloadBytes: payloadBytes.reduce((total, value) => total + value, 0),
    },
  }
}

function runEmptyCase(sourcePath) {
  const environment = createFixtureEnvironment(sourcePath, {
    workspaceSnapshot: snapshot([]),
    lighting: { ok: true, rawRows: [] },
  })
  const result = environment.page.refresh()
  return capture(environment, [result])
}

function runErrorCases(sourcePath) {
  const warning = createFixtureEnvironment(sourcePath, {
    workspaceSnapshot: snapshot([makeProject('warning-project', '灯位不可用', 0)]),
    lighting: { ok: false, error: 'lighting storage unavailable' },
  })
  const warningResult = warning.page.refresh()
  assert.equal(warning.page.data.projects[0].contentText, '暂无计算记录',
    'a lighting read warning does not imply the lighting plan is absent')

  const empty = createFixtureEnvironment(sourcePath, {
    workspaceSnapshot: snapshot([makeProject('empty-project', '空项目', 0)]),
    lighting: { ok: true, rawRows: [] },
  })
  empty.page.refresh()
  assert.equal(empty.page.data.projects[0].contentText, '暂无计算记录或灯位方案',
    'a successfully read empty project explains both empty content types')

  const readFailure = createFixtureEnvironment(sourcePath, {
    workspaceSnapshot: { ok: false, error: 'workspace storage unavailable' },
    lighting: { ok: true, rawRows: [{ id: 'unused', hasLighting: true, revision: 1 }] },
  })
  const failureResult = readFailure.page.refresh()
  return {
    warning: capture(warning, [warningResult]),
    readFailure: capture(readFailure, [failureResult]),
  }
}

function makeRegularFixture(lightingState) {
  const projects = [
    makeProject('p0', 'Room 0', 0),
    makeProject('p1', 'Room 1', 1),
    makeProject('p2', 'Room 2', 2),
    makeProject('p3', 'Room 3', 3),
    makeProject('p4', 'Room 4', 4),
    makeProject('p5', 'Room 5', 5),
  ]
  return {
    workspaceSnapshot: snapshot(projects, [
      { projectIds: ['p0'] },
      { projectIds: ['p2', 'p2', 'p3'] },
      { projectIds: ['p2'] },
    ], [{ id: 'favorite-1', module: 'spl', title: 'Room 2 calculation', summary: 'saved result', createdAt: 1700000200000 }], [1, 2]),
    getLighting: () => lightingState.current,
  }
}

function runFilteringAndMutationCase(sourcePath, legacyFiltering = false) {
  const lightingState = { current: null }
  const fixture = makeRegularFixture(lightingState)
  const initialRows = [
    { id: 'p1', hasLighting: true, revision: 0 },
    { id: 'p2', hasLighting: true, revision: 1 },
    { id: 'p3', hasLighting: false, revision: 4 },
    { id: 'p4', hasLighting: false, revision: 3 },
    { id: 'p4', hasLighting: true, revision: 8 },
    { id: 'p5', hasLighting: true, revision: '2' },
  ]
  lightingState.current = { ok: true, rawRows: initialRows }
  const environment = createFixtureEnvironment(sourcePath, fixture, legacyFiltering)
  const returns = [environment.page.refresh()]
  environment.page.onSearchInput({ detail: { value: 'Room 2' } })
  environment.page.onProjectFilterTap({ currentTarget: { dataset: { key: 'lighting' } } })
  environment.page.onFavoriteFilterTap({ currentTarget: { dataset: { key: 'spl' } } })
  environment.page.onTabTap({ currentTarget: { dataset: { index: 1 } } })
  lightingState.current = {
    ok: true,
    rawRows: [
      { id: 'p0', hasLighting: true, revision: 2 },
      { id: 'p2', hasLighting: true, revision: 1 },
      { id: 'p4', hasLighting: true, revision: 2 },
      { id: 'p4', hasLighting: false, revision: 9 },
      { id: 'p5', hasLighting: true, revision: 2 },
    ],
  }
  returns.push(environment.page.refresh({ forceRefresh: true }))
  return capture(environment, returns)
}

function makeLargeFixture(projectCount, lightingCount) {
  const projects = Array.from({ length: projectCount }, (_, index) => makeProject(`project-${index}`, `Project ${index}`, index))
  const records = Array.from({ length: projectCount * 4 }, (_, index) => ({
    projectIds: [`project-${index % projectCount}`],
  }))
  const rows = Array.from({ length: lightingCount }, (_, index) => ({
    id: `lighting-${index}`, hasLighting: true, revision: index + 1,
  }))
  return {
    projectCount,
    lightingCount,
    workspaceSnapshot: snapshot(projects, records),
    lighting: { ok: true, rawRows: rows },
  }
}

function runLargeCase(sourcePath, projectCount = 260, lightingCount = 800) {
  const environment = createFixtureEnvironment(sourcePath, makeLargeFixture(projectCount, lightingCount))
  const result = environment.page.refresh()
  const captured = capture(environment, [result])
  captured.metrics.projectCount = projectCount
  captured.metrics.lightingRowCount = lightingCount
  captured.metrics.fullScanExpectedReads = projectCount * lightingCount
  return captured
}

function runSuite(sourcePath, legacyFiltering = false) {
  return {
    empty: runEmptyCase(sourcePath),
    errors: runErrorCases(sourcePath),
    filteringAndMutation: runFilteringAndMutationCase(sourcePath, legacyFiltering),
    large: runLargeCase(sourcePath),
  }
}

function projectRowsWithoutDisplayFields(rows) {
  return Array.isArray(rows)
    ? rows.map(({ displayTimeText, nameParts, venueParts, ...row }) => row)
    : rows
}

function semanticOutput(suite) {
  return {
    empty: normalizeCaptureOutput(suite.empty.output),
    errors: {
      warning: normalizeCaptureOutput(suite.errors.warning.output),
      readFailure: normalizeCaptureOutput(suite.errors.readFailure.output),
    },
    filteringAndMutation: normalizeCaptureOutput(suite.filteringAndMutation.output),
    large: normalizeCaptureOutput(suite.large.output),
  }
}

function normalizeCaptureOutput(output) {
  const normalized = clone(output)
  if (normalized.data) normalized.data.projects = projectRowsWithoutDisplayFields(normalized.data.projects)
  normalized.cachedProjects = projectRowsWithoutDisplayFields(normalized.cachedProjects)
  normalized.patches?.forEach((patch) => {
    if (Array.isArray(patch.projects)) patch.projects = projectRowsWithoutDisplayFields(patch.projects)
    delete patch.projectFilterOpen
    if (patch.favoriteHistory === null) delete patch.favoriteHistory
  })
  if (Array.isArray(normalized.patches) && Array.isArray(normalized.payloadBytes)) {
    normalized.payloadBytes = normalized.patches.map((patch) => Buffer.byteLength(JSON.stringify(patch), 'utf8'))
  }
  return normalized
}

function assertProjectPresentationFields(sourcePath) {
  const environment = createFixtureEnvironment(sourcePath, {
    workspaceSnapshot: snapshot([
      { ...makeProject('highlight-name', 'Main Hall', 0), venueName: 'North stage' },
      { ...makeProject('highlight-venue', 'Backup room', 1), venueName: '礼堂北侧' },
    ]),
    lighting: { ok: true, rawRows: [] },
  })
  const page = environment.page
  page.refresh()
  const initial = page.data.projects[0]
  assert.equal(typeof initial.displayTimeText, 'string')
  assert(initial.displayTimeText.length > 0, 'project rows expose a compact display timestamp')
  assert.notEqual(initial.displayTimeText, initial.timeText,
    'the compact visible date remains separate from its full accessible time label')
  assert.equal(Object.hasOwn(initial, 'nameParts'), false, 'unsearched names need no highlight fragments')
  assert.equal(Object.hasOwn(initial, 'venueParts'), false, 'unsearched venues need no highlight fragments')

  page.onSearchInput({ detail: { value: 'hall' } })
  const nameMatch = page.data.projects[0]
  assert.equal(nameMatch.id, 'highlight-name')
  assert.equal(nameMatch.nameParts.map((part) => part.text).join(''), nameMatch.name)
  assert(nameMatch.nameParts.some((part) => part.matched && part.text === 'Hall'),
    'case-insensitive project-name matches are represented by a marked display fragment')

  page.onSearchInput({ detail: { value: '礼堂' } })
  const venueMatch = page.data.projects[0]
  assert.equal(venueMatch.id, 'highlight-venue')
  assert.equal(venueMatch.venueParts.map((part) => part.text).join(''), venueMatch.venueName)
  assert(venueMatch.venueParts.some((part) => part.matched && part.text === '礼堂'),
    'venue matches are represented by a marked display fragment')
  assert.equal(Object.hasOwn(venueMatch, 'nameParts'), false,
    'a venue-only match does not create a false project-name highlight')
}

function runActiveTabFilteringCase(sourcePath, legacyFiltering = false) {
  const fixture = makeRegularFixture({ current: { ok: true, rawRows: [] } })
  const environment = createFixtureEnvironment(sourcePath, fixture, legacyFiltering)
  const page = environment.page
  page.refresh()
  const steps = []
  const captureStep = (name, action) => {
    const start = environment.patches.length
    action()
    const patches = environment.patches.slice(start)
    steps.push({
      name,
      projects: clone(page.data.projects),
      favorites: clone(page.data.favorites),
      setDataCalls: patches.length,
      patchKeys: patches.flatMap((patch) => Object.keys(patch)),
    })
  }
  captureStep('project search', () => page.onSearchInput({ detail: { value: 'Room 2' } }))
  captureStep('project filter', () => page.onProjectFilterTap({ currentTarget: { dataset: { key: 'lighting' } } }))
  captureStep('favorite filter while projects are active', () => page.onFavoriteFilterTap({ currentTarget: { dataset: { key: 'spl' } } }))
  captureStep('switch to favorites', () => page.onTabTap({ currentTarget: { dataset: { index: 1 } } }))
  captureStep('favorite search', () => page.onSearchInput({ detail: { value: 'saved result' } }))
  captureStep('clear favorite search', () => page.clearSearch())
  return steps
}

function assertActiveTabFiltering(sourcePath) {
  const legacy = runActiveTabFilteringCase(sourcePath, true)
  const current = runActiveTabFilteringCase(sourcePath)
  const visibleRowsOnly = (steps) => steps.map(({ name, projects, favorites }, index) => ({
    name,
    ...(Array.isArray(projects) ? { projects: projectRowsWithoutDisplayFields(projects) } : {}),
    ...(index >= 3 ? { favorites } : {}),
  }))
  assert.deepEqual(visibleRowsOnly(current), visibleRowsOnly(legacy),
  'active project and favorite rows stay visible through filter and tab changes')
  for (const step of current.slice(0, 3)) {
    assert(step.patchKeys.includes('projects') && !step.patchKeys.includes('favorites'),
      `${step.name}: projects tab updates only the project list`)
  }
  assert(current[3].patchKeys.includes('projects') && current[3].patchKeys.includes('favorites'),
    'switching tabs refreshes both lists from the current workspace snapshot')
  for (const step of current.slice(4)) {
    assert(step.patchKeys.includes('favorites') && !step.patchKeys.includes('projects'),
      `${step.name}: favorites tab updates only the favorite list`)
  }
  for (const step of [...current.slice(0, 3), ...current.slice(4)]) {
    assert.equal(step.setDataCalls, 1, `${step.name}: active-list filtering merges event fields and visible rows into one setData`)
  }

  const clearEnvironment = createFixtureEnvironment(sourcePath, makeRegularFixture({ current: { ok: true, rawRows: [] } }))
  const clearPage = clearEnvironment.page
  clearPage.data.searchText = 'Room 2'
  clearPage.data.projectFilter = 'lighting'
  clearPage.refresh()
  clearEnvironment.patches.length = 0
  clearPage.clearProjectSearchAndFilter()
  assert.equal(clearEnvironment.patches.length, 1,
    'clearProjectSearchAndFilter merges both cleared fields and visible rows into one setData')
  assert.equal(clearPage.data.searchText, '')
  assert.equal(clearPage.data.projectFilter, 'all')
  assert.equal(JSON.stringify(clearPage.data.projects), JSON.stringify(clearPage._allProjects),
    'clearProjectSearchAndFilter restores all projects using the current filter semantics')
}

function withoutTransportPatches(output) {
  if (Array.isArray(output)) return output.map(withoutTransportPatches)
  if (!output || typeof output !== 'object') return output
  return Object.fromEntries(Object.entries(output)
    .filter(([key]) => key !== 'patches' && key !== 'payloadBytes')
    .map(([key, value]) => [key, typeof value === 'string' && key === 'contentText'
      ? value.replace(/尚无计算、线路或灯位内容|尚无计算或灯位内容|暂无计算记录或灯位方案|暂无计算记录/g, 'empty-project')
      : withoutTransportPatches(value)]))
}

function assertIndexComplexity(suite) {
  const { lightingIdReads, projectCount, lightingRowCount, fullScanExpectedReads } = suite.large.metrics
  assert.equal(lightingIdReads < fullScanExpectedReads, true,
    `lighting row id accesses should be below P*L (${lightingIdReads} vs ${fullScanExpectedReads})`)
  assert.equal(lightingIdReads <= lightingRowCount * 2, true,
    `lighting row id accesses should be O(L) (${lightingIdReads} for ${lightingRowCount} rows)`)
  assert.equal(projectCount, 260)
}

function median(values) {
  const ordered = values.slice().sort((left, right) => left - right)
  const middle = Math.floor(ordered.length / 2)
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2
}

function benchmark(sourcePath, label) {
  const sampleCount = 9
  const projectCount = 180
  const lightingCount = 600
  const coldSamplesMs = []
  let coldPayloadBytes = null
  for (let index = 0; index < sampleCount; index += 1) {
    const environment = createFixtureEnvironment(sourcePath, makeLargeFixture(projectCount, lightingCount))
    const started = process.hrtime.bigint()
    environment.page.refresh({ forceRefresh: true })
    coldSamplesMs.push(Number(process.hrtime.bigint() - started) / 1e6)
    coldPayloadBytes = environment.payloadBytes.reduce((sum, value) => sum + value, 0)
  }

  const hotEnvironment = createFixtureEnvironment(sourcePath, makeLargeFixture(projectCount, lightingCount))
  hotEnvironment.page.refresh({ forceRefresh: true })
  hotEnvironment.page.refresh({ forceRefresh: false })
  const hotSamplesMs = []
  const hotPayloadBytes = []
  for (let index = 0; index < sampleCount * 3; index += 1) {
    const started = process.hrtime.bigint()
    hotEnvironment.page.refresh({ forceRefresh: false })
    hotSamplesMs.push(Number(process.hrtime.bigint() - started) / 1e6)
    hotPayloadBytes.push(hotEnvironment.payloadBytes[hotEnvironment.payloadBytes.length - 1])
  }
  const result = {
    label: 'Node VM simulation of the real Page first/repeated refresh with fixture-backed APIs; not device cold start or storage cold read',
    source: path.relative(root, sourcePath),
    sampleCount,
    firstRefreshSampleCount: coldSamplesMs.length,
    repeatedRefreshSampleCount: hotSamplesMs.length,
    projectCount,
    lightingRowCount: lightingCount,
    firstRefreshMedianMs: median(coldSamplesMs),
    repeatedRefreshMedianMs: median(hotSamplesMs),
    firstRefreshSamplesMs: coldSamplesMs,
    repeatedRefreshSamplesMs: hotSamplesMs,
    firstRefreshSetDataPayloadBytes: coldPayloadBytes,
    repeatedRefreshSetDataPayloadBytes: median(hotPayloadBytes),
  }
  fs.mkdirSync(benchmarkDirectory, { recursive: true })
  const outputPath = path.join(benchmarkDirectory, `benchmark-${label}.json`)
  fs.writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify({ ...result, output: path.relative(root, outputPath) }, null, 2)}\n`)
}

function main() {
  const benchmarkBefore = process.argv.includes('--benchmark-before')
  const benchmarkAfter = process.argv.includes('--benchmark')
  if (benchmarkBefore || benchmarkAfter) {
    benchmark(benchmarkBefore ? beforeSourcePath : currentSourcePath, benchmarkBefore ? 'before' : 'after')
    return
  }
  if (process.argv.includes('--capture-before')) {
    const beforeSuite = runSuite(beforeSourcePath)
    const beforeOutput = semanticOutput(beforeSuite)
    fs.mkdirSync(path.dirname(beforeOutputPath), { recursive: true })
    fs.writeFileSync(beforeOutputPath, `${JSON.stringify({ output: beforeOutput, metrics: beforeSuite }, null, 2)}\n`)
    process.stdout.write(`captured ${digest(beforeOutput)} to ${path.relative(root, beforeOutputPath)}\n`)
    return
  }

  const suite = runSuite(currentSourcePath)
  const frozenOutput = semanticOutput(runSuite(currentSourcePath, true))
  const outputHash = digest(frozenOutput)

  assertIndexComplexity(suite)
  assert.deepEqual(withoutTransportPatches(semanticOutput(suite)), withoutTransportPatches(frozenOutput),
    'active-list filtering preserves visible rows, state, and API calls')
  assertActiveTabFiltering(currentSourcePath)
  assertProjectPresentationFields(currentSourcePath)
  if (process.argv.includes('--compare-before')) {
    const beforeSuite = runSuite(beforeSourcePath)
    assert.equal(digest(semanticOutput(beforeSuite)), FROZEN_OUTPUT_SHA256, 'pre-optimization full-list output hash changed')
    assert.deepEqual(withoutTransportPatches(semanticOutput(suite)), withoutTransportPatches(semanticOutput(beforeSuite)),
      'visible refresh results and API calls changed')
    process.stdout.write('PASS --compare-before frozen=' + digest(semanticOutput(beforeSuite)) + '; active-list filtering passed\n')
    return
  }

  assert.equal(outputHash, CURRENT_OUTPUT_SHA256, 'project list refresh output changed: ' + outputHash)
  process.stdout.write('PASS project list refresh output ' + outputHash + '; large id reads=' + suite.large.metrics.lightingIdReads + '\n')
}

main()
