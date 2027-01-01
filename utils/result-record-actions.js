const {
  addRecordToProject,
  createProject,
  getFavoriteByPayload,
  getWorkspaceSnapshot,
  toggleFavorite,
} = require('./records')
const { vibrate } = require('./haptics')
const {
  discardResultEditor,
  isEditorDirty,
  markEditorSaved,
  prepareEditorSave,
  reconcilePendingEditorSave,
  setEditorDirty,
} = require('./result-record-context')

const ACTION_SHEET_LIMIT = 6

function getPayload(page) {
  return typeof page.getRecordPayload === 'function' ? page.getRecordPayload() : null
}

function getLookupPayload(page) {
  return typeof page.getRecordLookupPayload === 'function'
    ? page.getRecordLookupPayload()
    : getPayload(page)
}

function showToast(title) {
  if (typeof wx.showToast === 'function') wx.showToast({ title, icon: 'none' })
}

function showProjectChoices(projects, onSelect, { create, cancel, isCurrent } = {}) {
  const show = (start, previous) => {
    const slots = ACTION_SHEET_LIMIT - (previous ? 1 : 0) - (create ? 1 : 0)
    const hasNext = projects.length - start > slots
    const end = start + slots - (hasNext ? 1 : 0)
    const actions = projects.slice(start, end).map(({ id, name }) => ({
      label: name, run: () => onSelect(id, name),
    }))
    if (previous) actions.push({ label: '上一页项目', run: previous })
    if (hasNext) actions.push({ label: '下一页项目', run: () => show(end, () => show(start, previous)) })
    if (create) actions.push({ label: '新建项目并保存', run: create })
    wx.showActionSheet({
      itemList: actions.map((action) => action.label),
      success: ({ tapIndex }) => {
        if (isCurrent && !isCurrent()) return
        const action = actions[tapIndex]
        if (action) action.run()
        else cancel?.()
      },
      fail: cancel,
    })
  }
  show(0)
}

function promptNewProject(title, isCurrent, onCreate, finish) {
  wx.showModal({
    title,
    content: '',
    editable: true,
    placeholderText: '例如：三楼会议室',
    confirmText: '创建',
    success: ({ confirm, content }) => {
      if (!confirm || !isCurrent()) return finish(false)
      const project = createProject(content)
      if (!project) {
        showToast(content?.trim() ? '新建失败，请检查本地存储' : '请输入项目名称')
        return finish(false)
      }
      onCreate(project.id, project.name)
    },
    fail: () => {
      showToast('无法打开新建项目弹窗，请重试')
      finish(false)
    },
  })
}

function syncPageFavorite(page) {
  const payload = getLookupPayload(page)
  const currentFavorite = Boolean(payload && getFavoriteByPayload(payload))
  if (page.data.currentFavorite !== currentFavorite) page.setData({ currentFavorite })
  setEditorDirty(page)
  return currentFavorite
}

function togglePageFavorite(page) {
  const payload = getPayload(page)
  if (!payload) return

  const wasFavorite = Boolean(getFavoriteByPayload(payload))
  const record = toggleFavorite(payload)
  const currentFavorite = Boolean(record?.favorite)
  if (wasFavorite && currentFavorite) {
    showToast('取消收藏失败，原收藏仍然保留')
    return false
  }
  if (wasFavorite && !record) {
    const remainingFavorite = getFavoriteByPayload(payload)
    page.setData({ currentFavorite: Boolean(remainingFavorite) })
    vibrate('medium')
    showToast(remainingFavorite ? '已移除一条，仍有相同收藏' : '已取消收藏')
    return true
  }
  if (!record) {
    showToast('保存失败，请检查本地存储')
    return
  }
  page.setData({ currentFavorite })
  vibrate('medium')
  showToast(currentFavorite ? '已收藏常用' : '已取消收藏')
}

