const { vibrate } = require('../../utils/haptics')
const { buildCableChart, buildSpeakerSpec } = require('./cable-chart')
const { strokePlot, circle, plotColors, resultCard } = require('../common/report-plot')
const { startMeasurement } = require('../../utils/performance')
const { drawAndExportReport } = require('../../utils/report-canvas')
const {
  getExportDimensions,
  roundedRect,
  strokeRoundedRect,
  wrapMeasuredText,
  drawLines,
  drawText,
  fontString,
} = require('../../utils/report-drawing')
const { openReportSheet, prepareResultReport } = require('../common/report-sheet')
const nativeImagePreview = require('../native-image-preview')
const { getResultImageTheme } = require('../result-image-theme')
const {
  isPageContextCurrent,
  saveGeneratedImage,
  shareGeneratedImage,
} = require('../../utils/report-image-actions')

const REPORT_CANVAS_ID = 'resultReportCanvas'
const REPORT_WIDTH = 750
const PREVIEW_CLOSE_DURATION = 320
const SIDE_MARGIN = 44
const CARD_WIDTH = REPORT_WIDTH - (SIDE_MARGIN * 2)
const CARD_PADDING = 28
const CONTENT_WIDTH = CARD_WIDTH - (CARD_PADDING * 2)
const WARNING = {
  light: {
    warning: '#fff8ea', warningText: '#80530f', warningBorder: '#f0d7aa',
    chip: '#fff3df', chipBorder: 'rgba(154,91,0,.2)', chipText: '#9a5b00',
  },
  dark: {
    warning: 'rgba(255,179,64,.16)', warningText: '#ffb340', warningBorder: '#ffb340',
    chip: 'rgba(255,179,64,.16)', chipBorder: '#ffb340', chipText: '#ffb340',
  },
}

function buildCableReportPayload(state = {}) {
  const result = state.result
  if (!result) return null

  const isConstant = result.type === 'constant'
  const powerText = isConstant ? state.constantPowerText : state.professionalPowerText
  const environment = isConstant
    ? state.environments?.[state.environmentIndex]?.label || '—'
    : ''
  const parameters = [
    ['输入总功率', `${powerText} W`],
    ['最远单程距离', `${result.distanceMeters} m`],
    ...(isConstant ? [['敷设环境', environment]] : []),
    ['设计带载功率', `${result.designPowerW} W`],
  ]
  const chart = buildCableChart(state, result)
  if (!chart && isConstant) parameters.push(['采用档位', `${result.distanceBracket} / ${result.powerBracket || '表外'}`])
  const outdoor = isConstant && state.environmentIndex === 1
  const speaker = buildSpeakerSpec(result)
  const caption = chart && `总功率 ${powerText} W → 设计带载 ${result.designPowerW} W → 查表 ${isConstant ? result.powerBracket : chart.bracket + ' W'} 档\n`
    + (chart.marker.length > 10 ? chart.marker + ' · ' : '')
    + (isConstant ? '距离档 ' + result.distanceBracket : '专业音箱线')
    + (outdoor ? ' · 室外加粗' : '')

  return {
    title: '线材选型',
    chart, caption, outdoor,
    primary: chart && isConstant ? 'RVV 2×' + result.selectedArea : speaker ? speaker.conductor : result.spec,
    unit: chart && isConstant ? 'mm²' : speaker ? speaker.name : '',
    facts: [
      isConstant ? ['公式校核下限', result.formulaMinimumArea, 'mm²'] : ['线材载流量', result.currentA || '—', 'A'],
      ...(chart ? [] : [['设计带载', result.designPowerW, 'W']]),
      isConstant ? ['环境', environment, ''] : ['单程距离', result.distanceMeters, 'm'],
    ],
    area: result.selectedArea,
    distance: result.distanceMeters + ' m',
    distanceBracket: result.distanceBracket,
    axisLabel: isConstant ? '单程距离 (m)' : '设计带载功率 (W)',
    status: result.status,
    primaryLabel: result.isWithinStandard ? '推荐线材' : '工程复核用选型参考',
    spec: result.spec,
    description: !result.isWithinStandard && result.indoorArea
      ? `按 ${result.distanceBracket} / ${result.powerBracket} 档查表，所示为室内规格，室外加粗后超出常用规格范围。`
      : result.description,
    parameters,
    warnings: [...(result.warnings || [])],
  }
}


