const { speakers } = require('../../../data/equipment')
const { speakerSpecifications } = require('../data/speaker-specifications')
const { calculateSplAtDistance } = require('../../../utils/spl')

const SYSTEM_LEVELS = [0, -3, -6, -10, -12, -15]
const GROUPS = ['主扩', '补声', '延时', '前补', '侧补', '后补', '返听']
const NEW_GROUP_OPTION = '＋ 新建分组'
const ROOM_LIMITS = {
  length: [5, 100],
  width: [2, 40],
  front: [0.5, 99.5],
  rear: [1, 100],
  ear: [0.8, 2.5],
  target: [60, 130],
}

const catalog = speakers
  .filter((speaker) => (
    !speaker.calculationDisabled
    && Number.isFinite(speaker.ratedPower)
    && speaker.ratedPower > 0
    && Number.isFinite(speaker.sensitivityDb)
  ))
  .map((speaker) => {
    const specification = speakerSpecifications[speaker.model] || {}
    const result = calculateSplAtDistance(speaker.sensitivityDb, speaker.ratedPower, 1)
    const vertical = specification.verticalCoverageDeg ?? specification.verticalCoverage
    return {
      model: speaker.model,
      axisSpl: result.oneMeterSpl,
      horizontal: Number.isFinite(specification.horizontalCoverageDeg)
        ? specification.horizontalCoverageDeg
        : null,
      vertical: Number.isFinite(vertical) ? vertical : null,
      ratedPower: speaker.ratedPower,
      sensitivityDb: speaker.sensitivityDb,
    }
  })

const speakerByModel = new Map(catalog.map((speaker) => [speaker.model, speaker]))
const availableSpeakers = catalog.filter((speaker) => (
  Number.isFinite(speaker.horizontal) && Number.isFinite(speaker.vertical) && Number.isFinite(speaker.axisSpl)
))

function speakerSpec(model) {
  return speakerByModel.get(model) || null
}

function normalizeGroupName(value) {
  if (typeof value !== 'string') return { name: '', error: '分组名无效' }
  if (/[\r\n\u2028\u2029]/u.test(value)) return { name: '', error: '分组名不能换行' }
  const name = value.trim()
  if (!name) return { name: '', error: '分组名不能为空' }
  if (name === NEW_GROUP_OPTION) return { name: '', error: '此名称用于新建分组' }
  if (Array.from(name).length > 12) return { name: '', error: '分组名最多12个字符' }
  return { name, error: '' }
}

function emptyScene() {
  return {
    length: 20,
    width: 12,
    front: 3,
    rear: 18,
    ear: 1.2,
    target: 80,
    systemLevelDb: -10,
    seatX: 3,
    seatY: 0,
    selectedId: null,
    speakers: [],
  }
}

function createScene({ model, count } = {}) {
  const specification = speakerSpec(model)
  if (!specification) return emptyScene()

  const speakerCount = Number.isInteger(count) && count > 0 ? count : 1
  const centerCount = speakerCount % 2 ? 1 : 0
  const pairCount = (speakerCount - centerCount) / 2
  const rowGap = pairCount > 1 ? Math.min(1.2, 14 / (pairCount - 1)) : 0
  const positions = []
  let id = 1

  if (centerCount) positions.push({ id: id++, x: 1, y: 0, yaw: 0 })
  for (let row = 0; row < pairCount; row += 1) {
    const x = 1 + row * rowGap
    positions.push({ id: id++, x, y: 4.2, yaw: -15 })
    positions.push({ id: id++, x, y: -4.2, yaw: 15 })
  }

  return {
    ...emptyScene(),
    selectedId: 1,
    speakers: positions.map((position) => ({
      ...position,
      model: specification.model,
      group: '主扩',
      on: true,
      height: 5.2,
      tilt: 18,
      horizontal: specification.horizontal,
      vertical: specification.vertical,
      axisSpl: specification.axisSpl,
    })),
  }
}

module.exports = {
  SYSTEM_LEVELS, GROUPS, NEW_GROUP_OPTION, ROOM_LIMITS, createScene, catalog, availableSpeakers, speakerSpec,
  normalizeGroupName,
}
