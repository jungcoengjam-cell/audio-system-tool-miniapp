const assert = require('node:assert/strict')

let pageDefinition
const storage = new Map()
const timers = new Map()
let nextTimerId = 1
let nextNavigation = null
const toastCalls = []

global.Page = (definition) => { pageDefinition = definition }
global.setTimeout = (callback, delay = 0) => {
  const id = nextTimerId++
  timers.set(id, { callback, delay })
  return id
}
global.clearTimeout = (id) => timers.delete(id)
global.wx = {
  getStorageSync(key) { return storage.get(key) },
  setStorageSync(key, value) { storage.set(key, structuredClone(value)) },
  removeStorageSync(key) { storage.delete(key) },
  getWindowInfo() { return { windowHeight: 780 } },
  getAppBaseInfo() { return { theme: 'light' } },
  canIUse() { return false },
  navigateTo(options) { nextNavigation = options },
  nextTick(callback) { callback() },
  showToast(options) { toastCalls.push(options) },
  vibrateShort() {},
  hideKeyboard() {},
}

require('../pages/spl/spl.js')
const records = require('../utils/records')
const editor = require('../utils/result-record-context')

assert(pageDefinition, '声压估算页通过 Page 注册')

function makePage(panel) {
  const page = {}
  for (const [key, value] of Object.entries(pageDefinition)) {
    if (typeof value === 'function') page[key] = value
  }
  page.data = structuredClone(pageDefinition.data)
  page._pageVisible = false
  page._isUnloaded = false
  page.setData = function setData(changes, callback) {
    this.data = { ...this.data, ...changes }
    if (callback) callback()
  }
  page.selectComponent = (selector) => selector === '#coveragePanel' ? panel : null
  return page
}

function resetStorage(preferences = {}) {
  storage.clear()
  timers.clear()
  records.getWorkspaceSnapshot({ forceRefresh: true })
  storage.set('audioTool.spl.preferences', structuredClone(preferences))
}

const coverageScene = {
  version: 1,
  length: 24,
  width: 18,
  front: 3,
  rear: 21,
  targetSpl: 85,
  systemLevelDb: -10,
  speakers: [{ id: 1, model: 'TS-803C', x: 2, y: -5, on: true }],
}
const coveragePreferences = { coverage: coverageScene }
const coverageRecord = {
  module: 'spl',
  title: 'TS-803C 声场覆盖',
  summary: '24 m × 18 m · 覆盖 84.1%',
  preferences: coveragePreferences,
  resultText: '声场覆盖结果\n覆盖率：84.1%',
}
let coverageResetCalls = 0
const coveragePanel = {
  getCoveragePreferences: () => coveragePreferences,
  getCoverageRecord: () => coverageRecord,
  resetCoverage() { coverageResetCalls += 1; return true },
  exportCoverageReport(_parent, callbacks) {
    callbacks.onSuccess('/tmp/coverage.png', 960)
    return true
  },
}

const originalEstimatePreferences = {
  speakerModel: 'TS-803C',
  distanceText: '4',
  speakerCount: 1,
  summationMode: 'distributed',
}
resetStorage(originalEstimatePreferences)
const project = records.createProject('声场覆盖父页回归')
assert(project, '建立本地项目夹')
const estimatePayload = {
  module: 'spl',
  title: 'TS-803C × 1 只',
  summary: '4 m · 111 dB SPL · 常规叠加',
  preferences: originalEstimatePreferences,
  resultText: '声压级与功率估算\nTS-803C × 1 只',
}
const estimateRecord = records.addRecordToProject(estimatePayload, project.id, {
  name: '估算配置原名称',
  note: '估算配置原备注',
})
assert(estimateRecord, '保存估算基线记录及项目元数据')

