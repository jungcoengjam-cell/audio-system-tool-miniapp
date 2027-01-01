'use strict'

const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')

const payload = {
  module: 'cable', title: '定压广播', summary: '100 m', resultText: '原结果',
  preferences: { mode: 'constant', environment: 'indoor', constantPowerText: '100', constantDistanceText: '100' },
}
let records, storage, sheet, modal, toast, route, backs, setAttempts, writeFailure

beforeEach(() => {
  storage = new Map()
  sheet = modal = toast = route = null
  backs = 0
  setAttempts = new Map()
  writeFailure = null
  global.wx = {
    getStorageSync: key => storage.has(key) ? structuredClone(storage.get(key)) : '',
    setStorageSync: (key, value) => {
      const attempt = (setAttempts.get(key) || 0) + 1
      setAttempts.set(key, attempt)
      if (writeFailure?.key === key && writeFailure.attempt === attempt) {
        writeFailure = null
        throw new Error(`injected write failure: ${key}`)
      }
      storage.set(key, structuredClone(value))
    },
    removeStorageSync: key => storage.delete(key),
    canIUse: key => key === 'page-container',
    setNavigationBarTitle() {},
    navigateTo({ url }) { route = url },
    navigateBack() { backs++ },
    showToast({ title }) { toast = title },
    showActionSheet(options) {
      assert(options.itemList.length <= 6)
      sheet = options
    },
    showModal(options) {
      assert(Array.from(options.confirmText).length <= 4, options.confirmText)
      modal = options
    },
  }
  for (const path of ['records', 'result-record-actions', 'result-record-context']) {
    delete require.cache[require.resolve('../utils/' + path)]
  }
  records = require('../utils/records')
})

function failOnWrite(key, offset = 1) {
  writeFailure = { key, attempt: (setAttempts.get(key) || 0) + offset }
}

function openPage(path, params) {
  let definition
  global.Page = page => { definition = page }
  const entry = require.resolve('../pages/' + path)
  delete require.cache[entry]
  require(entry)
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(data, done) {
      for (const [key, value] of Object.entries(data)) {
        const nested = key.match(/^(projects|favorites)\[(\d+)\]\.(\w+)$/)
        if (nested) this.data[nested[1]][Number(nested[2])][nested[3]] = value
        else this.data[key] = value
      }
      done?.()
    },
  }
  page.onLoad?.(params)
  page.onShow()
  return page
}

function choose(label) {
  const tapIndex = sheet.itemList.indexOf(label)
  assert.notEqual(tapIndex, -1, label)
  const selection = sheet
  sheet = null
  selection.success({ tapIndex })
}

function openFavorite() {
  const { id } = records.toggleFavorite(payload)
  const page = openPage('projects/projects')
  page.onTabTap({ currentTarget: { dataset: { index: 1 } } })
  return { page, event: { currentTarget: { dataset: { list: 'favorites', id, index: 0 } } } }
}

function swipeFavorite(page, event, dx = -60, dy = 0) {
  const touch = (x, y) => ({ ...event, touches: [{ clientX: x, clientY: y }] })
  page.onListSwipeStart(touch(200, 50))
  page.onListSwipeMove(touch(200 + dx, 50 + dy))
  page.onListSwipeEnd()
}

function editPower(value) {
  const { page: favorites, event } = openFavorite()
  favorites.openFavorite(event)
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const page = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  const input = value => {
    page.onInput({ currentTarget: { dataset: { field: 'constantPowerText' } }, detail: { value } })
    page.onInputBlur()
  }
  const saveAndLeave = () => {
    page.onEditorNavigationBeforeLeave()
    page.onEditorNavigationAfterLeave()
    choose('保存并退出')
  }
  input(value)
  saveAndLeave()
  return { page, input, saveAndLeave }
}

