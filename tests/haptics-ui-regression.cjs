'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const Module = require('node:module')

const ROOT = path.resolve(__dirname, '..')
const HAPTICS_FILE = require.resolve(path.join(ROOT, 'utils/haptics.js'))
const storage = new Map()
const vibrations = []
const toasts = []
let modalRequest = null
let failStorageWrite = false

function clone(value) {
  return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value
}

function resetRuntime() {
  storage.clear()
  vibrations.length = 0
  toasts.length = 0
  modalRequest = null
  failStorageWrite = false
  global.getApp = () => ({ globalData: { primaryNavigation: { restoreChecked: true } } })
  global.wx = {
    getStorageSync(key) { return storage.get(key) },
    setStorageSync(key, value) {
      if (failStorageWrite) throw new Error('storage write failed')
      storage.set(key, clone(value))
    },
    removeStorageSync(key) { storage.delete(key) },
    showToast(options) { toasts.push(options) },
    showModal(options) { modalRequest = options },
    showActionSheet(options) { modalRequest = options },
    navigateTo() {},
    navigateBack() {},
    setNavigationBarTitle() {},
    showLoading() {},
    hideLoading() {},
    vibrateShort() {},
    getStorageInfoSync() { return { currentSize: 1, limitSize: 10 } },
    env: { USER_DATA_PATH: '/tmp' },
    getImageInfo() {},
    createSelectorQuery() {},
    canvasToTempFilePath() {},
  }
}

function loadPage(relativePath, overrides = {}) {
  let definition
  const filename = path.resolve(ROOT, relativePath)
  const replacements = new Map(Object.entries(overrides).map(([relative, exports]) => [
    require.resolve(path.resolve(ROOT, relative)), exports,
  ]))
  const originalLoad = Module._load
  Module._load = function (request, parent, isMain) {
    let resolved
    try { resolved = Module._resolveFilename(request, parent, isMain) } catch (_) {}
    if (resolved === HAPTICS_FILE) return { vibrate: (type) => vibrations.push(type) }
    if (replacements.has(resolved)) return replacements.get(resolved)
    return originalLoad.apply(this, arguments)
  }
  global.Page = (pageDefinition) => { definition = pageDefinition }
  delete require.cache[filename]
  try { require(filename) } finally { Module._load = originalLoad }
  assert(definition, `Page 未注册：${relativePath}`)
  const page = { ...definition, data: clone(definition.data || {}) }
  page.setData = (changes, callback) => {
    Object.entries(changes || {}).forEach(([key, value]) => {
      if (!key.includes('[')) page.data[key] = value
    })
    if (callback) callback()
  }
  return page
}

function event(dataset = {}, detail = {}) {
  return { currentTarget: { dataset }, detail }
}

function testChangedChoicesAndSettingsPersistence() {
  resetRuntime()
  const tools = loadPage('pages/tools/tools.js')
  tools.data.activeCategory = '全部'
  tools.onCategoryTap(event({ category: '视频' }))
  tools.onCategoryTap(event({ category: '视频' }))
  tools.onCategoryTap(event({ category: 'unknown' }))
  assert.deepEqual(vibrations, ['light'], '工具筛选只对有效变化反馈一次')

  const settings = loadPage('pages/settings/settings.js')
  settings.onShow()
  assert(settings.data.toolGroups[0].rows.some(tool => tool.id === 'camera'))
  settings.onToolVisibilityChange(event({ id: 'camera' }, { value: false }))
  assert.deepEqual(vibrations, ['light', 'light'], '设置开关持久化成功且值变化后反馈')
  settings.onToolVisibilityChange(event({ id: 'camera' }, { value: false }))
  failStorageWrite = true
  settings.onToolVisibilityChange(event({ id: 'camera' }, { value: true }))
  assert.deepEqual(vibrations, ['light', 'light'], '重复开关和写入失败不反馈')

  const basis = loadPage('pages/basis/detail.js')
  basis.onLoad({ tool: 'cable' })
  const vibrationsBeforeArticle = vibrations.slice()
  basis.openFigureZoom()
  assert.equal(basis.data.figureZoomOpen, true, '依据图示可直接放大查看')
  basis.closeFigureZoom()
  assert.equal(basis.data.figureZoomOpen, false, '依据图示可关闭并返回文章')
  basis.openFigureZoom()
  basis.onHide()
  assert.equal(basis.data.figureZoomOpen, false, '离开文章时会收起图示查看器')
  assert.deepEqual(vibrations, vibrationsBeforeArticle, '依据文章阅读和图示查看不会触发多余震动')
}