function buildCableReportLayout(context, payload) {
  const layout = { sections: [], height: 0 }
  let y = 16
  const { chart, primary, unit, facts } = payload
  const size = unit ? 78 : 60
  const specLines = wrapMeasuredText(context, primary, 618, size, 'bold')
  const unitX = (unit === 'mm²' ? 70 : 80) + context.measureText(specLines[0]).width
  const unitSize = unit === 'mm²' ? 34 : 30
  context.font = fontString(unitSize, 500)
  const wrapUnit = unit && unitX + context.measureText(unit).width > 684
  const plotTop = y + 302 + (wrapUnit ? 46 : 0)
  let caption = [], captionMainCount = 0
  if (chart) {
    const [chain, meta] = payload.caption.split('\n')
    context.font = fontString(24, 600)
    const main = wrapMeasuredText(context,
      context.measureText(chain).width > 618 ? chain.replace(' → 查表 ', ' \n→ 查表 ') : chain, 618, 24, 600)
    captionMainCount = main.length
    caption = [...main, ...wrapMeasuredText(context, meta, 618, 24, 400)]
  }
  const description = chart ? [] : wrapMeasuredText(context, payload.description, 618, 26, 400)
  if (!chart && payload.distanceBracket) {
    description.push(...wrapMeasuredText(context,
      '最远单程距离 ' + payload.distance + ' · 距离档 ' + payload.distanceBracket, 618, 26, 400))
  }
  const factsY = chart
    ? plotTop + 336 + (chart.truncated ? 44 : 0) + caption.length * 40
    : y + (unit ? 112 : 98) + (wrapUnit ? 46 : 0) + specLines.length * 76 + description.length * 38 + 34
  const columns = facts.map(([label, value, suffix], i) => {
    const width = chart ? 294 : [234, 188, 140][i]
    context.font = fontString(26, 500)
    const gap = suffix ? context.measureText(suffix).width + 8 : 0
    const lines = wrapMeasuredText(context, value, width - gap, 34, 'bold')
    return { label, lines, suffix, x: (chart ? [66, 390] : [66, 328, 538])[i], offset: context.measureText(lines[lines.length - 1]).width + 4 }
  })
  const factsBottom = factsY + 100 + Math.max(...columns.map(col => col.lines.length)) * 48
    + (!chart && payload.area ? 48 : 0)
  const warningLines = payload.warnings.map(warning => wrapMeasuredText(context, '• ' + warning, 558, 24, 400))
  const warningHeight = warningLines.length
    ? 86 + warningLines.reduce((sum, lines) => sum + 14 + lines.length * 36, 0) : 0
  const height = factsBottom - y + warningHeight + (warningHeight ? 20 : 0)
  layout.sections.push({
    type: 'chart', y, height, factsBottom, warningLines, warningHeight, size, specLines, unitX, unitSize, wrapUnit, plotTop, caption, captionMainCount, description, factsY, columns,
  })
  y += height + 28
  if (chart) {
    const lines = [payload.status + ' · 单芯截面积 ' + payload.area + ' mm²']
    if (payload.distanceBracket) {
      lines.push(payload.outdoor ? '室外线芯截面积比室内增加约 1 mm²。' : '线材规格只能选大，不能选小。')
    } else {
      lines.push('设计带载功率为音箱总功率的 1.5 倍。', '该规格最长适用于 100 m。')
    }
    layout.sections.push({ type: 'notes', y, lines })
    y += lines.length * 38 + 26
  }

  const labelWidth = 228
  const columnGap = 16
  const valueWidth = CONTENT_WIDTH - 48 - labelWidth - columnGap
  const parameterRows = payload.parameters.map(([label, value]) => {
    const labelLines = wrapMeasuredText(context, label, labelWidth, 26, 'bold')
    const valueLines = wrapMeasuredText(context, value, valueWidth, 26, 500)
    const lineCount = Math.max(labelLines.length, valueLines.length)
    return { labelLines, valueLines, lineHeight: 36, height: (lineCount * 36) + 28 }
  })
  const parameterTitleLines = wrapMeasuredText(context, '输入参数', CONTENT_WIDTH, 32, 'bold')
  const parameterTitleHeight = (parameterTitleLines.length * 40) + 10
  const parameterCardHeight = parameterRows.reduce((total, row) => total + row.height, 0)
  layout.sections.push({
    type: 'parameters', y, height: parameterTitleHeight + parameterCardHeight,
    titleLines: parameterTitleLines,
    cardY: y + parameterTitleHeight,
    cardHeight: parameterCardHeight,
    labelX: SIDE_MARGIN + 24,
    valueX: SIDE_MARGIN + 24 + labelWidth + columnGap,
    parameterRows,
  })
  y += parameterTitleHeight + parameterCardHeight + 18

  layout.height = Math.ceil(y + 28)
  return layout
}

