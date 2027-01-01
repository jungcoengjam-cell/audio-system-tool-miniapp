'use strict'

const assert = require('node:assert/strict')
const Module = require('node:module')
const recordsPath = require.resolve('../utils/records')
const appPath = require.resolve('../app')

const KEYS = {
  schema: 'audioTool.storageSchemaVersion',
  journal: 'audioTool.recordWriteJournal.v1',
  migrationJournal: 'audioTool.storageMigrationJournal.v1',
  backups: 'audioTool.storageMigrationBackups.v1',
  projects: 'audioTool.projects.v1',
  records: 'audioTool.records.v1',
  favorites: 'audioTool.favorites.v1',
  recovery: 'audioTool.recovery.v1',
  active: 'audioTool.activeProject.v1',
  view: 'audioTool.projectWiring.view.v1',
  visibility: 'audioTool.toolVisibility.v1',
  retired: 'audioTool.projectWiringRetirement.v1',
  lighting: 'audioTool.dmxLightingWorkspace.v2',
}

const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
const schedule = (code = 'A001') => ({
  version: 1,
  revision: 2,
  nextNumber: 2,
  devices: [{ id: 'device-one', type: 'mixer', name: '调音台' }],
  lines: [{ id: `wire-${code}`, code, fromPort: 'OUT', toPort: 'IN' }],
})
const project = (id = 'project-one', name = '保留项目') => ({
  id, name, createdAt: 10, updatedAt: 20, notes: '保留项目字段', wiringSchedule: schedule(),
})
const recoveryProject = (id = 'project-recovery') => ({
  id: `recovery-${id}`, kind: 'project', targetId: id, deletedAt: 30,
  snapshot: { ...project(id, '回收站项目'), customField: 'keep' },
})
const baseStorage = (overrides = {}) => ({
  [KEYS.schema]: 4,
  [KEYS.projects]: [project()],
  [KEYS.records]: [{ id: 'record-one', module: 'audioWiring', projectIds: ['project-one'], preferences: { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' }, resultText: 'result' }],
  [KEYS.favorites]: [{ id: 'favorite-one', module: 'audioWiring', originProjectIds: ['project-one'], preferences: { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' }, resultText: 'favorite' }],
  [KEYS.recovery]: [recoveryProject(), {
    id: 'record-recovery', kind: 'record', targetId: 'record-one', deletedAt: 31,
    snapshot: { id: 'record-one', module: 'limiter', preferences: { wiring: 'keep' }, wiringSchedule: { preserve: true } },
  }],
  [KEYS.view]: { version: 1, projectId: 'project-one', tab: 'lines' },
  [KEYS.visibility]: { version: 1, hiddenToolIds: ['projectWiring', 'dmxAddress', 'projectWiring'], other: 'keep' },
  [KEYS.lighting]: { projectId: 'project-one', fixtures: [{ wiring: 'keep' }] },
  ...overrides,
})

function createPlatform(initial = {}, options = {}) {
  const storage = new Map(Object.entries(clone(initial)))
  const trace = []
  const failedReads = new Set(options.failedReads || [])
  const failedWrites = new Set(options.failedWrites || [])
  const failedRemoves = new Set(options.failedRemoves || [])
  const wx = {
    getStorageSync(key) {
      trace.push({ operation: 'get', key })
      if (failedReads.has(key)) throw new Error(`read failed: ${key}`)
      return clone(storage.get(key))
    },
    setStorageSync(key, value) {
      trace.push({ operation: 'set', key })
      if (failedWrites.has(key)) throw new Error(`write failed: ${key}`)
      storage.set(key, clone(value))
    },
    removeStorageSync(key) {
      trace.push({ operation: 'remove', key })
      if (failedRemoves.has(key)) throw new Error(`remove failed: ${key}`)
      storage.delete(key)
    },
  }
  return { storage, trace, failedReads, failedWrites, failedRemoves, wx }
}

function loadRecords(platform) {
  global.wx = platform.wx
  delete require.cache[recordsPath]
  return require(recordsPath)
}

function migrationBackup(id = 'backup-one', data = {}) {
  return {
    id, version: 1, migration: 'independent-favorites-v1', schemaVersionBefore: 3, createdAt: 40,
    storage: {
      [KEYS.schema]: { present: true, value: 3 },
      [KEYS.projects]: { present: true, value: [project('project-backup', '迁移备份项目')] },
      [KEYS.records]: { present: true, value: [{ id: 'record-backup', module: 'audioWiring', preferences: { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' }, resultText: 'keep' }] },
      [KEYS.favorites]: { present: true, value: [{ id: 'favorite-backup', module: 'audioWiring', preferences: { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' }, resultText: 'keep' }] },
      [KEYS.recovery]: { present: true, value: [recoveryProject('project-backup-recovery')] },
      [KEYS.active]: { present: false },
      ...data,
    },
  }
}

function validV4Backup(id = 'backup-v4') {
  const backup = migrationBackup(id)
  backup.schemaVersionBefore = 4
  backup.storage[KEYS.schema] = { present: true, value: 4 }
  backup.storage[KEYS.projects] = { present: true, value: [project('project-backup', '迁移备份项目')] }
  backup.storage[KEYS.records] = { present: true, value: [{
    id: 'record-backup', module: 'spl', projectIds: ['project-backup'],
    preferences: { distanceText: '8' }, resultText: 'keep',
  }] }
  backup.storage[KEYS.favorites] = { present: true, value: [{
    id: 'favorite-backup', module: 'spl', originProjectIds: ['project-backup'], projectIds: [],
    preferences: { distanceText: '4' }, resultText: 'favorite',
  }] }
  backup.storage[KEYS.recovery] = { present: true, value: [recoveryProject('project-backup-recovery')] }
  backup.storage[KEYS.active] = { present: true, value: 'project-backup' }
  return backup
}

function emptyMigrationBackup(id = 'empty-backup') {
  return {
    id, version: 1, migration: 'independent-favorites-v1', schemaVersionBefore: 1, createdAt: 35,
    storage: {
      [KEYS.schema]: { present: false },
      [KEYS.projects]: { present: true, value: [] },
      [KEYS.records]: { present: true, value: [] },
      [KEYS.favorites]: { present: true, value: [] },
      [KEYS.recovery]: { present: true, value: [] },
      [KEYS.active]: { present: true, value: 'missing-project' },
    },
  }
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

check('empty startup does not create a project, migrate storage, or write empty collections', () => {
  const platform = createPlatform({})
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.deepEqual([...platform.storage.keys()], [KEYS.retired])
  assert.equal(platform.storage.has(KEYS.projects), false)
  assert.equal(platform.storage.has(KEYS.backups), false)
  assert.equal(platform.storage.has(KEYS.schema), false)
})

check('empty first migration creates no restorable backup and retries after interrupted initialization', () => {
  const platform = createPlatform({})
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  platform.failedWrites.add(KEYS.projects)
  assert.equal(api.getWorkspaceSnapshot({ forceRefresh: true }).ok, false)
  assert.equal(platform.storage.has(KEYS.backups), false)
  assert.equal(platform.storage.has(KEYS.migrationJournal), false)
  assert.equal(api.getStorageMigrationBackups().backups.length, 0)

  platform.failedWrites.clear()
  const initialized = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(initialized.ok, true)
  assert.deepEqual(initialized.projects, [])
  assert.equal(platform.storage.get(KEYS.schema), 4)
  assert.equal(platform.storage.has(KEYS.backups), false)
  assert.equal(api.createProject('空白安装后的项目').name, '空白安装后的项目')
  assert.equal(api.getStorageMigrationBackups().backups.length, 0)
})

check('clearly empty and dangling-active backups are hidden and rejected without touching valid history', () => {
  const empty = emptyMigrationBackup()
  const historical = migrationBackup('valid-historical-backup')
  const platform = createPlatform(baseStorage({
    [KEYS.backups]: { version: 1, entries: [empty, historical] },
  }))
  const api = loadRecords(platform)
  const before = clone(platform.storage.get(KEYS.projects))
  assert.equal(api.restoreStorageMigrationBackup(empty.id), false)
  assert.deepEqual(platform.storage.get(KEYS.projects), before)
  const listed = api.getStorageMigrationBackups()
  assert.equal(listed.backups.length, 1)
  assert.equal(listed.backups[0].id, historical.id)
  assert.equal(listed.backups[0].canRestore, true)
  assert.equal(listed.backups[0].countsKnown, true)
  assert.equal(listed.backups[0].projectCount, 1)
  assert.equal(listed.backups[0].recordCount, 0)
  assert.equal(listed.backups[0].favoriteCount, 1)
  assert.equal(listed.backups[0].recoveryCount, 2)
})

check('a valid empty legacy migration journal can finish automatically while manual empty restore stays disabled', () => {
  const empty = emptyMigrationBackup('interrupted-empty-v1')
  const platform = createPlatform({
    [KEYS.schema]: 3,
    [KEYS.projects]: [],
    [KEYS.records]: [],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
    [KEYS.active]: 'missing-project',
    [KEYS.backups]: { version: 1, entries: [empty] },
    [KEYS.migrationJournal]: { version: 1, backupId: empty.id },
  })
  const api = loadRecords(platform)
  const completed = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(completed.ok, true)
  assert.equal(platform.storage.get(KEYS.schema), 4)
  assert.equal(platform.storage.has(KEYS.migrationJournal), false)
  assert.deepEqual(completed.projects, [])
  assert.equal(api.getStorageMigrationBackups().backups.length, 0)
  assert.equal(api.restoreStorageMigrationBackup(empty.id), false)
})

check('future current and backup schemas plus a failed schema read block listing and restore', () => {
  const backup = validV4Backup('future-target')
  backup.schemaVersionBefore = 5
  backup.storage[KEYS.schema] = { present: true, value: 5 }
  const targetPlatform = createPlatform(baseStorage({ [KEYS.backups]: { version: 1, entries: [backup] } }))
  const targetApi = loadRecords(targetPlatform)
  const targetBefore = clone(targetPlatform.storage.get(KEYS.projects))
  const targetListing = targetApi.getStorageMigrationBackups().backups.find((item) => item.id === backup.id)
  assert.equal(targetListing?.canRestore, false)
  assert.match(targetListing?.restoreError, /较新/)
  assert.equal(targetApi.restoreStorageMigrationBackup(backup.id), false)
  assert.deepEqual(targetPlatform.storage.get(KEYS.projects), targetBefore)

  const currentPlatform = createPlatform(baseStorage({
    [KEYS.schema]: 5,
    [KEYS.backups]: { version: 1, entries: [validV4Backup('old-target')] },
  }))
  const currentApi = loadRecords(currentPlatform)
  const currentBefore = clone(Object.fromEntries(currentPlatform.storage))
  const currentListing = currentApi.getStorageMigrationBackups()
  assert.equal(currentListing.ok, false)
  assert.match(currentListing.error, /较新版本/)
  assert.equal(currentApi.restoreStorageMigrationBackup('old-target'), false)
  assert.deepEqual(Object.fromEntries(currentPlatform.storage), currentBefore)

  const failedReadPlatform = createPlatform(baseStorage({
    [KEYS.backups]: { version: 1, entries: [validV4Backup('read-failure-target')] },
  }), { failedReads: [KEYS.schema] })
  const failedReadApi = loadRecords(failedReadPlatform)
  const failedReadBefore = clone(Object.fromEntries(failedReadPlatform.storage))
  assert.equal(failedReadApi.getStorageMigrationBackups().ok, false)
  assert.equal(failedReadApi.restoreStorageMigrationBackup('read-failure-target'), false)
  assert.deepEqual(Object.fromEntries(failedReadPlatform.storage), failedReadBefore)
  assert.equal(failedReadPlatform.trace.some((entry) => ['set', 'remove'].includes(entry.operation)), false)
})

check('future schema blocks a pending migration journal before any data or log write', () => {
  const backup = migrationBackup('pending-old-backup')
  const platform = createPlatform({
    [KEYS.schema]: 5,
    [KEYS.projects]: [project('future-project', '未来项目')],
    [KEYS.records]: [],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
    [KEYS.backups]: { version: 1, entries: [backup] },
    [KEYS.migrationJournal]: { version: 1, backupId: backup.id },
  })
  const api = loadRecords(platform)
  const before = clone(Object.fromEntries(platform.storage))
  const snapshot = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(snapshot.ok, false)
  assert.match(snapshot.error, /较新版本/)
  assert.deepEqual(Object.fromEntries(platform.storage), before)
  assert.equal(platform.trace.some((entry) => ['set', 'remove'].includes(entry.operation)), false)

  const futureTarget = validV4Backup('pending-future-backup')
  futureTarget.schemaVersionBefore = 5
  futureTarget.storage[KEYS.schema] = { present: true, value: 5 }
  const targetPlatform = createPlatform({
    [KEYS.schema]: 3,
    [KEYS.projects]: [project('current-project', '当前项目')],
    [KEYS.records]: [],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
    [KEYS.backups]: { version: 1, entries: [futureTarget] },
    [KEYS.migrationJournal]: { version: 1, backupId: futureTarget.id },
  })
  const targetApi = loadRecords(targetPlatform)
  const targetBefore = clone(Object.fromEntries(targetPlatform.storage))
  const targetSnapshot = targetApi.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(targetSnapshot.ok, false)
  assert.match(targetSnapshot.error, /较新/)
  assert.deepEqual(Object.fromEntries(targetPlatform.storage), targetBefore)
  assert.equal(targetPlatform.trace.some((entry) => ['set', 'remove'].includes(entry.operation)), false)
})

check('null backup rows do not throw during legacy migration lookup or cleanup', () => {
  const platform = createPlatform({
    [KEYS.schema]: 3,
    [KEYS.projects]: [project('project-v3', 'v3 项目')],
    [KEYS.records]: [],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
    [KEYS.backups]: { version: 1, entries: [null, { version: 1, id: 'incomplete' }] },
  })
  const api = loadRecords(platform)
  const snapshot = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(snapshot.ok, true)
  assert.equal(snapshot.projects[0].id, 'project-v3')
  assert.equal(platform.storage.get(KEYS.schema), 4)
  assert.ok(platform.storage.get(KEYS.backups).entries.includes(null))
})

check('v4 backup validation disables malformed arrays and rows before any restore write', () => {
  const malformed = [
    ['project container', (backup) => { backup.storage[KEYS.projects] = { present: true, value: {} } }],
    ['project row without name', (backup) => { backup.storage[KEYS.projects] = { present: true, value: [{ id: 'missing-name' }] } }],
    ['duplicate project ids', (backup) => { backup.storage[KEYS.projects].value.push({ ...backup.storage[KEYS.projects].value[0] }) }],
    ['record without result', (backup) => { backup.storage[KEYS.records].value[0].resultText = '' }],
    ['invalid favorite row', (backup) => { backup.storage[KEYS.favorites] = { present: true, value: [{ id: 'bad-favorite' }] } }],
    ['invalid recovery row', (backup) => { backup.storage[KEYS.recovery] = { present: true, value: [{ id: 'bad-recovery', kind: 'unknown' }] } }],
  ]
  for (const [label, damage] of malformed) {
    const backup = validV4Backup(`invalid-${label}`)
    damage(backup)
    const platform = createPlatform(baseStorage({ [KEYS.backups]: { version: 1, entries: [backup] } }))
    const api = loadRecords(platform)
    const beforeProjects = clone(platform.storage.get(KEYS.projects))
    const beforeBackups = clone(platform.storage.get(KEYS.backups))
    const listed = api.getStorageMigrationBackups().backups.find((item) => item.id === backup.id)
    assert.equal(listed?.canRestore, false, label)
    assert.ok(listed?.restoreError, label)
    assert.equal(listed?.countsKnown, false, label)
    assert.equal(api.restoreStorageMigrationBackup(backup.id), false, label)
    assert.deepEqual(platform.storage.get(KEYS.projects), beforeProjects, label)
    assert.deepEqual(platform.storage.get(KEYS.backups), beforeBackups, label)
  }
})

check('backup counts reflect legacy migration and malformed active-project values are not empty restores', () => {
  const favoriteBackup = migrationBackup('legacy-favorite-counts', {
    [KEYS.records]: { present: true, value: [{
      id: 'legacy-favorite-row', module: 'spl', projectIds: ['project-backup'], favorite: true,
      preferences: { distanceText: '8' }, resultText: 'legacy favorite',
    }] },
    [KEYS.favorites]: { present: false },
    [KEYS.recovery]: { present: true, value: [] },
  })
  const invalidActive = validV4Backup('invalid-empty-active')
  for (const key of [KEYS.projects, KEYS.records, KEYS.favorites, KEYS.recovery]) {
    invalidActive.storage[key] = { present: true, value: [] }
  }
  invalidActive.storage[KEYS.active] = { present: true, value: { broken: true } }
  const platform = createPlatform(baseStorage({
    [KEYS.backups]: { version: 1, entries: [favoriteBackup, invalidActive] },
  }))
  const api = loadRecords(platform)
  const listed = api.getStorageMigrationBackups().backups
  const favoriteCounts = listed.find((item) => item.id === favoriteBackup.id)
  const invalidCounts = listed.find((item) => item.id === invalidActive.id)
  assert.equal(favoriteCounts?.canRestore, true)
  assert.equal(favoriteCounts?.countsKnown, true)
  assert.equal(favoriteCounts?.recordCount, 1)
  assert.equal(favoriteCounts?.favoriteCount, 1)
  assert.equal(invalidCounts?.canRestore, false)
  assert.ok(invalidCounts?.restoreError)
  assert.equal(invalidCounts?.countsKnown, false)
  assert.equal(api.restoreStorageMigrationBackup(invalidActive.id), false)
})

check('schema 4 data-key read failures use a retryable message and succeed after retry', () => {
  for (const key of [KEYS.projects, KEYS.records, KEYS.favorites, KEYS.recovery]) {
    const platform = createPlatform(baseStorage(), { failedReads: [key] })
    const api = loadRecords(platform)
    const blocked = api.getWorkspaceSnapshot({ forceRefresh: true })
    assert.equal(blocked.ok, false, key)
    assert.equal(blocked.error, '本地数据读取失败，请重试。', key)
    platform.failedReads.clear()
    const retried = api.getWorkspaceSnapshot({ forceRefresh: true })
    assert.equal(retried.ok, true, key)
  }
})

check('schema 4 malformed data keeps the format error instead of the transient read message', () => {
  const platform = createPlatform(baseStorage({ [KEYS.projects]: [{ id: 'missing-name' }] }))
  const snapshot = loadRecords(platform).getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(snapshot.ok, false)
  assert.equal(snapshot.error, '项目、计算记录或收藏数据格式异常；已阻止写入，原始数据仍保留。')
})

check('a failed v3 record migration keeps its raw backup but disables restoring the same invalid data', () => {
  const brokenRecord = {
    id: 'empty-result-record', module: 'spl', projectIds: ['v3-project'],
    preferences: { distanceText: '8' }, resultText: '', favorite: false,
  }
  const platform = createPlatform({
    [KEYS.schema]: 3,
    [KEYS.projects]: [project('v3-project', '旧版项目')],
    [KEYS.records]: [brokenRecord],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
  })
  const api = loadRecords(platform)
  const failed = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(failed.ok, false)
  assert.match(failed.error, /无法完成数据迁移/)
  const listing = api.getStorageMigrationBackups()
  const backup = listing.backups[0]
  assert.ok(backup)
  assert.equal(backup.canRestore, false)
  assert.match(backup.restoreError, /无法完成数据迁移/)
  assert.equal(backup.countsKnown, false)
  assert.deepEqual(platform.storage.get(KEYS.records), [brokenRecord])
  assert.equal(platform.storage.get(KEYS.backups).entries[0].storage[KEYS.records].value[0].resultText, '')
  assert.equal(api.restoreStorageMigrationBackup(backup.id), false)
  assert.deepEqual(platform.storage.get(KEYS.records), [brokenRecord])
  assert.equal(platform.storage.has(KEYS.migrationJournal), true)
})

check('app launch keeps primary navigation and does not load records before wx exists', () => {
  const previousWx = global.wx
  const previousApp = global.App
  let definition
  let loadedRecords = false
  const originalLoad = Module._load
  try {
    delete global.wx
    global.App = (value) => { definition = value }
    delete require.cache[appPath]
    Module._load = function trackRecordsLoad(request, parent, isMain) {
      const resolved = Module._resolveFilename(request, parent, isMain)
      if (resolved === recordsPath) loadedRecords = true
      return originalLoad.call(this, request, parent, isMain)
    }
    require(appPath)
    const app = { globalData: {} }
    definition.onLaunch.call(app, { path: 'pages/tools/tools' })
    assert.equal(loadedRecords, false)
    assert.equal(app.globalData.primaryNavigation.launchPath, 'pages/tools/tools')
  } finally {
    Module._load = originalLoad
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
    if (previousApp === undefined) delete global.App
    else global.App = previousApp
  }
})

check('active projects, project recovery, and migration snapshots are cleaned without changing unrelated data', () => {
  const backup = migrationBackup()
  const brokenBackup = { id: 'broken-backup', version: 1, storage: null, keep: true }
  const platform = createPlatform(baseStorage({
    [KEYS.backups]: { version: 1, entries: [backup, brokenBackup] },
  }))
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(platform.storage.get(KEYS.projects)[0].updatedAt, 20)
  assert.equal(platform.storage.get(KEYS.projects)[0].notes, '保留项目字段')
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[1].snapshot, 'wiringSchedule'), true)

  const storedBackup = platform.storage.get(KEYS.backups).entries[0]
  assert.equal(Object.hasOwn(storedBackup.storage[KEYS.projects].value[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(storedBackup.storage[KEYS.recovery].value[0].snapshot, 'wiringSchedule'), false)
  assert.deepEqual(storedBackup.storage[KEYS.records].value[0].preferences,
    { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' })
  assert.deepEqual(storedBackup.storage[KEYS.favorites].value[0].preferences,
    { version: 1, outputId: 'out', inputId: 'in', wiring: 'keep' })
  assert.deepEqual(platform.storage.get(KEYS.backups).entries[1], brokenBackup)
  assert.equal(platform.storage.has(KEYS.view), false)
  assert.deepEqual(platform.storage.get(KEYS.visibility), {
    version: 1, hiddenToolIds: ['dmxAddress'], other: 'keep',
  })
  assert.deepEqual(platform.storage.get(KEYS.records), baseStorage()[KEYS.records])
  assert.deepEqual(platform.storage.get(KEYS.favorites), baseStorage()[KEYS.favorites])
  assert.deepEqual(platform.storage.get(KEYS.lighting), baseStorage()[KEYS.lighting])
  assert.equal(platform.storage.get(KEYS.schema), 4)
})

check('a malformed tool visibility preference and backup row do not block valid data cleanup', () => {
  const validBackup = migrationBackup('valid-backup')
  const malformedBackup = { id: 'bad-storage-row', version: 1, storage: { projects: 'unknown' }, keep: true }
  const malformedVisibility = { version: 1, hiddenToolIds: ['projectWiring', 17], keep: true }
  const platform = createPlatform(baseStorage({
    [KEYS.backups]: { version: 1, entries: [malformedBackup, validBackup] },
    [KEYS.visibility]: malformedVisibility,
  }))
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.backups).entries[1].storage[KEYS.projects].value[0], 'wiringSchedule'), false)
  assert.deepEqual(platform.storage.get(KEYS.backups).entries[0], malformedBackup)
  assert.deepEqual(platform.storage.get(KEYS.visibility), { version: 1, hiddenToolIds: [17], keep: true })
  assert.equal(platform.storage.get(KEYS.retired), 1)
})

check('a schema 3 startup purge leaves schema and migration timing unchanged', () => {
  const platform = createPlatform(baseStorage({ [KEYS.schema]: 3 }))
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(platform.storage.get(KEYS.schema), 3)
  assert.equal(platform.storage.has(KEYS.migrationJournal), false)
  assert.equal(platform.storage.has(KEYS.backups), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
})

check('schema 3 failed project cleanup retries newly created migration backups', () => {
  const platform = createPlatform({
    [KEYS.schema]: 3,
    [KEYS.projects]: [project('project-v3', 'v3 项目')],
    [KEYS.records]: [],
    [KEYS.favorites]: [],
    [KEYS.recovery]: [],
  }, { failedWrites: [KEYS.projects] })
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), true)
  platform.failedWrites.clear()
  assert.equal(api.getProjects().length, 1)
  assert.equal(platform.storage.get(KEYS.schema), 4)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  const backups = platform.storage.get(KEYS.backups).entries
  assert(backups.length > 0)
  assert.equal(backups.some((entry) => entry.storage[KEYS.projects].value.some((item) => Object.hasOwn(item, 'wiringSchedule'))), false)
})

check('schema 4 pending write journal is recovered before retired data is removed', () => {
  const oldProject = project('project-one', '恢复后的项目')
  const platform = createPlatform({
    ...baseStorage({ [KEYS.projects]: [{ id: 'project-one', name: '部分写入状态' }], [KEYS.recovery]: [] }),
    [KEYS.journal]: {
      version: 1,
      schemaVersion: 4,
      transactionId: 'retirement-wal-test',
      entries: [
        { key: KEYS.projects, present: true, value: [oldProject] },
        { key: KEYS.recovery, present: true, value: [recoveryProject()] },
      ],
    },
  })
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(platform.storage.has(KEYS.journal), false)
  assert.equal(platform.storage.get(KEYS.projects)[0].name, '恢复后的项目')
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
})

check('pending storage migration reuses its cleaned backup and completes only at the existing read boundary', () => {
  const backup = migrationBackup('pending-v3')
  const platform = createPlatform(baseStorage({
    [KEYS.schema]: 3,
    [KEYS.migrationJournal]: { version: 1, backupId: backup.id },
    [KEYS.backups]: { version: 1, entries: [backup] },
  }))
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(platform.storage.has(KEYS.migrationJournal), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.backups).entries[0].storage[KEYS.projects].value[0], 'wiringSchedule'), false)
  assert.equal(api.getProjects().length, 1)
  assert.equal(platform.storage.get(KEYS.schema), 4)
  assert.equal(platform.storage.has(KEYS.migrationJournal), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
})

check('project recovery and migration backup restoration cannot restore the retired field', () => {
  const projectEntry = recoveryProject('project-restore')
  const backup = migrationBackup('restore-v3', {
    [KEYS.projects]: { present: true, value: [project('project-backup', '恢复备份项目')] },
  })
  const platform = createPlatform(baseStorage({
    [KEYS.projects]: [],
    [KEYS.recovery]: [projectEntry],
    [KEYS.backups]: { version: 1, entries: [backup] },
    [KEYS.visibility]: { version: 1, hiddenToolIds: [] },
  }), { failedReads: [KEYS.visibility] })
  const api = loadRecords(platform)
  assert.equal(api.restoreRecoveryEntry(projectEntry.id), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(api.restoreStorageMigrationBackup(backup.id), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
})

check('backup restore keeps one clean rollback point and preserves the historical backup when switching', () => {
  const backup = migrationBackup('historical-backup')
  const platform = createPlatform(baseStorage({ [KEYS.backups]: { version: 1, entries: [backup] } }))
  const api = loadRecords(platform)
  assert.equal(api.restoreStorageMigrationBackup(backup.id), true)
  assert.equal(platform.storage.get(KEYS.projects)[0].id, 'project-backup')

  const firstListing = api.getStorageMigrationBackups().backups
  const firstRollback = firstListing.find((item) => item.isRollbackPoint)
  assert.ok(firstRollback)
  assert.equal(firstRollback.projectCount, 1)
  assert.equal(firstRollback.recordCount, 1)
  assert.equal(firstRollback.favoriteCount, 1)
  const storedFirstRollback = platform.storage.get(KEYS.backups).entries.find((item) => item.id === firstRollback.id)
  assert.equal(Object.hasOwn(storedFirstRollback.storage[KEYS.projects].value[0], 'wiringSchedule'), false)
  assert.equal(platform.storage.get(KEYS.backups).entries.filter((item) => item.migration === 'restore-rollback-v1').length, 1)
  assert.ok(firstListing.some((item) => item.id === backup.id))

  assert.equal(api.restoreStorageMigrationBackup(firstRollback.id), true)
  assert.equal(platform.storage.get(KEYS.projects)[0].id, 'project-one')
  const secondListing = api.getStorageMigrationBackups().backups
  assert.equal(secondListing.filter((item) => item.isRollbackPoint).length, 1)
  assert.ok(secondListing.some((item) => item.id === backup.id))
  assert.equal(platform.storage.get(KEYS.backups).entries.filter((item) => item.migration === 'restore-rollback-v1').length, 1)
})

check('failed target write keeps the selected backup retryable and preserves the current rollback point', () => {
  const backup = migrationBackup('retryable-historical-backup')
  const platform = createPlatform(baseStorage({ [KEYS.backups]: { version: 1, entries: [backup] } }), {
    failedWrites: [KEYS.projects],
  })
  const api = loadRecords(platform)
  assert.equal(api.restoreStorageMigrationBackup(backup.id), false)
  const afterFailure = api.getStorageMigrationBackups().backups
  assert.ok(afterFailure.some((item) => item.id === backup.id))
  assert.equal(afterFailure.filter((item) => item.isRollbackPoint).length, 1)
  assert.equal(platform.storage.get(KEYS.projects)[0].id, 'project-one')
  const rollback = platform.storage.get(KEYS.backups).entries.find((item) => item.migration === 'restore-rollback-v1')
  assert.ok(rollback)
  assert.equal(Object.hasOwn(rollback.storage[KEYS.projects].value[0], 'wiringSchedule'), false)

  platform.failedWrites.clear()
  assert.equal(api.restoreStorageMigrationBackup(backup.id), true)
  assert.equal(platform.storage.get(KEYS.projects)[0].id, 'project-backup')
  assert.ok(api.getStorageMigrationBackups().backups.some((item) => item.id === backup.id))
})

check('space failure while saving a rollback point leaves current data and backups untouched', () => {
  const backup = migrationBackup('space-failure-backup')
  const platform = createPlatform(baseStorage({ [KEYS.backups]: { version: 1, entries: [backup] } }), {
    failedWrites: [KEYS.backups],
  })
  const api = loadRecords(platform)
  const currentProjects = clone(platform.storage.get(KEYS.projects))
  const currentBackups = clone(platform.storage.get(KEYS.backups))
  let failureMessage = ''
  assert.equal(api.restoreStorageMigrationBackup(backup.id, (message) => { failureMessage = message }), false)
  assert.match(failureMessage, /存储空间不足/)
  assert.deepEqual(platform.storage.get(KEYS.projects), currentProjects)
  assert.deepEqual(platform.storage.get(KEYS.backups), currentBackups)
})

check('failed target-key write is retryable and does not store the completion marker', () => {
  const platform = createPlatform(baseStorage(), { failedWrites: [KEYS.recovery] })
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), true)
  assert.equal(platform.storage.has(KEYS.retired), false)
  platform.failedWrites.clear()
  assert.equal(api.retireProjectWiringData(), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
  assert.equal(platform.storage.get(KEYS.retired), 1)
})

check('a legacy project write after the completion marker is removed at the next workspace read', () => {
  const platform = createPlatform(baseStorage({ [KEYS.retired]: 1 }))
  const api = loadRecords(platform)
  const snapshot = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(snapshot.ok, true)
  assert.equal(Object.hasOwn(snapshot.projects[0], 'wiringSchedule'), false)
  const projectRecovery = snapshot.recoveryEntries.find((entry) => entry.kind === 'project')
  const recordRecovery = snapshot.recoveryEntries.find((entry) => entry.kind === 'record')
  assert.equal(Object.hasOwn(projectRecovery.snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(recordRecovery.snapshot, 'wiringSchedule'), true)
  assert.equal(platform.storage.get(KEYS.retired), 1)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[1].snapshot, 'wiringSchedule'), true,
    'a non-project recovery snapshot keeps unrelated fields')
})

check('a failed legacy-field cleanup serves a clean workspace and persists on the next read', () => {
  const initial = baseStorage({ [KEYS.retired]: 1 })
  const records = clone(initial[KEYS.records])
  const favorites = clone(initial[KEYS.favorites])
  const lighting = clone(initial[KEYS.lighting])
  const platform = createPlatform(initial, { failedWrites: [KEYS.projects, KEYS.recovery] })
  const api = loadRecords(platform)
  const blocked = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(blocked.ok, true)
  assert.equal(Object.hasOwn(blocked.projects[0], 'wiringSchedule'), false)
  const blockedProjectRecovery = blocked.recoveryEntries.find((entry) => entry.kind === 'project')
  const blockedRecordRecovery = blocked.recoveryEntries.find((entry) => entry.kind === 'record')
  assert.equal(Object.hasOwn(blockedProjectRecovery.snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(blockedRecordRecovery.snapshot, 'wiringSchedule'), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), true,
    'the injected failure leaves raw project data intact until retry')
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), true)
  assert.equal(platform.storage.get(KEYS.retired), 1)

  platform.failedWrites.clear()
  const retried = api.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(retried.ok, true)
  assert.equal(Object.hasOwn(retried.projects[0], 'wiringSchedule'), false)
  const retriedProjectRecovery = retried.recoveryEntries.find((entry) => entry.kind === 'project')
  const retriedRecordRecovery = retried.recoveryEntries.find((entry) => entry.kind === 'record')
  assert.equal(Object.hasOwn(retriedProjectRecovery.snapshot, 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(retriedRecordRecovery.snapshot, 'wiringSchedule'), true)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.projects)[0], 'wiringSchedule'), false)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[0].snapshot, 'wiringSchedule'), false)
  assert.deepEqual(platform.storage.get(KEYS.records), records)
  assert.deepEqual(platform.storage.get(KEYS.favorites), favorites)
  assert.deepEqual(platform.storage.get(KEYS.lighting), lighting)
  assert.equal(Object.hasOwn(platform.storage.get(KEYS.recovery)[1].snapshot, 'wiringSchedule'), true)
  assert.equal(platform.storage.get(KEYS.retired), 1)
})

check('completion marker and process cache avoid repeated backup scans', () => {
  const platform = createPlatform(baseStorage())
  const api = loadRecords(platform)
  assert.equal(api.retireProjectWiringData(), true)
  platform.trace.length = 0
  assert.equal(api.retireProjectWiringData(), true)
  assert.deepEqual(platform.trace, [])
  assert.equal(platform.trace.some((item) => item.key === KEYS.backups), false)
})

const failures = results.filter((result) => result.status === 'FAIL')
console.log(JSON.stringify({ test: 'project-wiring-retirement', total: results.length, passed: results.length - failures.length, failed: failures.length }, null, 2))
if (failures.length) {
  failures.forEach((failure) => console.error(`FAIL ${failure.name}\n${failure.error}`))
  process.exitCode = 1
}
