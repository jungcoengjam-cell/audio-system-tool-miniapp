const { createCableProjectData, createCableProjectMethods } = require('./cable-project')
const resultActionMethods = require('../common/result-actions')
const {
  calculateConstantVoltageCable,
  calculateProfessionalSpeakerCable,
} = require('../../utils/cable')
const { findValueIndex, readPreferences, writePreferencesDetailed } = require('../../utils/preferences')
const { vibrate } = require('../../utils/haptics')
const nativeImagePreview = require('../native-image-preview')
const { isPageContextCurrent } = require('../../utils/report-image-actions')
const {
  cancelResultReportGeneration,
  createResultReportData,
  resetStaleResultReport,
} = require('../../utils/result-report-controller')
const {
  addRecordToProject,
  createProject,
  getProjectRecordView,
  getRecordById,
  getRecordByPayload,
  getWorkspaceSnapshot,
} = require('../../utils/records')
const {
  requestEditorLeave,
  saveEditorRecord: saveEditorRecordAction,
  syncPageFavorite,
  togglePageFavorite,
} = require('../../utils/result-record-actions')
const { attachResultEditor, captureEditorBaseline, createEditorNavigationMethods, finalizeResultEditor } = require('../../utils/result-record-context')
const { createCableReportMethods } = require('../common/report-modules').cable()
const measure = require('../common/result-card-placeholder')

const PREFERENCE_KEY = 'audioTool.cable.preferences'
const INPUT_CALCULATION_DELAY = 160
const DEFAULT_PREFERENCES = Object.freeze({
  mode: 'constant',
  environment: 'indoor',
  constantPowerText: '100',
  constantDistanceText: '100',
  professionalPowerText: '300',
  professionalDistanceText: '50',
})
const PREFERENCE_WRITE_ERROR = '本页偏好未能保存到本地；点此重试。'
const cableReportMethods = createCableReportMethods()

function buildCableChart(state, result) {
  if (!result.isWithinStandard) return null
  const constant = result.type === 'constant'
  // 只在公司表各档上限取样，截面积及室外加粗均沿用原选型函数。
  const limits = constant ? [100, 250, 500, 750, 1000] : [50, 300, 600, 800, 1500]
  const max = limits[limits.length - 1]
  const rows = limits.map(limit => constant
    ? calculateConstantVoltageCable({
      totalPowerW: state.constantPowerText,
      distanceMeters: limit,
      environment: state.environments[state.environmentIndex].value,
    })
    : calculateProfessionalSpeakerCable({ totalPowerW: limit / 1.5, distanceMeters: result.distanceMeters })
  ).filter(row => row.isWithinStandard)
  const top = rows[rows.length - 1].selectedArea
  const steps = rows.map(({ selectedArea }, index) => {
    const start = limits[index - 1] || 0
    const previous = index ? rows[index - 1].selectedArea : selectedArea
    return {
      limit: limits[index],
      left: start / max * 100,
      width: (limits[index] - start) / max * 100,
      height: selectedArea / top * 100,
      rise: (selectedArea - previous) / top * 100,
    }
  })
  const value = constant ? result.distanceMeters : Number(state.professionalPowerText) * 1.5
  const bracket = limits.find(limit => value <= limit)
  const x = value / max * 100
  const y = result.selectedArea / top * 100
  const marker = (constant ? value : result.designPowerW) + (constant ? ' m' : ' W')
  // 窄屏绘图区约 208px。左侧放不下读数时，避开文字下方可能经过的更高档位。
  const labelWidth = marker.length * 10 / 208 * 100
  const labelY = x >= labelWidth ? y : Math.max(...steps.filter(step => step.left <= labelWidth).map(step => step.height))
  // 优先保留当前值，隐藏与其或相邻刻度过近的文字。
  const ticks = []
  for (const area of [0, ...rows.map(row => row.selectedArea)]) {
    const position = area / top * 100
    const active = area === result.selectedArea
    if (!active && Math.abs(position - y) < 16) continue
    if (!ticks.length || position - ticks[ticks.length - 1].position >= 16) {
      ticks.push({ area, position, active })
    }
  }
  return {
    steps, ticks, x, y, bracket,
    axis: [0, ...limits.slice(1)].map(limit => ({ limit, position: limit / max * 100 })),
    marker, labelY, labelAtStart: x < labelWidth,
    truncated: rows.length < limits.length,
  }
}

