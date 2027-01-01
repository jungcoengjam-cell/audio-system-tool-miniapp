'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createRequire } = require('node:module')

const root = path.resolve(__dirname, '..')
const beforeRoot = path.join(root, 'tmp/architecture-continuation-2026-10-25/before')
const phase2BeforeRoot = path.join(root, 'tmp/architecture-continuation-2026-10-25/phase2-migration/before')
const storageRecoveryBeforePath = path.join(root, 'tmp/storage-recovery-2026-11-03/before/utils/record-storage.js')
const currentRecordsPath = path.join(root, 'utils/records.js')
const currentRecordsRequire = createRequire(currentRecordsPath)
const intentionalRecoveryExports = new Set([
  'permanentlyDeleteRecoveryEntry',
  'processRecoveryRetention',
  'RECOVERY_RETENTION_MS',
])
const keys = {
  schema: 'audioTool.storageSchemaVersion',
  writeJournal: 'audioTool.recordWriteJournal.v1',
  projects: 'audioTool.projects.v1',
  records: 'audioTool.records.v1',
  favorites: 'audioTool.favorites.v1',
  recovery: 'audioTool.recovery.v1',
  backups: 'audioTool.storageMigrationBackups.v1',
  journal: 'audioTool.storageMigrationJournal.v1',
  wiringRetirement: 'audioTool.projectWiringRetirement.v1',
}
const businessKeys = [keys.projects, keys.records, keys.favorites, keys.recovery]
const project = { id: 'project-one', name: '项目一', createdAt: 100, updatedAt: 200 }
const record = {
  id: 'record-one', module: 'spl', title: '声压估算', summary: '摘要',
  preferences: { distanceText: '8' }, resultText: '保存结果', signature: 'spl-signature',
  favorite: false, archived: false, projectIds: [project.id], createdAt: 110, updatedAt: 210,
}
const initialCurrent = {
  [keys.schema]: 4,
  [keys.projects]: [project],
  [keys.records]: [record],
  [keys.favorites]: [],
  [keys.recovery]: [],
}
const initialLegacy = {
  [keys.schema]: 3,
  [keys.projects]: [{ ...project, id: 'legacy-project', name: '旧项目' }],
  [keys.records]: [{ ...record, id: 'legacy-record', projectIds: ['legacy-project'], favorite: true }],
}
const FIXED_NOW = Date.UTC(2026, 9, 25, 12)

function copy(value) {
  if (value === undefined) return { $type: 'undefined' }
  return JSON.parse(JSON.stringify(value))
}

function isTraceArray(value) {
  return Array.isArray(value) && value.length > 0
    && value.every((item) => item && typeof item === 'object'
      && typeof item.operation === 'string' && typeof item.key === 'string')
}

function isStorageSnapshot(value) {
  return Array.isArray(value) && value.length > 0
    && value.every((item) => Array.isArray(item) && item.length === 2 && typeof item[0] === 'string')
}

function comparableTrace(trace) {
  const ignored = new Set()
  trace.forEach((event, index) => {
    if (event.key === keys.wiringRetirement) {
      assert.equal(event.operation, 'get', 'A pre-completed retirement marker must only be read')
      assert.equal(event.ok, true)
      assert.equal(event.value, 1)
      const schemaRead = trace[index - 1]
      const journalRead = trace[index - 2]
      assert.equal(journalRead?.operation, 'get')
      assert.equal(journalRead?.key, keys.writeJournal)
      assert.equal(journalRead?.ok, true)
      assert.equal(journalRead?.value?.$type, 'undefined')
      assert.equal(schemaRead?.operation, 'get')
      assert.equal(schemaRead?.key, keys.schema)
      assert.equal(schemaRead?.ok, true)
      assert.equal(schemaRead?.value, 4)
      ignored.add(index - 2)
      ignored.add(index - 1)
      ignored.add(index)
      return
    }
    if (event.operation !== 'set' || event.key !== keys.writeJournal) return
    let start = -1
    for (let previous = index - 1; previous >= 0; previous -= 1) {
      if (trace[previous].operation === 'get' && trace[previous].key === keys.writeJournal) {
        start = previous
        break
      }
    }
    assert(start >= 0, 'WAL write must follow its explicit pending-journal read')
    assert.equal(trace[start].ok, true, 'WAL gate read must succeed')
    assert.equal(trace[start].value?.$type, 'undefined', 'WAL must be absent before a new transaction starts')
    const journal = event.value
    assert.equal(journal.version, 1)
    assert.equal(journal.schemaVersion, 4)
    assert.equal(new Set(journal.entries.map((entry) => entry.key)).size, journal.entries.length)
    assert(journal.entries.every((entry) => businessKeys.includes(entry.key)))
    const expectedReads = [keys.schema, ...journal.entries.map((entry) => entry.key)]
    const actualReads = trace.slice(start + 1, index)
    assert.equal(actualReads.length, expectedReads.length, 'WAL preflight must read only the schema and touched raw keys')
    actualReads.forEach((read, readIndex) => {
      assert.equal(read.operation, 'get')
      assert.equal(read.ok, true)
      assert.equal(read.key, expectedReads[readIndex])
      if (readIndex === 0) assert.equal(read.value, 4)
      else {
        const entry = journal.entries[readIndex - 1]
        const value = read.value?.$type === 'undefined' ? undefined : read.value
        assert.equal(entry.present, value !== undefined)
        if (entry.present) assert.deepEqual(value, entry.value)
      }
    })
    for (let internal = start; internal <= index; internal += 1) ignored.add(internal)
  })
  return trace.filter((event, index) => !ignored.has(index) && event.key !== keys.writeJournal)
}

