'use strict'

const assert = require('node:assert/strict')
const { buildProjectContentView, getLightingPlacementSummary } = require('../../pages/records/project-view-model')

const projectId = 'project-stable-a'
const otherProjectId = 'project-stable-b'
const records = [
  { id: 'record-a', module: 'limiter', projectIds: [projectId], title: '主扩限幅方案', summary: '阈值 -3 dB', preferences: { threshold: -3 } },
  { id: 'record-b', module: 'camera', projectIds: [projectId], title: '机位视场', summary: '远端覆盖', preferences: { tilt: 12 } },
  { id: 'record-other', module: 'limiter', projectIds: [otherProjectId], title: '不可见项目的记录', summary: '不能搜索到' },
]
const wiringSchedule = {
  lines: [
    { id: 'line-stable', code: 'A021', fromDevice: '调音台', fromPort: 'OUT-01', toDevice: '功放', toPort: 'IN-01', lengthText: '18', spec: '2×2.5 mm²', status: 'checked' },
  ],
}
const lightingFixtures = [
  { stableId: 'fixture-stable', groupName: '舞台面光', fixtureIndex: 2, fixtureModel: '面光灯', universeLabel: 'A', addressText: 'A:0013', rangeText: 'A:0013–A:0024' },
]
const immutableSnapshot = JSON.stringify({ records, wiringSchedule, lightingFixtures })

const all = buildProjectContentView({ projectId, records, wiringSchedule, lightingFixtures, hasLightingContext: true })
assert.deepEqual(all.visibleRecords.map(({ id }) => id), ['record-a', 'record-b'])
assert.equal(all.visibleWiringLines.length, 1)
assert.equal(all.visibleWiringLines[0].endpointSummary, '调音台 · OUT-01 → 功放 · IN-01')
assert.equal(all.visibleLightingFixtures[0].addressSummary, '域 A · A:0013–A:0024')
assert.equal(all.visibleCount, 4)

const wire = wiringSchedule.lines[0]
const groupedSchedule = {
  devices: [
    { id: 'source-a', type: 'custom', name: '调音台' },
    { id: 'source-b', type: 'custom', name: '调音台' },
  ],
  lines: [
    { ...wire, fromDeviceId: 'source-a' },
    { ...wire, id: 'return', code: 'A022', toDeviceId: 'source-a', fromDevice: '功放', toDevice: '调音台' },
    { ...wire, id: 'pending', code: 'A023', fromDeviceId: 'source-a', status: 'pending' },
    { ...wire, id: 'other', code: 'A024', fromDeviceId: 'source-b', status: 'connected' },
    { ...wire, id: 'room', code: 'A025', fromDeviceId: 'source-a', fromLocation: '二楼' },
    { ...wire, id: 'long', code: 'A026', fromDeviceId: 'source-a', fromLocation: '二楼', spec: '另一规格', toPort: 'BALANCED IN 01' },
  ],
}
const snapshot = JSON.stringify(groupedSchedule)
const groupedView = (options) => buildProjectContentView({ filter: 'wiring', wiringSchedule: groupedSchedule, ...options })
const grouped = groupedView()
assert.deepEqual(grouped.visibleWiringLines.map((row) => row.id), ['line-stable', 'pending', 'return', 'other', 'room', 'long'])
const [head, next, reverse, other, room, long] = grouped.visibleWiringLines
assert.deepEqual(head.heading, { from: '调音台 · 1', to: '功放', count: 2, spec: wire.spec })
assert.equal(head.spec, '')
assert.equal(next.groupId, head.id)
assert.equal(next.last, true)
assert.deepEqual([reverse.heading.from, reverse.heading.to], ['功放', '调音台 · 1'])
assert.equal(other.heading.from, '调音台 · 2')
assert.equal(room.heading.from, '二楼 / 调音台 · 1')
assert.equal(room.heading.spec, '')
assert.equal(room.spec, wire.spec)
assert.equal(room.long, false, '长端口不影响同组短端口的列宽')
assert.equal(long.long, true)
assert.equal(grouped.wiringPendingCount, 2)
const pending = groupedView({ wiringPendingOnly: true })
assert.deepEqual(pending.visibleWiringLines.map((row) => row.id), ['pending', 'other'])
assert.equal(pending.visibleWiringLines[0].heading.count, 1)
assert.equal(groupedView({ wiringPendingOnly: true, searchText: 'A024' }).wiringPendingCount, 1)
const emptyPending = groupedView({ wiringPendingOnly: true, searchText: 'A021' })
assert.equal(emptyPending.showWiring, true, '没有待核对匹配项时仍可退出筛选')
assert.equal(emptyPending.visibleCount, 0)
assert.equal(JSON.stringify(groupedSchedule), snapshot)

