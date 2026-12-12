const {
  drawText,
  roundedRect,
} = require('../../utils/report-drawing')

const COLORS = Object.freeze({
  paper: '#ffffff',
  text: '#1d1d1f',
  secondary: '#515158',
  muted: '#5f636c',
  blue: '#005eb8',
  line: '#e5e5ea',
  tableHead: '#f0f3f8',
})

function drawDivider(context, x, y, width) {
  context.beginPath()
  context.setStrokeStyle(COLORS.line)
  context.setLineWidth(1)
  context.moveTo(x, y)
  context.lineTo(x + width, y)
  context.stroke()
}

const WIRING_STATUS_COLORS = { checked: COLORS.muted, connected: COLORS.blue, pending: '#955600' }

function drawWiringGroup(context, line, x, y, width) {
  const top = y + (line.details ? 32 : 40)
  line.titleLines.forEach((title, index) => {
    drawText(context, title, x, top + index * 28, 20, COLORS.text, 600)
  })
  drawText(context, line.count, x + width, top, 16, COLORS.muted, 400, 'right')
  const infoY = top + line.titleLines.length * 28
  line.material.forEach((text, index) => {
    drawText(context, text, x, infoY + index * 22, 15, COLORS.muted, 400)
  })
  line.connectorLines.forEach((text, index) => {
    drawText(context, text, line.material.length ? x + width : x, infoY + index * 22, 15, COLORS.muted, 400,
      line.material.length ? 'right' : 'left')
  })
  if (line.details) drawDivider(context, x, y + line.lineHeight - 1, width)
}

