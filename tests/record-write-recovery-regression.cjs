'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const vm = require('node:vm')
const { createRecordStorage } = require('../utils/record-storage')

const keys = {
  schema: 'audioTool.storageSchemaVersion',
  journal: 'audioTool.recordWriteJournal.v1',
  records: 'audioTool.records.v1',
  projects: 'audioTool.projects.v1',
  favorites: 'audioTool.favorites.v1',
  recovery: 'audioTool.recovery.v1',
  active: 'audioTool.activeProject.v1',
}
const businessKeys = [keys.records, keys.projects, keys.favorites, keys.recovery]
const oldData = {
  [keys.records]: [{ id: 'record-old', projectIds: ['project-old'], rawField: 'keep' }],
  [keys.projects]: [{ id: 'project-old', name: '旧项目', rawField: 'keep' }],
  [keys.favorites]: [{ id: 'favorite-old', rawField: 'keep' }],
  [keys.recovery]: [{ id: 'recovery-old', rawField: 'keep' }],
}
const nextData = {
  [keys.records]: [{ id: 'record-new' }],
  [keys.projects]: [{ id: 'project-new', name: '新项目' }],
  [keys.favorites]: [{ id: 'favorite-new' }],
  [keys.recovery]: [{ id: 'recovery-new' }],
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function makeInitial(overrides = {}) {
  return { [keys.schema]: 4, ...clone(oldData), ...clone(overrides) }
}

function writesFor(next = nextData) {
  return [keys.recovery, keys.records, keys.projects, keys.favorites].map((key) => ({
    key,
    value: clone(next[key]),
    // The journal must capture raw storage, not this possibly normalized hint.
    previousValue: [{ id: 'intentionally-wrong-hint' }],
  }))
}

function snapshotEntries(before = oldData) {
  return businessKeys.map((key) => Object.prototype.hasOwnProperty.call(before, key)
    ? { key, present: true, value: clone(before[key]) }
    : { key, present: false })
}

function makeJournal(entries = snapshotEntries(), transactionId = 'seeded-transaction') {
  return { version: 1, schemaVersion: 4, transactionId, entries: clone(entries) }
}

function createPlatform(initial, failureRules = [], { removeAvailable = true, crossRealmReads = false } = {}) {
  const storage = new Map(Object.entries(clone(initial)))
  const trace = []
  const attempts = new Map()
  const crossRealmParse = crossRealmReads ? vm.runInContext('JSON.parse', vm.createContext({})) : null
  let rules = [...failureRules]

  function matchingRule(operation, key) {
    const identity = `${operation}:${key}`
    const attempt = (attempts.get(identity) || 0) + 1
    attempts.set(identity, attempt)
    return rules.find((rule) => rule.operation === operation && rule.key === key && rule.attempt === attempt)
  }

  const wx = {
    getStorageSync(key) {
      assert.equal(this, wx)
      const rule = matchingRule('get', key)
      if (rule && !rule.after) {
        trace.push({ operation: 'get', key, outcome: 'throw-before' })
        throw new Error(`injected get failure: ${key}`)
      }
      const value = storage.get(key)
      trace.push({ operation: 'get', key, outcome: rule ? 'throw-after' : 'ok' })
      if (rule) throw new Error(`injected get failure after read: ${key}`)
      return value === undefined ? undefined
        : crossRealmParse ? crossRealmParse(JSON.stringify(value)) : clone(value)
    },
    setStorageSync(key, value) {
      assert.equal(this, wx)
      const rule = matchingRule('set', key)
      if (rule?.replaceValue !== undefined) storage.set(key, clone(rule.replaceValue))
      if (rule && !rule.after) {
        trace.push({ operation: 'set', key, outcome: 'throw-before' })
        throw new Error(`injected set failure: ${key}`)
      }
      storage.set(key, clone(value))
      trace.push({ operation: 'set', key, outcome: rule ? 'throw-after' : 'ok' })
      if (rule) throw new Error(`injected set failure after write: ${key}`)
    },
  }
  if (removeAvailable) {
    wx.removeStorageSync = function removeStorageSync(key) {
      assert.equal(this, wx)
      const rule = matchingRule('remove', key)
      if (rule?.replaceValue !== undefined) storage.set(key, clone(rule.replaceValue))
      if (rule && !rule.after) {
        trace.push({ operation: 'remove', key, outcome: 'throw-before' })
        throw new Error(`injected remove failure: ${key}`)
      }
      storage.delete(key)
      trace.push({ operation: 'remove', key, outcome: rule ? 'throw-after' : 'ok' })
      if (rule) throw new Error(`injected remove failure after delete: ${key}`)
    }
  }

  return {
    wx,
    storage,
    trace,
    setFailures(nextRules) { rules = [...nextRules] },
    snapshot() { return Object.fromEntries([...storage.entries()].map(([key, value]) => [key, clone(value)])) },
  }
}

function createStorage(platform, onRecoveryInvalidate = () => {}) {
  return createRecordStorage({
    getWx: () => platform.wx,
    getMigrationError: () => '',
    storageSchemaKey: keys.schema,
    storageSchemaVersion: 4,
    atomicStorageKeys: businessKeys,
    onRecoveryInvalidate,
  })
}

function assertBusinessData(storage, expected) {
  for (const key of businessKeys) {
    if (Object.prototype.hasOwnProperty.call(expected, key)) assert.deepEqual(storage.get(key), expected[key], key)
    else assert.equal(storage.has(key) && storage.get(key) !== undefined
      && storage.get(key) !== null && storage.get(key) !== '', false, `${key} should be absent`)
  }
}

function createRecordsApi(platform) {
  const recordsPath = path.resolve(__dirname, '../utils/records.js')
  delete require.cache[recordsPath]
  global.wx = platform.wx
  return { api: require(recordsPath), recordsPath }
}

const results = []
function check(name, run) {
  try {
    run()
    results.push({ name, status: 'PASS' })
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.stack })
  }
}