function makeSharedCableFixture() {
  const projectA = records.createProject('共享编辑 A')
  const projectB = records.createProject('共享编辑 B')
  assert(projectA && projectB)
  records.updateProject(projectA.id, { notes: 'A 项目备注' })
  records.updateProject(projectB.id, { notes: 'B 项目备注' })
  const first = records.addRecordToProject(payload, projectA.id, { name: 'A 方案名称', note: 'A 记录备注' })
  const second = records.addRecordToProject(payload, projectB.id, { name: 'B 方案名称', note: 'B 记录备注' })
  assert(first && second)
  assert.equal(first.id, second.id, 'initial same-signature project saves keep the shared identity')
  return { projectA, projectB, recordId: first.id }
}

function openProjectCableEditor(projectId, recordId) {
  const projectPage = openPage('records/project', { id: projectId })
  projectPage.onProjectItemTap({ currentTarget: { dataset: { id: recordId } } })
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const page = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  return { page, projectPage, sessionId: page._resultEditorSessionId }
}

function changeCablePower(page, value) {
  page.onInput({ currentTarget: { dataset: { field: 'constantPowerText' } }, detail: { value } })
  page.onInputBlur()
}

test('编辑跨项目共享记录时仅拆分当前项目并刷新其方案信息', () => {
  const originalNow = Date.now
  let now = 1798727200000
  Date.now = () => ++now
  try {
    const fixture = makeSharedCableFixture()
    const beforeRecord = records.getRecordById(fixture.recordId)
    const beforeProjects = records.getProjects()
    const beforeA = beforeProjects.find(item => item.id === fixture.projectA.id)
    const beforeB = beforeProjects.find(item => item.id === fixture.projectB.id)
    const { page, sessionId } = openProjectCableEditor(fixture.projectA.id, fixture.recordId)
    changeCablePower(page, '150')
    page.saveEditorContext()

    const afterA = records.getProjects().find(item => item.id === fixture.projectA.id)
    const afterB = records.getProjects().find(item => item.id === fixture.projectB.id)
    const [editedRecord] = records.getProjectRecords(fixture.projectA.id)
    const [originalForB] = records.getProjectRecords(fixture.projectB.id)
    assert.notEqual(editedRecord.id, beforeRecord.id)
    assert.equal(editedRecord.preferences.constantPowerText, '150')
    assert.equal(originalForB.id, beforeRecord.id)
    assert.equal(originalForB.preferences.constantPowerText, '100')
    assert.deepEqual(originalForB, {
      ...beforeRecord,
      projectIds: [fixture.projectB.id],
      projectMetadata: { [fixture.projectB.id]: beforeRecord.projectMetadata[fixture.projectB.id] },
    }, 'the source record retains its other project data and original timestamps')
    assert.equal(editedRecord.projectIds.length, 1)
    assert.equal(editedRecord.projectIds[0], fixture.projectA.id)
    assert.equal(editedRecord.projectMetadata[fixture.projectA.id].name, 'A 方案名称')
    assert.equal(editedRecord.projectMetadata[fixture.projectA.id].note, 'A 记录备注')
    assert.equal(editedRecord.projectMetadata[fixture.projectA.id].savedAt, editedRecord.updatedAt)
    assert(editedRecord.projectMetadata[fixture.projectA.id].savedAt > beforeRecord.projectMetadata[fixture.projectA.id].savedAt)
    assert.equal(afterA.notes, 'A 项目备注')
    assert.equal(afterB.notes, 'B 项目备注')
    assert(afterA.updatedAt > beforeA.updatedAt)
    assert.equal(afterB.updatedAt, beforeB.updatedAt)

    const refreshedA = openPage('records/project', { id: fixture.projectA.id })
    const refreshedB = openPage('records/project', { id: fixture.projectB.id })
    assert.equal(refreshedA.rawRecords[0].id, editedRecord.id)
    assert.equal(refreshedA.rawRecords[0].preferences.constantPowerText, '150')
    assert.equal(refreshedA.rawRecords[0].title, 'A 方案名称')
    assert.equal(refreshedA.rawRecords[0].projectNote, 'A 记录备注')
    assert.equal(refreshedA.rawRecords[0].updatedAt, editedRecord.updatedAt)
    assert.equal(refreshedB.rawRecords[0].id, beforeRecord.id)
    assert.equal(refreshedB.rawRecords[0].preferences.constantPowerText, '100')
    assert.equal(refreshedB.rawRecords[0].title, 'B 方案名称')
    assert.equal(refreshedB.rawRecords[0].projectNote, 'B 记录备注')
    const context = require('../utils/result-record-context')
    assert.equal(context.getSession(sessionId).recordId, editedRecord.id)
    assert.equal(context.getSession(sessionId).pendingSave, undefined)
  } finally {
    Date.now = originalNow
  }
})

