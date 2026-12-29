'use strict'

const {
  REPORT_WIDTH,
  drawText,
  drawLines,
  wrapMeasuredText,
  getExportDimensions,
} = require('../../../utils/report-drawing')
const { drawAndExportReport } = require('../../../utils/report-canvas')
const { startMeasurement } = require('../../../utils/performance')
const { plotColors, resultCard } = require('../../common/report-plot')
const { HEAT_COLORS } = require('./field')

const REPORT_CANVAS_ID = 'resultReportCanvas'
const COMPONENT_REPORT_CANVAS_ID = 'coverageReport'
const CARD_X = 32
const CARD_WIDTH = REPORT_WIDTH - CARD_X * 2
const CONTENT_X = 54
const CONTENT_WIDTH = CARD_WIDTH - 44

function formatNumber(value, digits = 1) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—'
  return Number(value).toFixed(digits)
}

function formatCompact(value) {
  return formatNumber(value).replace(/\.0$/, '')
}

function buildCoverageReportLayout(context, payload) {
  const mapCardY = 92
  const mapImageX = 46
  const mapImageY = 106
  const mapImageWidth = 658
  const mapImageHeight = Math.round(mapImageWidth * payload.heatHeight / payload.heatWidth)
  const legendY = mapImageY + mapImageHeight + 10
  const mapCardHeight = legendY + 144 - mapCardY
  const roomY = mapCardY + mapCardHeight + 16
  const powerText = `${payload.powerLabel}（${payload.systemLevelText}）`
  const powerLines = wrapMeasuredText(context, powerText, CONTENT_WIDTH - 146, 18, 'bold')
  const roomHeight = 148 + (powerLines.length - 1) * 22
  const roomValues = [
    ['场地尺寸', `${formatNumber(payload.scene.length)} × ${formatNumber(payload.scene.width)} m`],
    ['前排 · 后排', `${formatNumber(payload.scene.front)} · ${formatNumber(payload.scene.rear)} m`],
    ['耳高', `${formatNumber(payload.scene.ear)} m`],
  ]
  const roomColumns = [CONTENT_X, CONTENT_X + 218, CONTENT_X + 436]
  const footerText = '0 dB 以每只音箱的额定功率为基准 · 自由场估算，未计混响与相位干涉'
  const footerLines = wrapMeasuredText(context, footerText, CARD_WIDTH - 48, 16, 400)
  const footerY = roomY + roomHeight + 38
  const footerHeight = (footerLines.length - 1) * 22 + 28

  return {
    height: Math.ceil(footerY + footerHeight),
    mapCardY,
    mapCardHeight,
    mapImageX,
    mapImageY,
    mapImageWidth,
    mapImageHeight,
    legendY,
    roomY,
    roomHeight,
    roomValues,
    roomColumns,
    powerLines,
    footerY,
    footerLines,
  }
}

function drawCoverageReport(context, payload, layout, theme = 'light') {
  const colors = plotColors(theme)
  const { scene, metrics } = payload
  const total = metrics.total && metrics.total !== '—' ? `${metrics.total} dB` : '—'

  context.setFillStyle(colors.background)
  context.fillRect(0, 0, REPORT_WIDTH, layout.height)
  drawText(context, '声场覆盖模拟', CARD_X, 64, 34, colors.text, 'bold')
  drawText(context, '观众区达标率', 556, 60, 18, colors.secondary, 400, 'right')
  drawText(context, metrics.coverage || '—', CARD_X + CARD_WIDTH, 64, 34, colors.accent, 'bold', 'right')

  resultCard(context, layout.mapCardY, layout.mapCardHeight, colors)
  context.drawImage(payload.heatPath, layout.mapImageX, layout.mapImageY,
    layout.mapImageWidth, layout.mapImageHeight)
  // 微信导出时指定较小高度可能压缩整层，绘制时再裁掉底部控件。
  context.drawImage(payload.overlayPath, 0, 0, payload.heatWidth, payload.heatHeight,
    layout.mapImageX, layout.mapImageY,
    layout.mapImageWidth, layout.mapImageHeight)

  const legendX = CONTENT_X
  const legendWidth = CONTENT_WIDTH
  const legendBarY = layout.legendY
  const segmentWidth = legendWidth / HEAT_COLORS.length
  HEAT_COLORS.forEach((color, index) => {
    context.setFillStyle(color)
    context.fillRect(legendX + index * segmentWidth, legendBarY, segmentWidth + 0.5, 12)
  })
  const targetX = legendX + legendWidth * 6 / 16
  context.setStrokeStyle(colors.text)
  context.setLineWidth(2)
  context.beginPath()
  context.moveTo(targetX, legendBarY - 3)
  context.lineTo(targetX, legendBarY + 15)
  context.stroke()
  drawText(context, `<${formatCompact(scene.target - 15)}`, legendX, legendBarY + 32, 14, colors.secondary, 400)
  drawText(context, `目标 ${formatCompact(scene.target)} dB`, targetX, legendBarY + 32, 14, colors.text, 'bold', 'center')
  drawText(context, `≥${formatCompact(scene.target + 27)}`, legendX + legendWidth, legendBarY + 32, 14, colors.secondary, 400, 'right')
  drawText(context, '每格 3 dB · 实线为目标', legendX, legendBarY + 56, 14, colors.secondary, 400)
  context.setFillStyle(colors.divider)
  context.fillRect(CONTENT_X, legendBarY + 74, CONTENT_WIDTH, 1)
  drawText(context, '听音点', CONTENT_X, legendBarY + 114, 18, colors.secondary, 400)
  drawText(context, total, CONTENT_X + 76, legendBarY + 114, 26, colors.text, 'bold')
  drawText(context, metrics.status || '无有效音箱', CONTENT_X + CONTENT_WIDTH, legendBarY + 114,
    19, colors.secondary, 400, 'right')

  resultCard(context, layout.roomY, layout.roomHeight, colors)
  layout.roomValues.forEach(([label, value], index) => {
    const x = layout.roomColumns[index]
    drawText(context, label, x, layout.roomY + 36, 16, colors.secondary, 400)
    drawText(context, value, x, layout.roomY + 67, 20, colors.text, 'bold')
  })
  context.setFillStyle(colors.divider)
  context.fillRect(CONTENT_X, layout.roomY + 86, CONTENT_WIDTH, 1)
  drawText(context, '模拟输入功率', CONTENT_X, layout.roomY + 123, 17, colors.secondary, 400)
  drawLines(context, layout.powerLines, CONTENT_X + CONTENT_WIDTH, layout.roomY + 123,
    22, 18, colors.text, 'bold', 'right')

  drawLines(context, layout.footerLines, REPORT_WIDTH / 2, layout.footerY,
    22, 16, colors.secondary, 400, 'center')
}