function testProductSelectionsAndImport() {
  resetRuntime()
  const library = loadPage('pages/products/library.js')
  library.data = {
    ...library.data,
    types: [{ key: 'a' }, { key: 'b' }], typeIndex: 0,
    categories: [{ key: 'all' }, { key: 'x' }], categoryIndex: 0,
    capabilityFilters: [{ key: 'all' }, { key: 'dmx' }], capabilityFilterIndex: 0,
    products: [{ model: 'A', compareSelected: false }, { model: 'B', compareSelected: false }],
    compareSelectedModels: [], productComparison: null,
  }
  library.cancelSearchRefresh = () => {}
  let refreshCount = 0
  library.refresh = (_a, _b, patch) => { refreshCount += 1; Object.assign(library.data, patch) }
  library.onTypeTap(event({ index: 1 }))
  const comparison = { models: ['A', 'B'] }
  Object.assign(library.data, {
    categoryIndex: 1, capabilityFilterIndex: 1, compareSelectedModels: comparison.models, productComparison: comparison,
  })
  library.pendingSearchKeyword = 'KT'
  library.onTypeTap(event({ index: 1 }))
  assert.equal(refreshCount, 2, '重复类型点击保留原刷新语义')
  assert.deepEqual(vibrations, ['light'], '类型筛选重复值不重复反馈')
  assert.equal(library.data.keyword, 'KT')
  assert.equal(library.data.categoryIndex, 1)
  assert.equal(library.data.capabilityFilterIndex, 1)
  assert.deepEqual(library.data.compareSelectedModels, ['A', 'B'])
  assert.equal(library.data.productComparison, comparison)
  library.onTypeTap(event({ index: 0 }))
  assert.equal(library.data.keyword, '')
  assert.deepEqual(library.data.compareSelectedModels, [])
  assert.equal(library.data.productComparison, null)
  assert.deepEqual(vibrations, ['light', 'light'], '真正切换产品类型时保留触感')
  library.onCategoryTap(event({}, { value: '1' }))
  library.onCategoryTap(event({}, { value: '1' }))
  library.onCapabilityTap(event({}, { value: '1' }))
  assert.deepEqual(vibrations, ['light', 'light', 'light', 'light'], '类型、类别和能力只在变化时反馈')
  library.toggleProductCompare(event({ model: 'A' }))
  library.toggleProductCompare(event({ model: 'A' }))
  assert.equal(vibrations.length, 6, '比较勾选和取消各反馈一次')
  library.openComparison()
  assert.equal(vibrations.length, 6, '空比较列表不能打开对比且不反馈')
  library.data.compareSelectedModels = ['A']
  library.data.products[0].compareSelected = true
  library.toggleProductCompare(event({ model: 'A' }))
  assert.deepEqual(library.data.compareSelectedModels, [])
  assert.equal(vibrations.length, 7, '移除有效比较选择反馈一次')

  let importResult = { ok: true }
  const detail = loadPage('pages/products/detail.js', {
    'pages/products/utils/dmx-product-import.js': {
      inspectDmxPreferences() {},
      readDmxPreferencesStatus: () => ({ ok: true, preferences: {} }),
      saveDmxProductImport: () => importResult,
    },
  })
  detail.data.dmxImportModes = [{ channelCount: '8' }, { channelCount: '16' }]
  detail.data.dmxImportChannelCount = ''
  detail.data.dmxImportAction = ''
  detail.data.dmxImportGroupsReadable = true
  detail.data.dmxImportVisible = true
  detail._dmxImportOpenedSignature = '{}'
  detail.selectDmxImportMode(event({ channelCount: '16' }))
  detail.selectDmxImportMode(event({ channelCount: '16' }))
  detail.selectDmxImportAction(event({ action: 'append' }))
  detail.selectDmxImportAction(event({ action: 'append' }))
  assert.deepEqual(vibrations.slice(-2), ['light', 'light'], 'DMX 导入选项只对变化反馈')
  const before = vibrations.length
  detail.confirmDmxProductImport()
  assert.deepEqual(vibrations.slice(before), ['medium'], '导入保存成功后反馈')
  detail.data.dmxImportVisible = true
  detail._dmxImportOpenedSignature = '{}'
  importResult = { ok: false, error: 'write failed' }
  const failedAt = vibrations.length
  detail.confirmDmxProductImport()
  assert.equal(vibrations.length, failedAt, '导入失败不反馈')
}