test('共享记录拆分回滚后可重试，提交后中断恢复不会重复写入', () => {
  const fixture = makeSharedCableFixture()
  const originalRecords = structuredClone(storage.get('audioTool.records.v1'))
  const originalProjects = structuredClone(storage.get('audioTool.projects.v1'))
  const { page, sessionId } = openProjectCableEditor(fixture.projectA.id, fixture.recordId)
  changeCablePower(page, '150')
  const context = require('../utils/result-record-context')
  failOnWrite('audioTool.projects.v1')
  page.saveEditorContext()
  assert.deepEqual(storage.get('audioTool.records.v1'), originalRecords, 'failed project write rolls the new and detached records back')
  assert.deepEqual(storage.get('audioTool.projects.v1'), originalProjects, 'failed project write leaves both project timestamps unchanged')
  const pendingBeforeRetry = context.getSession(sessionId).pendingSave
  assert.equal(pendingBeforeRetry.recordId, fixture.recordId)
  assert(pendingBeforeRetry.token)

  failOnWrite(context.SESSIONS_KEY)
  page.saveEditorContext()
  const [editedRecord] = records.getProjectRecords(fixture.projectA.id)
  assert.notEqual(editedRecord.id, fixture.recordId)
  assert.equal(records.getRecords().length, 2)
  const persistedPending = context.getSession(sessionId)
  assert.equal(persistedPending.recordId, fixture.recordId, 'the session write failure leaves its retry token pointing at the source record')
  assert.equal(persistedPending.pendingSave.recordId, fixture.recordId)
  assert.equal(persistedPending.pendingSave.token, pendingBeforeRetry.token)

  page.onUnload()
  const [interrupted] = context.getInterruptedSessions().sessions
  assert.equal(interrupted.id, sessionId)
  assert.equal(interrupted.pendingSave.token, pendingBeforeRetry.token)
  assert(context.resumeResultEditor(sessionId))
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const resumed = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  resumed.saveEditorContext()
  assert.equal(records.getRecords().length, 2, 'completed split token is reused after interruption')
  assert.equal(records.getProjectRecords(fixture.projectA.id)[0].id, editedRecord.id)
  assert.equal(records.getProjectRecords(fixture.projectB.id)[0].id, fixture.recordId)
  assert.equal(context.getSession(sessionId).recordId, editedRecord.id)
  assert.equal(context.getSession(sessionId).pendingSave, undefined)
})

test('共享记录编辑会话的项目关联失效后不能覆盖其他项目', () => {
  const fixture = makeSharedCableFixture()
  const { page } = openProjectCableEditor(fixture.projectA.id, fixture.recordId)
  changeCablePower(page, '150')
  assert.equal(records.removeRecordFromProject(fixture.recordId, fixture.projectA.id), true)
  page.saveEditorContext()
  assert.equal(records.getProjectRecords(fixture.projectA.id).length, 0)
  assert.equal(records.getProjectRecords(fixture.projectB.id)[0].id, fixture.recordId)
  assert.equal(records.getProjectRecords(fixture.projectB.id)[0].preferences.constantPowerText, '100')
  assert.match(toast, /保存失败/)
})

