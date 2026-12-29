const assert = require('assert')
const { speakers } = require('../data/equipment')
const { calculateSplAtDistance } = require('../utils/spl')
const { speakerSpecifications } = require('../pages/products/data/speaker-specifications')
const { SYSTEM_LEVELS, catalog, availableSpeakers, createScene, speakerSpec } = require('../pages/products/coverage/scene')

assert.deepStrictEqual(SYSTEM_LEVELS, [0, -3, -6, -10, -12, -15], 'system levels expose the specified six choices')

assert(catalog.length > 0, '声场覆盖保留 SPL 目录中的可计算音箱')
assert(catalog.every((item) => (
  item.model
  && Number.isFinite(item.ratedPower)
  && item.ratedPower > 0
  && Number.isFinite(item.sensitivityDb)
  && Number.isFinite(item.axisSpl)
)), '目录只包含有额定功率和灵敏度的音箱')

for (const item of catalog) {
  const speaker = speakers.find((candidate) => candidate.model === item.model)
  const expected = calculateSplAtDistance(speaker.sensitivityDb, speaker.ratedPower, 1)
  const specification = speakerSpecifications[item.model] || {}
  assert.strictEqual(item.axisSpl, expected.oneMeterSpl, `${item.model} 使用单只额定功率的一米轴线声压`)
  assert.strictEqual(item.horizontal,
    Number.isFinite(specification.horizontalCoverageDeg) ? specification.horizontalCoverageDeg : null,
    `${item.model} 水平覆盖角只取说明书明确值`)
  const vertical = specification.verticalCoverageDeg ?? specification.verticalCoverage
  assert.strictEqual(item.vertical, Number.isFinite(vertical) ? vertical : null,
    `${item.model} 垂直覆盖角只取说明书明确值`)
}

assert(availableSpeakers.length > 0, '新增与换型目录包含可估算声场的库内型号')
assert(availableSpeakers.every((item) => Number.isFinite(item.axisSpl)
  && Number.isFinite(item.horizontal) && Number.isFinite(item.vertical)),
  '只有轴向 SPL、水平角、垂直角齐全的库型号可新增或换型')
assert(availableSpeakers.some((item) => item.model === 'TS-803C'), 'TS-803C 可从库内选择')
assert(!availableSpeakers.some((item) => item.model === 'KA-2100HS'), '缺覆盖角型号不提供为新增选择')
assert.strictEqual(speakerSpec('KS-153'), null, '不可计算的分通道音箱不进入声场覆盖目录')
assert.deepStrictEqual(speakerSpec('KA-2100HS'), {
  model: 'KA-2100HS', axisSpl: 130, horizontal: null, vertical: null, ratedPower: 800, sensitivityDb: 101,
}, '未明确标注覆盖角的真实 SPL 型号保留 null')

const empty = createScene()
assert.deepStrictEqual(empty, {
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
}, '没有被传入的库型号时保持空场地，不生成虚拟音箱')
assert.deepStrictEqual(createScene({ model: 'unknown' }), empty, '未知型号返回空场景')
assert.deepStrictEqual(createScene({ model: '' }), empty, '没有型号时返回空场景')

const single = createScene({ model: 'TS-803C', count: 0 })
assert.strictEqual(single.speakers.length, 1, '已选完整型号但未选数量时带入一只')
assert.strictEqual(single.selectedId, 1)
assert.deepStrictEqual(
  [single.speakers[0].id, single.speakers[0].x, single.speakers[0].y, single.speakers[0].yaw],
  [1, 1, 0, 0],
  '单只音箱中置',
)
assert.strictEqual(single.speakers[0].axisSpl, speakerSpec('TS-803C').axisSpl)
assert.strictEqual(single.speakers[0].horizontal, 100)
assert.strictEqual(single.speakers[0].vertical, 90)

const pair = createScene({ model: 'TS-803C', count: 2 }).speakers
assert.deepStrictEqual(pair.map(({ id, y, yaw }) => [id, y, yaw]), [[1, 4.2, -15], [2, -4.2, 15]], '双只左右镜像')

const many = createScene({ model: 'TS-803C', count: 7 }).speakers
assert.strictEqual(many.length, 7, '多只场景保留所选只数')
assert.strictEqual(new Set(many.map((item) => item.id)).size, many.length, '每只音箱使用稳定且唯一的正整数 ID')
assert(many.every((item) => Number.isInteger(item.id) && item.id > 0), '音箱 ID 为正整数')
assert(new Set(many.map((item) => `${item.x},${item.y}`)).size > 2, '多只音箱采用不同位置')
assert(many.every((item) => item.model === 'TS-803C' && item.group === '主扩' && item.on),
  '选择型号后音箱使用该型号作为主扩开启')

const missingAngles = createScene({ model: 'KA-2100HS', count: 2 })
assert.strictEqual(missingAngles.speakers.length, 2, 'SPL 导入的缺覆盖角型号保留原音箱数量')
assert(missingAngles.speakers.every((item) => item.model === 'KA-2100HS' && item.axisSpl === 130
  && item.horizontal === null && item.vertical === null),
  'SPL 导入保留真实型号与声压，缺角不推算、不填默认值')
assert(!availableSpeakers.includes(speakerSpec('KA-2100HS')), '导入缺角型号不会成为新增/换型选项')

console.log('SPL coverage scene regression passed')
