const {
  REPORT_WIDTH,
  REPORT_COLORS,
  roundedRect,
  setText,
  drawText,
} = require('../../utils/report-drawing')
const { DARK_RESULT_COLORS } = require('../result-image-theme')
const { strokePlot, plotColors, circle, resultCard } = require('./report-plot')

const COLORS = {
  ...REPORT_COLORS,
  card: '#ffffff',
  warning: '#fff4e5',
  warningText: '#8a5700',
  tile: '#eef6ff',
  tileBorder: '#d6e5f4',
}
const LEFT = 44
const CONTENT_WIDTH = REPORT_WIDTH - (LEFT * 2)

function textValue(value) {
  return value == null ? '' : String(value)
}

function splitLabelValue(line) {
  const source = textValue(line)
  const fullWidthColon = source.indexOf('：')
  const asciiColon = source.indexOf(':')
  const colonIndex = fullWidthColon >= 0 ? fullWidthColon : asciiColon
  if (colonIndex < 0) return { label: '', value: source }
  return {
    label: source.slice(0, colonIndex).trim(),
    value: source.slice(colonIndex + 1).trim(),
  }
}

function findField(lines, label) {
  const match = lines.map(splitLabelValue).find((field) => field.label === label)
  return match ? match.value : ''
}

function getCanonicalResultNature(resultText) {
  const line = textValue(resultText).split(/\r?\n/)
    .find((item) => item.startsWith('结果性质：'))
  return line ? line.slice('结果性质：'.length).trim() : ''
}

function wrapText(context, text, maxWidth, size, weight = 400) {
  const source = textValue(text)
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) {
    throw new RangeError('无法生成增益结果图片：文本宽度无效。')
  }
  if (!context || typeof context.measureText !== 'function') {
    throw new TypeError('无法生成增益结果图片：缺少文本测量画布。')
  }

  setText(context, size, COLORS.text, weight)
  const lines = []
  source.split(/\r\n?|\n/).forEach((paragraph) => {
    if (!paragraph) {
      lines.push('')
      return
    }
    let line = ''
    const tokens = paragraph.match(/(?:[+-]?\d+(?:\.\d+)?\s*(?:dBFS|dBu|dB|V|W|Ω|ohm)(?![A-Za-z]))|\s+|./gu) || []
    const appendCharacter = (character) => {
      const candidate = line + character
      if (line && context.measureText(candidate).width > maxWidth) {
        lines.push(line.replace(/\s+$/, ''))
        line = character.replace(/^\s+/, '')
      } else {
        line = candidate
      }
    }
    tokens.forEach((token) => {
      if (/^\s+$/.test(token)) {
        if (line && context.measureText(line + token).width <= maxWidth) line += token
        return
      }
      if (line && context.measureText(line + token).width > maxWidth) {
        lines.push(line.replace(/\s+$/, ''))
        line = ''
      }
      if (context.measureText(token).width > maxWidth) {
        Array.from(token).forEach(appendCharacter)
      } else {
        line += token
      }
    })
    lines.push(line.replace(/\s+$/, ''))
  })
  return lines.length ? lines : ['']
}

function addTextLines(commands, lines, x, top, lineHeight, size, color,
  weight = 400, align = 'left') {
  lines.forEach((line, index) => {
    commands.push({
      type: 'text', text: line, x, y: top + size + (index * lineHeight),
      size, color, weight, align,
    })
  })
  return lines.length * lineHeight
}

function addSectionTitle(commands, context, title, y) {
  const lines = wrapText(context, title, CONTENT_WIDTH, 32, 650)
  return y + addTextLines(commands, lines, LEFT, y, 40,
    32, COLORS.text, 'bold', 'left') + 10
}

function addKeyValueRow(commands, context, label, value, y) {
  const innerX = LEFT + 24
  const innerWidth = CONTENT_WIDTH - 48
  const labelWidth = 228
  const columnGap = 16
  const valueWidth = innerWidth - labelWidth - columnGap
  const valueX = innerX + labelWidth + columnGap
  const labelLines = wrapText(context, label, labelWidth, 26, 650)
  const valueLines = wrapText(context, value || '\u2014', valueWidth, 26, 500)
  const lineHeight = 36
  const groupPadding = 14
  const textY = y + groupPadding
  addTextLines(commands, labelLines, innerX, textY,
    lineHeight, 26, COLORS.secondary, 650, 'left')
  addTextLines(commands, valueLines, valueX, textY,
    lineHeight, 26, COLORS.text, 500, 'left')
  return Math.max(labelLines.length, valueLines.length) * lineHeight
    + (groupPadding * 2)
}