test('删除原项目后恢复草稿会解除旧 pending 绑定并独立另存到新目标，失败后可重试', () => {
  const projectA = records.createProject('删除后恢复 A')
  const projectB = records.createProject('删除后恢复 B')
  const sameParametersAt150 = {
    ...payload,
    preferences: { ...payload.preferences, constantPowerText: '150' },
  }
  const original = records.addRecordToProject(payload, projectA.id)
  const existingAtB = records.addRecordToProject(sameParametersAt150, projectB.id)
  assert(original && existingAtB)
  const { page, sessionId } = openProjectCableEditor(projectA.id, original.id)
  changeCablePower(page, '150')
  const context = require('../utils/result-record-context')
  const stalePending = context.prepareEditorSave(page, projectB.id,
    JSON.stringify(page.getRecordPayload()), false)
  assert.equal(stalePending.recordId, original.id)
  assert.equal(stalePending.saveAs, false)

  page.onUnload()
  assert.equal(records.deleteProject(projectA.id), true)
  assert(context.resumeResultEditor(sessionId))
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const resumed = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  resumed.onEditorNavigationBeforeLeave()
  resumed.onEditorNavigationAfterLeave()
  choose('保存并退出')
  assert.deepEqual(sheet.itemList, [projectB.name], 'stale pending save must ask for a valid destination again')
  assert.equal(context.getSession(sessionId).pendingSave, undefined)

  failOnWrite('audioTool.projects.v1')
  choose(projectB.name)
  const retry = context.getSession(sessionId).pendingSave
  assert.equal(retry.saveAs, true)
  assert.equal(retry.recordId, '')
  assert.notEqual(retry.token, stalePending.token)
  assert.deepEqual(records.getProjectRecords(projectB.id).map((record) => record.id), [existingAtB.id])
  assert.equal(records.getRecordById(original.id).preferences.constantPowerText, '100')

  resumed.saveEditorContext()
  assert.deepEqual(sheet.itemList, [projectB.name], 'a failed independent save leaves the user free to choose again')
  choose(projectB.name)
  const savedRows = records.getProjectRecords(projectB.id)
  assert.equal(savedRows.length, 2)
  assert(savedRows.some((record) => record.id === existingAtB.id))
  const independent = savedRows.find((record) => record.id !== existingAtB.id)
  assert(independent)
  assert.equal(independent.preferences.constantPowerText, '150')
  assert.deepEqual(independent.projectIds, [projectB.id])
  assert.equal(records.getRecordById(original.id).preferences.constantPowerText, '100')
  assert.equal(context.getSession(sessionId).pendingSave, undefined)
  resumed.saveEditorContext()
  assert.equal(records.getProjectRecords(projectB.id).length, 2, 'a repeated save after completion must not add another copy')
})

test('恢复草稿发现原项目仍在但记录关联已解除时重新选择并独立保存', () => {
  const fixture = makeSharedCableFixture()
  const { page, sessionId } = openProjectCableEditor(fixture.projectA.id, fixture.recordId)
  changeCablePower(page, '150')
  page.onUnload()
  assert.equal(records.removeRecordFromProject(fixture.recordId, fixture.projectA.id), true)
  const context = require('../utils/result-record-context')
  assert(context.resumeResultEditor(sessionId))
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const resumed = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  resumed.onEditorNavigationBeforeLeave()
  resumed.onEditorNavigationAfterLeave()
  choose('保存并退出')
  assert.deepEqual(sheet.itemList, [fixture.projectA.name, fixture.projectB.name])
  choose(fixture.projectB.name)

  const rowsA = records.getProjectRecords(fixture.projectA.id)
  const rowsB = records.getProjectRecords(fixture.projectB.id)
  assert.equal(rowsA.length, 0, 'resume must not silently restore the old A association')
  assert.equal(rowsB.length, 2)
  assert.equal(rowsB.find((record) => record.id === fixture.recordId).preferences.constantPowerText, '100')
  const independent = rowsB.find((record) => record.id !== fixture.recordId)
  assert(independent)
  assert.equal(independent.preferences.constantPowerText, '150')
  assert.deepEqual(independent.projectIds, [fixture.projectB.id])
})

