'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createSplProjectData, createSplProjectMethods } = require('../pages/spl/spl-project')
const { createGainProjectData, createGainProjectMethods } = require('../pages/gain-structure/gain-project')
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
        getRecordByPayload: () => assert.fail('编辑时应优先按记录 ID 读取'),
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