const estimateSessionId = editor.openRecordEditor(estimateRecord, 'project-record', project.id)
assert(estimateSessionId, '打开原声压级项目记录会话')
const page = makePage(coveragePanel)
page.onLoad({ editorSessionId: estimateSessionId })
page._pageVisible = true
assert.equal(page.data.covering, false, '估算记录初始仍处于估算模式')
assert.equal(editor.isEditorDirty(page), false, '估算会话初始干净')
const estimateStateBeforeCoverage = {
  speakerIndex: page.data.speakerIndex,
  countIndex: page.data.countIndex,
  distanceText: page.data.distanceText,
  summationModeIndex: page.data.summationModeIndex,
}
assert.equal(page.openCoverage(), true, '从估算打开覆盖页')
assert.equal(editor.isEditorDirty(page), false, '仅切换到声场覆盖不改变原估算编辑会话')
assert.deepEqual({
  speakerIndex: page.data.speakerIndex,
  countIndex: page.data.countIndex,
  distanceText: page.data.distanceText,
  summationModeIndex: page.data.summationModeIndex,
}, estimateStateBeforeCoverage, '切换覆盖不改动估算输入')

page.toggleCoverageActions({ detail: { canUse: true, canReset: true } })
assert.equal(page.data.coverageCanUse, true, '子组件有效状态传到父页')
assert.equal(page.data.coverageCanReset, true, '子组件重置状态传到父页')
assert.equal(page.data.resultActionsVisible, true, '覆盖结果复用父级操作栏显隐')
assert.equal(page.prepareResultReport(), false, '覆盖模式阻止声压估算图片预生成')
assert.strictEqual(page.getRecordPayload(), coverageRecord, '覆盖记录原样来自子组件')
assert.deepEqual(page.getRecordLookupPayload(), { module: 'spl', preferences: coveragePreferences },
  '覆盖收藏查询只使用覆盖快照')
assert.equal(page.toggleCurrentFavorite(), true, '覆盖收藏使用当前子场景')
const savedCoverageFavorite = records.getFavoriteByPayload(coverageRecord)
assert(savedCoverageFavorite, '收藏存下覆盖快照')
assert.deepEqual(savedCoverageFavorite.preferences, coveragePreferences, '收藏中没有估算参数')
assert.equal(page.openSharePreview(), true, '父级分享入口在覆盖模式委派声场图生成')
assert.equal(page.data.shareSheetVisible, true, '覆盖报告打开共用分享面板')
page.closeSharePreview({ silent: true })

assert.equal(page.requestReset(), true, '覆盖清空委派给子组件')
assert.equal(coverageResetCalls, 1, '清空未触发声压估算重置')
assert.equal(page.data.distanceText, estimateStateBeforeCoverage.distanceText, '覆盖重置保留估算距离')

page.data = { ...page.data, canUseResultActions: false, isCalculationPending: true }
assert.equal(page.openProjectSheet(), true, '估算无效或 pending 时仍可保存有效覆盖')
page.setProjectTarget(project)
assert.equal(page.data.projectConfigName, coverageRecord.title, '覆盖项目详情不读估算记录元数据')
assert.equal(page.data.projectConfigNote, '', '跨模式项目详情不继承估算备注')
page.data.projectConfigName = coverageRecord.title
page.data.projectConfigNote = '声场布置'
assert.equal(page.saveProjectConfiguration(), true, '保存覆盖项目配置')
assert.equal(records.getRecordById(estimateRecord.id).preferences.coverage, undefined,
  '覆盖保存没有覆盖原声压级记录')
assert.deepEqual(records.getRecordByPayload(coverageRecord).preferences, coveragePreferences,
  '项目中新增的记录保持覆盖快照')

page.data = { ...page.data, canUseResultActions: true, isCalculationPending: false }
page.backToEstimate()
assert.equal(page.data.covering, false, '返回声压级模式')
assert.equal(editor.isEditorDirty(page), false, '返回原模式仍不产生编辑改动')
assert.equal(page.data.currentFavorite, false, '切回后收藏状态按估算记录重新同步')
editor.finalizeResultEditor(page)
assert.deepEqual(storage.get('audioTool.spl.preferences'), originalEstimatePreferences,
  '退出记录编辑时恢复原估算偏好')

