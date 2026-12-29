const {
  SYSTEM_LEVELS, GROUPS, NEW_GROUP_OPTION, ROOM_LIMITS, createScene, availableSpeakers, speakerSpec,
  normalizeGroupName,
} = require('./scene')
const { HEAT_COLORS, createField } = require('./field')
const { getResultImageTheme } = require('../../result-image-theme')
const { coveragePreferences, restoreScene, coverageRecord } = require('./record')
const { vibrate } = require('../../../utils/haptics')

const SYSTEM_LEVEL_PRESETS = SYSTEM_LEVELS.map((level) => {
  const powerRatio = 10 ** (level / 10)
  const percentage = 100 * powerRatio
  const percentageText = Number.isInteger(percentage) ? String(percentage) : percentage.toFixed(1)
  const levelText = `${level < 0 ? '−' : ''}${Math.abs(level)} dB`
  const approximate = !Number.isInteger(percentage)
  return {
    label: `${percentageText}% 额定功率（${levelText}）`,
    selectedLabel: `额定的 ${percentageText}%`,
    levelText,
    percentageText,
    approximate,
    powerRatio,
  }
})
const SYSTEM_LEVEL_OPTIONS = SYSTEM_LEVEL_PRESETS.map((preset) => preset.label)
function cloneScene(scene) {
  return JSON.parse(JSON.stringify(scene))
}

function normalizeInput(value) {
  const source = value && typeof value === 'object' ? value : {}
  return {
    model: typeof source.model === 'string' ? source.model : '',
    count: Number.isInteger(source.count) && source.count > 0 ? source.count : 0,
  }
}

function sameInput(first, second) {
  return first.model === second.model && first.count === second.count
}

function numberText(value, digits = 1) {
  if (value === null || value === undefined || value === '') return ''
  return Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : ''
}

function setSeatPosition(scene, x, y) {
  scene.seatX = Math.max(0, Math.min(scene.length, x))
  scene.seatY = Math.max(-scene.width / 2, Math.min(scene.width / 2, y))
}

function setSpeakerPosition(scene, speaker, x, y) {
  speaker.x = Math.max(0, Math.min(scene.length, x))
  speaker.y = Math.max(-scene.width / 2, Math.min(scene.width / 2, y))
}

function buildLossMetrics(selected, values) {
  if (!selected) return []
  return [
    { key: 'distance', label: `#${selected.id} 斜距`, value: `${values.distance || '—'} m` },
    { key: 'distanceLoss', label: '距离衰减', value: `${values.distanceLoss || '—'} dB` },
    { key: 'offAxisLoss', label: '偏轴衰减', value: `${values.offAxisLoss || '—'} dB` },
  ]
}

function formatBoundary(value) {
  return numberText(value).replace(/\.0$/, '')
}

function createImportedScene(input) {
  return createScene({ model: input.model, count: input.count || 1 })
}

function enrichSpeaker(speaker) {
  const specification = speaker.model ? speakerSpec(speaker.model) : null
  return {
    ...speaker,
    missing: hasMissingParameters(speaker),
    ratedPower: specification ? specification.ratedPower : speaker.ratedPower,
    sensitivityDb: specification ? specification.sensitivityDb : speaker.sensitivityDb,
  }
}

function hasMissingParameters(speaker) {
  return !Number.isFinite(speaker.axisSpl)
    || !Number.isFinite(speaker.horizontal)
    || !Number.isFinite(speaker.vertical)
}

function safeScene(scene) {
  const next = cloneScene(scene)
  next.speakers = Array.isArray(next.speakers) ? next.speakers.map(enrichSpeaker) : []
  if (!next.speakers.some((speaker) => speaker.id === next.selectedId)) {
    next.selectedId = next.speakers.length ? next.speakers[0].id : null
  }
  return next
}

function makeCatalogOptions(keyword) {
  const query = String(keyword || '').trim().toLowerCase()
  const options = []
  availableSpeakers.forEach((item) => {
    if (!query || item.model.toLowerCase().includes(query)) {
      options.push({ model: item.model })
    }
  })
  return options
}

