const {
  drawText,
  drawLines,
  roundedRect,
  strokeRoundedRect,
} = require('../../utils/report-drawing')

const COLORS = Object.freeze({
  paper: '#ffffff',
  text: '#1d1d1f',
  secondary: '#515158',
  muted: '#74747a',
  blue: '#0066cc',
  blueSoft: '#eaf3ff',
  line: '#e5e5ea',
  mono: '#5f6570',
  tableHead: '#f0f3f8',
})

function drawWiringGroup(context, line, x, y, width) {
  roundedRect(context, x, y + 1, width, line.lineHeight - 2, 8, '#f7f9fc')
  const textOffset = line.groupTitle ? 38 : 22
  if (line.groupTitle) drawText(context, line.groupTitle, x + 12, y + 18, 14, COLORS.blue, 600)
  line.wrappedLines.forEach((text, index) => {
    drawText(context, text, x + 12, y + textOffset + (index * 20), 15, COLORS.secondary, 400)
  })
}

function drawWiringSummary(context, line, x, y) {
  drawBadgeRows(context, line.badgeRows, x + 2, y + 2)
  const textY = y + 20 + ((line.badgeRows?.length || 0) * 30)
  line.wrappedLines.forEach((text, index) => {
    drawText(context, text, x + 4, textY + (index * 20), 15, COLORS.secondary, 500)
  })
}

function drawBadgeRows(context, rows = [], x, y) {
  const tones = {
    blue: { fill: '#eaf3ff', text: '#155d9d' },
    green: { fill: '#eef6f0', text: '#356c48' },
    amber: { fill: '#fff3de', text: '#956000' },
    gray: { fill: '#f0f1f4', text: '#5f6570' },
  }
  rows.forEach((row, rowIndex) => {
    let nextX = x
    row.forEach((badge) => {
      const tone = tones[badge.tone] || tones.blue
      roundedRect(context, nextX, y + (rowIndex * 30), badge.width, 24, 12, tone.fill)
      drawText(context, badge.text, nextX + (badge.width / 2), y + 17 + (rowIndex * 30), 14, tone.text, 600, 'center')
      nextX += badge.width + 8
    })
  })
}

function drawLightingOverviewText(context, line, x, y) {
  drawBadgeRows(context, line.badgeRows, x + 2, y + 2)
  const textY = y + 20 + ((line.badgeRows?.length || 0) * 30)
  line.wrappedLines.forEach((text, index) => {
    drawText(context, text, x + 4, textY + (index * 20), 15, COLORS.secondary, 500)
  })
}

function drawWiringTableHead(context, line, x, y, width) {
  roundedRect(context, x, y + 1, width, line.lineHeight - 2, 8, COLORS.tableHead)
  drawText(context, '线号范围', x + 12, y + 23, 14, COLORS.muted, 600)
  drawText(context, '条数', x + 180, y + 23, 14, COLORS.muted, 600)
  drawText(context, '源端 → 目的端', x + 240, y + 23, 14, COLORS.muted, 600)
}

function drawWiringTableRow(context, line, x, y, width) {
  line.titleLines.forEach((text, index) => {
    drawText(context, text, x + 12, y + 20 + (index * 20), 15, COLORS.text, 600)
  })
  line.countLines.forEach((text, index) => {
    drawText(context, text, x + 180, y + 20 + (index * 20), 14, COLORS.muted, 500)
  })
  line.routeLines.forEach((text, index) => {
    drawText(context, text, x + 240, y + 20 + (index * 20), 15, COLORS.secondary, 400)
  })
  context.setStrokeStyle(COLORS.line)
  context.beginPath()
  context.moveTo(x, y + line.lineHeight - 1)
  context.lineTo(x + width, y + line.lineHeight - 1)
  context.stroke()
}

function drawLightingAddressTableHead(context, line, x, y, width) {
  roundedRect(context, x, y + 1, width, line.lineHeight - 2, 8, COLORS.tableHead)
  drawText(context, '状态', x + 10, y + 20, 14, COLORS.muted, 600)
  drawText(context, '编号段', x + 90, y + 20, 14, COLORS.muted, 600)
  drawText(context, '型号 × 数量 · 通道', x + 208, y + 20, 14, COLORS.muted, 600)
  drawText(context, '域', x + 432, y + 20, 14, COLORS.muted, 600)
  drawText(context, '连续地址范围', x + 492, y + 20, 14, COLORS.muted, 600)
}