test('删除原项目后恢复草稿可新建项目并另存为独立记录', () => {
  const projectA = records.createProject('删除后新建 A')
  const original = records.addRecordToProject(payload, projectA.id)
  const { page, sessionId } = openProjectCableEditor(projectA.id, original.id)
  changeCablePower(page, '150')
  page.onUnload()
  assert.equal(records.deleteProject(projectA.id), true)
  const context = require('../utils/result-record-context')
  assert(context.resumeResultEditor(sessionId))
  const [path, query] = route.split('?')
  assert.equal(path, '/pages/cable/cable')
  const resumed = openPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
  resumed.onEditorNavigationBeforeLeave()
  resumed.onEditorNavigationAfterLeave()
  choose('保存并退出')
  assert.equal(modal.title, '新建项目并保存')
  modal.success({ confirm: true, content: '恢复后的新项目' })

  const [target] = records.getProjects()
  const [saved] = records.getProjectRecords(target.id)
  assert.equal(target.name, '恢复后的新项目')
  assert.notEqual(saved.id, original.id)
  assert.equal(saved.preferences.constantPowerText, '150')
  assert.deepEqual(saved.projectIds, [target.id])
  assert.equal(records.getRecordById(original.id).preferences.constantPowerText, '100')
  assert.equal(backs, 1)
})

test('原项目仍在但原记录已删除时独立保存，不复用其他项目同参数记录', () => {
  const projectA = records.createProject('原记录已删除 A')
  const projectB = records.createProject('原记录已删除 B')
  const original = records.addRecordToProject(payload, projectA.id)
  const matchingOther = records.addRecordToProject({
    ...payload,
    preferences: { ...payload.preferences, constantPowerText: '150' },
  }, projectB.id)
  const { page } = openProjectCableEditor(projectA.id, original.id)
  changeCablePower(page, '150')
  assert.equal(records.removeRecord(original.id), true)
  page.saveEditorContext()

  const [savedA] = records.getProjectRecords(projectA.id)
  const [savedB] = records.getProjectRecords(projectB.id)
  assert(savedA)
  assert.notEqual(savedA.id, original.id)
  assert.notEqual(savedA.id, matchingOther.id)
  assert.equal(savedA.preferences.constantPowerText, '150')
  assert.equal(savedB.id, matchingOther.id)
  assert.equal(savedB.preferences.constantPowerText, '150')
})

test('旧重复收藏只移除一条并保留正确的星标状态', () => {
  const page = openPage('cable/cable', {})
  const currentPayload = page.getRecordPayload()
  const first = records.saveFavoriteSnapshot(currentPayload)
  const second = records.saveFavoriteSnapshot(currentPayload, { saveAs: true })
  assert(first && second)
  assert.notEqual(first.id, second.id)
  const removedId = records.getFavoriteByPayload(currentPayload).id
  page.setData({ currentFavorite: true })

  page.toggleCurrentFavorite()
  assert.equal(records.getFavorites().length, 1)
  assert.notEqual(records.getFavorites()[0].id, removedId)
  assert.equal(page.data.currentFavorite, true)
  assert.equal(toast, '已移除一条，仍有相同收藏')
})

test('单项目记录编辑保留身份并刷新项目视图时间', () => {
  const originalNow = Date.now
  let now = 1798727300000
  Date.now = () => ++now
  try {
    const project = records.createProject('单项目编辑')
    records.updateProject(project.id, { notes: '项目备注' })
    const saved = records.addRecordToProject(payload, project.id, { name: '保留方案名', note: '保留记录备注' })
    const beforeRecord = records.getRecordById(saved.id)
    const beforeProject = records.getProjects().find(item => item.id === project.id)
    const { page } = openProjectCableEditor(project.id, saved.id)
    changeCablePower(page, '150')
    page.saveEditorContext()

    const afterRecord = records.getRecordById(saved.id)
    const afterProject = records.getProjects().find(item => item.id === project.id)
    const refreshed = openPage('records/project', { id: project.id })
    assert.equal(afterRecord.id, beforeRecord.id)
    assert.equal(afterRecord.createdAt, beforeRecord.createdAt)
    assert.equal(afterRecord.preferences.constantPowerText, '150')
    assert.equal(afterRecord.projectMetadata[project.id].name, '保留方案名')
    assert.equal(afterRecord.projectMetadata[project.id].note, '保留记录备注')
    assert(afterRecord.projectMetadata[project.id].savedAt > beforeRecord.projectMetadata[project.id].savedAt)
    assert(afterProject.updatedAt > beforeProject.updatedAt)
    assert.equal(refreshed.rawRecords[0].id, saved.id)
    assert.equal(refreshed.rawRecords[0].updatedAt, afterRecord.projectMetadata[project.id].savedAt)
  } finally {
    Date.now = originalNow
  }
})

