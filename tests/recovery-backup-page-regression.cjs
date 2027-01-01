'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const qa = require('./homepage-refactor-2026-10-18/qa-seed-report.cjs')

const keys = {
  schema: 'audioTool.storageSchemaVersion',
  projects: 'audioTool.projects.v1',
  records: 'audioTool.records.v1',
  favorites: 'audioTool.favorites.v1',
  recovery: 'audioTool.recovery.v1',
  active: 'audioTool.activeProject.v1',
  backups: 'audioTool.storageMigrationBackups.v1',
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

function createMemoryPlatform(initial = new Map()) {
  const calls = { modals: [], toasts: [], back: 0 }
  let nextWriteFailure = ''
  const wx = {
    getStorageSync(key) { return clone(initial.get(key)) },
    setStorageSync(key, value) {
      if (nextWriteFailure === key) {
        nextWriteFailure = ''
        throw new Error('mock storage quota failure')
      }
      initial.set(key, clone(value))
    },
    removeStorageSync(key) { initial.delete(key) },
    showModal(options) { calls.modals.push(options) },
    showToast(options) { calls.toasts.push(options) },
    navigateBack() { calls.back += 1 },
    vibrateShort() {},
  }
  return {
    storage: initial,
    calls,
    wx,
    failNextWrite(key) { nextWriteFailure = key },
  }
}

function loadRecordsAndRecoveryPage(platform) {
  global.wx = platform.wx
  for (const relative of [
    '../utils/records', '../utils/record-storage', '../utils/record-migration',
    '../utils/result-record-context', '../pages/projects/recovery',
  ]) delete require.cache[require.resolve(relative)]
  const records = require('../utils/records')
  let definition
  global.Page = (value) => { definition = value }
  require('../pages/projects/recovery')
  const page = {
    ...definition,
    data: clone(definition.data),
    setData(values, complete) {
      Object.assign(this.data, values)
      complete?.()
    },
  }
  return { records, page }
}

function stateOf(records, platform) {
  const snapshot = records.getWorkspaceSnapshot({ forceRefresh: true })
  const backups = records.getStorageMigrationBackups()
  return {
    ok: snapshot.ok,
    projects: snapshot.projects,
    records: snapshot.records,
    backupCount: backups.backups.length,
    backups: backups.backups,
    schema: platform.storage.get(keys.schema),
  }
}

function hasWiring(value) {
  return Array.isArray(value) && value.some((item) => Object.hasOwn(item, 'wiringSchedule'))
}

function restore(page, platform, backup, confirm) {
  page.restoreBackup({ currentTarget: { dataset: { id: backup.id } } })
  const modal = platform.calls.modals.at(-1)
  assert.equal(modal.title, '恢复此备份？')
  modal.success({ confirm })
  return modal.content
}

function runLegacyMigrationAndRollback() {
  const seed = qa.createReportQaStorage(3)
  const projectId = qa.projectId
  const oldProject = seed[keys.projects].find((project) => project.id === projectId)
  const oldRecord = seed[keys.records].find((record) => record.projectIds.includes(projectId))
  assert.ok(oldProject.wiringSchedule)
  assert.ok(oldRecord)
  const platform = createMemoryPlatform(new Map([
    [keys.schema, 3],
    [keys.projects, [clone(oldProject)]],
    [keys.records, [clone(oldRecord)]],
    [keys.favorites, []],
    [keys.recovery, []],
    [keys.active, projectId],
  ]))
  const { records, page } = loadRecordsAndRecoveryPage(platform)

  const migrated = stateOf(records, platform)
  assert.equal(migrated.ok, true)
  assert.equal(migrated.schema, 4)
  assert.equal(migrated.projects.length, 1)
  assert.equal(migrated.records.length, 1)
  assert.equal(migrated.projects[0].name, oldProject.name)
  assert.equal(migrated.projects[0].venueName, oldProject.venueName)
  assert.equal(migrated.projects[0].notes, oldProject.notes)
  assert.equal(migrated.records[0].id, oldRecord.id)
  assert.equal(Object.hasOwn(migrated.projects[0], 'wiringSchedule'), false)
  assert.equal(migrated.backupCount, 1)
  const historicalId = migrated.backups[0].id
  const migrationBackup = platform.storage.get(keys.backups).entries[0]
  assert.equal(migrationBackup.schemaVersionBefore, 3)
  assert.equal(migrationBackup.storage[keys.projects].value.length, 1)
  assert.equal(Object.hasOwn(migrationBackup.storage[keys.projects].value[0], 'wiringSchedule'), false)

  const createdProject = records.createProject('迁移后新项目')
  assert.ok(createdProject)
  const newRecord = records.saveRecord({
    module: 'limiter',
    title: '迁移后记录',
    summary: '内存回归记录',
    preferences: {
      amplifierModel: '测试功放', speakerModel: '测试音箱', count: 1, wiring: 'parallel',
      mode: 'stereo', sensitivityVoltage: 1.4, highPassFrequency: 40,
    },
    resultText: '仅用于回收站内存回归。',
  }, { projectId: createdProject.id, saveAs: true })
  assert.ok(newRecord)
  const afterCreate = stateOf(records, platform)
  assert.equal(afterCreate.projects.length, 2)
  assert.equal(afterCreate.records.length, 2)
  assert.equal(afterCreate.backupCount, 1, 'ordinary writes do not create duplicate migration backups')

  page.onShow()
  assert.equal(page.data.error, '')
  assert.equal(page.data.backupError, '')
  assert.equal(page.data.backups.length, 1)
  const historical = page.data.backups.find((backup) => backup.id === historicalId)
  assert.ok(historical?.canRestore)
  assert.equal(historical.title, '历史迁移备份 · v3')
  assert.equal(historical.countSummary, '项目 1 · 计算记录 1 · 收藏 0 · 回收站 0')

  const cancelContent = restore(page, platform, historical, false)
  assert.match(cancelContent, /恢复会覆盖当前项目、计算记录、收藏、回收站内容和活动项目/)
  assert.match(cancelContent, /已保存的灯位图和编址不受影响/)
  assert.match(cancelContent, /旧版项目布线不会恢复/)
  assert.match(cancelContent, /当前有效资料会另存为最近回退点/)
  const afterCancel = stateOf(records, platform)
  assert.equal(afterCancel.projects.length, 2)
  assert.equal(afterCancel.records.length, 2)
  assert.equal(afterCancel.backupCount, 1)
  assert.equal(platform.calls.back, 0)

  restore(page, platform, historical, true)
  assert.equal(platform.calls.back, 1)
  assert.equal(platform.calls.toasts.at(-1).title, '原始数据已还原')
  assert.equal(platform.storage.get(keys.schema), 3, 'the selected v3 snapshot is installed before the workspace is reopened')

  page.onShow()
  const afterHistoricalRestore = stateOf(records, platform)
  assert.equal(afterHistoricalRestore.ok, true)
  assert.equal(afterHistoricalRestore.projects.length, 1)
  assert.equal(afterHistoricalRestore.records.length, 1)
  assert.equal(afterHistoricalRestore.backupCount, 2, 'reopening v3 does not create a duplicate migration backup')
  assert.equal(afterHistoricalRestore.projects[0].name, oldProject.name)
  assert.equal(Object.hasOwn(afterHistoricalRestore.projects[0], 'wiringSchedule'), false)
  assert.equal(page.data.error, '')
  assert.equal(page.data.backupError, '')
  assert.equal(page.data.backups.length, 2)
  const rollback = page.data.backups.find((backup) => backup.isRollbackPoint)
  assert.equal(rollback?.title, '最近一次恢复前回退点')
  assert.equal(rollback?.countSummary, '项目 2 · 计算记录 2 · 收藏 0 · 回收站 0')
  assert.ok(page.data.backups.find((backup) => backup.id === historicalId))

  platform.failNextWrite(keys.backups)
  restore(page, platform, rollback, true)
  assert.match(page.data.backupError, /无法保留当前数据的回退点/)
  const failedRollbackMessage = page.data.backupError
  const afterFailedRollback = stateOf(records, platform)
  assert.equal(afterFailedRollback.projects.length, 1, 'rollback-point write failure leaves current projects untouched')
  assert.equal(afterFailedRollback.records.length, 1)
  assert.equal(afterFailedRollback.backupCount, 2)
  assert.equal(platform.calls.back, 1)

  page.onShow()
  const refreshedRollback = page.data.backups.find((backup) => backup.id === rollback.id)
  assert.ok(refreshedRollback?.canRestore)
  restore(page, platform, refreshedRollback, true)
  assert.equal(platform.calls.back, 2)
  page.onShow()
  const afterRollbackRestore = stateOf(records, platform)
  assert.equal(afterRollbackRestore.projects.length, 2)
  assert.equal(afterRollbackRestore.records.length, 2)
  assert.equal(afterRollbackRestore.backupCount, 2, 'the latest rollback point replaces the previous one without duplication')
  assert.ok(afterRollbackRestore.projects.some((project) => project.id === createdProject.id))
  assert.equal(afterRollbackRestore.projects.some((project) => Object.hasOwn(project, 'wiringSchedule')), false)
  assert.equal(page.data.backups.filter((backup) => backup.isRollbackPoint).length, 1)
  assert.equal(page.data.backups.find((backup) => backup.isRollbackPoint).countSummary,
    '项目 1 · 计算记录 1 · 收藏 0 · 回收站 0')
  const rawBackups = platform.storage.get(keys.backups).entries
  assert.equal(rawBackups.some((backup) => hasWiring(backup.storage[keys.projects]?.value)), false)
  return {
    migrated: { projects: migrated.projects.length, records: migrated.records.length, backups: migrated.backupCount },
    created: { projects: afterCreate.projects.length, records: afterCreate.records.length, backups: afterCreate.backupCount },
    cancelled: { projects: afterCancel.projects.length, records: afterCancel.records.length, backups: afterCancel.backupCount },
    historicalRestore: { projects: afterHistoricalRestore.projects.length, records: afterHistoricalRestore.records.length, backups: afterHistoricalRestore.backupCount },
    failedRollback: { projects: afterFailedRollback.projects.length, records: afterFailedRollback.records.length, backups: afterFailedRollback.backupCount,
      pageMessage: failedRollbackMessage },
    successfulRollback: { projects: afterRollbackRestore.projects.length, records: afterRollbackRestore.records.length, backups: afterRollbackRestore.backupCount },
    noWiringInCurrent: afterRollbackRestore.projects.every((project) => !Object.hasOwn(project, 'wiringSchedule')),
    noWiringInBackups: rawBackups.every((backup) => !hasWiring(backup.storage[keys.projects]?.value)),
  }
}

function runProjectRecoveryRenameAndInvalidSnapshot() {
  const seed = qa.createReportQaStorage(4)
  const projectId = qa.projectId
  const originalProject = clone(seed[keys.projects].find((project) => project.id === projectId))
  const linkedRecord = clone(seed[keys.records].find((record) => record.projectIds.includes(projectId)))
  const platform = createMemoryPlatform(new Map([
    [keys.schema, 4],
    [keys.projects, [originalProject]],
    [keys.records, [linkedRecord]],
    [keys.favorites, []],
    [keys.recovery, []],
    [keys.active, projectId],
    ['audioTool.dmxLightingWorkspace.v2', clone(seed['audioTool.dmxLightingWorkspace.v2'])],
  ]))
  const { records, page } = loadRecordsAndRecoveryPage(platform)
  const sourceName = '回收恢复同名项目'
  assert.equal(records.updateProject(projectId, {
    name: sourceName,
    venueName: '原项目场地',
    engineer: '原工程师',
    notes: '恢复前备注',
  })?.name, sourceName)
  const projectSnapshot = clone(records.getProjects().find((project) => project.id === projectId))
  assert.equal(records.deleteProject(projectId), true)
  const recoveryEntry = records.getRecoveryEntries().find((entry) => entry.kind === 'project')
  assert.ok(recoveryEntry)
  const currentProject = records.createProject(sourceName)
  assert.ok(currentProject)
  assert.notEqual(currentProject.id, projectId)
  page.onShow()

  let directFailure = ''
  let renameRequired = false
  assert.equal(records.restoreRecoveryEntry(recoveryEntry.id, undefined, {
    onFailure(message, details) {
      directFailure = message
      renameRequired = details?.requiresProjectRename === true
    },
  }), false)
  assert.match(directFailure, /项目名称已存在/)
  assert.equal(renameRequired, true)
  const unchangedProjects = JSON.stringify(platform.storage.get(keys.projects))
  const unchangedRecovery = JSON.stringify(platform.storage.get(keys.recovery))
  assert.deepEqual(records.getProjects().map((project) => project.id), [currentProject.id])
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === recoveryEntry.id))
  assert.equal(JSON.stringify(platform.storage.get(keys.projects)), unchangedProjects)
  assert.equal(JSON.stringify(platform.storage.get(keys.recovery)), unchangedRecovery)

  page.restoreEntry({ currentTarget: { dataset: { id: recoveryEntry.id } } })
  const cancelModal = platform.calls.modals.at(-1)
  assert.equal(cancelModal.title, '项目名称已存在')
  assert.equal(cancelModal.editable, true)
  assert.equal(cancelModal.content, sourceName, 'the editable field starts with the original project name')
  assert.equal(cancelModal.placeholderText, '请输入新的项目名称')
  cancelModal.success({ confirm: false, content: sourceName })
  assert.deepEqual(records.getProjects().map((project) => project.id), [currentProject.id],
    'cancelling the rename prompt leaves projects unchanged')
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === recoveryEntry.id),
    'cancelling the rename prompt leaves the recovery copy intact')

  page.restoreEntry({ currentTarget: { dataset: { id: recoveryEntry.id } } })
  const emptyNameModal = platform.calls.modals.at(-1)
  emptyNameModal.success({ confirm: true, content: '   ' })
  assert.deepEqual(records.getProjects().map((project) => project.id), [currentProject.id],
    'an empty replacement name does not write a project')
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === recoveryEntry.id),
    'an empty replacement name keeps the recovery copy')
  assert.equal(platform.calls.toasts.at(-1).title, '项目名称不能为空。')

  page.restoreEntry({ currentTarget: { dataset: { id: recoveryEntry.id } } })
  const renameModal = platform.calls.modals.at(-1)
  renameModal.success({ confirm: true, content: '恢复后的同名项目' })
  const restoredWorkspace = records.getWorkspaceSnapshot({ forceRefresh: true })
  const restoredProject = restoredWorkspace.projects.find((project) => project.id === projectId)
  const stillCurrentProject = restoredWorkspace.projects.find((project) => project.id === currentProject.id)
  assert.equal(restoredWorkspace.ok, true)
  assert.equal(restoredProject.name, '恢复后的同名项目')
  assert.equal(restoredProject.venueName, projectSnapshot.venueName)
  assert.equal(restoredProject.engineer, projectSnapshot.engineer)
  assert.equal(restoredProject.notes, projectSnapshot.notes)
  assert.equal(restoredProject.projectDate, projectSnapshot.projectDate)
  assert.equal(stillCurrentProject.name, sourceName)
  assert.ok(restoredWorkspace.records.find((record) => record.id === linkedRecord.id).projectIds.includes(projectId),
    'restoring the original project ID keeps its existing record association')
  assert.equal(records.getRecoveryEntries().some((entry) => entry.id === recoveryEntry.id), false)
  assert.equal(records.updateProject(projectId, { notes: '改名恢复后仍可更新备注' })?.notes, '改名恢复后仍可更新备注')

  const damagedSeed = qa.createReportQaStorage(3)
  const damagedProject = clone(damagedSeed[keys.projects].find((project) => project.id === projectId))
  const damagedRecord = clone(damagedSeed[keys.records].find((record) => record.projectIds.includes(projectId)))
  const damagedPlatform = createMemoryPlatform(new Map([
    [keys.schema, 3],
    [keys.projects, [damagedProject]],
    [keys.records, [damagedRecord]],
    [keys.favorites, []],
    [keys.recovery, []],
    [keys.active, projectId],
  ]))
  const damagedRealm = loadRecordsAndRecoveryPage(damagedPlatform)
  const damagedRecords = damagedRealm.records
  const damagedPage = damagedRealm.page
  damagedPage.onShow()
  const originalBackups = damagedRecords.getStorageMigrationBackups()
  assert.equal(originalBackups.ok, true)
  assert.equal(originalBackups.backups.length, 1, 'the non-empty legacy project creates an inspectable backup')
  assert.equal(originalBackups.backups[0].canRestore, true)
  const malformedEntry = {
    id: 'recovery-bad-project',
    kind: 'project',
    targetId: 'bad-project',
    deletedAt: Date.now(),
    snapshot: { id: 'bad-project', notes: '缺少名称的项目副本' },
  }
  damagedPlatform.storage.set(keys.recovery, [malformedEntry])
  damagedPage.onShow()
  const readable = damagedRecords.getWorkspaceSnapshot({ forceRefresh: true })
  const damagedRow = damagedPage.data.recoveryEntries.find((entry) => entry.id === malformedEntry.id)
  assert.equal(readable.ok, true, 'a malformed project snapshot does not block the workspace')
  assert.equal(damagedPage.data.error, '')
  assert.equal(damagedRow.canRestoreDirectly, false)
  assert.equal(damagedRow.restoreError, '项目副本缺少有效编号或名称，无法恢复。')
  const backupsAfterDamage = damagedRecords.getStorageMigrationBackups()
  assert.equal(backupsAfterDamage.ok, true,
    'a malformed recovery snapshot does not block migration backup access')
  assert.deepEqual(backupsAfterDamage.backups.map((backup) => backup.id), originalBackups.backups.map((backup) => backup.id))
  assert.equal(backupsAfterDamage.backups[0].canRestore, true, 'the original backup stays restorable')
  const modalCountBeforeDisabledRestore = damagedPlatform.calls.modals.length
  damagedPage.restoreEntry({ currentTarget: { dataset: { id: malformedEntry.id } } })
  assert.equal(damagedPlatform.calls.modals.length, modalCountBeforeDisabledRestore,
    'the damaged project row has no restore prompt')
  let malformedFailure = ''
  assert.equal(damagedRecords.restoreRecoveryEntry(malformedEntry.id, undefined, {
    onFailure: (message) => { malformedFailure = message },
  }), false)
  assert.equal(malformedFailure, damagedRow.restoreError)

  damagedPage.permanentlyDeleteEntry({ currentTarget: { dataset: { id: malformedEntry.id } } })
  const permanentModal = damagedPlatform.calls.modals.at(-1)
  assert.match(permanentModal.title, /永久删除/)
  permanentModal.success({ confirm: true })
  assert.equal(damagedRecords.getRecoveryEntries().some((entry) => entry.id === malformedEntry.id), false,
    'permanent deletion remains available for damaged project snapshots')
  assert.equal(damagedRecords.getWorkspaceSnapshot({ forceRefresh: true }).ok, true)
  assert.equal(damagedRecords.getStorageMigrationBackups().backups.length, 1)
  return {
    restoredProjectId: restoredProject.id,
    renamedProject: restoredProject.name,
    preservedRecordLink: restoredWorkspace.records.find((record) => record.id === linkedRecord.id).projectIds.includes(projectId),
    malformedRecoveryVisible: damagedRow.restoreError,
    workspaceReadableWithMalformedRecovery: readable.ok,
    permanentDeleteAvailable: true,
  }
}