function withoutTraceArrays(value) {
  if (Array.isArray(value)) {
    if (isTraceArray(value)) return undefined
    if (isStorageSnapshot(value)) return value.filter(([key]) => key !== keys.writeJournal)
      .map((entry) => [entry[0], withoutTraceArrays(entry[1])])
    return value.map(withoutTraceArrays)
  }
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !['trace', 'firstTrace', 'secondTrace'].includes(key))
    .map(([key, item]) => [key, withoutTraceArrays(item)]))
}

function withoutJournalIO(value) {
  if (Array.isArray(value)) {
    if (isTraceArray(value)) return comparableTrace(value)
    if (isStorageSnapshot(value)) return value.filter(([key]) => key !== keys.writeJournal)
      .map((entry) => [entry[0], withoutJournalIO(entry[1])])
    return value.map(withoutJournalIO)
  }
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withoutJournalIO(item)]))
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function historicalApiExports(api, version) {
  const exports = Object.keys(api).filter((key) => !intentionalRecoveryExports.has(key))
  if (version === 'current') {
    assert.equal(typeof api.getProjectWiring, 'undefined', 'Retired wiring API must be absent')
    assert.equal(typeof api.saveProjectWiring, 'undefined', 'Retired wiring API must be absent')
    assert.equal(typeof api.retireProjectWiringData, 'function', 'Project wiring data cleanup API must be present')
    exports.splice(exports.indexOf('retireProjectWiringData'), 1)
    exports.push('getProjectWiring', 'saveProjectWiring')
  }
  return exports.sort()
}

function storageSnapshot(storage) {
  return [...storage.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => [key, copy(value)])
}

function createPlatform(initial, failureRules = [], { removeAvailable = true } = {}) {
  const storage = new Map(Object.entries(clone(initial)))
  const trace = []
  const attempts = new Map()
  let failures = [...failureRules]
  let parseInRecordsRealm = null
  const shouldFail = (operation, key) => {
    const identity = `${operation}:${key}`
    const attempt = (attempts.get(identity) || 0) + 1
    attempts.set(identity, attempt)
    return failures.some((rule) => rule.operation === operation && rule.key === key && rule.attempt === attempt)
  }
  const wx = {
    getStorageSync(key) {
      assert.equal(this, wx, 'wx.getStorageSync must keep the platform receiver')
      const failed = shouldFail('get', key)
      const value = storage.has(key) ? storage.get(key)
        : key === keys.wiringRetirement ? 1 : undefined
      trace.push({ operation: 'get', key, ok: !failed, value: copy(value) })
      if (failed) throw new Error(`injected read failure: ${key}`)
      return value === undefined ? undefined
        : parseInRecordsRealm ? parseInRecordsRealm(JSON.stringify(value)) : clone(value)
    },
    setStorageSync(key, value) {
      assert.equal(this, wx, 'wx.setStorageSync must keep the platform receiver')
      const failed = shouldFail('set', key)
      trace.push({ operation: 'set', key, ok: !failed, value: copy(value) })
      if (failed) throw new Error(`injected write failure: ${key}`)
      storage.set(key, clone(value))
    },
  }
  if (removeAvailable) {
    wx.removeStorageSync = function removeStorageSync(key) {
      assert.equal(this, wx, 'wx.removeStorageSync must keep the platform receiver')
      const failed = shouldFail('remove', key)
      trace.push({ operation: 'remove', key, ok: !failed })
      if (failed) throw new Error(`injected remove failure: ${key}`)
      storage.delete(key)
    }
  }
  return {
    wx,
    storage,
    trace,
    failWith: (nextRules) => { failures = [...nextRules] },
    bindRealm: (context) => { parseInRecordsRealm = vm.runInContext('JSON.parse', context) },
    snapshot: () => storageSnapshot(storage),
  }
}