check('WAL is written before business keys and removed only after commit', () => {
  const platform = createPlatform(makeInitial())
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), true)
  assertBusinessData(platform.storage, nextData)
  assert.equal(platform.storage.has(keys.journal), false)
  const journalWrite = platform.trace.findIndex((item) => item.operation === 'set' && item.key === keys.journal)
  const firstBusinessWrite = platform.trace.findIndex((item) => item.operation === 'set' && businessKeys.includes(item.key))
  const journalDelete = platform.trace.findIndex((item) => item.operation === 'remove' && item.key === keys.journal)
  assert(journalWrite >= 0 && firstBusinessWrite > journalWrite && journalDelete > firstBusinessWrite)
})

check('business write that lands then throws restores the exact raw snapshot including the failed key', () => {
  const platform = createPlatform(makeInitial(), [{ operation: 'set', key: keys.records, attempt: 1, after: true }])
  const storage = createStorage(platform)
  storage.readValueResult(keys.records, [])
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
  assert.equal(storage.storageValueCache.has(keys.records), false)
})

check('each business write position and each rollback position is recoverable', () => {
  const writes = writesFor()
  for (const write of writes) {
    const platform = createPlatform(makeInitial(), [{ operation: 'set', key: write.key, attempt: 1 }])
    const storage = createStorage(platform)
    assert.equal(storage.writeValuesAtomically(writes), false, `failed write ${write.key}`)
    assertBusinessData(platform.storage, oldData)
    assert.equal(platform.storage.has(keys.journal), false, `journal after ${write.key}`)
  }

  for (const rollbackKey of businessKeys) {
    const platform = createPlatform(makeInitial(), [
      { operation: 'remove', key: keys.journal, attempt: 1 },
      { operation: 'set', key: rollbackKey, attempt: 2 },
    ])
    const firstStorage = createStorage(platform)
    assert.equal(firstStorage.writeValuesAtomically(writes), false, `failed rollback ${rollbackKey}`)
    assert.equal(platform.storage.has(keys.journal), true, `pending journal after ${rollbackKey}`)
    platform.setFailures([])
    const restartedStorage = createStorage(platform)
    assert.equal(restartedStorage.readValueResult(keys.records, []).ok, true, `restart recovery ${rollbackKey}`)
    assertBusinessData(platform.storage, oldData)
    assert.equal(platform.storage.has(keys.journal), false, `cleared journal after ${rollbackKey}`)
  }
})