function runFreshStartWithEmptyBackup() {
  const platform = createMemoryPlatform()
  const { records, page } = loadRecordsAndRecoveryPage(platform)
  const fresh = records.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(fresh.ok, true)
  assert.equal(fresh.projects.length, 0)
  assert.equal(records.getStorageMigrationBackups().backups.length, 0)

  const project = records.createProject('首次使用项目')
  assert.ok(project)
  const afterCreate = records.getWorkspaceSnapshot({ forceRefresh: true })
  assert.equal(afterCreate.projects.length, 1)
  assert.equal(records.getStorageMigrationBackups().backups.length, 0)

  platform.storage.set(keys.backups, {
    version: 1,
    entries: [{
      id: 'empty-v3-backup',
      version: 1,
      migration: 'independent-favorites-v1',
      schemaVersionBefore: 3,
      createdAt: 10,
      storage: {
        [keys.schema]: { present: true, value: 3 },
        [keys.projects]: { present: true, value: [] },
        [keys.records]: { present: true, value: [] },
        [keys.favorites]: { present: true, value: [] },
        [keys.recovery]: { present: true, value: [] },
        [keys.active]: { present: false },
      },
    }],
  })
  const backups = records.getStorageMigrationBackups()
  assert.equal(backups.ok, true)
  assert.equal(backups.backups.length, 0, 'empty migration backups stay out of the recovery list')
  page.onShow()
  assert.equal(page.data.projects.length, 1)
  assert.equal(page.data.backups.length, 0)
  let failure = ''
  assert.equal(records.restoreStorageMigrationBackup('empty-v3-backup', (message) => { failure = message }), false)
  assert.equal(failure, '此备份没有可恢复的历史资料。')
  assert.equal(records.getProjects().length, 1)
  assert.equal(platform.storage.get(keys.backups).entries.length, 1)
  return {
    firstUseProjects: fresh.projects.length,
    createdProjects: afterCreate.projects.length,
    visibleBackups: page.data.backups.length,
    rawEmptyBackups: platform.storage.get(keys.backups).entries.length,
    rejectedRestore: failure,
    currentProjectPreserved: records.getProjects()[0].id === project.id,
  }
}