function testProjectsAndRecovery() {
  resetRuntime()
  let createResult = { id: 'p' }
  let restoreResult = true
  let removeResult = true
  const recordsMock = {
    createProject: () => createResult,
    getModuleMetadata: () => null,
    getWorkspaceSnapshot: () => ({ ok: true, projects: [], records: [], favorites: [], recoveryEntries: [] }),
    toggleFavoriteById: () => false,
    removeFavorite: () => removeResult,
    deleteProject: () => removeResult,
    getProjects: () => [{ id: 'p', name: 'P' }],
    getRecoveryEntries: () => [{ id: 'r', kind: 'project', snapshot: { name: 'P' } }],
    getStorageMigrationBackups: () => ({ ok: true, backups: [] }),
    restoreRecoveryEntry: () => restoreResult,
    restoreStorageMigrationBackup: () => restoreResult,
  }
  const projects = loadPage('pages/projects/projects.js', { 'utils/records.js': recordsMock })
  projects.refresh = () => {}
  projects.onShow()
  projects.data.tabs = ['项目', '收藏']
  projects.data.tabIndex = 0
  projects.data.projectFilters = [{ key: 'all' }, { key: 'wiring' }]
  projects.data.projectFilter = 'all'
  projects.data.favoriteModules = [{ key: 'all' }, { key: 'camera' }]
  projects.data.favoriteFilter = 'all'
  projects.onTabTap(event({ index: 1 }))
  projects.onTabTap(event({ index: 1 }))
  projects.onProjectFilterTap(event({ key: 'wiring' }))
  projects.onProjectFilterTap(event({ key: 'wiring' }))
  projects.onFavoriteFilterTap(event({ key: 'camera' }))
  assert.deepEqual(vibrations, ['light', 'light', 'light'], '项目页签与筛选只对变化反馈')
  projects.createProject()
  projects.cancelCreateProject()
  assert.equal(vibrations.length, 3, '取消创建不反馈')
  projects.createProject()
  projects.onProjectNameInput({ detail: { value: 'P' } })
  projects.submitCreateProject()
  assert.deepEqual(vibrations.slice(-1), ['medium'], '项目创建成功后反馈')
  createResult = null
  projects.createProject()
  projects.onProjectNameInput({ detail: { value: 'P' } })
  const beforeCreateFailure = vibrations.length
  projects.submitCreateProject()
  assert.equal(vibrations.length, beforeCreateFailure, '项目创建失败不增加反馈')

  const recovery = loadPage('pages/projects/recovery.js', {
    'utils/records.js': recordsMock,
    'utils/result-record-context.js': {
      discardInterruptedSession: () => restoreResult,
      getInterruptedSessions: () => ({ ok: true, sessions: [] }),
      resumeResultEditor: () => restoreResult,
    },
  })
  recovery.refresh = () => {}
  recovery.onShow()
  recovery.restoreEntry(event({ id: 'r' }))
  assert.equal(vibrations.at(-1), 'medium', '恢复成功后反馈')
  const beforeFail = vibrations.length
  restoreResult = false
  recovery.restoreEntry(event({ id: 'r' }))
  assert.equal(vibrations.length, beforeFail, '恢复失败不反馈')
  recovery.onHide()
  restoreResult = true
  recovery.restoreEntry(event({ id: 'r' }))
  assert.equal(vibrations.length, beforeFail, '页面隐藏后的恢复回调不反馈')

  const favoriteEvent = event({ id: 'f' })
  const revealFavorite = () => {
    const touch = clientX => ({ ...event({ list: 'favorites', id: 'f', index: 0 }), touches: [{ clientX, clientY: 50 }] })
    projects.onListSwipeStart(touch(200))
    projects.onListSwipeMove(touch(140))
    projects.onListSwipeEnd()
  }
  const beforeRemove = vibrations.length
  revealFavorite()
  projects.confirmRemoveFavorite(favoriteEvent)
  modalRequest.success({ confirm: false })
  assert.equal(vibrations.length, beforeRemove, '取消移除收藏不反馈')
  removeResult = false
  revealFavorite()
  projects.confirmRemoveFavorite(favoriteEvent)
  modalRequest.success({ confirm: true })
  assert.equal(vibrations.length, beforeRemove, '移除失败不反馈')
  removeResult = true
  revealFavorite()
  projects.confirmRemoveFavorite(favoriteEvent)
  modalRequest.success({ confirm: true })
  assert.equal(vibrations.at(-1), 'medium', '移除成功后反馈')
  const afterRemove = vibrations.length
  revealFavorite()
  projects.confirmRemoveFavorite(favoriteEvent)
  projects.onHide()
  modalRequest.success({ confirm: true })
  assert.equal(vibrations.length, afterRemove, '隐藏页的迟到移除回调不反馈')

  projects.onShow()
  projects.data.tabIndex = 0
  projects.data.projects = [{ id: 'p', name: 'P', recordCount: 0, lightingCount: 0 }]
  const projectEvent = event({ id: 'p', index: 0 })
  const revealProject = () => {
    const touch = clientX => ({ ...event({ list: 'projects', id: 'p', index: 0 }), touches: [{ clientX, clientY: 50 }] })
    projects.onListSwipeStart(touch(200))
    projects.onListSwipeMove(touch(140))
    projects.onListSwipeEnd()
  }
  revealProject()
  projects.confirmRemoveProject(projectEvent)
  modalRequest.success({ confirm: false })
  assert.equal(vibrations.length, afterRemove, '取消移入项目不反馈')
  removeResult = false
  revealProject()
  projects.confirmRemoveProject(projectEvent)
  modalRequest.success({ confirm: true })
  assert.equal(vibrations.length, afterRemove, '移入项目失败不反馈')
  removeResult = true
  revealProject()
  projects.confirmRemoveProject(projectEvent)
  modalRequest.success({ confirm: true })
  assert.deepEqual(vibrations.slice(afterRemove), ['medium'], '项目移入成功后反馈一次')
}

