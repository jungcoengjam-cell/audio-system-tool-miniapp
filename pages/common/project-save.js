function projectChoice({ id, name, venueName }) {
  return venueName ? { id, name, venueName } : { id, name }
}

function filterProjects(projects, search) {
  const keyword = String(search || '').trim().toLocaleLowerCase()
  const items = []
  for (const { id, name, venueName = '' } of projects) {
    const match = keyword ? venueName.toLocaleLowerCase().indexOf(keyword) : -1
    if (match >= 0) {
      const start = Math.max(0, match - 6)
      const end = match + keyword.length + 6
      const venueHint = (start ? '…' : '') + venueName.slice(start, end) + (end < venueName.length ? '…' : '')
      items.push({ id, name, venueHint })
    } else if (!keyword || name.toLocaleLowerCase().includes(keyword)) items.push({ id, name })
  }
  return items
}

function captureProjectResult(payload, revision) {
  const signature = JSON.stringify(payload)
  return { payload: JSON.parse(signature), signature, revision: revision || 0 }
}

function matchesProjectResult(page, frozen) {
  try { return JSON.stringify(page.getRecordPayload()) === frozen.signature } catch (error) { return false }
}

function findProjectSaveRecord(projectId, recordId, getRecordById, findTargetRecord) {
  const targetRecord = findTargetRecord()
  if (targetRecord) return targetRecord
  const sourceRecord = recordId && getRecordById(recordId)
  return sourceRecord?.projectIds?.includes(projectId) ? sourceRecord : null
}

function createProjectSave({ getProjectRecordView, getRecordById, getRecordByPayload, getWorkspaceSnapshot, wx }) {
  function readProjectSnapshot() {
    try { return getWorkspaceSnapshot({ forceRefresh: true }) } catch (error) { return null }
  }

  function getProjectKeyboardHeight(event) {
    const eventHeight = Number(event?.size?.windowHeight)
    if (Number.isFinite(eventHeight) && eventHeight > 0) return eventHeight
    try {
      const info = typeof wx.getWindowInfo === 'function' ? wx.getWindowInfo() : wx.getSystemInfoSync()
      const height = Number(info?.windowHeight)
      return Number.isFinite(height) && height > 0 ? height : 0
    } catch (error) {
      return 0
    }
  }

  function getProjectKeyboardField(event) {
    return event?.currentTarget?.dataset?.projectField || event?.target?.dataset?.projectField || ''
  }

  function getProjectRecordMetadataState(payload, projectId, recordId) {
    const record = findProjectSaveRecord(projectId, recordId, getRecordById,
      () => getRecordByPayload(payload, { projectId }))
    const linked = Boolean(record?.projectIds?.includes(projectId))
    const view = linked ? getProjectRecordView(record, projectId) : null
    const metadata = linked && record?.projectMetadata
      && typeof record.projectMetadata === 'object' && !Array.isArray(record.projectMetadata)
      ? record.projectMetadata[projectId]
      : null
    return {
      record,
      linked,
      hasProjectMetadata: Boolean(view?.hasProjectMetadata),
      name: view?.hasProjectMetadata ? String(view.title || '') : String(payload?.title || ''),
      note: view?.hasProjectMetadata ? String(view.projectNote || '') : '',
      token: JSON.stringify({
        recordId: record?.id || '',
        linked,
        metadata: metadata && typeof metadata === 'object' && !Array.isArray(metadata)
          ? { name: metadata.name, note: metadata.note, savedAt: metadata.savedAt }
          : null,
      }),
    }
  }

  const projectListMethods = {
    refreshProjects() {
      const snapshot = readProjectSnapshot()
      this._projectSnapshot = snapshot
      if (!snapshot || snapshot.ok === false) {
        this.setData({
          projectLoadState: 'error',
          projectError: '项目列表读取失败，请重试。',
          projectItems: [],
        })
        return false
      }
      this.updateProjectList(snapshot.projects || [])
      this.setData({ projectLoadState: 'ready', projectError: '' })
      return true
    },

    updateProjectList(projects = this._projectSnapshot?.projects || []) {
      this.setData({ projectItems: filterProjects(projects, this.data.projectSearch) })
    },

    onProjectSearch(event) {
      this.invalidateProjectSave()
      const projectSearch = String(event?.detail?.value || '')
      const projectItems = filterProjects(this._projectSnapshot?.projects || [], projectSearch)
      const targetIsVisible = !this.data.projectTargetId
        || projectItems.some((item) => item.id === this.data.projectTargetId)
      if (!targetIsVisible) this._lastProjectTarget = null
      this.setData({
        projectSearch,
        projectItems,
        projectSaveError: targetIsVisible ? '' : '搜索结果已更改，请重新选择可见项目。',
        ...(!targetIsVisible ? { projectTargetId: '', projectTargetName: '' } : {}),
      })
    },

    chooseProject(event) {
      if (!this.data.projectSheetVisible || this.data.projectStep !== 'select') return false
      const id = event?.currentTarget?.dataset?.id
      const isVisible = this.data.projectItems.some((item) => item.id === id)
      const project = isVisible ? this._projectSnapshot?.projects?.find((item) => item.id === id) : null
      return project ? this.setProjectTarget(project) : false
    },
  }

  return { projectListMethods, readProjectSnapshot, getProjectRecordMetadataState, getProjectKeyboardHeight, getProjectKeyboardField }
}

module.exports = { projectChoice, filterProjects, createProjectSave, captureProjectResult, matchesProjectResult, findProjectSaveRecord }
