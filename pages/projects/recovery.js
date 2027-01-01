'use strict'

const { vibrate } = require('../../utils/haptics')
const { showProjectChoices } = require('../../utils/result-record-actions')
const { isValidRecoveryProjectSnapshot } = require('../../utils/record-migration')
const {
  getProjects,
  getRecoveryEntries,
  getStorageMigrationBackups,
  getFavoriteByPayload,
  getModuleMetadata,
  getWorkspaceSnapshot,
  permanentlyDeleteRecoveryEntry,
  processRecoveryRetention,
  RECOVERY_RETENTION_MS,
  restoreRecoveryEntry,
  restoreStorageMigrationBackup,
} = require('../../utils/records')
const {
  discardInterruptedSession,
  getInterruptedSessions,
  resumeResultEditor,
} = require('../../utils/result-record-context')

const KIND_LABELS = Object.freeze({
  project: '现场项目',
  record: '项目计算记录',
  favorite: '计算收藏',
  'record-project-link': '项目记录关联',
  'legacy-recent': '旧版未归属计算记录',
})

function formatTime(value) {
  if (!Number.isFinite(value)) return '时间未记录'
  return new Date(value).toLocaleString('zh-CN')
}

function decorateRecoveryEntry(entry, projectsById, deletedProjectsById) {
  const snapshot = entry.snapshot || {}
  const kind = entry.kind
  const projectId = kind === 'record-project-link' ? String(entry.projectId || '') : ''
  const project = projectId ? projectsById.get(projectId) : null
  const deletedProject = projectId && !project ? deletedProjectsById.get(projectId) : null
  const projectName = project?.name || deletedProject?.snapshot?.name || ''
  const possibleMetadata = snapshot.projectMetadata?.[projectId]
  const projectMetadata = possibleMetadata && typeof possibleMetadata === 'object' && !Array.isArray(possibleMetadata)
    ? possibleMetadata
    : null
  const restoreError = kind === 'project' && !isValidRecoveryProjectSnapshot(snapshot)
    ? '项目副本缺少有效编号或名称，无法恢复。'
    : kind === 'record-project-link' && !project
      ? deletedProject
        ? projectName ? `请先恢复项目“${projectName}”，再恢复这条记录关联。` : '请先恢复原项目，再恢复这条记录关联。'
        : '原项目已不存在，无法恢复这条记录关联。'
      : ''
  const retainedFrom = kind === 'legacy-recent' ? entry.retentionStartedAt : entry.deletedAt
  const displayDate = Number.isFinite(retainedFrom) ? new Date(retainedFrom) : null
  const pad = (value) => String(value).padStart(2, '0')
  const configName = projectMetadata?.name || snapshot.title
    || getModuleMetadata(snapshot.module)?.label || snapshot.module || '计算记录'
  return {
    id: entry.id,
    kind,
    kindLabel: KIND_LABELS[kind] || '已移除内容',
    title: kind === 'record-project-link' ? configName : snapshot.name || snapshot.title || snapshot.summary || snapshot.module || '已保存内容',
    summary: snapshot.summary || snapshot.resultText || '',
    projectName: kind === 'record-project-link' ? projectName || '原项目' : '',
    projectNote: kind === 'record-project-link' && typeof projectMetadata?.note === 'string' ? projectMetadata.note : '',
    timeText: formatTime(retainedFrom),
    displayTimeText: displayDate
      ? `${pad(displayDate.getMonth() + 1)}-${pad(displayDate.getDate())} ${pad(displayDate.getHours())}:${pad(displayDate.getMinutes())}`
      : '时间未记录',
    expiryText: Number.isFinite(retainedFrom)
      ? `保留至 ${formatTime(retainedFrom + RECOVERY_RETENTION_MS)}`
      : '打开回收站后开始计算保留时间',
    canRestoreDirectly: kind !== 'legacy-recent' && !restoreError,
    restoreError,
  }
}