check('journal delete that throws before removal restores all keys and reports failure', () => {
  const platform = createPlatform(makeInitial(), [{ operation: 'remove', key: keys.journal, attempt: 1 }])
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('journal delete that throws after removal is confirmed as a committed save', () => {
  const platform = createPlatform(makeInitial(), [{ operation: 'remove', key: keys.journal, attempt: 1, after: true }])
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), true)
  assertBusinessData(platform.storage, nextData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('initial journal write that lands then throws never touches business keys', () => {
  const platform = createPlatform(makeInitial(), [{ operation: 'set', key: keys.journal, attempt: 1, after: true }])
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
  assert.equal(platform.trace.some((item) => item.operation === 'set' && businessKeys.includes(item.key)), false)
})

check('journal write failure before persistence leaves business values untouched', () => {
  const platform = createPlatform(makeInitial(), [{ operation: 'set', key: keys.journal, attempt: 1 }])
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
  assert.equal(platform.trace.some((item) => item.operation === 'set' && businessKeys.includes(item.key)), false)
})

check('raw non-array data is rejected even when a healthy array is cached', () => {
  const platform = createPlatform(makeInitial())
  const storage = createStorage(platform)
  assert.equal(storage.readValueResult(keys.records, []).ok, true)
  platform.storage.set(keys.records, true)
  platform.trace.length = 0
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assert.equal(platform.trace.some((item) => item.operation === 'set' || item.operation === 'remove'), false)
  assert.equal(platform.storage.has(keys.journal), false)
  assert.equal(platform.storage.get(keys.records), true)
})

check('cold restart restores partial writes and removes keys that were originally absent', () => {
  const before = {
    [keys.records]: [{ id: 'raw-record', nested: { keep: true } }],
    [keys.projects]: [{ id: 'raw-project', name: '原始项目' }],
    [keys.favorites]: [],
  }
  const initial = {
    [keys.schema]: 4,
    [keys.records]: [{ id: 'partial-record' }],
    [keys.projects]: [{ id: 'partial-project', name: '临时项目' }],
    [keys.favorites]: [{ id: 'partial-favorite' }],
    [keys.recovery]: [{ id: 'partial-recovery' }],
    [keys.journal]: makeJournal(snapshotEntries(before), 'cold-restart'),
  }
  const platform = createPlatform(initial)
  const coldStorage = createStorage(platform)
  const result = coldStorage.readValueResult(keys.records, [])
  assert.deepEqual(result, { ok: true, value: before[keys.records] })
  assertBusinessData(platform.storage, before)
  assert.equal(platform.storage.has(keys.journal), false)
  assert.deepEqual(coldStorage.readValueResult(keys.records, []), result)
})

check('valid cross-realm journal data is accepted', () => {
  const platform = createPlatform(makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'cross-realm'),
  }), [], { crossRealmReads: true })
  const storage = createStorage(platform)
  const result = storage.readValueResult(keys.records, [])
  assert.equal(result.ok, true)
  assert.deepEqual(clone(result.value), oldData[keys.records])
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('failed recovery blocks reads and writes, retries, and is idempotent', () => {
  const initial = makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.projects]: [{ id: 'partial-project', name: '临时项目' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'retry-recovery'),
  })
  const platform = createPlatform(initial, [
    { operation: 'set', key: keys.records, attempt: 1 },
    { operation: 'set', key: keys.records, attempt: 2 },
  ])
  const storage = createStorage(platform)
  assert.equal(storage.readValueResult(keys.records, []).ok, false)
  assert.equal(storage.writeValue(keys.projects, [{ id: 'must-not-write' }]), false)
  assert.notDeepEqual(platform.storage.get(keys.projects), [{ id: 'must-not-write' }])
  assert.equal(platform.storage.has(keys.journal), true)
  platform.setFailures([])
  assert.deepEqual(storage.readValueResult(keys.records, []), { ok: true, value: oldData[keys.records] })
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('rollback failure leaves the undo log for cold-start recovery', () => {
  const platform = createPlatform(makeInitial(), [
    { operation: 'set', key: keys.records, attempt: 1 },
    { operation: 'set', key: keys.recovery, attempt: 2 },
  ])
  const firstStorage = createStorage(platform)
  assert.equal(firstStorage.writeValuesAtomically(writesFor()), false)
  assert.equal(platform.storage.has(keys.journal), true)
  assert.deepEqual(platform.storage.get(keys.recovery), nextData[keys.recovery])

  platform.setFailures([])
  const restartedStorage = createStorage(platform)
  assert.deepEqual(restartedStorage.readValueResult(keys.records, []), {
    ok: true,
    value: oldData[keys.records],
  })
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('recovery write that lands then throws is verified and completes safely', () => {
  const initial = makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'restore-lands'),
  })
  const platform = createPlatform(initial, [{ operation: 'set', key: keys.records, attempt: 1, after: true }])
  const storage = createStorage(platform)
  assert.deepEqual(storage.readValueResult(keys.records, []), { ok: true, value: oldData[keys.records] })
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('journal cleanup failure after recovery leaves a retryable journal', () => {
  const initial = makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'cleanup-retry'),
  })
  const platform = createPlatform(initial, [{ operation: 'remove', key: keys.journal, attempt: 1 }])
  const storage = createStorage(platform)
  assert.equal(storage.readValueResult(keys.records, []).ok, false)
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), true)
  platform.setFailures([])
  assert.deepEqual(storage.readValueResult(keys.records, []), { ok: true, value: oldData[keys.records] })
  assert.equal(platform.storage.has(keys.journal), false)
})

