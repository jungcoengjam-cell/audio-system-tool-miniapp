'use strict'

const assert = require('node:assert/strict')
const path = require('node:path')
const {
  createPage,
  installPlatform,
  loadPageDefinition,
  root,
} = require('./harness.cjs')

const RECORDS_KEY = 'audioTool.records.v1'
const PROJECTS_KEY = 'audioTool.projects.v1'
const ACTIVE_PROJECT_KEY = 'audioTool.activeProject.v1'
const PREFERENCE_KEY = 'audioTool.spl.preferences'
const DEFAULT_PREFERENCES = {
  speakerModel: 'TS-803C',
  distanceText: '4',
  speakerCount: 1,
  summationMode: 'distributed',
}
const EMPTY_PREFERENCES = {
  speakerModel: '',
  speakerCount: null,
  distanceText: '',
  summationMode: 'distributed',
}

function createSession(options = {}) {
  const platform = installPlatform({
    windowWidth: options.windowWidth || 390,
    windowHeight: options.windowHeight || 671,
    deferDrawCallbacks: Boolean(options.deferDrawCallbacks),
    accessibleFiles: options.accessibleFiles || [],
    initialStorage: {
      [RECORDS_KEY]: [],
      [PROJECTS_KEY]: [],
      [ACTIVE_PROJECT_KEY]: '',
      'audioTool.storageSchemaVersion': 3,
      ...(options.initialStorage || {}),
    },
  })
  const definition = loadPageDefinition()
  const page = createPage(definition)
  page.onLoad()
  page.onShow()
  return { page, platform, records: require(path.join(root, 'utils/records.js')) }
}

function withSession(callback, options) {
  const session = createSession(options)
  try { callback(session) } finally { session.platform.restore() }
}

