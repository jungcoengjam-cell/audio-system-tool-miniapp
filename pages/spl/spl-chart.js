const DISTANCE_TICKS = [1, 2, 4, 8, 12, 16, 20]
const SOUND_SCENES = {
  较安静: '低于日常交谈',
  清晰语音: '会议发言或演讲',
  明显偏响: '较响的演讲或背景音乐',
  很响: '大音量音乐播放',
  高声压: '接近现场演出',
  很高声压: '现场演出扩声',
}

function buildSplChart(result) {
  // 图示固定在 1–20 m。只投影位置，所有读数与导出共用原始距离表。
  const plotPoints = result.distanceRows.filter(row => row.distanceMeters <= 20).map(row => {
    const d = row.distanceMeters
    const standard = DISTANCE_TICKS.includes(d)
    // 自定义刻度与相邻文字太近时只画点，精确距离仍显示在主读数旁。
    const showTick = standard || (d >= 4 && d < 17.8 && String(d).length <= 4
      && DISTANCE_TICKS.every(tick => Math.abs(d - tick) >= (d >= 10 ? 1.9 : 1.5)))
    return {
      ...row,
      standard,
      showTick,
      x: (d - 1) / 19 * 100,
      y: Math.log(d) / Math.log(20) * 100,
    }
  })
  return {
    plotPoints,
    hasCustomPoint: plotPoints.length > DISTANCE_TICKS.length,
    soundScene: SOUND_SCENES[result.humanReference.level],
  }
}

module.exports = { buildSplChart }