check('recovery cleanup that deletes then throws is confirmed by raw readback', () => {
  const initial = makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'cleanup-after-delete'),
  })
  const platform = createPlatform(initial, [{ operation: 'remove', key: keys.journal, attempt: 1, after: true }])
  const storage = createStorage(platform)
  assert.deepEqual(storage.readValueResult(keys.records, []), { ok: true, value: oldData[keys.records] })
  assertBusinessData(platform.storage, oldData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('every pre-commit checkpoint recovers on cold start', () => {
  const writes = writesFor()
  for (let completed = 0; completed <= writes.length; completed += 1) {
    const partial = clone(oldData)
    for (const write of writes.slice(0, completed)) partial[write.key] = clone(write.value)
    const platform = createPlatform(makeInitial({
      ...partial,
      [keys.journal]: makeJournal(snapshotEntries(oldData), `checkpoint-${completed}`),
    }))
    const coldStorage = createStorage(platform)
    assert.equal(coldStorage.readValueResult(keys.records, []).ok, true, `checkpoint ${completed}`)
    assertBusinessData(platform.storage, oldData)
    assert.equal(platform.storage.has(keys.journal), false)
  }
})

check('a failed journal read blocks and retries recovery', () => {
  const platform = createPlatform(makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: makeJournal(snapshotEntries(), 'journal-read-retry'),
  }), [{ operation: 'get', key: keys.journal, attempt: 1 }])
  const storage = createStorage(platform)
  assert.equal(storage.readValueResult(keys.records, []).ok, false)
  assert.equal(platform.storage.has(keys.journal), true)
  assert.deepEqual(platform.storage.get(keys.records), [{ id: 'partial-record' }])
  platform.setFailures([])
  assert.deepEqual(storage.readValueResult(keys.records, []), { ok: true, value: oldData[keys.records] })
  assertBusinessData(platform.storage, oldData)
})

check('removeStorageSync fallback clears the journal and restores an absent key', () => {
  const before = { ...clone(oldData) }
  delete before[keys.recovery]
  const platform = createPlatform(makeInitial({
    [keys.recovery]: [{ id: 'partial-recovery' }],
    [keys.journal]: makeJournal(snapshotEntries(before), 'remove-fallback'),
  }), [], { removeAvailable: false })
  const storage = createStorage(platform)
  assert.equal(storage.readValueResult(keys.records, []).ok, true)
  assertBusinessData(platform.storage, before)
  assert.equal(storage.readRawStorageValue(keys.journal).present, false)
})

check('invalid logs and duplicate or illegal keys block without being overwritten', () => {
  const malformed = [
    { version: 2, transactionId: 'future-journal', entries: snapshotEntries() },
    { version: 1, schemaVersion: 3, transactionId: 'old-schema-journal', entries: snapshotEntries() },
    { version: 1, schemaVersion: 4, transactionId: 'illegal-key', entries: [{ key: keys.schema, present: true, value: 4 }] },
    { version: 1, schemaVersion: 4, transactionId: 'duplicate-key', entries: [
      { key: keys.records, present: true, value: clone(oldData[keys.records]) },
      { key: keys.records, present: true, value: clone(oldData[keys.records]) },
    ] },
    { version: 1, schemaVersion: 4, transactionId: 'bad-shape', entries: [{ key: keys.records, present: true }] },
    { version: 1, schemaVersion: 4, transactionId: 'non-array', entries: [
      { key: keys.records, present: true, value: true },
    ] },
    { version: 1, schemaVersion: 4, transactionId: 'empty-string', entries: [
      { key: keys.records, present: true, value: '' },
    ] },
  ]
  for (const journal of malformed) {
    const initial = makeInitial({ [keys.records]: [{ id: 'partial-record' }], [keys.journal]: journal })
    const platform = createPlatform(initial)
    const storage = createStorage(platform)
    const before = platform.snapshot()
    assert.equal(storage.readValueResult(keys.records, []).ok, false)
    assert.deepEqual(platform.snapshot(), before)
    assert.equal(platform.trace.some((item) => item.operation === 'remove' || item.operation === 'set'), false)
  }
})