function drawLightingAddressGroup(context, line, x, y, width) {
  const fill = line.status === '已布置' ? '#edf5ff'
    : line.status === '未布置' ? '#fff9ef' : '#fff3ed'
  const border = line.status === '已布置' ? '#d5e6fb'
    : line.status === '未布置' ? '#f2e4ca' : '#f0d8cc'
  roundedRect(context, x, y + 1, width, line.lineHeight - 2, 6, fill)
  context.setStrokeStyle(border)
  context.beginPath()
  context.moveTo(x, y + line.lineHeight - 1)
  context.lineTo(x + width, y + line.lineHeight - 1)
  context.stroke()
  const statusColor = line.status === '已布置' ? COLORS.blue : '#a35b00'
  const drawColumn = (lines, columnX, size, color, weight) => {
    lines.forEach((text, index) => drawText(context, text, columnX, y + 20 + (index * 18), size, color, weight))
  }
  drawColumn(line.wrappedStatus, x + 10, 14, statusColor, 600)
  drawColumn(line.wrappedFixtureRange, x + 90, 15, COLORS.text, 600)
  drawColumn(line.wrappedFixtureSummary, x + 208, 14, COLORS.secondary, 400)
  drawColumn(line.wrappedDomain, x + 432, 15, COLORS.blue, 600)
  drawColumn(line.wrappedAddressRange, x + 492, 15, COLORS.text, 600)
}

function drawFixtureLegend(context, line, x, y, width) {
  roundedRect(context, x, y + 1, width, line.lineHeight - 2, 10, '#f7f9fc')
  strokeRoundedRect(context, x, y + 1, width, line.lineHeight - 2, 10, COLORS.line)
  const contentX = x + line.horizontalPadding
  line.wrappedCells.forEach((cell, index) => {
    const cellX = contentX + (index * (line.cellWidth + line.columnGap))
    if (index > 0) {
      context.setStrokeStyle(COLORS.line)
      context.beginPath()
      context.moveTo(cellX - (line.columnGap / 2), y + 10)
      context.lineTo(cellX - (line.columnGap / 2), y + line.lineHeight - 10)
      context.stroke()
    }
    if (cell.singleLine) {
      drawText(context, cell.labelText, cellX + 2, y + 24, 15, COLORS.blue, 600)
      drawText(context, cell.rangeLines[0], cellX + 2 + cell.labelWidth + 10, y + 24, 15, COLORS.secondary, 500)
    } else {
      drawText(context, cell.labelText, cellX + 2, y + 21, 15, COLORS.blue, 600)
      cell.rangeLines.forEach((text, lineIndex) => {
        drawText(context, text, cellX + 2, y + 39 + (lineIndex * 18), 15, COLORS.secondary, 500)
      })
    }
    if (cell.status) {
      const statusColor = cell.warning ? '#a35b00' : COLORS.muted
      drawText(context, cell.status, cellX + 2,
        y + (cell.singleLine ? 42 : 39 + (cell.rangeLines.length * 18)),
        13, statusColor, cell.warning ? 600 : 500)
    }
  })
}

