'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createSplProjectData, createSplProjectMethods } = require('../pages/spl/spl-project')
const { createGainProjectData, createGainProjectMethods } = require('../pages/gain-structure/gain-project')
const { createProjectSave } = require('../pages/common/project-save')
const { getProjectRecordView } = require('../utils/records')

for (const [moduleKey, createData, createMethods] of [
  ['spl', createSplProjectData, createSplProjectMethods],
  ['gainStructure', createGainProjectData, createGainProjectMethods],
]) {
  test(`${moduleKey} 项目重试、筛选与编辑记录`, () => {
    const projects = [{ id: 'a', name: 'A 厅', updatedAt: 1 }, { id: 'b', name: 'B 厅', updatedAt: 2 }]
    const payload = { module: moduleKey, title: '工具结果', preferences: { input: 1 }, resultText: '完整结果' }
    const record = {
      ...payload, id: 'edited', projectIds: ['b'],
      projectMetadata: { b: { name: '项目内名称', note: '原备注', savedAt: 30 } },
    }
    let reads = 0
    let overlay
    const page = {
      ...createMethods({
        wx: { getSystemInfoSync: () => ({ windowHeight: 740 }) },
        vibrate() {},
        getWorkspaceSnapshot(options) {
          assert.deepEqual(options, { forceRefresh: true })
          if (++reads === 1) throw new Error('storage unavailable')
          return { ok: true, projects }
        },
        getRecordById: id => id === record.id ? record : null,
        getRecordByPayload: (_payload, options) => {
          assert.deepEqual(options, { projectId: 'b' })
          return null
        },
        getProjectRecordView,
      }),
      data: { ...createData(), canUseResultActions: true, hasValidResult: true },
      setData(patch) { Object.assign(this.data, patch) },
      getRecordPayload: () => payload,
      openPageContainerOverlay(key) { overlay = key },
      _resultEditorSession: { recordId: record.id },
      _inputRevision: 12,
    }
    assert.ok(page.openProjectSheet())
    assert.equal(overlay, moduleKey === 'spl' ? undefined : 'project')
    assert.equal(page._projectKeyboardBaselineHeight, 740)
    assert.equal(page.data.projectLoadState, 'error')
    assert.ok(page.refreshProjects())
    assert.equal(page.data.projectLoadState, 'ready')
    assert.equal(page._projectSnapshotForSave.signature, JSON.stringify(payload))
    assert.equal(page._projectSnapshotForSave.revision, 12)
    payload.preferences.input = 2
    assert.equal(page._projectSnapshotForSave.payload.preferences.input, 1)

    page._lastProjectTarget = projects[0]
    page.setData({ projectTargetId: 'a', projectTargetName: 'A 厅' })
    const search = { detail: { value: ' b ' } }
    if (moduleKey === 'spl') {
      const dataset = { projectRevision: page.data.projectRevision, projectEpisode: 0 }
      search.currentTarget = { dataset }
      assert.equal(page.onProjectSearch(search), false)
      assert.equal(page.data.projectTargetId, 'a')
      dataset.projectEpisode = page.data.projectKeyboardEpisode
    }
    page.onProjectSearch(search)
    assert.deepEqual(page.data.projectItems, [{ id: 'b', name: 'B 厅' }])
    assert.equal(page.data.projectTargetId, '')
    assert.equal(page._lastProjectTarget, null)
    assert.equal(page.chooseProject({ currentTarget: { dataset: { id: 'a' } } }), false)
    assert.ok(page.chooseProject({ currentTarget: { dataset: { id: 'b' } } }))
    assert.equal(page.data.projectConfigName, '项目内名称')
    assert.equal(page.data.projectConfigNote, '原备注')
    assert.equal(page.data.projectPreview.resultText, moduleKey === 'spl' ? '完整结果' : '')
    assert.equal(reads, 2)
  })
}

test('项目弹窗优先读取目标项目同参数配置，源记录仅作同项目回退', () => {
  const payload = { module: 'cable', title: '工具结果', preferences: { power: 150 }, resultText: '完整结果' }
  const source = {
    ...payload, id: 'source-a', projectIds: ['a'],
    projectMetadata: { a: { name: '源项目配置', note: '源备注', savedAt: 10 } },
  }
  const target = {
    ...payload, id: 'target-b', projectIds: ['b'],
    projectMetadata: { b: { name: '目标项目配置', note: '目标备注', savedAt: 20 } },
  }
  let lookupOptions
  const projectSave = createProjectSave({
    getProjectRecordView,
    getRecordById: id => id === source.id ? source : null,
    getRecordByPayload: (_payload, options) => {
      lookupOptions = options
      return options.projectId === 'b' ? target : null
    },
  })
  const targetState = projectSave.getProjectRecordMetadataState(payload, 'b', source.id)
  assert.deepEqual(lookupOptions, { projectId: 'b' })
  assert.equal(targetState.record.id, target.id)
  assert.equal(targetState.name, '目标项目配置')
  assert.equal(targetState.note, '目标备注')

  const sourceFallback = projectSave.getProjectRecordMetadataState(payload, 'a', source.id)
  assert.equal(sourceFallback.record.id, source.id)
  assert.equal(sourceFallback.name, '源项目配置')
  assert.equal(sourceFallback.note, '源备注')
})