check('future schema and schema read failure never restore an old snapshot', () => {
  const journal = makeJournal(snapshotEntries(), 'future-schema')
  const future = createPlatform(makeInitial({
    [keys.schema]: 5,
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: journal,
  }))
  const futureStorage = createStorage(future)
  const futureBefore = future.snapshot()
  assert.equal(futureStorage.readValueResult(keys.records, []).ok, false)
  assert.deepEqual(future.snapshot(), futureBefore)

  const readFailure = createPlatform(makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.journal]: journal,
  }), [{ operation: 'get', key: keys.schema, attempt: 1 }])
  const failedStorage = createStorage(readFailure)
  const readFailureBefore = readFailure.snapshot()
  assert.equal(failedStorage.readValueResult(keys.records, []).ok, false)
  assert.deepEqual(readFailure.snapshot(), readFailureBefore)
})

check('journal identity mismatch or failed readback preserves the current scene', () => {
  const replacement = makeJournal(snapshotEntries(), 'other-transaction')
  const mismatch = createPlatform(makeInitial(), [{
    operation: 'remove', key: keys.journal, attempt: 1, replaceValue: replacement,
  }])
  const mismatchStorage = createStorage(mismatch)
  assert.equal(mismatchStorage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(mismatch.storage, nextData)
  assert.deepEqual(mismatch.storage.get(keys.journal), replacement)

  const readbackFailure = createPlatform(makeInitial(), [
    { operation: 'remove', key: keys.journal, attempt: 1 },
    { operation: 'get', key: keys.journal, attempt: 2 },
  ])
  const readbackStorage = createStorage(readbackFailure)
  assert.equal(readbackStorage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(readbackFailure.storage, nextData)
  assert.equal(readbackFailure.storage.has(keys.journal), true)
})

check('deleted journal with failed raw readback stays ambiguous and does not trigger rollback', () => {
  const platform = createPlatform(makeInitial(), [
    { operation: 'remove', key: keys.journal, attempt: 1, after: true },
    { operation: 'get', key: keys.journal, attempt: 2 },
  ])
  const storage = createStorage(platform)
  assert.equal(storage.writeValuesAtomically(writesFor()), false)
  assertBusinessData(platform.storage, nextData)
  assert.equal(platform.storage.has(keys.journal), false)
})

check('migration backup restoration cannot bypass a pending write journal', () => {
  const migrationKeys = [keys.schema, keys.projects, keys.records, keys.favorites, keys.recovery, keys.active]
  const restoreTargetData = {
    [keys.projects]: [{ id: 'project-old', name: '旧项目', createdAt: 10, updatedAt: 11, rawField: 'keep' }],
    [keys.records]: [{ id: 'record-old', module: 'spl', projectIds: ['project-old'], preferences: { distanceText: '8' },
      resultText: '旧结果', rawField: 'keep' }],
    [keys.favorites]: [{ id: 'favorite-old', module: 'spl', projectIds: [], originProjectIds: ['project-old'],
      preferences: { distanceText: '4' }, resultText: '收藏结果', rawField: 'keep' }],
    [keys.recovery]: [{ id: 'recovery-old', kind: 'record', targetId: 'record-old', deletedAt: 20,
      snapshot: { id: 'recovered-record', module: 'spl', projectIds: ['project-old'], preferences: { distanceText: '6' },
        resultText: '回收站结果', rawField: 'keep' } }],
  }
  const backupValues = { [keys.schema]: 4, [keys.active]: 'project-old', ...restoreTargetData }
  const backupStorage = Object.fromEntries(migrationKeys.map((key) => (
    Object.prototype.hasOwnProperty.call(backupValues, key)
      ? [key, { present: true, value: clone(backupValues[key]) }]
      : [key, { present: false }]
  )))
  const backup = {
    id: 'migration-backup-one',
    version: 1,
    migration: 'independent-favorites-v1',
    schemaVersionBefore: 4,
    createdAt: 100,
    storage: backupStorage,
  }
  const initial = makeInitial({
    [keys.records]: [{ id: 'partial-record' }],
    [keys.projects]: [{ id: 'partial-project', name: '临时项目' }],
    'audioTool.storageMigrationBackups.v1': { version: 1, entries: [backup] },
    [keys.journal]: makeJournal(snapshotEntries(), 'backup-restore-gate'),
  })
  const platform = createPlatform(initial, [{ operation: 'set', key: keys.records, attempt: 1 }])
  const previousWx = global.wx
  const loaded = createRecordsApi(platform)
  try {
    const beforeBackup = clone(platform.storage.get('audioTool.storageMigrationBackups.v1'))
    assert.equal(loaded.api.restoreStorageMigrationBackup(backup.id), false)
    assert.deepEqual(platform.storage.get('audioTool.storageMigrationBackups.v1'), beforeBackup)
    assert.equal(platform.storage.has(keys.journal), true)
    assert.equal(platform.storage.get(keys.records)[0].id, 'partial-record')

    platform.setFailures([])
    assert.equal(loaded.api.restoreStorageMigrationBackup(backup.id), true)
    assertBusinessData(platform.storage, restoreTargetData)
    assert.equal(platform.storage.get(keys.records)[0].rawField, 'keep')
    assert.equal(platform.storage.get(keys.projects)[0].rawField, 'keep')
    assert.equal(platform.storage.get(keys.favorites)[0].rawField, 'keep')
    assert.equal(platform.storage.get(keys.recovery)[0].snapshot.rawField, 'keep')
    assert.equal(platform.storage.has(keys.journal), false)
  } finally {
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('project and active-project reads recover before accessing cached state', () => {
  const project = { id: 'project-old', name: '原始项目', createdAt: 100, updatedAt: 100 }
  const otherProject = { id: 'project-new', name: '临时项目', createdAt: 200, updatedAt: 200 }
  const platform = createPlatform({
    [keys.schema]: 4,
    [keys.projects]: [project],
    [keys.records]: [],
    [keys.favorites]: [],
    [keys.recovery]: [],
    [keys.active]: project.id,
  })
  const previousWx = global.wx
  const loaded = createRecordsApi(platform)
  try {
    assert.equal(loaded.api.getProjects()[0].id, project.id)
    platform.storage.set(keys.projects, [otherProject])
    platform.storage.set(keys.journal, makeJournal([
      { key: keys.projects, present: true, value: [project] },
    ], 'wiring-read'))
    assert.equal(loaded.api.getProjects()[0].id, project.id)

    platform.storage.set(keys.projects, [otherProject])
    platform.storage.set(keys.journal, makeJournal([
      { key: keys.projects, present: true, value: [project] },
    ], 'active-read'))
    assert.equal(loaded.api.getActiveProject().id, project.id)
    assert.equal(platform.storage.has(keys.journal), false)
  } finally {
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('shared record link recovery restores only the selected project and keeps permanent deletion local', () => {
  const platform = createPlatform({
    [keys.schema]: 4,
    [keys.projects]: [],
    [keys.records]: [],
    [keys.favorites]: [],
    [keys.recovery]: [],
  })
  const previousWx = global.wx
  const loaded = createRecordsApi(platform)
  try {
    const a = loaded.api.createProject('Project A')
    const b = loaded.api.createProject('Project B')
    const payload = { module: 'limiter', preferences: { amount: 100 }, resultText: '100 result' }
    const saved = loaded.api.addRecordToProject(payload, a.id, { name: 'A config', note: 'A note' })
    loaded.api.addRecordToProject(payload, b.id, { name: 'B config', note: 'B note' })

    assert.equal(loaded.api.removeRecordFromProject(saved.id, a.id), true)
    assert.deepEqual(platform.storage.get(keys.recovery)[0].snapshot.projectIds, [a.id])
    assert.deepEqual(Object.keys(platform.storage.get(keys.recovery)[0].snapshot.projectMetadata), [a.id])
    assert.equal(loaded.api.removeRecordFromProject(saved.id, b.id), true)
    const entries = loaded.api.getRecoveryEntries()
    const entryA = entries.find((entry) => entry.projectId === a.id)
    const entryB = entries.find((entry) => entry.projectId === b.id)

    assert.equal(loaded.api.restoreRecoveryEntry(entryA.id), true)
    assert.deepEqual(loaded.api.getRecordById(saved.id).projectIds, [a.id])
    assert.equal(loaded.api.getProjectRecords(b.id).some((record) => record.id === saved.id), false)
    assert.equal(loaded.api.getProjectRecordView(loaded.api.getRecordById(saved.id), a.id).title, 'A config')
    assert.equal(loaded.api.permanentlyDeleteRecoveryEntry(entryB.id), true)
    assert.equal(loaded.api.getProjectRecords(b.id).some((record) => record.id === saved.id), false)
  } finally {
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('shared record link recovery works in either order and keeps later edits in the other project', () => {
  const platform = createPlatform({
    [keys.schema]: 4,
    [keys.projects]: [],
    [keys.records]: [],
    [keys.favorites]: [],
    [keys.recovery]: [],
  })
  const previousWx = global.wx
  const loaded = createRecordsApi(platform)
  try {
    const a = loaded.api.createProject('Project A')
    const b = loaded.api.createProject('Project B')
    const payload = { module: 'limiter', preferences: { amount: 100 }, resultText: '100 result' }
    const saved = loaded.api.addRecordToProject(payload, a.id, { name: 'A config', note: 'A note' })
    loaded.api.addRecordToProject(payload, b.id, { name: 'B config', note: 'B note' })
    assert.equal(loaded.api.removeRecordFromProject(saved.id, a.id), true)
    assert.equal(loaded.api.removeRecordFromProject(saved.id, b.id), true)
    const entries = loaded.api.getRecoveryEntries()
    const entryA = entries.find((entry) => entry.projectId === a.id)
    const entryB = entries.find((entry) => entry.projectId === b.id)

    assert.equal(loaded.api.restoreRecoveryEntry(entryB.id), true)
    assert.deepEqual(loaded.api.getRecordById(saved.id).projectIds, [b.id])
    assert.equal(loaded.api.restoreRecoveryEntry(entryA.id), true)
    const restored = loaded.api.getRecordById(saved.id)
    assert.equal(loaded.api.getRecords().length, 1)
    assert.equal(restored.id, saved.id)
    assert.deepEqual(new Set(restored.projectIds), new Set([a.id, b.id]))
    assert.equal(loaded.api.getProjectRecordView(restored, a.id).title, 'A config')
    assert.equal(loaded.api.getProjectRecordView(restored, b.id).title, 'B config')

    assert.equal(loaded.api.removeRecordFromProject(saved.id, a.id), true)
    const currentEntry = loaded.api.getRecoveryEntries().find((entry) => entry.projectId === a.id)
    const bEdit = { module: 'limiter', preferences: { amount: 150 }, resultText: '150 result' }
    assert.equal(loaded.api.saveRecord(bEdit, { projectId: b.id, recordId: saved.id }).id, saved.id)
    assert.equal(loaded.api.restoreRecoveryEntry(currentEntry.id), true)
    const aRecord = loaded.api.getProjectRecords(a.id)[0]
    const bRecord = loaded.api.getProjectRecords(b.id)[0]
    assert.notEqual(aRecord.id, bRecord.id)
    assert.equal(aRecord.preferences.amount, 100)
    assert.equal(aRecord.resultText, '100 result')
    assert.equal(loaded.api.getProjectRecordView(aRecord, a.id).title, 'A config')
    assert.equal(bRecord.preferences.amount, 150)
    assert.equal(bRecord.resultText, '150 result')
    assert.equal(loaded.api.getProjectRecordView(bRecord, b.id).title, 'B config')
  } finally {
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('re-removing a project link refreshes its snapshot and 30-day retention timestamp', () => {
  const platform = createPlatform({
    [keys.schema]: 4,
    [keys.projects]: [],
    [keys.records]: [],
    [keys.favorites]: [],
    [keys.recovery]: [],
  })
  const previousWx = global.wx
  const previousNow = Date.now
  const loaded = createRecordsApi(platform)
  const today = Date.UTC(2026, 11, 31)
  let now = today - 31 * 24 * 60 * 60 * 1000
  Date.now = () => now
  try {
    const a = loaded.api.createProject('Project A')
    const b = loaded.api.createProject('Project B')
    const payload = { module: 'limiter', preferences: { amount: 100 }, resultText: '100 result' }
    const saved = loaded.api.addRecordToProject(payload, a.id, { name: 'A1', note: 'old note' })
    loaded.api.addRecordToProject(payload, b.id, { name: 'B config', note: 'B note' })
    assert.equal(loaded.api.removeRecordFromProject(saved.id, a.id), true)
    const firstEntry = loaded.api.getRecoveryEntries().find((entry) => entry.projectId === a.id)

    now = today
    assert.ok(loaded.api.addRecordToProject(payload, a.id, { name: 'A2', note: 'new note' }))
    assert.equal(loaded.api.removeRecordFromProject(saved.id, a.id), true)
    const refreshedEntry = loaded.api.getRecoveryEntries().find((entry) => entry.projectId === a.id)
    assert.equal(refreshedEntry.id, firstEntry.id)
    assert.equal(refreshedEntry.deletedAt, today)
    assert.equal(refreshedEntry.snapshot.projectMetadata[a.id].name, 'A2')
    assert.equal(refreshedEntry.snapshot.projectMetadata[a.id].note, 'new note')
    assert.deepEqual(refreshedEntry.snapshot.projectIds, [a.id])
    assert.equal(loaded.api.processRecoveryRetention(today).removedCount, 0)
    assert.equal(loaded.api.restoreRecoveryEntry(refreshedEntry.id), true)
    const restoredView = loaded.api.getProjectRecordView(loaded.api.getRecordById(saved.id), a.id)
    assert.equal(restoredView.title, 'A2')
    assert.equal(restoredView.projectNote, 'new note')
  } finally {
    Date.now = previousNow
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('project link restore with an old multi-project snapshot creates only the target link', () => {
  const a = { id: 'project-a', name: 'Project A', createdAt: 10, updatedAt: 10 }
  const b = { id: 'project-b', name: 'Project B', createdAt: 10, updatedAt: 10 }
  const legacyEntry = {
    id: 'recovery-link-a',
    kind: 'record-project-link',
    targetId: 'record-shared:project-a',
    projectId: 'project-a',
    deletedAt: 20,
    snapshot: {
      id: 'record-shared', module: 'limiter', preferences: { amount: 100 }, resultText: '100 result',
      projectIds: ['project-a', 'project-b'],
      projectMetadata: { 'project-a': { name: 'A config', note: 'A note' }, 'project-b': { name: 'B config' } },
    },
  }
  const platform = createPlatform({
    [keys.schema]: 4,
    [keys.projects]: [a, b],
    [keys.records]: [],
    [keys.favorites]: [],
    [keys.recovery]: [legacyEntry],
  })
  const previousWx = global.wx
  const loaded = createRecordsApi(platform)
  try {
    assert.equal(loaded.api.restoreRecoveryEntry(legacyEntry.id), true)
    const restored = loaded.api.getRecordById('record-shared')
    assert.deepEqual(restored.projectIds, ['project-a'])
    assert.deepEqual(Object.keys(restored.projectMetadata), ['project-a'])
    assert.deepEqual(restored.preferences, { amount: 100 })
    assert.equal(restored.resultText, '100 result')
  } finally {
    delete require.cache[loaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

check('failed project-link removal and restoration leave records and recovery entries unchanged', () => {
  const project = { id: 'project-a', name: 'Project A', createdAt: 10, updatedAt: 10 }
  const record = {
    id: 'record-a', module: 'limiter', preferences: { amount: 100 }, resultText: '100 result',
    signature: '["limiter",{"amount":100}]', projectIds: ['project-a'],
    projectMetadata: { 'project-a': { name: 'A config', note: 'A note', savedAt: 10 } },
    createdAt: 10, updatedAt: 10,
  }
  const removePlatform = createPlatform({
    [keys.schema]: 4, [keys.projects]: [project], [keys.records]: [record], [keys.favorites]: [], [keys.recovery]: [],
  }, [{ operation: 'set', key: keys.recovery, attempt: 1 }])
  const previousWx = global.wx
  const removeLoaded = createRecordsApi(removePlatform)
  try {
    assert.equal(removeLoaded.api.removeRecordFromProject(record.id, project.id), false)
    assert.deepEqual(removePlatform.storage.get(keys.records), [record])
    assert.deepEqual(removePlatform.storage.get(keys.recovery), [])
  } finally {
    delete require.cache[removeLoaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }

  const recoveryEntry = {
    id: 'recovery-a', kind: 'record-project-link', targetId: 'record-a:project-a', projectId: 'project-a',
    deletedAt: 20, snapshot: record,
  }
  const restorePlatform = createPlatform({
    [keys.schema]: 4, [keys.projects]: [project], [keys.records]: [], [keys.favorites]: [],
    [keys.recovery]: [recoveryEntry],
  }, [{ operation: 'set', key: keys.records, attempt: 1 }])
  const restoreLoaded = createRecordsApi(restorePlatform)
  try {
    assert.equal(restoreLoaded.api.restoreRecoveryEntry(recoveryEntry.id), false)
    assert.deepEqual(restorePlatform.storage.get(keys.records), [])
    assert.deepEqual(restorePlatform.storage.get(keys.recovery), [recoveryEntry])
  } finally {
    delete require.cache[restoreLoaded.recordsPath]
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
})

console.log(JSON.stringify({ results }, null, 2))
if (results.some((item) => item.status !== 'PASS')) process.exitCode = 1