function drawReportPage(context, page, project) {
  const width = page.width
  const height = page.height
  const left = 48
  const right = width - left
  const contentWidth = width - (left * 2)
  context.setFillStyle(COLORS.paper)
  context.fillRect(0, 0, width, height)

  let dividerY
  if (page.header.layout === 'section') {
    drawText(context, page.header.eyebrow || '项目报告', left, page.header.eyebrowY || 31, 15, COLORS.muted, 600)
    page.header.nameLines.forEach((line, index) => {
      drawText(context, line, left, page.header.nameTop + (index * 31), 28, COLORS.text, 700)
    })
    page.header.sectionTitleLines.forEach((line, index) => {
      drawText(context, line, left, page.header.sectionTitleTop + (index * 32), 27, COLORS.blue, 700)
    })
    page.header.metaLines.forEach((line, index) => {
      drawText(context, line, left, page.header.metaTop + (index * 20), 16, COLORS.secondary, 400)
    })
    dividerY = page.header.dividerY
  } else {
    roundedRect(context, left, 35, 168, 32, 16, COLORS.blueSoft)
    drawText(context, 'PROJECT REPORT', left + 84, 57, 14, COLORS.blue, 650, 'center')
    drawText(context, '项目报告', left, 99, 30, COLORS.text, 700)
    page.header.nameLines.forEach((line, index) => {
      drawText(context, line, left, 132 + (index * 27), 20, COLORS.secondary, 600)
    })
    const metaY = 139 + (page.header.nameLines.length * 27)
    drawText(context, `生成时间：${page.header.generatedAt}`, left, metaY, 14, COLORS.muted, 400)
    dividerY = metaY + 18
  }
  context.setStrokeStyle(COLORS.line)
  context.setLineWidth(1)
  context.beginPath()
  context.moveTo(left, dividerY)
  context.lineTo(right, dividerY)
  context.stroke()

  let y = page.top + page.header.height
  page.lines.forEach((line) => {
    if (line.style === 'diagram') {
      const diagramX = left + ((contentWidth - line.displayWidth) / 2)
      if (line.diagramTitle) drawText(context, line.diagramTitle, left + 8, y + 14, 13, COLORS.secondary, 600)
      context.save()
      try {
        context.translate(diagramX, y + (line.captionHeight || 0))
        context.scale(line.scale, line.scale)
        line.task.drawSegment(context, line.sourceTop, line.sourceHeight)
      } finally {
        context.restore()
      }
      y += line.lineHeight
      return
    }

    const baseline = y + Math.max(1, Math.round(line.lineHeight * 0.72))
    if (line.style === 'wiring-group') {
      drawWiringGroup(context, line, left, y, contentWidth)
    } else if (line.style === 'wiring-summary') {
      drawWiringSummary(context, line, left, y)
    } else if (line.style === 'lighting-overview-text' && Array.isArray(line.badgeRows)) {
      drawLightingOverviewText(context, line, left, y)
    } else if (line.style === 'wiring-table-head') {
      drawWiringTableHead(context, line, left, y, contentWidth)
    } else if (line.style === 'wiring-table-row') {
      drawWiringTableRow(context, line, left, y, contentWidth)
    } else if (line.style === 'wiring-table-note') {
      line.wrappedLines.forEach((text, index) => {
        drawText(context, text, left + 26, y + 18 + (index * 19), 15, COLORS.muted, 400)
      })
    } else if (line.style === 'section') {
      if (page.header.layout === 'legacy') {
        roundedRect(context, left, y + 1, contentWidth, Math.max(30, line.lineHeight - 4), 12, COLORS.blueSoft)
        drawText(context, line.text, left + 14, baseline, line.size, COLORS.blue, line.weight)
      } else {
        drawText(context, line.text, left, baseline, line.size, COLORS.blue, line.weight)
      }
    } else if (line.style === 'fixture-legend') {
      drawFixtureLegend(context, line, left, y, contentWidth)
    } else if (line.style === 'lighting-address-table-head') {
      drawLightingAddressTableHead(context, line, left, y, contentWidth)
    } else if (line.style === 'lighting-address-group') {
      drawLightingAddressGroup(context, line, left, y, contentWidth)
    } else if (line.text) {
      const textColor = line.style === 'heading' ? COLORS.text
        : ['subhead', 'light-group'].includes(line.style) ? COLORS.blue
          : line.style === 'muted' ? COLORS.muted : COLORS.secondary
      if (line.style === 'mono' && page.header.layout === 'legacy') {
        drawText(context, line.text, left, baseline, line.size, COLORS.mono, line.weight)
      } else {
        drawLines(context, [line.text], left, baseline, 1, line.size, textColor, line.weight)
      }
    }
    y += line.lineHeight
  })

  const footerY = height - 34
  context.setStrokeStyle(COLORS.line)
  context.beginPath()
  context.moveTo(left, footerY - 18)
  context.lineTo(right, footerY - 18)
  context.stroke()
  const pageCounter = `第 ${page.pageNumber} / ${page.pageCount} 页`
  if (page.header.layout === 'legacy') {
    drawText(context, '音视频系统项目数据汇总', left, footerY, 13, COLORS.muted, 400)
    drawText(context, pageCounter, right, footerY, 14, COLORS.muted, 500, 'right')
  } else {
    drawText(context, `生成时间：${page.header.generatedAt}`, left, footerY, 12, COLORS.muted, 400)
    const footerLabel = page.documentKind === 'attachment'
      ? `附件 · ${page.documentTitle || '明细'} · ${pageCounter}`
      : `正文 · ${pageCounter}`
    drawText(context, footerLabel, right, footerY, 14, COLORS.muted, 500, 'right')
  }
}

module.exports = { drawReportPage }
