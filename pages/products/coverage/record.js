'use strict'

const { SYSTEM_LEVELS, ROOM_LIMITS, speakerSpec, normalizeGroupName } = require('./scene')
const NUMBER_FIELDS = ['length', 'width', 'front', 'rear', 'ear', 'target', 'seatX', 'seatY']

function fixedOne(value) {
  return Number(value).toFixed(1)
}

function coveragePreferences(scene) {
  return {
    coverage: {
      version: 1,
      length: scene.length,
      width: scene.width,
      front: scene.front,
      rear: scene.rear,
      ear: scene.ear,
      target: scene.target,
      systemLevelDb: scene.systemLevelDb,
      seatX: scene.seatX,
      seatY: scene.seatY,
      selectedId: scene.selectedId,
      speakers: scene.speakers.map((speaker) => ({
        id: speaker.id,
        model: speaker.model,
        group: speaker.group,
        on: speaker.on,
        x: speaker.x,
        y: speaker.y,
        height: speaker.height,
        yaw: speaker.yaw,
        tilt: speaker.tilt,
      })),
    },
  }
}

function restoreScene(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || snapshot.version !== 1
    || !Array.isArray(snapshot.speakers)) return null

  for (const field of NUMBER_FIELDS) {
    const value = snapshot[field]
    if (!Number.isFinite(value)) return null
    const range = ROOM_LIMITS[field]
    if (range && (value < range[0] || value > range[1])) return null
  }
  if (snapshot.front >= snapshot.rear || snapshot.rear > snapshot.length
    || snapshot.seatX < 0 || snapshot.seatX > snapshot.length
    || Math.abs(snapshot.seatY) > snapshot.width / 2
    || !SYSTEM_LEVELS.includes(snapshot.systemLevelDb)) return null

  const ids = new Set()
  const speakers = []
  const minimumHeight = Math.max(22, Math.round(snapshot.ear * 10) + 1) / 10
  for (const item of snapshot.speakers) {
    const group = normalizeGroupName(item && item.group)
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || !Number.isSafeInteger(item.id) || item.id < 1 || ids.has(item.id)
      || typeof item.model !== 'string' || group.error || typeof item.on !== 'boolean'
      || !Number.isFinite(item.x) || item.x < 0 || item.x > snapshot.length
      || !Number.isFinite(item.y) || Math.abs(item.y) > snapshot.width / 2
      || !Number.isFinite(item.height) || item.height < minimumHeight || item.height > 7
      || !Number.isFinite(item.yaw) || item.yaw < -180 || item.yaw > 180
      || !Number.isFinite(item.tilt) || item.tilt < 0 || item.tilt > 55) return null
    const specification = speakerSpec(item.model)
    if (!specification) return null
    ids.add(item.id)
    speakers.push({
      ...specification,
      id: item.id,
      group: group.name,
      on: item.on,
      x: item.x,
      y: item.y,
      height: item.height,
      yaw: item.yaw,
      tilt: item.tilt,
    })
  }
  const selectedId = snapshot.selectedId
  if (speakers.length
    ? !Number.isSafeInteger(selectedId) || !ids.has(selectedId)
    : selectedId !== null) return null

  return {
    length: snapshot.length,
    width: snapshot.width,
    front: snapshot.front,
    rear: snapshot.rear,
    ear: snapshot.ear,
    target: snapshot.target,
    systemLevelDb: snapshot.systemLevelDb,
    seatX: snapshot.seatX,
    seatY: snapshot.seatY,
    selectedId,
    speakers,
  }
}

function coverageRecord(scene, data) {
  const speakers = scene.speakers.map((speaker) => {
    const enabled = speaker.on ? '启用' : '关闭'
    const axis = Number.isFinite(speaker.axisSpl) ? `${fixedOne(speaker.axisSpl)} dB @ 1 m` : '缺少轴线声压参数'
    const coverage = Number.isFinite(speaker.horizontal) && Number.isFinite(speaker.vertical)
      ? `${fixedOne(speaker.horizontal)}° × ${fixedOne(speaker.vertical)}°`
      : '缺少覆盖角参数'
    const power = Number.isFinite(speaker.ratedPower) ? `${fixedOne(speaker.ratedPower)} W` : '未记录'
    return `#${speaker.id} ${speaker.model} · ${speaker.group} · ${enabled} · x=${fixedOne(speaker.x)} m, y=${fixedOne(speaker.y)} m, 高 ${fixedOne(speaker.height)} m · 朝向 ${fixedOne(speaker.yaw)}° / 下倾 ${fixedOne(speaker.tilt)}° · 覆盖角 ${coverage} · 轴线参考 ${axis} · 额定 ${power}`
  })
  const resultText = [
    '声场覆盖模拟',
    '结果性质：自由场直达声场模拟，不代表现场实测。',
    `场地：${fixedOne(scene.length)} m × ${fixedOne(scene.width)} m · 前排 x=${fixedOne(scene.front)} m · 后排 x=${fixedOne(scene.rear)} m · 耳高 ${fixedOne(scene.ear)} m`,
    `目标声压：${fixedOne(scene.target)} dB SPL · 模拟输入功率：${data.powerCaption || `${scene.systemLevelDb} dB`}`,
    `听音点：x=${fixedOne(scene.seatX)} m, y=${fixedOne(scene.seatY)} m · 总声压 ${data.total || '—'} dB SPL · ${data.status || '无状态'}`,
    `观众区达标率：${data.coverage || '—'} · 中线覆盖：${data.midline || '无'} · 最高 ${data.maxSpl || '—'} · 最低 ${data.minSpl || '—'} · 级差 ${data.spreadDb || '—'}`,
    `音箱数量：${scene.speakers.length}`,
    ...speakers,
    '模拟说明：仅计算自由场直达声，未计房间混响与多箱相位干涉。实际声压还会受到节目电平、摆位、覆盖角和房间反射影响。',
  ].join('\n')
  const title = `声场覆盖 · ${scene.speakers.length} 只音箱`
  return {
    module: 'spl',
    title,
    summary: `${fixedOne(scene.length)} × ${fixedOne(scene.width)} m · 目标 ${fixedOne(scene.target)} dB · 达标率 ${data.coverage || '—'}`,
    preferences: coveragePreferences(scene),
    resultText,
  }
}

module.exports = { coveragePreferences, restoreScene, coverageRecord }