function createRecordsRealm(version, wx, platform) {
  const context = vm.createContext({ wx })
  vm.runInContext(`Date.now = () => ${FIXED_NOW}; Math.random = () => 0.125;`, context)
  platform.bindRealm(context)
  const sourcePath = version === 'before'
    ? path.join(beforeRoot, 'utils/records.js')
    : version === 'phase2-before' ? path.join(phase2BeforeRoot, 'records.js') : currentRecordsPath
  const source = fs.readFileSync(sourcePath, 'utf8')
  let cachedApi = null
  let cachedMigration = null

  function requireMigrationInRealm() {
    if (cachedMigration) return cachedMigration
    const migrationPath = path.join(root, 'utils/record-migration.js')
    const migrationSource = fs.readFileSync(migrationPath, 'utf8')
    const migrationModule = { exports: {} }
    const wrapper = new vm.Script(
      `(function (require, module, exports, __filename, __dirname) {\n${migrationSource}\n})`,
      { filename: migrationPath },
    ).runInContext(context)
    wrapper((request) => currentRecordsRequire(request), migrationModule, migrationModule.exports,
      migrationPath, path.dirname(migrationPath))
    cachedMigration = migrationModule.exports
    return cachedMigration
  }

  function requireRecords() {
    if (cachedApi) return cachedApi
    const module = { exports: {} }
    const loadDependency = (request) => {
      if (version === 'current' && request === './record-migration') return requireMigrationInRealm()
      return version === 'phase2-before' && request === './record-storage'
        ? require(storageRecoveryBeforePath)
        : currentRecordsRequire(request)
    }
    const wrapper = new vm.Script(
      `(function (require, module, exports, __filename, __dirname) {\n${source}\n})`,
      { filename: sourcePath },
    ).runInContext(context)
    wrapper(loadDependency, module, module.exports, sourcePath, path.dirname(sourcePath))
    cachedApi = module.exports
    return cachedApi
  }

  return {
    context,
    requireRecords,
    clearRecordsCache() { cachedApi = null },
    replaceWx(nextWx) { context.wx = nextWx },
  }
}