function saveEditorRecord(page, saveAs = false, onComplete = () => {}) {
  let session = page?._resultEditorSession
  if (!session || page._editorSavePending) return false
  const initialPayload = getPayload(page)
  const payloadSignature = serializePayload(initialPayload)
  if (!initialPayload || !payloadSignature) {
    showToast('当前结果尚未完成，暂时无法保存')
    onComplete(false)
    return false
  }
  if (session.pendingSave && session.pendingSave.payloadSignature !== payloadSignature) {
    if (!reconcilePendingEditorSave(page)) {
      showToast('上次保存已完成或仍在同步，请先重试保存状态')
      onComplete(false, null, { sessionPersistenceError: true })
      return false
    }
    session = page._resultEditorSession
  }
  let pendingSave = session.pendingSave || null
  const effectiveSaveAs = pendingSave ? pendingSave.saveAs : saveAs === true
  const isExistingRecord = session.sourceKind === 'project-record' && Boolean(session.recordId)
  if (isExistingRecord && !effectiveSaveAs && !pendingSave && !isEditorDirty(page)) {
    showToast('内容未更改')
    onComplete(true, { unchanged: true })
    return true
  }

  page._editorSavePending = true
  const requestId = (page._editorSaveRequestId || 0) + 1
  page._editorSaveRequestId = requestId
  const isPending = () => page._editorSavePending && page._editorSaveRequestId === requestId
  const finish = (success, record, details) => {
    if (!isPending()) return
    page._editorSavePending = false
    onComplete(success, record, details)
  }
  const snapshot = getFreshWorkspace()
  if (!snapshot) return finish(false)
  const originProjectExists = Boolean(session.projectId
    && snapshot.projects.some((project) => project.id === session.projectId))
  const sourceRecord = session.recordId
    ? snapshot.records.find((record) => record.id === session.recordId)
    : null
  const originRecordExists = Boolean(sourceRecord)
  const invalidOrigin = Boolean(session.projectId && !originProjectExists)
    || Boolean(session.sourceKind === 'project-record' && session.recordId && !originRecordExists)
    || Boolean(session.resumeBaselineLocked === true && session.sourceKind === 'project-record'
      && originProjectExists && sourceRecord && !sourceRecord.projectIds?.includes(session.projectId))
  const resumedInvalidOrigin = session.resumeBaselineLocked === true && invalidOrigin

  if (pendingSave) {
    const committed = snapshot.records.find((record) => record.editorSaveToken === pendingSave.token)
    if (committed) {
      const sessionSaved = reconcilePendingEditorSave(page)
      showToast(sessionSaved ? '记录已保存，编辑状态已同步' : '记录已保存；编辑状态同步失败，请重试')
      return finish(sessionSaved, committed, { recordPersisted: true, sessionPersistenceError: !sessionSaved })
    }
  }

  const saveToProject = (projectId, projectName) => {
    if (!isPending()) return
    if (!isSaveCurrent(page, () => true, payloadSignature)) {
      showToast('输入内容已变化，请等待计算完成后重试')
      return finish(false)
    }
    const operationSaveAs = Boolean(page._resultEditorSession?.pendingSave?.saveAs
      || effectiveSaveAs || invalidOrigin)
    const preparedSave = prepareEditorSave(page, projectId, payloadSignature, operationSaveAs)
    if (!preparedSave) {
      showToast('编辑状态同步失败，未创建项目记录，请重试')
      return finish(false, null, { sessionPersistenceError: true, recordPersisted: false })
    }
    const options = {
      ...(!operationSaveAs && preparedSave.recordId ? { recordId: preparedSave.recordId } : {}),
      ...(operationSaveAs ? { saveAs: true } : {}),
      saveToken: preparedSave.token,
    }
    const saved = addRecordToProject(JSON.parse(payloadSignature), projectId, undefined, options)
    if (!saved) {
      showToast('保存失败，输入内容已保留，请重试')
      return finish(false)
    }
    const sessionSaved = markEditorSaved(page, saved, { saveAs: operationSaveAs, projectId })
    vibrate('medium')
    if (sessionSaved) showToast(operationSaveAs ? '已另存为独立记录' : `已保存到${projectName || '项目'}`)
    else showToast('记录已保存；编辑状态同步失败，请重试以完成同步')
    finish(sessionSaved, saved, { recordPersisted: true, sessionPersistenceError: !sessionSaved })
  }
  if (pendingSave) {
    const target = snapshot.projects.find((item) => item.id === pendingSave.projectId)
    if (!target || invalidOrigin) {
      if (!reconcilePendingEditorSave(page)) {
        showToast('上次保存状态无法核对，编辑草稿仍保留')
        return finish(false, null, { sessionPersistenceError: true })
      }
      session = page._resultEditorSession
      pendingSave = null
    } else {
      saveToProject(target.id, target.name)
      return true
    }
  }
  const intendedProjectId = session.projectId || ''
  const intendedProject = intendedProjectId
    ? snapshot.projects.find((item) => item.id === intendedProjectId)
    : null
  if (intendedProject && !resumedInvalidOrigin) {
    saveToProject(intendedProject.id, intendedProject.name)
    return true
  }

  if (snapshot.projects.length) {
    showProjectChoices(snapshot.projects, saveToProject, { isCurrent: isPending, cancel: () => finish(false) })
  } else {
    promptNewProject('新建项目并保存', () => isSaveCurrent(page, isPending, payloadSignature), saveToProject, finish)
  }
  return true
}