function runBackupEligibilityAndMigratedCounts() {
  const qaSnapshot = qa.createReportQaStorage(3)
  const oldFavoriteRecords = clone(qaSnapshot[keys.records])
  oldFavoriteRecords[0].favorite = true
  const rawSnapshot = ({ schema = 4, projects = [], records = [], favorites = [], recovery = [], activeProjectId }) => ({
    [keys.schema]: { present: true, value: schema },
    [keys.projects]: { present: true, value: projects },
    [keys.records]: { present: true, value: records },
    [keys.favorites]: { present: true, value: favorites },
    [keys.recovery]: { present: true, value: recovery },
    [keys.active]: activeProjectId === undefined
      ? { present: false }
      : { present: true, value: activeProjectId },
  })
  const makeBackup = (id, schemaVersionBefore, snapshot) => ({
    id,
    version: 1,
    migration: 'independent-favorites-v1',
    schemaVersionBefore,
    createdAt: 100,
    storage: snapshot,
  })
  const entries = [
    makeBackup('bad-array-container', 4, rawSnapshot({ projects: { malformed: true } })),
    makeBackup('missing-project-name', 4, rawSnapshot({ projects: [{ id: 'missing-name' }] })),
    makeBackup('legacy-favorite', 3, rawSnapshot({
      schema: 3,
      projects: qaSnapshot[keys.projects],
      records: oldFavoriteRecords,
      recovery: qaSnapshot[keys.recovery],
      activeProjectId: qaSnapshot[keys.active],
    })),
    makeBackup('future-schema', 99, rawSnapshot({
      schema: 99,
      projects: [{ id: 'future-project', name: '较新版本项目' }],
    })),
  ]
  const platform = createMemoryPlatform(new Map([
    [keys.schema, 4],
    [keys.projects, []],
    [keys.records, []],
    [keys.favorites, []],
    [keys.recovery, []],
    [keys.backups, { version: 1, entries }],
  ]))
  const { records, page } = loadRecordsAndRecoveryPage(platform)
  page.onShow()
  assert.equal(page.data.backups.length, 4)
  for (const id of ['bad-array-container', 'missing-project-name', 'future-schema']) {
    const backup = page.data.backups.find((item) => item.id === id)
    assert.ok(backup, `${id} remains visible for inspection`)
    assert.equal(backup.canRestore, false, `${id} cannot be restored`)
    assert.ok(backup.restoreError, `${id} displays its specific restore reason`)
    assert.equal(backup.countSummary, '部分资料数量无法读取', `${id} does not present damaged data as valid counts`)
  }
  const modalCount = platform.calls.modals.length
  for (const id of ['bad-array-container', 'missing-project-name', 'future-schema']) {
    page.restoreBackup({ currentTarget: { dataset: { id } } })
  }
  assert.equal(platform.calls.modals.length, modalCount, 'invalid and future backups do not open a restore confirmation')
  const oldFavorite = page.data.backups.find((item) => item.id === 'legacy-favorite')
  assert.equal(oldFavorite.canRestore, true)
  assert.equal(oldFavorite.restoreError, '')
  assert.equal(oldFavorite.countSummary, '项目 2 · 计算记录 16 · 收藏 1 · 回收站 0',
    'legacy favorite rows are shown in migrated favorite counts')
  restore(page, platform, oldFavorite, true)
  page.onShow()
  const restored = records.getWorkspaceSnapshot({ forceRefresh: true })
  const restoredCounts = {
    projects: restored.projects.length,
    records: restored.records.length,
    favorites: records.getFavorites().length,
    recovery: restored.recoveryEntries.length,
  }
  assert.deepEqual(restoredCounts, {
    projects: oldFavorite.projectCount,
    records: oldFavorite.recordCount,
    favorites: oldFavorite.favoriteCount,
    recovery: oldFavorite.recoveryCount,
  }, 'page counts for legacy backup match the reloaded migrated workspace')
  return {
    invalidBackups: page.data.backups.filter((item) => !item.canRestore).map((item) => ({
      id: item.id, restoreError: item.restoreError, countSummary: item.countSummary,
    })),
    migratedLegacyCounts: oldFavorite.countSummary,
    restoredCounts,
    disabledRestoreConfirmations: platform.calls.modals.length - modalCount,
  }
}

