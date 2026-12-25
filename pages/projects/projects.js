'use strict'

const {
  createProject,
  getModuleMetadata,
  getWorkspaceSnapshot,
  toggleFavoriteById,
} = require('../../utils/records')
const { vibrate } = require('../../utils/haptics')
const { activatePrimaryTab } = require('../../utils/primary-navigation')
const { countProjectLines } = require('../common/wiring-display')
const { askExistingProject } = require('../common/project-duplicate')
const { getLightingContexts } = require('../common/lighting-workspace')

const PROJECT_FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'calculation', label: '计算记录' },
  { key: 'wiring', label: '线路' },
  { key: 'lighting', label: '灯位' },
]

function formatTime(timestamp) {
  if (!Number.isFinite(timestamp)) return '时间未记录'
  const date = new Date(timestamp)
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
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

Page({
  data: {
    tabs: ['项目', '收藏'],
    tabIndex: 0,
    projectFilters: PROJECT_FILTERS,
    projectFilter: 'all',
    favoriteModules: [],
    favoriteFilter: 'all',
    searchText: '',
    projects: [],
    favorites: [],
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
  },

  onUnload() {
    this._pageVisible = false
    this._unloaded = true
  },

  refresh(options = {}) {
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
    const recordCounts = Object.create(null)
    snapshot.projects.forEach((project) => { recordCounts[project.id] = 0 })
    snapshot.records.forEach((record) => {
      ;(record.projectIds || []).forEach((projectId) => {
        if (Object.prototype.hasOwnProperty.call(recordCounts, projectId)) recordCounts[projectId] += 1
      })
    })
    const projects = snapshot.projects.map((project) => {
      const context = lightingByProject.get(project.id)
      const wiringCount = countProjectLines(project)
      const lightingCount = context?.hasLighting && Number(context.revision) > 0 ? 1 : 0
      return {
        id: project.id,
        name: project.name,
        venueName: project.venueName || '',
        recordCount: recordCounts[project.id] || 0,
        wiringCount,
        lightingCount,
        timeText: formatTime(project.updatedAt),
        contentText: [
          recordCounts[project.id] ? `${recordCounts[project.id]} 条计算` : '',
          wiringCount ? `${wiringCount} 条线路` : '',
          lightingCount ? '含灯位方案' : '',
        ].filter(Boolean).join(' · ') || '尚无计算、线路或灯位内容',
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
    const filteredProjects = filterRows(projects, this.data.searchText, '')
      .filter((project) => {
        if (this.data.projectFilter === 'calculation') return project.recordCount > 0
        if (this.data.projectFilter === 'wiring') return project.wiringCount > 0
        if (this.data.projectFilter === 'lighting') return project.lightingCount > 0
        return true
      })
    const favoriteFilter = favoriteModules.some((item) => item.key === this.data.favoriteFilter)
      ? this.data.favoriteFilter : 'all'
    const filteredFavorites = filterRows(favorites, this.data.searchText, favoriteFilter)
    this.setData({
      projects: filteredProjects,
      favorites: filteredFavorites,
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

  refreshFiltered() {
    const projects = this._allProjects || []
    const favorites = this._allFavorites || []
    const filteredProjects = filterRows(projects, this.data.searchText, '').filter((project) => {
      if (this.data.projectFilter === 'calculation') return project.recordCount > 0
      if (this.data.projectFilter === 'wiring') return project.wiringCount > 0
      if (this.data.projectFilter === 'lighting') return project.lightingCount > 0
      return true
    })
    const filteredFavorites = filterRows(favorites, this.data.searchText, this.data.favoriteFilter)
    this.setData({ projects: filteredProjects, favorites: filteredFavorites })
  },

  onTabTap(event) {
    const tabIndex = Number(event.currentTarget.dataset.index)
    const changed = Number.isInteger(tabIndex) && tabIndex >= 0 && tabIndex < this.data.tabs.length
      && tabIndex !== this.data.tabIndex
    this.setData({ tabIndex, searchText: '', scrollTop: 1 }, () => {
      this.setData({ scrollTop: 0 })
      this.refresh({ forceRefresh: true })
    })
    if (changed) vibrate('light')
  },

  onSearchInput(event) {
    this.setData({ searchText: event.detail.value || '' }, () => this.refreshFiltered())
  },

  clearSearch() {
    this.setData({ searchText: '' }, () => this.refreshFiltered())
  },

  clearProjectSearchAndFilter() {
    this.setData({ searchText: '', projectFilter: 'all' }, () => this.refreshFiltered())
  },

  onProjectFilterTap(event) {
    const projectFilter = String(event.currentTarget.dataset.key || 'all')
    const changed = this.data.projectFilters.some((item) => item.key === projectFilter)
      && projectFilter !== this.data.projectFilter
    this.setData({ projectFilter }, () => this.refreshFiltered())
    if (changed) vibrate('light')
  },

  onFavoriteFilterTap(event) {
    const favoriteFilter = String(event.currentTarget.dataset.key || 'all')
    const changed = this.data.favoriteModules.some((item) => item.key === favoriteFilter)
      && favoriteFilter !== this.data.favoriteFilter
    this.setData({ favoriteFilter }, () => this.refreshFiltered())
    if (changed) vibrate('light')
  },

  retryWorkspace() {
    this.refresh({ forceRefresh: true })
  },

  createProject() {
    if (this.data.workspaceError) return
    const prompt = (content = '') => wx.showModal({
      title: '新建现场项目',
      content,
      editable: true,
      placeholderText: '例如：三楼会议室',
      confirmText: '创建',
      success: ({ confirm, content }) => {
        if (!confirm) return
        const name = String(content || '').trim().slice(0, 30)
        const snapshot = getWorkspaceSnapshot({ forceRefresh: true })
        if (!snapshot.ok) {
          wx.showToast({ title: snapshot.error, icon: 'none' })
          return
        }
        const existing = snapshot.projects.find(project => project.name === name)
        if (existing) {
          askExistingProject(existing, () => this.openProjectById(existing.id), () => prompt(content))
          return
        }
        const project = createProject(content)
        if (!project) {
          wx.showToast({ title: content?.trim() ? '新建失败，请检查本地存储' : '请输入项目名称', icon: 'none' })
          return
        }
        if (this._pageVisible && !this._unloaded) vibrate('medium')
        this.refresh({ forceRefresh: true })
      },
    })
    prompt()
  },

  openProject(event) {
    this.openProjectById(String(event.currentTarget.dataset.id || ''))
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
    if (!checkFavoriteLoad(favorite).canLoad) {
      wx.navigateTo({ url: `/pages/projects/favorite-detail?id=${encodeURIComponent(favoriteId)}` })
      return false
    }

    const { openRecordEditor } = require('../../utils/result-record-context')
    const sessionId = openRecordEditor(favorite, 'favorite')
    if (!sessionId) {
      wx.showToast({ title: '无法打开计算副本，请检查本地存储或参数', icon: 'none' })
      return false
    }
    this._favoriteOpenSessionId = sessionId
    return sessionId
  },

  openFavoriteDetail(event) {
    const favoriteId = String(event.currentTarget.dataset.id || '')
    if (favoriteId) wx.navigateTo({ url: `/pages/projects/favorite-detail?id=${encodeURIComponent(favoriteId)}` })
  },

  openRecovery() {
    wx.navigateTo({ url: '/pages/projects/recovery' })
  },

  removeFavorite(event) {
    const favoriteId = String(event.currentTarget.dataset.id || '')
    const before = (this._allFavorites || []).some((favorite) => favorite.id === favoriteId)
    const result = toggleFavoriteById(favoriteId)
    if (!before || result) {
      wx.showToast({ title: '移入回收站失败，收藏仍然保留', icon: 'none' })
      return false
    }
    vibrate('medium')
    this.refresh({ forceRefresh: true })
    return true
  },
})