function addRoundedCard(commands, x, y, width, height, fill, stroke) {
  commands.push({ type: 'roundRect', x, y, width, height, radius: 22, fill })
  if (stroke) {
    commands.push({
      type: 'roundRectStroke', x, y, width, height, radius: 22,
      color: stroke, lineWidth: 1,
    })
  }
}

function drawCard(context, command, color = command.color) {
  const { x, y, width, height, radius } = command
  const r = Math.min(radius, width / 2, height / 2)
  context.beginPath()
  context.moveTo(x + r, y)
  context.lineTo(x + width - r, y)
  context.quadraticCurveTo(x + width, y, x + width, y + r)
  context.lineTo(x + width, y + height - r)
  context.quadraticCurveTo(x + width, y + height, x + width - r, y + height)
  context.lineTo(x + r, y + height)
  context.quadraticCurveTo(x, y + height, x, y + height - r)
  context.lineTo(x, y + r)
  context.quadraticCurveTo(x, y, x + r, y)
  context.closePath()
  context.setStrokeStyle(color)
  context.setLineWidth(command.lineWidth)
  context.stroke()
}

function buildReportModel(payload, measureContext) {
  if (!payload || !Array.isArray(payload.lines)) {
    throw new TypeError('无法生成增益结果图片：输入内容无效。')
  }
  if (!measureContext || typeof measureContext.measureText !== 'function') {
    throw new TypeError('无法生成增益结果图片：缺少文本测量画布。')
  }

  const lines = payload.lines.map((line) => textValue(line))
  const fields = {
    target: findField(lines, '目标峰值'),
    ratedInput: findField(lines, '功放额定输出输入点'),
    adjustment: lines.find(line => /驱动差额|驱动不足|系统对齐衰减/.test(line)) || '',
    execution: findField(lines, '衰减执行位置'),
    dspInput: findField(lines, 'DSP 输入表目标'),
    dspOutput: findField(lines, 'DSP 最终输出增益'),
    amplifierKnob: findField(lines, '功放输入电平控制'),
    placementWarning: lines.find((line) => (
      line.includes('DSP') && line.includes('衰减') && line.includes('功放')
    )) || '',
  }
  const numericAdjustment = /(-?\d+(?:\.\d+)?)\s*dB\b/i.exec(fields.adjustment)
  const peak = /(-?\d+(?:\.\d+)?)\s*dBFS\b/i.exec(fields.target)
  const numericTarget = peak && /(-?\d+(?:\.\d+)?)\s*dBu\b/i.exec(fields.target)
  const numericRatedInput = /\d+(?:\.\d+)?\s*V\b/i.test(fields.ratedInput)
    && /(-?\d+(?:\.\d+)?)\s*dBu\b/i.exec(fields.ratedInput)
  if (!numericAdjustment || !numericTarget || !numericRatedInput) {
    throw new TypeError('无法生成增益结果图片：缺少规范的调整值、DSP 目标峰值或功放额定输入点。')
  }

  const commands = []
  let y = 16
  const stage = /^([+-]?\d+(?:\.\d+)? (dBu|dB|V))（/.exec(findField(lines, '输入级档位'))
  const shortfall = /驱动差额|驱动不足/.test(fields.adjustment)
  const value = Number(numericAdjustment[1])
  const level = number => (number > 0 ? '+' : '') + Number(number).toFixed(2)
  // 项目记录只含原始读数，按页面的精度和符号恢复显示，不重算历史增益。
  const gain = payload.gain || {
    alignmentMode: shortfall ? 'insufficientDrive' : value === 0 ? 'direct' : 'attenuate',
    primaryValue: value,
    dspLevelText: level(numericTarget[1]),
    ampLevelText: level(numericRatedInput[1]),
    targetPeakDbfs: peak[1],
  }
  const height = gain.alignmentMode === 'direct' ? 670 : 770
  commands.push({ type: 'gain', y, height, gain, stage })
  y += height + 24
  y = addSectionTitle(commands, measureContext, (payload.moduleLabel || '增益结构') + '参数', y)
  const metricGap = 12
  const metricWidth = (CONTENT_WIDTH - metricGap) / 2
  const metrics = [
    { label: 'DSP 目标峰值', value: fields.target },
    { label: '功放额定输入点', value: fields.ratedInput },
  ]
  const metricModels = metrics.map((metric, index) => {
    const x = LEFT + (index * (metricWidth + metricGap))
    const innerWidth = metricWidth - 36
    const labelLines = wrapText(measureContext, metric.label, innerWidth, 24, 600)
    const valueLines = wrapText(measureContext, metric.value || '\u2014', innerWidth, 30, 650)
    const contentHeight = (labelLines.length * 32) + 10 + (valueLines.length * 40)
    return { x, labelLines, valueLines, contentHeight }
  })
  const metricsHeight = Math.max(144,
    ...metricModels.map((metric) => metric.contentHeight + 44))
  metricModels.forEach((metric) => {
    addRoundedCard(commands, metric.x, y, metricWidth, metricsHeight,
      COLORS.tile, COLORS.tileBorder)
    let metricY = y + ((metricsHeight - metric.contentHeight) / 2)
    const center = metric.x + (metricWidth / 2)
    metricY += addTextLines(commands, metric.labelLines, center, metricY,
      32, 24, COLORS.secondary, 600, 'center') + 10
    addTextLines(commands, metric.valueLines, center, metricY,
      40, 30, COLORS.text, 650, 'center')
  })
  y += metricsHeight + 26

  y = addSectionTitle(commands, measureContext, '衰减执行位置与设备设置', y)
  const placementTop = y
  const placementCommands = []
  let placementY = placementTop
  placementY += addKeyValueRow(placementCommands, measureContext,
    '衰减执行位置', fields.execution, placementY)
  placementY += addKeyValueRow(placementCommands, measureContext,
    'DSP 输入表目标', fields.dspInput, placementY)
  placementY += addKeyValueRow(placementCommands, measureContext,
    'DSP 最终输出增益', fields.dspOutput, placementY)
  placementY += addKeyValueRow(placementCommands, measureContext,
    '功放输入电平控制', fields.amplifierKnob, placementY)
  const placementHeight = Math.ceil(placementY - placementTop)
  addRoundedCard(commands, LEFT, placementTop, CONTENT_WIDTH, placementHeight,
    COLORS.card, COLORS.line)
  commands.push(...placementCommands)
  y = placementTop + placementHeight + 12

  if (fields.placementWarning) {
    y += 12
    const warningPadding = 20
    const warningLines = wrapText(measureContext, fields.placementWarning,
      CONTENT_WIDTH - (warningPadding * 2), 24, 600)
    const warningLineHeight = 34
    const warningTextHeight = warningLines.length * warningLineHeight
    const warningHeight = warningTextHeight + (warningPadding * 2)
    addRoundedCard(commands, LEFT, y, CONTENT_WIDTH, warningHeight,
      COLORS.warning, '#f0d4ad')
    const warningTextTop = y + ((warningHeight - warningTextHeight) / 2)
    addTextLines(commands, warningLines, REPORT_WIDTH / 2, warningTextTop,
      warningLineHeight, 24, COLORS.warningText, 600, 'center')
    y += warningHeight + 20
  } else {
    y = placementTop + placementHeight + 20
  }
  return { commands, height: Math.ceil(y) }
}