test('工具页保存同参数到当前项目时复用项目记录及其配置元数据', () => {
  const projectA = records.createProject('工具保存 A')
  const projectB = records.createProject('工具保存 B')
  const initialTool = openPage('cable/cable', {})
  const payload = initialTool.getRecordPayload()
  const first = records.addRecordToProject(payload, projectA.id, { name: 'A 原配置', note: 'A 原备注' })
  const second = records.addRecordToProject(payload, projectB.id, { name: 'B 原配置', note: 'B 原备注' })
  assert.equal(first.id, second.id)

  const editA = openProjectCableEditor(projectA.id, first.id)
  changeCablePower(editA.page, '150')
  editA.page.saveEditorContext()
  const editB = openProjectCableEditor(projectB.id, first.id)
  changeCablePower(editB.page, '150')
  editB.page.saveEditorContext()
  const [recordA] = records.getProjectRecords(projectA.id)
  const [recordB] = records.getProjectRecords(projectB.id)
  assert.notEqual(recordA.id, recordB.id)
  assert.equal(recordA.preferences.constantPowerText, '150')
  assert.equal(recordB.preferences.constantPowerText, '150')

  const tool = openPage('cable/cable', {})
  changeCablePower(tool, '150')
  tool.saveToActiveProject()
  tool.selectProjectTarget({ currentTarget: { dataset: { id: projectA.id } } })
  assert.equal(tool.data.projectConfigName, 'A 原配置')
  assert.equal(tool.data.projectConfigNote, 'A 原备注')
  assert.equal(tool.saveProjectTarget(), true)

  assert.equal(records.getRecords().length, 2)
  assert.deepEqual(records.getProjectRecords(projectA.id).map((item) => item.id), [recordA.id])
  assert.deepEqual(records.getProjectRecords(projectB.id).map((item) => item.id), [recordB.id])
  const savedA = records.getProjectRecordView(records.getRecordById(recordA.id), projectA.id)
  const savedB = records.getProjectRecordView(records.getRecordById(recordB.id), projectB.id)
  assert.equal(savedA.title, 'A 原配置')
  assert.equal(savedA.projectNote, 'A 原备注')
  assert.equal(savedB.title, 'B 原配置')
  assert.equal(savedB.projectNote, 'B 原备注')

  const reportA = openPage('records/report', { id: projectA.id })
  const reportB = openPage('records/report', { id: projectB.id })
  assert.deepEqual(reportA.reportSource.records.map((item) => item.id), [recordA.id])
  assert.deepEqual(reportB.reportSource.records.map((item) => item.id), [recordB.id])
})

test('无有效结果时保留返回提示，修正后可重试保存到已有项目', () => {
  const project = records.createProject('会议室')
  const { page, input, saveAndLeave } = editPower('')
  assert.match(toast, /尚未完成/)
  assert.equal(page._editorLeavePromptPending, false)
  assert.equal(page.data.editorGuardArmed, true)
  assert.equal(backs, 0)
  input('150')
  saveAndLeave()
  choose(project.name)
  assert.equal(backs, 1)
  assert.equal(records.getProjectRecords(project.id)[0].preferences.constantPowerText, '150')
  assert.equal(records.getFavorites()[0].preferences.constantPowerText, '100')
})

test('无项目时新建弹窗失败可重试，成功后只保存一次', () => {
  const { page, saveAndLeave } = editPower('150')
  modal.fail()
  assert.match(toast, /失败|无法/)
  assert.equal(page.data.editorGuardArmed, true)
  assert.equal(records.getProjects().length, 0)
  assert.equal(backs, 0)
  saveAndLeave()
  modal.success({ confirm: true, content: '报告厅' })
  assert.equal(backs, 1)
  assert.equal(records.getProjects()[0].name, '报告厅')
  assert.equal(records.getRecords().length, 1)
})