function drawCableReport(context, payload, layout, theme = 'light') {
  const colors = { ...plotColors(theme), ...WARNING[theme] }
  context.setFillStyle(colors.background)
  context.fillRect(0, 0, REPORT_WIDTH, layout.height)

  layout.sections.forEach((section) => {
    if (section.type === 'chart') {
      const { chart, unit } = payload
      const { y, height, size, unitSize, unitX, wrapUnit, plotTop, caption, factsY, columns } = section
      resultCard(context, y, height, colors)
      drawText(context, payload.primaryLabel, 66, y + 68, 32, colors.text, 'bold')
      const specY = y + (unit ? 178 : 164)
      drawLines(context, section.specLines, 66, specY, 76, size, colors.accent, 'bold')
      if (unit) drawText(context, unit, wrapUnit ? 66 : unitX, specY + (wrapUnit ? 46 : 0), unitSize, colors.secondary, 500)
      if (chart) {
        const bottom = plotTop + 216
        const px = percent => 142 + percent * 5.26
        const py = percent => bottom - percent * 2.16
        drawText(context, '单芯截面积 (mm²)', 66, plotTop - 56, 24, colors.secondary, 400)
        chart.ticks.forEach(tick => {
          strokePlot(context, [[142, py(tick.position)], [668, py(tick.position)]], colors.divider, 2)
          drawText(context, tick.area, 126, py(tick.position) + 8, 22,
            tick.active ? colors.accent : colors.secondary, tick.active ? 'bold' : 400, 'right')
        })
        const points = []
        context.setFillStyle(colors.soft)
        chart.steps.forEach(step => {
          const left = px(step.left)
          const right = px(step.left + step.width)
          const top = py(step.height)
          context.fillRect(left, top, right - left, bottom - top)
          points.push([left, top - 2], [right, top - 2])
        })
        strokePlot(context, points, colors.accent, 4)
        strokePlot(context, [[142, bottom], [668, bottom]], colors.tertiary, 2)
        context.setLineDash([6, 4], 0)
        strokePlot(context, [[px(chart.x), bottom], [px(chart.x), py(chart.y)]], colors.accent, 3)
        context.setLineDash([], 0)
        circle(context, px(chart.x), py(chart.y) - 2, 12, colors.accent)
        if (chart.marker.length <= 10) drawText(context, chart.marker,
          chart.labelAtStart ? 142 : px(chart.x) - 4, py(chart.labelY) - 26,
          28, colors.accent, 'bold', chart.labelAtStart ? 'left' : 'right')
        chart.axis.forEach(tick => drawText(context, tick.limit, px(tick.position), bottom + 34,
          22, colors.secondary, 400, tick.position === 100 ? 'right' : 'center'))
        drawText(context, payload.axisLabel, 684, bottom + 72, 24, colors.secondary, 400, 'right')
        if (chart.truncated) drawText(context, '超过 ' + chart.steps[chart.steps.length - 1].limit + ' m 的室外规格需工程复核。',
          66, bottom + 120, 26, colors.secondary, 400)
        const captionY = bottom + 128 + (chart.truncated ? 44 : 0)
        drawLines(context, caption.slice(0, section.captionMainCount), 66, captionY, 34, 24, colors.text, 600)
        drawLines(context, caption.slice(section.captionMainCount), 66, captionY + section.captionMainCount * 34,
          34, 24, colors.secondary, 400)
      } else {
        context.font = fontString(26, 'bold')
        const chipWidth = context.measureText(payload.status).width + 34
        roundedRect(context, 684 - chipWidth, y + 34, chipWidth, 48, 24, colors.chip)
        strokeRoundedRect(context, 684 - chipWidth, y + 34, chipWidth, 48, 24, colors.chipBorder)
        drawText(context, payload.status, 667, y + 68, 26, colors.chipText, 'bold', 'right')
        drawLines(context, section.description, 66, specY + 56 + (wrapUnit ? 46 : 0) + (section.specLines.length - 1) * 76, 38, 26, colors.secondary, 400)
        if (payload.area) drawText(context, '单芯截面积 ' + payload.area + ' mm²', 66, section.factsBottom - 38, 26, colors.secondary, 400)
      }
      strokePlot(context, [[66, factsY], [684, factsY]], colors.divider, 2)
      columns.forEach(({ label, lines, suffix, x, offset }) => {
        drawText(context, label, x, factsY + 54, 26, colors.secondary, 400)
        drawLines(context, lines, x, factsY + 108, 48, 34, colors.text, 'bold')
        if (suffix) drawText(context, suffix, x + offset, factsY + 108 + (lines.length - 1) * 48, 26, colors.secondary, 500)
      })
      if (section.warningHeight) {
        const cardY = section.factsBottom - 12
        roundedRect(context, 66, cardY, 618, section.warningHeight, 32, colors.warning)
        strokeRoundedRect(context, 66, cardY, 618, section.warningHeight, 32, colors.warningBorder)
        drawText(context, '工程复核条件', 96, cardY + 54, 28, colors.warningText, 'bold')
        let baseline = cardY + 102
        section.warningLines.forEach(lines => {
          drawLines(context, lines, 96, baseline, 36, 24, colors.warningText, 400)
          baseline += lines.length * 36 + 14
        })
      }
      return
    }

    if (section.type === 'notes') {
      drawLines(context, section.lines, 66, section.y + 26, 38, 26, colors.secondary, 400)
      return
    }

    if (section.type === 'parameters') {
      drawLines(context, section.titleLines, SIDE_MARGIN, section.y + 32, 40, 32, colors.text, 'bold')
      roundedRect(context, SIDE_MARGIN, section.cardY, CARD_WIDTH, section.cardHeight, 22, colors.surface)
      strokeRoundedRect(context, SIDE_MARGIN, section.cardY, CARD_WIDTH, section.cardHeight, 22, colors.divider)
      let rowY = section.cardY
      section.parameterRows.forEach((row, index) => {
        drawLines(context, row.labelLines, section.labelX, rowY + 14 + 26,
          row.lineHeight, 26, colors.secondary, 'bold')
        drawLines(context, row.valueLines, section.valueX, rowY + 14 + 26,
          row.lineHeight, 26, colors.text, 500)
        rowY += row.height
        if (index < section.parameterRows.length - 1) {
          context.beginPath()
          context.moveTo(SIDE_MARGIN + 18, rowY)
          context.lineTo(SIDE_MARGIN + CARD_WIDTH - 18, rowY)
          context.setStrokeStyle(colors.divider)
          context.setLineWidth(1)
          context.stroke()
        }
      })
      return
    }

  })
}

