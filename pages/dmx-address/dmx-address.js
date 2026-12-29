let markToolLoadStage = () => false
try {
const performanceProbe = require('../../utils/performance')
if (typeof performanceProbe.markToolLoadStage === 'function') {
markToolLoadStage = (route, phase) => {
try { return performanceProbe.markToolLoadStage(route, phase) } catch (error) { return false }
}
}
markToolLoadStage('/pages/dmx-address/dmx-address', 'module')
} catch (error) {}

const { DMX_UNIVERSE_SIZE, MAX_GROUPS } = require('../../utils/dmx-address')
const { printPerformanceSummary, startMeasurement, beginToolLoadProbe, cancelToolLoadProbe } = require('../../utils/performance')
const { dmxFixtures, stageLightingProductIndex } = require('../../data/stage-lighting')
const { getFixtureVisual } = require('../common/fixture-visual')
const {
FIXTURE_DETAIL_PAGE_SIZE,
CHANNEL_GUIDE_FIXTURE_MODELS,
UNIVERSE_LABELS,
getFixtureProgressKey,
buildResultView,
} = require('./result-view')
const { createGroup, buildPreferences } = require('./group-input')
const { createFixtureCatalog } = require('./fixture-catalog')
const { createFixturePickerMethods } = require('./fixture-picker')
const { createDmxAddressResultReportUiMethods } = require('./result-report-ui')
const records = require('../../utils/records')
const lightingWorkspace = require('../common/lighting-workspace')
const { fixtureFingerprint } = lightingWorkspace
const {
getLightingViewportMetrics,
getFixtureSearchScrollMetrics,
} = require('./viewport')
const { vibrate } = require('../../utils/haptics')
const nativeImagePreview = require('../native-image-preview')
const { isPageContextCurrent } = require('../../utils/report-image-actions')
const {
cancelResultReportGeneration,
createResultReportData,
createResultReportMethods,
resetStaleResultReport,
} = require('../../utils/result-report-controller')
const { createDmxSheetLifecycleMethods } = require('./sheet-lifecycle')
const { createDmxCardInteractionMethods } = require('./card-interactions')
const {
addPageToActiveProject,
syncPageFavorite,
togglePageFavorite,
} = require('../../utils/result-record-actions')
const PROGRESS_KEY = 'audioTool.dmxAddress.progress'
const CALCULATION_DELAY = 160
const PROGRESS_SAVE_DELAY = 120
const LIGHTING_GROUP_COLORS = ['#8a2bff', '#007aff', '#00b8ba']
const resultReportMethods = createResultReportMethods({
performancePrefix: 'DMX',
emptyToast: '暂无可生成的编址结果',
})
const resultReportUiMethods = createDmxAddressResultReportUiMethods({ resultReportMethods, isPageContextCurrent, vibrate })
const dmxPageMethodRuntime = {
wx: new Proxy({}, {
get(_target, key) {
const currentWx = wx
const value = currentWx[key]
return typeof value === 'function' ? value.bind(currentWx) : value
},
}),
Date: { now: () => Date.now() },
setTimeout: (...args) => setTimeout(...args),
clearTimeout: (...args) => clearTimeout(...args),
}
const sheetLifecycleMethods = createDmxSheetLifecycleMethods({ ...dmxPageMethodRuntime, cancelResultReportGeneration })
const cardInteractionMethods = createDmxCardInteractionMethods(dmxPageMethodRuntime)
function samePageDataValue(left, right) {
if (Object.is(left, right)) return true
if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
if (Array.isArray(left) !== Array.isArray(right)) return false
if (Array.isArray(left) && left.length !== right.length) return false
const leftKeys = Object.keys(left)
const rightKeys = Object.keys(right)
if (leftKeys.length !== rightKeys.length) return false
return leftKeys.every((key) => Object.prototype.hasOwnProperty.call(right, key)
&& samePageDataValue(left[key], right[key]))
}
const fixtureCatalog = createFixtureCatalog(dmxFixtures, { getFixtureDisplayName })
const {
ALL_FIXTURE_CATEGORIES,
FIXTURE_SEARCH_CATEGORIES,
DEFAULT_FIXTURE_SEARCH,
decorateBatchRows,
} = fixtureCatalog
let channelGuideApi = null
function getChannelGuideApi() {
  if (!channelGuideApi) channelGuideApi = require('./utils/dmx-channel-guide')
  return channelGuideApi
}
function writeFixtureProgress(calculationSignature, checkedFixtureKeys) {
try {
wx.setStorageSync(PROGRESS_KEY, {
calculationSignature,
keys: [...checkedFixtureKeys],
})
} catch (error) {
// 进度标记属于辅助功能，存储失败时仍保留当前页面内的选中状态。
}
}
function makeStableId(prefix) {
return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
function endAddressText(fixture) {
return `${fixture.universeLabel}${String(fixture.endAddress).padStart(3, '0')}`
}
function getFixtureDisplayName(fixture, fallback = '') {
const name = String(fixture?.name || fallback || '').trim()
if (/平板柔光灯/.test(name)) return '平板柔光灯'
if (/成像灯/.test(name)) return '成像灯'
if (/摇头灯/.test(name)) return '摇头灯'
if (/柔光灯/.test(name)) return '柔光灯'
return name.replace(/^\s*\d+(?:\.\d+)?\s*W\s*/i, '').replace(/\s*[（(].*?[）)]/g, '').trim() || name
}
function getFixtureTint(index) {
return [
'rgba(138,43,255,0.15)',
'rgba(0,122,255,0.15)',
'rgba(0,184,186,0.15)',
][index % LIGHTING_GROUP_COLORS.length]
}
function getFixtureRange(fixtures = []) {
if (!fixtures.length) return ''
return `${fixtures[0].addressText}–${endAddressText(fixtures[fixtures.length - 1])}`
}
function getFixturePlacementLabel(layout, stableId) {
const position = layout?.positionsById?.[stableId]
if (position?.kind === 'ground' || position?.ground === true) return '舞台地面'
if (!position?.rodId) return '未放置'
const rods = [
...(layout.internalRods || []),
...(layout.frontRods || []),
...(layout.legacySideRods || []),
]
const rod = rods.find((item) => String(item.id) === String(position.rodId))
if (!rod) return '已放置'
const internalIndex = (layout.internalRods || []).findIndex((item) => String(item.id) === String(rod.id))
if (internalIndex >= 0) return `灯杆${internalIndex + 1}`
const frontIndex = (layout.frontRods || []).findIndex((item) => String(item.id) === String(rod.id))
if (frontIndex >= 0) return `面光杆${frontIndex + 1}`
return `${rod.side === 'left' ? '左侧光' : '右侧光'}${Number(rod.positionIndex) + 1}`
}
function buildOccupancyUniverses(result, selectedLabel = 'A') {
return UNIVERSE_LABELS.map((label) => {
const fixtures = result?.fixtures?.filter((fixture) => fixture.universeLabel === label) || []
const occupiedChannels = fixtures.reduce((sum, fixture) => sum + fixture.channelCount, 0)
const segments = (result?.groups || []).flatMap((group) => {
const groupFixtures = group.fixtures.filter((fixture) => fixture.universeLabel === label)
if (!groupFixtures.length) return []
const startAddress = Math.min(...groupFixtures.map((fixture) => fixture.startAddress))
const endAddress = Math.max(...groupFixtures.map((fixture) => fixture.endAddress))
return [{
id: `${label}-${group.stableId || group.id}`,
name: group.name,
color: LIGHTING_GROUP_COLORS[group.groupIndex % LIGHTING_GROUP_COLORS.length],
leftPercent: ((startAddress - 1) / 512) * 100,
widthPercent: ((endAddress - startAddress + 1) / 512) * 100,
rangeText: `${label}${String(startAddress).padStart(3, '0')}–${label}${String(endAddress).padStart(3, '0')}`,
}]
})
return {
label,
selected: label === selectedLabel,
occupiedChannels,
occupiedText: `${occupiedChannels} / 512`,
usagePercent: Math.min(100, (occupiedChannels / 512) * 100),
usageText: `${occupiedChannels} / 512 CH`,
segments,
}
})
}
function restoreLightingGroups(scheme) {
return (scheme?.preferences?.groups || []).map((saved, index) => {
const fixture = stageLightingProductIndex.get(String(saved.fixtureModel || '').trim())
const knownModel = Boolean(fixture)
const fixtureSource = saved.fixtureSource === 'library'
? 'library'
: saved.fixtureSource === 'custom'
? 'custom'
: knownModel ? 'library' : 'custom'
const channelModes = fixture?.channelModes || []
const targetUniverse = UNIVERSE_LABELS.includes(String(saved.targetUniverse || '').toUpperCase())
? String(saved.targetUniverse).toUpperCase()
: 'A'
return {
...saved,
id: `group-${index + 1}`,
_lightingGroupId: scheme.groupIds[index] || makeStableId('group'),
name: String(saved.name || (fixture ? `${fixture.model} ${fixture.name}` : `灯具组 ${index + 1}`)),
fixtureSource,
fixtureModel: String(saved.fixtureModel || ''),
fixtureName: fixture?.name || '',
channelModes,
channelModeIndex: channelModes.indexOf(Number(saved.channelCount)),
libraryChannelCount: String(saved.libraryChannelCount || saved.channelCount || ''),
customName: String(saved.customName || saved.name || ''),
customChannelCount: String(saved.customChannelCount || saved.channelCount || ''),
channelCount: String(saved.channelCount || ''),
fixtureCount: String(saved.fixtureCount || ''),
targetUniverse,
targetUniverseIndex: UNIVERSE_LABELS.indexOf(targetUniverse),
}
})
}
Page({
data: {
activeWorkspace: 'config',
startAddressText: '1',
allocationMode: 'auto',
allocationModeOptions: ['连续分配', '按组分域'],
allocationModeIndex: 0,
startAddressDisplay: '001',
universeOptions: UNIVERSE_LABELS,
groups: [],
groupEditorOpen: false,
groupEditorIndex: -1,
groupScrollIntoView: '',
totalFixtureCount: 0,
totalCheckedCount: 0,
result: null,
currentFavorite: false,
maximumGroups: MAX_GROUPS,
fixtureSearchOpen: false,
fixturePickerClosing: false,
fixtureSearchKeyword: '',
fixtureSearchCategory: ALL_FIXTURE_CATEGORIES,
fixtureSearchCategories: FIXTURE_SEARCH_CATEGORIES,
fixtureSearchResults: [],
fixtureSearchTotal: 0,
fixtureSearchGroupIndex: -1,
fixtureSearchSelectedModel: '',
fixtureBatchOpen: false,
batchSelectedItems: [],
batchSelectedTotal: 0,
fixtureChannelGuide: null,
fixtureChannelGuideDetail: null,
fixtureChannelGuideDetailExpanded: false,
fixtureChannelGuideClosing: false,
resultReportPreviewClosing: false,
...createResultReportData(),
contextRows: [],
projectSaveRows: [],
contextIndex: 0,
contextName: '临时设置',
currentContextTemporary: true,
contextError: '',
statusBarHeight: 24,
navigationHeight: 68,
shareTop: 30,
windowHeight: 844,
windowWidth: 390,
overlaySafeTop: 76,
overlaySafeBottom: 12,
overlayMaxHeight: 756,
overlayCenterTop: 454,
overlaySearchMaxHeight: 742,
overlaySearchSheetHeight: 658,
fixtureSearchResultsHeight: 460,
fixtureBatchFooterHeight: 0,
batchSelectedListHeight: 0,
overlayPendingMaxHeight: 675,
overlayAddMaxHeight: 742,
overlaySaveMaxHeight: 557,
overlayGuideHeight: 692,
overlayReportHeight: 708,
overlaySaveListMaxHeight: 286,
showSaveNewProject: false,
saveProjectClosing: false,
showNewProjectNameInput: false,
newProjectName: '',
projectSaveError: '',
projectSaveBusy: false,
pendingProjectSaveId: '',
saveRetryAvailable: false,
undoDeleteAvailable: false,
undoDeleteText: '',
restoredGroupId: '',
deleteCardOffsets: {},
occupancyUniverses: [],
selectedUniverseFixtures: [],
selectedUniverseLabel: 'A',
floatingGroup: null,
floatingVisible: false,
floatingClosing: false,
floatingStyle: '',
floatingChipLimit: 0,
floatingSwipeOffset: 0,
floatingSwipeDragging: false,
pendingChange: null,
pendingChangeClosing: false,
removedDetailsExpanded: false,
addressDetailsExpanded: false,
selecting: false,
pickedGroups: {},
pickedCount: 0,
deleteDialog: null,
deleteDialogClosing: false,
fixtureAddPreview: null,
},
...sheetLifecycleMethods,
onLoad(options = {}) {
markToolLoadStage('/pages/dmx-address/dmx-address', 'onLoad')
this._nextGroupId = 1
this._selectedUniverseLabel = 'A'
this._expandedUniverseLabels = new Set()
this._resultViewMode = 'universe'
this._selectedGroupId = ''
this._expandedGroupIds = new Set()
this._fixtureProgressSignature = ''
this._checkedFixtureKeys = new Set()
this._fixtureProgressTimer = null
this._fixtureSearchTimer = null
this._fixtureSearchNeedsRefresh = false
this._fixtureSearchToken = 0
this._detailVisibleLimit = FIXTURE_DETAIL_PAGE_SIZE
this._fixtureDetailLoading = false
this._contextId = ''
this._workspaceRevision = null
this._scheme = null
this._undoScheme = null
this._undoExpireAt = 0
this._undoExpiryTimer = null
this._undoExpiryToken = 0
this._floatingOrigin = null
this._floatingTransitionId = 0
this._floatingTransitionTimer = null
this._floatingPositionRequestId = 0
this._floatingClosing = false
this._floatingTouchStart = null
this._touchGestureToken = 0
this._pendingScheme = null
this._pendingStartAddressText = null
this._skipNextShowReload = true
this._pageAlive = true
this._pageVisible = false
this._sheetCloseTimers = Object.create(null)
this._sheetCloseTokens = Object.create(null)
this._viewportUpdateToken = 0
this._modalEpoch = 0
this._undoContextId = ''
this._undoRevision = null
this._undoGroups = []
this._pendingDelete = null
this._preserveDeleteUndoForCommit = false
const initialViewportMetrics = this.updateViewportMetrics({}, undefined, { submit: false })
let loaded
if (options.lightingLegacyRecord || options.lightingCatalogImport) {
loaded = lightingWorkspace.importLegacyLightingPreferences()
} else {
loaded = lightingWorkspace.readLightingWorkspace()
}
if (!loaded.ok) {
this.setData({ ...initialViewportMetrics, contextError: loaded.error || '读取灯光方案失败，请重试。' })
return
}
const requestedProjectId = String(options.lightingProjectId || '')
if (requestedProjectId && requestedProjectId !== loaded.contextId) {
const switched = lightingWorkspace.switchLightingContext(
requestedProjectId,
loaded.scheme,
loaded.revision,
loaded.contextId,
)
if (!switched.ok) {
this.setData({ ...initialViewportMetrics, contextError: switched.error === 'conflict'
? '方案刚刚在其他页面更新，请返回项目后重新打开。'
: switched.error || '打开项目灯光方案失败。' })
return
}
loaded = lightingWorkspace.readLightingWorkspace(requestedProjectId)
if (!loaded.ok) {
this.setData({ ...initialViewportMetrics, contextError: loaded.error || '打开项目灯光方案失败。' })
return
}
}
this.applyWorkspaceState(loaded, 'onLoad', { coldInitialization: true, initialViewportMetrics })
},
onReady() {
markToolLoadStage('/pages/dmx-address/dmx-address', 'onReady')
},
switchWorkspace(event) {
const workspace = event.currentTarget.dataset.workspace === 'plan' ? 'plan' : 'config'
if (workspace === this.data.activeWorkspace) return
if (workspace === 'plan') this.flushScheduledCalculation()
vibrate('light')
this.setData({ activeWorkspace: workspace })
},
onShow() {
cancelToolLoadProbe?.('灯具编址')
nativeImagePreview.onShow(this)
this._pageVisible = true
this.resumeDeleteUndoExpiry()
const restoreFixtureSearch = Boolean(this._fixtureSearchNeedsRefresh
&& !this.data.fixturePickerClosing
&& (this.data.fixtureSearchOpen || this.data.fixtureBatchOpen))
if (!restoreFixtureSearch && this._fixtureSearchNeedsRefresh) this._fixtureSearchNeedsRefresh = false
if (restoreFixtureSearch) this._fixtureSearchNeedsRefresh = false
const applyRestoredFixtureSearch = () => {
if (restoreFixtureSearch) this.applyFixtureSearch(this._fixtureSearchOffset)
}
if (this._skipNextShowReload) {
this._skipNextShowReload = false
applyRestoredFixtureSearch()
return
}
let workspaceApplied = false
if (this._contextId) {
workspaceApplied = this.refreshLightingWorkspace(restoreFixtureSearch ? {
preserveFixturePicker: true,
onFixturePickerReady: applyRestoredFixtureSearch,
} : undefined)
}
if (restoreFixtureSearch && !workspaceApplied) applyRestoredFixtureSearch()
},
updateViewportMetrics(size = {}, callback, options = {}) {
const metrics = getLightingViewportMetrics(size)
const layout = getFixtureSearchScrollMetrics(metrics, this.data.fixtureBatchOpen, this.data.batchSelectedItems?.length || 0)
const nextMetrics = { ...metrics, ...layout }
if (options.submit !== false) this.setData(nextMetrics, callback)
return nextMetrics
},
onResize(event = {}) {
if (!this._pageAlive || !this._pageVisible) return
const resizeToken = (Number(this._viewportUpdateToken) || 0) + 1
this._viewportUpdateToken = resizeToken
const wasClosing = this._floatingClosing
this.cancelFloatingTransition()
this.resetTouchGestures()
if (wasClosing) {
this._floatingClosing = false
this._floatingOrigin = null
this.setData({ groupScrollIntoView: '', floatingGroup: null, floatingVisible: false, floatingClosing: false, floatingStyle: '', floatingSwipeOffset: 0, floatingSwipeDragging: false })
if (this.data.fixtureChannelGuide) this.closeFixtureChannelGuide()
}
this.updateViewportMetrics(event.size || {}, () => {
if (!this._pageAlive || !this._pageVisible || resizeToken !== this._viewportUpdateToken) return
if (!wasClosing && this.data.floatingGroup) this.repositionFloatingCard(this.data.floatingGroup)
})
},
retryLightingWorkspace() {
if (!this._contextId) {
const loaded = lightingWorkspace.readLightingWorkspace()
if (loaded.ok) this.applyWorkspaceState(loaded, 'retryLoad')
else this.setData({ contextError: loaded.error || '读取灯光方案失败。' })
return
}
this.refreshLightingWorkspace()
},
onShareAppMessage() {
return {
title: '灯具编址',
path: '/pages/dmx-address/dmx-address',
}
},
applyWorkspaceState(workspace, source = 'workspace', options = {}) {
const coldInitialization = options.coldInitialization === true
const scheme = workspace.scheme || lightingWorkspace.createLightingScheme()
const calculation = lightingWorkspace.calculateScheme(scheme)
const contextChanged = Boolean(this._contextId && workspace.contextId !== this._contextId)
const previousFixtureSearchGroupIndex = Number(this.data.fixtureSearchGroupIndex)
const previousFixtureSearchGroup = previousFixtureSearchGroupIndex >= 0
? this.data.groups[previousFixtureSearchGroupIndex]
: null
const groups = restoreLightingGroups(scheme)
let preservedFixtureSearchGroupIndex = previousFixtureSearchGroupIndex
let preserveFixturePicker = Boolean(options.preserveFixturePicker
&& source === 'workspaceRefresh'
&& !contextChanged
&& this._pageAlive
&& !this.data.fixturePickerClosing
&& (this.data.fixtureSearchOpen || this.data.fixtureBatchOpen))
if (preserveFixturePicker && this.data.fixtureSearchOpen && previousFixtureSearchGroupIndex >= 0) {
const previousGroupId = previousFixtureSearchGroup?._lightingGroupId
preservedFixtureSearchGroupIndex = groups.findIndex((group) => group._lightingGroupId === previousGroupId)
if (!previousGroupId || preservedFixtureSearchGroupIndex < 0) preserveFixturePicker = false
}
this.dismissMainSheetsImmediately({
preserveFixturePicker,
preserveSaveProjectExit: options.preserveSaveProjectExit === true,
})
this._pendingDelete = null
const gesturePatch = this.resetTouchGestures({ submit: !coldInitialization })
this._modalEpoch += 1
this.cancelFloatingTransition()
this.invalidateDeleteUndo()
this._pendingScheme = null
this._draftScheme = null
this._unsavedScheme = false
this.syncUnsavedLeaveGuard()
this._floatingOrigin = null
this._floatingClosing = false
if (contextChanged || !UNIVERSE_LABELS.includes(this._selectedUniverseLabel)) this._selectedUniverseLabel = 'A'
const cleanupPatch = {
groupScrollIntoView: '',
pendingChange: null,
removedDetailsExpanded: false,
addressDetailsExpanded: false,
selecting: false,
pickedGroups: {},
pickedCount: 0,
deleteDialog: null,
deleteDialogClosing: false,
fixtureAddPreview: null,
floatingGroup: null,
floatingVisible: false,
floatingClosing: false,
floatingStyle: '',
}
if (!coldInitialization) this.setData(cleanupPatch)
this._contextId = workspace.contextId
this._workspaceRevision = workspace.revision
this._scheme = calculation.ok && calculation.valid ? calculation.scheme : scheme
this._calculationResult = calculation.result
this._selectedUniverseLabel = this._selectedUniverseLabel || 'A'
this._nextGroupId = groups.length + 1
this._checkedFixtureKeys = new Set()
if (calculation.ok && calculation.valid) {
for (const fixture of calculation.result.fixtures) {
if (this._scheme.checksById[fixture.stableId]?.fingerprint === fixtureFingerprint(fixture)) {
this._checkedFixtureKeys.add(getFixtureProgressKey(fixture))
}
}
}
this._lastCalculationSignature = JSON.stringify(scheme.preferences)
this._lastStoredPreferenceSignature = this._lastCalculationSignature
this._fixtureProgressSignature = this._lastCalculationSignature
this._selectedUniverseLabel = UNIVERSE_LABELS.includes(this._selectedUniverseLabel)
? this._selectedUniverseLabel
: 'A'
const contextList = lightingWorkspace.getLightingContexts()
let currentFavorite = false
if (coldInitialization && contextList.ok && calculation.ok && calculation.valid) {
try {
currentFavorite = Boolean(records.getFavoriteByPayload({
module: 'dmxAddress',
preferences: buildPreferences({
groups,
startAddressText: scheme.preferences.startAddressText || '1',
allocationMode: scheme.preferences.allocationMode === 'manual' ? 'manual' : 'auto',
}),
}))
} catch (error) {
// Preparing the first icon is opportunistic; the post-render sync below
// remains authoritative and preserves its existing failure behavior.
}
}
const contextRows = contextList.ok ? contextList.rows : []
const projectSaveRows = contextRows.filter((item) => !item.temporary && !item.orphan)
const contextIndex = Math.max(0, contextRows.findIndex((item) => item.id === workspace.contextId))
const pageView = this.buildPageViewData(this._calculationResult, groups, this._scheme)
this.setMeasuredResultData({
...(coldInitialization ? {
...options.initialViewportMetrics,
...gesturePatch,
...cleanupPatch,
editorDirty: false,
currentFavorite,
} : {}),
...pageView,
groups,
startAddressText: scheme.preferences.startAddressText || '1',
allocationMode: scheme.preferences.allocationMode === 'manual' ? 'manual' : 'auto',
allocationModeIndex: scheme.preferences.allocationMode === 'manual' ? 1 : 0,
startAddressDisplay: Number.isInteger(Number(scheme.preferences.startAddressText))
? String(Number(scheme.preferences.startAddressText)).padStart(3, '0')
: String(scheme.preferences.startAddressText || ''),
contextRows,
projectSaveRows,
contextIndex,
contextName: contextRows[contextIndex]?.name || (workspace.contextId === 'temporary' ? '临时设置' : '项目'),
currentContextTemporary: workspace.contextId === lightingWorkspace.TEMPORARY_CONTEXT_ID,
contextError: contextList.ok ? '' : contextList.error,
...(preserveFixturePicker && this.data.fixtureSearchOpen ? {
fixtureSearchGroupIndex: preservedFixtureSearchGroupIndex,
fixtureSearchSelectedModel: groups[preservedFixtureSearchGroupIndex]?.fixtureModel || '',
} : {}),
}, { source }, () => {
if (coldInitialization && !this._pageAlive) return
this.syncFavorite()
if (preserveFixturePicker && typeof options.onFixturePickerReady === 'function') options.onFixturePickerReady()
})
},
buildPageViewData(result, groups = this.data.groups, scheme = this._scheme) {
const validResult = result?.valid ? result : null
const selectedUniverseFixtures = []
const groupCards = groups.map((group, index) => {
const calculated = validResult?.groups?.find((item) => item.stableId === group._lightingGroupId)
const fixture = group.fixtureSource === 'library' && stageLightingProductIndex.get(group.fixtureModel)
const fixtures = calculated?.fixtures || []
const fixtureChips = fixtures.map((item) => {
const chip = {
stableId: item.stableId,
addressText: item.addressText,
checked: scheme?.checksById?.[item.stableId]?.fingerprint === fixtureFingerprint(item),
}
if (item.universeLabel === this._selectedUniverseLabel) selectedUniverseFixtures.push(chip)
return chip
})
const rangeLines = []
for (let start = 0; start < fixtures.length;) {
let end = start + 1
const label = fixtures[start].universeLabel
while (end < fixtures.length && fixtures[end].universeLabel === label) end++
rangeLines.push(`${fixtures[start].addressText}–${endAddressText(fixtures[end - 1])}`)
if (start || end < fixtures.length) fixtureChips[start].zoneTitle = `${label} 域 · ${end - start} 台`
start = end
}
const checkedCount = fixtureChips.filter((item) => item.checked).length
return {
...group,
numberText: String(index + 1).padStart(2, '0'),
rangeLines: rangeLines.length > 2 ? [rangeLines[0], `另 ${rangeLines.length - 1} 个域`] : rangeLines,
groupIndex: index,
color: LIGHTING_GROUP_COLORS[index % LIGHTING_GROUP_COLORS.length],
chipTint: getFixtureTint(index),
...getFixtureVisual(fixture || group),
primaryName: getFixtureDisplayName(fixture, group.name || '历史灯具'),
modelName: fixture?.model || '',
rangeText: getFixtureRange(fixtures),
fixtureCountValue: Number(group.fixtureCount) || 0,
checkedCount,
hasChannelGuide: Boolean(fixture && CHANNEL_GUIDE_FIXTURE_MODELS.has(fixture.model)),
fixtureChips,
}
})
const occupancyUniverses = validResult
? buildOccupancyUniverses(validResult, this._selectedUniverseLabel)
: UNIVERSE_LABELS.map((label) => ({
label,
selected: label === this._selectedUniverseLabel,
occupiedChannels: 0,
occupiedText: '0 / 512',
usagePercent: 0,
usageText: '0 / 512 CH',
segments: [],
}))
const selectedUniverse = occupancyUniverses.find((item) => item.label === this._selectedUniverseLabel)
const selectedOccupancyUniverse = selectedUniverse || occupancyUniverses[0]
const selectedUniverseSummary = validResult?.universeSummaries?.find((item) => item.universeLabel === this._selectedUniverseLabel)
let nextAvailableAddress = validResult?.nextText || '—'
if (validResult?.allocationMode === 'manual') {
const configuredStartAddress = Number(scheme?.preferences?.startAddressText || this.data.startAddressText || 1)
let nextAddress = selectedUniverseSummary ? selectedUniverseSummary.lastAddress + 1 : 1
if (!selectedUniverseSummary && this._selectedUniverseLabel === 'A' && Number.isInteger(configuredStartAddress)) {
nextAddress = configuredStartAddress
}
nextAvailableAddress = nextAddress > DMX_UNIVERSE_SIZE
? '已满'
: `${this._selectedUniverseLabel}${String(nextAddress).padStart(3, '0')}`
}
return {
result: this.buildCurrentResultView(result),
groupCards,
totalFixtureCount: validResult?.totalFixtures || 0,
totalCheckedCount: groupCards.reduce((sum, group) => sum + group.checkedCount, 0),
occupancyUniverses,
selectedUniverseFixtures,
selectedUniverseLabel: this._selectedUniverseLabel,
selectedOccupancyUniverse,
selectedUniverseIndex: UNIVERSE_LABELS.indexOf(this._selectedUniverseLabel),
nextAvailableAddress,
}
},
buildSchemeFromState(state) {
const preferences = buildPreferences(state)
const source = this._draftScheme || this._scheme || lightingWorkspace.createLightingScheme(preferences)
const groupIds = state.groups.map((group) => group._lightingGroupId || makeStableId('group'))
const fixtureIdsByGroup = { ...(source.fixtureIdsByGroup || {}) }
groupIds.forEach((id) => {
if (!Array.isArray(fixtureIdsByGroup[id])) fixtureIdsByGroup[id] = []
})
return {
...source,
version: 2,
preferences,
groupIds,
fixtureIdsByGroup,
checksById: { ...(source.checksById || {}) },
}
},
refreshLightingWorkspace(options = {}) {
const latest = lightingWorkspace.readLightingWorkspace(this._contextId)
if (!latest.ok) {
this.setData({ contextError: latest.error || '读取灯光方案失败。' })
return false
}
if (this._unsavedScheme && this._draftScheme) {
const contextList = lightingWorkspace.getLightingContexts()
const contextIndex = contextList.ok
? Math.max(0, contextList.rows.findIndex((item) => item.id === this._contextId))
: this.data.contextIndex
this.setData({
contextRows: contextList.ok ? contextList.rows : this.data.contextRows,
contextIndex,
contextError: latest.revision === this._workspaceRevision
? '保存未完成，当前草稿仍保留。点击重试保存后继续。'
: '保存版本已变化，未保存草稿仍保留；请先重试保存。',
saveRetryAvailable: true,
})
return false
}
if (latest.revision !== this._workspaceRevision
|| JSON.stringify(latest.scheme) !== JSON.stringify(this._scheme)) {
this.applyWorkspaceState(latest, 'workspaceRefresh', options)
return true
}
const contextList = lightingWorkspace.getLightingContexts()
if (contextList.ok) {
const contextIndex = Math.max(0, contextList.rows.findIndex((item) => item.id === this._contextId))
this.setData({ contextRows: contextList.rows, contextIndex, contextError: '' })
}
return false
},
onLightingContextChange(event) {
const row = this.data.contextRows[Number(event.detail.value)]
if (!row || row.id === this._contextId) return
if (this._unsavedScheme) {
const retried = this.retryUnsavedScheme()
if (!retried) return
}
const switched = lightingWorkspace.switchLightingContext(
row.id,
this._scheme,
this._workspaceRevision,
this._contextId,
)
if (!switched.ok) {
wx.showToast({ title: switched.error === 'conflict' ? '方案已更新，请重试切换' : switched.error, icon: 'none' })
this.refreshLightingWorkspace()
return
}
const next = lightingWorkspace.readLightingWorkspace(row.id)
if (!next.ok) {
this.setData({ contextError: next.error || '切换方案失败。' })
return
}
this._selectedUniverseLabel = 'A'
this.applyWorkspaceState(next, 'switchContext')
},
onSaveNewProjectToggle() {
if (this.data.saveProjectClosing) return
if (this.data.showSaveNewProject) return this.onUserCloseSaveProjectDialog()
this.openSheetModal('saveProject', 'saveProjectClosing')
this.setData({
showSaveNewProject: true,
showNewProjectNameInput: false,
pendingProjectSaveId: this._pendingProjectSave?.projectId || '',
projectSaveError: '',
newProjectName: '',
})
},
closeSaveProjectDialog() {
this.cancelSheetClose('saveProject', 'saveProjectClosing')
this.setData({ showSaveNewProject: false, saveProjectClosing: false, showNewProjectNameInput: false, projectSaveError: '' })
},
onUserCloseSaveProjectDialog() {
if (!this.data.showSaveNewProject || this.data.saveProjectClosing) return
this.beginSheetClose('saveProject', 'saveProjectClosing', () => this.closeSaveProjectDialog())
},
onNewProjectNameEntry() {
if (this.data.saveProjectClosing) return
this.setData({ showNewProjectNameInput: true, projectSaveError: '' })
},
onSaveToExistingProject(event) {
if (this.data.saveProjectClosing) return
const projectId = String(event.currentTarget.dataset.projectId || '')
if (!projectId || !this._scheme || !this._calculationResult?.valid) return
this.performLightingProjectSave({ projectId })
},
onProjectNameInput(event) {
if (this.data.saveProjectClosing) return
this.setData({ newProjectName: event.detail.value, projectSaveError: '' })
},
saveLightingAsNewProject() {
if (this.data.saveProjectClosing) return
const name = String(this.data.newProjectName || '').trim()
if (!name) {
this.setData({ projectSaveError: '请输入项目名称。' })
return
}
if (!this._scheme || !this._calculationResult?.valid) {
this.setData({ projectSaveError: '请先完成有效编址。' })
return
}
const existing = records.getProjects().find((project) => project.name === name)
const project = existing || records.createProject(name)
if (!project) {
this.setData({ projectSaveError: '创建项目失败，请检查项目列表后重试。' })
return
}
this.performLightingProjectSave({ projectId: project.id, created: !existing, duplicateName: existing?.name })
},
performLightingProjectSave(request) {
const current = lightingWorkspace.readLightingWorkspace(request.projectId)
if (!current.ok || (!current.exists && !request.duplicateName)) {
return this.commitLightingProjectSave(request, current)
}
this._pendingProjectSave = null
this.setData({ pendingProjectSaveId: '', projectSaveError: '' })
const modalToken = this.captureModalToken()
const target = request.duplicateName ? `“${request.duplicateName}”` : '目标项目'
wx.showModal({
title: current.exists ? '替换灯光方案？' : '项目已存在',
content: current.exists
? `${target}已有灯光方案，替换前会保留可恢复备份。`
: `要将灯光方案保存到同名项目${target}吗？`,
confirmText: current.exists ? '确认替换' : '确认保存',
success: ({ confirm }) => {
if (confirm && this.isModalTokenCurrent(modalToken)) this.commitLightingProjectSave(request, current)
},
fail: () => {
if (this.isModalTokenCurrent(modalToken)) this.setData({ projectSaveError: '无法打开确认窗口，方案未保存，请重试。' })
},
})
},
commitLightingProjectSave(request, current) {
const { projectId, created } = request
this._pendingProjectSave = request
this.setData({ pendingProjectSaveId: projectId, projectSaveBusy: true, projectSaveError: '' })
const saved = current.ok ? lightingWorkspace.saveLightingToProject(projectId, this._scheme, {
replace: current.exists,
expectedRevision: current.revision,
}) : current
if (!saved.ok) {
this.setData({
projectSaveBusy: false,
projectSaveError: created
? '项目已创建，灯光方案尚未保存；临时方案仍保留，请重试。'
: saved.error === 'conflict' || saved.error === 'exists'
? '项目方案刚刚更新，请刷新后重试。'
: saved.error || '保存失败，临时方案仍保留，请重试。',
})
return
}
const loaded = lightingWorkspace.readLightingWorkspace(projectId)
if (!loaded.ok) {
this.setData({ projectSaveBusy: false, projectSaveError: loaded.error || '项目已保存，但读取确认失败。' })
return
}
this.setData({ projectSaveBusy: false })
this._pendingProjectSave = null
this.applyWorkspaceState(loaded, 'saveProject', { preserveSaveProjectExit: true })
this.beginSheetClose('saveProject', 'saveProjectClosing', () => this.closeSaveProjectDialog())
if (isPageContextCurrent(this)) vibrate('medium')
wx.showToast({ title: '灯光方案已保存', icon: 'success' })
},
retryUnsavedScheme() {
if (!this._draftScheme || !this._contextId) return false
const saved = lightingWorkspace.saveLightingScheme(this._contextId, this._draftScheme, this._workspaceRevision)
if (!saved.ok) {
this.setData({ contextError: saved.error === 'conflict' ? '方案已在其他页面更新，请重新加载。' : saved.error })
return false
}
this._scheme = saved.scheme
this._workspaceRevision = saved.revision
if (this._undoScheme && this._undoContextId === this._contextId) this._undoRevision = saved.revision
this._draftScheme = null
this._unsavedScheme = false
const calculation = lightingWorkspace.calculateScheme(saved.scheme)
if (calculation.ok && calculation.valid) {
const groups = restoreLightingGroups(saved.scheme)
this._calculationResult = calculation.result
this._lastCalculationSignature = JSON.stringify(saved.scheme.preferences)
this._fixtureProgressSignature = this._lastCalculationSignature
this._checkedFixtureKeys = new Set()
for (const fixture of calculation.result.fixtures) {
if (saved.scheme.checksById[fixture.stableId]?.fingerprint === fixtureFingerprint(fixture)) {
this._checkedFixtureKeys.add(getFixtureProgressKey(fixture))
}
}
this._nextGroupId = groups.length + 1
const pageView = this.buildPageViewData(calculation.result, groups, saved.scheme)
this.setMeasuredResultData({
groups,
...pageView,
startAddressText: saved.scheme.preferences.startAddressText || '1',
startAddressDisplay: Number.isInteger(Number(saved.scheme.preferences.startAddressText))
? String(Number(saved.scheme.preferences.startAddressText)).padStart(3, '0')
: String(saved.scheme.preferences.startAddressText || ''),
allocationMode: saved.scheme.preferences.allocationMode === 'manual' ? 'manual' : 'auto',
allocationModeIndex: saved.scheme.preferences.allocationMode === 'manual' ? 1 : 0,
contextError: '',
saveRetryAvailable: false,
}, { source: 'retryScheme' }, () => this.syncFavorite())
}
this.syncUnsavedLeaveGuard()
this.setData({ contextError: '', saveRetryAvailable: false })
if (isPageContextCurrent(this)) vibrate('medium')
return true
},
syncUnsavedLeaveGuard() {
if (this._unsavedScheme) {
wx.enableAlertBeforeUnload?.({ message: '灯光方案尚未保存，离开可能丢失修改。' })
} else {
wx.disableAlertBeforeUnload?.()
}
},
prepareToLeavePage() {
this.flushScheduledCalculation()
if (!this._unsavedScheme) return true
if (this.retryUnsavedScheme()) return true
this.setData({
saveRetryAvailable: true,
contextError: '保存未完成，当前草稿仍保留；重试保存成功后再离开。',
})
wx.showToast({ title: '保存未完成，请重试后再离开', icon: 'none' })
return false
},
retryProjectSave() {
if (this.data.saveProjectClosing) return
if (this._pendingProjectSave) this.performLightingProjectSave(this._pendingProjectSave)
},
onHide() {
const returningFromPreview = nativeImagePreview.onHide(this)
this._pageVisible = false
this._viewportUpdateToken += 1
this._modalEpoch += 1
this.resetTouchGestures()
this.pauseDeleteUndoExpiry()
this.cancelFloatingTransition()
this._floatingClosing = false
this._floatingOrigin = null
if (this.data.floatingGroup || this.data.floatingVisible || this.data.floatingClosing) {
this.setData({ groupScrollIntoView: '', floatingGroup: null, floatingVisible: false, floatingClosing: false, floatingStyle: '', floatingSwipeOffset: 0, floatingSwipeDragging: false })
}
this.flushScheduledCalculation()
this.flushFixtureProgressWrite()
const preserveFixturePicker = !this.data.fixturePickerClosing
&& Boolean(this.data.fixtureSearchOpen || this.data.fixtureBatchOpen)
this.cancelFixtureSearch(preserveFixturePicker)
this.dismissMainSheetsImmediately({ preserveFixturePicker, preserveResultReportPreview: returningFromPreview })
},
onUnload() {
this._pageAlive = false
this._pageVisible = false
this._guideChannels = null
this.clearAllSheetCloseTimers()
this._viewportUpdateToken += 1
this._modalEpoch += 1
this.resetTouchGestures()
this._floatingClosing = false
this._floatingOrigin = null
wx.disableAlertBeforeUnload?.()
this.pauseDeleteUndoExpiry()
this._undoExpiryToken += 1
this.cancelFloatingTransition()
this.flushScheduledCalculation()
this.flushFixtureProgressWrite()
this.cancelFixtureSearch()
this._fixtureDetailLoading = false
cancelResultReportGeneration(this)
printPerformanceSummary('DMX/')
},
captureModalToken() {
return {
epoch: this._modalEpoch,
contextId: this._contextId,
revision: this._workspaceRevision,
}
},
isModalTokenCurrent(token) {
if (!token || !this._pageAlive || !this._pageVisible
|| token.epoch !== this._modalEpoch
|| token.contextId !== this._contextId
|| token.revision !== this._workspaceRevision) return false
const current = lightingWorkspace.readLightingWorkspace(token.contextId)
return Boolean(current.ok && current.revision === token.revision)
},
invalidateDeleteUndo() {
clearTimeout(this._undoExpiryTimer)
this._undoExpiryTimer = null
this._undoExpireAt = 0
this._undoExpiryToken += 1
this._undoScheme = null
this._undoContextId = ''
this._undoRevision = null
this._undoGroups = []
this._preserveDeleteUndoForCommit = false
if (this.data.undoDeleteAvailable || this.data.undoDeleteText) {
this.setData({ undoDeleteAvailable: false, undoDeleteText: '' })
}
},
startDeleteUndoExpiry() {
this.pauseDeleteUndoExpiry()
this._undoExpiryToken += 1
this._undoExpireAt = Date.now() + 7000
this.resumeDeleteUndoExpiry()
},
pauseDeleteUndoExpiry() {
if (this._undoExpiryTimer) clearTimeout(this._undoExpiryTimer)
this._undoExpiryTimer = null
},
resumeDeleteUndoExpiry() {
if (!this._undoScheme || !this._undoExpireAt || !this._pageAlive || !this._pageVisible) return
if (this._undoExpiryTimer) return
const token = this._undoExpiryToken
const remaining = this._undoExpireAt - Date.now()
if (remaining <= 0) {
this.invalidateDeleteUndo()
return
}
this._undoExpiryTimer = setTimeout(() => {
this._undoExpiryTimer = null
if (!this._pageAlive || !this._pageVisible || token !== this._undoExpiryToken) return
if (Date.now() < this._undoExpireAt) {
this.resumeDeleteUndoExpiry()
return
}
this.invalidateDeleteUndo()
}, remaining)
},
setMeasuredResultData(data, details = {}, callback) {
const finishViewUpdate = startMeasurement('DMX/setData结果更新', details)
this.setData(data, () => {
finishViewUpdate({ valid: Boolean(this.data.result?.valid) })
if (callback) callback()
})
},
resetFixtureDetailLimit() {
this._detailVisibleLimit = FIXTURE_DETAIL_PAGE_SIZE
this._fixtureDetailLoading = false
},
onBaseInput(event) {
const key = event.currentTarget.dataset.key
if (!key) return
const value = event.detail.value
if (key === 'startAddressText') {
this._pendingStartAddressText = value
this.setData({ startAddressDisplay: value })
return
}
this.setData({ [key]: value }, () => this.scheduleCalculation())
},
onAllocationModePickerChange(event) {
const index = Number(event.detail.value)
if (![0, 1].includes(index)) return
this.switchAllocationMode({ currentTarget: { dataset: { mode: index === 1 ? 'manual' : 'auto' } } })
},
onSelectedUniverseChange(event) {
const index = Number(event.detail.value)
const label = UNIVERSE_LABELS[index]
if (!label || label === this._selectedUniverseLabel) return
this._selectedUniverseLabel = label
this.resetFixtureDetailLimit()
this.setMeasuredResultData(this.buildPageViewData(this._calculationResult, this.data.groups, this._scheme), { source: 'selectUniverse' })
},
openAllocationSettings() {
const candidate = this.buildSchemeFromState(this.data)
this.buildPendingPreview(candidate, {
kind: 'allocationMode',
isSetup: true,
title: '分配设置',
allocationMode: this.data.allocationMode,
allocationModeIndex: this.data.allocationModeIndex,
startAddressText: this.data.startAddressText,
})
},
onPendingAllocationModeChange(event) {
if (!this.data.pendingChange?.isSetup || this.data.pendingChangeClosing) return
this.onAllocationModePickerChange(event)
},
onPendingStartAddressInput(event) {
if (!this.data.pendingChange?.isSetup || this.data.pendingChangeClosing) return
const startAddressText = String(event.detail.value)
const candidate = this._pendingScheme
candidate.preferences.startAddressText = startAddressText
this.buildPendingPreview(candidate, { ...this.data.pendingChange, startAddressText })
},
switchAllocationMode(event) {
const setup = this.data.pendingChange?.isSetup ? this.data.pendingChange : null
const allocationMode = event.currentTarget.dataset.mode === 'manual' ? 'manual' : 'auto'
if (allocationMode === (setup || this.data).allocationMode) return
const candidate = setup ? this._pendingScheme : this.buildSchemeFromState(this.data)
if (allocationMode === 'manual' && this.data.allocationMode === 'auto' && !setup?.manualInitialized) {
candidate.preferences.groups.forEach((group, index) => {
group.targetUniverse = this._calculationResult?.groups?.[index]?.fixtures?.[0]?.universeLabel || group.targetUniverse
})
}
vibrate('light')
const allocationModeIndex = allocationMode === 'manual' ? 1 : 0
candidate.preferences.allocationMode = allocationMode
this.buildPendingPreview(candidate, {
kind: 'allocationMode',
title: '确认切换编址方式',
...setup,
manualInitialized: true,
allocationMode,
allocationModeIndex,
allocationModeLabel: this.data.allocationModeOptions[allocationModeIndex],
})
},
onGroupUniverseChange(event) {
if (this.data.allocationMode !== 'manual') return
const index = Number(event.currentTarget.dataset.index)
const targetUniverseIndex = Number(event.detail.value)
const targetUniverse = UNIVERSE_LABELS[targetUniverseIndex]
if (!Number.isInteger(index) || !this.data.groups[index] || !targetUniverse) return
if (this.data.groups[index].targetUniverse === targetUniverse) return
const groups = this.data.groups.map((group, groupIndex) => (
groupIndex === index ? { ...group, targetUniverse, targetUniverseIndex } : group
))
vibrate('light')
const candidate = this.buildSchemeFromState({ ...this.data, groups })
this.buildPendingPreview(candidate, {
kind: 'groupUniverse',
title: '确认调整目标域',
groupIndex: index,
groupId: this.data.groups[index]._lightingGroupId,
targetUniverse,
})
},
onGroupInput(event) {
const index = Number(event.currentTarget.dataset.index)
const field = event.currentTarget.dataset.field
if (!Number.isInteger(index) || !this.data.groups[index] || !field) return
const value = event.detail.value
const groups = this.data.groups.map((group, groupIndex) => {
if (groupIndex !== index) return group
const changes = { [field]: value }
if (group.fixtureSource === 'custom' && field === 'name') changes.customName = value
if (group.fixtureSource === 'custom' && field === 'channelCount') {
changes.customChannelCount = value
}
return { ...group, ...changes }
})
this.setData({ groups }, () => this.scheduleCalculation())
},
onFieldBlur(event) {
const key = event?.currentTarget?.dataset?.key
if (key === 'startAddressText' && this._pendingStartAddressText !== null) {
const startAddressText = this._pendingStartAddressText
this._pendingStartAddressText = null
if (String(startAddressText) === String(this.data.startAddressText)) {
this.setData({ startAddressDisplay: String(Number(this.data.startAddressText)).padStart(3, '0') })
return
}
const candidate = this.buildSchemeFromState({ ...this.data, startAddressText })
this.buildPendingPreview(candidate, {
kind: 'startAddress',
title: '确认调整起始地址',
startAddressText,
})
return
}
this.flushScheduledCalculation()
},
openGroupEditor(event) { const index = Number(event.currentTarget.dataset.index); if (!Number.isInteger(index) || !this.data.groups[index]) return; vibrate('light'); this.setData({ groupEditorOpen: true, groupEditorIndex: index }) },
closeGroupEditor() { if (!this.data.groupEditorOpen) return; this.flushScheduledCalculation(); this.setData({ groupEditorOpen: false, groupEditorIndex: -1 }) },
finishGroupEditor() { this.closeGroupEditor() },
removeGroupFromEditor(event) { const index = Number(event.currentTarget.dataset.index); if (!Number.isInteger(index)) return; this.closeGroupEditor(); this.removeGroup(event) },
...createFixturePickerMethods({
...fixtureCatalog,
stageLightingProductIndex,
createGroup,
makeStableId,
getFixtureSearchScrollMetrics,
vibrate,
setTimeout: (...args) => setTimeout(...args),
clearTimeout: (...args) => clearTimeout(...args),
now: () => Date.now(),
}),
stopPropagation() {},
switchFixtureSource(event) {
const index = Number(event.currentTarget.dataset.index)
const fixtureSource = event.currentTarget.dataset.source
const group = this.data.groups[index]
if (!Number.isInteger(index) || !group || !['library', 'custom'].includes(fixtureSource)) return
if (group.fixtureSource === fixtureSource) return
const fixture = fixtureSource === 'library'
? stageLightingProductIndex.get(group.fixtureModel)
: null
const libraryChannelCount = Number(group.libraryChannelCount)
const restoredLibraryChannelCount = fixture?.channelModes.includes(libraryChannelCount)
? libraryChannelCount
: fixture?.channelModes[0]
const changes = fixtureSource === 'library'
? fixture?.channelModes.length ? {
fixtureSource,
name: `${fixture.model} ${fixture.name}`,
fixtureName: fixture.name,
channelModes: fixture.channelModes,
libraryChannelCount: String(restoredLibraryChannelCount),
channelModeIndex: fixture.channelModes.indexOf(restoredLibraryChannelCount),
channelCount: String(restoredLibraryChannelCount),
} : {
fixtureSource,
name: '',
fixtureModel: '',
fixtureName: '',
channelModes: [],
libraryChannelCount: '',
channelModeIndex: 0,
channelCount: '',
}
: {
fixtureSource,
customName: group.customName || `灯具组 ${index + 1}`,
customChannelCount: group.customChannelCount || '16',
name: group.customName || `灯具组 ${index + 1}`,
channelCount: group.customChannelCount || '16',
}
const groups = this.data.groups.map((item, groupIndex) => (
groupIndex === index ? { ...item, ...changes } : item
))
vibrate('light')
this.commitCalculation({ groups })
},
onChannelModeChange(event) {
const index = Number(event.currentTarget.dataset.index)
const group = this.data.groups[index]
const channelModeIndex = Number(event.detail.value)
const channelCount = group?.channelModes[channelModeIndex]
if (!group || !Number.isFinite(channelCount)) return
if (Number(group.channelCount) === channelCount) return
const groups = this.data.groups.map((item, groupIndex) => (
groupIndex === index
? {
...item,
channelCount: String(channelCount),
libraryChannelCount: String(channelCount),
channelModeIndex,
}
: item
))
vibrate('light')
this.commitCalculation({ groups })
},
openBatchFixtureSearch() {
this.cancelFixtureSearch()
this.resetFixturePicker('batch', { fixtureSearchResults: decorateBatchRows(DEFAULT_FIXTURE_SEARCH.rows) })
},
toggleBatchFixture(event) {
if (this.data.fixturePickerClosing) return
const model = event.currentTarget.dataset.model
const fixture = stageLightingProductIndex.get(model)
if (!fixture || !fixture.channelModes?.length) return
const current = this.data.batchSelectedItems
const index = current.findIndex(item => item.model === model)
const batchSelectedItems = index < 0 ? [...current, { model, quantity: 1 }] : current.filter((_, i) => i !== index)
const rowIndex = this.data.fixtureSearchResults.findIndex(item => item.model === model)
const layout = getFixtureSearchScrollMetrics(this.data, true, batchSelectedItems.length)
const patch = {
batchSelectedItems,
batchSelectedTotal: this.data.batchSelectedTotal + (index < 0 ? 1 : -current[index].quantity),
}
if (rowIndex >= 0) patch['fixtureSearchResults[' + rowIndex + '].batchSelected'] = index < 0
for (const [key, value] of Object.entries(layout)) {
if (this.data[key] !== value) patch[key] = value
}
vibrate('light')
this.setData(patch)
},
adjustBatchQuantity(event) {
if (this.data.fixturePickerClosing) return
const model = event.currentTarget.dataset.model
const delta = Number(event.currentTarget.dataset.delta)
if (!model || !Number.isFinite(delta)) return
const index = this.data.batchSelectedItems.findIndex(item => item.model === model)
if (index < 0) return
const current = this.data.batchSelectedItems[index].quantity
const quantity = Math.max(1, current + delta)
if (quantity === current) return
this.setData({
['batchSelectedItems[' + index + '].quantity']: quantity,
batchSelectedTotal: this.data.batchSelectedTotal + quantity - current,
})
},
confirmBatchAdd() {
if (this.data.fixturePickerClosing) return
const selectedItems = this.data.batchSelectedItems
if (!selectedItems.length) return
const groups = this.data.groups.map((group) => ({ ...group }))
const skipped = []
let changed = false
selectedItems.forEach((item) => {
const existingIndex = groups.findIndex((group) => group.fixtureSource === 'library' && group.fixtureModel === item.model)
if (existingIndex >= 0) {
const group = groups[existingIndex]
groups[existingIndex] = {
...group,
fixtureCount: String(Number(group.fixtureCount) + item.quantity),
}
changed = true
return
}
if (groups.length >= MAX_GROUPS) {
skipped.push(item.model)
return
}
groups.push(createGroup(this._nextGroupId, {
fixtureSource: 'library',
fixtureModel: item.model,
fixtureCount: item.quantity,
}))
changed = true
this._nextGroupId += 1
})
this.beginSheetClose('fixturePicker', 'fixturePickerClosing', () => this.closeFixturePicker())
if (skipped.length) wx.showToast({ title: `最多 ${MAX_GROUPS} 组，已跳过 ${skipped.length} 款`, icon: 'none' })
this.commitCalculation({ groups, activeWorkspace: 'config' })
if (changed && isPageContextCurrent(this)) vibrate('medium')
},
removeGroup(event) {
const index = Number(event.currentTarget.dataset.index)
if (!Number.isInteger(index)) return
return this.requestDeleteGroup(event)
},
scheduleCalculation() {
clearTimeout(this._calculationTimer)
this._calculationTimer = setTimeout(() => {
this._calculationTimer = null
this.commitCalculation()
}, CALCULATION_DELAY)
},
flushScheduledCalculation() {
if (!this._calculationTimer) return
clearTimeout(this._calculationTimer)
this._calculationTimer = null
this.commitCalculation()
},
commitCalculation(changes = {}) {
const preserveDeleteUndo = this._preserveDeleteUndoForCommit
this._preserveDeleteUndoForCommit = false
if (!preserveDeleteUndo) this.invalidateDeleteUndo()
const previousDraft = this._draftScheme
const hadUnsavedDraft = Boolean(this._unsavedScheme && previousDraft)
const state = { ...this.data, ...changes }
const candidate = this.buildSchemeFromState(state)
const calculation = lightingWorkspace.calculateScheme(candidate)
const result = calculation.result || { valid: false, error: calculation.error || '方案暂时无法计算。' }
const preferences = candidate.preferences
const calculationSignature = JSON.stringify(preferences)
if (calculation.valid) {
const sameScheme = JSON.stringify(calculation.scheme) === JSON.stringify(this._scheme)
if (sameScheme && calculationSignature === this._lastCalculationSignature) {
this._calculationResult = result
const viewPatch = {
...changes,
...this.buildPageViewData(result, state.groups, calculation.scheme),
contextError: '',
}
if (Object.keys(viewPatch).some(key => !samePageDataValue(this.data[key], viewPatch[key]))) {
this.setMeasuredResultData(viewPatch, { source: 'calculationUnchanged' })
}
return result
}
const saved = lightingWorkspace.saveLightingScheme(this._contextId, calculation.scheme, this._workspaceRevision)
if (saved.ok) {
this._scheme = saved.scheme
this._workspaceRevision = saved.revision
this._draftScheme = null
this._unsavedScheme = false
this.setData({ saveRetryAvailable: false })
this._lastStoredPreferenceSignature = calculationSignature
this.syncUnsavedLeaveGuard()
} else {
this._draftScheme = calculation.scheme
this._unsavedScheme = true
this.setData({ saveRetryAvailable: true })
this.syncUnsavedLeaveGuard()
}
} else {
if (hadUnsavedDraft) {
this._draftScheme = previousDraft
this._unsavedScheme = true
this._scheme = previousDraft
this.setData({ saveRetryAvailable: true })
} else {
this._draftScheme = null
this._unsavedScheme = false
this.setData({ saveRetryAvailable: false })
this.syncUnsavedLeaveGuard()
}
}
this._calculationResult = result
if (calculation.valid || !hadUnsavedDraft) {
this._lastCalculationSignature = calculationSignature
this._fixtureProgressSignature = calculationSignature
this._checkedFixtureKeys = new Set()
}
if (calculation.valid) {
for (const fixture of result.fixtures) {
if (calculation.scheme.checksById[fixture.stableId]?.fingerprint === fixtureFingerprint(fixture)) {
this._checkedFixtureKeys.add(getFixtureProgressKey(fixture))
}
}
this._scheme = this._draftScheme || calculation.scheme
}
this.resetFixtureDetailLimit()
const displayGroups = calculation.valid ? restoreLightingGroups(this._scheme) : state.groups
if (calculation.valid) this._nextGroupId = displayGroups.length + 1
const resultReportChanges = resetStaleResultReport(
this,
this.buildResultReportRecord(result, preferences),
)
this.setMeasuredResultData({
...changes,
groups: displayGroups,
...this.buildPageViewData(result, displayGroups, this._scheme || candidate),
...resultReportChanges,
contextError: !calculation.valid
? result.error || calculation.error || '方案暂时无法计算。'
: this._unsavedScheme ? '保存未完成，当前草稿仍保留。点击重试保存后继续。' : '',
}, { source: 'calculation' }, () => {
this.syncFavorite()
})
return result
},
buildPendingPreview(candidate, descriptor = {}, showSheet = true) {
const calculation = lightingWorkspace.calculateScheme(candidate)
const beforeResult = this._calculationResult?.valid ? this._calculationResult : { groups: [] }
const afterResult = calculation.valid ? calculation.result : { groups: [] }
const beforeGroups = beforeResult.groups || []
const afterGroups = afterResult.groups || []
const groupIds = [...new Set([
...beforeGroups.map((group) => String(group.stableId || group.id)),
...afterGroups.map((group) => String(group.stableId || group.id)),
])]
const affectedGroups = []
const removedFixtures = []
groupIds.forEach((groupId) => {
const beforeGroup = beforeGroups.find((group) => String(group.stableId || group.id) === groupId)
const afterGroup = afterGroups.find((group) => String(group.stableId || group.id) === groupId)
const beforeFixtures = beforeGroup?.fixtures || []
const afterFixtures = afterGroup?.fixtures || []
const afterIds = new Set(afterFixtures.map((fixture) => String(fixture.stableId)))
const beforeIds = new Set(beforeFixtures.map((fixture) => String(fixture.stableId)))
const removed = beforeFixtures.filter((fixture) => !afterIds.has(String(fixture.stableId)))
const added = afterFixtures.filter((fixture) => !beforeIds.has(String(fixture.stableId)))
const afterById = new Map(afterFixtures.map((fixture) => [String(fixture.stableId), fixture]))
const changedCount = beforeFixtures.filter((fixture) => {
const next = afterById.get(String(fixture.stableId))
return next && fixtureFingerprint(fixture) !== fixtureFingerprint(next)
}).length
const invalidatedCheckCount = beforeFixtures.filter((fixture) => {
const checked = this._scheme?.checksById?.[fixture.stableId]
if (!checked || checked.fingerprint !== fixtureFingerprint(fixture)) return false
const next = afterById.get(String(fixture.stableId))
return !next || checked.fingerprint !== fixtureFingerprint(next)
}).length
const beforeRange = getFixtureRange(beforeFixtures)
const afterRange = getFixtureRange(afterFixtures)
const beforeUniverse = [...new Set(beforeFixtures.map((fixture) => fixture.universeLabel))].join('、') || beforeGroup?.targetUniverse || ''
const afterUniverse = [...new Set(afterFixtures.map((fixture) => fixture.universeLabel))].join('、') || afterGroup?.targetUniverse || ''
const groupChanged = !beforeGroup || !afterGroup
|| beforeGroup.fixtureModel !== afterGroup.fixtureModel
|| Number(beforeGroup.channelCount) !== Number(afterGroup.channelCount)
|| Number(beforeGroup.fixtureCount) !== Number(afterGroup.fixtureCount)
|| beforeUniverse !== afterUniverse
const globalModeChanged = beforeResult.allocationMode !== afterResult.allocationMode
const isAffected = groupChanged || beforeRange !== afterRange || removed.length || added.length
|| changedCount || globalModeChanged || groupId === String(descriptor.groupId || '')
if (!isAffected) return
const groupName = afterGroup?.name || beforeGroup?.name || '灯具组'
affectedGroups.push({
id: groupId,
name: groupName,
beforeRange: beforeRange || '—',
afterRange: afterRange || '—',
beforeUniverse: beforeUniverse ? `${beforeUniverse}域` : '—',
afterUniverse: afterUniverse ? `${afterUniverse}域` : '—',
beforeCount: beforeFixtures.length,
afterCount: afterFixtures.length,
addedCount: added.length,
removedCount: removed.length,
changedCount,
invalidatedCheckCount,
})
removed.forEach((fixture) => removedFixtures.push({
stableId: fixture.stableId,
addressText: fixture.addressText || `${fixture.universeLabel}${String(fixture.startAddress).padStart(3, '0')}`,
groupName,
fixtureIndex: fixture.fixtureIndex || '',
placementText: getFixturePlacementLabel(this._scheme?.layout, fixture.stableId),
}))
})
const primaryRow = descriptor.isSetup ? null
: affectedGroups.find((group) => group.id === String(descriptor.groupId || '')) || affectedGroups[0]
const beforeRange = primaryRow?.beforeRange
|| (beforeResult.endText ? `${beforeResult.startText}–${beforeResult.endText}` : '—')
const afterRange = calculation.valid
? primaryRow?.afterRange || (afterResult.endText ? `${afterResult.startText}–${afterResult.endText}` : '—')
: '—'
const pendingGroupIndex = Number(descriptor.groupIndex)
const pendingGroup = Number.isInteger(pendingGroupIndex)
? candidate.preferences?.groups?.[pendingGroupIndex]
: null
const pendingTargetUniverse = UNIVERSE_LABELS.includes(pendingGroup?.targetUniverse)
? pendingGroup.targetUniverse
: 'A'
let addPreview = null
if (descriptor.kind === 'add') {
const previewScheme = calculation.scheme || candidate
const previewGroups = restoreLightingGroups(previewScheme)
const previewCards = calculation.valid
? this.buildPageViewData(calculation.result, previewGroups, previewScheme).groupCards
: []
const card = previewCards.find((item) => item._lightingGroupId === String(descriptor.groupId || ''))
const groupIdIndex = previewScheme.groupIds?.indexOf(String(descriptor.groupId || '')) ?? -1
const groupIndex = groupIdIndex >= 0 ? groupIdIndex : Number(descriptor.groupIndex)
const fallbackGroup = previewScheme.preferences?.groups?.[Number.isInteger(groupIndex) ? groupIndex : -1]
const fixture = stageLightingProductIndex.get(descriptor.fixtureModel)
const fixtureCountValue = card?.fixtureCountValue ?? (Number(fallbackGroup?.fixtureCount ?? descriptor.quantityText) || 0)
const channelCount = Number(card?.channelCount || fallbackGroup?.channelCount || descriptor.channelCount) || 0
const colorIndex = Number.isInteger(groupIndex) && groupIndex >= 0 ? groupIndex % LIGHTING_GROUP_COLORS.length : 0
addPreview = {
primaryName: card?.primaryName || getFixtureDisplayName(fixture, descriptor.fixtureName),
modelName: card?.modelName || fixture?.model || descriptor.fixtureModel || '',
...getFixtureVisual(fixture || { name: descriptor.fixtureName }),
rangeText: card?.rangeText || '—',
fixtureCountValue,
totalChannels: calculation.valid && card
? card.fixtureChips.length * channelCount
: fixtureCountValue * channelCount,
color: card?.color || LIGHTING_GROUP_COLORS[colorIndex],
chipTint: card?.chipTint || getFixtureTint(colorIndex),
fixtureChips: card?.fixtureChips.map((fixtureChip) => ({
stableId: fixtureChip.stableId,
addressText: fixtureChip.addressText || endAddressText(fixtureChip),
})) || [],
}
}
const pendingChange = {
...descriptor,
beforeRange,
afterRange,
beforeNext: this._calculationResult?.nextText || '—',
afterNext: calculation.valid ? calculation.result.nextText : '—',
affectedGroups,
removedFixtures,
removedFixtureCount: removedFixtures.length,
removedPlacedCount: removedFixtures.filter((fixture) => fixture.placementText !== '未放置').length,
addPreview,
targetUniverse: pendingTargetUniverse,
targetUniverseIndex: UNIVERSE_LABELS.indexOf(pendingTargetUniverse),
universeGroups: descriptor.kind === 'allocationMode' && candidate.preferences?.allocationMode === 'manual'
? (candidate.preferences?.groups || []).map((group, groupIndex) => {
const targetUniverse = UNIVERSE_LABELS.includes(group.targetUniverse) ? group.targetUniverse : 'A'
return {
groupIndex,
name: `第 ${groupIndex + 1} 组 · ${this.data.groups[groupIndex]?.name || group.name || '灯具组'}`,
targetUniverse,
targetUniverseIndex: UNIVERSE_LABELS.indexOf(targetUniverse),
}
})
: [],
showEffectPreview: calculation.valid || !(candidate.preferences?.allocationMode === 'manual'
&& ['allocationMode', 'groupUniverse'].includes(descriptor.kind)),
error: calculation.valid ? '' : calculation.error || calculation.result?.error || '请检查型号、模式和数量。',
valid: Boolean(calculation.ok && calculation.valid),
}
if (descriptor.kind === 'delete') {
const deletedGroupId = String(descriptor.groupId || '')
const deleteCard = this.data.groupCards.find((item) => item._lightingGroupId === deletedGroupId)
const deletedGroup = this.data.groups.find((item) => item._lightingGroupId === deletedGroupId)
const deletedRow = affectedGroups.find((item) => item.id === deletedGroupId)
const deleteIndex = Number.isInteger(Number(descriptor.deleteIndex)) ? Number(descriptor.deleteIndex) : 0
const colorIndex = deleteCard?.groupIndex ?? deleteIndex
const deletedFixture = stageLightingProductIndex.get(deletedGroup?.fixtureModel)
pendingChange.deletePreview = {
numberText: String(deleteIndex + 1).padStart(2, '0'),
primaryName: deleteCard?.primaryName || getFixtureDisplayName(deletedFixture, deletedGroup?.name || '历史灯具'),
modelName: deleteCard?.modelName || deletedGroup?.fixtureModel || '',
...getFixtureVisual(deletedFixture || deletedGroup || {}),
rangeText: deletedRow?.beforeRange || deleteCard?.rangeText || '—',
universeText: deletedRow?.beforeUniverse || (deletedGroup?.targetUniverse ? `${deletedGroup.targetUniverse}域` : ''),
color: deleteCard?.color || LIGHTING_GROUP_COLORS[((colorIndex % LIGHTING_GROUP_COLORS.length) + LIGHTING_GROUP_COLORS.length) % LIGHTING_GROUP_COLORS.length],
chipTint: deleteCard?.chipTint || getFixtureTint(colorIndex),
}
pendingChange.remainingAffectedGroups = affectedGroups
.filter((item) => item.id !== deletedGroupId && item.afterCount > 0 && item.changedCount > 0)
.map((item) => {
const card = this.data.groupCards.find((groupCard) => groupCard._lightingGroupId === item.id)
return {
...item,
countText: `${item.afterCount} 台 · 地址变化 ${item.changedCount} 台 · 核对失效 ${item.invalidatedCheckCount} 个`,
primaryName: card?.primaryName || item.name || '灯具组',
modelName: card?.modelName || '',
color: card?.color || LIGHTING_GROUP_COLORS[0],
chipTint: card?.chipTint || getFixtureTint(0),
}
})
pendingChange.remainingGroupCount = calculation.valid
? afterGroups.length
: Math.max(0, Number(candidate.preferences?.groups?.length) || 0)
pendingChange.invalidatedCheckCount = pendingChange.remainingAffectedGroups.reduce((sum, item) => sum + item.invalidatedCheckCount, 0)
pendingChange.readdressFixtureCount = pendingChange.remainingAffectedGroups.reduce((sum, item) => sum + item.changedCount, 0)
pendingChange.deleteLevel = !pendingChange.remainingGroupCount ? 'last'
: pendingChange.remainingAffectedGroups.length ? 'readdress' : 'simple'
pendingChange.deleteImpactText = `移除 ${descriptor.deleteSummary.fixtureCount} 台 · 核对标记失效 ${descriptor.deleteSummary.checkedCount + pendingChange.invalidatedCheckCount} 个 · 移除灯位 ${descriptor.deleteSummary.placedCount} 个`
pendingChange.deleteAddressText = pendingChange.deleteLevel === 'last' ? '删除后当前方案将没有灯具。'
: pendingChange.deleteLevel === 'simple' ? '其余灯组地址保持不变。'
: `剩余 ${pendingChange.remainingAffectedGroups.length} 组、${pendingChange.readdressFixtureCount} 台灯具地址将调整。`
}
if (!showSheet) return pendingChange
this.openSheetModal('pendingChange', 'pendingChangeClosing')
this._pendingScheme = candidate
this.setData({ pendingChange, pendingChangeClosing: false, removedDetailsExpanded: false, addressDetailsExpanded: false })
return pendingChange
},
editFloatingGroup() {
const group = this.data.floatingGroup
if (!group || this._floatingClosing || this.data.fixtureChannelGuide) return
this.requestGroupChange(group.groupIndex, {}, '编辑灯组')
},
requestGroupChange(index, changes, title = '确认调整') {
const group = this.data.groups[index]
if (!group || (group.fixtureSource === 'custom' && Object.keys(changes).length)) return
const groups = this.data.groups.map((item, groupIndex) => (
groupIndex === index ? { ...item, ...changes } : item
))
const candidate = this.buildSchemeFromState({ ...this.data, groups })
this.buildPendingPreview(candidate, {
kind: 'edit',
readOnlyFixture: group.fixtureSource === 'custom',
title,
groupIndex: index,
groupId: group._lightingGroupId,
quantityText: String(groups[index].fixtureCount),
channelCount: Number(groups[index].channelCount),
channelModeIndex: groups[index].channelModeIndex,
channelModes: groups[index].channelModes,
fixtureModel: groups[index].fixtureModel,
fixtureName: groups[index].fixtureName,
})
},
onCardModeChange(event) {
const index = Number(event.currentTarget.dataset.index)
const group = this.data.groups[index]
const modeIndex = Number(event.detail.value)
const channelCount = group?.channelModes[modeIndex]
if (!group || !Number.isFinite(channelCount) || Number(group.channelCount) === channelCount) return
this.requestGroupChange(index, {
channelCount: String(channelCount),
libraryChannelCount: String(channelCount),
channelModeIndex: modeIndex,
}, '确认切换通道模式')
},
onCardQuantityStep(event) {
const index = Number(event.currentTarget.dataset.index)
const delta = Number(event.currentTarget.dataset.delta)
const group = this.data.groups[index]
const quantity = Number(group?.fixtureCount) + delta
if (!group || group.fixtureSource === 'custom' || !Number.isInteger(quantity) || quantity < 1 || quantity > 200) return
this.requestGroupChange(index, { fixtureCount: String(quantity) }, '确认调整灯具数量')
},
onCardQuantityInput(event) {
const index = Number(event.currentTarget.dataset.index)
if (!Number.isInteger(index) || !this.data.groups[index]) return
this.setData({ [`groups[${index}].fixtureCount`]: event.detail.value })
},
onCardQuantityBlur(event) {
const index = Number(event.currentTarget.dataset.index)
const group = this.data.groups[index]
if (!group || group.fixtureSource !== 'library') return
const quantity = Number(event.detail.value)
const original = Number(this._scheme?.preferences?.groups?.[index]?.fixtureCount)
if (quantity === original && String(quantity) === String(event.detail.value)) return
if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) {
const groups = restoreLightingGroups(this._scheme)
this.setData({ groups })
wx.showToast({ title: '数量需为 1 至 200 的整数', icon: 'none' })
return
}
this.requestGroupChange(index, { fixtureCount: String(quantity) }, '确认调整灯具数量')
},
onPendingModeChange(event) {
if (this.data.pendingChangeClosing || !this._pendingScheme || !this.data.pendingChange) return
const pending = { ...this.data.pendingChange }
const modeIndex = Number(event.detail.value)
const channelCount = pending.channelModes?.[modeIndex]
if (!Number.isFinite(channelCount)) return
const candidate = JSON.parse(JSON.stringify(this._pendingScheme))
const group = candidate.preferences.groups[pending.groupIndex]
if (!group) return
group.channelCount = String(channelCount)
group.libraryChannelCount = String(channelCount)
pending.channelCount = channelCount
pending.channelModeIndex = modeIndex
this.buildPendingPreview(candidate, pending)
},
onPendingUniverseChange(event) {
if (this.data.pendingChangeClosing || !this._pendingScheme || !this.data.pendingChange) return
const pending = { ...this.data.pendingChange }
if (!['add', 'edit', 'groupUniverse', 'allocationMode'].includes(pending.kind)) return
const groupIndex = Number(event.currentTarget?.dataset?.index)
const targetUniverseIndex = Number(event.detail.value)
const targetUniverse = UNIVERSE_LABELS[targetUniverseIndex]
if (!Number.isInteger(groupIndex) || !targetUniverse) return
const candidate = JSON.parse(JSON.stringify(this._pendingScheme))
if (candidate.preferences?.allocationMode !== 'manual') return
if (pending.kind !== 'allocationMode' && groupIndex !== Number(pending.groupIndex)) return
const group = candidate.preferences?.groups?.[groupIndex]
if (!group || group.targetUniverse === targetUniverse) return
group.targetUniverse = targetUniverse
vibrate('light')
this.buildPendingPreview(candidate, pending)
},
onPendingQuantityInput(event) {
if (this.data.pendingChangeClosing || !this.data.pendingChange) return
const pending = { ...this.data.pendingChange, quantityText: String(event.detail.value ?? '') }
if (!this._pendingScheme) {
this.setData({ pendingChange: pending })
return
}
const candidate = JSON.parse(JSON.stringify(this._pendingScheme))
const group = candidate.preferences.groups[pending.groupIndex]
if (!group) {
this.setData({ pendingChange: pending })
return
}
group.fixtureCount = pending.quantityText
this.buildPendingPreview(candidate, pending)
},
onPendingQuantityBlur() {
if (this.data.pendingChangeClosing || !this.data.pendingChange) return
const pending = this.data.pendingChange
const quantity = Number(pending.quantityText)
if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) {
this.setData({
'pendingChange.valid': false,
'pendingChange.error': '数量必须是 1 至 200 的整数。',
})
return
}
if (!this._pendingScheme) return
const candidate = JSON.parse(JSON.stringify(this._pendingScheme))
const group = candidate.preferences.groups[pending.groupIndex]
if (!group) return
group.fixtureCount = String(quantity)
pending.quantityText = String(quantity)
this.buildPendingPreview(candidate, pending)
},
cancelPendingChange(options = {}) {
const preserveVisual = Boolean(options.preserveVisual)
this.cancelSheetClose('pendingChange', 'pendingChangeClosing')
this._pendingScheme = null
this._pendingStartAddressText = null
const groups = this._scheme ? restoreLightingGroups(this._scheme) : this.data.groups
const addressText = this._scheme?.preferences?.startAddressText || '1'
this.setData({
pendingChange: preserveVisual ? this.data.pendingChange : null,
pendingChangeClosing: false,
removedDetailsExpanded: preserveVisual ? this.data.removedDetailsExpanded : false,
fixtureAddPreview: null,
groups,
startAddressText: addressText,
startAddressDisplay: Number.isInteger(Number(addressText)) ? String(Number(addressText)).padStart(3, '0') : String(addressText),
})
},
onUserCancelPendingChange() {
if (!this.data.pendingChange || this.data.pendingChangeClosing) return
this.cancelPendingChange({ preserveVisual: true })
this.beginSheetClose('pendingChange', 'pendingChangeClosing', () => this.finishPendingChangeClose())
},
finishPendingChangeClose() {
this.clearSheetCloseTimer('pendingChange')
this.setData({ pendingChange: null, pendingChangeClosing: false, removedDetailsExpanded: false, addressDetailsExpanded: false, fixtureAddPreview: null })
},
reselectPendingFixture() {
if (this.data.pendingChangeClosing) return
const pending = this.data.pendingChange
if (pending?.kind === 'edit') {
this.cancelPendingChange()
this.openModelPicker({ currentTarget: { dataset: { index: pending.groupIndex } } })
return
}
if (pending?.kind !== 'add') return
this.beginSheetClose('pendingChange', 'pendingChangeClosing', () => this.finishPendingChangeClose())
this._pendingScheme = null
this.cancelFixtureSearch()
this.resetFixturePicker('search', { fixtureSearchGroupIndex: -1 })
},
toggleRemovedDetails() {
if (this.data.pendingChangeClosing || this.data.pendingChange?.kind !== 'delete') return
this.setData({ removedDetailsExpanded: !this.data.removedDetailsExpanded })
},
toggleAddressDetails() {
if (this.data.pendingChangeClosing || this.data.pendingChange?.kind !== 'delete') return
this.setData({ addressDetailsExpanded: !this.data.addressDetailsExpanded })
},
deleteGroupFromEdit() {
const pending = this.data.pendingChange
if (this.data.pendingChangeClosing || pending?.kind !== 'edit') return
this.requestDeleteGroup({ currentTarget: { dataset: { index: pending.groupIndex } } })
},
confirmPendingChange() {
if (this.data.pendingChangeClosing || !this._pendingScheme || !this.data.pendingChange?.valid) return
const pending = this.data.pendingChange
const kind = pending.kind
const candidate = JSON.parse(JSON.stringify(this._pendingScheme))
const candidateGroup = Number.isInteger(Number(pending.groupIndex))
? candidate.preferences.groups[Number(pending.groupIndex)]
: null
if (candidateGroup && pending.quantityText !== undefined) {
const quantity = Number(pending.quantityText)
if (!Number.isInteger(quantity) || quantity < 1 || quantity > 200) {
this.setData({
'pendingChange.valid': false,
'pendingChange.error': '数量必须是 1 至 200 的整数。',
})
return
}
candidateGroup.fixtureCount = String(quantity)
}
if (kind === 'startAddress') candidate.preferences.startAddressText = String(pending.startAddressText)
const result = kind === 'delete'
? this.commitConfirmedGroupDeletion(pending, candidate)
: this.commitLightingScheme(candidate)
if (!result?.valid) return
if (kind === 'edit') this.repositionFloatingCard()
this._pendingScheme = null
this.setData({
contextError: this._unsavedScheme ? '保存未完成，点击重试保存。' : '',
})
this.beginSheetClose('pendingChange', 'pendingChangeClosing', () => {
this.finishPendingChangeClose()
if (kind !== 'add') return
const index = pending.groupIndex
const transitionId = this._floatingTransitionId
this.setData({ groupScrollIntoView: `fixture-card-${index}` }, () => {
if (!this._pageVisible || transitionId !== this._floatingTransitionId || this.data.pendingChange
|| this.data.groupCards[index]?._lightingGroupId !== pending.groupId) return
this.openFloatingCard({ currentTarget: { dataset: { index } } })
})
})
},
commitConfirmedGroupDeletion(pending, candidate) {
const groupIds = pending.groupIds || [pending.groupId]
const deletedGroups = groupIds.map((id) => ({
id,
index: this.data.groups.findIndex((group) => group._lightingGroupId === id),
}))
if (!this._scheme || deletedGroups.some((group) => group.index < 0)) return null
const snapshot = JSON.parse(JSON.stringify(this._scheme))
if (this.data.floatingGroup?._lightingGroupId === pending.groupId) this.closeFloatingCard()
const saveRevision = this._workspaceRevision
const result = this.commitLightingScheme(candidate)
if (!result?.valid) return result
this._undoScheme = snapshot
this._undoContextId = this._contextId
this._undoRevision = this._workspaceRevision
this._undoGroups = deletedGroups
const undoDeleteText = deletedGroups.length === 1
? `已删除第 ${deletedGroups[0].index + 1} 组`
: `已删除 ${deletedGroups.length} 组`
this.setData({ undoDeleteAvailable: true, undoDeleteText })
this.startDeleteUndoExpiry()
if (!this._unsavedScheme && this._workspaceRevision !== saveRevision) vibrate('medium')
this.setData({}, () => {
const query = wx.createSelectorQuery?.().in(this)
if (!query?.selectAll || !this._deleteCardRects) return
query.selectAll('.group-card-wrap').boundingClientRect((rects) => {
const offsets = {}
for (const rect of rects || []) {
const before = this._deleteCardRects[rect.dataset.groupId]
if (before && (before.left !== rect.left || before.top !== rect.top)) {
offsets[rect.dataset.groupId] = { x: before.left - rect.left, y: before.top - rect.top }
}
}
this.setData({ deleteCardOffsets: offsets })
}).exec()
})
return result
},
commitLightingScheme(candidate, options = {}) {
const preserveUndo = Boolean(options.preserveDeleteUndo
&& this._undoScheme
&& this._undoContextId === this._contextId
&& this._undoRevision === this._workspaceRevision)
if (!preserveUndo) this.invalidateDeleteUndo()
const calculation = lightingWorkspace.calculateScheme(candidate)
if (!calculation.ok || !calculation.valid) {
wx.showToast({ title: calculation.error || '方案输入无效', icon: 'none' })
return calculation.result || { valid: false, error: calculation.error }
}
this.resetTouchGestures()
const saved = lightingWorkspace.saveLightingScheme(this._contextId, calculation.scheme, this._workspaceRevision)
const resultReportChanges = resetStaleResultReport(
this,
this.buildResultReportRecord(calculation.result, calculation.scheme.preferences),
)
if (!saved.ok) {
this._draftScheme = calculation.scheme
this._unsavedScheme = true
this.syncUnsavedLeaveGuard()
this._scheme = calculation.scheme
this._calculationResult = calculation.result
const groups = restoreLightingGroups(calculation.scheme)
const pageView = this.buildPageViewData(calculation.result, groups, calculation.scheme)
this.setData({
groups,
...pageView,
...resultReportChanges,
floatingGroup: this.data.floatingGroup
? pageView.groupCards.find((item) => item._lightingGroupId === this.data.floatingGroup._lightingGroupId) || null
: null,
startAddressText: calculation.scheme.preferences.startAddressText || '1',
startAddressDisplay: Number.isInteger(Number(calculation.scheme.preferences.startAddressText))
? String(Number(calculation.scheme.preferences.startAddressText)).padStart(3, '0')
: String(calculation.scheme.preferences.startAddressText || ''),
allocationMode: calculation.scheme.preferences.allocationMode === 'manual' ? 'manual' : 'auto',
allocationModeIndex: calculation.scheme.preferences.allocationMode === 'manual' ? 1 : 0,
saveRetryAvailable: true,
contextError: saved.error === 'conflict' ? '方案已在其他页面更新，请重新加载。' : saved.error,
})
return calculation.result
}
this._scheme = saved.scheme
this._workspaceRevision = saved.revision
if (preserveUndo) this._undoRevision = saved.revision
this._draftScheme = null
this._unsavedScheme = false
this.syncUnsavedLeaveGuard()
this._calculationResult = calculation.result
this._lastCalculationSignature = JSON.stringify(saved.scheme.preferences)
const groups = restoreLightingGroups(saved.scheme)
this._nextGroupId = groups.length + 1
this._checkedFixtureKeys = new Set()
for (const fixture of calculation.result.fixtures) {
if (saved.scheme.checksById[fixture.stableId]?.fingerprint === fixtureFingerprint(fixture)) {
this._checkedFixtureKeys.add(getFixtureProgressKey(fixture))
}
}
const pageView = this.buildPageViewData(calculation.result, groups, saved.scheme)
this.setMeasuredResultData({
groups,
...pageView,
...resultReportChanges,
floatingGroup: this.data.floatingGroup
? pageView.groupCards.find(
(item) => item._lightingGroupId === this.data.floatingGroup._lightingGroupId,
) || null
: null,
startAddressText: saved.scheme.preferences.startAddressText || '1',
startAddressDisplay: Number.isInteger(Number(saved.scheme.preferences.startAddressText))
? String(Number(saved.scheme.preferences.startAddressText)).padStart(3, '0')
: String(saved.scheme.preferences.startAddressText || ''),
allocationMode: saved.scheme.preferences.allocationMode === 'manual' ? 'manual' : 'auto',
allocationModeIndex: saved.scheme.preferences.allocationMode === 'manual' ? 1 : 0,
contextError: '',
saveRetryAvailable: false,
}, { source: 'saveScheme' }, () => this.syncFavorite())
return calculation.result
},
addGroup() {
if (this.data.groups.length >= MAX_GROUPS) {
wx.showToast({ title: `最多添加 ${MAX_GROUPS} 组`, icon: 'none' })
return
}
this.cancelFixtureSearch()
this.resetFixturePicker('search', { fixtureSearchGroupIndex: -1 })
},
requestDeleteGroup(event) {
const index = Number(event.currentTarget.dataset.index)
const card = this.data.groupCards[index]
const group = this.data.groups[index]
if (!card || !group) return
this.prepareGroupDeletion([group._lightingGroupId], true)
},
prepareGroupDeletion(groupIds, showPreview) {
this.setData({ restoredGroupId: '', deleteCardOffsets: {} })
this._deleteCardRects = {}
const query = wx.createSelectorQuery?.().in(this)
if (query?.selectAll) query.selectAll('.group-card-wrap').boundingClientRect((rects) => {
for (const rect of rects || []) this._deleteCardRects[rect.dataset.groupId] = rect
}).exec()
const ids = new Set(groupIds)
const selectedGroups = this.data.groups.filter((group) => ids.has(group._lightingGroupId))
const placedIds = new Set(Object.keys(this._scheme?.layout?.positionsById || {}))
const deleteSummary = selectedGroups.reduce((summary, group) => {
const fixtureIds = this._scheme?.fixtureIdsByGroup?.[group._lightingGroupId] || []
summary.fixtureCount += Number(group.fixtureCount) || 0
summary.checkedCount += this.data.groupCards.find((card) => card._lightingGroupId === group._lightingGroupId)?.checkedCount || 0
summary.placedCount += fixtureIds.filter((id) => placedIds.has(id)).length
return summary
}, { fixtureCount: 0, checkedCount: 0, placedCount: 0 })
const candidate = this.buildSchemeFromState({
...this.data,
groups: this.data.groups.filter((group) => !ids.has(group._lightingGroupId)),
})
const pending = this.buildPendingPreview(candidate, {
kind: 'delete',
title: `确认删除 ${selectedGroups.length} 组`,
deleteIndex: this.data.groups.findIndex((group) => group._lightingGroupId === groupIds[0]),
groupId: groupIds[0],
groupIds,
deleteSummary,
}, showPreview)
return { pending, candidate, selectedGroups }
},
showGroupDeleteDialog({ pending, candidate, selectedGroups }) {
if (!pending.valid) {
wx.showToast({ title: pending.error || '方案输入无效', icon: 'none' })
return
}
const impacts = []
if (pending.readdressFixtureCount) impacts.push(`${pending.remainingAffectedGroups.length} 组、${pending.readdressFixtureCount} 台灯具地址将调整`)
if (pending.deleteSummary.placedCount) impacts.push(`${pending.deleteSummary.placedCount} 个已放灯位将移除`)
const invalidatedCount = pending.deleteSummary.checkedCount + pending.invalidatedCheckCount
if (invalidatedCount) impacts.push(`${invalidatedCount} 个核对标记失效`)
const identity = [pending.deletePreview.primaryName, pending.deletePreview.modelName].filter(Boolean).join(' ')
if (pending.deleteLevel === 'last') impacts.push(pending.deleteAddressText)
const isSingleGroup = selectedGroups.length === 1
const title = isSingleGroup ? `删除第 ${pending.deletePreview.numberText} 组？` : `删除 ${selectedGroups.length} 组？`
const summary = isSingleGroup
? `${identity}，${pending.deleteSummary.fixtureCount} 台。`
: `已选择 ${selectedGroups.length} 组，共 ${pending.deleteSummary.fixtureCount} 台。`
this._pendingDelete = { pending, candidate, modalToken: this.captureModalToken() }
this.openSheetModal('deleteDialog', 'deleteDialogClosing')
this.setData({ deleteDialog: { title, content: `${summary}${impacts.join('，')}` }, deleteDialogClosing: false })
},
cancelDeleteDialog() {
if (!this.data.deleteDialog || this.data.deleteDialogClosing) return
this._pendingDelete = null
this.beginSheetClose('deleteDialog', 'deleteDialogClosing', () => this.finishDeleteDialogClose())
},
confirmDeleteDialog() {
if (!this.data.deleteDialog || this.data.deleteDialogClosing || !this._pendingDelete) return
const deletion = this._pendingDelete
if (!this.isModalTokenCurrent(deletion.modalToken)) {
this._pendingDelete = null
this.beginSheetClose('deleteDialog', 'deleteDialogClosing', () => this.finishDeleteDialogClose())
return
}
const result = this.commitConfirmedGroupDeletion(deletion.pending, deletion.candidate)
if (!result?.valid) return
this._pendingDelete = null
this.setData({ selecting: false, pickedGroups: {}, pickedCount: 0 })
this.beginSheetClose('deleteDialog', 'deleteDialogClosing', () => this.finishDeleteDialogClose())
},
finishDeleteDialogClose() {
this.clearSheetCloseTimer('deleteDialog')
this._pendingDelete = null
this.setData({ deleteDialog: null, deleteDialogClosing: false })
},
toggleGroupSelectionMode() {
if (this.data.deleteDialog) return
this.resetTouchGestures()
this.setData({ selecting: !this.data.selecting, pickedGroups: {}, pickedCount: 0 })
},
toggleAllGroups() {
if (!this.data.selecting || this.data.deleteDialog) return
const allPicked = this.data.groups.length > 0
&& this.data.groups.every((group) => this.data.pickedGroups[group._lightingGroupId])
const pickedGroups = {}
if (!allPicked) this.data.groups.forEach((group) => { pickedGroups[group._lightingGroupId] = true })
this.setData({ pickedGroups, pickedCount: Object.keys(pickedGroups).length })
},
toggleGroupSelection(event) {
if (!this.data.selecting || this.data.deleteDialog) return
const group = this.data.groups[Number(event.currentTarget.dataset.index)]
if (!group) return
const pickedGroups = { ...this.data.pickedGroups }
if (pickedGroups[group._lightingGroupId]) delete pickedGroups[group._lightingGroupId]
else pickedGroups[group._lightingGroupId] = true
this.setData({ pickedGroups, pickedCount: Object.keys(pickedGroups).length })
},
deletePickedGroups() {
if (!this.data.selecting || this.data.deleteDialog) return
const groupIds = this.data.groups.filter((group) => this.data.pickedGroups[group._lightingGroupId])
.map((group) => group._lightingGroupId)
if (!groupIds.length) return
this.showGroupDeleteDialog(this.prepareGroupDeletion(groupIds, false))
},
undoDelete() {
if (!this._undoScheme || this._undoContextId !== this._contextId) {
this.invalidateDeleteUndo()
return
}
const latest = lightingWorkspace.readLightingWorkspace(this._contextId)
if (!latest.ok || latest.revision !== this._undoRevision) {
this.invalidateDeleteUndo()
wx.showToast({ title: '方案已变化，请重新选择灯具', icon: 'none' })
return
}
const snapshot = JSON.parse(JSON.stringify(this._undoScheme))
const current = JSON.parse(JSON.stringify(this._scheme || latest.scheme))
const deletedGroups = this._undoGroups
if (!deletedGroups.length || deletedGroups.some((group) => !snapshot.groupIds.includes(group.id))) {
this.invalidateDeleteUndo()
return
}
current.checksById = { ...(current.checksById || {}) }
const restoredGroupIds = []
for (const deletedGroup of deletedGroups) {
const snapshotIndex = snapshot.groupIds.indexOf(deletedGroup.id)
const restoreIndex = Math.max(0, Math.min(deletedGroup.index, current.preferences.groups.length))
current.preferences.groups.splice(restoreIndex, 0, snapshot.preferences.groups[snapshotIndex])
current.groupIds.splice(restoreIndex, 0, deletedGroup.id)
current.fixtureIdsByGroup[deletedGroup.id] = [...(snapshot.fixtureIdsByGroup[deletedGroup.id] || [])]
restoredGroupIds.push(deletedGroup.id)
for (const fixtureId of current.fixtureIdsByGroup[deletedGroup.id]) {
const deletedGroupCheck = snapshot.checksById?.[fixtureId]
if (deletedGroupCheck) current.checksById[fixtureId] = deletedGroupCheck
}
}
const snapshotLayout = snapshot.layout
if (snapshotLayout) {
const layout = JSON.parse(JSON.stringify(current.layout || snapshotLayout))
layout.positionsById = { ...(layout.positionsById || {}) }
const rodIds = new Set([
...(layout.internalRods || []),
...(layout.frontRods || []),
...(layout.legacySideRods || []),
].map((rod) => String(rod.id)))
const snapshotPositions = snapshotLayout.positionsById || {}
for (const deletedGroup of deletedGroups) {
for (const fixtureId of current.fixtureIdsByGroup[deletedGroup.id]) {
const position = snapshotPositions[fixtureId]
const groundPosition = (position?.kind === 'ground' || position?.ground === true)
&& Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))
&& Number(position.x) >= 0 && Number(position.x) <= 1
&& Number(position.y) >= 0 && Number(position.y) <= 1
if ((position?.rodId && rodIds.has(String(position.rodId))) || groundPosition) layout.positionsById[fixtureId] = position
}
}
current.layout = layout
}
const restored = this.commitLightingScheme(current)
if (restored?.valid) {
this._undoScheme = null
this._undoContextId = ''
this._undoRevision = null
this._undoGroups = []
this.setData({ undoDeleteAvailable: false, undoDeleteText: '', restoredGroupId: restoredGroupIds[0] || '' })
if (!this._unsavedScheme) vibrate('medium')
}
},
toggleFixtureCheck(event) {
const stableId = event.currentTarget.dataset.stableId
const fixture = this._calculationResult?.fixtures?.find((item) => item.stableId === stableId)
if (!stableId || !fixture || !this._scheme) return
const scheme = JSON.parse(JSON.stringify(this._scheme))
const current = scheme.checksById[stableId]
if (current?.fingerprint === fixtureFingerprint(fixture)) delete scheme.checksById[stableId]
else scheme.checksById[stableId] = { fingerprint: fixtureFingerprint(fixture) }
this.commitLightingScheme(scheme, { preserveDeleteUndo: true })
},
clearSelectedUniverseChecks() {
const fixtures = this.data.selectedUniverseFixtures.filter((fixture) => fixture.checked)
if (!fixtures.length) return
const modalToken = this.captureModalToken()
const fixtureIds = fixtures.map((fixture) => fixture.stableId)
wx.showModal({
title: '清空地址核对',
content: `清除 ${this._selectedUniverseLabel} 域 ${fixtures.length} 台灯具的核对标记？`,
success: ({ confirm }) => {
if (!confirm || !this._scheme || !this.isModalTokenCurrent(modalToken)) return
const scheme = JSON.parse(JSON.stringify(this._scheme))
fixtureIds.forEach((id) => delete scheme.checksById[id])
this.commitLightingScheme(scheme, { preserveDeleteUndo: true })
},
})
},
...cardInteractionMethods,
onOccupancyUniverseTap(event) {
const label = event.currentTarget.dataset.label
if (!UNIVERSE_LABELS.includes(label) || label === this._selectedUniverseLabel) return
this._selectedUniverseLabel = label
const pageView = this.buildPageViewData(this._calculationResult, this.data.groups, this._scheme)
this.setData(pageView)
},
selectUniverse(event) {
const label = event.currentTarget.dataset.label
if (!UNIVERSE_LABELS.includes(label) || label === this._selectedUniverseLabel) return
this._selectedUniverseLabel = label
this.resetFixtureDetailLimit()
this.setMeasuredResultData(this.buildPageViewData(this._calculationResult, this.data.groups, this._scheme), { source: 'selectUniverse' })
},
toggleUniverseDetails() {
const label = this._selectedUniverseLabel
if (!label || !this._calculationResult?.valid) return
const opening = !this._expandedUniverseLabels.has(label)
if (opening) {
this.resetFixtureDetailLimit()
this._expandedUniverseLabels.add(label)
} else {
this._expandedUniverseLabels.delete(label)
}
const finishExpansion = opening
? startMeasurement('DMX/展开逐台地址', { mode: 'universe', label, source: 'open' })
: null
const result = this.buildCurrentResultView()
this.setMeasuredResultData({ result }, { source: 'toggleUniverseDetails' }, () => {
if (finishExpansion) {
finishExpansion({ visibleFixtures: result.selectedUniverse.visibleFixtureCount })
}
})
},
switchResultView(event) {
const mode = event.currentTarget.dataset.mode
if (!['universe', 'group'].includes(mode) || mode === this._resultViewMode) return
this._resultViewMode = mode
this.resetFixtureDetailLimit()
this.setMeasuredResultData(
{ result: this.buildCurrentResultView() },
{ source: 'switchResultView' },
)
},
selectGroup(event) {
const id = event.currentTarget.dataset.id
if (!id || id === this._selectedGroupId) return
this._selectedGroupId = id
this.resetFixtureDetailLimit()
this.setMeasuredResultData(
{ result: this.buildCurrentResultView() },
{ source: 'selectGroup' },
)
},
toggleGroupDetails() {
const id = this._selectedGroupId
if (!id || !this._calculationResult?.valid) return
const opening = !this._expandedGroupIds.has(id)
if (opening) {
this.resetFixtureDetailLimit()
this._expandedGroupIds.add(id)
} else {
this._expandedGroupIds.delete(id)
}
const finishExpansion = opening
? startMeasurement('DMX/展开逐台地址', { mode: 'group', id, source: 'open' })
: null
const result = this.buildCurrentResultView()
this.setMeasuredResultData({ result }, { source: 'toggleGroupDetails' }, () => {
if (finishExpansion) {
finishExpansion({ visibleFixtures: result.selectedGroup.visibleFixtureCount })
}
})
},
loadMoreFixtureDetails() {
if (this._fixtureDetailLoading || !this._calculationResult?.valid) return
const currentResult = this.data.result
const detail = currentResult.viewMode === 'group'
? currentResult.selectedGroup
: currentResult.selectedUniverse
if (!detail?.expanded || !detail.hasMoreFixtures) return
const previousCount = detail.visibleFixtureCount
const nextCount = Math.min(detail.fixtureCount, previousCount + FIXTURE_DETAIL_PAGE_SIZE)
if (nextCount <= previousCount) return
this._fixtureDetailLoading = true
this._detailVisibleLimit = nextCount
const finishExpansion = startMeasurement('DMX/展开逐台地址', {
mode: currentResult.viewMode,
source: 'loadMore',
previousCount,
nextCount,
})
const result = this.buildCurrentResultView()
this.setMeasuredResultData({ result }, { source: 'loadMoreFixtureDetails' }, () => {
this._fixtureDetailLoading = false
finishExpansion({ visibleFixtures: nextCount })
})
},
toggleFixtureSelection(event) {
const progressKey = event.currentTarget.dataset.progressKey
if (!progressKey || !this._calculationResult?.valid) return
const selected = !this._checkedFixtureKeys.has(progressKey)
if (selected) this._checkedFixtureKeys.add(progressKey)
else this._checkedFixtureKeys.delete(progressKey)
vibrate('light')
this.scheduleFixtureProgressWrite()
const patch = this.buildFixtureSelectionPatch(progressKey, selected)
this.setMeasuredResultData(
Object.keys(patch).length ? patch : { result: this.buildCurrentResultView() },
{ source: 'toggleFixtureSelection' },
)
},
openFixtureChannelGuide() {
const group = this.data.floatingGroup
if (!group || this._floatingClosing || !this._pageVisible || this.data.pendingChange) return
const { buildDmxChannelGuide } = getChannelGuideApi()
const guide = group.hasChannelGuide && buildDmxChannelGuide({
model: group.fixtureModel,
channelCount: group.channelCount,
})
if (!guide) {
wx.showToast({ title: '该型号或模式暂无已核对的通道资料', icon: 'none' })
return
}
this.openSheetModal('fixtureChannelGuide', 'fixtureChannelGuideClosing')
vibrate('light')
const { model, modeLabel, channelCount, verificationStatus, sourcePageText, channels } = guide
this._guideChannels = channels
this.setData({
fixtureChannelGuide: {
model, modeLabel, channelCount, verificationStatus, sourcePageText,
singleRangeRow: channels.every((channel) => channel.ranges.length <= 2),
channels: channels.map(({ channel, name, summary, ranges }) => ({
hasRanges: ranges.length > 0,
channel, name, summary, channelText: `CH${String(channel).padStart(2, '0')}`,
})),
},
fixtureChannelGuideDetail: null,
fixtureChannelGuideDetailExpanded: false,
fixtureChannelGuideClosing: false,
})
},
closeFixtureChannelGuide() {
this.cancelSheetClose('fixtureChannelGuide', 'fixtureChannelGuideClosing')
this._guideChannels = null
this.setData({
fixtureChannelGuide: null,
fixtureChannelGuideDetail: null,
fixtureChannelGuideDetailExpanded: false,
fixtureChannelGuideClosing: false,
})
},
onUserCloseFixtureChannelGuide() {
if (!this.data.fixtureChannelGuide || this.data.fixtureChannelGuideClosing) return
this.beginSheetClose('fixtureChannelGuide', 'fixtureChannelGuideClosing', () => this.closeFixtureChannelGuide())
},
selectFixtureChannelGuideDetail(event) {
if (this.data.fixtureChannelGuideClosing) return
const index = Number(event.currentTarget.dataset.channelIndex)
const channel = this._guideChannels?.[index]
if (!channel) return
if (this.data.fixtureChannelGuideDetailExpanded && this.data.fixtureChannelGuideDetail.channel === channel.channel) {
this.closeFixtureChannelGuideDetail()
return
}
this.setData({
fixtureChannelGuideDetail: { ...this.data.fixtureChannelGuide.channels[index], ranges: channel.ranges },
fixtureChannelGuideDetailExpanded: true,
})
},
closeFixtureChannelGuideDetail() {
if (this.data.fixtureChannelGuideClosing) return
this.setData({ fixtureChannelGuideDetailExpanded: false })
},
buildFixtureSelectionPatch(progressKey, selected) {
const result = this.data.result
const delta = selected ? 1 : -1
if (result.viewMode === 'group') {
const fixtureIndex = result.selectedGroup.displayFixtures.findIndex(
(fixture) => fixture.progressKey === progressKey,
)
if (fixtureIndex < 0) return {}
const checkedCount = Math.max(
0,
Math.min(result.selectedGroup.fixtureCount, result.selectedGroup.checkedCount + delta),
)
return {
'result.selectedGroup.checkedCount': checkedCount,
'result.selectedGroup.checkedPercent': Math.round(
(checkedCount / result.selectedGroup.fixtureCount) * 100,
),
[`result.selectedGroup.displayFixtures[${fixtureIndex}].selected`]: selected,
}
}
const detailGroups = result.selectedUniverse.detailGroups
for (let groupIndex = 0; groupIndex < detailGroups.length; groupIndex += 1) {
const fixtureIndex = detailGroups[groupIndex].fixtures.findIndex(
(fixture) => fixture.progressKey === progressKey,
)
if (fixtureIndex < 0) continue
const checkedCount = Math.max(
0,
Math.min(
result.selectedUniverse.fixtureCount,
result.selectedUniverse.checkedCount + delta,
),
)
const groupCheckedCount = Math.max(
0,
Math.min(
detailGroups[groupIndex].fixtureCount,
detailGroups[groupIndex].checkedCount + delta,
),
)
return {
'result.selectedUniverse.checkedCount': checkedCount,
'result.selectedUniverse.checkedPercent': Math.round(
(checkedCount / result.selectedUniverse.fixtureCount) * 100,
),
[`result.selectedUniverse.detailGroups[${groupIndex}].checkedCount`]: groupCheckedCount,
[`result.selectedUniverse.detailGroups[${groupIndex}].fixtures[${fixtureIndex}].selected`]: selected,
}
}
return {}
},
scheduleFixtureProgressWrite() {
clearTimeout(this._fixtureProgressTimer)
this._fixtureProgressTimer = setTimeout(() => {
this._fixtureProgressTimer = null
writeFixtureProgress(this._fixtureProgressSignature, this._checkedFixtureKeys)
}, PROGRESS_SAVE_DELAY)
},
flushFixtureProgressWrite() {
if (!this._fixtureProgressTimer) return
clearTimeout(this._fixtureProgressTimer)
this._fixtureProgressTimer = null
writeFixtureProgress(this._fixtureProgressSignature, this._checkedFixtureKeys)
},
openFixtureLayout() {
this.navigateToFixtureLayout(false)
},
navigateToFixtureLayout(openExport) {
const route = '/pages/dmx-layout/dmx-layout'
beginToolLoadProbe?.(route, '灯具编址')
if (!this.prepareToLeavePage()) {
cancelToolLoadProbe?.('灯具编址')
return
}
if (!this._calculationResult?.valid) {
cancelToolLoadProbe?.('灯具编址')
wx.showToast({ title: '请先完成有效编址', icon: 'none' })
return
}
this.flushFixtureProgressWrite()
wx.navigateTo({
url: `${route}?lightingContextId=${encodeURIComponent(this._contextId)}${openExport ? '&openExport=1' : ''}`,
fail: () => {
cancelToolLoadProbe?.('灯具编址')
wx.showToast({ title: '打开失败，请重试', icon: 'none' })
},
})
},
onHeaderBack() {
if (!this.prepareToLeavePage()) return
wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/index/index' }) })
},
onOpenCombinedExport() {
this.navigateToFixtureLayout(true)
},
clearVisibleFixtureSelections() {
if (!this._calculationResult?.valid) return
const result = this.data.result
const activeFixtures = result.viewMode === 'group'
? this._calculationResult.groups.find((group) => group.id === this._selectedGroupId)?.fixtures || []
: this._calculationResult.fixtures.filter(
(fixture) => fixture.universeLabel === this._selectedUniverseLabel,
)
const activeKeys = activeFixtures.map(getFixtureProgressKey)
if (!activeKeys.some((key) => this._checkedFixtureKeys.has(key))) return
const modalToken = this.captureModalToken()
wx.showModal({
title: '清空地址设置标记',
content: result.viewMode === 'group'
? '确定清空当前灯具组的地址已设置标记吗？'
: `确定清空 ${result.selectedUniverse.label} 域的地址已设置标记吗？`,
success: ({ confirm }) => {
if (!confirm || !this.isModalTokenCurrent(modalToken)) return
activeKeys.forEach((key) => this._checkedFixtureKeys.delete(key))
clearTimeout(this._fixtureProgressTimer)
this._fixtureProgressTimer = null
vibrate('medium')
writeFixtureProgress(this._fixtureProgressSignature, this._checkedFixtureKeys)
this.setMeasuredResultData(
{ result: this.buildCurrentResultView() },
{ source: 'clearFixtureSelections' },
)
},
})
},
buildCurrentResultView(result = this._calculationResult) {
if (result?.valid && !result.groups?.length) {
return {
...result,
valid: true,
empty: true,
viewMode: 'universe',
allocationMode: this.data.allocationMode,
totalGroups: 0,
totalFixtures: 0,
totalChannels: 0,
warnings: [],
universes: [],
groupViews: [],
selectedUniverse: null,
selectedGroup: null,
}
}
const resultView = buildResultView(result, {
selectedUniverseLabel: this._selectedUniverseLabel,
expandedUniverseLabels: this._expandedUniverseLabels,
resultViewMode: this._resultViewMode,
selectedGroupId: this._selectedGroupId,
expandedGroupIds: this._expandedGroupIds,
checkedFixtureKeys: this._checkedFixtureKeys,
visibleFixtureLimit: this._detailVisibleLimit,
})
if (resultView?.valid) {
this._selectedUniverseLabel = resultView.selectedUniverse.label
this._selectedGroupId = resultView.selectedGroup.id
}
return resultView
},
getPreferences() {
return buildPreferences(this.data)
},
getRecordLookupPayload() {
return this._calculationResult?.valid
? { module: 'dmxAddress', preferences: this.getPreferences() }
: null
},
syncFavorite() {
return syncPageFavorite(this)
},
getResultText() {
const result = this._calculationResult
if (!result?.valid) return ''
const groupDomain = (group) => result.allocationMode === 'manual'
? ` · ${[...new Set(group.fixtures.map((fixture) => fixture.universeLabel))].join('、')}域`
: ''
const groupLines = result.groups.flatMap((group) => [
'',
`${group.groupIndex + 1}. ${group.name} · ${group.fixtureCount} 台 · ${group.channelCount} CH/台${groupDomain(group)}`,
...group.fixtures.map((fixture) => (
`   #${fixture.fixtureIndex}  ${fixture.addressText}  占用 ${fixture.rangeText}`
)),
])
return [
'灯具地址码计算',
`编址方式：${result.modeText}`,
`起始位置：${result.startText}`,
`规模：${result.totalGroups} 组 · ${result.totalFixtures} 台 · ${result.totalChannels} 个通道`,
`已用范围：${result.startText} → ${result.endText}`,
`下一可用：${result.nextText}`,
...groupLines,
'',
result.ruleText,
...result.warnings.map((warning) => `提醒：${warning}`),
'现场复核：灯具通道模式必须与本次填写一致；换模式后应重新编址，并在控台 Patch、节点域号和灯具地址菜单中逐台核对。',
].join('\n')
},
getRecordPayload() {
const resultText = this.getResultText()
if (!resultText) return null
const result = this._calculationResult
return {
module: 'dmxAddress',
title: `${result.modeText} · ${result.totalGroups} 组 · ${result.totalFixtures} 台灯具`,
summary: `${result.modeText} · ${result.startText} → ${result.endText} · 下一可用 ${result.nextText}`,
preferences: this.getPreferences(),
resultText,
}
},

...resultReportUiMethods,






copyResult() {
const data = this.getResultText()
if (!data) return
const workspaceRevision = this._workspaceRevision
wx.setClipboardData({ data, success: () => {
if (this._pageAlive && this._pageVisible && this._workspaceRevision === workspaceRevision
&& this.getResultText() === data && isPageContextCurrent(this)) vibrate('medium')
} })
},
toggleCurrentFavorite() {
togglePageFavorite(this)
},
saveToActiveProject() {
addPageToActiveProject(this)
},
})