function drawSummary(context, line, x, y) {
  drawBadgeRows(context, line.badgeRows, x + 2, y + 2)
  const textY = y + 20 + ((line.badgeRows?.length || 0) * 30)
  line.wrappedLines.forEach((text, index) => {
    drawText(context, text, x + 4, textY + (index * 20), 15, COLORS.secondary, 400)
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

function drawWiringTableHead(context, line, x, y, width) {
  context.setFillStyle(COLORS.tableHead)
  context.fillRect(x, y, width, line.lineHeight)
  line.cells.forEach((cell) => {
    drawText(context, cell.label, x + cell.x, y + 24, 15, COLORS.muted, 600, cell.right ? 'right' : 'left')
  })
}

function drawWiringTableRow(context, line, x, y, width) {
  const top = y + (line.hasNote ? 25 : 30)
  line.cells.forEach((cell) => {
    const color = cell.key === 'status' ? WIRING_STATUS_COLORS[line.status] : COLORS.text
    cell.lines.forEach((text, index) => {
      drawText(context, text, x + cell.x, top + index * 22, 16, color, cell.bold ? 600 : 400,
        cell.right ? 'right' : 'left')
    })
    if (cell.key === 'fromPort') drawText(context, '→', x + 292, top, 17, COLORS.muted, 400, 'center')
  })
  line.extraLines.forEach((text, index) => {
    drawText(context, text, x + 10, top + (line.rows + index) * 22, 15, COLORS.secondary, 400)
  })
  if (!line.hasNote) drawDivider(context, x, y + line.lineHeight - 1, width)
}

function drawLightingAddressTableHead(context, line, x, y, width) {
  context.setFillStyle(COLORS.tableHead)
  context.fillRect(x, y + 1, width, line.lineHeight - 2)
  drawText(context, '状态', x + 10, y + 20, 14, COLORS.muted, 600)
  drawText(context, '编号段', x + 90, y + 20, 14, COLORS.muted, 600)
  drawText(context, '型号 × 数量 · 通道', x + 208, y + 20, 14, COLORS.muted, 600)
  drawText(context, '域', x + 482, y + 20, 14, COLORS.muted, 600, 'right')
  drawText(context, '连续地址范围', x + width - 10, y + 20, 14, COLORS.muted, 600, 'right')
}

function drawLightingAddressGroup(context, line, x, y, width) {
  drawDivider(context, x, y + line.lineHeight - 1, width)
  const statusColor = line.status === '已布置' ? COLORS.blue : '#a35b00'
  const drawColumn = (lines, columnX, size, color, weight, align = 'left') => {
    lines.forEach((text, index) => drawText(context, text, columnX, y + 20 + (index * 18), size, color, weight, align))
  }
  drawColumn(line.wrappedStatus, x + 10, 14, statusColor, 600)
  drawColumn(line.wrappedFixtureRange, x + 90, 15, COLORS.text, 600)
  drawColumn(line.wrappedFixtureSummary, x + 208, 14, COLORS.secondary, 400)
  drawColumn(line.wrappedDomain, x + 482, 15, COLORS.text, 400, 'right')
  drawColumn(line.wrappedAddressRange, x + width - 10, 15, COLORS.text, 600, 'right')
}

function drawFixtureLegend(context, line, x, y, width) {
  drawDivider(context, x, y + line.lineHeight - 1, width)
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
      drawText(context, cell.rangeLines[0], cellX + 2 + cell.labelWidth + 10, y + 24, 15, COLORS.secondary, 400)
    } else {
      drawText(context, cell.labelText, cellX + 2, y + 21, 15, COLORS.blue, 600)
      cell.rangeLines.forEach((text, lineIndex) => {
        drawText(context, text, cellX + 2, y + 39 + (lineIndex * 18), 15, COLORS.secondary, 400)
      })
    }
    if (cell.status) {
      const statusColor = cell.warning ? '#a35b00' : COLORS.muted
      drawText(context, cell.status, cellX + 2,
        y + (cell.singleLine ? 42 : 39 + (cell.rangeLines.length * 18)),
        13, statusColor, cell.warning ? 600 : 400)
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

  const { header } = page
  drawText(context, '项目报告', left, 36, 16, COLORS.blue, 600)
  drawText(context, `生成时间：${header.generatedAt}`, right, 36, 15, COLORS.muted, 400, 'right')
  header.nameLines.forEach((line, index) => {
    drawText(context, line, left, header.nameTop + (index * 36), 28, COLORS.text, 600)
  })
  header.sectionTitleLines.forEach((line, index) => {
    drawText(context, line, left, header.sectionTitleTop + (index * 32), 24, COLORS.blue, 600)
  })
  header.metaLines.forEach((line, index) => {
    drawText(context, line, left, header.metaTop + (index * 24), 16, COLORS.secondary, 400)
  })
  drawDivider(context, left, header.dividerY, contentWidth)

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
      drawText(context, line.text, left, y + 30, 20, COLORS.text, 600)
      line.statusCounts.forEach(({ text, status }, index) => {
        drawText(context, text, right - (2 - index) * 112, y + 30, 17, WIRING_STATUS_COLORS[status], 600, 'right')
      })
      drawDivider(context, left, y + line.lineHeight - 1, contentWidth)
    } else if (line.style === 'lighting-overview-text' && Array.isArray(line.badgeRows)) {
      drawSummary(context, line, left, y)
    } else if (line.style === 'wiring-table-head') {
      drawWiringTableHead(context, line, left, y, contentWidth)
    } else if (line.style === 'wiring-table-row') {
      drawWiringTableRow(context, line, left, y, contentWidth)
    } else if (line.style === 'wiring-table-note') {
      if (line.continued) drawText(context, line.code, left + 10, y + 16, 15, COLORS.text, 600)
      drawText(context, line.continued ? '续注' : '备注', left + 92, y + 16, 15, COLORS.muted, 400)
      line.wrappedLines.forEach((text, index) => {
        drawText(context, text, left + 140, y + 16 + (index * 22), 16, COLORS.secondary, 400)
      })
      drawDivider(context, left, y + line.lineHeight - 1, contentWidth)
    } else if (line.style === 'wiring-materials') {
      if (line.first) drawText(context, '线材与接头', left, y + 38, 18, COLORS.text, 600)
      drawText(context, line.text, left, y + line.lineHeight - 10, 16, COLORS.muted, 400)
    } else if (line.style === 'section') {
      drawText(context, line.text, left, baseline, line.size, COLORS.blue, line.weight)
    } else if (line.style === 'fixture-legend') {
      drawFixtureLegend(context, line, left, y, contentWidth)
    } else if (line.style === 'lighting-address-table-head') {
      drawLightingAddressTableHead(context, line, left, y, contentWidth)
    } else if (line.style === 'lighting-address-group') {
      drawLightingAddressGroup(context, line, left, y, contentWidth)
    } else if (line.style === 'body' && line.columns) {
      drawText(context, line.columns.label, left, baseline, line.size, COLORS.secondary, 400)
      drawText(context, line.columns.value, right, baseline, line.size, COLORS.text, 600, 'right')
      drawDivider(context, left, y + line.lineHeight - 1, contentWidth)
    } else if (line.text) {
      const textColor = line.style === 'heading' || line.style === 'subhead' ? COLORS.text
        : line.style === 'muted' || line.style === 'mono' ? COLORS.muted : COLORS.secondary
      drawText(context, line.text, left, baseline, line.size, textColor, line.weight)
    }
    y += line.lineHeight
  })

  const footerY = height - 24
  drawDivider(context, left, footerY - 24, contentWidth)
  drawText(context, '音视频系统项目数据汇总', left, footerY, 14, COLORS.muted, 400)
  const pageCounter = `第 ${page.pageNumber} / ${page.pageCount} 页`
  const footerLabel = page.documentKind === 'attachment'
    ? `附件 · ${page.documentTitle || '明细'} · ${pageCounter}`
    : `正文 · ${pageCounter}`
  drawText(context, footerLabel, right, footerY, 14, COLORS.muted, 600, 'right')
}

module.exports = { drawReportPage }