function exportCoverageReport(panel, parentPage, callbacks) {
  const { isCurrent, onSuccess, onFailure } = callbacks
  if (!isCurrent()) return false
  const heatNode = panel._heatCanvasNode
  const overlayNode = panel._canvasNode
  const width = Number(heatNode && heatNode.width)
  const height = Number(heatNode && heatNode.height)
  const overlayWidth = Number(overlayNode && overlayNode.width)
  const overlayHeight = Number(overlayNode && overlayNode.height)
  const fail = message => {
    if (!isCurrent()) return
    if (panel.data.reportHeight) panel.setData({ reportHeight: 0 })
    onFailure(message)
  }
  if (!heatNode || !overlayNode || width <= 0 || height <= 0 || overlayWidth <= 0 || overlayHeight <= 0
    || typeof wx.canvasToTempFilePath !== 'function' || typeof wx.createCanvasContext !== 'function') {
    fail('声场画布暂不可用，请重试。')
    return false
  }

  const capture = (node, callback) => {
    wx.canvasToTempFilePath({
      canvas: node,
      x: 0,
      y: 0,
      width: Number(node.width),
      height: Number(node.height),
      destWidth: Number(node.width),
      destHeight: Number(node.height),
      fileType: 'png',
      quality: 1,
      success: ({ tempFilePath } = {}) => {
        if (!isCurrent()) return
        if (!tempFilePath) return fail('声场图层导出失败，请重试。')
        callback(tempFilePath)
      },
      fail: () => fail('声场图层导出失败，请重试。'),
    }, panel)
  }

  capture(heatNode, heatPath => capture(overlayNode, overlayPath => {
    if (!isCurrent()) return
    const scene = {
      length: panel._scene.length,
      width: panel._scene.width,
      front: panel._scene.front,
      rear: panel._scene.rear,
      ear: panel._scene.ear,
      target: panel._scene.target,
    }
    const payload = {
      scene,
      metrics: {
        coverage: panel._metrics.coverage,
        total: panel._metrics.total,
        status: panel._metrics.status,
      },
      heatPath,
      overlayPath,
      heatWidth: width,
      heatHeight: height,
      powerLabel: panel.data.powerLabel,
      systemLevelText: panel.data.systemLevelText,
      theme: panel.data.theme === 'dark' ? 'dark' : 'light',
    }
    let reportHeight
    let layout
    try {
      const measureContext = wx.createCanvasContext(REPORT_CANVAS_ID, parentPage)
      layout = buildCoverageReportLayout(measureContext, payload)
      reportHeight = layout.height
    } catch (error) {
      fail('声场报告排版失败，请重试。')
      return
    }
    panel.setData({ reportHeight }, () => {
      if (!isCurrent()) return
      try {
        drawAndExportReport(panel, {
          canvasId: COMPONENT_REPORT_CANVAS_ID,
          width: REPORT_WIDTH,
          height: reportHeight,
          draw: context => drawCoverageReport(context, payload, layout, payload.theme),
          getExportOptions: () => getExportDimensions(reportHeight),
          startExportMeasurement: dimensions => startMeasurement('声场覆盖/报告导出', dimensions),
          isCurrent,
          onSuccess: path => {
            if (!isCurrent()) return
            panel.setData({ reportHeight: 0 })
            onSuccess(path, reportHeight)
          },
          onFailure: () => fail('声场报告生成失败，请重试。'),
        })
      } catch (error) {
        fail('声场报告生成失败，请重试。')
      }
    })
  }))
  return true
}

module.exports = { exportCoverageReport, buildCoverageReportLayout, drawCoverageReport }