const favoriteSessionId = editor.openRecordEditor(savedCoverageFavorite, 'favorite')
assert(favoriteSessionId, '打开覆盖收藏编辑会话')
const favoritePage = makePage(coveragePanel)
favoritePage.onLoad({ editorSessionId: favoriteSessionId })
assert.equal(favoritePage.data.covering, true, '从收藏快照直达覆盖模式')
assert.deepEqual(favoritePage.data.coverageSource.coverage, coverageScene, '收藏快照传入声场组件')
editor.discardResultEditor(favoritePage)
assert.deepEqual(storage.get('audioTool.spl.preferences'), originalEstimatePreferences,
  '关闭覆盖收藏会话恢复原临时估算偏好')

resetStorage(originalEstimatePreferences)
const savedCoverageProject = records.createProject('覆盖记录恢复')
const savedCoverage = records.addRecordToProject(coverageRecord, savedCoverageProject.id, {
  name: coverageRecord.title,
  note: '',
})
assert(savedCoverage, '建立可恢复的覆盖项目记录')
const coverageSessionId = editor.openRecordEditor(savedCoverage, 'project-record', savedCoverageProject.id)
assert(coverageSessionId, '打开覆盖项目记录会话')
const restoredPage = makePage(coveragePanel)
restoredPage.onLoad({ editorSessionId: coverageSessionId })
assert.equal(restoredPage.data.covering, true, '覆盖记录恢复时直接进入覆盖模式')
assert.equal(restoredPage.data.coverageRequested, true, '覆盖记录请求子面板')
assert.deepEqual(restoredPage.data.coverageSource.coverage, coverageScene, '原覆盖快照传给子组件')
assert.equal(restoredPage.data.coverageSource.count,
  restoredPage.data.counts[restoredPage.data.countIndex], '覆盖记录 source 数量与页面默认估算数量一致')
assert.deepEqual(editor.getSession(coverageSessionId).baselinePreferences, coveragePreferences,
  '编辑基线保留覆盖快照且不混入估算字段')
editor.finalizeResultEditor(restoredPage)
assert.deepEqual(storage.get('audioTool.spl.preferences'), originalEstimatePreferences,
  '覆盖记录退出后恢复原临时估算偏好')

resetStorage({ ...originalEstimatePreferences, coverage: null })
const invalidCoveragePage = makePage({ getCoveragePreferences: () => null })
invalidCoveragePage.onLoad()
assert.equal(invalidCoveragePage.data.covering, true, '损坏的覆盖字段不会回退为估算页')
assert.equal(Object.prototype.hasOwnProperty.call(invalidCoveragePage.data.coverageSource, 'coverage'), true,
  '损坏值仍传给子组件显式拒绝')
assert.equal(invalidCoveragePage.data.coverageSource.coverage, null, '损坏值不会被替换为估算导入场景')

let coverageDefinition
global.Component = definition => { coverageDefinition = definition }
require('../pages/products/coverage/index')
const coverageKey = 'audioTool.spl.coverage.preferences'

function openRealCoveragePage(options = {}) {
  const panel = { ...coverageDefinition.methods, data: structuredClone(coverageDefinition.data) }
  const host = makePage(panel)
  host.selectComponent = () => panel._scene ? panel : null
  panel.setData = function setData(changes, callback) { Object.assign(this.data, changes); if (callback) callback() }
  panel.triggerEvent = (name, detail) => { if (name === 'scenechange') host.onCoverageSceneChange({ detail }) }
  host.onLoad(options)
  if (!host.data.covering) assert.equal(host.openCoverage(), true)
  panel.data.source = host.data.coverageSource
  panel.data.active = true
  coverageDefinition.lifetimes.attached.call(panel)
  return { host, panel }
}

function closeRealCoveragePage({ host, panel }) {
  host.onUnload()
  coverageDefinition.lifetimes.detached.call(panel)
}