function drawGain(context, { y, height, gain, stage }, theme) {
  const c = plotColors(theme)
  const shortfall = gain.alignmentMode === 'insufficientDrive'
  const direct = gain.alignmentMode === 'direct'
  const primary = (shortfall ? '还差 ' : direct ? '' : '−') + gain.primaryValue
  resultCard(context, y, height, c)
  drawText(context, shortfall ? '驱动不足' : 'DSP 最终输出增益', 66, y + 68, 32, c.text, 'bold')
  drawText(context, primary, 66, y + 166, 86, c.accent, 'bold')
  drawText(context, 'dB', 74 + context.measureText(primary).width, y + 166, 32, c.secondary)
  drawText(context, shortfall ? 'DSP 和功放都不要再衰减'
    : direct ? '已对齐，DSP 和功放都保持 0 dB' : '在限幅器后调低，功放保持 0 dB',
    66, y + 230, 28, c.text)

  const top = y + 277
  const bottom = top + (direct ? 136 : 236)
  const dsp = shortfall ? bottom : top
  const amp = shortfall ? top : bottom
  context.drawImage('/assets/diagram/dsp.png', 82, dsp + 23, 143, 43)
  drawText(context, 'DSP 调整前', 245, dsp + 30, 28, c.text)
  drawText(context, gain.dspLevelText + ' dBu', 245, dsp + 78, 34, c.accent, 'bold')
  setText(context, 34, c.text, 'bold')
  const ampLevel = gain.ampLevelText + ' dBu'
  const ampWidth = Math.max(168, context.measureText(ampLevel).width)
  context.drawImage('/assets/diagram/amp.png', 505 - ampWidth, amp + 18, 143, 53)
  drawText(context, '功放额定输入', 668, amp + 30, 28, c.text, 400, 'right')
  drawText(context, ampLevel, 668, amp + 78, 34, shortfall ? c.text : c.accent, 'bold', 'right')

  const mid = 82 + 586 * 0.46
  const start = dsp + (shortfall ? -23 : 113)
  const end = amp + (shortfall ? 113 : -23)
  if (!direct) {
    context.setLineDash([6, 6], 0)
    strokePlot(context, [[82, end], [mid, end]], c.tertiary, 2)
    if (shortfall) strokePlot(context, [[mid, start], [mid, end]], c.tertiary, 4)
    context.setLineDash([], 0)
    if (!shortfall) {
      strokePlot(context, [[mid, start - 3], [mid, end]], c.accent, 6)
      strokePlot(context, [[mid - 14, end - 24], [mid, end - 10], [mid + 14, end - 24]], c.accent, 6)
    }
    drawText(context, (shortfall ? '还差 ' : '调低 ') + gain.primaryValue + ' dB',
      mid + 32, (start + end) / 2 + 10, 28, shortfall ? c.text : c.accent, shortfall ? 400 : 'bold')
  }
  strokePlot(context, [[82, start], [mid, start]], c.accent, 6)
  strokePlot(context, [[mid, end], [668, end]], shortfall ? c.tertiary : c.accent, 6)
  circle(context, 82, start, 11, c.accent)
  circle(context, 668, end, 11, shortfall ? c.tertiary : c.accent)
  if (shortfall) circle(context, 668, end, 7, c.surface)

  const divider = bottom + 117
  strokePlot(context, [[66, divider], [684, divider]], c.divider, 2)
  const params = [
    ['目标峰值', gain.targetPeakDbfs + ' dBFS'],
    [stage ? (stage[2] === 'dB' ? '电压增益' : '输入灵敏度') : '输入级档位', stage ? stage[1] : '—'],
    ['功放衰减', '0 dB'],
  ]
  params.forEach(([label, value], i) => {
    drawText(context, label, 66 + i * 210, divider + 55, 26, c.secondary)
    drawText(context, value, 66 + i * 210, divider + 100, 30, c.text, 500)
  })
}

function calculateResultReportHeight(payload, measureContext) {
  return buildReportModel(payload, measureContext).height
}

function drawResultReport(context, payload, height, theme = 'light', preparedModel) {
  const model = preparedModel || buildReportModel(payload, context)
  if (model.height > height) {
    throw new RangeError('增益结果图片的高度与实际排版不匹配。')
  }
  const color = (value) => theme === 'dark' ? (DARK_RESULT_COLORS[value] || value) : value
  context.setFillStyle(plotColors(theme).background)
  context.fillRect(0, 0, REPORT_WIDTH, height)
  model.commands.forEach((command) => {
    if (command.type === 'roundRect') {
      roundedRect(context, command.x, command.y, command.width, command.height,
        command.radius, color(command.fill))
    } else if (command.type === 'roundRectStroke') {
      drawCard(context, command, color(command.color))
    } else if (command.type === 'gain') {
      drawGain(context, command, theme)
    } else if (command.type === 'text') {
      drawText(context, command.text, command.x, command.y, command.size,
        color(command.color), command.weight, command.align)
    }
  })
}

module.exports = {
  buildReportModel,
  calculateResultReportHeight,
  drawResultReport,
  getCanonicalResultNature,
}
