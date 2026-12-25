const DEFAULT_OVERVIEW_HEIGHT = 420

function buildLightingOverviewLines(lighting, positionMarkByFixtureId = {}, overviewSnapshot) {
  if (!lighting) return []
  let result = overviewSnapshot
  if (!result) {
    result = require('./report-snapshot-adapter').buildLightingOverviewSnapshot(lighting)
  }
  if (!result || result.ok === false) return []

  const snapshot = result.snapshot || result
  if (!snapshot || !snapshot.layout || !Array.isArray(snapshot.fixtures)) return []
  const providedMarks = positionMarkByFixtureId && typeof positionMarkByFixtureId === 'object'
    ? positionMarkByFixtureId
    : {}
  const marks = Object.keys(providedMarks).length ? providedMarks : snapshot.positionMarkByFixtureId || {}
  const placedCount = Math.max(0, Number(snapshot.placedCount) || snapshot.fixtures.length)
  const unplacedCount = Math.max(0, Number(snapshot.unplacedCount) || 0)
  const emptyRodNames = Array.isArray(snapshot.emptyRodNames) ? snapshot.emptyRodNames : []
  const emptyRodText = emptyRodNames.length
    ? ` · ${emptyRodNames.length} 根灯杆无灯`
    : ''
  const stageWidth = String(snapshot.stageWidthText || snapshot.layout.stageWidthText || '').trim()
  const stageDepth = String(snapshot.stageDepthText || snapshot.layout.stageDepthText || '').trim()
  const stageText = stageWidth && stageDepth ? ` · ${stageWidth} m × ${stageDepth} m` : ''
  const totalCount = Number.isFinite(Number(snapshot.totalCount))
    ? Number(snapshot.totalCount)
    : placedCount + unplacedCount
  const detailCount = Math.max(0, Number(snapshot.detailCount) || 0)
  const detailText = detailCount
    ? ` · 总图有 ${snapshot.unlabeledPointCount} 个点位未直接标注`
    : ''
  const summaryText = `已布置 ${placedCount} 台 · 未布置 ${unplacedCount} 台${emptyRodText} · 共 ${totalCount} 台${stageText}${detailText}`
  const textLines = [
    {
      style: 'lighting-overview-text',
      text: summaryText,
      lineHeight: 31,
      stats: {
        placedCount,
        unplacedCount,
        emptyRodNames: emptyRodNames.slice(),
        totalCount,
        stageWidthText: stageWidth,
        stageDepthText: stageDepth,
        detailCount,
        unlabeledPointCount: snapshot.unlabeledPointCount,
        positionMarkByFixtureId: { ...(snapshot.positionMarkByFixtureId || {}), ...marks },
      },
    },
  ]
  return textLines
}

module.exports = {
  DEFAULT_OVERVIEW_HEIGHT,
  buildLightingOverviewLines,
}
