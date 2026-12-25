const { calculateConstantVoltageCable, calculateProfessionalSpeakerCable } = require('../../utils/cable')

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

function buildSpeakerSpec(result) {
  const speaker = result.type === 'professional' && result.spec.match(/^(\S+) (\d+ 芯×\d+) (\S+)$/)
  return speaker ? { conductor: speaker[2], name: speaker[1] + speaker[3] } : null
}

module.exports = { buildCableChart, buildSpeakerSpec }