function cancelReportPreviewClose(page) {
  if (page._reportPreviewCloseTimer != null) clearTimeout(page._reportPreviewCloseTimer)
  page._reportPreviewCloseTimer = null
}

function buildReportSignature(record) {
  return record ? [record.module, record.title, record.summary, record.resultText].join('|') : ''
}

function createCableReportMethods() {
  return {
    getResultReportSignature(record = this.getRecordPayload()) {
      return buildReportSignature(record)
    },

    finishResultReportGeneration(revision, changes = {}) {
      if (this.resultReportRevision !== revision) return
      if (!this.data.cablePreviewState && typeof wx.hideLoading === 'function') wx.hideLoading()
      this.resultReportPendingSignature = ''
      const updates = { isGeneratingResultReport: false, ...changes }
      if (this.data.cablePreviewState) updates.cablePreviewState = changes.resultReportPreviewVisible ? '' : 'error'
      if (changes.resultReportPreviewVisible) {
        cancelReportPreviewClose(this)
        updates.resultReportPreviewClosing = false
      }
      this.setData(updates, () => {
        if (changes.resultReportPreviewVisible) this.updateResultReportPreviewLayout()
      })
    },

    prepareResultReport,

    generateResultReportImage(event) {
      const prepare = event?.prepare
      if (event?.type === 'tap') {
        if (!this.data.canUseResultActions || this.data.resultReportPreviewClosing) return
        if (this.data.resultReportPreviewVisible) {
          if (this.data.cablePreviewState !== 'error') return
          this.setData({ cablePreviewState: 'loading' }, () => {
            if (this.data.resultReportPreviewVisible && !this.data.resultReportPreviewClosing) this.generateResultReportImage()
          })
          return
        }
        vibrate('light')
        openReportSheet(this, {
          resultReportPreviewVisible: true, resultReportPreviewClosing: false, cablePreviewState: 'loading',
        })
        return
      }
      const inSheet = Boolean(this.data.cablePreviewState)
      if (!prepare && typeof this.flushInputCalculation === 'function') this.flushInputCalculation()
      const record = this.getRecordPayload()
      const payload = buildCableReportPayload(this.data)
      if (!payload || !record || this.data.inputPending
        || (!prepare && (this.data.isGeneratingResultReport || this.data.isCheckingResultReportCache))) {
        if (prepare) return
        if (inSheet) this.setData({ cablePreviewState: 'error' })
        if (!payload || !record) wx.showToast({ title: '暂无可生成的选型结果', icon: 'none' })
        return
      }

      const signature = this.getResultReportSignature(record)
      const theme = getResultImageTheme()
      const inputRevision = this._inputRevision || 0
      const reopeningPreview = this.data.resultReportPreviewVisible && this.data.resultReportPreviewClosing
      const wasPreviewVisible = Boolean(this.data.resultReportPreviewVisible)
      cancelReportPreviewClose(this)
      this._reportPreviewLayoutRevision = (this._reportPreviewLayoutRevision || 0) + 1
      if (!prepare && this.data.resultReportImagePath && this.resultReportSignature === signature
        && this._resultReportImageTheme === theme) {
        const cachedPath = this.data.resultReportImagePath
        const revision = (this.resultReportRevision || 0) + 1
        this.resultReportRevision = revision
        this._reportCacheCheckRevision = revision
        this.setData({
          isCheckingResultReportCache: true,
          resultReportPreviewVisible: inSheet || reopeningPreview,
          resultReportPreviewClosing: false,
        }, () => {
          const cacheCheckCurrent = () => !this._isUnloaded
            && this._reportCacheCheckRevision === revision
            && this.resultReportRevision === revision
            && (this._inputRevision || 0) === inputRevision
            && this.getResultReportSignature(this.getRecordPayload()) === signature
          const retryWithCurrentTheme = () => {
            if (!cacheCheckCurrent()) return
            this._reportCacheCheckRevision = 0
            this.setData({ isCheckingResultReportCache: false }, () => {
              if (!this._isUnloaded && this.resultReportRevision === revision
                && (this._inputRevision || 0) === inputRevision
                && this.getResultReportSignature(this.getRecordPayload()) === signature) {
                this.generateResultReportImage()
              }
            })
          }
          const showCached = () => {
            if (!cacheCheckCurrent()) return
            if (getResultImageTheme() !== theme) return retryWithCurrentTheme()
            this._reportCacheCheckRevision = 0
            cancelReportPreviewClose(this)
            this.setData({ isCheckingResultReportCache: false, cablePreviewState: '', resultReportPreviewVisible: true, resultReportPreviewClosing: false }, () => {
              if (!wasPreviewVisible && this.resultReportRevision === revision
                && (this._inputRevision || 0) === inputRevision
                && this.getResultReportSignature(this.getRecordPayload()) === signature
                && isPageContextCurrent(this)) vibrate('light')
              this.updateResultReportPreviewLayout()
            })
          }
          const regenerate = () => {
            if (!cacheCheckCurrent()) return
            this._reportCacheCheckRevision = 0
            this.resultReportSignature = ''
            this.setData({
              isCheckingResultReportCache: false,
              resultReportImagePath: '',
              resultReportPreviewVisible: inSheet,
              resultReportPreviewClosing: false,
            }, () => {
              if (!this._isUnloaded && this.resultReportRevision === revision
                && (this._inputRevision || 0) === inputRevision
                && this.getResultReportSignature(this.getRecordPayload()) === signature) {
                this.generateResultReportImage()
              }
            })
          }
          try {
            const fileSystem = typeof wx.getFileSystemManager === 'function' ? wx.getFileSystemManager() : null
            if (!fileSystem || typeof fileSystem.access !== 'function') return showCached()
            fileSystem.access({ path: cachedPath, success: showCached, fail: regenerate })
          } catch (error) {
            regenerate()
          }
        })
        return
      }
      if (typeof wx.createCanvasContext !== 'function'
        || typeof wx.canvasToTempFilePath !== 'function') {
        if (prepare) return
        if (inSheet) this.setData({ cablePreviewState: 'error' })
        wx.showToast({ title: '当前微信版本暂不支持生成图片', icon: 'none' })
        return
      }

      let measureContext
      let layout
      try {
        measureContext = wx.createCanvasContext(REPORT_CANVAS_ID, this)
        layout = buildCableReportLayout(measureContext, payload)
      } catch (error) {
        if (prepare) return
        if (inSheet) this.setData({ cablePreviewState: 'error' })
        wx.showToast({ title: '图片生成失败，请重试', icon: 'none' })
        return
      }

      const drawing = {
        canvasId: REPORT_CANVAS_ID,
        width: REPORT_WIDTH,
        height: layout.height,
        draw: (context) => {
          const finishDrawing = startMeasurement('线材选型/结果图绘制')
          drawCableReport(context, payload, layout, theme)
          finishDrawing({ height: layout.height })
        },
        getExportOptions: () => getExportDimensions(layout.height),
        startExportMeasurement: (dimensions) => startMeasurement('线材选型/结果图导出', dimensions),
      }
      if (prepare) return drawing
      const revision = (this.resultReportRevision || 0) + 1
      this.resultReportRevision = revision
      this.resultReportPendingSignature = signature
      cancelReportPreviewClose(this)
      this.setData({
        resultReportCanvasWidth: REPORT_WIDTH,
        resultReportCanvasHeight: layout.height,
        isGeneratingResultReport: true,
        resultReportPreviewVisible: inSheet,
        resultReportPreviewClosing: false,
      }, () => {
        if (this.resultReportRevision !== revision) return
        const generationCurrent = () => !this._isUnloaded
          && this.resultReportRevision === revision
          && (this._inputRevision || 0) === inputRevision
          && this.getResultReportSignature(this.getRecordPayload()) === signature
        const isCurrent = () => {
          if (!generationCurrent()) return false
          if (getResultImageTheme() === theme) return true
          this.finishResultReportGeneration(revision)
          return false
        }
        if (!inSheet && typeof wx.showLoading === 'function') wx.showLoading({ title: '正在生成图片', mask: true })
        try {
          drawAndExportReport(this, {
            ...drawing,
            isCurrent,
            onSuccess: (tempFilePath) => {
              if (!isCurrent()) return
              this.resultReportSignature = signature
              this._resultReportImageTheme = theme
              this.finishResultReportGeneration(revision, {
                resultReportImagePath: tempFilePath,
                resultReportPreviewVisible: true,
              })
              if (this.resultReportRevision === revision && !this.resultReportPendingSignature
                && isPageContextCurrent(this)) vibrate('medium')
            },
            onFailure: () => {
              if (!isCurrent()) return
              this.finishResultReportGeneration(revision)
              wx.showToast({ title: '图片生成失败，请重试', icon: 'none' })
            },
          })
        } catch (error) {
          if (!isCurrent()) return
          this.finishResultReportGeneration(revision)
          wx.showToast({ title: '图片生成失败，请重试', icon: 'none' })
        }
      })
    },

    hideResultReportPreview() {
      this._reportPreparation = null
      nativeImagePreview.cancel(this)
      cancelReportPreviewClose(this)
      this._reportPreviewLayoutRevision = (this._reportPreviewLayoutRevision || 0) + 1
      this._reportCacheCheckRevision = 0
      return {
        resultReportPreviewVisible: false,
        resultReportPreviewClosing: false,
        resultReportPreviewStyle: '',
        cablePreviewState: '',
        isGeneratingResultReport: false,
        isCheckingResultReportCache: false,
      }
    },

    invalidateResultReportPreview() {
      const hidden = this.hideResultReportPreview()
      this.resultReportSignature = ''
      return {
        ...hidden,
        resultReportImagePath: '',
      }
    },

    updateResultReportPreviewLayout() {
      const path = this.data.resultReportImagePath
      const signature = this.resultReportSignature
      if (!this._pageVisible || this._isUnloaded || !this.data.resultReportPreviewVisible
        || this.data.resultReportPreviewClosing || !path || !signature) return false
      this._reportPreviewLayoutRevision = (this._reportPreviewLayoutRevision || 0) + 1
      if (this.data.resultReportPreviewStyle) this.setData({ resultReportPreviewStyle: '' })
      return true
    },
    closeResultReportPreview(immediate) {
      if (!this.data.resultReportPreviewVisible
        || (this.data.resultReportPreviewClosing && immediate !== true)) return false
      nativeImagePreview.cancel(this)
      this._reportPreparation = null
      if (this.data.cablePreviewState) {
        this.resultReportRevision = (this.resultReportRevision || 0) + 1
        this.resultReportPendingSignature = ''
      }
      if (immediate !== true && this._pageVisible && !this._isUnloaded && isPageContextCurrent(this)) vibrate('light')
      if (immediate === true || !this._pageVisible || this._isUnloaded) {
        this.setData(this.hideResultReportPreview())
        return true
      }
      const closingRevision = this._reportPreviewLayoutRevision = (this._reportPreviewLayoutRevision || 0) + 1
      this._reportCacheCheckRevision = 0
      this.setData({ resultReportPreviewClosing: true }, () => {
        if (closingRevision !== this._reportPreviewLayoutRevision
          || !this.data.resultReportPreviewVisible || !this.data.resultReportPreviewClosing) return
        const timer = setTimeout(() => {
          if (this._reportPreviewCloseTimer !== timer || closingRevision !== this._reportPreviewLayoutRevision
            || !this.data.resultReportPreviewVisible || !this.data.resultReportPreviewClosing) return
          this._reportPreviewCloseTimer = null
          this.setData(this.hideResultReportPreview())
        }, PREVIEW_CLOSE_DURATION)
        this._reportPreviewCloseTimer = timer
      })
      return true
    },

    preventTouchMove() {},

    stopTap() {},

    previewResultReportImage() {
      const path = this.data.resultReportImagePath
      if (!path || !this.data.resultReportPreviewVisible || this.data.resultReportPreviewClosing
        || !this._pageVisible || this._isUnloaded) return false
      const signature = this.getResultReportSignature(this.getRecordPayload())
      if (!signature || signature !== this.resultReportSignature) {
        this.setData(this.invalidateResultReportPreview())
        return false
      }
      return nativeImagePreview.preview(this, path,
        () => this.setData(this.hideResultReportPreview()))
    },

    shareResultReportImage() {
      const path = this.data.resultReportImagePath
      if (!path || !this.data.resultReportPreviewVisible || this.data.resultReportPreviewClosing
        || !this._pageVisible || this._isUnloaded) return false
      return nativeImagePreview.share(this, path, shareGeneratedImage,
        () => this.setData(this.hideResultReportPreview()))
    },

    saveResultReportImage() {
      const path = this.data.resultReportImagePath
      if (!path || !this.data.resultReportPreviewVisible || this.data.resultReportPreviewClosing
        || !this._pageVisible || this._isUnloaded) return false
      const signature = this.resultReportSignature
      const inputRevision = this._inputRevision || 0
      saveGeneratedImage(path, {
        isCurrent: () => this._pageVisible && !this._isUnloaded
          && (this._inputRevision || 0) === inputRevision
          && this.data.resultReportImagePath === path
          && this.resultReportSignature === signature
          && this.getResultReportSignature(this.getRecordPayload()) === signature,
      })
      return true
    },
  }
}

module.exports = {
  buildCableReportLayout,
  buildCableReportPayload,
  buildReportSignature,
  createCableReportMethods,
  drawCableReport,
  wrapMeasuredText,
}