function blurRoom(panel, field, value) {
  panel.onRoomFieldBlur({ currentTarget: { dataset: { field } }, detail: { value } })
}

resetStorage(originalEstimatePreferences)
const ordinary = openRealCoveragePage()
blurRoom(ordinary.panel, 'length', '8')
blurRoom(ordinary.panel, 'width', '5')
ordinary.panel.toggleCatalogPicker()
ordinary.panel.onCatalogKeywordInput({ detail: { value: 'TK-M10' } })
ordinary.panel.onCatalogChange({ currentTarget: { dataset: { model: 'TK-M10' } } })
const speaker = ordinary.panel._scene.speakers[0]
ordinary.panel._field = {
  hit: () => ({ id: speaker.id }), position: (x, y) => ({ x, y }),
  preview() {}, render() { return null },
}
const beforeDrag = structuredClone(storage.get(coverageKey))
ordinary.panel.onCanvasTouchStart({ touches: [{ x: speaker.x, y: speaker.y }] })
ordinary.panel.onCanvasTouchMove({ touches: [{ x: 6.25, y: -2.5 }] })
assert.deepEqual(storage.get(coverageKey), beforeDrag, '拖动中不写入本地偏好')
ordinary.panel.onCanvasTouchEnd()
const savedScene = ordinary.panel.getCoveragePreferences()
assert.deepEqual([savedScene.coverage.length, savedScene.coverage.width, savedScene.coverage.speakers[0].model,
  savedScene.coverage.speakers[0].x, savedScene.coverage.speakers[0].y], [8, 5, 'TK-M10', 6.25, -2.5])
assert.deepEqual(storage.get(coverageKey), savedScene, '拖动结束保存独立声场偏好')
assert.deepEqual(storage.get('audioTool.spl.preferences'), originalEstimatePreferences, '声场不覆盖估算偏好')

ordinary.panel.data.shareDisabled = false
ordinary.host.toggleCoverageActions({ detail: { canUse: true, canReset: true } })
const resumePayload = ordinary.host.getRecordPayload()
const resumeFavorite = records.saveFavoriteSnapshot(resumePayload)
const resumeProject = records.createProject('声场恢复回归')
const resumeRecord = records.addRecordToProject(resumePayload, resumeProject.id, { name: resumePayload.title, note: '' })
ordinary.host.backToEstimate()
closeRealCoveragePage(ordinary)

const unopened = makePage(null)
unopened.onLoad()
unopened.onUnload()
assert.deepEqual(storage.get(coverageKey), savedScene, '未打开声场的普通页不覆盖已记住的布置')
const reopened = openRealCoveragePage()
assert.deepEqual(reopened.panel.getCoveragePreferences(), savedScene, '退出工具主页再打开恢复场地和音箱坐标')

for (const [item, kind, projectId] of [[resumeFavorite, 'favorite', ''], [resumeRecord, 'project-record', resumeProject.id]]) {
  const sessionId = editor.openRecordEditor(item, kind, projectId)
  const editing = openRealCoveragePage({ editorSessionId: sessionId })
  assert.deepEqual(editing.panel.getCoveragePreferences(), savedScene, `${kind} 使用记录快照`)
  blurRoom(editing.panel, 'length', '9')
  if (kind === 'favorite') editor.discardResultEditor(editing.host)
  else editor.finalizeResultEditor(editing.host)
  blurRoom(editing.panel, 'length', '10')
  closeRealCoveragePage(editing)
  assert.deepEqual(storage.get(coverageKey), savedScene, `${kind} 及会话结束后不覆盖普通声场`)
}

reopened.panel.resetCoverage()
assert.equal(storage.get(coverageKey).coverage.speakers.length, 0, '显式重置保存空布置')
closeRealCoveragePage(reopened)
const afterReset = openRealCoveragePage()
assert.equal(afterReset.panel._scene.speakers.length, 0, '重开不恢复重置前的音箱')
closeRealCoveragePage(afterReset)

console.log('SPL 覆盖父页调度、会话、收藏/项目与恢复回归通过')
