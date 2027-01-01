const {
  getExportDimensions,
  roundedRect,
  strokeRoundedRect,
  drawText,
  fontString,
  wrapMeasuredText,
  drawLines,
} = require('../../utils/report-drawing')

const { buildSplChart } = require('./spl-chart')
const { plotColors, resultCard, strokePlot, circle } = require('../common/report-plot')
const SPL_REPORT_DESIGN_VERSION = 'spl-report-v6'
const REPORT_CANVAS_ID = 'resultReportCanvas'
const REPORT_WIDTH = 750
const SIDE_MARGIN = 44
const CARD_WIDTH = REPORT_WIDTH - (SIDE_MARGIN * 2)
const CARD_PADDING = 28
const CONTENT_WIDTH = CARD_WIDTH - (CARD_PADDING * 2)
// spl.wxss 中 .plot-area 的 380 × 84 SVG 控制点。
const SPL_CURVE = [
  [3.33, 3.67, 6.67, 6.49, 10, 8.93],
  [13.33, 11.38, 16.67, 13.44, 20, 15.27],
  [26.67, 18.94, 33.33, 21.76, 40, 24.2],
  [46.67, 26.65, 53.33, 28.71, 60, 30.54],
  [73.33, 34.21, 86.67, 37.03, 100, 39.47],
  [113.33, 41.92, 126.67, 43.98, 140, 45.81],
  [166.67, 49.48, 193.33, 52.3, 220, 54.75],
  [246.67, 57.19, 273.33, 59.25, 300, 61.08],
  [326.67, 62.92, 353.33, 64.53, 380, 66],
]

function buildSplReportPayload(state = {}) {
  const result = state.result
  if (!result || state.isCalculationPending) return null

  return {
    title: '声压级估算',
    result: { ...result, ...buildSplChart(result) },
    parameters: [
      ['音箱型号', result.model],
      ['音箱数量', `${result.speakerCount} 只`],
      ['测量距离', `${result.distanceMeters} m`],
      ['叠加方式', result.summationModeShortLabel || result.summationMode],
    ],
    distanceRows: Array.isArray(result.distanceRows) ? result.distanceRows : [],
  }
}

function buildSplReportSignature(record) {
  if (!record) return ''
  return `${SPL_REPORT_DESIGN_VERSION}|${[record.module, record.title, record.summary, record.resultText].join('|')}`
}

function buildSplReportLayout(context, payload) {
  const sections = []
  let y = 16

  const { result } = payload
  context.font = fontString(82, 'bold')
  const unitX = 73 + context.measureText(String(result.selectedSpl)).width
  context.font = fontString(30)
  const available = 684 - unitX - context.measureText('dB SPL').width - 52
  context.font = fontString(34, 'bold')
  const distance = '测量距离 ' + result.distanceMeters + ' m'
  const width = context.measureText(distance).width
  const lines = wrapMeasuredText(context, distance, 586, 34, 'bold')
  const distanceY = y + 178 + (width > available ? 44 : 0)
  const top = distanceY + 110 + (lines.length - 1) * 44 + (result.distanceMeters > 20 ? 44 : 0)
  const height = top - y + 836 + (result.speakerCount > 1 ? 52 : 0)
  sections.push({ type: 'curve', y, height, top, unitX, lines, width, distanceY })
  y += height + 26

  const labelWidth = 228
  const columnGap = 16
  const valueWidth = CONTENT_WIDTH - 48 - labelWidth - columnGap
  const parameterRows = payload.parameters.map(([label, value]) => {
    const labelLines = wrapMeasuredText(context, label, labelWidth, 26, 'bold')
    const valueLines = wrapMeasuredText(context, value, valueWidth, 26, 500)
    const lineCount = Math.max(labelLines.length, valueLines.length)
    return { labelLines, valueLines, lineHeight: 36, height: (lineCount * 36) + 28 }
  })
  const parameterTitleLines = wrapMeasuredText(context, '估算条件 · 自由场理论估算', CONTENT_WIDTH, 32, 'bold')
  const parameterTitleHeight = (parameterTitleLines.length * 40) + 10
  const parameterCardHeight = parameterRows.reduce((total, row) => total + row.height, 0)
  sections.push({
    type: 'parameters',
    y,
    height: parameterTitleHeight + parameterCardHeight,
    titleLines: parameterTitleLines,
    cardY: y + parameterTitleHeight,
    cardHeight: parameterCardHeight,
    labelX: SIDE_MARGIN + 24,
    valueX: SIDE_MARGIN + 24 + labelWidth + columnGap,
    parameterRows,
  })
  y += parameterTitleHeight + parameterCardHeight + 18

  const distanceTitleLines = wrapMeasuredText(context, '不同距离声压级', CONTENT_WIDTH, 32, 'bold')
  const distanceCellGap = 12
  const distanceCellWidth = (CONTENT_WIDTH - distanceCellGap) / 2
  const distanceRowLabelLines = payload.distanceRows.map(row => (
    wrapMeasuredText(context, `${row.distanceMeters} m`, distanceCellWidth - 36, 24, 'bold')
  ))
  const distanceCellHeight = 84 + (distanceRowLabelLines.some(lines => lines.length > 1) ? 32 : 0)
  const distanceRows = payload.distanceRows.map((row, index) => ({
    ...row,
    x: SIDE_MARGIN + CARD_PADDING + ((index % 2) * (distanceCellWidth + distanceCellGap)),
    y: y + (Math.floor(index / 2) * (distanceCellHeight + 8))
      + (distanceTitleLines.length * 40) + 10,
    width: distanceCellWidth,
    height: distanceCellHeight,
    labelLines: distanceRowLabelLines[index],
    valueLines: wrapMeasuredText(context, `${row.spl} dB SPL`, distanceCellWidth - 36, 30, 'bold'),
  }))
  const distanceGridHeight = Math.max(0,
    Math.ceil(distanceRows.length / 2) * (distanceCellHeight + 8) - 8)
  sections.push({
    type: 'distances',
    y,
    titleLines: distanceTitleLines,
    titleHeight: (distanceTitleLines.length * 40) + 10,
    rows: distanceRows,
    height: (distanceTitleLines.length * 40) + 10 + distanceGridHeight,
  })
  y += (distanceTitleLines.length * 40) + 10 + distanceGridHeight

  return { sections, height: Math.ceil(y + 28) }
}

