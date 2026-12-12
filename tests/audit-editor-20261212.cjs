'use strict'

const assert = require('node:assert/strict')
const { test, beforeEach } = require('node:test')

const payload = {
  module: 'cable', title: '定压广播', summary: '100 m', resultText: '原结果',
  preferences: { mode: 'constant', environment: 'indoor', constantPowerText: '100', constantDistanceText: '100' },
}
let records, storage, sheet, modal, toast, route, backs

beforeEach(() => {
  storage = new Map()
  sheet = modal = toast = route = null
  backs = 0
  global.wx = {
    getStorageSync: key => storage.has(key) ? structuredClone(storage.get(key)) : '',
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    canIUse: key => key === 'page-container',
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

function openPage(path, params) {
  let definition
  global.Page = page => { definition = page }
  const entry = require.resolve('../pages/' + path)
  delete require.cache[entry]
  require(entry)
  const page = {
    ...definition,
    data: structuredClone(definition.data),
    setData(data, done) { Object.assign(this.data, data); done?.() },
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
  return openPage('projects/favorite-detail', { id })
}

function editPower(value) {
  openFavorite().openWorkingCopy()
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

test('收藏管理弹窗失败不移除，确认后才移入回收站', () => {
  const page = openFavorite()
  page.openManageMenu()
  choose('移入回收站')
  modal.fail()
  assert.match(toast, /失败|无法/)
  assert.equal(records.getFavorites().length, 1)
  assert.equal(backs, 0)
  page.openManageMenu()
  choose('移入回收站')
  modal.success({ confirm: true })
  assert.equal(records.getFavorites().length, 0)
  assert.equal(records.getRecoveryEntries()[0].kind, 'favorite')
  assert.equal(backs, 1)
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