function calculatePageResult(state) {
  const mode = state.modes[state.modeIndex].key
  const result = mode === 'constant'
    ? calculateConstantVoltageCable({
      totalPowerW: state.constantPowerText,
      distanceMeters: state.constantDistanceText,
      environment: state.environments[state.environmentIndex].value,
    })
    : calculateProfessionalSpeakerCable({
      totalPowerW: state.professionalPowerText,
      distanceMeters: state.professionalDistanceText,
    })

  if (result.error) return { result: null, chart: null, speakerSpec: null, inputError: result.error }
  const speaker = result.type === 'professional' && result.spec.match(/^(\S+) (\d+ 芯×\d+) (\S+)$/)
  return {
    result, chart: buildCableChart(state, result), inputError: '',
    speakerSpec: speaker ? { conductor: speaker[2], name: speaker[1] + speaker[3] } : null,
  }
}

function buildPreferences(state) {
  return {
    mode: state.modes[state.modeIndex].key,
    environment: state.environments[state.environmentIndex].value,
    constantPowerText: state.constantPowerText,
    constantDistanceText: state.constantDistanceText,
    professionalPowerText: state.professionalPowerText,
    professionalDistanceText: state.professionalDistanceText,
  }
}

function canResetPreferences(state) {
  return Boolean(state.inputPending || state.inputError
    || state.preferenceSaveError
    || JSON.stringify(buildPreferences(state)) !== JSON.stringify(DEFAULT_PREFERENCES))
}

function writeCablePreferences(page, preferences) {
  if (page._resetPreferenceRetryPending) return false
  const result = writePreferencesDetailed(PREFERENCE_KEY, preferences)
  const changes = {
    preferenceSaveError: result.ok ? '' : PREFERENCE_WRITE_ERROR,
    preferenceSaveErrorAction: result.ok ? '' : 'write',
  }
  changes.canReset = result.ok
    ? canResetPreferences({ ...page.data, ...changes })
    : true
  page.setData(changes)
  return result.ok
}

function serializePayload(payload) {
  try {
    return JSON.stringify(payload)
  } catch (error) {
    return ''
  }
}

function cancelProjectCloseTimer(page) {
  if (page._projectCloseTimer != null) clearTimeout(page._projectCloseTimer)
  page._projectCloseTimer = null
}
const cableProjectMethods = createCableProjectMethods({
  addRecordToProject,
  createProject,
  getProjectRecordView,
  getRecordById,
  getRecordByPayload,
  getWorkspaceSnapshot,
  vibrate,
  serializePayload,
  cancelProjectCloseTimer,
  wx: new Proxy({}, {
    get(_target, key) {
      const currentWx = wx
      const value = currentWx[key]
      return typeof value === 'function' ? value.bind(currentWx) : value
    },
  }),
  setTimeout: (...args) => setTimeout(...args),
  })

