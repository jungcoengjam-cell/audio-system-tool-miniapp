function isValidRecoveryProjectSnapshot(snapshot) {
  return Boolean(snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
    && typeof snapshot.id === 'string' && snapshot.id.trim()
    && typeof snapshot.name === 'string' && snapshot.name.trim())
}

function createRecordMigration(runtime) {
  const {
    ACTIVE_PROJECT_KEY,
    FAVORITES_KEY,
    MIGRATION_BACKUPS_KEY,
    MIGRATION_JOURNAL_KEY,
    PROJECTS_KEY,
    RECORDS_KEY,
    RECOVERY_KEY,
    STORAGE_SCHEMA_KEY,
    STORAGE_SCHEMA_VERSION,
    captureStorageSnapshot,
    cloneStorageValue,
    createId,
    Date,
    isPlainObject,
    makeIndependentDataSnapshot,
    normalizeFavorite,
    normalizeProject,
    normalizeRecord,
    readRawStorageValue,
    readRawStorageValueDirect,
    readValueResult,
    removeStorageValue,
    resetNormalizedState,
    state,
    storageValueCache,
    snapshotsEqual,
    writeRawSnapshot,
    writeValue,
    invalidateNormalizedSources,
  } = runtime

  const RETIREMENT_MARKER_KEY = 'audioTool.projectWiringRetirement.v1'
  const PROJECT_WIRING_VIEW_KEY = 'audioTool.projectWiring.view.v1'
  const TOOL_VISIBILITY_KEY = 'audioTool.toolVisibility.v1'
  let projectWiringRetirementComplete = false
  const projectStorageCleanupPending = new Set()

  function withoutProjectWiring(value) {
    if (!isPlainObject(value) || !Object.prototype.hasOwnProperty.call(value, 'wiringSchedule')) return null
    const copy = { ...value }
    delete copy.wiringSchedule
    return copy
  }

  function stripRows(rows, mapRow) {
    if (!Array.isArray(rows)) return { value: rows, changed: false }
    let changed = false
    const value = rows.map((row) => {
      const copy = mapRow(row)
      if (copy !== row) changed = true
      return copy
    })
    return { value, changed }
  }

  function stripProjectRows(rows) {
    return stripRows(rows, (project) => withoutProjectWiring(project) || project)
  }

  function stripProjectRecoveryRows(rows) {
    return stripRows(rows, (entry) => {
      if (!isPlainObject(entry) || entry.kind !== 'project') return entry
      const snapshot = withoutProjectWiring(entry.snapshot)
      return snapshot ? { ...entry, snapshot } : entry
    })
  }

  function sanitizeLoadedProjectStorage(projects, recoveryEntries) {
    for (const [key, rows, strip] of [
      [PROJECTS_KEY, projects, stripProjectRows],
      [RECOVERY_KEY, recoveryEntries, stripProjectRecoveryRows],
    ]) {
      const cleaned = strip(rows)
      if (!cleaned.changed && !projectStorageCleanupPending.has(key)) continue
      const saved = writeValue(key, cleaned.value)
      storageValueCache.set(key, cleaned.value)
      if (saved) projectStorageCleanupPending.delete(key)
      else projectStorageCleanupPending.add(key)
    }
  }

  function stripMigrationBackupWiring(value) {
    if (!isPlainObject(value) || value.version !== 1 || !Array.isArray(value.entries)) return { value, changed: false }
    const entries = stripRows(value.entries, (backup) => {
      if (!isPlainObject(backup) || !isPlainObject(backup.storage)) return backup
      const storage = { ...backup.storage }
      let changed = false
      for (const [key, strip] of [
        [PROJECTS_KEY, stripProjectRows],
        [RECOVERY_KEY, stripProjectRecoveryRows],
      ]) {
        const snapshot = storage[key]
        if (!isPlainObject(snapshot) || snapshot.present !== true) continue
        const result = strip(snapshot.value)
        if (result.changed) {
          storage[key] = { ...snapshot, value: result.value }
          changed = true
        }
      }
      return changed ? { ...backup, storage } : backup
    })
    return entries.changed ? { value: { ...value, entries: entries.value }, changed: true }
      : { value, changed: false }
  }

  function retireProjectWiringData() {
    if (projectWiringRetirementComplete) return true
    const schemaResult = readRawStorageValue(STORAGE_SCHEMA_KEY)
    if (!schemaResult.ok) return false
    const storedSchemaVersion = schemaResult.present ? Number(schemaResult.value) : 1
    if (!Number.isSafeInteger(storedSchemaVersion) || storedSchemaVersion < 1
      || storedSchemaVersion > STORAGE_SCHEMA_VERSION) return false

    const marker = readRawStorageValueDirect(RETIREMENT_MARKER_KEY)
    if (marker.ok && marker.present && marker.value === 1) {
      projectWiringRetirementComplete = true
      return true
    }

    let complete = true
    let projectDataChanged = false
    for (const [key, strip] of [
      [PROJECTS_KEY, stripProjectRows],
      [RECOVERY_KEY, stripProjectRecoveryRows],
      [MIGRATION_BACKUPS_KEY, stripMigrationBackupWiring],
    ]) {
      const result = readRawStorageValue(key)
      if (!result.ok) {
        complete = false
        continue
      }
      if ((key === PROJECTS_KEY || key === RECOVERY_KEY) && projectStorageCleanupPending.has(key)) {
        complete = false
        continue
      }
      if (result.present) {
        const cleaned = strip(result.value)
        if (cleaned.changed) {
          if (key !== MIGRATION_BACKUPS_KEY) projectDataChanged = true
          if (!writeValue(key, cleaned.value)) {
            complete = false
          } else if (key === PROJECTS_KEY || key === RECOVERY_KEY) projectStorageCleanupPending.delete(key)
        }
      }
    }

    const viewPreference = readRawStorageValueDirect(PROJECT_WIRING_VIEW_KEY)
    if (!viewPreference.ok || (viewPreference.present && !removeStorageValue(PROJECT_WIRING_VIEW_KEY))) complete = false
    const visibility = readRawStorageValueDirect(TOOL_VISIBILITY_KEY)
    if (!visibility.ok) complete = false
    else if (isPlainObject(visibility.value) && visibility.value.version === 1
      && Array.isArray(visibility.value.hiddenToolIds)
      && visibility.value.hiddenToolIds.includes('projectWiring')
      && !writeValue(TOOL_VISIBILITY_KEY, {
        ...visibility.value,
        hiddenToolIds: visibility.value.hiddenToolIds.filter((id) => id !== 'projectWiring'),
      })) complete = false

    if (projectDataChanged) invalidateNormalizedSources()
    if (!complete || !writeValue(RETIREMENT_MARKER_KEY, 1)) return false
    projectWiringRetirementComplete = true
    return true
  }

  function getMigrationBackupEntries() {
    const result = readRawStorageValue(MIGRATION_BACKUPS_KEY)
    if (!result.ok) return null
    if (!result.present) return []
    return result.value?.version === 1 && Array.isArray(result.value.entries) ? result.value.entries : null
  }

  function readCurrentSchemaVersion() {
    const result = readRawStorageValue(STORAGE_SCHEMA_KEY)
    if (!result.ok) return { ok: false, error: '读取项目数据版本失败，请重试。' }
    const version = result.present ? Number(result.value) : 1
    if (!Number.isSafeInteger(version) || version < 1) {
      return { ok: false, error: '项目数据版本格式异常，已阻止写入。' }
    }
    if (version > STORAGE_SCHEMA_VERSION) {
      return { ok: false, error: `项目数据来自较新版本（${version}），当前版本仅允许只读访问。` }
    }
    return { ok: true, version }
  }

  function isHealthyV4Data(projectRows, recordRows, favoriteRows, recoveryRows) {
    const validUniqueIds = (items) => Array.isArray(items)
      && items.every((item) => typeof item?.id === 'string' && item.id)
      && new Set(items.map((item) => item.id)).size === items.length
    const validRecoveryKinds = new Set(['project', 'record', 'favorite', 'record-project-link', 'legacy-recent'])
    return validUniqueIds(projectRows)
      && projectRows.every((item) => normalizeProject(item))
      && validUniqueIds(recordRows)
      && recordRows.every((item) => normalizeRecord(item) && Array.isArray(item.projectIds)
        && item.projectIds.length > 0 && item.favorite !== true)
      && validUniqueIds(favoriteRows)
      && favoriteRows.every((item) => normalizeFavorite(item))
      && validUniqueIds(recoveryRows)
      && recoveryRows.every((entry) => isPlainObject(entry) && validRecoveryKinds.has(entry.kind)
        && isPlainObject(entry.snapshot) && typeof entry.snapshot.id === 'string' && entry.snapshot.id
        && typeof entry.targetId === 'string' && entry.targetId)
  }

  function isHealthyV4Snapshot(snapshot) {
    const rows = (key, absentValue) => snapshot[key].present ? snapshot[key].value : absentValue
    return isHealthyV4Data(
      rows(PROJECTS_KEY, undefined),
      rows(RECORDS_KEY, undefined),
      rows(FAVORITES_KEY, undefined),
      rows(RECOVERY_KEY, []),
    )
  }

  function getBackupRestoreInfo(backup, allowEmpty = false) {
    if (!isPlainObject(backup) || backup.version !== 1 || typeof backup.id !== 'string' || !backup.id) {
      return { ok: false, error: '备份内容结构不完整或格式异常，暂不可恢复。' }
    }
    const snapshot = backup?.storage
    if (!isValidRawMigrationSnapshot(snapshot)) {
      return { ok: false, error: '备份内容结构不完整或格式异常，暂不可恢复。' }
    }
    const empty = hasNoCollectionData(snapshot)
    if (empty && !allowEmpty) return { ok: false, empty: true, error: '此备份没有可恢复的历史资料。' }
    const snapshotSchema = snapshot[STORAGE_SCHEMA_KEY]
    const sourceVersion = snapshotSchema.present ? Number(snapshotSchema.value) : 1
    const metadataVersion = Number(backup.schemaVersionBefore)
    if (!Number.isSafeInteger(sourceVersion) || sourceVersion < 1
      || (Number.isSafeInteger(metadataVersion) && metadataVersion > STORAGE_SCHEMA_VERSION)
      || sourceVersion > STORAGE_SCHEMA_VERSION) {
      return { ok: false, error: '备份来自较新或无法识别的数据版本，当前版本暂不可恢复。' }
    }
    if (sourceVersion === STORAGE_SCHEMA_VERSION) {
      return isHealthyV4Snapshot(snapshot)
        ? { ok: true, countSnapshot: snapshot, empty }
        : { ok: false, error: '备份资料格式异常，暂不可恢复。' }
    }
    const migrated = makeIndependentDataSnapshot({ storage: snapshot })
    if (!migrated || !isHealthyV4Data(
      migrated[PROJECTS_KEY], migrated[RECORDS_KEY], migrated[FAVORITES_KEY], migrated[RECOVERY_KEY],
    )) return { ok: false, error: '旧版备份无法完成数据迁移，暂不可恢复。' }
    return { ok: true, countSnapshot: migrated, migrated, empty }
  }

  function completeStorageMigration(backupId) {
    const entries = getMigrationBackupEntries()
    if (!entries) {
      state.error = '迁移备份格式异常，已阻止项目数据写入。'
      return false
    }
    const backup = entries.find((item) => item?.id === backupId && item.version === 1)
    if (!backup) {
      state.error = '找不到迁移前备份，已阻止项目数据写入。'
      return false
    }
    const restoreInfo = getBackupRestoreInfo(backup, true)
    if (!restoreInfo.ok) {
      state.error = restoreInfo.error
      return false
    }
    const next = restoreInfo.migrated || makeIndependentDataSnapshot(backup)
    if (!next) {
      state.error = '现有项目数据格式需要人工检查；原始数据与备份均已保留。'
      return false
    }
    next[PROJECTS_KEY] = stripProjectRows(next[PROJECTS_KEY]).value
    next[RECOVERY_KEY] = stripProjectRecoveryRows(next[RECOVERY_KEY]).value
    const writeSnapshot = Object.fromEntries(Object.entries(next).map(([key, value]) => [key, { present: true, value }]))
    if (!writeRawSnapshot(writeSnapshot)) {
      state.error = '项目数据迁移未完成；原始备份已保留，请重试。'
      return false
    }
    invalidateNormalizedSources()
    if (!removeStorageValue(MIGRATION_JOURNAL_KEY)) {
      state.error = '项目数据已迁移，但迁移状态未能清理；请重试读取。'
      return false
    }
    return true
  }

  function ensureStorageSchema() {
    state.error = ''
    const journalResult = readRawStorageValue(MIGRATION_JOURNAL_KEY)
    if (!journalResult.ok) {
      state.error = '读取项目数据迁移状态失败，请重试。'
      return false
    }
    if (journalResult.present) {
      if (journalResult.value?.version !== 1 || typeof journalResult.value.backupId !== 'string') {
        state.error = '项目数据迁移状态格式异常，已阻止写入。'
        return false
      }
      const schemaState = readCurrentSchemaVersion()
      if (!schemaState.ok) {
        state.error = schemaState.error
        return false
      }
      const completed = completeStorageMigration(journalResult.value.backupId)
      if (completed) retireProjectWiringData()
      return completed
    }

    const schemaState = readCurrentSchemaVersion()
    if (!schemaState.ok) {
      state.error = schemaState.error
      return false
    }
    const storedSchemaVersion = schemaState.version
    if (storedSchemaVersion === STORAGE_SCHEMA_VERSION) {
      const projects = readValueResult(PROJECTS_KEY, undefined)
      const records = readValueResult(RECORDS_KEY, undefined)
      const favorites = readValueResult(FAVORITES_KEY, undefined)
      const recovery = readValueResult(RECOVERY_KEY, undefined)
      if (!projects.ok || !records.ok || !favorites.ok || !recovery.ok) {
        state.error = '本地数据读取失败，请重试。'
        return false
      }
      const projectRows = projects.value
      const recordRows = records.value
      const favoriteRows = favorites.value
      const recoveryRows = recovery.value === undefined ? [] : recovery.value
      if (!isHealthyV4Data(projectRows, recordRows, favoriteRows, recoveryRows)) {
        state.error = '项目、计算记录或收藏数据格式异常；已阻止写入，原始数据仍保留。'
        return false
      }
      sanitizeLoadedProjectStorage(projectRows, recoveryRows)
      retireProjectWiringData()
      return true
    }

    const storageKeys = [STORAGE_SCHEMA_KEY, PROJECTS_KEY, RECORDS_KEY, FAVORITES_KEY, RECOVERY_KEY, ACTIVE_PROJECT_KEY]
    const captured = captureStorageSnapshot(storageKeys)
    if (!captured.ok) {
      state.error = '读取完整项目数据失败，已阻止迁移。'
      return false
    }
    if (isClearlyEmptySnapshot(captured.values)) {
      const next = makeIndependentDataSnapshot({ storage: captured.values })
      const writeSnapshot = Object.fromEntries(Object.entries(next).map(([key, value]) => [key, { present: true, value }]))
      if (!writeRawSnapshot(writeSnapshot)) {
        state.error = '空白项目数据初始化未完成，请重试。'
        return false
      }
      invalidateNormalizedSources()
      return true
    }
    const entries = getMigrationBackupEntries()
    if (!entries) {
      state.error = '迁移备份格式异常，已阻止项目数据写入。'
      return false
    }
    const sameBackup = entries.find((item) => item?.migration === 'independent-favorites-v1'
      && item.schemaVersionBefore === storedSchemaVersion
      && JSON.stringify(item.storage) === JSON.stringify(captured.values))
    let backup = sameBackup
    if (!backup) {
      backup = {
        id: createId('storage-backup'),
        version: 1,
        migration: 'independent-favorites-v1',
        schemaVersionBefore: storedSchemaVersion,
        createdAt: Date.now(),
        storage: captured.values,
      }
      if (!writeValue(MIGRATION_BACKUPS_KEY, { version: 1, entries: [backup, ...entries] })) {
        state.error = '创建迁移前备份失败；项目数据未修改。'
        return false
      }
    }
    if (!writeValue(MIGRATION_JOURNAL_KEY, { version: 1, backupId: backup.id })) {
      state.error = '保存项目数据迁移状态失败；原始数据与备份均已保留。'
      return false
    }
    const completed = completeStorageMigration(backup.id)
    if (completed) retireProjectWiringData()
    return completed
  }

  function getStorageMigrationBackups() {
    const schemaState = readCurrentSchemaVersion()
    if (!schemaState.ok) return { ok: false, error: schemaState.error, backups: [] }
    const entries = getMigrationBackupEntries()
    if (!entries) return { ok: false, error: '读取迁移备份失败或备份格式异常。', backups: [] }
    const backups = []
    for (const entry of entries) {
      if (!isPlainObject(entry) || entry.version !== 1) continue
      const restoreInfo = getBackupRestoreInfo(entry)
      if (restoreInfo.empty) continue
      const countSnapshot = restoreInfo.ok ? restoreInfo.countSnapshot : null
      backups.push({
        id: entry.id,
        migration: entry.migration,
        schemaVersionBefore: entry.schemaVersionBefore,
        createdAt: entry.createdAt,
        isRollbackPoint: entry.migration === 'restore-rollback-v1',
        canRestore: restoreInfo.ok,
        restoreError: restoreInfo.ok ? '' : restoreInfo.error,
        countsKnown: restoreInfo.ok,
        projectCount: countSnapshot ? snapshotArrayLength(countSnapshot, PROJECTS_KEY) : null,
        recordCount: countSnapshot ? snapshotArrayLength(countSnapshot, RECORDS_KEY) : null,
        favoriteCount: countSnapshot ? snapshotArrayLength(countSnapshot, FAVORITES_KEY) : null,
        recoveryCount: countSnapshot ? snapshotArrayLength(countSnapshot, RECOVERY_KEY) : null,
      })
    }
    return {
      ok: true,
      error: '',
      backups,
    }
  }

  function snapshotArrayLength(snapshot, key) {
    const item = snapshot?.[key]
    if (Array.isArray(item)) return item.length
    return !item || item.present !== true ? 0 : Array.isArray(item.value) ? item.value.length : null
  }

  function isValidRawMigrationSnapshot(snapshot) {
    const keys = [STORAGE_SCHEMA_KEY, PROJECTS_KEY, RECORDS_KEY, FAVORITES_KEY, RECOVERY_KEY, ACTIVE_PROJECT_KEY]
    return isPlainObject(snapshot) && keys.every((key) => (
      isPlainObject(snapshot[key])
        && typeof snapshot[key].present === 'boolean'
        && (snapshot[key].present
          ? snapshot[key].value !== undefined && cloneStorageValue(snapshot[key].value) !== null
          : snapshot[key].value === undefined)
    )) && Object.keys(snapshot).every((key) => keys.includes(key))
      && (!snapshot[ACTIVE_PROJECT_KEY].present || typeof snapshot[ACTIVE_PROJECT_KEY].value === 'string')
  }

  function hasNoCollectionData(snapshot) {
    for (const key of [PROJECTS_KEY, RECORDS_KEY, FAVORITES_KEY, RECOVERY_KEY]) {
      const item = snapshot[key]
      if (item.present && (!Array.isArray(item.value) || item.value.length)) return false
    }
    return true
  }

  function isClearlyEmptySnapshot(snapshot) {
    return isValidRawMigrationSnapshot(snapshot) && hasNoCollectionData(snapshot)
  }

  function restoreStorageMigrationBackup(backupId, onFailure) {
    const fail = (message) => {
      if (typeof onFailure === 'function') onFailure(message)
      return false
    }
    const schemaState = readCurrentSchemaVersion()
    if (!schemaState.ok) return fail(schemaState.error)
    const entries = getMigrationBackupEntries()
    if (!entries) return fail('历史迁移备份格式异常，当前内容未更改。')
    const previousBackups = { version: 1, entries }
    const selected = entries.find((entry) => entry?.id === backupId && entry?.version === 1)
    if (!selected) return fail('找不到可恢复的历史迁移备份。')
    const restoreInfo = getBackupRestoreInfo(selected)
    if (!restoreInfo.ok) return fail(restoreInfo.error)
    const cleanedBackups = stripMigrationBackupWiring({ version: 1, entries })
    const backup = cleanedBackups.value.entries.find((entry) => entry?.id === backupId && entry?.version === 1)
    if (!backup) return fail('找不到可恢复的历史迁移备份。')
    const journalBefore = readRawStorageValue(MIGRATION_JOURNAL_KEY)
    if (!journalBefore.ok) return fail('读取迁移状态失败，当前内容未更改。')
    const current = captureStorageSnapshot([...Object.keys(backup.storage), MIGRATION_JOURNAL_KEY])
    if (!current.ok) return fail('读取当前数据失败，当前内容未更改。')
    const currentSnapshot = Object.fromEntries(Object.keys(backup.storage).map((key) => [key, current.values[key]]))
    if (currentSnapshot[PROJECTS_KEY].present) {
      currentSnapshot[PROJECTS_KEY] = {
        ...currentSnapshot[PROJECTS_KEY],
        value: stripProjectRows(currentSnapshot[PROJECTS_KEY].value).value,
      }
    }
    if (currentSnapshot[RECOVERY_KEY].present) {
      currentSnapshot[RECOVERY_KEY] = {
        ...currentSnapshot[RECOVERY_KEY],
        value: stripProjectRecoveryRows(currentSnapshot[RECOVERY_KEY].value).value,
      }
    }
    const currentRollbackSnapshot = {
      ...current.values,
      [PROJECTS_KEY]: currentSnapshot[PROJECTS_KEY],
      [RECOVERY_KEY]: currentSnapshot[RECOVERY_KEY],
    }
    const needsRollbackPoint = !isClearlyEmptySnapshot(currentSnapshot)
    let nextBackups = cleanedBackups.value
    let rollbackPoint = null
    if (needsRollbackPoint) {
      const currentSchema = currentSnapshot[STORAGE_SCHEMA_KEY]
      rollbackPoint = {
        id: createId('storage-rollback'),
        version: 1,
        migration: 'restore-rollback-v1',
        schemaVersionBefore: currentSchema?.present ? Number(currentSchema.value) || STORAGE_SCHEMA_VERSION : STORAGE_SCHEMA_VERSION,
        createdAt: Date.now(),
        storage: currentSnapshot,
      }
      nextBackups = {
        version: 1,
        entries: [rollbackPoint, ...cleanedBackups.value.entries.filter((entry) => entry?.migration !== 'restore-rollback-v1')],
      }
    }
    const backupListChanged = cleanedBackups.changed || needsRollbackPoint
    if (backupListChanged && !writeValue(MIGRATION_BACKUPS_KEY, nextBackups, true)) {
      return fail(needsRollbackPoint
        ? '本地存储空间不足或写入失败，无法保留当前数据的回退点；当前内容未覆盖，请清理空间后重试。'
        : '更新历史迁移备份失败，当前内容未更改。')
    }
    const restorePreviousBackupList = (keepCurrentRollbackPoint = false) => {
      if (!backupListChanged) return true
      if (!keepCurrentRollbackPoint || !rollbackPoint) {
        return writeValue(MIGRATION_BACKUPS_KEY, previousBackups, true)
      }
      const keepSelectedRollback = selected.migration === 'restore-rollback-v1' ? selected : null
      const entriesToKeep = [rollbackPoint]
      if (keepSelectedRollback) entriesToKeep.push(keepSelectedRollback)
      entriesToKeep.push(...entries.filter((entry) => entry?.migration !== 'restore-rollback-v1'))
      return writeValue(MIGRATION_BACKUPS_KEY, { version: 1, entries: entriesToKeep }, true)
    }
    const snapshotMatchesStorage = (snapshot) => {
      const stored = captureStorageSnapshot(Object.keys(snapshot))
      return stored.ok && snapshotsEqual(stored.values, snapshot)
    }
    const restoreCurrentSnapshot = () => {
      if (snapshotMatchesStorage(currentRollbackSnapshot)) return true
      writeRawSnapshot(currentRollbackSnapshot, {
        allowMigrationError: true,
        rollbackSnapshot: currentRollbackSnapshot,
      })
      return snapshotMatchesStorage(currentRollbackSnapshot)
    }
    const restoreFailed = !writeRawSnapshot(backup.storage, {
      allowMigrationError: true,
      rollbackSnapshot: currentSnapshot,
    }) || !removeStorageValue(MIGRATION_JOURNAL_KEY)
    if (restoreFailed) {
      const currentRestored = restoreCurrentSnapshot()
      restorePreviousBackupList(!currentRestored)
      return fail('备份恢复未完成；请检查当前内容和最近回退点。')
    }
    state.error = ''
    projectStorageCleanupPending.clear()
    resetNormalizedState()
    ;[STORAGE_SCHEMA_KEY, RECORDS_KEY, PROJECTS_KEY, FAVORITES_KEY, RECOVERY_KEY, ACTIVE_PROJECT_KEY]
      .forEach((key) => storageValueCache.delete(key))
    return true
  }

  return { ensureStorageSchema, getStorageMigrationBackups, restoreStorageMigrationBackup, retireProjectWiringData }
}

module.exports = { createRecordMigration, isValidRecoveryProjectSnapshot }