test('公共保存流程新建弹窗失败可重试，确认项目后才写入记录', () => {
  records.createProject('旧项目')
  const { addPageToActiveProject } = require('../utils/result-record-actions')
  const page = { getRecordPayload: () => payload }
  addPageToActiveProject(page)
  choose('新建项目并保存')
  modal.fail()
  assert.match(toast, /失败|无法/)
  assert.equal(page._projectSavePending, false)
  addPageToActiveProject(page)
  choose('新建项目并保存')
  modal.success({ confirm: true, content: '新项目' })
  assert.equal(records.getRecords().length, 0)
  modal.success({ confirm: true })
  assert.equal(records.getRecords().length, 1)
})

test('收藏左滑完全展开后才可确认移入，取消和失败均保留', () => {
  const { page, event } = openFavorite()
  const markup = require('node:fs').readFileSync(require.resolve('../pages/projects/projects.wxml'), 'utf8')
  assert(!markup.includes('longpress'), '收藏不绑定长按')
  assert(markup.includes('catchtap="confirmRemoveFavorite"'), '删除入口仅绑定点击')
  page.confirmRemoveFavorite(event)
  assert.equal(modal, null)
  swipeFavorite(page, event, -35)
  assert.equal(page.data.favorites[0].swipeOpen, false)
  page.confirmRemoveFavorite(event)
  assert.equal(modal, null, '不足半宽不能删除')
  swipeFavorite(page, event, -20, 40)
  assert.equal(page.data.favorites[0].swipeOpen, false, '竖向滚动不展开')
  swipeFavorite(page, event, -36)
  assert.equal(page.data.favorites[0].swipeOpen, true, '达到半宽即展开')
  swipeFavorite(page, event, 60)
  assert.equal(page.data.favorites[0].swipeOpen, false, '向右滑收起')
  const touch = clientX => ({ ...event, touches: [{ clientX, clientY: 50 }] })
  page.onListSwipeStart(touch(200))
  page.onListSwipeMove(touch(120))
  page.confirmRemoveFavorite(event)
  assert.equal(modal, null, '拖动尚未结束不能删除')
  page.onListSwipeCancel()
  assert.equal(page.data.favorites[0].swipeOpen, false, '手势取消收起')
  swipeFavorite(page, event)
  assert.equal(page.data.favorites[0].swipeOpen, true)
  page.confirmRemoveFavorite({ currentTarget: { dataset: { id: 'other' } } })
  assert.equal(modal, null, '其他行未展开不能删除')
  page.confirmRemoveFavorite(event)
  modal.fail()
  assert.match(toast, /失败|无法/)
  assert.equal(records.getFavorites().length, 1)
  assert.equal(backs, 0)
  assert.equal(page.data.favorites[0].swipeOpen, false)
  swipeFavorite(page, event)
  page.confirmRemoveFavorite(event)
  modal.success({ confirm: false })
  assert.equal(records.getFavorites().length, 1)
  assert.equal(page.data.favorites[0].swipeOpen, false)
  swipeFavorite(page, event)
  page.confirmRemoveFavorite(event)
  modal.success({ confirm: true })
  assert.equal(records.getFavorites().length, 0)
  assert.equal(records.getRecoveryEntries()[0].kind, 'favorite')
  assert.equal(backs, 0)
})