function runScenario(version, initial, execute, failureRules = [], platformOptions = {}) {
  const platform = createPlatform(initial, failureRules, platformOptions)
  const previousWx = global.wx
  global.wx = platform.wx
  const realm = createRecordsRealm(version, platform.wx, platform)
  try {
    const api = realm.requireRecords()
    const outcome = execute({ api, platform, realm })
    return {
      // The frozen comparison covers the pre-existing API; recovery retention is tested separately.
      exports: historicalApiExports(api, version),
      outcome: withoutJournalIO(copy(outcome)),
      trace: comparableTrace(platform.trace),
      storage: withoutJournalIO(platform.snapshot()),
    }
  } finally {
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
}

function runMigrationSuccess(version) {
  return runScenario(version, initialLegacy, ({ api }) => {
    const migrated = api.getWorkspaceSnapshot({ forceRefresh: true })
    const stable = api.getWorkspaceSnapshot({ forceRefresh: true })
    const created = api.createProject('新项目')
    const afterWrite = api.getWorkspaceSnapshot({ forceRefresh: true })
    return { migrated, stable, created, afterWrite }
  })
}

function runMigrationRetry(version) {
  return runScenario(version, initialLegacy, ({ api, platform }) => {
    const blocked = api.getWorkspaceSnapshot({ forceRefresh: true })
    const afterFailure = platform.snapshot()
    platform.failWith([])
    const retried = api.getWorkspaceSnapshot({ forceRefresh: true })
    const secondRead = api.getWorkspaceSnapshot({ forceRefresh: true })
    return { blocked, afterFailure, retried, secondRead }
  }, [{ operation: 'set', key: keys.backups, attempt: 1 }])
}

function runRemoveFallback(version) {
  return runScenario(version, initialLegacy, ({ api }) => (
    api.getWorkspaceSnapshot({ forceRefresh: true })
  ), [], { removeAvailable: false })
}

function runAtomicFailures(version) {
  const cases = [
    ['write-1-recovery', [{ operation: 'set', key: keys.recovery, attempt: 1 }]],
    ['write-2-records', [{ operation: 'set', key: keys.records, attempt: 1 }]],
    ['write-3-projects', [{ operation: 'set', key: keys.projects, attempt: 1 }]],
    ['rollback-records-fails', [
      { operation: 'set', key: keys.projects, attempt: 1 },
      { operation: 'set', key: keys.records, attempt: 2 },
    ]],
  ]
  return Object.fromEntries(cases.map(([name, failureRules]) => [name, runScenario(
    version,
    initialCurrent,
    ({ api }) => api.removeRecordFromProject(record.id, project.id),
    failureRules,
  )]))
}

function runFutureSchema(version) {
  return runScenario(version, { ...initialCurrent, [keys.schema]: 99 }, ({ api }) => ({
    snapshot: api.getWorkspaceSnapshot({ forceRefresh: true }),
    createProject: api.createProject('不可写入'),
  }))
}

function runReadFailureAndRetry(version) {
  return runScenario(version, initialCurrent, ({ api, platform }) => {
    const blockedMutation = api.createProject('读取失败时不可写')
    const storageAfterBlockedMutation = platform.snapshot()
    platform.failWith([])
    const recoveredSnapshot = api.getWorkspaceSnapshot({ forceRefresh: true })
    const retryMutation = api.createProject('读取恢复后可写')
    return { blockedMutation, storageAfterBlockedMutation, recoveredSnapshot, retryMutation }
  }, [{ operation: 'get', key: keys.records, attempt: 1 }])
}

function runCacheRefresh(version) {
  return runScenario(version, initialCurrent, ({ api, platform }) => {
    const first = api.getProjects()
    const externalProject = { ...project, id: 'external-project', name: '外部项目', updatedAt: 300 }
    platform.storage.set(keys.projects, [externalProject])
    const cached = api.getProjects()
    const refreshed = api.getWorkspaceSnapshot({ forceRefresh: true })
    return { first, cached, refreshed }
  })
}

function runInstanceIsolationAndDynamicWx(version) {
  const firstPlatform = createPlatform(initialCurrent)
  const secondProject = { ...project, id: 'second-project', name: '第二平台项目', updatedAt: 300 }
  const secondPlatform = createPlatform({
    ...initialCurrent,
    [keys.projects]: [secondProject],
  })
  const previousWx = global.wx
  global.wx = firstPlatform.wx
  const realm = createRecordsRealm(version, firstPlatform.wx, firstPlatform)
  try {
    const firstApi = realm.requireRecords()
    const repeatedRequire = realm.requireRecords()
    const firstRead = firstApi.getProjects()
    global.wx = secondPlatform.wx
    realm.replaceWx(secondPlatform.wx)
    secondPlatform.bindRealm(realm.context)
    const cachedFirstRead = firstApi.getProjects()
    realm.clearRecordsCache()
    const secondApi = realm.requireRecords()
    const secondInstanceRead = secondApi.getProjects()
    const dynamicWxRead = firstApi.getWorkspaceSnapshot({ forceRefresh: true })
    return withoutJournalIO({
      sameBeforeClear: repeatedRequire === firstApi,
      isolatedAfterClear: secondApi !== firstApi,
      exports: historicalApiExports(firstApi, version),
      firstRead: copy(firstRead),
      cachedFirstRead: copy(cachedFirstRead),
      secondInstanceRead: copy(secondInstanceRead),
      dynamicWxRead: copy(dynamicWxRead),
      firstTrace: clone(firstPlatform.trace),
      secondTrace: clone(secondPlatform.trace),
      firstStorage: firstPlatform.snapshot(),
      secondStorage: secondPlatform.snapshot(),
    })
  } finally {
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
}

function runRecoveryRetry(version) {
  return runScenario(version, initialCurrent, ({ api, platform }) => {
    const removed = api.removeRecordFromProject(record.id, project.id)
    const entries = api.getRecoveryEntries()
    assert.ok(entries.length, `unlink should create a recovery entry (removed=${removed})`)
    const entry = entries[0]
    platform.failWith([{ operation: 'set', key: keys.projects, attempt: 2 }])
    const blockedRestore = api.restoreRecoveryEntry(entry.id)
    const afterFailure = platform.snapshot()
    platform.failWith([])
    const restored = api.restoreRecoveryEntry(entry.id)
    return { removed, entry, blockedRestore, afterFailure, restored }
  })
}

function runSuite(version) {
  return {
    migrationSuccess: runMigrationSuccess(version),
    migrationRetry: runMigrationRetry(version),
    removeFallback: runRemoveFallback(version),
    atomicFailures: runAtomicFailures(version),
    futureSchema: runFutureSchema(version),
    readFailureAndRetry: runReadFailureAndRetry(version),
    cacheRefresh: runCacheRefresh(version),
    instanceIsolationAndDynamicWx: runInstanceIsolationAndDynamicWx(version),
    recoveryRetry: runRecoveryRetry(version),
  }
}

function runPhase2Suite(version) {
  const rawWriteAndRollbackFailure = runScenario(version, initialLegacy, ({ api, platform }) => {
    const migrated = api.getWorkspaceSnapshot({ forceRefresh: true })
    const backup = api.getStorageMigrationBackups().backups[0]
    platform.failWith([
      { operation: 'set', key: keys.projects, attempt: 2 },
      { operation: 'set', key: keys.schema, attempt: 3 },
    ])
    const restored = api.restoreStorageMigrationBackup(backup.id)
    return { migrated, backupId: backup.id, restored }
  })
  const journalCleanupFailure = runScenario(version, initialLegacy, ({ api, platform }) => {
    const migrated = api.getWorkspaceSnapshot({ forceRefresh: true })
    const backup = api.getStorageMigrationBackups().backups[0]
    platform.failWith([{ operation: 'remove', key: keys.journal, attempt: 2 }])
    const restored = api.restoreStorageMigrationBackup(backup.id)
    return { migrated, backupId: backup.id, restored }
  })
  return { rawWriteAndRollbackFailure, journalCleanupFailure }
}

function assertPhase2OutcomeContract(currentPhase2, phase2Before) {
  for (const name of Object.keys(currentPhase2)) {
    assert.deepEqual(currentPhase2[name].exports, phase2Before[name].exports,
      `${name}: the existing exported API remains unchanged`)
    assert.deepEqual(currentPhase2[name].outcome, phase2Before[name].outcome,
      `${name}: migration and restore results remain unchanged`)
  }
}

function assertPhase2FailureKeepsCurrent(currentPhase2) {
  for (const [name, scenario] of Object.entries(currentPhase2)) {
    assert.equal(scenario.outcome.restored, false, `${name}: injected failure must abort restore`)
    const storage = new Map(scenario.storage)
    assert.equal(storage.get(keys.schema), 4, `${name}: current schema remains usable`)
    const currentProjects = storage.get(keys.projects)
    assert.equal(currentProjects[0].id, 'legacy-project', `${name}: current project remains present`)
    assert.equal(storage.get(keys.records)[0].id, 'legacy-record', `${name}: current record remains present`)
    const backups = storage.get(keys.backups).entries
    const rollbackPoints = backups.filter((entry) => entry.migration === 'restore-rollback-v1')
    assert.equal(rollbackPoints.length, 0, `${name}: successful transaction rollback restores the prior backup list`)
    assert.equal(backups.length, 1, `${name}: the prior backup list is restored without the failed restore's rollback point`)
    assert.ok(backups.some((entry) => entry.id === scenario.outcome.backupId),
      `${name}: selected migration backup remains available for retry`)
  }
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function digestSuite(suite) {
  return Object.fromEntries(Object.entries(suite).map(([name, value]) => [name, digest(value)]))
}

function assertFrozenBehavior(currentSuite, beforeSuite) {
  const transactionFailureScenarios = new Set(['atomicFailures', 'recoveryRetry'])
  for (const [name, currentValue] of Object.entries(currentSuite)) {
    const beforeValue = beforeSuite[name]
    if (transactionFailureScenarios.has(name)) {
      assert.deepEqual(withoutTraceArrays(currentValue), withoutTraceArrays(beforeValue),
        `${name}: exported API outcomes and final business storage must match the frozen contract`)
    } else {
      assert.deepEqual(currentValue, beforeValue,
        `${name}: API, business storage, and non-journal IO trace must match the frozen contract`)
    }
  }
}

function assertFrozenDigests(currentSuite) {
  const transactionFailureScenarios = new Set(['atomicFailures', 'recoveryRetry'])
  const actual = digestSuite(currentSuite)
  for (const name of Object.keys(expectedDigests)) {
    if (transactionFailureScenarios.has(name)) continue
    assert.equal(actual[name], expectedDigests[name], `${name}: frozen API and IO digest`)
  }
}

function selectedDigests(suite, names) {
  return Object.fromEntries(names.map((name) => [name, digest(suite[name])]))
}

function transactionFailureBehaviorDigests(suite) {
  return Object.fromEntries(['atomicFailures', 'recoveryRetry'].map((name) => (
    [name, digest(withoutTraceArrays(suite[name]))]
  )))
}

const expectedDigests = {
  migrationSuccess: '69387f3ebaa898dfccdaee873aaf55f5b5402eac4967c61d7fcc94d5308a3ee3',
  migrationRetry: '02d24ce3bd1b56ef0df8910ae78bd6cb4d752b90971a85167939a22eea63a543',
  removeFallback: 'fad96216fcf8f27cd143fde9e9ab36e1c9236a1e81f631f3fb40f73fa0b724a5',
  atomicFailures: '7b3a2a6b7ed9ab36be772a792db354088f2598147165c5ebf41b53a6b832a4c3',
  futureSchema: '7c7bbe83d5f3be8f289c23ef15f0bbaa5b8197cf90b48bc2a96d76467cacd4fc',
  readFailureAndRetry: '91bfa543347f610e10586dcb1e5a840f326a7c19b3972f8af342d2cf5668208f',
  cacheRefresh: '8fbe1c0335b87305afa42dfa18b9a98c711e50d533924d51aef94bfc65932e0d',
  instanceIsolationAndDynamicWx: '4f8061f03a4a1af9137cf4b076ed78296249b8e858445900de2ec3b96cb4297d',
  // Restore now re-reads RECOVERY_KEY before writing so stale cached rows cannot be dropped.
  recoveryRetry: 'efb5b8a61137270dd07f5787c7def033b25519975acb77f3eea83fec492a15d1',
}
const expectedPhase2Digests = {
  rawWriteAndRollbackFailure: '184d8b3806a03b53589ad3755ae51de4e737a7a0149ba4da1faa126f545823cb',
  journalCleanupFailure: '4c1ffa997778a0363a77dff14b998d7cef48be1bd4327374a8538f606d08b08a',
}
// Derived from the independently loaded pre-journal records source; kept inline so default release checks need no tmp baseline.
const expectedTransactionFailureBehaviorDigests = {
  atomicFailures: '7f19629513787aea6c0f167dc3bf9b0cf5e451ae9e748a066dd25ccfb05d3c90',
  recoveryRetry: 'c6a425d045be66b7e9b28b1f52b391809439502b5b7f9f8261f22a9f25da8246',
}

const current = runSuite('current')
const currentPhase2 = runPhase2Suite('current')
if (process.argv.includes('--capture-before')) {
  const before = runSuite('before')
  assertFrozenBehavior(current, before)
  console.log(JSON.stringify({
    unaffectedDigests: selectedDigests(before, Object.keys(expectedDigests)
      .filter((name) => !['atomicFailures', 'recoveryRetry'].includes(name))),
    transactionFailureBehaviorDigests: transactionFailureBehaviorDigests(before),
  }, null, 2))
} else if (process.argv.includes('--capture-phase2')) {
  const phase2Before = runPhase2Suite('phase2-before')
  assertPhase2OutcomeContract(currentPhase2, phase2Before)
  console.log(JSON.stringify({ currentDigests: digestSuite(currentPhase2), beforeDigests: digestSuite(phase2Before) }, null, 2))
} else if (process.argv.includes('--compare-before')) {
  const before = runSuite('before')
  const phase2Before = runPhase2Suite('phase2-before')
  assertFrozenBehavior(current, before)
  assertFrozenDigests(current)
  assertPhase2OutcomeContract(currentPhase2, phase2Before)
  assertPhase2FailureKeepsCurrent(currentPhase2)
  assert.deepEqual(digestSuite(currentPhase2), expectedPhase2Digests)
  console.log('Record storage regression passed (frozen API/data contract, unaffected IO traces, and migration behavior).')
} else {
  assertFrozenDigests(current)
  assert.deepEqual(transactionFailureBehaviorDigests(current), expectedTransactionFailureBehaviorDigests,
    'transaction failure API outcomes and final business storage must match the independent old-source contract')
  assertPhase2FailureKeepsCurrent(currentPhase2)
  assert.deepEqual(digestSuite(currentPhase2), expectedPhase2Digests,
    'migration failure and rollback traces must match phase2 frozen behavior')
  console.log('Record storage regression passed (frozen API/data contract, unaffected IO traces, and migration behavior).')
}