function runRecordLinkAndFavoriteRecoveryPage() {
  const platform = createMemoryPlatform(new Map([
    [keys.schema, 4], [keys.projects, []], [keys.records, []],
    [keys.favorites, []], [keys.recovery, []],
  ]))
  const { records, page } = loadRecordsAndRecoveryPage(platform)
  const project = records.createProject('项目甲')
  const oldPayload = {
    module: 'limiter', title: '旧配置', summary: '旧配置摘要',
    preferences: { amount: 100 }, resultText: '旧计算结果',
  }
  const original = records.addRecordToProject(oldPayload, project.id, { name: '甲配置', note: '原项目备注' })
  assert.ok(original)
  assert.equal(records.removeRecordFromProject(original.id, project.id), true)
  const linkEntry = records.getRecoveryEntries().find((entry) => entry.kind === 'record-project-link')
  assert.ok(linkEntry)

  const currentPayload = { ...oldPayload, title: '当前配置', summary: '当前摘要', resultText: '当前计算结果' }
  const current = records.addRecordToProject(currentPayload, project.id, { name: '当前配置', note: '当前备注' })
  assert.ok(current)
  page.onShow()
  const linkRow = page.data.recoveryEntries.find((entry) => entry.id === linkEntry.id)
  assert.equal(linkRow.projectName, '项目甲')
  assert.equal(linkRow.title, '甲配置')
  assert.equal(linkRow.summary, '旧配置摘要')
  assert.equal(linkRow.projectNote, '原项目备注')
  assert.equal(Object.hasOwn(linkRow, 'projectId'), false, 'the visible row does not expose internal project IDs')
  assert.equal(linkRow.canRestoreDirectly, true)

  page.restoreEntry({ currentTarget: { dataset: { id: linkEntry.id } } })
  const cancelledConflict = platform.calls.modals.at(-1)
  assert.equal(cancelledConflict.title, '项目中已有不同记录')
  assert.equal(cancelledConflict.confirmText, '独立恢复')
  cancelledConflict.success({ confirm: false })
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === linkEntry.id),
    'cancelling a conflict leaves the original copy in the recovery bin')
  assert.equal(records.getProjectRecords(project.id).length, 1)

  page.restoreEntry({ currentTarget: { dataset: { id: linkEntry.id } } })
  const retryConflict = platform.calls.modals.at(-1)
  platform.failNextWrite(keys.records)
  retryConflict.success({ confirm: true })
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === linkEntry.id),
    'a failed independent restore keeps its recovery copy')
  assert.equal(records.getProjectRecords(project.id).length, 1,
    'a failed independent restore leaves the current project record unchanged')
  assert.match(platform.calls.toasts.at(-1).title, /恢复失败/)

  page.restoreEntry({ currentTarget: { dataset: { id: linkEntry.id } } })
  platform.calls.modals.at(-1).success({ confirm: true })
  const projectRecords = records.getProjectRecords(project.id)
  assert.equal(projectRecords.length, 2)
  assert.ok(projectRecords.some((record) => record.id === current.id && record.resultText === '当前计算结果'))
  const independentRecord = projectRecords.find((record) => record.resultText === '旧计算结果')
  assert.ok(independentRecord)
  assert.notEqual(independentRecord.id, original.id)
  assert.equal(records.getProjectRecordView(independentRecord, project.id).title, '甲配置')
  assert.equal(platform.calls.toasts.at(-1).title, '已独立恢复')
  assert.equal(records.getRecoveryEntries().some((entry) => entry.id === linkEntry.id), false)

  const duplicateProject = records.createProject('精确配置项目')
  const duplicatePayload = {
    module: 'limiter', title: '重复测试配置', summary: '相同摘要',
    preferences: { amount: 150 }, resultText: '相同结果',
  }
  const firstCopy = records.addRecordToProject(duplicatePayload, duplicateProject.id, { name: '重复配置', note: '相同备注' })
  assert.ok(firstCopy)
  assert.equal(records.removeRecordFromProject(firstCopy.id, duplicateProject.id), true)
  assert.ok(records.addRecordToProject(duplicatePayload, duplicateProject.id, { name: '重复配置', note: '相同备注' }))
  const duplicateLink = records.getRecoveryEntries().find((entry) => entry.kind === 'record-project-link'
    && entry.projectId === duplicateProject.id)
  assert.ok(duplicateLink)
  page.onShow()
  const modalCountBeforeDuplicate = platform.calls.modals.length
  page.restoreEntry({ currentTarget: { dataset: { id: duplicateLink.id } } })
  assert.equal(platform.calls.modals.length, modalCountBeforeDuplicate,
    'an exact same-project record is recognized without a conflict prompt')
  assert.equal(records.getProjectRecords(duplicateProject.id).length, 1)
  assert.equal(records.getRecoveryEntries().some((entry) => entry.id === duplicateLink.id), false)

  const missingProject = records.createProject('待恢复项目')
  const missingRecord = records.addRecordToProject({
    module: 'limiter', title: '待恢复配置', summary: '待恢复摘要',
    preferences: { amount: 200 }, resultText: '待恢复结果',
  }, missingProject.id, { name: '待恢复配置', note: '保留备注' })
  assert.ok(missingRecord)
  assert.equal(records.removeRecordFromProject(missingRecord.id, missingProject.id), true)
  assert.equal(records.deleteProject(missingProject.id), true)
  page.onShow()
  const missingRow = page.data.recoveryEntries.find((entry) => entry.kind === 'record-project-link'
    && entry.title === '待恢复配置')
  assert.equal(missingRow.projectName, '待恢复项目')
  assert.equal(missingRow.canRestoreDirectly, false)
  assert.match(missingRow.restoreError, /请先恢复项目/)
  assert.equal(JSON.stringify(missingRow).includes(missingProject.id), false)

  const favoritePayload = {
    module: 'limiter', title: '收藏旧内容', summary: '收藏摘要',
    preferences: { amount: 300 }, resultText: '收藏结果',
  }
  const firstFavorite = records.saveFavoriteSnapshot(favoritePayload)
  assert.ok(firstFavorite)
  assert.equal(records.removeFavorite(firstFavorite.id), true)
  assert.ok(records.saveFavoriteSnapshot(favoritePayload), 're-saving the same favorite creates the current copy')
  const favoriteEntry = records.getRecoveryEntries().find((entry) => entry.kind === 'favorite')
  assert.ok(favoriteEntry)
  page.onShow()
  page.restoreEntry({ currentTarget: { dataset: { id: favoriteEntry.id } } })
  assert.equal(records.getFavorites().length, 1, 'restoring an identical favorite does not create a duplicate')
  assert.equal(records.getRecoveryEntries().some((entry) => entry.id === favoriteEntry.id), false)
  assert.equal(platform.calls.toasts.at(-1).title, '已有相同收藏，保留现有收藏')

  const oldFavorite = records.saveFavoriteSnapshot({
    module: 'limiter', title: '历史收藏', summary: '历史摘要',
    preferences: { amount: 400 }, resultText: '历史结果',
  })
  assert.ok(oldFavorite)
  assert.equal(records.removeFavorite(oldFavorite.id), true)
  assert.ok(records.saveFavoriteSnapshot({
    module: 'limiter', title: '新收藏', summary: '新摘要',
    preferences: { amount: 400 }, resultText: '新结果',
  }))
  const divergentEntry = records.getRecoveryEntries().find((entry) => entry.kind === 'favorite'
    && entry.snapshot.preferences.amount === 400)
  assert.ok(divergentEntry)
  page.onShow()
  page.restoreEntry({ currentTarget: { dataset: { id: divergentEntry.id } } })
  assert.equal(records.getFavorites().length, 2, 'the divergent older favorite remains recoverable without adding a duplicate')
  assert.ok(records.getRecoveryEntries().some((entry) => entry.id === divergentEntry.id))
  assert.equal(platform.calls.toasts.at(-1).title, '已有相同参数的收藏，旧内容仍保留在回收站。')

  function sharedLinkMetadataRestore(updatedMetadata, expectConflict) {
    const sharedPlatform = createMemoryPlatform(new Map([
      [keys.schema, 4], [keys.projects, []], [keys.records, []],
      [keys.favorites, []], [keys.recovery, []],
    ]))
    const sharedContext = loadRecordsAndRecoveryPage(sharedPlatform)
    const a = sharedContext.records.createProject('共享项目甲')
    const b = sharedContext.records.createProject('共享项目乙')
    const payload = {
      module: 'limiter', title: '共享计算', summary: '同一计算摘要',
      preferences: { amount: 500 }, resultText: '同一计算结果',
    }
    const originalShared = sharedContext.records.addRecordToProject(payload, a.id, { name: 'X配置', note: 'X备注' })
    assert.ok(originalShared)
    const savedForB = sharedContext.records.addRecordToProject(payload, b.id, { name: 'B配置', note: 'B备注' })
    assert.equal(savedForB.id, originalShared.id)
    assert.equal(sharedContext.records.removeRecordFromProject(originalShared.id, a.id), true)
    assert.ok(sharedContext.records.addRecordToProject(payload, a.id, updatedMetadata))
    const currentShared = sharedContext.records.getRecordById(originalShared.id)
    const bBefore = structuredClone(sharedContext.records.getProjectRecordView(currentShared, b.id))
    const aBefore = structuredClone(sharedContext.records.getProjectRecordView(currentShared, a.id))
    const recovery = sharedContext.records.getRecoveryEntries().find((entry) => (
      entry.kind === 'record-project-link' && entry.projectId === a.id
    ))
    assert.ok(recovery)
    sharedContext.page.onShow()
    sharedContext.page.restoreEntry({ currentTarget: { dataset: { id: recovery.id } } })
    if (!expectConflict) {
      assert.equal(sharedPlatform.calls.modals.length, 0, 'restoring an identical X configuration is deduplicated')
      assert.equal(sharedContext.records.getRecoveryEntries().some((entry) => entry.id === recovery.id), false)
      assert.equal(sharedContext.records.getRecords().length, 1)
      assert.equal(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), a.id).title, 'X配置')
      assert.deepEqual(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), b.id), bBefore)
      return { conflict: false, records: 1, bUnchanged: true }
    }

    const conflict = sharedPlatform.calls.modals.at(-1)
    assert.equal(conflict.title, '项目中已有不同记录')
    conflict.success({ confirm: false })
    assert.ok(sharedContext.records.getRecoveryEntries().some((entry) => entry.id === recovery.id),
      'cancelling X/Y metadata conflict preserves its recovery copy')
    assert.deepEqual(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), a.id), aBefore)
    assert.deepEqual(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), b.id), bBefore)
    sharedContext.page.restoreEntry({ currentTarget: { dataset: { id: recovery.id } } })
    sharedPlatform.calls.modals.at(-1).success({ confirm: true })
    const restoredA = sharedContext.records.getProjectRecords(a.id)
    const restoredB = sharedContext.records.getProjectRecords(b.id)
    assert.equal(restoredA.length, 2)
    assert.equal(restoredB.length, 1)
    assert.equal(restoredB[0].id, originalShared.id)
    assert.deepEqual(sharedContext.records.getProjectRecordView(restoredB[0], b.id), bBefore,
      'independent recovery does not change B record or metadata')
    const independentX = restoredA.find((record) => record.id !== originalShared.id)
    assert.ok(independentX)
    assert.equal(independentX.resultText, '同一计算结果')
    assert.equal(sharedContext.records.getProjectRecordView(independentX, a.id).title, 'X配置')
    assert.equal(sharedContext.records.getProjectRecordView(independentX, a.id).projectNote, 'X备注')
    assert.equal(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), a.id).title, 'Y配置')
    assert.equal(sharedContext.records.getProjectRecordView(sharedContext.records.getRecordById(originalShared.id), a.id).projectNote, 'Y备注')
    return { conflict: true, recordsInA: restoredA.length, recordsInB: restoredB.length, bUnchanged: true }
  }

  const metadataConflict = sharedLinkMetadataRestore({ name: 'Y配置', note: 'Y备注' }, true)
  const identicalSharedRestore = sharedLinkMetadataRestore({ name: 'X配置', note: 'X备注' }, false)
  return {
    linkCard: { project: linkRow.projectName, config: linkRow.title, summary: linkRow.summary, note: linkRow.projectNote },
    independentRestore: { records: projectRecords.length, oldIdChanged: independentRecord.id !== original.id },
    exactDuplicate: { records: records.getProjectRecords(duplicateProject.id).length, recoveryCopyCleared: true },
    missingProject: missingRow.restoreError,
    identicalFavorite: { favorites: 1, recoveryCopyCleared: true },
    divergentFavorite: { favorites: 2, recoveryCopyKept: true },
    sharedMetadataConflict: metadataConflict,
    identicalSharedRestore,
  }
}