function navigateBackFromEditor(page) {
  if (page?.data?.editorGuardSupported && page.data.editorGuardArmed) {
    page._editorGuardClosingForNavigation = true
    page._editorNavigationPending = true
    page.setData({ editorGuardArmed: false })
    return true
  }
  wx.navigateBack()
  return true
}

function armEditorGuard(page) {
  if (!page?.data?.editorGuardSupported || !page._resultEditorSession) return false
  page.setData({ editorGuardArmed: true })
  return true
}

function requestEditorLeave(page, options = {}) {
  const session = page?._resultEditorSession
  if (!session) {
    wx.navigateBack()
    return true
  }
  if (!isEditorDirty(page)) {
    navigateBackFromEditor(page)
    return true
  }
  if (page._editorLeavePromptPending) return true
  page._editorLeavePromptPending = true
  const settlePrompt = () => { page._editorLeavePromptPending = false }
  const cancelNativeLeave = () => {
    settlePrompt()
    if (options.nativeBack) armEditorGuard(page)
  }
  wx.showActionSheet({
    itemList: ['保存并退出', '放弃更改', '留在此页'],
    success: ({ tapIndex }) => {
      if (tapIndex === 0) {
        saveEditorRecord(page, false, (saved) => {
          if (!saved) return cancelNativeLeave()
          settlePrompt()
          navigateBackFromEditor(page)
        })
      } else if (tapIndex === 1) {
        settlePrompt()
        if (!discardResultEditor(page)) {
          showToast('恢复原临时输入失败，请重试')
          if (options.nativeBack) armEditorGuard(page)
          return
        }
        navigateBackFromEditor(page)
      } else cancelNativeLeave()
    },
    fail: cancelNativeLeave,
  })
  return true
}

function serializePayload(payload) {
  try {
    return JSON.stringify(payload)
  } catch (error) {
    return ''
  }
}

function isPageVisible(page) {
  if (page._pageVisible === false) return false
  if (typeof getCurrentPages === 'function') {
    try {
      const pages = getCurrentPages()
      return Array.isArray(pages) && pages.length > 0 && pages[pages.length - 1] === page
    } catch (error) {
      return false
    }
  }
  return true
}

function isSaveCurrent(page, isCurrent, payloadSignature) {
  if (!isCurrent() || !isPageVisible(page)) return false
  const currentPayload = getPayload(page)
  return Boolean(currentPayload && serializePayload(currentPayload) === payloadSignature)
}