test('线缆编辑后在项目弹窗保存到已有同参配置，名称备注与写入记录一致', () => {
  const oldWx = global.wx
  const oldPage = global.Page
  const storage = new Map()
  const routes = []
  global.wx = new Proxy({
    getStorageSync: key => storage.has(key) ? structuredClone(storage.get(key)) : '',
    setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
    removeStorageSync: key => storage.delete(key),
    canIUse: () => true,
    setNavigationBarTitle() {},
    navigateTo: ({ url }) => routes.push(url),
    navigateBack() {},
    showToast() {},
    showActionSheet() {},
    showModal() {},
    getWindowInfo: () => ({ windowHeight: 800 }),
    getSystemInfoSync: () => ({ windowHeight: 800, screenHeight: 800 }),
    vibrateShort() {},
  }, { get: (target, key) => key in target ? target[key] : (() => {}) })
  global.Page = definition => { global.__projectSavePage = definition }
  const loadPage = (name, options = {}) => {
    const filename = require.resolve(`../pages/${name}`)
    delete require.cache[filename]
    global.__projectSavePage = null
    require(filename)
    const definition = global.__projectSavePage
    const page = {
      ...definition,
      data: structuredClone(definition.data),
      setData(patch, done) { Object.assign(this.data, patch); done?.() },
    }
    page.onLoad?.(options)
    page.onShow?.()
    return page
  }
  const records = require('../utils/records')
  const changePower = (page, value) => {
    page.onInput({ currentTarget: { dataset: { field: 'constantPowerText' } }, detail: { value } })
    page.onInputBlur()
  }

  try {
    const project = records.createProject('目标厅')
    const sourceTool = loadPage('cable/cable')
    const source = records.addRecordToProject(sourceTool.getRecordPayload(), project.id, { name: 'X 原配置', note: 'X 原备注' })
    const targetTool = loadPage('cable/cable')
    changePower(targetTool, '150')
    const target = records.addRecordToProject(targetTool.getRecordPayload(), project.id, { name: 'Y 现有配置', note: 'Y 现有备注' })
    assert.notEqual(source.id, target.id)
    assert.equal(records.getRecordByPayload(targetTool.getRecordPayload(), { projectId: project.id }).id, target.id)
    assert.equal(records.getRecordByPayload(targetTool.getRecordPayload(), { projectId: 'missing' }), null)

    const detail = loadPage('records/project', { id: project.id })
    detail.onProjectItemTap({ currentTarget: { dataset: { id: source.id } } })
    const [route, query = ''] = routes.at(-1).split('?')
    assert.equal(route, '/pages/cable/cable')
    const editor = loadPage('cable/cable', Object.fromEntries(new URLSearchParams(query)))
    changePower(editor, '150')
    editor.saveToActiveProject()
    editor.selectProjectTarget({ currentTarget: { dataset: { id: project.id } } })
    assert.equal(editor.data.projectConfigName, 'Y 现有配置')
    assert.equal(editor.data.projectConfigNote, 'Y 现有备注')
    assert.equal(editor.saveProjectTarget(), true)

    assert.equal(records.getRecords().length, 2)
    assert.deepEqual(records.getProjectRecords(project.id).map(record => record.id), [target.id, source.id])
    const savedTarget = records.getProjectRecordView(records.getRecordById(target.id), project.id)
    assert.equal(savedTarget.title, 'Y 现有配置')
    assert.equal(savedTarget.projectNote, 'Y 现有备注')
    const report = loadPage('records/report', { id: project.id })
    assert.deepEqual(report.reportSource.records.map(record => record.id), [target.id, source.id])

    editor.closeProjectDialog(true)
    assert.equal(editor.saveEditorContext({ currentTarget: { dataset: { saveAs: 'true' } } }), true)
    assert.equal(records.getRecords().length, 3, 'explicit Save As still creates its own record')
    const afterSaveAsTarget = records.getProjectRecordView(records.getRecordById(target.id), project.id)
    assert.equal(afterSaveAsTarget.title, 'Y 现有配置')
    assert.equal(afterSaveAsTarget.projectNote, 'Y 现有备注')
  } finally {
    global.wx = oldWx
    global.Page = oldPage
  }
})