function calculateSplReportHeight(payload, context) {
  return buildSplReportLayout(context, payload).height
}

function drawSplReport(context, payload, height, theme = 'light', preparedLayout) {
  const layout = preparedLayout || buildSplReportLayout(context, payload)
  const colors = plotColors(theme)
  context.setFillStyle(colors.background)
  context.fillRect(0, 0, REPORT_WIDTH, height || layout.height)

  layout.sections.forEach((section) => {
    if (section.type === 'curve') {
      const r = payload.result
      const { top, unitX, lines, width, distanceY } = section
      const dark = theme === 'dark'
      const ink = dark ? '#70baff' : '#1176e0'
      resultCard(context, section.y, top - section.y + 500, colors)
      resultCard(context, top + 524, section.height - (top - section.y + 524), colors)
      drawText(context, '理论声压级', 66, section.y + 68, 32, colors.text, 'bold')
      drawText(context, r.selectedSpl, 66, section.y + 171, 82, colors.accent, 'bold')
      drawText(context, 'dB SPL', unitX, section.y + 171, 30, colors.secondary, 400)
      drawLines(context, lines, 684, distanceY, 44, 34, colors.accent, 'bold', 'right')
      drawText(context, '距离曲线 · 1–20 m', 66, top - (r.distanceMeters > 20 ? 102 : 60), 28, colors.secondary, 400)
      if (r.distanceMeters > 20) {
        drawText(context, '当前测量距离超出曲线范围', 66, top - 62, 26, colors.secondary, 400)
      } else {
        const dot = 659 - Math.min(width, 586)
        circle(context, dot, distanceY - 12, 13, 'rgba(0,122,255,.12)')
        circle(context, dot, distanceY - 12, 7, colors.accent)
      }

      const bottom = top + 158
      const x = value => 102 + value * 546 / 380
      const y = value => top + value * 127 / 66
      const gradient = context.createLinearGradient(0, top, 0, bottom)
      gradient.addColorStop(0, dark ? 'rgba(57,156,255,.32)' : 'rgba(0,122,255,.2)')
      gradient.addColorStop(1, dark ? 'rgba(57,156,255,.025)' : 'rgba(0,122,255,.025)')
      for (const fill of [true, false]) {
        context.beginPath()
        context.moveTo(x(0), top)
        for (const [a, b, c, d, e, f] of SPL_CURVE) {
          context.bezierCurveTo(x(a), y(b), x(c), y(d), x(e), y(f))
        }
        if (fill) {
          context.lineTo(x(380), bottom)
          context.lineTo(x(0), bottom)
          context.closePath()
          context.setFillStyle(gradient)
          context.fill()
        } else {
          context.setStrokeStyle(ink)
          context.setLineWidth(4.8)
          context.stroke()
        }
      }
      strokePlot(context, [[102, bottom], [648, bottom]], colors.divider, 2)
      // 当前测点与页面一样压在普通点的上层。
      for (const point of [...r.plotPoints].sort((a, b) => Number(a.isSelected) - Number(b.isSelected))) {
        const { distanceMeters: d, standard, isSelected: active } = point
        const px = 102 + point.x * 5.46
        const py = y(point.y * 0.66)
        const stemX = d === 1 ? px - 6 : px
        if ((standard || d >= 4.5) && (d !== 1 || active)) {
          const start = py + (d === 1 ? 110 : d === 2 ? 72 : 4)
          if (active) context.setLineDash([6, 6], 0)
          strokePlot(context, [[stemX, start], [stemX, bottom]], active ? colors.accent : colors.divider, 2)
          if (active) context.setLineDash([], 0)
        }
        if (d === 2) strokePlot(context, [[px, py + 14], [px, py + 32]], active ? colors.accent : colors.divider, 2)
        if (active) {
          const radius = r.hasCustomPoint ? 13 : 12
          circle(context, px, py, radius + 8, dark ? 'rgba(113,186,255,.24)' : 'rgba(0,122,255,.16)')
          circle(context, px, py, radius, colors.surface)
          circle(context, px, py, radius - 4, colors.accent)
        } else {
          circle(context, px, py, 7, ink)
          circle(context, px, py, 3.4, colors.surface)
        }
        if (standard) {
          const offset = d === 2 ? 64 : d === 4 ? -24 : r.hasCustomPoint && d >= 8 ? -28 : -20
          drawText(context, point.spl, px + (d === 4 ? 12 : 0), py + offset,
            active ? 28 : 26, active ? colors.accent : colors.text, active ? 'bold' : 500, 'center')
        }
        if (point.showTick) drawText(context, d + (d === 20 ? ' m' : ''), px - (d === 1 || d === 20 ? 4 : 0),
          bottom + 38, active ? 28 : 26, active ? colors.accent : colors.secondary, active ? 'bold' : 400, 'center')
      }

      const facts = bottom + 72
      for (const y of [facts, facts + 134, facts + 516]) strokePlot(context, [[66, y], [684, y]], colors.divider, 2)
      const columns = [
        ['总额定功率', r.totalRatedPower + ' W', '听感', r.humanReference.level, '约 60 dB', '日常交谈'],
        ['灵敏度 (1 W/1 m)', r.sensitivityDb + ' dB', '会议参考', r.meetingReference.level, '约 80 dB', '明显偏响'],
        ['叠加增益', '+' + r.summationGainDb + ' dB', '', '', '约 100 dB', '高声压扩声'],
      ]
      columns.forEach(([label, value, caption, reference, level, scene], index) => {
        const left = [66, 375, 684][index]
        const align = ['left', 'center', 'right'][index]
        drawText(context, label, left, facts + 52, 26, colors.secondary, 400, align)
        drawText(context, value, left, facts + 98, 32, colors.text, 'bold', align)
        if (caption) {
          drawText(context, caption, left, facts + 186, 26, colors.secondary, 400, align)
          drawText(context, reference, left, facts + 232, 32, colors.text, 'bold', align)
        }
        drawText(context, level, left, facts + 438, 28, colors.text, 'bold', align)
        drawText(context, scene, left, facts + 480, 26, colors.secondary, 400, align)
      })
      drawText(context, '听感类比', 66, facts + 382, 28, colors.secondary, 400)
      drawText(context, r.soundScene, 684, facts + 382, 28, colors.text, 400, 'right')
      drawText(context, '会议门槛', 66, facts + 566, 28, colors.secondary, 400)
      drawText(context, '一级 ≥ 98 dB · 二级 ≥ 95 dB', 684, facts + 566, 28, colors.text, 400, 'right')
      if (r.speakerCount > 1) {
        drawText(context, '单只 ' + r.singleSelectedSpl + ' dB SPL', 66, facts + 618, 28, colors.secondary, 400)
        drawText(context, '数量翻倍约增 ' + (r.summationMode === 'coherent' ? 6 : 3) + ' dB',
          684, facts + 618, 28, colors.text, 400, 'right')
      }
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

    if (section.type === 'distances') {
      drawLines(context, section.titleLines, SIDE_MARGIN, section.y + 32, 40, 32, colors.text, 'bold')
      section.rows.forEach((row) => {
        const fill = row.isSelected ? colors.soft : colors.surface
        const stroke = row.isSelected ? colors.accent : colors.divider
        roundedRect(context, row.x, row.y, row.width, row.height, 22, fill)
        strokeRoundedRect(context, row.x, row.y, row.width, row.height, 22, stroke)
        const center = row.x + (row.width / 2)
        drawLines(context, row.labelLines, center, row.y + 30, 32, 24,
          colors.secondary, 'bold', 'center')
        drawLines(context, row.valueLines, center, row.y + row.height - 18, 40, 30,
          row.isSelected ? colors.accent : colors.text, 'bold', 'center')
      })
    }
  })
}

module.exports = {
  REPORT_CANVAS_ID,
  REPORT_WIDTH,
  SPL_REPORT_DESIGN_VERSION,
  buildSplReportLayout,
  buildSplReportPayload,
  buildSplReportSignature,
  calculateSplReportHeight,
  drawSplReport,
  getExportDimensions,
}