function showReadFailure() {
  showToast('读取项目列表失败，请检查本地存储后重试')
}

function getFreshWorkspace() {
  const snapshot = getWorkspaceSnapshot({ forceRefresh: true })
  if (snapshot.ok === false) {
    showReadFailure()
    return null
  }
  return snapshot
}

function addPageToActiveProject(page, isCurrent = () => true) {
  if (page?._resultEditorSession?.sourceKind === 'project-draft'
    || page?._resultEditorSession?.sourceKind === 'project-record') {
    return saveEditorRecord(page, false)
  }
  if (page._projectSavePending || !isCurrent() || !isPageVisible(page)) return false
  const initialPayload = getPayload(page)
  const payloadSignature = serializePayload(initialPayload)
  if (!initialPayload || !payloadSignature) return false

  const requestId = (page._projectSaveRequestId || 0) + 1
  page._projectSaveRequestId = requestId
  page._projectSavePending = true
  const payload = JSON.parse(payloadSignature)

  const isRequestActive = () => page._projectSaveRequestId === requestId && page._projectSavePending
  const finish = () => {
    if (isRequestActive()) page._projectSavePending = false
  }
  const failIfStale = () => {
    if (!isRequestActive()) return true
    if (!isSaveCurrent(page, isCurrent, payloadSignature)) {
      if (isPageVisible(page)) showToast('\u4fdd\u5b58\u5185\u5bb9\u5df2\u53d8\u5316\uff0c\u8bf7\u91cd\u65b0\u9009\u62e9')
      finish()
      return true
    }
    return false
  }
  const writeToProject = (project) => {
    if (!addRecordToProject(payload, project.id)) {
      showToast('\u4fdd\u5b58\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u672c\u5730\u5b58\u50a8')
      return finish()
    }
    vibrate('medium')
    showToast('\u5df2\u52a0\u5165' + project.name)
    finish()
  }
  const confirmSaveToProject = (projectId, selectedName) => {
    if (failIfStale()) return
    wx.showModal({
      title: '\u786e\u8ba4\u4fdd\u5b58\u4f4d\u7f6e',
      content: '\u5c06\u5f53\u524d\u7ed3\u679c\u4fdd\u5b58\u5230\u201c' + selectedName + '\u201d\u5417\uff1f',
      confirmText: '\u4fdd\u5b58',
      cancelText: '\u53d6\u6d88',
      success: ({ confirm }) => {
        if (!confirm) return finish()
        if (failIfStale()) return
        const snapshot = getFreshWorkspace()
        if (!snapshot) return finish()
        const project = snapshot.projects.find((item) => item.id === projectId)
        if (!project) {
          showToast('\u76ee\u6807\u9879\u76ee\u5df2\u4e0d\u5b58\u5728\uff0c\u8bf7\u91cd\u65b0\u9009\u62e9')
          return finish()
        }
        if (project.name !== selectedName) {
          showToast('\u9879\u76ee\u540d\u79f0\u5df2\u53d8\u66f4\uff0c\u8bf7\u91cd\u65b0\u9009\u62e9')
          return finish()
        }
        writeToProject(project)
      },
      fail: () => {
        showToast('无法打开保存确认弹窗，请重试')
        finish()
      },
    })
  }
  const createAndSave = () => promptNewProject('新建现场项目',
    () => !failIfStale() && getFreshWorkspace(), confirmSaveToProject, finish)
  const snapshot = getFreshWorkspace()
  if (!snapshot) {
    finish()
    return false
  }
  if (snapshot.projects.length) {
    showProjectChoices(snapshot.projects, confirmSaveToProject, {
      create: createAndSave, cancel: finish, isCurrent: () => !failIfStale(),
    })
  } else createAndSave()
  return true
}

module.exports = {
  addPageToActiveProject,
  armEditorGuard,
  navigateBackFromEditor,
  requestEditorLeave,
  saveEditorRecord,
  showProjectChoices,
  syncPageFavorite,
  togglePageFavorite,
}
