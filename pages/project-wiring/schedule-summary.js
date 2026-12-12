const {
  BUILD_OPTIONS,
  CABLE_OPTIONS,
  CONNECTOR_OPTIONS,
  STATUS_OPTIONS,
  asText,
  endpoint,
  normalizeSchedule,
} = require('../../utils/project-wiring')

const CABLE_LABELS = Object.fromEntries(CABLE_OPTIONS.map(({ id, label }) => [id, label]))
const CONNECTOR_LABELS = Object.fromEntries(CONNECTOR_OPTIONS.map(({ id, label }) => [id, label]))
const STATUS_LABELS = Object.fromEntries(STATUS_OPTIONS.map(({ id, label }) => [id, label]))
const BUILD_LABELS = Object.fromEntries(BUILD_OPTIONS.map(({ id, label }) => [id, label]))
function prettyNumber(value) {
  return String(Math.round(value * 100) / 100)
}

function knownLength(lines) {
  return lines.reduce((total, line) => total + (line.lengthText ? Number(line.lengthText) : 0), 0)
}

function formatLength(value) {
  return `${prettyNumber(value)} m`
}

function optionLabel(map, value) {
  if (!value) return '待确认'
  return Object.prototype.hasOwnProperty.call(map, value) ? map[value] : value
}

function materialRow(key, title, detail, quantity, unit, lengthText, totalLengthText, unknownLengthCount) {
  return { key, title, detail, quantity, unit, lengthText, totalLengthText, unknownLengthCount }
}

function summarizeLines(lines) {
  const checkedCount = lines.filter((line) => line.status === 'checked').length
  const pendingCount = lines.filter((line) => line.status === 'pending').length
  const connectedCount = lines.filter((line) => line.status === 'connected').length
  const unknownLengthCount = lines.filter((line) => line.lengthText === '').length
  const known = knownLength(lines)
  const finishedGroups = new Map()
  const bulkGroups = new Map()
  const connectorGroups = new Map()
  const labels = []

  lines.forEach((line) => {
    const local = endpoint(line.fromLocation, line.fromDevice, line.fromPort)
    const remote = endpoint(line.toLocation, line.toDevice, line.toPort)
    labels.push(
      { code: line.code, local, remote, direction: 'to' },
      { code: line.code, local: remote, remote: local, direction: 'from' },
    )

    const cableLabel = optionLabel(CABLE_LABELS, line.cableType)
    const specLabel = line.spec || '规格待填写'
    const lengthValue = line.lengthText ? Number(line.lengthText) : null
    const lengthGroup = line.lengthText || 'unknown'
    if (line.buildType === 'finished') {
      const key = JSON.stringify([line.cableType, line.spec, line.connectorA, line.connectorB, lengthGroup])
      const group = finishedGroups.get(key) || { lines: [], unknownLengthCount: 0, knownTotal: 0 }
      group.lines.push(line)
      if (lengthValue === null) group.unknownLengthCount += 1
      else group.knownTotal += lengthValue
      finishedGroups.set(key, group)
      return
    }

    const key = JSON.stringify([line.cableType, line.spec])
    const group = bulkGroups.get(key) || { lines: [], unknownLengthCount: 0, knownTotal: 0 }
    group.lines.push(line)
    if (lengthValue === null) group.unknownLengthCount += 1
    else group.knownTotal += lengthValue
    bulkGroups.set(key, group)

    ;['connectorA', 'connectorB'].forEach((field) => {
      const rawConnector = line[field]
      const keyValue = rawConnector || '__unknown__'
      const connectorGroup = connectorGroups.get(keyValue) || { rawConnector, quantity: 0, unknownCount: 0 }
      if (rawConnector) connectorGroup.quantity += 1
      else connectorGroup.unknownCount += 1
      connectorGroups.set(keyValue, connectorGroup)
    })
  })

  const finished = Array.from(finishedGroups.entries()).map(([key, group]) => {
    const line = group.lines[0]
    const title = `${optionLabel(CABLE_LABELS, line.cableType)} · ${line.spec || '规格待填写'}`
    const connectorText = `${optionLabel(CONNECTOR_LABELS, line.connectorA)} → ${optionLabel(CONNECTOR_LABELS, line.connectorB)}`
    const length = line.lengthText ? `${line.lengthText} m` : '长度待确认'
    const total = group.unknownLengthCount
      ? `${group.knownTotal ? `${formatLength(group.knownTotal)} + ` : ''}${group.unknownLengthCount} 条长度待确认`
      : formatLength(group.knownTotal)
    return materialRow(`finished:${key}`, title, `${connectorText} · 单条 ${length}`, group.lines.length, '条',
      line.lengthText, total, group.unknownLengthCount)
  })

  const bulk = Array.from(bulkGroups.entries()).map(([key, group]) => {
    const line = group.lines[0]
    const total = group.unknownLengthCount
      ? `${group.knownTotal ? `${formatLength(group.knownTotal)} + ` : ''}${group.unknownLengthCount} 条长度待确认`
      : formatLength(group.knownTotal)
    const pendingDetails = [!line.spec ? '规格待填写' : '', group.unknownLengthCount ? `${group.unknownLengthCount} 条长度待确认` : '']
      .filter(Boolean).join('；')
    return materialRow(`bulk:${key}`, `${optionLabel(CABLE_LABELS, line.cableType)} · ${line.spec || '规格待填写'}`,
      pendingDetails || '接头另计', group.knownTotal, 'm', '', total, group.unknownLengthCount)
  })

  const connectors = Array.from(connectorGroups.entries()).map(([key, group]) => {
    const title = group.rawConnector ? optionLabel(CONNECTOR_LABELS, group.rawConnector) : '接头待确认'
    const detail = group.unknownCount ? `${group.unknownCount} 个接头待确认` : '散线两端接头'
    return materialRow(`connector:${key}`, title, detail, group.rawConnector ? group.quantity : null, '个', '',
      group.rawConnector ? `${group.quantity} 个` : `${group.unknownCount} 个待确认`, 0)
  })

  return {
    lineCount: lines.length,
    checkedCount,
    pendingCount,
    connectedCount,
    knownLengthText: formatLength(known),
    unknownLengthCount,
    finished,
    bulk,
    connectors,
    labels,
  }
}

