'use strict'

const {
  createProject,
  deleteProject,
  getModuleMetadata,
  getWorkspaceSnapshot,
  removeFavorite,
} = require('../../utils/records')
const { vibrate } = require('../../utils/haptics')
const { activatePrimaryTab } = require('../../utils/primary-navigation')
const { askExistingProject } = require('../common/project-duplicate')
const { getLightingContexts } = require('../common/lighting-workspace')

const PROJECT_FILTERS = [
  { key: 'all', label: '全部项目' },
  { key: 'calculation', label: '有计算记录' },
  { key: 'lighting', label: '有灯位方案' },
]
const LIST_SWIPE_WIDTH = 72
const LIST_SWIPE_THRESHOLD = 7

function formatTime(timestamp) {
  if (!Number.isFinite(timestamp)) return '时间未记录'
  const date = new Date(timestamp)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatProjectTime(timestamp, now, today, yesterday) {
  if (!Number.isFinite(timestamp)) return '时间未记录'
  const date = new Date(timestamp)
  const pad = (value) => String(value).padStart(2, '0')
  const dateDay = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  if (dateDay === today.getTime()) return `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (dateDay === yesterday.getTime()) return '昨天'
  if (date.getFullYear() === now.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日`
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

function splitProjectSearchText(value, query) {
  const text = value
  const lowerText = text.toLowerCase()
  let from = 0
  let match = lowerText.indexOf(query, from)
  if (match < 0) return null
  const parts = []
  let key = 0
  while (match >= 0) {
    if (match > from) parts.push({ key: `part-${key++}`, text: text.slice(from, match), matched: false })
    const end = match + query.length
    parts.push({ key: `part-${key++}`, text: text.slice(match, end), matched: true })
    from = end
    match = lowerText.indexOf(query, from)
  }
  if (from < text.length) parts.push({ key: `part-${key}`, text: text.slice(from), matched: false })
  return parts
}

function filterRows(rows, query, moduleKey) {
  const q = String(query || '').trim().toLowerCase()
  return rows.filter((row) => {
    if (moduleKey && moduleKey !== 'all' && row.module !== moduleKey) return false
    if (!q) return true
    return [row.title, row.name, row.summary, row.moduleLabel, row.venueName]
      .some((value) => String(value || '').toLowerCase().includes(q))
  })
}

function filterProjectRows(rows, query, projectFilter) {
  const normalizedQuery = String(query || '').trim().toLowerCase()
  const filtered = filterRows(rows, normalizedQuery, '').filter((project) => {
    if (projectFilter === 'calculation') return project.recordCount > 0
    if (projectFilter === 'lighting') return project.lightingCount > 0
    return true
  })
  if (!normalizedQuery) return filtered
  return filtered.map((project) => {
    const nameParts = splitProjectSearchText(project.name, normalizedQuery)
    const venueParts = splitProjectSearchText(project.venueName, normalizedQuery)
    return {
      ...project,
      ...(nameParts ? { nameParts } : {}),
      ...(venueParts ? { venueParts } : {}),
    }
  })
}

function updateListSwipe(page, list, id, index, offset, dragging = false) {
  const active = page._listSwipe
  const patch = {}
  if (active && (active.id !== id || active.list !== list)) {
    patch[`${active.list}[${active.index}].swipeOffset`] = 0
    patch[`${active.list}[${active.index}].swipeOpen`] = false
    patch[`${active.list}[${active.index}].swipeDragging`] = false
  }
  const value = Math.max(-LIST_SWIPE_WIDTH, Math.min(0, offset))
  page._listSwipe = value < 0 || dragging ? { list, id, index, offset: value } : null
  const projectSwipeActive = page._listSwipe?.list === 'projects'
  if (page.data.projectSwipeActive !== projectSwipeActive) patch.projectSwipeActive = projectSwipeActive
  patch[`${list}[${index}].swipeOffset`] = value
  patch[`${list}[${index}].swipeOpen`] = value === -LIST_SWIPE_WIDTH && !dragging
  patch[`${list}[${index}].swipeDragging`] = dragging
  page.setData(patch)
  return value
}

function consumeListSwipeTap(page, list, id) {
  const suppressed = page._listSwipeSuppress
  if (suppressed && suppressed.list === list && suppressed.id === id && Date.now() <= suppressed.until) {
    page._listSwipeSuppress = null
    return true
  }
  if (page._listSwipe) {
    page.closeListSwipe()
    return true
  }
  return false
}

Page({
  data: {
    tabs: ['项目', '收藏'],
    tabIndex: 0,
    projectFilters: PROJECT_FILTERS,
    projectFilter: 'all',
    projectFilterOpen: false,
    projectSwipeActive: false,
    favoriteModules: [],
    favoriteFilter: 'all',
    searchText: '',
    projects: [],
    favorites: [],
    favoriteHistory: null,
    createProjectVisible: false,
    projectNameDraft: '',
    projectNameLength: 0,
    projectNameReady: false,
    projectCreateError: '',
    recoveryCount: 0,
    workspaceError: '',
    lightingWarning: '',
  },

  onShow() {
    if (!activatePrimaryTab('projects')) return
    this._pageVisible = true
    this._favoriteOpenSessionId = ''
    this.refresh({ forceRefresh: true })
  },

  onHide() {
    this._pageVisible = false
    this.closeProjectFilter()
    this.closeListSwipe()
    this.cancelCreateProject()
  },

  onUnload() {
    this._pageVisible = false
    this._unloaded = true
  },

  refresh(options = {}) {
    this.closeListSwipe()
    const forceRefresh = options.forceRefresh === true || Boolean(this.data.workspaceError)
    const snapshot = getWorkspaceSnapshot({ forceRefresh })
    if (!snapshot.ok) {
      this.setData({ workspaceError: snapshot.error || '项目和收藏读取失败，请重试。' })
      return false
    }
    const lighting = getLightingContexts(forceRefresh ? snapshot.projects : undefined)
    const lightingRows = lighting.ok ? lighting.rows : []
    const lightingByProject = new Map()
    lightingRows.forEach((row) => {
      if (!lightingByProject.has(row.id)) lightingByProject.set(row.id, row)
    })
    const lightingWarning = lighting.ok ? '' : '灯位统计暂不可用；项目内原始灯光数据仍保留。'
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const yesterday = new Date(today)
    yesterday.setDate(yesterday.getDate() - 1)
    const recordCounts = Object.create(null)
    snapshot.projects.forEach((project) => { recordCounts[project.id] = 0 })
    snapshot.records.forEach((record) => {
      ;(record.projectIds || []).forEach((projectId) => {
        if (Object.prototype.hasOwnProperty.call(recordCounts, projectId)) recordCounts[projectId] += 1
      })
    })
    const projects = snapshot.projects.map((project) => {
      const context = lightingByProject.get(project.id)
      const lightingCount = context?.hasLighting && Number(context.revision) > 0 ? 1 : 0
      return {
        id: project.id,
        name: project.name,
        venueName: project.venueName || '',
        recordCount: recordCounts[project.id] || 0,
        lightingCount,
        timeText: formatTime(project.updatedAt),
        displayTimeText: formatProjectTime(project.updatedAt, now, today, yesterday),
        contentText: [
          recordCounts[project.id] ? `${recordCounts[project.id]} 条计算` : '',
          lightingCount ? '含灯位方案' : '',
        ].filter(Boolean).join(' · ') || (lighting.ok ? '暂无计算记录或灯位方案' : '暂无计算记录'),
      }
    })
    const metadataByModule = Object.create(null)
    Object.keys(require('../../utils/records').MODULES).forEach((key) => {
      metadataByModule[key] = getModuleMetadata(key)
    })
    const favorites = snapshot.favorites.map((favorite) => {
      const metadata = metadataByModule[favorite.module] || getModuleMetadata(favorite.module)
      return {
        id: favorite.id,
        module: favorite.module,
        moduleLabel: metadata?.label || favorite.module,
        theme: metadata?.theme || 'cyan',
        title: favorite.title || favorite.summary || metadata?.label || '计算收藏',
        summary: favorite.summary || favorite.resultText,
        timeText: formatTime(favorite.updatedAt || favorite.createdAt),
        archived: Boolean(metadata?.retired),
      }
    })
    const favoriteModules = [
      { key: 'all', label: '全部' },
      ...Array.from(new Set(snapshot.favorites.map((item) => item.module))).map((key) => ({
        key,
        label: getModuleMetadata(key)?.label || key,
      })),
    ]
    const filteredProjects = filterProjectRows(projects, this.data.searchText, this.data.projectFilter)
    const favoriteFilter = favoriteModules.some((item) => item.key === this.data.favoriteFilter)
      ? this.data.favoriteFilter : 'all'
    const filteredFavorites = filterRows(favorites, this.data.searchText, favoriteFilter)
    this.setData({
      projects: filteredProjects,
      favorites: filteredFavorites,
      favoriteHistory: null,
      favoriteModules,
      ...(favoriteFilter !== this.data.favoriteFilter && { favoriteFilter }),
      recoveryCount: snapshot.recoveryEntries.length,
      lightingWarning,
      workspaceError: '',
    })
    this._allProjects = projects
    this._allFavorites = favorites
    return true
  },

  refreshFiltered(patch = {}) {
    this.closeListSwipe()
    const next = { ...this.data, ...patch }
    if (next.tabIndex === 0) {
      const projects = filterProjectRows(this._allProjects || [], next.searchText, next.projectFilter)
      this.setData({ ...patch, projects })
    } else this.setData({
      ...patch,
      favorites: filterRows(this._allFavorites || [], next.searchText, next.favoriteFilter),
      favoriteHistory: null,
    })
  },

  onTabTap(event) {
    this.closeListSwipe()
    const tabIndex = Number(event.currentTarget.dataset.index)
    const changed = Number.isInteger(tabIndex) && tabIndex >= 0 && tabIndex < this.data.tabs.length
      && tabIndex !== this.data.tabIndex
    this.setData({ tabIndex, searchText: '', projectFilterOpen: false, scrollTop: 1 }, () => {
      this.setData({ scrollTop: 0 })
      this.refresh({ forceRefresh: true })
    })
    if (changed) vibrate('light')
  },

  onSearchInput(event) {
    this.refreshFiltered({ searchText: event.detail.value || '', projectFilterOpen: false })
  },

  closeProjectFilter() {
    if (this.data.projectFilterOpen) this.setData({ projectFilterOpen: false })
  },

  onProjectFilterButtonTap() {
    if (this.data.projectFilter !== 'all') {
      this.refreshFiltered({ projectFilter: 'all', projectFilterOpen: false })
      vibrate('light')
      return
    }
    const projectFilterOpen = !this.data.projectFilterOpen
    this.setData({ projectFilterOpen })
    if (projectFilterOpen) vibrate('light')
  },

  clearSearch() {
    this.refreshFiltered({ searchText: '', projectFilterOpen: false })
  },

  clearProjectSearchAndFilter() {
    this.refreshFiltered({ searchText: '', projectFilter: 'all', projectFilterOpen: false })
  },

  onProjectFilterTap(event) {
    const projectFilter = String(event.currentTarget.dataset.key || 'all')
    const changed = this.data.projectFilters.some((item) => item.key === projectFilter)
      && projectFilter !== this.data.projectFilter
    if (changed) vibrate('light')
    this.refreshFiltered({ projectFilter, projectFilterOpen: false })
  },

  onFavoriteFilterTap(event) {
    const favoriteFilter = String(event.currentTarget.dataset.key || 'all')
    const changed = this.data.favoriteModules.some((item) => item.key === favoriteFilter)
      && favoriteFilter !== this.data.favoriteFilter
    if (changed) vibrate('light')
    this.refreshFiltered({ favoriteFilter })
  },

  retryWorkspace() {
    this.refresh({ forceRefresh: true })
  },

  createProject() {
    if (this.data.workspaceError) return
    this.closeProjectFilter()
    this.closeListSwipe()
    this.setData({ createProjectVisible: true, projectNameDraft: '', projectNameLength: 0, projectNameReady: false, projectCreateError: '' })
  },

  onProjectNameInput(event) {
    const projectNameDraft = String(event.detail.value || '')
    const projectNameLength = projectNameDraft.trim().length
    this.setData({ projectNameDraft, projectNameLength, projectNameReady: projectNameLength > 0, projectCreateError: '' })
  },

  cancelCreateProject() {
    if (!this.data.createProjectVisible) return
    this.setData({ createProjectVisible: false, projectNameDraft: '', projectNameLength: 0, projectNameReady: false, projectCreateError: '' })
  },

  stopCreateProjectEvent() {},

  submitCreateProject() {
    if (!this.data.createProjectVisible || this.data.workspaceError) return
    const name = this.data.projectNameDraft.trim().slice(0, 30)
    if (!name) return
    const snapshot = getWorkspaceSnapshot({ forceRefresh: true })
    if (!snapshot.ok) {
      this.setData({ projectCreateError: snapshot.error || '项目读取失败，请重试。' })
      return
    }
    const existing = snapshot.projects.find(project => project.name === name)
    if (existing) {
      askExistingProject(existing, () => {
        this.cancelCreateProject()
        this.openProjectById(existing.id)
      })
      return
    }
    if (!createProject(this.data.projectNameDraft)) {
      this.setData({ projectCreateError: '新建失败，请检查本地存储后重试。' })
      return
    }
    this.cancelCreateProject()
    if (this._pageVisible && !this._unloaded) vibrate('medium')
    wx.showToast({ title: '项目已创建', icon: 'none' })
    this.setData({ searchText: '', projectFilter: 'all', scrollTop: 1 }, () => {
      this.setData({ scrollTop: 0 })
      this.refresh({ forceRefresh: true })
    })
  },

  openProject(event) {
    const id = String(event.currentTarget.dataset.id || '')
    if (consumeListSwipeTap(this, 'projects', id)) return
    this.openProjectById(id)
  },

  openProjectById(projectId) {
    if (projectId) wx.navigateTo({
      url: `/pages/records/project?id=${encodeURIComponent(projectId)}`,
      fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }),
    })
  },

  openFavorite(event) {
    const favoriteId = String(event.currentTarget.dataset.id || '')
    if (!favoriteId) return false
    if (consumeListSwipeTap(this, 'favorites', favoriteId)) return false
    if (this.data.favoriteHistory?.id === favoriteId) {
      this.setData({ favoriteHistory: null })
      return false
    }
    if (this._favoriteOpenSessionId) {
      const { getSession } = require('../../utils/result-record-context')
      const pending = getSession(this._favoriteOpenSessionId)
      if (pending && pending.interrupted !== true && pending.restorationPending !== true) return false
      this._favoriteOpenSessionId = ''
    }

    const snapshot = getWorkspaceSnapshot({ forceRefresh: true })
    if (!snapshot.ok) {
      wx.showToast({ title: snapshot.error || '收藏读取失败，请重试', icon: 'none' })
      return false
    }
    const favorite = (snapshot.favorites || []).find((item) => item.id === favoriteId)
    if (!favorite) {
      wx.showToast({ title: '此收藏不存在，或已移入回收站', icon: 'none' })
      return false
    }

    const { checkFavoriteLoad } = require('./favorite-load-check')
    const loadCheck = checkFavoriteLoad(favorite)
    if (!loadCheck.canLoad) {
      let resultText = String(favorite.resultText || '')
      if (favorite.module === 'camera') {
        const lineEnding = resultText.match(/\r\n|\n|\r/)?.[0] || '\n'
        resultText = resultText.split(/\r\n|\n|\r/)
          .filter((line) => !/^[\t ]*资料来源：/.test(line)).join(lineEnding)
      }
      this.setData({ favoriteHistory: { id: favoriteId, reason: loadCheck.reason, resultText } })
      return false
    }

    if (this.data.favoriteHistory) this.setData({ favoriteHistory: null })
    const { openRecordEditor } = require('../../utils/result-record-context')
    const sessionId = openRecordEditor(favorite, 'favorite')
    if (!sessionId) {
      wx.showToast({ title: '无法打开计算副本，请检查本地存储或参数', icon: 'none' })
      return false
    }
    this._favoriteOpenSessionId = sessionId
    return sessionId
  },

  openRecovery() {
    wx.navigateTo({ url: '/pages/projects/recovery' })
  },

  closeListSwipe() {
    this._listSwipeGesture = null
    const active = this._listSwipe
    if (active) updateListSwipe(this, active.list, active.id, active.index, 0)
  },

  onListSwipeStart(event) {
    this._listSwipeSuppress = null
    const { list, id, index } = event.currentTarget.dataset
    const point = event.touches[0]
    if (!['projects', 'favorites'].includes(list) || !id || !point || this.data.workspaceError) return
    const active = this._listSwipe
    const startOffset = active?.list === list && active.id === String(id) ? active.offset : 0
    this._listSwipeGesture = {
      list, id: String(id), index: Number(index),
      startX: point.clientX, startY: point.clientY,
      startOffset, offset: startOffset,
      axis: '',
    }
  },

  onListSwipeMove(event) {
    const gesture = this._listSwipeGesture
    const point = event.touches[0]
    if (!gesture || !point) return
    const dx = point.clientX - gesture.startX
    const dy = point.clientY - gesture.startY
    if (!gesture.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LIST_SWIPE_THRESHOLD) return
      if (Math.abs(dx) >= Math.abs(dy) * 1.3) gesture.axis = 'horizontal'
      else if (Math.abs(dy) >= Math.abs(dx)) gesture.axis = 'vertical'
      else return
    }
    if (gesture.axis !== 'horizontal') return
    gesture.offset = updateListSwipe(this, gesture.list, gesture.id, gesture.index, gesture.startOffset + dx, true)
  },

  onListSwipeEnd() {
    const gesture = this._listSwipeGesture
    if (!gesture) return
    if (gesture.axis === 'horizontal') {
      const offset = gesture.offset <= -LIST_SWIPE_WIDTH / 2 ? -LIST_SWIPE_WIDTH : 0
      updateListSwipe(this, gesture.list, gesture.id, gesture.index, offset)
    } else if (gesture.axis === 'vertical' && this._listSwipe) {
      this.closeListSwipe()
    }
    if (gesture.axis) this._listSwipeSuppress = { list: gesture.list, id: gesture.id, until: Date.now() + 350 }
    this._listSwipeGesture = null
  },

  onListSwipeCancel() {
    this.closeListSwipe()
  },

  confirmRemoveProject(event) {
    const id = String(event.currentTarget.dataset.id || '')
    const active = this._listSwipe
    if (this.data.workspaceError || !id || active?.list !== 'projects' || active.id !== id
      || active.offset !== -LIST_SWIPE_WIDTH || this._listSwipeGesture) return
    const project = this.data.projects[active.index]
    if (!project || project.id !== id) return
    const lighting = this.data.lightingWarning ? '灯位方案暂时无法统计'
      : `${project.lightingCount ? 1 : 0} 个灯位方案`
    this.confirmListRemoval(
      `“${project.name}”将移入回收站。\n${project.recordCount} 条计算记录 · ${lighting}\n可在回收站还原，独立收藏不受影响。`,
      () => deleteProject(id),
    )
  },

  confirmListRemoval(content, remove) {
    wx.showModal({
      title: '移入回收站？',
      content,
      confirmText: '移入',
      confirmColor: '#ff3b30',
      cancelText: '取消',
      success: ({ confirm }) => {
        this.closeListSwipe()
        if (!confirm || this.data.workspaceError) return
        if (!remove()) {
          wx.showToast({ title: '移入回收站失败，请重试', icon: 'none' })
          return
        }
        if (this._pageVisible && !this._unloaded) vibrate('medium')
        this.refresh({ forceRefresh: true })
      },
      fail: () => {
        this.closeListSwipe()
        wx.showToast({ title: '无法打开确认弹窗，请重试', icon: 'none' })
      },
    })
  },

  confirmRemoveFavorite(event) {
    const favoriteId = String(event.currentTarget.dataset.id || '')
    if (this.data.workspaceError || !favoriteId || this._listSwipe?.list !== 'favorites' || this._listSwipe.id !== favoriteId
      || this._listSwipe.offset !== -LIST_SWIPE_WIDTH || this._listSwipeGesture) return
    this.confirmListRemoval('收藏会从常用列表移出，项目计算记录不受影响。', () => removeFavorite(favoriteId))
  },
})