const recoveryWxml = require('node:fs').readFileSync(path.join(__dirname, '../pages/projects/recovery.wxml'), 'utf8')
assert.match(recoveryWxml, /历史迁移备份/)
assert.match(recoveryWxml, /item\.canRestoreDirectly \|\| item\.kind === 'legacy-recent'/)
assert.match(recoveryWxml, /class="recovery-link-project">项目 · \{\{item\.projectName\}\}/)
assert.match(recoveryWxml, /item\.projectNote/)
assert.doesNotMatch(recoveryWxml, /item\.projectId/)
assert.ok(recoveryWxml.indexOf('wx:if="{{item.restoreError}}"') < recoveryWxml.indexOf('class="recovery-action-row"'),
  'project snapshot errors appear above the actions row without crowding permanent deletion')
assert.match(recoveryWxml, /wx:if="\{\{item\.canRestore\}\}"[^>]*>恢复此备份/)
assert.match(recoveryWxml, /item\.restoreError \|\| '此备份暂不可恢复。'/)
const legacyFlow = runLegacyMigrationAndRollback()
const projectRecovery = runProjectRecoveryRenameAndInvalidSnapshot()
const emptyFlow = runFreshStartWithEmptyBackup()
const eligibility = runBackupEligibilityAndMigratedCounts()
const recordRecovery = runRecordLinkAndFavoriteRecoveryPage()
console.log(JSON.stringify({ legacyFlow, projectRecovery, emptyFlow, eligibility, recordRecovery }, null, 2))