function buildScheduleSummary(projectName, schedule) {
  const summary = summarizeLines(schedule.lines)
  const name = asText(projectName, 100) || '未命名项目'
  const lines = [
    `${name}｜布线清单`,
    `线路 ${summary.lineCount} 条；待施工 ${summary.pendingCount} 条；已连接 ${summary.connectedCount} 条；已核对 ${summary.checkedCount} 条`,
    `已知长度 ${summary.knownLengthText}；另有 ${summary.unknownLengthCount} 条长度待确认`,
    '',
    '线路明细：',
  ]
  if (!schedule.lines.length) lines.push('暂无线路')
  schedule.lines.forEach((line) => {
    const label = (direction) => summary.labels.find((item) => item.code === line.code && item.direction === direction)
    const localLabel = label('to')
    const remoteLabel = label('from')
    lines.push(`${line.code}｜${optionLabel(STATUS_LABELS, line.status)}｜${line.purpose || '用途待填写'}`)
    lines.push(`  ${localLabel.local} → ${remoteLabel.local}`)
    lines.push(`  源端贴签：${line.code} → ${localLabel.remote}`)
    lines.push(`  目的端贴签：${line.code} ← ${remoteLabel.remote}`)
    lines.push(`  ${optionLabel(BUILD_LABELS, line.buildType)} · ${optionLabel(CABLE_LABELS, line.cableType)} · ${line.spec || '规格待填写'}`)
    lines.push(`  接头：${optionLabel(CONNECTOR_LABELS, line.connectorA)} → ${optionLabel(CONNECTOR_LABELS, line.connectorB)}；长度：${line.lengthText ? `${line.lengthText} m` : '待确认'}`)
    if (line.notes) lines.push(`  备注：${line.notes}`)
  })
  lines.push('', '材料汇总：')
  lines.push('成品线：')
  if (!summary.finished.length) lines.push('  无')
  summary.finished.forEach((row) => lines.push(
    `  ${row.title}｜${row.detail}｜数量 ${row.quantity} ${row.unit}｜总长 ${row.totalLengthText}`,
  ))
  lines.push('散线：')
  if (!summary.bulk.length) lines.push('  无')
  summary.bulk.forEach((row) => lines.push(
    `  ${row.title}｜${row.detail}｜已知长度 ${row.totalLengthText}`,
  ))
  lines.push('散线接头：')
  if (!summary.connectors.length) lines.push('  无')
  summary.connectors.forEach((row) => lines.push(
    `  ${row.title}｜数量 ${row.quantity === null ? row.totalLengthText : `${row.quantity} ${row.unit}`}｜${row.detail}`,
  ))
  return { summary, text: lines.join('\n') }
}

module.exports = {
  buildScheduleSummary,
  buildMaterialSummary: (value) => summarizeLines(normalizeSchedule(value).lines),
  buildScheduleText: (name, value) => buildScheduleSummary(name, normalizeSchedule(value)).text,
}