Page({
  ...resultActionMethods,
  ...createEditorNavigationMethods(requestEditorLeave, saveEditorRecordAction),
  data: {
    resultActionsVisible: false,
    modes: [
      { key: 'constant', label: '定压广播', subtitle: '100 V 广播喇叭线' },
      { key: 'professional', label: '专业音箱', subtitle: '定阻金银线' },
    ],
    modeIndex: 0,
    environments: [
      { value: 'indoor', label: '室内' },
      { value: 'outdoor', label: '室外' },
    ],
    environmentIndex: 0,
    constantPowerText: '100',
    constantDistanceText: '100',
    professionalPowerText: '300',
    professionalDistanceText: '50',
    result: null,
    chart: null,
    speakerSpec: null,
    detailsOpen: false,
    resultAreaStyle: '',
    currentFavorite: false,
    canReset: false,
    preferenceSaveError: '',
    preferenceSaveErrorAction: '',
    inputError: '',
    inputPending: false,
    calculationState: 'blank',
    canUseResultActions: false,
    ...createCableProjectData(),
    ...createResultReportData(),
    resultReportPreviewClosing: false,
    resultReportPreviewStyle: '',
    isCheckingResultReportCache: false,
  },

  onLoad(options = {}) {
    attachResultEditor(this, 'cable', options)
    this._pageVisible = false
    this._isUnloaded = false
    this._favoriteSyncedSinceLoad = false
    this._inputRevision = 0
    this._reportPreviewLayoutRevision = 0
    const preferences = readPreferences(PREFERENCE_KEY)
    const changes = {
      modeIndex: findValueIndex(this.data.modes, preferences.mode, (item) => item.key),
      environmentIndex: findValueIndex(
        this.data.environments,
        preferences.environment,
        (item) => item.value,
      ),
      constantPowerText: preferences.constantPowerText || '100',
      constantDistanceText: preferences.constantDistanceText || '100',
      professionalPowerText: preferences.professionalPowerText || '300',
      professionalDistanceText: preferences.professionalDistanceText || '50',
    }
    const calculated = calculatePageResult({ ...this.data, ...changes })
    const loadedState = { ...this.data, ...changes, ...calculated }
    this.setData({
      ...changes,
      ...calculated,
      calculationState: calculated.result ? 'ready' : calculated.inputError ? 'error' : 'blank',
      canUseResultActions: Boolean(calculated.result),
      inputPending: false,
      canReset: canResetPreferences(loadedState),
    }, () => {
      captureEditorBaseline(this)
      if (this._pageVisible && !this._favoriteSyncedSinceLoad) {
        syncPageFavorite(this)
        this._favoriteSyncedSinceLoad = true
      }
    })
  },

  onShow() {
    nativeImagePreview.onShow(this)
    this._pageVisible = true
    measure(this)
    if (this.data.resultReportPreviewVisible) this.updateResultReportPreviewLayout()
    if (this.data.result) {
      syncPageFavorite(this)
      this._favoriteSyncedSinceLoad = true
    }
  },

  onReady() { measure(this) },

  onResize() {
    measure(this)
    if (this.data.resultReportPreviewVisible) this.updateResultReportPreviewLayout()
  },

  onHide() {
    this.hideResultActions()
    const returningFromPreview = nativeImagePreview.onHide(this)
    this._pageVisible = false
    cancelProjectCloseTimer(this)
    if (this.data.projectDialogVisible) this.closeProjectDialog(true)
    this.flushInputCalculation()
    cancelResultReportGeneration(this)
    this._reportCacheCheckRevision = 0
    if (!returningFromPreview) this.setData(this.hideResultReportPreview())
  },

  onUnload() {
    clearTimeout(this._resultActionsTimer)
    this._pageVisible = false
    this._isUnloaded = true
    cancelProjectCloseTimer(this)
    this._inputRevision = (this._inputRevision || 0) + 1
    this._reportCacheCheckRevision = 0
    if (this.data.projectDialogVisible) this.closeProjectDialog(true)
    this.cancelInputCalculation()
    cancelResultReportGeneration(this)
    this.setData(this.hideResultReportPreview())
    finalizeResultEditor(this)
  },

  onModeTap(event) {
    const modeIndex = Number(event.currentTarget.dataset.index)
    if (modeIndex !== this.data.modeIndex) {
      vibrate('light')
      this.setData(this.invalidateResultReportPreview())
    }
    this.commitCalculatedState({ modeIndex })
  },

  toggleCableDetails() {
    this.hideResultActions()
    vibrate('light')
    this.setData({ detailsOpen: !this.data.detailsOpen }, () => measure(this))
  },

  onInput(event) {
    const field = event.currentTarget.dataset.field
    this._inputRevision = (this._inputRevision || 0) + 1
    const previewChanges = this.invalidateResultReportPreview()
    cancelResultReportGeneration(this)
    const changes = {
      [field]: event.detail.value,
      inputPending: true,
      calculationState: 'pending',
      canUseResultActions: false,
      ...previewChanges,
      isGeneratingResultReport: false,
    }
    this.setData({
      ...changes,
      canReset: canResetPreferences({ ...this.data, ...changes }),
    })
    this.scheduleInputCalculation()
  },

  onInputBlur() {
    this.flushInputCalculation()
  },

  onEnvironmentChange(event) {
    const environmentIndex = Number(event.detail.value)
    if (environmentIndex !== this.data.environmentIndex) {
      vibrate('light')
      this.setData(this.invalidateResultReportPreview())
    }
    this.commitCalculatedState({ environmentIndex })
  },

  calculate() {
    return this.commitCalculatedState()
  },

  commitCalculatedState(changes = {}, options = {}) {
    this.cancelInputCalculation()
    const revision = (this._inputRevision || 0) + 1
    this._inputRevision = revision
    const pageState = { ...this.data, ...changes }
    const calculated = calculatePageResult(pageState)
    const calculationState = calculated.result ? 'ready' : calculated.inputError ? 'error' : 'blank'
    const resultReportChanges = resetStaleResultReport(
      this,
      this.getRecordPayload(pageState, calculated.result),
    )
    if (Object.keys(resultReportChanges).length) {
      this._reportCacheCheckRevision = 0
      resultReportChanges.isCheckingResultReportCache = false
    }
    this.setData({
      ...changes,
      ...calculated,
      calculationState,
      canUseResultActions: Boolean(calculated.result),
      inputPending: false,
      canReset: canResetPreferences({ ...pageState, ...calculated, inputPending: false }),
      ...resultReportChanges,
    }, () => {
      if (revision !== this._inputRevision) return
      measure(this)
      if (!calculated.result) return
      if (!options.skipPreferenceWrite) writeCablePreferences(this, buildPreferences(pageState))
      if (this._pageVisible) syncPageFavorite(this)
    })
    return calculated.result
  },

  scheduleInputCalculation() {
    this.cancelInputCalculation()
    this.inputCalculationTimer = setTimeout(() => {
      this.inputCalculationTimer = null
      this.commitCalculatedState()
    }, INPUT_CALCULATION_DELAY)
  },

  cancelInputCalculation() {
    if (!this.inputCalculationTimer) return
    clearTimeout(this.inputCalculationTimer)
    this.inputCalculationTimer = null
  },

  flushInputCalculation() {
    if (!this.inputCalculationTimer) return
    this.cancelInputCalculation()
    this.commitCalculatedState()
  },

  getPreferences(state = this.data) {
    return buildPreferences(state)
  },

  getEditorPreferences(state = this.data) {
    return buildPreferences(state)
  },

  getRecordLookupPayload() {
    return this.data.result
      ? { module: 'cable', preferences: this.getPreferences() }
      : null
  },

  getResultText(state = this.data, result = state.result) {
    if (!result) return ''

    const isConstant = result.type === 'constant'
    return [
      isConstant ? '定压广播线材选型' : '专业音箱线材选型',
      '结果性质：公司标准推荐',
      `输入总功率：${isConstant ? state.constantPowerText : state.professionalPowerText} W`,
      `最远单程距离：${result.distanceMeters} m`,
      ...(isConstant ? [`敷设环境：${state.environments[state.environmentIndex].label}`] : []),
      `设计带载功率：${result.designPowerW} W`,
      `推荐线材：${result.spec}`,
      `状态：${result.status}`,
      result.description,
      ...(result.hasFormula ? [`公司公式校核下限：${result.formulaMinimumArea} mm²`] : []),
      ...result.warnings.map((warning) => `注意：${warning}`),
      '注：按公司线材标准作选型参考，实际施工仍需结合敷设方式、环境和当地规范复核。',
    ].join('\n')
  },

  getRecordPayload(state = this.data, result = state.result) {
    const resultText = this.getResultText(state, result)
    if (!resultText) return null

    const modeLabel = state.modes[state.modeIndex].label
    return {
      module: 'cable',
      title: `${modeLabel} · ${result.spec}`,
      summary: `${result.distanceMeters} m · 设计功率 ${result.designPowerW} W · ${result.status}`,
      preferences: this.getPreferences(state),
      resultText,
    }
  },

  ...cableReportMethods,

  resetInputs() {
    if (!this.data.canReset || this.data.projectSaving) return false
    const persisted = writePreferencesDetailed(PREFERENCE_KEY, DEFAULT_PREFERENCES)
    if (!persisted.ok) {
      this._resetPreferenceRetryPending = true
      this.setData({
        preferenceSaveError: PREFERENCE_WRITE_ERROR,
        preferenceSaveErrorAction: 'reset',
        canReset: true,
      })
      return false
    }
    this._resetPreferenceRetryPending = false
    this.setData({ preferenceSaveError: '', preferenceSaveErrorAction: '' })
    this.cancelInputCalculation()
    this._inputRevision = (this._inputRevision || 0) + 1
    cancelResultReportGeneration(this)
    this._reportCacheCheckRevision = 0
    if (this.data.projectDialogVisible) this.closeProjectDialog(true)
    else {
      this._projectDialogRevision = (this._projectDialogRevision || 0) + 1
      this._projectFocusEpisode = (this._projectFocusEpisode || 0) + 1
      this._projectFocusContext = null
      if (this.data.projectKeyboardOpen && typeof wx.hideKeyboard === 'function') wx.hideKeyboard()
    }
    this.setData({ ...this.invalidateResultReportPreview(), resultAreaStyle: '' })
    vibrate('light')
    return Boolean(this.commitCalculatedState({
      detailsOpen: false,
      modeIndex: findValueIndex(this.data.modes, DEFAULT_PREFERENCES.mode, (item) => item.key),
      environmentIndex: findValueIndex(this.data.environments, DEFAULT_PREFERENCES.environment, (item) => item.value),
      constantPowerText: DEFAULT_PREFERENCES.constantPowerText,
      constantDistanceText: DEFAULT_PREFERENCES.constantDistanceText,
      professionalPowerText: DEFAULT_PREFERENCES.professionalPowerText,
      professionalDistanceText: DEFAULT_PREFERENCES.professionalDistanceText,
    }, { skipPreferenceWrite: true }))
  },

  retryPreferenceWrite() {
    if (this.data.preferenceSaveErrorAction === 'reset') return this.resetInputs()
    return writeCablePreferences(this, this.getPreferences())
  },

  copyResult() {
    this.flushInputCalculation()
    const resultText = this.getResultText()
    if (!resultText || !this.data.result || this.data.inputError || this.data.inputPending) return
    const payloadSignature = serializePayload(this.getRecordPayload())
    const inputRevision = this._inputRevision || 0
    wx.setClipboardData({ data: resultText, success: () => {
      if (this._pageVisible && !this._isUnloaded
        && (this._inputRevision || 0) === inputRevision
        && serializePayload(this.getRecordPayload()) === payloadSignature
        && isPageContextCurrent(this)) vibrate('medium')
    } })
  },

  toggleCurrentFavorite() {
    this.flushInputCalculation()
    if (!this.data.result || this.data.inputError || this.data.inputPending) return
    togglePageFavorite(this)
  },
...cableProjectMethods,
})