test('项目左滑仅在展开后移入，失败可重试并恢复关联内容', () => {
  const project = records.createProject('现场项目')
  const record = records.addRecordToProject(payload, project.id)
  const favorite = records.saveFavoriteSnapshot(payload)
  const page = openPage('projects/projects')
  const event = { currentTarget: { dataset: { list: 'projects', id: project.id, index: 0 } } }
  const reveal = (dx = -60, dy = 0) => swipeFavorite(page, event, dx, dy)
  const markup = require('node:fs').readFileSync(require.resolve('../pages/projects/projects.wxml'), 'utf8')
  assert(markup.includes('catchtap="confirmRemoveProject"') && !markup.includes('longpress'))
  page.confirmRemoveProject(event)
  assert.equal(modal, null)
  reveal(-35)
  page.confirmRemoveProject(event)
  assert.equal(modal, null, '不足半宽不可删除')
  reveal(-20, 40)
  page.confirmRemoveProject(event)
  assert.equal(modal, null, '竖向滚动不可删除')
  reveal()
  page.confirmRemoveProject(event)
  modal.success({ confirm: false })
  assert.equal(records.getProjects()[0].id, project.id)
  reveal()
  page.confirmRemoveProject(event)
  failOnWrite('audioTool.projects.v1')
  modal.success({ confirm: true })
  assert.match(toast, /失败|无法/)
  assert.equal(records.getProjects()[0].id, project.id)
  assert.equal(records.getRecoveryEntries().length, 0)
  reveal()
  page.confirmRemoveProject(event)
  modal.success({ confirm: true })
  assert.equal(records.getProjects().length, 0)
  assert.equal(records.getFavorites()[0].id, favorite.id)
  const entry = records.getRecoveryEntries().find(item => item.kind === 'project' && item.targetId === project.id)
  assert(entry && records.restoreRecoveryEntry(entry.id))
  assert.equal(records.getProjects()[0].id, project.id)
  assert.equal(records.getProjectRecords(project.id)[0].id, record.id)
})

test('不可载入的历史收藏在原行展开和收起，原始记录不变', () => {
  const { page, event } = openFavorite()
  const [favorite] = records.getFavorites()
  assert(records.removeFavorite(favorite.id))
  const { id } = records.saveFavoriteSnapshot({
    ...payload, module: 'limiter', preferences: { amplifierModel: '历史功放', speakerModel: '历史音箱' },
  })
  page.refresh({ forceRefresh: true })
  event.currentTarget.dataset.id = id
  page.openFavorite(event)
  assert.equal(page.data.favoriteHistory.id, id)
  assert.equal(page.data.favoriteHistory.resultText, payload.resultText)
  assert(page.data.favoriteHistory.reason)
  assert.equal(route, null)
  page.openFavorite(event)
  assert.equal(page.data.favoriteHistory, null)
  assert.equal(records.getFavorites().length, 1)
})

for (const size of [7, 12]) test(`旧记录可前后翻页，取消不写入，恢复到第 ${size} 个项目`, () => {
  storage.set('audioTool.records.v1', [{ ...payload, id: 'old', favorite: false, projectIds: [] }])
  for (let i = 1; i <= size; i++) records.createProject('项目' + i)
  const target = records.getProjects()[size - 1]
  const page = openPage('projects/recovery')
  const { id, kind } = page.data.recoveryEntries[0]
  assert.equal(kind, 'legacy-recent')
  const event = { currentTarget: { dataset: { id } } }
  page.restoreEntry(event)
  const first = sheet.itemList
  choose('下一页项目')
  choose('上一页项目')
  assert.deepEqual(sheet.itemList, first)
  sheet.fail?.()
  assert.equal(records.getRecords().length, 0)
  assert.equal(records.getRecoveryEntries().length, 1)
  page.restoreEntry(event)
  choose('下一页项目')
  if (size === 12) choose('下一页项目')
  choose(target.name)
  const [restored] = records.getRecords()
  assert.deepEqual(restored.projectIds, [target.id])
  assert.deepEqual(restored.preferences, payload.preferences)
  assert.equal(restored.resultText, payload.resultText)
  assert.equal(page.data.recoveryEntries.length, 0)
})

const old = { ...payload, id: 'old', favorite: true }
for (const [label, rows, favorites] of [
  ['记录格式有误', [{ ...old, resultText: '' }], []],
  ['收藏格式有误', [], [{ ...old, preferences: null }]],
  ['收藏 ID 冲突', [], [old, { ...old, resultText: '另一份' }]],
  ['旧收藏与记录冲突', [old], [{ ...old, resultText: '另一份' }]],
]) test(`迁移遇到${label}时保留原始内容与备份`, () => {
  storage.set('audioTool.records.v1', rows)
  storage.set('audioTool.favorites.v1', favorites)
  assert.equal(records.getWorkspaceSnapshot().ok, false)
  assert.deepEqual(storage.get('audioTool.records.v1'), rows)
  assert.deepEqual(storage.get('audioTool.favorites.v1'), favorites)
  assert.equal(records.getStorageMigrationBackups().backups.length, 1)
})