Component({
  properties: {
    source: {
      type: Object,
      value: null,
      observer(next) {
        if (this._componentAttached) this.handleSourceChange(next)
      },
    },
    active: {
      type: Boolean,
      value: false,
      observer(active) {
        if (!this._componentAttached) return
        this._active = Boolean(active)
        if (!this._active) {
          this.dismissResultActions()
          this._canvasRevision += 1
          this._canvasQueryPending = false
          this.setData({ shareDisabled: true })
          const wasDragging = this._dragMode !== null
          this.cancelDragFrame()
          if (this._dragIdleTimer !== null) clearTimeout(this._dragIdleTimer)
          this._dragIdleTimer = null
          this.setMapControlsVisible(false)
          this._dragSpeakerId = null
          this._dragMode = null
          this._dragTurn = null
          if (wasDragging) this.syncView(false)
        } else if (this._componentReady && this._scene) {
          const resume = () => this.initCanvas()
          if (typeof wx.nextTick === 'function') wx.nextTick(resume)
          else setTimeout(resume, 0)
        }
      },
    },
    actionsVisible: {
      type: Boolean,
      value: false,
    },
  },
  data: {
    reportHeight: 0,
    theme: 'light',
    dark: false,
    speakers: [],
    selectedId: null,
    selectedSpeaker: null,
    scrollTarget: '',
    coverage: '0.0%',
    target: 80,
    midline: '无',
    maxSpl: '—',
    minSpl: '—',
    spreadDb: '—',
    lossMetrics: [],
    total: '—',
    status: '无声源',
    contributions: [],
    distance: '—',
    distanceLoss: '—',
    offAxisLoss: '—',
    seatX: '3.0',
    seatYText: '+0.0',
    front: 3,
    rear: 18,
    width: 12,
    length: 20,
    ear: 1.2,
    speakerSummaryRows: [],
    notesExpanded: false,
    settingsTab: 'speaker',
    groupOptions: [...GROUPS, NEW_GROUP_OPTION],
    groupIndex: 0,
    groupEnabled: false,
    catalogKeyword: '',
    catalogOptions: [],
    addingSpeaker: false,
    modelPickerOpen: false,
    speakerSpecNote: '',
    roomFields: [],
    systemLevelOptions: SYSTEM_LEVEL_OPTIONS,
    systemLevelIndex: 3,
    systemLevelText: SYSTEM_LEVEL_PRESETS[3].levelText,
    powerLabel: SYSTEM_LEVEL_PRESETS[3].selectedLabel,
    powerCaption: '各音箱按自身额定功率换算',
    powerExample: '',
    powerEstimate: '—',
    shareDisabled: true,
    coverageRestoreError: '',
    heatColors: HEAT_COLORS,
    legendMin: '<65',
    legendTarget: '80',
    legendMax: '≥107',
    validationError: '',
    roomValidationError: '',
    canvasError: '',
  },
  lifetimes: {
  attached() {
    this._componentAttached = true
    this._componentReady = false
    this._active = Boolean(this.data.active)
    this._pageUnloaded = false
    this._canvasQueryPending = false
    this._canvasRevision = 0
    this._dragFrameId = null
    this._dragIdleTimer = null
    this._mapControlsVisible = false
    this._mapControlsTimer = null
    this._dragOffsetX = 0
    this._dragOffsetY = 0
    this._dragSpeakerId = null
    this._dragMode = null
    this._dragTurn = null
    this._scene = null
    this._catalogKeyword = ''
    const initialTheme = getResultImageTheme()
    this._themeChangeHandler = ({ theme } = {}) => {
      const next = theme === 'dark' || theme === 'light' ? theme : getResultImageTheme()
      if (next === this.data.theme || this._pageUnloaded) return
      this.setData({ theme: next, dark: next === 'dark' }, () => this.renderField(false))
    }
    this._resizeHandler = () => { if (this._active) this.initCanvas() }
    if (typeof wx.onThemeChange === 'function') wx.onThemeChange(this._themeChangeHandler)
    if (typeof wx.onWindowResize === 'function') wx.onWindowResize(this._resizeHandler)
    this.setData({
      theme: initialTheme,
      dark: initialTheme === 'dark',
    })
    if (this.data.source) this.handleSourceChange(this.data.source)
  },

  ready() {
    this._componentReady = true
    if (this._active) this.initCanvas()
    this.triggerEvent('ready')
  },

  detached() {
    this._pageUnloaded = true
    this._componentAttached = false
    this._canvasRevision += 1
    this.cancelDragFrame()
    if (this._dragIdleTimer !== null) clearTimeout(this._dragIdleTimer)
    this._dragIdleTimer = null
    this.setMapControlsVisible(false)
    this._dragMode = null
    this._dragTurn = null
    if (typeof wx.offThemeChange === 'function' && this._themeChangeHandler) wx.offThemeChange(this._themeChangeHandler)
    if (typeof wx.offWindowResize === 'function' && this._resizeHandler) wx.offWindowResize(this._resizeHandler)
  },
  },
  methods: {
  handleSourceChange(value) {
    if (!value) return
    const nextInput = normalizeInput(value)
    if (!this._scene) {
      this._coverageInput = nextInput
      const hasSavedCoverage = Object.prototype.hasOwnProperty.call(value, 'coverage')
      const restoredScene = hasSavedCoverage ? restoreScene(value.coverage) : null
      const coverageRestoreError = hasSavedCoverage && !restoredScene
        ? '保存的声场布置无法恢复，已载入空白布置。声压估算保持不变。'
        : ''
      this._scene = safeScene(restoredScene || (hasSavedCoverage ? createScene() : createImportedScene(nextInput)))
      const initialize = this._active && this._componentReady ? () => this.initCanvas() : undefined
      this.setData({ coverageRestoreError, ...this.getViewData() }, initialize)
      return
    }
    if (sameInput(this._coverageInput, nextInput)) return
    this._coverageInput = nextInput
    if (!nextInput.model || !speakerSpec(nextInput.model)) {
      wx.showModal({
        title: '估算型号不可用',
        content: '请先在声压估算中选择库内型号。当前布置会保留。',
        showCancel: false,
      })
      return
    }
    wx.showModal({
      title: '估算型号或数量已变化',
      content: '重新带入会替换当前布置。取消将完整保留现有布置。',
      confirmText: '重新带入',
      cancelText: '保留布置',
      success: (result) => {
        if (result.confirm) this.applyNewScene(createImportedScene(nextInput))
      },
    })
  },

  retryCanvas() {
    this._canvasQueryPending = false
    this.initCanvas()
  },

  requestResultActions() {
    const scene = this._scene
    const initial = createScene()
    this.triggerEvent('actions', {
      canUse: !this.data.shareDisabled && !this._dragMode,
      canReset: scene.speakers.length > 0 || Object.keys(initial).some((key) => key !== 'speakers' && scene[key] !== initial[key]),
    })
  },

  dismissResultActions() {
    if (this.data.actionsVisible) this.triggerEvent('dismiss')
  },

  showPowerHelp() {
    this.dismissResultActions()
    wx.showModal({
      title: '什么是模拟输入功率？',
      content: '0 dB 以每只音箱的额定功率为基准。每降低 3 dB，模拟输入功率约减半。\n\n这里的 dB 仅用于声场模拟，不能直接对应调音台推子位置、数字电平表读数（dBFS）或功放实际输出功率。',
      showCancel: false,
      confirmText: '知道了',
    })
  },

  getCoveragePreferences() {
    return coveragePreferences(this._scene)
  },

  getCoverageRecord() {
    if (this.data.shareDisabled || this._dragMode) return null
    return coverageRecord(this._scene, this.data)
  },

  resetCoverage() {
    this.applyNewScene(createScene())
  },

  exportCoverageReport(parentPage, callbacks) {
    if (this._mapControlsVisible) {
      this.setMapControlsVisible(false)
      this._field.preview(this._scene, this.data.dark, null, false)
    }
    const report = require('./report')
    return report.exportCoverageReport(this, parentPage, callbacks)
  },

  initCanvas() {
    if (this._pageUnloaded || !this._active || !this._scene || this._canvasQueryPending || typeof wx.createSelectorQuery !== 'function') return
    const revision = ++this._canvasRevision
    this._canvasQueryPending = true
    if (!this.data.shareDisabled) this.setData({ shareDisabled: true })
    wx.createSelectorQuery().in(this)
      .select('#heatCanvas').fields({ node: true, size: true, rect: true })
      .select('#coverageCanvas').fields({ node: true, size: true, rect: true })
      .exec((results) => {
        if (revision !== this._canvasRevision || this._pageUnloaded) return
        this._canvasQueryPending = false
        const heatInfo = Array.isArray(results) ? results[0] : null
        const overlayInfo = Array.isArray(results) ? results[1] : null
        const width = Number(heatInfo && heatInfo.width)
        const height = Number(heatInfo && heatInfo.height)
        const overlayHeight = Number(overlayInfo && overlayInfo.height)
        if (!heatInfo || !heatInfo.node || !overlayInfo || !overlayInfo.node || width <= 0 || height <= 0 || overlayHeight <= height) {
          this.setData({ canvasError: '声场图暂时无法显示，请稍后重试。', shareDisabled: true })
          return
        }
        const windowInfo = typeof wx.getWindowInfo === 'function'
          ? wx.getWindowInfo()
          : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : {})
        const dpr = Number(windowInfo && windowInfo.pixelRatio) || 1
        this._canvasRect = { left: Number(overlayInfo.left) || 0, top: Number(overlayInfo.top) || 0 }
        this._heatCanvasNode = heatInfo.node
        this._canvasNode = overlayInfo.node
        if (!this._field || this._canvasWidth !== width || this._canvasHeight !== height || this._overlayHeight !== overlayHeight || this._canvasDpr !== dpr) {
          this._field = createField(heatInfo.node, width, height, dpr, overlayInfo.node)
          this._canvasWidth = width
          this._canvasHeight = height
          this._overlayHeight = overlayHeight
          this._canvasDpr = dpr
        }
        if (this.data.canvasError) this.setData({ canvasError: '' }, () => this.renderField(false))
        else this.renderField(false)
      })
  },

  getViewData(scrollTarget) {
    const scene = this._scene
    const speakers = scene.speakers.map((speaker) => ({
      id: speaker.id,
      model: speaker.model,
      group: speaker.group,
      on: speaker.on,
      x: numberText(speaker.x),
      y: numberText(speaker.y),
      missing: hasMissingParameters(speaker),
    }))
    const selected = scene.speakers.find((speaker) => speaker.id === scene.selectedId) || null
    const groupOptions = [...new Set([...GROUPS, ...speakers.map((speaker) => speaker.group), NEW_GROUP_OPTION])]
    const groupIndex = selected ? groupOptions.indexOf(selected.group) : 0
    const selectedMissing = selected && hasMissingParameters(selected)
    const systemLevelIndex = SYSTEM_LEVELS.indexOf(scene.systemLevelDb)
    const systemLevel = SYSTEM_LEVEL_PRESETS[systemLevelIndex]
    const powerRatio = systemLevel.powerRatio
    const roomFields = [
      { key: 'length', label: '长度', unit: 'm', value: numberText(scene.length) },
      { key: 'width', label: '宽度', unit: 'm', value: numberText(scene.width) },
      { key: 'front', label: '前排 x', unit: 'm', value: numberText(scene.front) },
      { key: 'rear', label: '后排 x', unit: 'm', value: numberText(scene.rear) },
      { key: 'ear', label: '耳高', unit: 'm', value: numberText(scene.ear) },
      { key: 'target', label: '观众区目标', unit: 'dB', value: numberText(scene.target) },
    ]
    const systemLevelText = systemLevel.levelText
    const powerEstimate = selected && Number.isFinite(selected.ratedPower)
      ? `${numberText(selected.ratedPower * powerRatio)} W`
      : '—'
    const powerCaption = `每只按${systemLevel.approximate ? '约 ' : ' '}${systemLevel.percentageText}% 额定功率模拟`
    const powerExample = !selected || !Number.isFinite(selected.ratedPower)
      ? '各音箱按自身额定功率换算'
      : selected.on === false
        ? `#${selected.id} 已关闭，仅启用的音箱参与模拟`
        : `#${selected.id} ${selected.model} · ${formatBoundary(selected.ratedPower)} W → ${formatBoundary(selected.ratedPower * powerRatio)} W`
    const speakerSummaryRows = selected ? [
      {
        key: 'reference',
        label: '1 m 参考 / 灵敏度',
        value: `${Number.isFinite(selected.axisSpl) ? numberText(selected.axisSpl) + ' dB' : '—'} / ${Number.isFinite(selected.sensitivityDb) ? numberText(selected.sensitivityDb) + ' dB' : '—'}`,
      },
      {
        key: 'coverage',
        label: '覆盖角 H×V',
        value: `${Number.isFinite(selected.horizontal) ? numberText(selected.horizontal, 0) + '°' : '缺项'} × ${Number.isFinite(selected.vertical) ? numberText(selected.vertical, 0) + '°' : '缺项'}`,
      },
      { key: 'position', label: '坐标 x/y · 高度', value: `${numberText(selected.x)}/${numberText(selected.y)} m · ${numberText(selected.height)} m` },
      { key: 'aim', label: '朝向 / 下倾', value: `${numberText(selected.yaw, 0)}° / ${numberText(selected.tilt, 0)}°` },
      { key: 'power', label: '额定 / 等效输入', value: `${Number.isFinite(selected.ratedPower) ? `${numberText(selected.ratedPower)} W` : '—'} / ${powerEstimate} · ${systemLevelText}` },
    ] : []
    if (this._roomInputError) {
      const field = roomFields.find((item) => item.key === this._roomInputError.field)
      if (field) field.value = this._roomInputError.value
    }
    const mirrorOverlap = this._mirrorOverlap
    const keepMirrorOverlap = mirrorOverlap
      && selected === mirrorOverlap.copy
      && mirrorOverlap.source.x === mirrorOverlap.copy.x
      && Math.abs(mirrorOverlap.source.y) < 0.05
      && Math.abs(mirrorOverlap.copy.y) < 0.05
    if (mirrorOverlap && !keepMirrorOverlap) this._mirrorOverlap = null
    return {
      speakers,
      selectedId: scene.selectedId,
      selectedSpeaker: selected ? { ...selected, missing: selectedMissing } : null,
      validationError: keepMirrorOverlap ? '原音箱位于中线，镜像位置重合，可从列表分别调整。' : '',
      scrollTarget: scrollTarget ?? (selected && selected.id !== this.data.selectedId ? `s${selected.id}` : ''),
      speakerSummaryRows,
      groupOptions,
      groupIndex,
      groupEnabled: selected ? scene.speakers.filter((speaker) => speaker.group === selected.group).every((speaker) => speaker.on) : false,
      speakerSpecNote: selected && selectedMissing
        ? (!Number.isFinite(selected.horizontal) || !Number.isFinite(selected.vertical)
          ? '此型号缺少覆盖角，暂不参与模拟，请更换型号。'
          : '此型号缺少声压参考参数，暂不参与模拟，请更换型号。')
        : '',
      lossMetrics: buildLossMetrics(selected, this.data),
      seatX: numberText(scene.seatX),
      seatYText: (scene.seatY >= 0 ? '+' : '') + numberText(scene.seatY),
      front: scene.front,
      rear: scene.rear,
      length: numberText(scene.length),
      width: numberText(scene.width),
      ear: numberText(scene.ear),
      target: numberText(scene.target),
      roomFields,
      systemLevelIndex,
      systemLevelText,
      powerLabel: systemLevel.selectedLabel,
      powerCaption,
      powerExample,
      powerEstimate,
      legendMin: `<${formatBoundary(scene.target - 15)}`,
      legendTarget: formatBoundary(scene.target),
      legendMax: `≥${formatBoundary(scene.target + 27)}`,
    }
  },

  syncView(render = true, scrollTarget) {
    this.dismissResultActions()
    this.setData(this.getViewData(scrollTarget), () => {
      if (render) this.renderField(false)
    })
    this.triggerEvent('scenechange', coveragePreferences(this._scene))
  },

  renderField(fast = false) {
    if (!this._field || !this._active || this._pageUnloaded) return
    const result = this._field.render(this._scene, this.data.dark, fast, this._mapControlsVisible,
      this._dragMode === 'move' ? 'move' : null)
    if (result) {
      this._metrics = result
      const speakers = this._scene.speakers
      const contributions = Array.isArray(result.contributions) ? result.contributions.map((item) => {
        const speaker = speakers.find((value) => value.id === item.id)
        return { id: item.id, group: speaker ? speaker.group : '音箱', level: item.level }
      }) : []
      const coverage = result.coverage || '0.0%'
      const midline = result.midline || '无'
      const maxSpl = result.maxSpl || '—'
      const minSpl = result.minSpl || '—'
      const spreadDb = result.spreadDb || '—'
      const dbText = (value) => value === '—' ? value : `${value} dB`
      const selected = speakers.find((speaker) => speaker.id === this._scene.selectedId) || null
      const canShare = this._active && !this._pageUnloaded && !this._canvasQueryPending && !this.data.canvasError
        && Boolean(this._heatCanvasNode && this._canvasNode) && !this._dragMode && result.total !== '—'
      this.setData({
        coverage,
        midline,
        maxSpl: dbText(maxSpl),
        minSpl: dbText(minSpl),
        spreadDb: dbText(spreadDb),
        lossMetrics: buildLossMetrics(selected, result),
        total: result.total || '—',
        status: result.status || '',
        contributions,
        distance: result.distance || '—',
        distanceLoss: result.distanceLoss || '—',
        offAxisLoss: result.offAxisLoss || '—',
        seatX: numberText(this._scene.seatX),
        seatYText: (this._scene.seatY >= 0 ? '+' : '') + numberText(this._scene.seatY),
        shareDisabled: !canShare,
      })
    }
  },

  cancelDragFrame() {
    if (this._dragFrameId !== null && this._canvasNode && typeof this._canvasNode.cancelAnimationFrame === 'function') {
      this._canvasNode.cancelAnimationFrame(this._dragFrameId)
    }
    this._dragFrameId = null
  },

  queueDragFrame() {
    if (this._dragFrameId !== null || !this._canvasNode || typeof this._canvasNode.requestAnimationFrame !== 'function') return
    this._dragFrameId = this._canvasNode.requestAnimationFrame(() => {
      this._dragFrameId = null
      if (!this._active || this._pageUnloaded || !this._dragMode) return
      if (this._field && typeof this._field.preview === 'function') {
        this._field.preview(this._scene, this.data.dark, this._dragMode, this._mapControlsVisible)
      }
      if (this._dragMode !== 'move') return
      const speakerIndex = this._scene.speakers.findIndex((speaker) => speaker.id === this._dragSpeakerId)
      const speaker = this._scene.speakers[speakerIndex]
      const viewSpeaker = this.data.speakers[speakerIndex]
      const x = numberText(speaker.x)
      const y = numberText(speaker.y)
      if (viewSpeaker.x === x && viewSpeaker.y === y) return
      const changes = {
        [`speakers[${speakerIndex}].x`]: x,
        [`speakers[${speakerIndex}].y`]: y,
      }
      if (this.data.notesExpanded) {
        const positionIndex = this.data.speakerSummaryRows.findIndex((row) => row.key === 'position')
        if (positionIndex >= 0) {
          changes[`speakerSummaryRows[${positionIndex}].value`] = `${x}/${y} m · ${numberText(speaker.height)} m`
        }
      }
      this.setData(changes)
    })
  },

  setMapControlsVisible(visible, autoHide = false) {
    if (this._mapControlsTimer !== null) clearTimeout(this._mapControlsTimer)
    this._mapControlsTimer = null
    this._mapControlsVisible = visible
    if (visible && autoHide) {
      this._mapControlsTimer = setTimeout(() => {
        this._mapControlsTimer = null
        if (!this._active || this._pageUnloaded || this._dragMode) return
        this._mapControlsVisible = false
        if (this._field) this._field.preview(this._scene, this.data.dark, null, false)
      }, 2500)
    }
  },

  queueDragIdlePreview() {
    if (this._dragIdleTimer !== null) clearTimeout(this._dragIdleTimer)
    this._dragIdleTimer = setTimeout(() => {
      this._dragIdleTimer = null
      if (!this._active || this._pageUnloaded || !this._dragMode) return
      this.renderField(true)
    }, 120)
  },

  selectSpeaker(event) {
    const id = Number(event.currentTarget.dataset.id)
    const selected = this._scene.speakers.find((speaker) => speaker.id === id)
    if (!selected) return
    this._scene.selectedId = id
    this._catalogKeyword = ''
    this.setData({
      addingSpeaker: false,
      modelPickerOpen: false,
      catalogKeyword: '',
      catalogOptions: [],
    })
    vibrate('light')
    this.setMapControlsVisible(true, true)
    this.syncView(true, '')
  },

  toggleSpeaker(event) {
    const id = Number(event.currentTarget.dataset.id)
    const speaker = this._scene.speakers.find((item) => item.id === id)
    if (!speaker) return
    speaker.on = Boolean(event.detail.value)
    vibrate('light')
    this.syncView()
  },

  beginAddSpeaker() {
    this._catalogKeyword = ''
    const options = makeCatalogOptions('')
    this.setData({ addingSpeaker: true, modelPickerOpen: true, catalogKeyword: '', catalogOptions: options, scrollTarget: '' })
  },

  cancelAddSpeaker() {
    this._catalogKeyword = ''
    this.setData({ addingSpeaker: false, modelPickerOpen: false, catalogKeyword: '', catalogOptions: [],
      scrollTarget: this._scene.selectedId ? `s${this._scene.selectedId}` : '' })
  },

  addSpeaker(model) {
    const specification = speakerSpec(model)
    if (!specification || !availableSpeakers.some((item) => item.model === model)) return
    const scene = this._scene
    const selected = scene.speakers.find((speaker) => speaker.id === scene.selectedId)
    const id = this.nextSpeakerId()
    const x = selected ? Math.min(scene.length - 0.5, selected.x + 1) : Math.min(scene.length - 0.5, 1)
    const y = selected
      ? Math.max(-scene.width / 2 + 0.5, Math.min(scene.width / 2 - 0.5, selected.y + (selected.y <= 0 ? 1 : -1)))
      : 0
    scene.speakers.push({
      id, model: specification.model, group: selected ? selected.group : '主扩', on: true,
      x, y, height: Math.max(2.2, scene.ear + 0.5), yaw: 0, tilt: 18,
      horizontal: specification.horizontal, vertical: specification.vertical, axisSpl: specification.axisSpl,
      ratedPower: specification.ratedPower, sensitivityDb: specification.sensitivityDb,
    })
    scene.selectedId = id
    this._catalogKeyword = ''
    this.setData({ addingSpeaker: false, modelPickerOpen: false, catalogKeyword: '', catalogOptions: [] })
    vibrate('medium')
    this.syncView()
  },

  nextSpeakerId() {
    return this._scene.speakers.reduce((max, speaker) => Math.max(max, speaker.id), 0) + 1
  },

  duplicateSpeaker() {
    const source = this._scene.speakers.find((speaker) => speaker.id === this._scene.selectedId)
    if (!source) return
    const copy = { ...source, id: this.nextSpeakerId() }
    const maxX = this._scene.length - 0.5
    copy.x = source.x + 1 <= maxX ? source.x + 1 : Math.max(0.5, source.x - 1)
    if (Math.abs(copy.x - source.x) < 0.1) copy.y = Math.max(-this._scene.width / 2 + 0.5, Math.min(this._scene.width / 2 - 0.5, source.y + 1))
    this._scene.speakers.push(copy)
    this._scene.selectedId = copy.id
    vibrate('medium')
    this.syncView()
  },

  mirrorSpeaker() {
    const source = this._scene.speakers.find((speaker) => speaker.id === this._scene.selectedId)
    if (!source) return
    const copy = { ...source, id: this.nextSpeakerId(), y: -source.y, yaw: -source.yaw }
    const centerOverlap = Math.abs(source.y) < 0.05
    this._scene.speakers.push(copy)
    this._scene.selectedId = copy.id
    this._mirrorOverlap = centerOverlap ? { source, copy } : null
    vibrate('medium')
    this.syncView()
  },

  removeSpeaker() {
    const id = this._scene.selectedId
    if (!id) return
    const remove = () => {
      this._scene.speakers = this._scene.speakers.filter((speaker) => speaker.id !== id)
      this._scene.selectedId = this._scene.speakers.length ? this._scene.speakers[0].id : null
      vibrate('medium')
      this.syncView()
    }
    if (typeof wx.showModal !== 'function') {
      remove()
      return
    }
    wx.showModal({
      title: '删除音箱',
      content: '删除这只音箱？',
      success: (result) => { if (result.confirm) remove() },
    })
  },

  toggleGroup() {
    const selected = this._scene.speakers.find((speaker) => speaker.id === this._scene.selectedId)
    if (!selected) return
    const members = this._scene.speakers.filter((speaker) => speaker.group === selected.group)
    const next = !members.every((speaker) => speaker.on)
    members.forEach((speaker) => { speaker.on = next })
    vibrate('light')
    this.syncView()
  },

  onGroupChange(event) {
    const group = this.data.groupOptions[Number(event.detail.value)]
    const speaker = this._scene.speakers.find((item) => item.id === this._scene.selectedId)
    if (!speaker || !group) return
    const applyGroup = (name) => {
      if (speaker.group === name) return
      speaker.group = name
      vibrate('light')
      this.syncView()
    }
    if (group === NEW_GROUP_OPTION) {
      this.setData({ groupIndex: this.data.groupOptions.indexOf(speaker.group) })
      wx.showModal({
        title: '新建分组',
        editable: true,
        placeholderText: '例如 二层延时（最多12个字符）',
        confirmText: '创建',
        success: (result) => {
          if (!result.confirm) return
          const validation = normalizeGroupName(result.content)
          if (validation.error) {
            wx.showToast({ title: validation.error, icon: 'none' })
            return
          }
          applyGroup(validation.name)
        },
      })
      return
    }
    applyGroup(group)
  },

  onCatalogKeywordInput(event) {
    this._catalogKeyword = String(event.detail.value || '')
    this.setData({
      catalogKeyword: this._catalogKeyword,
      catalogOptions: makeCatalogOptions(this._catalogKeyword),
    })
  },

  onCatalogChange(event) {
    const option = this.data.catalogOptions.find((item) => item.model === event.currentTarget.dataset.model)
    if (!option) return
    if (this.data.addingSpeaker) {
      this.addSpeaker(option.model)
      return
    }
    const speaker = this._scene.speakers.find((item) => item.id === this._scene.selectedId)
    const specification = speakerSpec(option.model)
    if (!speaker || !specification) return
    Object.assign(speaker, {
      model: specification.model,
      axisSpl: specification.axisSpl,
      horizontal: specification.horizontal,
      vertical: specification.vertical,
      ratedPower: specification.ratedPower,
      sensitivityDb: specification.sensitivityDb,
    })
    this._catalogKeyword = ''
    vibrate('light')
    this.setData({ catalogKeyword: '', catalogOptions: [], addingSpeaker: false, modelPickerOpen: false })
    this.syncView(true, this._scene.selectedId ? `s${this._scene.selectedId}` : '')
  },

  onRoomFieldBlur(event) {
    const field = event.currentTarget.dataset.field
    const raw = String(event.detail.value === undefined || event.detail.value === null ? '' : event.detail.value).trim()
    const value = Number(raw)
    const committedValue = Number.isFinite(value) ? Number(value.toFixed(1)) : NaN
    const range = ROOM_LIMITS[field]
    if (!range || !raw || !Number.isFinite(committedValue) || committedValue < range[0] || committedValue > range[1]
      || (field === 'ear' && this._scene.speakers.some((speaker) => speaker.height <= committedValue))) {
      this._roomInputError = { field, value: raw }
      const tooHigh = field === 'ear' && Number.isFinite(value)
        && this._scene.speakers.some((speaker) => speaker.height <= committedValue)
      const message = field === 'length' && range
        ? `场地长度须在 ${range[0]} 至 ${range[1]} 米之间。`
        : field === 'target' && range ? `目标声压须在 ${range[0]}～${range[1]} dB 之间。`
          : tooHigh ? '耳高必须低于所有音箱中心高度。' : '场地参数超出可用范围。'
      this.setData({ roomValidationError: message,
        ...this.getViewData() })
      return
    }
    const candidate = { ...this._scene, [field]: committedValue }
    if (field === 'length') {
      candidate.front = Math.min(candidate.front, committedValue - 0.5)
      candidate.rear = Math.max(Number((candidate.front + 0.1).toFixed(1)), Math.min(candidate.rear, committedValue))
    } else if (!(candidate.length > candidate.front && candidate.rear > candidate.front
      && candidate.rear <= candidate.length)) {
      this._roomInputError = { field, value: raw }
      this.setData({ roomValidationError: '请确保前排在后排之前，且前后排位于场地内。',
        ...this.getViewData() })
      return
    }
    this._roomInputError = null
    Object.assign(this._scene, candidate)
    setSeatPosition(this._scene, this._scene.seatX, this._scene.seatY)
    this._scene.speakers.forEach((speaker) => setSpeakerPosition(this._scene, speaker, speaker.x, speaker.y))
    this.setData({ roomValidationError: '' })
    this.syncView()
  },

  onSystemLevelChange(event) {
    const index = Number(event.detail.value)
    const level = SYSTEM_LEVELS[index]
    if (!Number.isInteger(index) || level === undefined || level === this._scene.systemLevelDb) return
    this._scene.systemLevelDb = level
    vibrate('light')
    this.syncView()
  },

  toggleResultNotes() {
    this.dismissResultActions()
    this.setData({ notesExpanded: !this.data.notesExpanded })
  },

  switchSettingsTab(event) {
    const settingsTab = event.currentTarget.dataset.tab
    if ((settingsTab !== 'speaker' && settingsTab !== 'venue') || settingsTab === this.data.settingsTab) return
    this.setData({ settingsTab, scrollTarget: settingsTab === 'speaker' && this._scene.selectedId ? `s${this._scene.selectedId}` : '' })
    vibrate('light')
  },

  toggleCatalogPicker() {
    if (this.data.addingSpeaker) return
    const modelPickerOpen = !this.data.modelPickerOpen
    if (modelPickerOpen) {
      this._catalogKeyword = ''
      const options = makeCatalogOptions('')
      this.setData({ modelPickerOpen, catalogKeyword: '', catalogOptions: options, scrollTarget: '' })
      return
    }
    this.cancelAddSpeaker()
  },

  applyNewScene(scene) {
    this.setMapControlsVisible(false)
    this._mirrorOverlap = null
    this._scene = safeScene(scene)
    this._roomInputError = null
    this._catalogKeyword = ''
    this.setData({ roomValidationError: '', coverageRestoreError: '', catalogKeyword: '', catalogOptions: [], addingSpeaker: false, modelPickerOpen: false })
    vibrate('medium')
    this.syncView(true, this._scene.selectedId ? `s${this._scene.selectedId}` : '')
  },

  canvasPoint(event) {
    const touch = event.touches && event.touches[0]
      ? event.touches[0]
      : (event.changedTouches && event.changedTouches[0])
    if (!touch) return null
    if (Number.isFinite(touch.x) && Number.isFinite(touch.y)) return { x: touch.x, y: touch.y }
    const left = this._canvasRect ? this._canvasRect.left : 0
    const top = this._canvasRect ? this._canvasRect.top : 0
    const clientX = Number.isFinite(touch.clientX) ? touch.clientX : touch.pageX
    const clientY = Number.isFinite(touch.clientY) ? touch.clientY : touch.pageY
    return { x: clientX - left, y: clientY - top }
  },

  onCanvasTouchStart(event) {
    if (!this._field) return
    const point = this.canvasPoint(event)
    if (!point) return
    const hit = this._field.hit(point.x, point.y)
    if (!hit) return
    this.dismissResultActions()
    if (hit.mode === 'seat') {
      this._dragMode = 'seat'
      this._dragSpeakerId = null
      this._dragOffsetX = this._scene.seatX - hit.x
      this._dragOffsetY = this._scene.seatY - hit.y
      this._dragTurn = null
      this.setMapControlsVisible(false)
      this.queueDragFrame()
      return
    }
    if (hit.mode === 'yaw' || hit.mode === 'tilt' || hit.mode === 'height') {
      const speaker = this._scene.speakers.find((item) => item.id === hit.id)
      if (!speaker || typeof hit.turn !== 'function') return
      this._dragMode = hit.mode
      this._dragSpeakerId = hit.id
      this._dragTurn = hit.turn
      this.selectSpeakerForDrag(speaker)
      if (hit.mode === 'yaw' || this._mapControlsVisible) this.setMapControlsVisible(true)
      this.queueDragFrame()
      return
    }
    if (Number.isInteger(hit.id)) {
      const speaker = this._scene.speakers.find((item) => item.id === hit.id)
      if (!speaker) return
      const position = this._field.position(point.x, point.y, true)
      this._dragMode = 'move'
      this._dragSpeakerId = hit.id
      this._dragOffsetX = speaker.x - position.x
      this._dragOffsetY = speaker.y - position.y
      this._dragTurn = null
      this.selectSpeakerForDrag(speaker)
      this.setMapControlsVisible(true)
      this.queueDragFrame()
      return
    }
    if (!Number.isFinite(hit.x) || !Number.isFinite(hit.y)) return
    this._dragMode = 'seat'
    this._dragSpeakerId = null
    this._dragOffsetX = 0
    this._dragOffsetY = 0
    setSeatPosition(this._scene, hit.x, hit.y)
    this.setMapControlsVisible(false)
    this.queueDragFrame()
  },

  selectSpeakerForDrag(speaker) {
    const selectionChanged = this._scene.selectedId !== speaker.id
    if (!selectionChanged && !this._catalogKeyword && !this.data.addingSpeaker && !this.data.modelPickerOpen) return
    this._scene.selectedId = speaker.id
    this._catalogKeyword = ''
    this.setData({
      ...this.getViewData(`s${speaker.id}`),
      catalogKeyword: '',
      catalogOptions: [],
      addingSpeaker: false,
      modelPickerOpen: false,
    })
  },

  onCanvasTouchMove(event) {
    if (!this._field || !this._dragMode) return
    const point = this.canvasPoint(event)
    if (!point) return
    if (this._dragMode === 'yaw' || this._dragMode === 'tilt' || this._dragMode === 'height') {
      const speaker = this._scene.speakers.find((item) => item.id === this._dragSpeakerId)
      if (!speaker) return
      const angle = this._dragTurn(point.x, point.y)
      if (!Number.isFinite(angle)) return
      speaker[this._dragMode] = angle
    } else {
      const position = this._field.position(point.x, point.y, this._dragMode === 'move')
      if (!position) return
      if (this._dragMode === 'move') {
        const speaker = this._scene.speakers.find((item) => item.id === this._dragSpeakerId)
        if (!speaker) return
        setSpeakerPosition(this._scene, speaker, position.x + this._dragOffsetX, position.y + this._dragOffsetY)
      } else if (this._dragMode === 'seat') {
        setSeatPosition(this._scene, position.x + this._dragOffsetX, position.y + this._dragOffsetY)
      }
    }
    this.queueDragFrame()
    if (this._dragMode === 'move' || this._dragMode === 'yaw') this.queueDragIdlePreview()
  },

  onCanvasTouchEnd() {
    this.finishCanvasDrag(true)
  },

  onCanvasTouchCancel() {
    this.finishCanvasDrag(false)
  },

  finishCanvasDrag(feedback) {
    if (!this._dragMode) return
    const mode = this._dragMode
    this.cancelDragFrame()
    if (this._dragIdleTimer !== null) clearTimeout(this._dragIdleTimer)
    this._dragIdleTimer = null
    this._dragSpeakerId = null
    this._dragMode = null
    this._dragTurn = null
    if (feedback) vibrate('light')
    if (mode === 'seat') {
      if (this.data.scrollTarget) this.setData({ scrollTarget: '' })
    } else {
      this.setData(this.getViewData())
    }
    this.triggerEvent('scenechange', coveragePreferences(this._scene))
    this.renderField(false)
    if (mode === 'move' || mode === 'yaw' || this._mapControlsVisible) {
      this.setMapControlsVisible(true, true)
    }
  },
  },
})
