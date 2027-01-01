const { drawAndExportReport } = require('../../utils/report-canvas')
const { getExportDimensions } = require('../../utils/report-drawing')
const { vibrate } = require('../../utils/haptics')
const { buildReportPdfFile } = require('./report-pdf-export')
const {
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_PIXELS,
  MAX_JPEG_BYTES,
  MAX_PAGES,
  makeReportPdfFileName,
} = require('./report-pdf')
const {
  REPORT_WIDTH,
  buildReportPayload,
  getProjectReportSections,
  getReportSourceFingerprint,
  loadProjectReportSource,
  summarizeSelection,
} = require('./report-model')
const { drawReportPage } = require('./report-renderer')
const {
  REPORT_SEGMENT_HEIGHT,
  buildLightingOverviewSnapshot,
  buildReportImageTasks,
  splitTaskIntoSegments,
} = require('./report-snapshot-adapter')
const { CANCEL } = require('../../utils/report-page-lifecycle')
const BRIDGE_RETURN_SETTLE_MS = 500
const CANVAS_ID = 'projectReportExportCanvas'
const PDF_CANVAS_ID = 'projectReportPdfCanvas'
function emptyReportPageState() {
  return {
    reportPages: [], currentPagePath: '', currentPageIndex: 0, currentPageNumber: 1, pageCount: 0,
    reportChapters: [], directoryOpen: false, previewAnchor: '', pdfLimitText: '',
  }
}
function errorsForItems(items, message) {
  return Object.fromEntries(items.map((item) => [item.id, message]))
}

function reportPageEstimate(body, attachments, tools, pending) {
  const prefix = pending ? '至少' : ''
  return `正文 ${body} 页 · 附件 ${attachments} 页 · 工具图${prefix} ${tools} 页。预计${prefix} ${body + attachments + tools} 页。`
    + (pending ? '工具图分页待测量。' : '')
    + `导出时还需检查 JPEG 总大小（上限 ${MAX_JPEG_BYTES / 1048576} MiB）。`
}

function prepareReportImagePlan(items, projectName, measureContext, lightingPlan) {
  const errors = {}
  const tasksById = {}
  const lightingDiagramsById = {}
  const lightingOverviewSnapshotsById = {}
  const bridges = { audioWiring: [] }
  items.forEach((item) => {
    let result
    try { result = buildReportImageTasks(item, projectName, measureContext, lightingPlan) } catch (error) {
      errors[item.id] = error?.message || '此项原生图片排版失败。'
      return
    }
    if (!result?.ok) errors[item.id] = result?.error || '此项无法生成原生工具图片。'
    else if (result.bridge === 'audioWiring') bridges.audioWiring.push(item)
    else if (result.inline || result.bridge) errors[item.id] = '此项没有匹配的原生图片处理方式。'
    else if (item.type === 'lighting') {
      if (result.overviewSnapshot) lightingOverviewSnapshotsById[item.id] = result.overviewSnapshot
      if (!Array.isArray(result.tasks)) errors[item.id] = '灯位图任务格式异常。'
      else lightingDiagramsById[item.id] = result.tasks
    } else if (!Array.isArray(result.tasks) || !result.tasks.length) {
      errors[item.id] = '此项没有生成完整工具图片。'
    } else tasksById[item.id] = result.tasks
  })
  return { errors, tasksById, lightingDiagramsById, lightingOverviewSnapshotsById, bridges }
}

function asSelectionSections(sections, selectedIds = [], extraErrors = {}) {
  const selected = new Set(selectedIds)
  const errors = extraErrors || {}
  return sections.map(({ key, title, items }) => {
    const rows = items.map((item) => ({
      id: item.id,
      type: item.type,
      title: item.title,
      subtitle: item.subtitle,
      checked: selected.has(item.id),
      imageError: errors[item.id] || '',
    }))
    return {
      key, title,
      items: rows,
      selectedCount: rows.filter((item) => item.checked).length,
      totalCount: rows.length,
    }
  })
}

function reportAttachments(sections, selectedIds, snapshot, previous = {}) {
  const selected = new Set(selectedIds)
  const items = sections.flatMap((section) => section.items)
  const hasLightingContent = items.some((item) => item.type === 'lighting')
  const canIncludeDmxDetails = items.some((item) => item.type === 'lighting' && selected.has(item.id))
  const attachmentOptions = []
  const state = {
    hasLightingContent, canIncludeDmxDetails, attachmentOptions,
    includeDmxDetails: false, includeLightingDetails: false,
  }
  function add(key, title, enabled, subtitle) {
    state[key] = enabled && !!previous[key]
    attachmentOptions.push({ key, title, enabled, subtitle, checked: state[key] })
  }
  if (hasLightingContent) {
    if (snapshot?.detailCount) add('includeLightingDetails', '灯位局部图', canIncludeDmxDetails,
      `${snapshot.unlabeledPointCount} 个点位需要查看局部图 · 可附 ${snapshot.detailCount} 张${canIncludeDmxDetails ? '' : ' · 选择灯位后可用'}`)
    add('includeDmxDetails', '逐灯 DMX 地址表', canIncludeDmxDetails,
      canIncludeDmxDetails ? '各灯具的编址与地址范围' : '选择灯位后可用')
  }
  return state
}