function approx(actual, expected, epsilon = 0.0001) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be within ${epsilon} of ${expected}`)
}

function event(page, field, extra = {}) {
  return {
    currentTarget: {
      dataset: {
        projectField: field,
        projectRevision: page._projectRevision,
        projectEpisode: page._projectKeyboardEpisode,
      },
    },
    timeStamp: 1000,
    size: { windowHeight: 671 },
    ...extra,
  }
}

function testInitialValuesAndPendingGate() {
  withSession(({ page, platform }) => {
    assert.equal(page.data.selectedSpeaker.model, 'TS-803C')
    assert.equal(page.data.distanceText, '4')
    assert.equal(page.data.counts[page.data.countIndex], 1)
    assert.equal(page.data.summationModes[page.data.summationModeIndex].value, 'distributed')
    approx(page.data.result.selectedSpl, 107.7)
    approx(page.data.result.oneMeterSpl, 119.8)
    assert.equal(page.copyResult instanceof Function, true, 'copyResult remains an internal compatibility method')
    assert.equal(platform.writeLog.some((entry) => entry.key === PREFERENCE_KEY), false,
      'onLoad must not rewrite unchanged preferences')

    const lookup = page.getRecordLookupPayload()
    const payload = page.getRecordPayload()
    assert.equal(lookup.module, 'spl')
    assert.deepEqual(lookup.preferences, DEFAULT_PREFERENCES)
    assert.equal(payload.module, 'spl')
    assert.equal(payload.title, 'TS-803C × 1 只')
    assert.ok(payload.resultText.includes('107.7 dB SPL'))

    const oldResult = page.data.result
    page.onDistanceInput({ detail: { value: '5' } })
    assert.equal(page.data.isCalculationPending, true)
    assert.equal(page.data.canUseResultActions, false)
    assert.equal(page.data.canReset, true)
    assert.equal(page.data.result, oldResult, 'cached result may remain in memory during the debounce')
    assert.equal(page.getRecordLookupPayload(), null)
    assert.equal(page.getRecordPayload(), null)
    assert.equal(page.getResultText(), '')
    const explicit = page.getRecordPayload({ ...page.data, distanceText: '4' }, oldResult)
    assert.equal(explicit.title, 'TS-803C × 1 只', 'explicit state and result remain usable')

    platform.clock.tick(159)
    assert.equal(page.data.isCalculationPending, true, 'calculation does not run before 160 ms')
    assert.equal(page.data.result.distanceMeters, 4)
    platform.clock.tick(1)
    assert.equal(page.data.isCalculationPending, false)
    assert.equal(page.data.canUseResultActions, true)
    assert.equal(page.data.result.distanceMeters, 5)
    assert.equal(page.getRecordPayload().preferences.distanceText, '5')
  })
}

function testModelCountSummationAndInvalidInputs() {
  withSession(({ page }) => {
    page.openSpeakerSelector()
    assert.equal(page.data.selectorItems.length, 60)
    assert.ok(page.data.selectorTotalCount > 120)
    const { speakers } = require(path.join(root, 'data/equipment.js'))
    const incompleteSpeaker = speakers.find((item) => item.model === 'TS-403C')
    assert.ok(incompleteSpeaker && !Number.isFinite(incompleteSpeaker.sensitivityDb),
      'TS-403C is the current real catalog example missing calculation data')
    assert.equal(page._selectorMatches.some((item) => item.model === incompleteSpeaker.model), false,
      'a product without sensitivity data is excluded from selectable models')
    const { calculateSpeakerSpl } = require(path.join(root, 'utils/spl.js'))
    assert.equal(calculateSpeakerSpl({ speaker: incompleteSpeaker, distanceMeters: 4 }), null)
    page.appendSelectorItems()
    assert.equal(page.data.selectorItems.length, 120)
    assert.ok(page.data.selectorItems.every((item) => !item.ratedPower && !item.source),
      'selector rows contain the compact public catalog projection')
    const other = page._selectorMatches.find((item) => item.model !== 'TS-803C')
    assert.ok(other)
    page.selectSpeaker({ currentTarget: { dataset: { index: other.index } } })
    assert.equal(page.data.result.model, other.model)

    page.onPickerChange({ currentTarget: { dataset: { field: 'countIndex' } }, detail: { value: 1 } })
    assert.equal(page.data.counts[page.data.countIndex], 2)
    assert.equal(page.data.showSummationMode, true)
    const distributed = page.data.result.selectedSpl
    page.onPickerChange({ currentTarget: { dataset: { field: 'summationModeIndex' } }, detail: { value: 1 } })
    assert.equal(page.data.result.summationMode, 'coherent')
    assert.ok(page.data.result.selectedSpl > distributed)

    const numericCountIndexBeforeUiAdapter = page.data.countIndex
    page.onCountPickerChange({ detail: { value: 0 } })
    assert.equal(page.data.countIndex, -1, 'the picker placeholder maps to the unchanged empty numeric count index')
    assert.equal(page.data.result, null, 'the placeholder never indexes the count list')
    page.onCountPickerChange({ detail: { value: 1 } })
    assert.equal(page.data.countIndex, 0, 'UI picker index 1 maps to numeric countIndex 0')
    assert.equal(page.data.counts[page.data.countIndex], 1)
    assert.equal(page.data.result.speakerCount, 1)
    assert.equal(numericCountIndexBeforeUiAdapter, 1,
      'the existing numeric countIndex contract remains unchanged')
    assert.equal(page.onCountPickerChange({ detail: { value: -1 } }), false)
    assert.equal(page.onCountPickerChange({ detail: { value: page.data.countPickerOptions.length } }), false)

    for (const invalidDistance of ['not-a-distance', '0', '1001']) {
      page.onDistanceInput({ detail: { value: invalidDistance } })
      assert.equal(page.data.canReset, true)
      page.onDistanceBlur()
      assert.equal(page.data.result, null)
      assert.equal(page.data.distanceError.length > 0, true)
      assert.equal(page.data.canUseResultActions, false)
      assert.equal(page.getRecordPayload(), null)
    }
  })
}

function testResetPreservesRecordsAndHandlesStorageFailure() {
  withSession(({ page, platform, records }) => {
    const payload = page.getRecordPayload()
    const project = records.createProject('声压级重置保护')
    assert.ok(project)
    const savedRecord = records.addRecordToProject(payload, project.id)
    assert.ok(savedRecord)
    const favorite = records.toggleFavorite(payload)
    assert.ok(favorite?.favorite)
    const recordsBeforeReset = structuredClone(records.getRecords())
    const favoritesBeforeReset = structuredClone(records.getFavorites())
    assert.equal(recordsBeforeReset.length, 1, 'project records do not include independent favorites')
    assert.equal(favoritesBeforeReset.length, 1)
    page.onShow()
    assert.equal(page.data.currentFavorite, true)

    page.onDistanceInput({ detail: { value: '6' } })
    page.onDistanceBlur()
    page.openSpeakerSelector()
    page.onSelectorInput({ detail: { value: 'TS-' } })
    page.data.resultReportImagePath = '/tmp/old-spl-report.png'
    const previousResult = page.data.result
    platform.failedWrites.add(PREFERENCE_KEY)
    assert.equal(page.requestReset(), false, 'reset click reports a failed preference write')
    assert.equal(page.data.result, previousResult, 'failed preference persistence leaves current input/result intact')
    assert.match(page.data.resetError, /保存失败/)
    assert.equal(platform.toastLog.at(-1)?.title, '清空失败，请重试',
      'failed preference persistence reports the failure to the user')
    assert.deepEqual(records.getRecords(), recordsBeforeReset, 'failed reset preserves the full project record')
    assert.deepEqual(records.getFavorites(), favoritesBeforeReset, 'failed reset preserves the independent favorite')

    platform.failedWrites.delete(PREFERENCE_KEY)
    assert.equal(page.clearSplInputs(), true)
    assert.deepEqual(page.getPreferences(), EMPTY_PREFERENCES)
    assert.equal(page.data.selectedSpeaker, null)
    assert.equal(page.data.speakerIndex, -1)
    assert.equal(page.data.countIndex, -1)
    assert.equal(page.data.distanceText, '')
    assert.equal(page.data.result, null)
    assert.equal(page.getResultText(), '')
    assert.equal(page.getRecordPayload(), null, 'blank reset cannot be saved or dereference a missing speaker')
    assert.equal(page.getRecordLookupPayload(), null)
    assert.equal(page.data.summationModes[page.data.summationModeIndex].value, 'distributed')
    assert.equal(page.data.selectorVisible, true, 'selector stays mounted during its reset close transition')
    assert.equal(page.data.selectorClosing, true)
    platform.clock.tick(179)
    assert.equal(page.data.selectorVisible, true, 'selector remains mounted before the close transition ends')
    platform.clock.tick(1)
    assert.equal(page.data.selectorVisible, false, 'reset closes the selector at the transition boundary')
    assert.equal(page.data.selectorClosing, false)
    assert.equal(page.data.selectorKeyword, '')
    assert.equal(page.data.speakerKeyword, '')
    assert.equal(page.data.resultReportImagePath, '')
    assert.equal(page.data.currentFavorite, false, 'blank reset has no active favorite identity')
    assert.deepEqual(records.getRecords(), recordsBeforeReset, 'reset preserves the full saved project record')
    assert.deepEqual(records.getFavorites(), favoritesBeforeReset, 'reset preserves the full independent favorite')
    assert.deepEqual(platform.storage.get(PREFERENCE_KEY), EMPTY_PREFERENCES,
      'reset persists an explicit empty preference record')
  })

  withSession(({ page, platform }) => {
    page.onDistanceInput({ detail: { value: '7' } })
    page.onDistanceBlur()
    const writesBeforeReset = platform.writeLog.filter((entry) => entry.key === PREFERENCE_KEY).length
    assert.equal(page.requestReset(), true)
    assert.equal(platform.modalLog.length, 0, 'reset clears directly without a confirmation modal')
    assert.deepEqual(page.getPreferences(), EMPTY_PREFERENCES)
    assert.equal(page.requestReset(), false, 'a repeated reset tap is ignored after inputs are blank')
    assert.equal(platform.writeLog.filter((entry) => entry.key === PREFERENCE_KEY).length, writesBeforeReset + 1,
      'one accepted reset tap writes preferences once')
  })

  let persistedEmptyPreferences
  withSession(({ page, platform }) => {
    assert.equal(page.requestReset(), true)
    persistedEmptyPreferences = platform.storage.get(PREFERENCE_KEY)
  })

  withSession(({ page, platform }) => {
    assert.deepEqual(page.getPreferences(), EMPTY_PREFERENCES,
      'a persisted empty preference record reopens blank instead of restoring first-use defaults')
    assert.equal(page.data.selectedSpeaker, null)
    assert.equal(page.data.speakerIndex, -1)
    assert.equal(page.data.countIndex, -1)
    assert.equal(page.data.distanceText, '')
    assert.equal(page.data.result, null)
    assert.equal(platform.writeLog.some((entry) => entry.key === PREFERENCE_KEY), false,
      'reopening blank does not rewrite empty preferences')
    page.onCountPickerChange({ detail: { value: 1 } })
    assert.equal(page.data.countIndex, 0, 'empty count picker chooses the first real option through the UI handler')
    assert.equal(page.data.counts[page.data.countIndex], 1)
    assert.equal(page.data.result, null, 'selecting a count without a model remains invalid')
  }, { initialStorage: { [PREFERENCE_KEY]: persistedEmptyPreferences } })
}

function testProjectKeyboardEventsAndMetadataIdentity() {
  withSession(({ page, records, platform }) => {
    assert.equal(page.openProjectSheet(), true)
    assert.equal(page.data.projectLoadState, 'ready')
    assert.equal(page.beginNewProject(), true)
    page.onNewProjectNameInput({ ...event(page, 'newProjectName'), detail: { value: 'SPL 测试项目 A' } })
    assert.equal(page.createProjectFromForm(), true)
    const firstProjectId = page.data.projectTargetId
    assert.equal(page.data.projectStep, 'details')
    page.onProjectConfigNameInput({ ...event(page, 'projectConfigName'), detail: { value: '小厅主扩' } })
    page.onProjectConfigNoteInput({ ...event(page, 'projectConfigNote'), detail: { value: '第一项目私有备注' } })
    assert.equal(page.saveProjectConfiguration(), true)
    const firstSavedRecord = records.getRecords()[0]
    assert.equal(records.getProjectRecordView(firstSavedRecord, firstProjectId).title, '小厅主扩')
    assert.equal(records.getProjectRecordView(firstSavedRecord, firstProjectId).projectNote, '第一项目私有备注')

    assert.equal(page.continueAfterProjectSave(), true)
    assert.equal(page.beginNewProject(), true)
    page.onNewProjectNameInput({ ...event(page, 'newProjectName'), detail: { value: 'SPL 测试项目 B' } })
    assert.equal(page.createProjectFromForm(), true)
    const secondProjectId = page.data.projectTargetId
    page.onProjectConfigNameInput({ ...event(page, 'projectConfigName'), detail: { value: '小厅返送' } })
    page.onProjectConfigNoteInput({ ...event(page, 'projectConfigNote'), detail: { value: '第二项目私有备注' } })
    assert.equal(page.saveProjectConfiguration(), true)
    const recordsAfterBoth = records.getRecords()
    assert.equal(recordsAfterBoth.length, 1, 'same SPL parameter identity deduplicates across projects')
    assert.equal(recordsAfterBoth[0].id, firstSavedRecord.id)
    assert.deepEqual(new Set(recordsAfterBoth[0].projectIds), new Set([firstProjectId, secondProjectId]))
    assert.equal(records.getProjectRecordView(recordsAfterBoth[0], secondProjectId).title, '小厅返送')
    assert.equal(records.getProjectRecordView(recordsAfterBoth[0], secondProjectId).projectNote, '第二项目私有备注')

    assert.equal(records.deleteProject(firstProjectId), true)
    const afterDelete = records.getRecords()[0]
    assert.equal(afterDelete.projectIds.includes(firstProjectId), true,
      'recoverable project deletion preserves record associations')
    assert.equal(afterDelete.projectMetadata[firstProjectId].name, '小厅主扩',
      'recoverable project deletion preserves project metadata')
    assert.equal(records.getProjects().some((project) => project.id === firstProjectId), false)
    assert(records.getRecoveryEntries().some((entry) => entry.kind === 'project'
      && entry.targetId === firstProjectId), 'deleted project should remain recoverable')
    assert.equal(records.getProjectRecordView(afterDelete, secondProjectId).projectNote, '第二项目私有备注')

    assert.equal(page.continueAfterProjectSave(), true)
    const target = page.data.projectItems.find((item) => item.id === secondProjectId)
    assert.ok(target)
    assert.equal(page.chooseProject({ currentTarget: { dataset: { id: secondProjectId } } }), true)
    const staleEvent = event(page, 'projectConfigName', {
      currentTarget: { dataset: {
        projectField: 'projectConfigName',
        projectRevision: page._projectRevision - 1,
        projectEpisode: page._projectKeyboardEpisode,
      } },
    })
    assert.equal(page.onProjectInputFocus(staleEvent), false)
    const focus = event(page, 'projectConfigNote')
    assert.equal(page.onProjectInputFocus(focus), true)
    const keyboard = event(page, 'projectConfigNote', { detail: { height: 280 } })
    assert.equal(page.onProjectKeyboardHeightChange(keyboard), true)
    assert.equal(page.data.projectKeyboardActive, true)
    assert.equal(page.data.projectKeyboardPanelStyle, 'max-height:calc(391px - 10px);margin-bottom:280px;',
      'keyboard max-height subtracts the overlay safe area exactly once')
    const oldEpisode = event(page, 'projectConfigNote', {
      currentTarget: { dataset: {
        projectField: 'projectConfigNote',
        projectRevision: page._projectRevision,
        projectEpisode: page._projectKeyboardEpisode - 1,
      } },
      detail: { height: 320 },
    })
    assert.equal(page.onProjectKeyboardHeightChange(oldEpisode), false)
    assert.equal(page.data.projectKeyboardActive, true)
    const currentRevision = page._projectRevision
    const currentEpisode = page._projectKeyboardEpisode
    page.closeProjectSheet()
    assert.equal(page.onProjectKeyboardHeightChange(keyboard), false, 'keyboard event is ignored after sheet close')
    assert.ok(page._projectRevision > currentRevision || page._projectKeyboardEpisode > currentEpisode)
    assert.equal(platform.wx.hideKeyboard instanceof Function, true)
  })
}

function testProjectFocusDefersKeyboardLayout() {
  withSession(({ page, platform }) => {
    assert.equal(page.openProjectSheet(), true)
    page.setData({ projectStep: 'details' })
    const writesBefore = platform.writeLog.slice()
    const pageSetData = page.setData.bind(page)
    const setDataCalls = []
    page.setData = (changes, callback) => {
      setDataCalls.push(changes)
      return pageSetData(changes, callback)
    }

    const focusNote = event(page, 'projectConfigNote', { detail: { height: 280 }, timeStamp: 1000 })
    assert.equal(page.onProjectInputFocus(focusNote), true)
    assert.equal(page._projectKeyboardFocusId, 'projectConfigNote')
    assert.equal(page._projectKeyboardHeight, 280, 'focus retains the native height for resize fallback')
    assert.equal(setDataCalls.length, 0, 'focus does not synchronously reflow the native textarea container')
    assert.equal(page.data.projectKeyboardActive, false)
    assert.equal(page.data.projectKeyboardPanelStyle, '')

    const staleHeight = event(page, 'projectConfigNote', { detail: { height: 320 }, timeStamp: 999 })
    assert.equal(page.onProjectKeyboardHeightChange(staleHeight), false, 'a pre-focus height event is ignored')
    assert.equal(setDataCalls.length, 0)
    const currentHeight = event(page, 'projectConfigNote', { detail: { height: 280 }, timeStamp: 1001 })
    assert.equal(page.onProjectKeyboardHeightChange(currentHeight), true)
    assert.equal(page.data.projectKeyboardActive, true, 'keyboardheightchange applies the deferred layout')
    assert.equal(page.data.projectKeyboardPanelStyle, 'max-height:calc(391px - 10px);margin-bottom:280px;')

    const existingLayout = page.data.projectKeyboardPanelStyle
    const patchesBeforeSwitch = setDataCalls.length
    assert.equal(page.onProjectInputBlur(event(page, 'projectConfigNote', { timeStamp: 1002 })), true)
    const focusName = event(page, 'projectConfigName', { detail: { height: 300 }, timeStamp: 1003 })
    assert.equal(page.onProjectInputFocus(focusName), true, 'focus can move to the adjacent name field')
    assert.equal(page._projectKeyboardFocusId, 'projectConfigName')
    assert.equal(page._projectKeyboardHeight, 300)
    assert.equal(setDataCalls.length, patchesBeforeSwitch, 'switching fields does not reflow during focus')
    assert.equal(page.data.projectKeyboardPanelStyle, existingLayout, 'the prior layout remains until a keyboard/resize event')
    assert.equal(page.onProjectKeyboardHeightChange(
      event(page, 'projectConfigNote', { detail: { height: 320 }, timeStamp: 1004 })), false,
    'a delayed height event from the old field is ignored')
    assert.equal(page._projectKeyboardHeight, 300)
    assert.equal(page.onProjectKeyboardHeightChange(
      event(page, 'projectConfigName', { detail: { height: 300 }, timeStamp: 1005 })), true)

    page.onResize({ size: { windowHeight: 500 } })
    assert.equal(page.data.projectKeyboardActive, true, 'onResize updates layout using the recorded keyboard height')
    assert.equal(page.data.projectKeyboardPanelStyle, 'max-height:calc(371px - 10px);margin-bottom:129px;')
    assert.equal(page.data.projectSheetVisible, true)
    assert.equal(page.data.projectStep, 'details')
    assert.deepEqual(platform.writeLog, writesBefore, 'focus and layout events do not change project storage')

    page.onHide()
    assert.equal(page.data.projectSheetVisible, false, 'ordinary hide keeps the existing sheet cleanup behavior')
    const patchesAfterHide = setDataCalls.length
    assert.equal(page.onProjectKeyboardHeightChange(currentHeight), false, 'keyboard events after hide are ignored')
    assert.equal(setDataCalls.length, patchesAfterHide)
    page.onUnload()
    const patchesAfterUnload = setDataCalls.length
    assert.equal(page.onProjectInputFocus(focusName), false, 'focus events after unload are ignored')
    assert.equal(page.onProjectKeyboardHeightChange(currentHeight), false, 'height events after unload are ignored')
    assert.equal(setDataCalls.length, patchesAfterUnload)
    assert.deepEqual(platform.writeLog, writesBefore, 'hide/unload lifecycle does not change project storage')
  })
}

function testProjectKeyboardResizeLifecycle() {
  withSession(({ page, platform }) => {
    let windowHeight = 671
    let windowReads = 0
    platform.wx.getWindowInfo = () => {
      windowReads += 1
      return { windowWidth: 390, windowHeight }
    }
    const writesBefore = platform.writeLog.slice()
    const pageSetData = page.setData.bind(page)
    const setDataCalls = []
    page.setData = (changes, callback) => {
      setDataCalls.push(Object.keys(changes))
      return pageSetData(changes, callback)
    }

    page.onResize({ size: { windowHeight: 620 } })
    assert.equal(windowReads, 0, 'a resize without a project sheet does not read keyboard height')
    assert.deepEqual(setDataCalls, [], 'a resize without a project sheet does not update keyboard layout')
    assert.deepEqual(platform.writeLog, writesBefore, 'a resize does not write project records')

    assert.equal(page.openProjectSheet(), true)
    page.setData({ projectStep: 'details' })
    setDataCalls.length = 0
    const projectWritesBeforeResize = platform.writeLog.slice()
    let projectRecordReads = 0
    const getStorageSync = platform.wx.getStorageSync.bind(platform.wx)
    platform.wx.getStorageSync = (key) => {
      if (key === RECORDS_KEY || key === PROJECTS_KEY) projectRecordReads += 1
      return getStorageSync(key)
    }

    windowHeight = 700
    page.onResize({ size: { windowHeight } })
    assert.equal(page._projectKeyboardWindowHeight, 700)
    assert.equal(page._projectKeyboardBaselineHeight, 700,
      'a no-keyboard resize refreshes the project keyboard baseline')
    assert.deepEqual(setDataCalls, [], 'a no-keyboard resize updates internal baseline only')

    page._projectKeyboardFocusId = 'projectConfigNote'
    page._projectKeyboardHeight = 280
    page.onResize({ size: { windowHeight: 420 } })
    assert.equal(page.data.projectKeyboardActive, true)
    assert.equal(page.data.projectKeyboardPanelStyle, 'max-height:calc(420px - 10px);margin-bottom:0px;',
      'a keyboard resize uses the new viewport height')
    assert.equal(page.data.projectSheetVisible, true)
    assert.equal(page.data.projectStep, 'details')

    page.onResize({ size: { windowHeight: 430 } })
    assert.equal(page.data.projectKeyboardPanelStyle, 'max-height:calc(420px - 10px);margin-bottom:10px;',
      'consecutive resize events recalculate the remaining keyboard lift')
    assert.equal(projectRecordReads, 0, 'keyboard resizes do not read project records')
    assert.deepEqual(platform.writeLog, projectWritesBeforeResize,
      'keyboard resizes do not write project records')

    page.setData({ projectSheetVisible: false })
    setDataCalls.length = 0
    const readsBeforeHiddenResize = windowReads
    page.onResize({ size: { windowHeight: 450 } })
    assert.equal(windowReads, readsBeforeHiddenResize, 'a hidden project sheet skips keyboard height reads')
    assert.deepEqual(setDataCalls, [], 'a hidden project sheet skips keyboard layout updates')

    page.onHide()
    setDataCalls.length = 0
    const readsBeforeHiddenPageResize = windowReads
    page.onResize({ size: { windowHeight: 460 } })
    assert.equal(windowReads, readsBeforeHiddenPageResize, 'a hidden page skips keyboard height reads')
    assert.deepEqual(setDataCalls, [], 'a hidden page skips keyboard layout updates')
    assert.equal(projectRecordReads, 0, 'hidden-page resizes do not read project records')
    assert.deepEqual(platform.writeLog, projectWritesBeforeResize,
      'hidden resizes do not write project records')
  })

  withSession(({ page, platform }) => {
    assert.equal(page.openProjectSheet(), true)
    let windowReads = 0
    let projectRecordReads = 0
    const getWindowInfo = platform.wx.getWindowInfo.bind(platform.wx)
    const getStorageSync = platform.wx.getStorageSync.bind(platform.wx)
    platform.wx.getWindowInfo = () => {
      windowReads += 1
      return getWindowInfo()
    }
    platform.wx.getStorageSync = (key) => {
      if (key === RECORDS_KEY || key === PROJECTS_KEY) projectRecordReads += 1
      return getStorageSync(key)
    }
    page.onUnload()
    const dataAfterUnload = JSON.parse(JSON.stringify(page.data))
    const writesAfterUnload = platform.writeLog.slice()
    windowReads = 0
    projectRecordReads = 0
    let setDataCalls = 0
    const pageSetData = page.setData.bind(page)
    page.setData = (...args) => {
      setDataCalls += 1
      return pageSetData(...args)
    }
    page.onResize({ size: { windowHeight: 460 } })
    assert.equal(windowReads, 0, 'a resize after unload does not read keyboard height')
    assert.equal(projectRecordReads, 0, 'a resize after unload does not read project records')
    assert.equal(setDataCalls, 0, 'a resize after unload does not update page data')
    assert.deepEqual(page.data, dataAfterUnload)
    assert.deepEqual(platform.writeLog, writesAfterUnload,
      'a resize after unload does not write project records')
  })
}

function testProjectSaveFailureIsAtomic() {
  withSession(({ page, platform, records }) => {
    assert.equal(page.openProjectSheet(), true)
    assert.equal(page.beginNewProject(), true)
    page.onNewProjectNameInput({ ...event(page, 'newProjectName'), detail: { value: '存储失败项目' } })
    assert.equal(page.createProjectFromForm(), true)
    page.onProjectConfigNameInput({ ...event(page, 'projectConfigName'), detail: { value: '测试配置' } })
    platform.failedWrites.add(RECORDS_KEY)
    assert.equal(page.saveProjectConfiguration(), false)
    assert.equal(records.getRecords().length, 0)
    assert.match(page.data.projectSaveError, /保存失败/)
  })
}

function testReportLifecycleAndLateCallbacks() {
  withSession(({ page, platform }) => {
    page._deferSetDataCallbacks = true
    assert.equal(page.openSharePreview(), true)
    assert.equal(platform.canvasExports.length, 0)
    assert.equal(page.flushSetDataCallbacks(), 1, 'open callback is held until the simulated async setData completion')
    assert.equal(platform.canvasExports.length, 0)
    page.flushSetDataCallbacks()
    assert.equal(page.data.isGeneratingResultReport, true)
    assert.equal(page.generateResultReportImage(), false, 'duplicate generation is ignored')
    page._deferSetDataCallbacks = false
    page.flushSetDataCallbacks()
    assert.equal(platform.drawCallbacks.length, 1)
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 1)
    assert.equal(platform.canvasExports[0].width, 750)
    platform.rejectCanvasExport()
    assert.equal(page.data.isGeneratingResultReport, false)
    assert.equal(page.data.resultReportPreviewVisible, false)
    assert.equal(page.retryResultReport(), true)
    assert.equal(platform.drawCallbacks.length, 1)
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 1)
    platform.resolveCanvasExport(0, '/tmp/spl-report-success.png')
    assert.equal(page.data.resultReportImagePath, '/tmp/spl-report-success.png')
    assert.equal(page.data.resultReportPreviewVisible, true)
    assert.equal(page.data.isGeneratingResultReport, false)
    assert.equal(page.closeSharePreview(), true)
    assert.equal(page.data.shareSheetClosing, true)
    platform.clock.tick(319)
    assert.equal(page.data.shareSheetVisible, true, 'share sheet remains mounted during the first 319ms of slide-out')
    platform.clock.tick(1)
    assert.equal(page.data.shareSheetVisible, false, 'share sheet unmounts at the 320ms slide-out boundary')
    platform.accessibleFiles.add('/tmp/spl-report-success.png')
    assert.equal(page.openSharePreview(), true)
    assert.equal(page.data.resultReportPreviewVisible, true, 'verified cached image is reused after reopen')
    assert.equal(platform.canvasExports.length, 0)
    assert.ok(platform.fileAccessLog.includes('/tmp/spl-report-success.png'))
  }, { deferDrawCallbacks: true })

  withSession(({ page, platform }) => {
    platform.drawCallbacks.length = 0
    platform.canvasExports.length = 0
    assert.equal(page.openSharePreview(), true)
    assert.equal(platform.drawCallbacks.length, 1)
    page.closeSharePreview()
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 0, 'late draw callback after close cannot export')
    assert.equal(page.data.resultReportImagePath, '')
    platform.clock.tick(320)

    page.openSharePreview()
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 1)
    page.closeSharePreview()
    platform.resolveCanvasExport(0, '/tmp/stale-spl.png')
    assert.equal(page.data.resultReportImagePath, '', 'late export callback after close cannot expose stale image')
    assert.equal(page.data.resultReportPreviewVisible, false)
    platform.clock.tick(320)
  }, { deferDrawCallbacks: true })

  withSession(({ page, platform }) => {
    page._deferSetDataCallbacks = true
    assert.equal(page.openSharePreview(), true)
    assert.equal(page._pendingSetDataCallbacks.length, 1)
    assert.equal(page.closeSharePreview(), true)
    page.flushSetDataCallbacks()
    platform.clock.tick(320)
    page.flushSetDataCallbacks()
    platform.runNextDrawCallback()
    if (platform.canvasExports.length) platform.resolveCanvasExport(0, '/tmp/animated-stale.png')
    assert.equal(page.data.isGeneratingResultReport, false, 'stale open callback cannot strand generation after close animation')
    assert.equal(page.data.shareSheetVisible, false)

    page._deferSetDataCallbacks = false
    assert.equal(page.openSharePreview(), true, 'share preview can reopen after close animation completes')
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 1)
    platform.resolveCanvasExport(0, '/tmp/animated-reopen.png')
    assert.equal(page.data.resultReportImagePath, '/tmp/animated-reopen.png')
  }, { deferDrawCallbacks: true })

  withSession(({ page, platform }) => {
    assert.equal(page.openSharePreview(), true)
    page.onHide()
    assert.equal(page.data.shareSheetVisible, false)
    assert.equal(platform.drawCallbacks.length, 1)
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 0, 'late draw callback after onHide is ignored')

    page.onShow()
    assert.equal(page.openSharePreview(), true)
    platform.runNextDrawCallback()
    assert.equal(platform.canvasExports.length, 1)
    page.onUnload()
    platform.resolveCanvasExport(0, '/tmp/unloaded-spl.png')
    assert.equal(page.data.resultReportImagePath, '', 'late export callback after unload is ignored')
  }, { deferDrawCallbacks: true })

  withSession(({ page, platform }) => {
    let cacheRequest
    platform.wx.getFileSystemManager = () => ({ access(request) { cacheRequest = request } })
    const cachedImagePath = '/tmp/deferred-spl-cache.png'
    page.resultReportSignature = page.getResultReportSignature()
    page._resultReportImageTheme = require(path.join(root, 'pages/result-image-theme.js'))
      .getResultImageTheme(platform.wx)
    page.data.resultReportImagePath = cachedImagePath
    assert.equal(page.openSharePreview(), true)
    assert.equal(page.data.isCheckingResultReportCache, true)
    assert.equal(typeof cacheRequest?.success, 'function')
    assert.equal(page.closeSharePreview(), true)
    cacheRequest.success()
    assert.equal(page.data.resultReportPreviewVisible, false,
      'late cache success after close cannot reopen the preview')
    assert.equal(page.data.isCheckingResultReportCache, true,
      'late cache success cannot clear or replace the closing lifecycle state')
    platform.clock.tick(320)
    assert.equal(page.data.isCheckingResultReportCache, false)
    assert.equal(page.data.shareSheetVisible, false)
  })

}

function testSPLSharePreviewUsesScrollableImageContract() {
  withSession(({ page }) => {
    assert.equal(page.updateShareImageLayout, undefined,
      'SPL image preview no longer uses selector-query viewport measurement')
    assert.equal(page.onResultReportImageLoad, undefined,
      'SPL image load must not inject viewport-sized dimensions')
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, 'shareImageStyle'), false,
      'SPL preview must not keep an inline image-size override')
    assert.equal(Object.prototype.hasOwnProperty.call(page.data, 'shareImageFrameStyle'), false,
      'SPL preview must not keep a measured frame-size override')
  })
}

function testResultNotesAndOverlayGuards() {
  withSession(({ page, platform }) => {
    const tap = () => page.toggleResultNotes()
    const resultIdentity = page.data.result
    const recordPayload = page.getRecordPayload()
    const reportSignature = page.getResultReportSignature()
    const reportCache = {
      signature: reportSignature,
      imagePath: '/tmp/notes-protected-spl-report.png',
      canvasHeight: 1432,
      previewVisible: true,
    }
    page.resultReportSignature = reportCache.signature
    page.setData({
      resultReportImagePath: reportCache.imagePath,
      resultReportCanvasHeight: reportCache.canvasHeight,
      resultReportPreviewVisible: reportCache.previewVisible,
    })
    const preferences = page.getPreferences()
    const storedPreferences = platform.storage.get(PREFERENCE_KEY)
    const storedRecords = platform.storage.get(RECORDS_KEY)
    const preferenceWriteCount = platform.writeLog.filter((entry) => entry.key === PREFERENCE_KEY).length
    const vibrationStart = platform.vibrationLog.length

    assert.equal(page.data.notesExpanded, false)
    page.toggleResultActions()
    platform.clock.tick(2999)
    assert.equal(page.data.resultActionsVisible, true)
    platform.clock.tick(1)
    assert.equal(page.data.resultActionsVisible, false, 'the floating controls hide after three seconds')
    page.toggleResultActions()
    assert.equal(tap(), true)
    assert.equal(page.data.notesExpanded, true)
    assert.equal(page.data.resultActionsVisible, false, 'expanding notes dismisses the floating controls')
    assert.deepEqual(platform.vibrationLog.slice(vibrationStart), [{ type: 'light' }])
    assert.equal(tap(), true)
    assert.equal(page.data.notesExpanded, false)
    assert.equal(tap(), true)
    assert.equal(page.data.notesExpanded, true)
    assert.deepEqual(platform.vibrationLog.slice(vibrationStart), [
      { type: 'light' }, { type: 'light' }, { type: 'light' },
    ])
    assert.equal(page.data.result, resultIdentity, 'notes toggles do not recalculate or replace the result')
    assert.deepEqual(page.getRecordPayload(), recordPayload, 'notes toggles leave the record payload unchanged')
    assert.equal(page.getResultReportSignature(), reportSignature, 'notes toggles leave the export signature unchanged')
    assert.deepEqual(page.getPreferences(), preferences, 'notes toggles do not alter input preferences')
    assert.deepEqual(platform.storage.get(PREFERENCE_KEY), storedPreferences, 'notes toggles do not write preference state')
    assert.deepEqual(platform.storage.get(RECORDS_KEY), storedRecords, 'notes toggles do not alter saved records')
    assert.equal(platform.writeLog.filter((entry) => entry.key === PREFERENCE_KEY).length, preferenceWriteCount,
      'notes toggles do not call the preference writer')
    assert.deepEqual({
      signature: page.resultReportSignature,
      imagePath: page.data.resultReportImagePath,
      canvasHeight: page.data.resultReportCanvasHeight,
      previewVisible: page.data.resultReportPreviewVisible,
    }, reportCache, 'notes toggles preserve an existing report signature, image cache, height and preview state')

    for (const overlay of [
      'selectorVisible', 'shareSheetVisible', 'shareSheetClosing', 'projectSheetVisible', 'projectSheetClosing',
    ]) {
      page.setData({ [overlay]: true })
      const before = platform.vibrationLog.length
      assert.equal(tap(), false, `toggling notes is blocked while ${overlay} is active`)
      assert.equal(platform.vibrationLog.length, before, `blocked ${overlay} tap does not vibrate`)
      page.setData({ [overlay]: false })
    }

    page.onDistanceInput({ detail: { value: '5' } })
    assert.equal(page.data.isCalculationPending, true)
    const pendingVibrations = platform.vibrationLog.length
    assert.equal(tap(), false, 'notes cannot change during a pending recalculation')
    assert.equal(platform.vibrationLog.length, pendingVibrations)
    page.onDistanceBlur()
    assert.equal(page.data.result.distanceMeters, 5)
    assert.equal(page.data.notesExpanded, true, 'changing distance updates open notes in place')
    assert.equal(tap(), true)
    assert.equal(page.data.notesExpanded, false)

    page.onDistanceInput({ detail: { value: '0' } })
    page.onDistanceBlur()
    assert.equal(page.data.result, null)
    assert.equal(page.data.canUseResultActions, false)
    assert.equal(tap(), false, 'invalid results cannot expose stale notes')
    assert.equal(page.data.notesExpanded, false)

    page.onDistanceInput({ detail: { value: '6' } })
    page.onDistanceBlur()
    assert.equal(tap(), true)
    page._pageVisible = false
    const hiddenVibrations = platform.vibrationLog.length
    assert.equal(tap(), false, 'hidden pages cannot toggle notes')
    assert.equal(platform.vibrationLog.length, hiddenVibrations)
    page.onHide()
    assert.equal(page.data.notesExpanded, false, 'ordinary page hide collapses the notes')
    page.onShow()
    assert.equal(page.data.notesExpanded, false, 'showing the page does not expand the notes again')
    assert.equal(tap(), true)
    page.onUnload()
    const afterUnloadVibrations = platform.vibrationLog.length
    assert.equal(tap(), false, 'unloaded pages cannot toggle notes')
    assert.equal(platform.vibrationLog.length, afterUnloadVibrations)
  })

  withSession(({ page, platform }) => {
    page.toggleResultNotes()
    assert.equal(page.data.notesExpanded, true)
    assert.equal(page.requestReset(), true)
    assert.equal(platform.modalLog.length, 0, 'reset returns directly without a confirmation modal')
    assert.equal(page.data.notesExpanded, false, 'reset collapses the notes')
    assert.equal(page.data.result, null)
    page.onUnload()

    const reopened = createPage(loadPageDefinition())
    reopened.onLoad()
    reopened.onShow()
    assert.equal(reopened.data.notesExpanded, false, 'an explicit blank preference reopens with notes collapsed')
    assert.equal(reopened.data.result, null, 'opening notes does not restore or synthesize blank-result inputs')
    assert.deepEqual(reopened.getPreferences(), EMPTY_PREFERENCES)
    reopened.onUnload()
  })

  withSession(({ page }) => {
    page.toggleResultNotes()
    page.onHide()
    assert.equal(page.data.notesExpanded, false, 'ordinary hide collapses the notes')
    page.onShow()
    assert.equal(page.data.notesExpanded, false)
    page.toggleResultNotes()
    page.onUnload()

    const reopened = createPage(loadPageDefinition())
    reopened.onLoad()
    reopened.onShow()
    assert.equal(reopened.data.notesExpanded, false, 'a normal page re-entry begins with notes collapsed')
    assert.equal(reopened.data.result.distanceMeters, 4, 'expanded notes are not persisted with otherwise-default inputs')
    reopened.onUnload()
  })
}

function testDistanceCurveAndReferences() {
  withSession(({ page }) => {
    const result = page.data.result
    assert.equal(result.soundScene, '现场演出扩声')
    assert.equal(result.hasCustomPoint, false)
    assert.deepEqual(result.plotPoints.map(p => p.distanceMeters), [1, 2, 4, 8, 12, 16, 20])
    assert.deepEqual(result.plotPoints.map(p => p.spl), result.distanceRows.map(row => row.spl))
    assert.equal(result.plotPoints[0].spl, result.oneMeterSpl)
    assert.equal(result.plotPoints[0].x, 0)
    assert.equal(result.plotPoints[0].y, 0)
    assert.equal(result.plotPoints[6].x, 100)
    assert.equal(result.plotPoints[6].y, 100)
    assert.equal(result.plotPoints[2].isSelected, true)
    assert.ok(result.plotPoints.every(p => p.showTick && p.standard))

    page.onCountPickerChange({ detail: { value: 4 } })
    for (const [distance, showTick] of [[6.5, true], [4.01, false], [18.4, false]]) {
      page.onDistanceInput({ detail: { value: String(distance) } })
      page.onDistanceBlur()
      const { plotPoints, hasCustomPoint, selectedSpl } = page.data.result
      assert.equal(plotPoints.length, 8)
      assert.equal(hasCustomPoint, true)
      const current = plotPoints.find(p => p.isSelected)
      assert.equal(current.distanceMeters, distance)
      assert.equal(current.spl, selectedSpl)
      assert.equal(current.showTick, showTick)
      assert.equal(current.standard, false)
      approx(current.x, 100 * (distance - 1) / 19)
      approx(current.y, 100 * Math.log10(distance) / Math.log10(20))
      if (distance === 6.5) assert.equal(current.spl, 109.5)
    }
    page.onDistanceInput({ detail: { value: '1000' } })
    page.onDistanceBlur()
    const far = page.data.result
    assert.equal(far.hasCustomPoint, false)
    assert.equal(far.plotPoints.length, 7)
    assert.ok(far.plotPoints.every(p => p.standard && !p.isSelected))
    assert.equal(far.distanceRows.find(r => r.isSelected).spl, far.selectedSpl)
    assert.equal(far.soundScene, '会议发言或演讲')
  })
}


function testSPLHighCountAndDistanceRowsRemainUnchanged() {
  withSession(({ page }) => {
    const { calculateSpeakerSpl } = require(path.join(root, 'utils/spl.js'))
    const { speakers } = require(path.join(root, 'data/equipment.js'))
    const calculationSpeaker = speakers.find((item) => item.model === page.data.selectedSpeaker.model)
    assert(calculationSpeaker && !calculationSpeaker.calculationDisabled,
      'expected calculation input comes from the unchanged full speaker catalog')
    assert.equal(page.data.countPickerOptions[8], '16 只')
    page.onCountPickerChange({ detail: { value: 8 } })
    assert.equal(page.data.countIndex, 7, 'the legacy numeric count index remains the catalog index')
    assert.equal(page.data.counts[page.data.countIndex], 16,
      'the placeholder-aware UI handler accepts the actual 16-speaker option index')
    const expectedSixteen = calculateSpeakerSpl({
      speaker: calculationSpeaker,
      distanceMeters: 4,
      speakerCount: 16,
      summationMode: 'distributed',
    })
    assert.equal(page.data.result.speakerCount, 16)
    assert.equal(page.data.result.totalRatedPower, expectedSixteen.totalRatedPower)
    assert.equal(page.data.result.oneMeterSpl, expectedSixteen.oneMeterSpl)
    assert.equal(page.data.result.selectedSpl, expectedSixteen.selectedSpl)
    assert.deepEqual(page.data.result.distanceRows, expectedSixteen.distanceRows)
    const sixteenPayload = page.getRecordPayload()
    assert.equal(sixteenPayload.preferences.speakerCount, 16)
    assert.ok(sixteenPayload.resultText.includes('音箱：' + page.data.result.model + ' × 16 只'))

    page.onDistanceInput({ detail: { value: '1000' } })
    page.onDistanceBlur()
    assert.equal(page.data.distanceError, '')
    assert.equal(page.data.result.distanceMeters, 1000)
    assert.equal(page.data.result.distanceRows.find((row) => row.distanceMeters === 1000)?.isSelected, true)
    assert.equal(page.getRecordPayload().preferences.distanceText, '1000')
    assert.ok(page.getRecordPayload().resultText.includes('1000 m 理论声压级：'))

    page.onDistanceInput({ detail: { value: '7.3' } })
    page.onDistanceBlur()
    assert.equal(page.data.distanceError, '')
    assert.equal(page.data.result.distanceMeters, 7.3)
    assert.deepEqual(page.data.result.distanceRows.map((row) => row.distanceMeters), [1, 2, 4, 7.3, 8, 12, 16, 20])
    assert.equal(page.data.result.distanceRows.find((row) => row.distanceMeters === 7.3)?.isSelected, true)
    assert.equal(page.getRecordPayload().preferences.distanceText, '7.3')
    assert.ok(page.getRecordPayload().resultText.includes('7.3 m 理论声压级：'))
  })
}

const tests = [
  testInitialValuesAndPendingGate,
  testModelCountSummationAndInvalidInputs,
  testResetPreservesRecordsAndHandlesStorageFailure,
  testProjectKeyboardEventsAndMetadataIdentity,
  testProjectFocusDefersKeyboardLayout,
  testProjectKeyboardResizeLifecycle,
  testProjectSaveFailureIsAtomic,
  testReportLifecycleAndLateCallbacks,
  testSPLSharePreviewUsesScrollableImageContract,
  testResultNotesAndOverlayGuards,
  testDistanceCurveAndReferences,
  testSPLHighCountAndDistanceRowsRemainUnchanged,
]

const selectedNames = process.env.SPL_VM_CASES
  ? process.env.SPL_VM_CASES.split(',').map((name) => name.trim()).filter(Boolean)
  : null
const selectedTests = selectedNames
  ? tests.filter((test) => selectedNames.includes(test.name))
  : tests
assert.equal(selectedTests.length, selectedNames?.length || tests.length,
  `unknown or duplicate VM case name in ${selectedNames?.join(',') || ''}`)

for (const test of selectedTests) {
  test()
  process.stdout.write(`PASS ${test.name}\n`)
}

process.stdout.write(`SPL VM regression: ${selectedTests.length} scenarios passed\n`)