Page({
  data: {
    recoveryEntries: [],
    backups: [],
    sessions: [],
    projects: [],
    error: '',
    backupError: '',
    sessionError: '',
  },

  onShow() {
    this._pageVisible = true
    this.refresh()
  },

  onHide() {
    this._pageVisible = false
  },

  onUnload() {
    this._unloaded = true
    this._pageVisible = false
  },

  refresh() {
    const retention = processRecoveryRetention()
    const snapshot = getWorkspaceSnapshot({ forceRefresh: true })
    const rawEntries = snapshot.ok ? snapshot.recoveryEntries : getRecoveryEntries()
    const projects = snapshot.ok ? snapshot.projects : getProjects()
    const projectsById = new Map(projects.map((project) => [project.id, project]))
    const deletedProjectsById = new Map(rawEntries
      .filter((entry) => entry.kind === 'project' && entry.snapshot?.id)
      .map((entry) => [entry.snapshot.id, entry]))
    const recoveryEntries = rawEntries.map((entry) => decorateRecoveryEntry(entry, projectsById, deletedProjectsById))
    const backupResult = getStorageMigrationBackups()
    const sessionResult = getInterruptedSessions()
    this.setData({
      recoveryEntries,
      backups: backupResult.ok ? backupResult.backups.map((item) => ({
        ...item,
        timeText: formatTime(item.createdAt),
        title: item.isRollbackPoint ? '最近一次恢复前回退点' : `历史迁移备份 · v${item.schemaVersionBefore}`,
        countSummary: item.countsKnown
          ? `项目 ${item.projectCount} · 计算记录 ${item.recordCount} · 收藏 ${item.favoriteCount} · 回收站 ${item.recoveryCount}`
          : '部分资料数量无法读取',
      })) : [],
      sessions: sessionResult.ok ? sessionResult.sessions.map((session) => ({
        id: session.id,
        moduleLabel: require('../../utils/records').getModuleMetadata(session.module)?.label || session.module,
        title: session.restorationPending && session.discardPending
          ? '临时输入恢复待完成'
          : session.recordId ? '项目记录未保存更改' : '未保存的编辑草稿',
        restoreOnly: session.restorationPending === true && session.discardPending === true,
        updatedText: formatTime(session.updatedAt),
        projectId: session.projectId,
      })) : [],
      projects,
      error: retention.ok
        ? snapshot.ok ? '' : snapshot.error || '回收站内容读取失败；请重试。'
        : retention.error || '回收站维护失败；内容仍保留，请重试。',
      backupError: backupResult.ok ? '' : backupResult.error,
      sessionError: sessionResult.ok ? '' : sessionResult.error,
    })
  },

  retry() {
    this.refresh()
  },

  restoreEntry(event) {
    const id = String(event.currentTarget.dataset.id || '')
    const entry = getRecoveryEntries().find((item) => item.id === id)
    if (!entry) return
    const visibleEntry = this.data.recoveryEntries.find((item) => item.id === id)
    if (entry.kind !== 'legacy-recent' && visibleEntry && !visibleEntry.canRestoreDirectly) return
    const promptProjectRename = () => wx.showModal({
      title: '项目名称已存在',
      content: entry.snapshot.name,
      editable: true,
      placeholderText: '请输入新的项目名称',
      confirmText: '恢复项目',
      cancelText: '取消',
      success: ({ confirm, content }) => {
        if (confirm) restore(undefined, content)
      },
    })
    const restore = (projectId, projectName, restoreAsIndependent = false) => {
      let failureMessage = ''
      let requiresProjectRename = false
      let requiresIndependentRestore = false
      const favoriteAlreadyExists = entry.kind === 'favorite' && Boolean(getFavoriteByPayload(entry.snapshot))
      const options = ['project', 'record-project-link', 'favorite'].includes(entry.kind)
        ? {
          projectName,
          restoreAsIndependent,
          onFailure: (message, details) => {
            failureMessage = message
            requiresProjectRename = details?.requiresProjectRename === true
            requiresIndependentRestore = details?.requiresIndependentRestore === true
          },
        }
        : undefined
      if (!restoreRecoveryEntry(id, projectId, options)) {
        if (requiresProjectRename) return promptProjectRename()
        if (requiresIndependentRestore) {
          wx.showModal({
            title: '项目中已有不同记录',
            content: '当前项目的记录会保留。可将回收站副本作为独立记录恢复，或取消并保留回收站副本。',
            confirmText: '独立恢复',
            cancelText: '取消',
            success: ({ confirm }) => {
              if (confirm) restore(projectId, projectName, true)
            },
          })
          return
        }
        wx.showToast({ title: failureMessage || '恢复失败，内容仍保留在回收站', icon: 'none' })
        return
      }
      if (this._pageVisible && !this._unloaded) vibrate('medium')
      this.refresh()
      const toastTitle = entry.kind === 'favorite' && favoriteAlreadyExists
        ? '已有相同收藏，保留现有收藏'
        : restoreAsIndependent
          ? '已独立恢复'
          : projectName ? `已恢复到${projectName}` : '已恢复'
      wx.showToast({ title: toastTitle, icon: 'none' })
    }
    if (entry.kind !== 'legacy-recent') return restore(undefined)
    const projects = getProjects()
    if (!projects.length) {
      wx.showToast({ title: '先新建一个项目，再恢复这条旧记录', icon: 'none' })
      return
    }
    showProjectChoices(projects, restore)
  },

  permanentlyDeleteEntry(event) {
    const id = String(event.currentTarget.dataset.id || '')
    if (!id) return
    wx.showModal({
      title: '永久删除这条内容？',
      content: '此操作无法撤销，只删除回收站中的这条副本。其他项目、收藏或迁移前备份中若有独立副本，不会随之删除。',
      confirmText: '永久删除',
      cancelText: '取消',
      success: ({ confirm }) => {
        if (!confirm) return
        if (!permanentlyDeleteRecoveryEntry(id)) {
          wx.showToast({ title: '删除失败，内容仍保留在回收站', icon: 'none' })
          this.refresh()
          return
        }
        if (this._pageVisible && !this._unloaded) vibrate('medium')
        this.refresh()
        wx.showToast({ title: '已永久删除', icon: 'none' })
      },
    })
  },

  restoreBackup(event) {
    const backupId = String(event.currentTarget.dataset.id || '')
    const backup = this.data.backups.find((item) => item.id === backupId)
    if (!backup?.canRestore) return
    wx.showModal({
      title: '恢复此备份？',
      content: `${backup.title}，${backup.countSummary}。恢复会覆盖当前项目、计算记录、收藏、回收站内容和活动项目。已保存的灯位图和编址不受影响。旧版项目布线不会恢复。当前有效资料会另存为最近回退点。`,
      confirmText: '恢复备份',
      cancelText: '取消',
      success: ({ confirm }) => {
        if (!confirm) return
        let failureMessage = ''
        if (!restoreStorageMigrationBackup(backupId, (message) => { failureMessage = message })) {
          this.setData({ backupError: failureMessage || '备份恢复未完成，请检查当前内容和最近回退点。' })
          wx.showToast({ title: failureMessage.includes('空间') ? '存储空间不足' : '恢复失败，请重试', icon: 'none' })
          return
        }
        if (this._pageVisible && !this._unloaded) vibrate('medium')
        wx.showToast({ title: '原始数据已还原', icon: 'none' })
        wx.navigateBack()
      },
    })
  },

  resumeSession(event) {
    const id = String(event.currentTarget.dataset.id || '')
    if (!resumeResultEditor(id)) wx.showToast({ title: '草稿恢复失败，请重试', icon: 'none' })
    else if (this._pageVisible && !this._unloaded) vibrate('medium')
  },

  completeSessionRestore(event) {
    const id = String(event.currentTarget.dataset.id || '')
    if (!discardInterruptedSession(id)) {
      wx.showToast({ title: '临时输入恢复失败，原备份仍保留', icon: 'none' })
      return false
    }
    if (this._pageVisible && !this._unloaded) vibrate('medium')
    this.refresh()
    wx.showToast({ title: '已恢复原临时输入', icon: 'none' })
    return true
  },

  discardSession(event) {
    const id = String(event.currentTarget.dataset.id || '')
    wx.showModal({
      title: '放弃这份编辑草稿？',
      content: '只移除这份中断的编辑副本，原项目记录和临时输入备份不会被替换。',
      confirmText: '放弃草稿',
      cancelText: '保留',
      success: ({ confirm }) => {
        if (!confirm) return
        if (!discardInterruptedSession(id)) {
          wx.showToast({ title: '操作失败，草稿仍保留', icon: 'none' })
          return
        }
        if (this._pageVisible && !this._unloaded) vibrate('medium')
        this.refresh()
      },
    })
  },
})