const calculations = buildProjectContentView({ projectId, records, wiringSchedule, lightingFixtures, filter: 'calculations' })
assert.deepEqual(calculations.visibleRecords.map(({ id }) => id), ['record-a', 'record-b'])
assert.equal(calculations.visibleWiringLines.length, 0)
assert.equal(calculations.visibleLightingFixtures.length, 0)

const searchRecord = buildProjectContentView({ projectId, records, wiringSchedule, lightingFixtures, filter: 'calculations', searchText: '阈值 -3' })
assert.deepEqual(searchRecord.visibleRecords.map(({ id }) => id), ['record-a'])
assert.equal(searchRecord.isSearchEmpty, false)

const searchWiring = buildProjectContentView({ projectId, records, wiringSchedule, lightingFixtures, filter: 'wiring', searchText: 'OUT-01' })
assert.deepEqual(searchWiring.visibleWiringLines.map(({ id }) => id), ['line-stable'])
assert.equal(searchWiring.visibleRecords.length, 0)

const searchLighting = buildProjectContentView({ projectId, records, wiringSchedule, lightingFixtures, filter: 'lighting', searchText: 'A:0013' })
assert.deepEqual(searchLighting.visibleLightingFixtures.map(({ stableId }) => stableId), ['fixture-stable'])
assert.equal(searchLighting.showLighting, true, 'a fixture match should retain the summary section')

const emptyLightingContext = buildProjectContentView({ projectId, filter: 'lighting', hasLightingContext: true })
assert.equal(emptyLightingContext.showLighting, true, 'an empty saved plan should still expose its summary')
assert.equal(emptyLightingContext.isTypeEmpty, false, 'an empty saved plan is not a missing plan')

const noLightingSearchMatch = buildProjectContentView({ projectId, filter: 'lighting', searchText: 'not-a-fixture', lightingFixtures, hasLightingContext: true })
assert.equal(noLightingSearchMatch.showLighting, false, 'search should not show an unrelated plan summary')
assert.equal(noLightingSearchMatch.isSearchEmpty, true)

const lightingReadFailure = buildProjectContentView({ projectId, filter: 'lighting', searchText: 'not-a-fixture', lightingSummaryError: '读取失败' })
assert.equal(lightingReadFailure.showLighting, true, 'a read failure remains visible while searching')
assert.equal(lightingReadFailure.isSearchEmpty, false, 'an unreadable plan should not be reported as a confirmed empty search')

const placementSummary = getLightingPlacementSummary({
  internalRods: [{ id: 'internal-1' }],
  frontRods: [{ id: 'front-1' }],
  legacySideRods: [{ id: 'legacy-1' }],
  positionsById: {
    onRod: { rodId: 'front-1' },
    onGround: { kind: 'ground', x: 0.3, y: 0.4 },
    groundAndRod: { rodId: 'internal-1', ground: true },
    unplaced: null,
    staleRod: { rodId: 'removed-rod' },
  },
}, ['onRod', 'onGround', 'groundAndRod', 'unplaced', 'staleRod'].map((stableId) => ({ stableId })))
assert.deepEqual(placementSummary, { placedCount: 3, groundCount: 2 }, 'ground fixtures count as placed exactly once')

const noCrossProjectLeak = buildProjectContentView({ projectId, records, searchText: '不可见项目的记录' })
assert.equal(noCrossProjectLeak.visibleCount, 0)
assert.equal(noCrossProjectLeak.isSearchEmpty, true)

const emptyFilter = buildProjectContentView({ projectId, records, filter: 'wiring' })
assert.equal(emptyFilter.isTypeEmpty, true)
assert.equal(JSON.stringify({ records, wiringSchedule, lightingFixtures }), immutableSnapshot, 'view building must not mutate stored content')

console.log('project interior view model passed (stable project scope, composed search and filters, actual line/fixture fields, no mutation)')