async function testReportCompletionAndSharedHelpers() {
  resetRuntime()
  let finishBuild
  const report = loadPage('pages/records/report.js', {
    'pages/records/report-model.js': {
      REPORT_WIDTH: 750,
      buildReportPayload() {},
      getProjectReportSections: () => [{ items: [{ id: 'item-a' }] }],
      getReportSourceFingerprint() {},
      loadProjectReportSource() { return { ok: true, project: { name: '测试' } } },
      summarizeSelection() { return {} },
    },
    'pages/records/report-pdf-export.js': {
      buildReportPdfFile: () => new Promise((resolve, reject) => { finishBuild = { resolve, reject } }),
    },
  })
  report.onLoad({ id: 'test' })
  report.updateSelection = (ids) => { report.data.selectedItemIds = ids }
  report.toggleReportItem(event({ id: 'item-a' }))
  assert.equal(vibrations.at(-1), 'light', '报告条目勾选变化反馈')
  const beforeInvalid = vibrations.length
  report.toggleReportItem(event({ id: 'unknown' }))
  assert.equal(vibrations.length, beforeInvalid, '无效报告条目不反馈')
  report._reportPages = [{ path: '/one.png' }, { path: '/two.png' }]
  report.data.currentPageIndex = 0
  report.setCurrentPage(0)
  assert.equal(vibrations.length, beforeInvalid, '重复页码不反馈')
  report.setCurrentPage(1)
  assert.equal(vibrations.at(-1), 'light', '报告翻页变化反馈')
  report._unloaded = false
  report._reportRevision = 2
  report._renderedPages = [{ path: '/one.png', width: 750, height: 900 }]
  report._buildingSignature = 'report-signature'
  report.finishReportGeneration(2)
  assert.equal(vibrations.at(-1), 'medium', '报告预览完成后反馈')
  const staleCount = vibrations.length
  report.finishReportGeneration(1)
  assert.equal(vibrations.length, staleCount, '过期预览任务不反馈')

  report.data.mode = 'preview'
  report._reportPages = [{ path: '/one.png', width: 750, height: 900 }]
  report.reportSignature = 'pdf-signature'
  report.releaseReportPdfCanvas = () => {}
  report.cleanupReportPdfFile = () => {}
  report.generateReportPdf()
  const successPromise = report._pdfPromise
  finishBuild.resolve({ filePath: '/tmp/report.pdf', pageCount: 1 })
  await successPromise
  assert.equal(vibrations.at(-1), 'medium', 'PDF 完成后反馈')

  report._reportPdfPath = ''
  report._reportPdfSignature = ''
  report.generateReportPdf()
  const canceledPromise = report._pdfPromise
  const beforeCancel = vibrations.length
  report.cancelReportPdfExport()
  finishBuild.resolve({ filePath: '/tmp/stale.pdf', pageCount: 1 })
  await canceledPromise
  assert.equal(vibrations.length, beforeCancel, '取消后迟到的 PDF 成功回调不反馈')

  report.generateReportPdf()
  const failedPromise = report._pdfPromise
  const beforeFailure = vibrations.length
  finishBuild.reject(new Error('write failed'))
  await failedPromise
  assert.equal(vibrations.length, beforeFailure, 'PDF 失败不反馈')

  const favoriteSource = fs.readFileSync(path.join(ROOT, 'pages/projects/projects.js'), 'utf8')
  const actionSource = fs.readFileSync(path.join(ROOT, 'utils/result-record-actions.js'), 'utf8')
  assert.match(actionSource, /function togglePageFavorite[\s\S]*?vibrate\('medium'\)/, '收藏 helper 负责自身成功反馈')
  assert.doesNotMatch(favoriteSource.match(/openFavorite\(event\) \{[\s\S]*?\n  \},/)?.[0] || '', /vibrate\(/, '打开收藏副本不重复触感')
  for (const [file, method] of [
    ['pages/tools/tools.js', 'openSettings'],
    ['pages/products/library.js', 'onSearchInput'],
    ['pages/projects/projects.js', 'onSearchInput'],
    ['pages/records/project.js', 'onProjectScroll'],
    ['pages/records/project.js', 'openProjectReport'],
  ]) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8')
    const body = source.match(new RegExp(`${method}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\},`))?.[0] || ''
    assert.doesNotMatch(body, /vibrate\(/, `${file}.${method} 不触感`)
  }
}

async function main() {
  testChangedChoicesAndSettingsPersistence()
  testProductSelectionsAndImport()
  testProjectsAndRecovery()
  await testReportCompletionAndSharedHelpers()
  console.log('haptics-ui-regression PASS: effective selections, persistence failures, successful callbacks, cancellation/stale guards, and shared-helper de-duplication')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