Page({
  data: {
    projectName: '',
    selectionSections: [],
    selectedItemIds: [],
    includeDmxDetails: false,
    includeLightingDetails: false,
    attachmentOptions: [],
    pageEstimateText: '',
    hasLightingContent: false,
    canIncludeDmxDetails: false,
    lightingReadError: '',
    canUsePartialReport: false,
    lightingFallbackConfirmed: false,
    selectedCount: 0,
    totalCount: 0,
    allSelected: false,
    hasSelection: false,
    isLoading: true,
    pageError: '',
    mode: 'select',
    isGenerating: false,
    renderProgressText: '',
    pageStatus: '',
    ...emptyReportPageState(),
    reportCanvasWidth: REPORT_WIDTH,
    reportCanvasHeight: 1000,
    isExportingPdf: false,
    reportPdfPath: '',
    pdfStatusText: '',
  },

  onLoad(options = {}) {
    this.projectId = typeof options.id === 'string' ? options.id : ''
    this._unloaded = false
    this._reportRevision = 0
    this._reportPages = []
    this._bridgeResults = {}
    this._pendingBridgeResult = null
    this._pdfRevision = 0
    this._activeReportPdfJob = null
    this._reportPdfPath = ''
    this._reportPdfSignature = ''
    this._reportSelectionTouched = false
    this._pendingLightingSelection = null
    this._lightingFallbackApprovedFingerprint = ''
    this.loadSource()
  },

  onShow() {
    const active = this._activeReportBridge
    if (!active || !active.routeOpened) return
    active.parentReturned = true
    this.tryApplyPendingReportBridgeResult(active)
    if (this._activeReportBridge === active && !this._pendingBridgeResult && active.childReady) {
      // A native back gesture can unload the bridge before its event-channel result
      // arrives. The child also reports cancellation from onUnload; this is a safe
      // fallback that never advances to another route or opens a partial report.
      this.cancelReportGeneration()
    }
  },

  onHide() {
    if (this._activeReportPdfJob) this.cancelReportPdfExport('页面已离开，PDF 生成已取消。')
  },

  onUnload() {
    this._unloaded = true
    this.cancelActiveReportBridge()
    this._reportRevision = (this._reportRevision || 0) + 1
    this.invalidateReportPdf()
  },

  cancelActiveReportBridge() {
    const active = this._activeReportBridge
    this._pendingBridgeResult = null
    if (!active) return
    if (active.returnTimer != null) {
      clearTimeout(active.returnTimer)
      active.returnTimer = null
    }
    active.channel?.emit(CANCEL, { ticket: active.ticket })
    this._activeReportBridge = null
  },

  createReportMeasureContext() {
    if (typeof wx === 'undefined' || typeof wx.createCanvasContext !== 'function') return null
    try {
      const context = wx.createCanvasContext(CANVAS_ID, this)
      return context && typeof context.measureText === 'function' ? context : null
    } catch (_) {
      return null
    }
  },

  loadSource(options = {}) {
    this.invalidateReportPdf()
    const preserveSelection = options.preserveSelection && this._reportSelectionTouched
    const previousSelectedIds = options.preserveSelection && Array.isArray(this.data.selectedItemIds)
      ? [...this.data.selectedItemIds]
      : null
    this.setData({ isLoading: true, pageError: '', mode: 'select' })
    const source = loadProjectReportSource(this.projectId)
    if (!source.ok) {
      this.reportSource = null
      this._sections = []
      this._sourceFingerprint = ''
      this.reportSignature = ''
      this._reportPages = []
      this.setData({
        ...emptyReportPageState(),
        isLoading: false,
        pageError: source.error,
        selectionSections: [],
        selectedItemIds: previousSelectedIds || [],
        lightingReadError: '',
        canUsePartialReport: false,
        lightingFallbackConfirmed: false,
      })
      return
    }
    this.reportSource = source
    const sections = getProjectReportSections(source)
    this._sections = sections
    const allIds = sections.flatMap((section) => section.items.map((item) => item.id))
    const defaultDetailIds = sections.flatMap((section) => section.items)
      .filter((item) => item.type === 'lighting')
      .map((item) => item.id)
    const defaultSelectedIds = preserveSelection && previousSelectedIds !== null
      ? previousSelectedIds
      : (defaultDetailIds.length ? defaultDetailIds : allIds)
    const coordinated = this.coordinateReportSelection(defaultSelectedIds, allIds, source.lightingError, {
      rememberedIds: previousSelectedIds || defaultSelectedIds,
      preserveAttachments: preserveSelection,
    })
    const selectedIds = coordinated.selectedIds
    const fingerprint = getReportSourceFingerprint(source)
    const lightingFallbackConfirmed = !!source.lightingError
      && this._lightingFallbackApprovedFingerprint === fingerprint
    this._lightingFallbackApprovedFingerprint = lightingFallbackConfirmed ? fingerprint : ''
    this._lightingPlan = source.lighting && buildLightingOverviewSnapshot(source.lighting)
    this._sourceFingerprint = fingerprint
    this.reportSignature = ''
    this._reportPages = []
    this.setData({
      ...emptyReportPageState(),
      projectName: source.project.name,
      selectionSections: asSelectionSections(sections, selectedIds),
      selectedItemIds: selectedIds,
      ...reportAttachments(sections, selectedIds, this._lightingPlan?.snapshot, coordinated.previousAttachments),
      ...summarizeSelection(sections, selectedIds),
      lightingReadError: source.lightingError || '',
      canUsePartialReport: !!source.lightingError && allIds.length > 0,
      lightingFallbackConfirmed,
      isLoading: false,
      pageError: '',
      pageStatus: '',
    })
  },

  retryLoadSource() {
    this.loadSource({ preserveSelection: true })
  },

  coordinateReportSelection(selectedIds, availableIds, lightingError, options = {}) {
    const lightingId = `lighting:${this.projectId}`
    const rememberedIds = options.rememberedIds || selectedIds
    if (lightingError && rememberedIds.includes(lightingId)) {
      const previous = this._pendingLightingSelection
      this._pendingLightingSelection = {
        id: lightingId,
        includeLightingDetails: Boolean(previous?.includeLightingDetails || this.data.includeLightingDetails),
        includeDmxDetails: Boolean(previous?.includeDmxDetails || this.data.includeDmxDetails),
      }
    }
    const pending = this._pendingLightingSelection
    const selected = new Set(selectedIds)
    const restorePendingLighting = !lightingError && Boolean(pending) && availableIds.includes(pending.id)
    if (restorePendingLighting) selected.add(pending.id)
    const previousAttachments = options.preserveAttachments
      ? { includeLightingDetails: this.data.includeLightingDetails, includeDmxDetails: this.data.includeDmxDetails }
      : {}
    if (restorePendingLighting) {
      if (pending.includeLightingDetails) previousAttachments.includeLightingDetails = true
      if (pending.includeDmxDetails) previousAttachments.includeDmxDetails = true
    }
    if (!lightingError) this._pendingLightingSelection = null
    return {
      selectedIds: availableIds.filter((id) => selected.has(id)),
      previousAttachments,
    }
  },

  confirmLightingFallback() {
    if (!this.data.lightingReadError || !this.data.canUsePartialReport) return
    const confirmed = !this.data.lightingFallbackConfirmed
    this._reportSelectionTouched = true
    this._lightingFallbackApprovedFingerprint = confirmed ? this._sourceFingerprint : ''
    if (confirmed) this._pendingLightingSelection = null
    this.setData({
      lightingFallbackConfirmed: confirmed,
      pageStatus: confirmed
        ? '已确认仅导出当前有效的计算记录，灯位内容不会加入报告。'
        : '已取消部分导出确认。',
    })
    vibrate('light')
  },

  backToSelection() {
    if (this.data.mode !== 'preview') return
    const stoppedExport = this.cancelReportPdfExport('已取消 PDF 生成。')
    this.setData({
      mode: 'select',
      directoryOpen: false,
      pageStatus: stoppedExport ? '已取消 PDF 生成，原选择仍保留。' : '已返回选择，原选择仍保留。',
    })
  },

  stopEvent() {},

  updateSelection(selectedIds) {
    this._reportSelectionTouched = true
    this.invalidateReportPdf()
    const selected = new Set(selectedIds)
    const changes = {}
    this.data.selectionSections.forEach((section, index) => {
      const path = `selectionSections[${index}]`
      const selectedCount = section.items.filter((row) => selected.has(row.id)).length
      if (section.selectedCount !== selectedCount) changes[`${path}.selectedCount`] = selectedCount
      const updateRow = (row, rowPath) => {
        const checked = selected.has(row.id)
        if (row.checked !== checked) changes[`${rowPath}.checked`] = checked
        if (row.imageError) changes[`${rowPath}.imageError`] = ''
        return checked
      }
      section.items.forEach((row, i) => updateRow(row, `${path}.items[${i}]`))
    })
    this.reportSignature = ''
    this._reportPages = []
    this.setData({
      ...emptyReportPageState(),
      selectedItemIds: selectedIds,
      ...reportAttachments(this._sections, selectedIds, this._lightingPlan?.snapshot, this.data),
      ...changes,
      ...summarizeSelection(this._sections, selectedIds),
      pageStatus: '',
    })
  },

  toggleReportAttachment(event) {
    const index = event.currentTarget.dataset.index
    const option = this.data.attachmentOptions[index]
    if (!this.reportSource || this.data.mode !== 'select' || !option?.enabled) return
    this._reportSelectionTouched = true
    this.invalidateReportPdf()
    this.reportSignature = ''
    this._reportPages = []
    this.setData({
      ...emptyReportPageState(),
      [option.key]: !option.checked,
      [`attachmentOptions[${index}].checked`]: !option.checked,
      pageStatus: '',
    })
    vibrate('light')
  },

  toggleReportItem(event) {
    this.toggleReportItems([event.currentTarget.dataset.id])
  },

  toggleReportItems(ids) {
    if (!this.reportSource) return
    const allIds = this._sections.flatMap((section) => section.items.map((item) => item.id))
    if (!allIds.includes(ids[0])) return
    const selected = new Set(this.data.selectedItemIds)
    const remove = ids.every((id) => selected.has(id))
    for (const id of ids) {
      if (remove) selected.delete(id)
      else selected.add(id)
    }
    this.updateSelection(allIds.filter((itemId) => selected.has(itemId)))
    vibrate('light')
  },

  toggleAllReportItems() {
    if (!this.reportSource) return
    const allIds = this._sections.flatMap((section) => section.items.map((item) => item.id))
    this.updateSelection(this.data.allSelected ? [] : allIds)
    if (allIds.length) vibrate('light')
  },

  generateReport() {
    if (!this.reportSource || this.data.isGenerating || !this.data.hasSelection
      || (this.data.lightingReadError && !this.data.lightingFallbackConfirmed)) return
    if (!this.refreshSourceForGeneration()) return
    const selectedIds = [...this.data.selectedItemIds]
    const options = {
      includeLightingDetails: this.data.includeLightingDetails,
      includeDmxDetails: this.data.canIncludeDmxDetails && this.data.includeDmxDetails,
    }
    const signature = JSON.stringify({
      source: this._sourceFingerprint,
      selectedIds: [...selectedIds].sort(),
      ...options,
    })
    if (this.reportSignature === signature && this._reportPages.length) {
      this.setData({
        mode: 'preview',
        currentPageIndex: 0,
        currentPageNumber: 1,
        currentPagePath: this._reportPages[0].path,
        pageCount: this._reportPages.length,
        previewAnchor: '',
        pageStatus: `报告共 ${this._reportPages.length} 页。`,
      })
      return
    }
    if (typeof wx.createCanvasContext !== 'function' || typeof wx.canvasToTempFilePath !== 'function') {
      wx.showToast({ title: '当前微信版本暂不支持生成报告预览', icon: 'none' })
      return
    }

    const selected = new Set(selectedIds)
    const sections = this._sections
    const selectedItems = sections.flatMap((section) => section.items)
      .filter((item) => selected.has(item.id))
    const measureContext = this.createReportMeasureContext()
    const imagePlan = prepareReportImagePlan(selectedItems, this.reportSource.project?.name || '', measureContext, this._lightingPlan)
    const selectedErrors = Object.fromEntries(selectedIds
      .filter((id) => imagePlan.errors[id])
      .map((id) => [id, imagePlan.errors[id]]))
    if (Object.keys(selectedErrors).length) {
      this.setData({
        selectionSections: asSelectionSections(sections, selectedIds, selectedErrors),
        mode: 'select',
        pageStatus: `有 ${Object.keys(selectedErrors).length} 项无法按保存快照生成原生工具图片。请取消勾选标红项后重试。`,
      })
      wx.showToast({ title: '请先取消勾选无法生成图片的项目', icon: 'none' })
      return
    }
    const lightingDiagrams = selectedItems
      .filter((item) => item.type === 'lighting')
      .flatMap((item) => imagePlan.lightingDiagramsById[item.id] || [])
    if (Object.keys(imagePlan.lightingOverviewSnapshotsById || {}).length) {
      options.lightingOverviewSnapshotsById = imagePlan.lightingOverviewSnapshotsById
    }
    const payload = buildReportPayload(this.reportSource, selectedIds, lightingDiagrams, options, sections)
    if (payload?.error) {
      this.setData({ mode: 'select', isGenerating: false, pageStatus: payload.error })
      wx.showToast({ title: '灯位内容暂不可用于报告', icon: 'none' })
      return
    }
    const renderPages = [
      ...(Array.isArray(payload?.pages) ? payload.pages : []),
      ...(Array.isArray(payload?.attachments) ? payload.attachments.flatMap((attachment) => (
        Array.isArray(attachment.pages) ? attachment.pages : []
      )) : []),
    ]
    if (!renderPages.length) {
      wx.showToast({ title: '请至少选择一项报告内容', icon: 'none' })
      return
    }

    this._reportRevision = (this._reportRevision || 0) + 1
    const revision = this._reportRevision
    this._buildingPayload = payload
    this._buildingImagePlan = imagePlan
    this._buildingPages = renderPages
    this._renderedPages = []
    this._buildingSignature = signature
    this._bridgeResults = {}
    this._imageQueue = null
    const pending = imagePlan.bridges.audioWiring.length
    imagePlan.localToolPages = Object.values(imagePlan.tasksById).flat().reduce((count, task) => (
      count + splitTaskIntoSegments(task, REPORT_SEGMENT_HEIGHT).length
    ), 0)
    const toolPages = imagePlan.localToolPages + pending
    const total = renderPages.length + toolPages
    const pageEstimateText = reportPageEstimate(payload.pages.length, renderPages.length - payload.pages.length, toolPages, pending)
    this.setData({
      mode: 'rendering',
      isGenerating: true,
      pageEstimateText,
      renderProgressText: '分页完成，请保持页面打开。',
      pageStatus: '',
      reportCanvasWidth: REPORT_WIDTH,
      reportCanvasHeight: renderPages[0].height,
    }, () => {
      if (this._unloaded || revision !== this._reportRevision) return
      if (total <= MAX_PAGES) return this.renderReportPage(0, revision)
      wx.showModal({
        title: `超过 PDF 上限 ${MAX_PAGES} 页`,
        content: pageEstimateText + '可返回精简勾选内容，或仅生成预览。',
        cancelText: '返回精简',
        confirmText: '继续预览',
        complete: ({ confirm }) => {
          if (this._unloaded || revision !== this._reportRevision) return
          if (confirm) this.renderReportPage(0, revision)
          else this.cancelReportGeneration()
        },
      })
    })
  },

  refreshSourceForGeneration() {
    const refreshed = loadProjectReportSource(this.projectId)
    if (!refreshed.ok) {
      this.invalidateReportPdf()
      this.reportSource = null
      this._sections = []
      this._sourceFingerprint = ''
      this.reportSignature = ''
      this._reportPages = []
      this.setData({
        ...emptyReportPageState(),
        mode: 'select',
        pageError: refreshed.error,
      })
      return false
    }

    const sections = getProjectReportSections(refreshed)
    const availableIds = sections.flatMap((section) => section.items.map((item) => item.id))
    const fingerprint = getReportSourceFingerprint(refreshed)
    const lightingFallbackConfirmed = !!refreshed.lightingError
      && this._lightingFallbackApprovedFingerprint === fingerprint
    const coordinated = this.coordinateReportSelection(
      this.data.selectedItemIds,
      availableIds,
      refreshed.lightingError && !lightingFallbackConfirmed,
      { preserveAttachments: true },
    )
    const selectedIds = coordinated.selectedIds
    const selectionChanged = selectedIds.length !== this.data.selectedItemIds.length
    const sourceChanged = fingerprint !== this._sourceFingerprint
    this.reportSource = refreshed
    this._sections = sections
    this._sourceFingerprint = fingerprint
    if (sourceChanged || selectionChanged) {
      this._lightingPlan = refreshed.lighting && buildLightingOverviewSnapshot(refreshed.lighting)
      this._lightingFallbackApprovedFingerprint = lightingFallbackConfirmed ? fingerprint : ''
      this.invalidateReportPdf()
      this.reportSignature = ''
      this._reportPages = []
      this.setData({
        ...emptyReportPageState(),
        mode: 'select',
        pageError: '',
        projectName: refreshed.project.name,
        selectionSections: asSelectionSections(sections, selectedIds),
        selectedItemIds: selectedIds,
        ...reportAttachments(sections, selectedIds, this._lightingPlan?.snapshot, coordinated.previousAttachments),
        ...summarizeSelection(sections, selectedIds),
        lightingReadError: refreshed.lightingError || '',
        canUsePartialReport: !!refreshed.lightingError && availableIds.length > 0,
        lightingFallbackConfirmed,
        pageStatus: selectionChanged
          ? '项目内容有变化，已移除无法找到的内容并刷新候选。请检查选择后重新生成。'
          : '项目内容有变化，候选已刷新。请检查选择后重新生成。',
      })
      return false
    }
    return true
  },

  renderReportPage(index, revision) {
    if (this._unloaded || revision !== this._reportRevision) return
    const pages = this._buildingPages || []
    const payload = this._buildingPayload
    if (!payload || index >= pages.length) return
    const page = pages[index]
    this.setData({
      reportCanvasWidth: page.width,
      reportCanvasHeight: page.height,
      renderProgressText: `正在生成报告：第 ${index + 1} / ${pages.length} 页`,
    }, () => {
      if (this._unloaded || revision !== this._reportRevision) return
      try {
        drawAndExportReport(this, {
          canvasId: CANVAS_ID,
          isCurrent: () => !this._unloaded && this._reportRevision === revision,
          width: page.width,
          height: page.height,
          draw: (context) => drawReportPage(context, page, payload.project),
          getExportOptions: () => getExportDimensions(page.height),
          startExportMeasurement: () => () => {},
          onSuccess: (path) => {
            if (this._unloaded || this._reportRevision !== revision) return
            this._renderedPages.push({ path, width: page.width, height: page.height, pageNumber: index + 1 })
            if (index + 1 < pages.length) {
              this.renderReportPage(index + 1, revision)
              return
            }
            this.renderAudioWiringBridge(revision)
          },
          onFailure: () => this.failReportGeneration(revision, index),
        })
      } catch (error) {
        this.failReportGeneration(revision, index)
      }
    })
  },

  renderAudioWiringBridge(revision) {
    if (this._unloaded || revision !== this._reportRevision) return
    const items = this._buildingImagePlan?.bridges?.audioWiring || []
    if (!items.length) {
      this.prepareReportImageQueue(revision)
      return
    }
    const bridge = 'audioWiring'
    const ticket = `${revision}:${bridge}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`
    const active = {
      ticket,
      bridge,
      revision,
      channel: null,
      childReady: false,
      payloadSent: false,
      routeOpened: true,
      parentReturned: false,
      backComplete: false,
      items,
    }
    this._activeReportBridge = active
    const route = '/pages/audio-wiring/report-bridge'
    const url = `${route}?ticket=${encodeURIComponent(ticket)}&revision=${revision}`
    this.setData({
      renderProgressText: `正在启动接线原生图片：${items.length} 项`,
    }, () => {
      if (this._unloaded || revision !== this._reportRevision || this._activeReportBridge !== active) return
      wx.navigateTo({
        url,
        events: {
          'report-bridge-ready': (ready) => this.handleReportBridgeReady(ready, active),
          'report-bridge-result': (bridgeResult) => this.handleReportBridgeResult(bridgeResult, active),
          'report-bridge-back-complete': (bridgeReturn) => this.handleReportBridgeBackComplete(bridgeReturn, active),
        },
        success: (result) => {
          if (this._unloaded || revision !== this._reportRevision || this._activeReportBridge !== active) {
            result?.eventChannel?.emit(CANCEL, { ticket })
            return
          }
          const channel = result?.eventChannel
          if (!channel || typeof channel.emit !== 'function') {
            this._activeReportBridge = null
            this.failReportGeneration(revision, this._buildingPages?.length || 0, {
              message: '当前环境无法接收分包原生图片结果。',
              errors: errorsForItems(items, '未能接收分包原生图片。'),
            })
            return
          }
          active.channel = channel
          this.sendReportBridgePayload(active)
        },
        fail: (error) => {
          if (this._activeReportBridge !== active || revision !== this._reportRevision) return
          this._activeReportBridge = null
          this.failReportGeneration(revision, this._buildingPages?.length || 0, {
            message: '分包原生图片页面无法打开。',
            errors: errorsForItems(items, '原生图片生成页面无法打开。'),
          })
        },
      })
    })
  },

  handleReportBridgeReady(ready, active) {
    if (this._unloaded || this._activeReportBridge !== active
      || active.revision !== this._reportRevision || ready?.bridge !== active.bridge) return
    active.childReady = true
    this.sendReportBridgePayload(active)
  },

  sendReportBridgePayload(active) {
    if (this._unloaded || this._activeReportBridge !== active || active.payloadSent
      || !active.childReady || !active.channel || active.revision !== this._reportRevision) return
    const payload = {
      bridge: active.bridge,
      ticket: active.ticket,
      fingerprint: this._sourceFingerprint,
      revision: active.revision,
      projectName: this._buildingPayload?.project?.name || '',
      items: active.items,
    }
    active.payloadSent = true
    active.channel.emit('generate-report', payload)
  },

  handleReportBridgeResult(result, active) {
    const isPrePayloadCancel = Boolean(result?.cancelled && result.ticket === active.ticket
      && result.bridge === active.bridge && result.revision === active.revision
      && !result.fingerprint)
    if (this._unloaded || this._activeReportBridge !== active
      || active.revision !== this._reportRevision || !result
      || result.ticket !== active.ticket || result.bridge !== active.bridge
      || (!isPrePayloadCancel && result.fingerprint !== this._sourceFingerprint)
      || result.revision !== active.revision) return
    if (this._pendingBridgeResult) return
    // The bridge emits before navigateBack. Keep its result until both the parent has
    // returned to the foreground and the child's navigateBack.complete callback ran.
    this._pendingBridgeResult = {
      result: isPrePayloadCancel ? { ...result, fingerprint: this._sourceFingerprint } : result,
      active,
    }
    this.tryApplyPendingReportBridgeResult(active)
  },

  handleReportBridgeBackComplete(bridgeReturn, active) {
    if (this._unloaded || this._activeReportBridge !== active
      || active.revision !== this._reportRevision || !bridgeReturn
      || bridgeReturn.ticket !== active.ticket || bridgeReturn.bridge !== active.bridge
      || bridgeReturn.revision !== active.revision
      || (bridgeReturn.fingerprint && bridgeReturn.fingerprint !== this._sourceFingerprint)) return
    active.backComplete = true
    this.tryApplyPendingReportBridgeResult(active)
  },

  tryApplyPendingReportBridgeResult(active) {
    const pending = this._pendingBridgeResult
    if (!pending || pending.active !== active || !active.parentReturned) return
    if (pending.result.cancelled) {
      if (active.returnTimer != null) {
        clearTimeout(active.returnTimer)
        active.returnTimer = null
      }
      this._pendingBridgeResult = null
      this.applyReportBridgeResult(pending.result, active)
      return
    }
    if (!active.backComplete || active.returnTimer != null) return
    active.returnTimer = setTimeout(() => {
      active.returnTimer = null
      if (this._unloaded || this._reportRevision !== active.revision
        || this._activeReportBridge !== active || this._pendingBridgeResult !== pending
        || !active.parentReturned || !active.backComplete) return
      this._pendingBridgeResult = null
      this.applyReportBridgeResult(pending.result, active)
    }, BRIDGE_RETURN_SETTLE_MS)
  },

  applyReportBridgeResult(result, active) {
    if (this._unloaded || this._activeReportBridge !== active
      || active.revision !== this._reportRevision || !result
      || result.ticket !== active.ticket || result.bridge !== active.bridge
      || result.fingerprint !== this._sourceFingerprint || result.revision !== active.revision) return
    this._activeReportBridge = null
    const items = this._buildingImagePlan?.bridges?.audioWiring || []
    if (!result.ok) {
      if (result.cancelled) {
        this.cancelReportGeneration()
        return
      }
      const errors = result.errors && typeof result.errors === 'object' ? result.errors : {}
      const relevantErrors = Object.fromEntries(items.map((item) => [
        item.id, errors[item.id] || result.message || '原生图片生成失败。',
      ]))
      this.failReportGeneration(active.revision, this._buildingPages?.length || 0, {
        errors: relevantErrors,
        message: result.message || '原生图片生成失败。',
      })
      return
    }
    const returnedItems = Array.isArray(result.items) ? result.items : []
    const expectedIds = items.map((item) => item.id)
    const byId = new Map(returnedItems.map((entry) => [entry?.id, entry]))
    if (returnedItems.length !== expectedIds.length || expectedIds.some((id) => (
      !byId.has(id) || !Array.isArray(byId.get(id).pages) || !byId.get(id).pages.length
    ))) {
      this.failReportGeneration(active.revision, this._buildingPages?.length || 0, {
        errors: errorsForItems(items, '分包未返回该接线记录的完整图片。'),
        message: '接线图片不完整，已取消打开报告。',
      })
      return
    }
    this._bridgeResults.audioWiring = Object.fromEntries(expectedIds.map((id) => [id, byId.get(id).pages]))
    this.prepareReportImageQueue(active.revision)
  },

  prepareReportImageQueue(revision) {
    if (this._unloaded || revision !== this._reportRevision) return
    const items = this._buildingPayload?.selectedItems || []
    const imagePlan = this._buildingImagePlan
    if (!items.length || !imagePlan) {
      this.failReportGeneration(revision, this._buildingPages?.length || 0, { message: '报告工具图片快照已丢失。' })
      return
    }
    const queue = []
    const missing = []
    items.forEach((item) => {
      if (item.type === 'lighting') return
      if (Array.isArray(imagePlan.tasksById[item.id]) && imagePlan.tasksById[item.id].length) {
        imagePlan.tasksById[item.id].forEach((task) => queue.push({ kind: 'task', itemId: item.id, task }))
        return
      }
      if (item.type === 'calculation' && item.record?.module === 'audioWiring') {
        const pages = this._bridgeResults.audioWiring?.[item.id]
        if (!Array.isArray(pages) || !pages.length) missing.push(item)
        else pages.forEach((page) => queue.push({ kind: 'image', itemId: item.id, page }))
        return
      }
      missing.push(item)
    })
    if (missing.length) {
      const errors = errorsForItems(missing, '该选中项没有对应的完整原生工具图片。')
      this.failReportGeneration(revision, this._buildingPages?.length || 0, {
        errors,
        message: '有选中内容缺少原生工具图片，已取消打开不完整报告。',
      })
      return
    }
    if (!queue.length) {
      this.finishReportGeneration(revision)
      return
    }
    this._imageQueue = queue
    this._imageSegmentIndex = 0
    const progress = { renderProgressText: `正在生成工具图片：共 ${queue.length} 项` }
    if (imagePlan.bridges.audioWiring.length) {
      const body = this._buildingPayload.pages.length
      const tools = imagePlan.localToolPages + queue.filter(entry => entry.kind === 'image').length
      progress.pageEstimateText = reportPageEstimate(body, this._buildingPages.length - body, tools, false)
    }
    this.setData(progress, () => {
      this.renderReportImageTask(0, revision, 0)
    })
  },

  failReportImageTask(revision, itemId, error, message) {
    this.failReportGeneration(revision, this._buildingPages?.length || 0, {
      errors: { [itemId]: error },
      message,
    })
  },

  renderReportImageTask(index, revision, segmentIndex = 0) {
    if (this._unloaded || revision !== this._reportRevision) return
    const queue = this._imageQueue || []
    if (index >= queue.length) {
      this.finishReportGeneration(revision)
      return
    }
    const entry = queue[index]
    if (entry.kind === 'image') {
      const page = entry.page
      if (!page?.path || !Number.isFinite(Number(page.width)) || !Number.isFinite(Number(page.height))) {
        this.failReportImageTask(revision, entry.itemId, '分包返回了无效图片路径或尺寸。',
          '原生工具图片路径无效，已取消打开不完整报告。')
        return
      }
      this._renderedPages.push({ ...page, pageNumber: this._renderedPages.length + 1, itemId: entry.itemId })
      this.setData({ renderProgressText: `正在整理工具图片：${index + 1} / ${queue.length}` }, () => {
        this.renderReportImageTask(index + 1, revision, 0)
      })
      return
    }
    const task = entry.task
    const segments = splitTaskIntoSegments(task, REPORT_SEGMENT_HEIGHT)
    const segment = segments[segmentIndex]
    if (!segment) {
      this.failReportImageTask(revision, entry.itemId, '原生工具图片没有生成完整分段。',
        '原生工具图片分段不完整，已取消打开报告。')
      return
    }
    this.setData({
      reportCanvasWidth: task.width,
      reportCanvasHeight: segment.height,
      renderProgressText: `正在生成工具图片 ${index + 1} / ${queue.length} · ${task.title}${segments.length > 1 ? ` · 分段 ${segmentIndex + 1} / ${segments.length}` : ''}`,
    }, () => {
      if (this._unloaded || revision !== this._reportRevision) return
      try {
        drawAndExportReport(this, {
          canvasId: CANVAS_ID,
          isCurrent: () => !this._unloaded && this._reportRevision === revision,
          width: task.width,
          height: segment.height,
          draw: (context) => task.drawSegment(context, segment.top, segment.height),
          getExportOptions: () => ({ destWidth: task.width, destHeight: segment.height }),
          startExportMeasurement: () => () => {},
          onSuccess: (path) => {
            if (this._unloaded || this._reportRevision !== revision) return
            if (!path) {
              this.failReportImageTask(revision, entry.itemId, '原生工具图片导出失败。',
                '原生工具图片导出失败，已取消打开不完整报告。')
              return
            }
            const segmentTitle = segments.length > 1 ? ` · 分段 ${segmentIndex + 1} / ${segments.length}` : ''
            this._renderedPages.push({
              path,
              width: task.width,
              height: segment.height,
              pageNumber: this._renderedPages.length + 1,
              itemId: entry.itemId,
              title: `${task.title}${segmentTitle}`,
              sourceHeight: task.height,
              sourceTop: segment.top,
            })
            if (segmentIndex + 1 < segments.length) this.renderReportImageTask(index, revision, segmentIndex + 1)
            else this.renderReportImageTask(index + 1, revision, 0)
          },
          onFailure: () => this.failReportImageTask(revision, entry.itemId, '原生工具图片绘制或导出失败。',
            `“${task.title}”图片生成失败，已取消打开不完整报告。`),
        })
      } catch (_) {
        this.failReportImageTask(revision, entry.itemId, '原生工具图片绘制失败。',
          `“${task.title}”图片生成失败，已取消打开不完整报告。`)
      }
    })
  },

  finishReportGeneration(revision) {
    if (this._unloaded || revision !== this._reportRevision) return
    this._reportPages = [...this._renderedPages]
    this.reportSignature = this._buildingSignature
    const pageCount = this._reportPages.length
    const reportChapters = []
    let index = this._buildingPayload?.pages?.length || 0
    if (index) reportChapters.push({ title: '正文', index: 0 })
    for (const attachment of this._buildingPayload?.attachments || []) {
      if (!attachment.pages.length) continue
      reportChapters.push({ title: attachment.title, index })
      index += attachment.pages.length
    }
    if (index < pageCount) reportChapters.push({ title: '工具图', index })
    this.setData({
      mode: 'preview',
      isGenerating: false,
      renderProgressText: '',
      reportPages: this._reportPages,
      currentPageIndex: 0,
      currentPageNumber: 1,
      currentPagePath: this._reportPages[0]?.path || '',
      pageCount,
      reportChapters,
      previewAnchor: '',
      pdfLimitText: pageCount > MAX_PAGES
        ? `共 ${pageCount} 页，超过 PDF 上限 ${MAX_PAGES} 页。请返回减少勾选内容。` : '',
      pageStatus: `报告已生成，共 ${pageCount} 页。`,
    })
    if (pageCount > 0) vibrate('medium')
  },

  failReportGeneration(revision, pageIndex, details = {}) {
    if (this._unloaded || revision !== this._reportRevision) return
    this.cancelActiveReportBridge()
    this._reportRevision += 1
    this._reportPages = []
    const errors = details.errors && typeof details.errors === 'object' ? details.errors : {}
    if (Object.keys(errors).length && this.reportSource) {
      this.setData({ selectionSections: asSelectionSections(
        this._sections, this.data.selectedItemIds, errors,
      ) })
    }
    this.setData({
      ...emptyReportPageState(),
      mode: 'select',
      isGenerating: false,
      renderProgressText: '',
      pageStatus: details.message || `第 ${pageIndex + 1} 页生成失败，未打开不完整报告。请重试。`,
    })
    wx.showToast({ title: `第 ${pageIndex + 1} 页生成失败`, icon: 'none' })
  },

  cancelReportGeneration() {
    if (!this.data.isGenerating) return
    this._reportRevision = (this._reportRevision || 0) + 1
    this.cancelActiveReportBridge()
    this._buildingPayload = null
    this._buildingImagePlan = null
    this._buildingPages = null
    this._renderedPages = []
    this._imageQueue = null
    this.setData({
      mode: 'select',
      isGenerating: false,
      renderProgressText: '',
      pageStatus: '报告生成已取消，选择内容仍保留。',
    })
  },

  toggleReportDirectory() {
    this.setData({ directoryOpen: !this.data.directoryOpen })
  },

  jumpToReportPage(event) {
    this.setCurrentPage(Number(event.currentTarget.dataset.index ?? event.detail.value))
  },

  setCurrentPage(index) {
    const pages = this._reportPages || []
    if (!Number.isInteger(index) || index < 0 || index >= pages.length) return
    const changed = index !== this.data.currentPageIndex
    this.setData({
      currentPageIndex: index,
      currentPageNumber: index + 1,
      currentPagePath: pages[index].path,
      directoryOpen: false,
      // Alternate targets so even a repeat jump to the current page scrolls back.
      previewAnchor: this.data.previewAnchor === 'reportTopA' ? 'reportTopB' : 'reportTopA',
    })
    if (changed) vibrate('light')
  },

  previousReportPage() {
    this.setCurrentPage(this.data.currentPageIndex - 1)
  },

  nextReportPage() {
    this.setCurrentPage(this.data.currentPageIndex + 1)
  },

  exportReportPageAsJpeg(page, index, isCurrent, job) {
    return new Promise((resolve, reject) => {
      let image = null
      let settled = false
      let acceptedExport = false
      const clearImageHandlers = () => {
        if (image) {
          image.onload = null
          image.onerror = null
        }
        if (job.cancelPendingExport === cancelPending) job.cancelPendingExport = null
      }
      const fail = (error) => {
        if (settled) return
        settled = true
        clearImageHandlers()
        this.releaseReportPdfCanvas(job)
        reject(error instanceof Error ? error : new Error(String(error || 'PDF 页面导出失败。')))
      }
      const ensureCurrent = (path) => {
        if (isCurrent()) return true
        if (path) this.cleanupReportPdfFile(path)
        fail(new Error('PDF 导出已取消。'))
        return false
      }
      const cancelPending = () => fail(new Error('PDF 导出已取消。'))
      job.cancelPendingExport = cancelPending

      const exportDecodedImage = (canvas, width, height) => {
        if (settled || !ensureCurrent()) return
        try {
          const context = canvas.getContext('2d')
          if (!context || typeof canvas.createImage !== 'function'
            || typeof wx.canvasToTempFilePath !== 'function') {
            fail(new Error('当前微信版本暂不支持生成 PDF 页面。'))
            return
          }
          context.fillStyle = '#ffffff'
          context.fillRect(0, 0, width, height)
          context.drawImage(image, 0, 0, width, height)
          wx.canvasToTempFilePath({
            canvas,
            x: 0,
            y: 0,
            width,
            height,
            destWidth: width,
            destHeight: height,
            fileType: 'jpg',
            quality: 0.94,
            success: (result) => {
              const path = result?.tempFilePath
              if (settled) {
                if (!acceptedExport && path) this.cleanupReportPdfFile(path)
                return
              }
              if (!ensureCurrent(path)) return
              if (!path) {
                fail(new Error(`第 ${index + 1} 页 JPEG 导出失败。`))
                return
              }
              acceptedExport = true
              settled = true
              clearImageHandlers()
              this.releaseReportPdfCanvas(job)
              resolve({ path, width, height })
            },
            fail,
          }, this)
        } catch (error) {
          fail(error)
        }
      }

      const queryCanvas = (width, height) => {
        if (settled || !ensureCurrent()) return
        if (typeof wx.createSelectorQuery !== 'function') {
          fail(new Error('当前微信版本暂不支持 PDF Canvas 2D。'))
          return
        }
        try {
          wx.createSelectorQuery().in(this).select(`#${PDF_CANVAS_ID}`)
            .fields({ node: true, size: true })
            .exec((result) => {
              if (settled || !ensureCurrent()) return
              const canvas = result?.[0]?.node
              if (!canvas || typeof canvas.getContext !== 'function' || typeof canvas.createImage !== 'function') {
                fail(new Error('PDF Canvas 2D 节点不可用。'))
                return
              }
              try {
                job.canvas = canvas
                canvas.width = width
                canvas.height = height
                image = canvas.createImage()
                if (!image) throw new Error('PDF 页面图片无法创建。')
                image.onload = () => {
                  if (!settled) exportDecodedImage(canvas, width, height)
                }
                image.onerror = (error) => {
                  if (!settled) fail(error || new Error(`第 ${index + 1} 页图片解码失败。`))
                }
                image.src = page.path
              } catch (error) {
                fail(error)
              }
            })
        } catch (error) {
          fail(error)
        }
      }

      if (typeof wx.getImageInfo !== 'function') {
        fail(new Error('当前微信版本暂不支持读取报告图片。'))
        return
      }
      try {
        wx.getImageInfo({
          src: page.path,
          fail,
          success: (info) => {
            if (settled || !ensureCurrent()) return
            const width = Number(info.width)
            const height = Number(info.height)
            if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
              || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION || width * height > MAX_IMAGE_PIXELS) {
              fail(new RangeError(`第 ${index + 1} 页报告尺寸超过导出上限。`))
              return
            }
            const logicalAspect = Number(page.width) / Number(page.height)
            if (!Number.isFinite(logicalAspect) || Math.abs((width / height) / logicalAspect - 1) > 0.02) {
              fail(new Error(`第 ${index + 1} 页报告图片比例无效。`))
              return
            }
            queryCanvas(width, height)
          },
        })
      } catch (error) {
        fail(error)
      }
    })
  },

  releaseReportPdfCanvas(job) {
    if (!job?.canvas || this._activeReportPdfJob !== job) return
    const canvas = job.canvas
    job.canvas = null
    try {
      canvas.width = 1
      canvas.height = 1
    } catch (_) { /* A detached Canvas 2D node is already released. */ }
  },

  getReportFileSystem() {
    if (typeof wx.getFileSystemManager !== 'function') throw new Error('当前微信版本不支持本地 PDF 文件。')
    return wx.getFileSystemManager()
  },

  reportFileRequest(method, options) {
    const fileSystem = this.getReportFileSystem()
    return new Promise((resolve, reject) => fileSystem[method]({ ...options, success: resolve, fail: reject }))
  },

  getReportFileInfo(filePath) {
    return this.reportFileRequest('getFileInfo', { filePath }).then((result) => result.size)
  },

  readReportFile(filePath) {
    return this.reportFileRequest('readFile', { filePath }).then((result) => result.data)
  },

  writeReportFile(filePath, data, append = false) {
    return this.reportFileRequest(append ? 'appendFile' : 'writeFile', { filePath, data })
  },

  removeReportFile(filePath) {
    if (!filePath) return Promise.resolve()
    return this.reportFileRequest('unlink', { filePath })
  },

  generateReportPdf() {
    if (this.data.pdfLimitText) return
    if (this.data.isExportingPdf) {
      this.cancelReportPdfExport('已取消 PDF 生成。')
      return
    }
    if (this._reportPdfPath && this._reportPdfSignature === this.reportSignature) {
      this.openReportPdf()
      return
    }
    if (this._reportPdfPath) this.invalidateReportPdf()
    const pages = this._reportPages || []
    const signature = this.reportSignature
    if (!pages.length || !signature || this.data.mode !== 'preview') return
    if (!wx.env?.USER_DATA_PATH || typeof wx.getImageInfo !== 'function'
      || typeof wx.createSelectorQuery !== 'function' || typeof wx.canvasToTempFilePath !== 'function') {
      this.setData({ pdfStatusText: '当前微信版本暂不支持生成 PDF。' })
      return
    }

    const revision = (this._pdfRevision || 0) + 1
    this._pdfRevision = revision
    const outputPath = `${wx.env.USER_DATA_PATH}/${makeReportPdfFileName(
      this.data.projectName,
      Date.now(),
      `${revision}-${Math.random().toString(36).slice(2, 8)}`,
    )}`
    const job = {
      revision,
      signature,
      outputPath,
      tempPaths: new Set(),
      outputWriteStarted: false,
      canvas: null,
      cancelPendingExport: null,
    }
    this._activeReportPdfJob = job
    const isCurrent = () => !this._unloaded
      && this._activeReportPdfJob === job
      && this._pdfRevision === revision
      && this.reportSignature === signature
      && this._reportPages === pages
    this.setData({ isExportingPdf: true, pdfStatusText: `准备生成 ${pages.length} 页 PDF…` })
    const exportPromise = buildReportPdfFile({
      pages,
      outputPath,
      tempPaths: job.tempPaths,
      isCurrent,
      exportJpeg: (page, index) => this.exportReportPageAsJpeg(page, index, isCurrent, job),
      getJpegSize: (path) => this.getReportFileInfo(path),
      readJpeg: (path) => this.readReportFile(path),
      removeFile: (path) => this.removeReportFile(path),
      writePdf: (path, bytes, append) => {
        job.outputWriteStarted = true
        return this.writeReportFile(path, bytes.buffer, append)
      },
      onProgress: ({ completedCount, pageCount }) => {
        if (isCurrent()) this.setData({ pdfStatusText: `正在转换第 ${completedCount} / ${pageCount} 页…` })
      },
    }).then(({ filePath, pageCount }) => {
      if (!isCurrent()) return
      this.releaseReportPdfCanvas(job)
      this._activeReportPdfJob = null
      this._reportPdfPath = filePath
      this._reportPdfSignature = signature
      this.setData({
        isExportingPdf: false,
        reportPdfPath: filePath,
        pdfStatusText: `PDF 已生成，共 ${pageCount} 页。`,
      })
      vibrate('medium')
    }).catch((error) => {
      if (!isCurrent()) return
      this.releaseReportPdfCanvas(job)
      this._activeReportPdfJob = null
      if (error?.code === 'REPORT_PDF_JPEG_LIMIT') {
        this.setData({ isExportingPdf: false, pdfLimitText: error.message, pdfStatusText: '' })
        return
      }
      this.setData({
        isExportingPdf: false,
        pdfStatusText: error?.message || 'PDF 生成失败，请重试。',
      })
      wx.showToast({ title: 'PDF 生成失败', icon: 'none' })
    })
    this._pdfPromise = exportPromise
  },

  cancelReportPdfExport(statusText = 'PDF 生成已取消。', silent = false) {
    const job = this._activeReportPdfJob
    if (!job) return false
    this._pdfRevision = (this._pdfRevision || 0) + 1
    if (typeof job.cancelPendingExport === 'function') job.cancelPendingExport()
    this.releaseReportPdfCanvas(job)
    this._activeReportPdfJob = null
    job.tempPaths.forEach((path) => this.cleanupReportPdfFile(path))
    if (job.outputWriteStarted) this.cleanupReportPdfFile(job.outputPath)
    if (!silent && !this._unloaded) {
      this.setData({
        isExportingPdf: false,
        pdfStatusText: statusText,
      })
    }
    return true
  },

  invalidateReportPdf() {
    this.cancelReportPdfExport('', true)
    const filePath = this._reportPdfPath
    this._reportPdfPath = ''
    this._reportPdfSignature = ''
    if (filePath) this.cleanupReportPdfFile(filePath)
    if (!this._unloaded) {
      this.setData({
        isExportingPdf: false,
        reportPdfPath: '',
        pdfStatusText: '',
      })
    }
  },

  cleanupReportPdfFile(filePath) {
    try { this.removeReportFile(filePath).catch(() => {}) } catch (_) { /* Cleanup is best effort. */ }
  },

  reportPdfFileMissing(error) {
    return /not exist|no such file|enoent|file.*not found|文件不存在/i.test(String(error?.errMsg || error?.message || ''))
  },

  clearMissingReportPdf(filePath, signature) {
    if (this._unloaded || this._reportPdfPath !== filePath
      || this._reportPdfSignature !== signature || this.reportSignature !== signature) return
    this._reportPdfPath = ''
    this._reportPdfSignature = ''
    this.setData({ reportPdfPath: '', pdfStatusText: 'PDF 文件已失效，请重新生成。' })
  },

  openReportPdf() {
    const filePath = this._reportPdfPath
    const signature = this.reportSignature
    const isCurrent = () => !this._unloaded && this._reportPdfPath === filePath
      && this._reportPdfSignature === signature && this.reportSignature === signature
    if (!filePath || !isCurrent()) return
    if (typeof wx.openDocument !== 'function') {
      this.setData({ pdfStatusText: '当前微信版本暂不支持打开 PDF。' })
      return
    }
    try {
      wx.openDocument({
        filePath,
        fileType: 'pdf',
        showMenu: true,
        fail: (error) => {
          if (!isCurrent()) return
          if (this.reportPdfFileMissing(error)) this.clearMissingReportPdf(filePath, signature)
          else wx.showToast({ title: 'PDF 打开失败，请重试。', icon: 'none' })
        },
      })
    } catch (_) {
      if (isCurrent()) this.setData({ pdfStatusText: 'PDF 打开失败，请重试。' })
    }
  },

  shareReportPdf() {
    const filePath = this._reportPdfPath
    const signature = this.reportSignature
    const isCurrent = () => !this._unloaded && this._reportPdfPath === filePath
      && this._reportPdfSignature === signature && this.reportSignature === signature
    if (!filePath || !isCurrent()) return
    const fileName = filePath.split('/').pop()
    const fail = () => {
      if (isCurrent()) this.setData({ pdfStatusText: 'PDF 分享失败，请重试。' })
    }
    if (typeof wx.shareFileMessage !== 'function') {
      if (typeof wx.showModal !== 'function') {
        wx.showToast({ title: '当前微信版本暂不支持分享 PDF。', icon: 'none' })
        return
      }
      try {
        wx.showModal({
          title: '分享项目报告 PDF',
          content: '当前微信版本不支持直接分享文件，可打开 PDF 后使用右上角菜单分享。',
          confirmText: '打开',
          success: ({ confirm }) => { if (confirm && isCurrent()) this.openReportPdf() },
          fail,
        })
      } catch (_) {
        fail()
      }
      return
    }
    try {
      wx.shareFileMessage({
        filePath,
        fileName,
        fail: (error) => {
          if (!isCurrent()) return
          if (this.reportPdfFileMissing(error)) this.clearMissingReportPdf(filePath, signature)
          else if (!/cancel/i.test(String(error?.errMsg || ''))) wx.showToast({ title: 'PDF 分享失败，请重试。', icon: 'none' })
        },
      })
    } catch (_) {
      fail()
    }
  },
})
