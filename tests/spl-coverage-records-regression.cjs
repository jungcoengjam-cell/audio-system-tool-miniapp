'use strict'

const assert = require('assert/strict')

const storage = new Map()
const navigation = []
global.wx = {
  getStorageSync(key) { return storage.get(key) },
  setStorageSync(key, value) { storage.set(key, JSON.parse(JSON.stringify(value))) },
  removeStorageSync(key) { storage.delete(key) },
  navigateTo(options) { navigation.push(options) },
}

let favoritePage
global.Page = (definition) => { favoritePage = definition }

const { GROUPS, normalizeGroupName, createScene, speakerSpec } = require('../pages/products/coverage/scene')
const { coveragePreferences, restoreScene, coverageRecord } = require('../pages/products/coverage/record')
const records = require('../utils/records')
const { openRecordEditor, getSession } = require('../utils/result-record-context')
const { checkFavoriteLoad } = require('../pages/projects/favorite-load-check')
const { buildReportImageTasks } = require('../pages/records/report-snapshot-adapter')
const favoriteDetail = require('../pages/projects/favorite-detail')

function enrichScene(scene) {
  scene.speakers = scene.speakers.map((speaker) => ({ ...speaker, ...speakerSpec(speaker.model) }))
  return scene
}

function makeScene() {
  const scene = enrichScene(createScene({ model: 'TS-803C', count: 2 }))
  scene.length = 28
  scene.width = 18
  scene.front = 3.5
  scene.rear = 24
  scene.ear = 1.3
  scene.target = 82
  scene.systemLevelDb = -6
  scene.seatX = 14.2
  scene.seatY = -2.4
  scene.selectedId = 2
  scene.speakers[0].x = 5.37
  scene.speakers[0].y = 4.3
  scene.speakers[0].yaw = -20.64
  scene.speakers[0].tilt = 21.36
  scene.speakers[1].x = 8.15
  scene.speakers[1].y = -4.1
  return scene
}

assert.deepEqual(GROUPS, ['主扩', '补声', '延时', '前补', '侧补', '后补', '返听'], '保留原分组并增加常见补声组')
assert.deepEqual(normalizeGroupName('  前补侧补后补返听一二三四  '),
  { name: '前补侧补后补返听一二三四', error: '' }, '12 个字符的分组名可用并自动去除首尾空格')

const scene = makeScene()
scene.speakers[0].group = '二层延时'
const preferences = coveragePreferences(scene)
assert.deepEqual(Object.keys(preferences), ['coverage'])
assert.equal(preferences.coverage.version, 1, '自定义组沿用现有保存版本')
assert.deepEqual(Object.keys(preferences.coverage.speakers[0]).sort(), ['group', 'height', 'id', 'model', 'on', 'tilt', 'x', 'y', 'yaw'])
for (const key of ['axisSpl', 'horizontal', 'vertical', 'ratedPower', 'sensitivityDb']) {
  assert.equal(Object.hasOwn(preferences.coverage.speakers[0], key), false, `${key} is restored from the current library`)
}

const restored = restoreScene(preferences.coverage)
assert.deepEqual(
  restored.speakers.map(({ id, model, group, on, x, y, height, yaw, tilt }) => ({ id, model, group, on, x, y, height, yaw, tilt })),
  scene.speakers.map(({ id, model, group, on, x, y, height, yaw, tilt }) => ({ id, model, group, on, x, y, height, yaw, tilt })),
)
for (const key of ['length', 'width', 'front', 'rear', 'ear', 'target', 'systemLevelDb', 'seatX', 'seatY', 'selectedId']) {
  assert.equal(restored[key], scene[key])
}
assert.equal(restored.speakers[0].axisSpl, speakerSpec('TS-803C').axisSpl)
assert.equal(restored.speakers[0].horizontal, speakerSpec('TS-803C').horizontal)
assert.equal(restored.speakers[0].ratedPower, speakerSpec('TS-803C').ratedPower)
for (const group of ['', '   ', '1234567890123', '前补\n后补', '＋ 新建分组', null, 12]) {
  const invalidGroup = {
    ...preferences.coverage,
    speakers: [{ ...preferences.coverage.speakers[0], group }],
  }
  assert.equal(restoreScene(invalidGroup), null, '无效组名不恢复场景')
}
const roomCorners = [
  [0, -preferences.coverage.width / 2],
  [0, preferences.coverage.width / 2],
  [preferences.coverage.length, -preferences.coverage.width / 2],
  [preferences.coverage.length, preferences.coverage.width / 2],
]
for (const [seatX, seatY] of roomCorners) {
  const edgeScene = restoreScene({ ...preferences.coverage, seatX, seatY })
  assert(edgeScene, `场地边缘听音点应恢复 x=${seatX}, y=${seatY}`)
  assert.deepEqual([edgeScene.seatX, edgeScene.seatY], [seatX, seatY])
}
for (const outsidePoint of [
  { seatX: -0.1, seatY: 0 },
  { seatX: preferences.coverage.length + 0.1, seatY: 0 },
  { seatX: 0, seatY: -preferences.coverage.width / 2 - 0.1 },
  { seatX: preferences.coverage.length, seatY: preferences.coverage.width / 2 + 0.1 },
]) {
  assert.equal(restoreScene({ ...preferences.coverage, ...outsidePoint }), null, '场地外听音点应拒绝恢复')
}
const edgeScene = createScene({ model: 'TK-M10', count: 4 })
Object.assign(edgeScene, { length: 8, width: 5, front: 2, rear: 8, seatX: 4, seatY: 0 })
const speakerCorners = [[0, -2.5], [0, 2.5], [8, -2.5], [8, 2.5]]
edgeScene.speakers.forEach((speaker, index) => { [speaker.x, speaker.y] = speakerCorners[index] })
const edgeSnapshot = coveragePreferences(edgeScene).coverage
assert.deepEqual(restoreScene(edgeSnapshot).speakers.map(({ x, y }) => [x, y]), speakerCorners,
  '8 × 5 m 场地的四角音箱应原坐标恢复')
for (const [x, y] of [[-0.01, 0], [8.01, 0], [4, -2.51], [4, 2.51]]) {
  const outside = { ...edgeSnapshot, speakers: edgeSnapshot.speakers.map((speaker, index) => index
    ? speaker : { ...speaker, x, y }) }
  assert.equal(restoreScene(outside), null, `场地外音箱应拒绝恢复 x=${x}, y=${y}`)
}
const preciseSpeaker = { ...edgeSnapshot.speakers[0], x: 0.125, y: -2.375 }
const preciseScene = restoreScene({ ...edgeSnapshot, speakers: [preciseSpeaker] })
assert.deepEqual([preciseScene.speakers[0].x, preciseScene.speakers[0].y], [0.125, -2.375],
  '音箱小数坐标应保持原精度')
assert.equal(restoreScene({ ...preferences.coverage, version: 2 }), null)
assert.equal(restoreScene({ ...preferences.coverage, front: 30 }), null)
assert.equal(restoreScene({ ...preferences.coverage, speakers: [{ ...preferences.coverage.speakers[0], model: 'unknown' }] }), null)
assert.equal(restoreScene({ ...preferences.coverage, speakers: [null] }), null)
const forgedDerivedSnapshot = {
  ...preferences.coverage,
  speakers: preferences.coverage.speakers.map((speaker, index) => index === 0
    ? { ...speaker, axisSpl: 999, horizontal: 360, ratedPower: 1 }
    : speaker),
}
const restoredForged = restoreScene(forgedDerivedSnapshot)
assert.equal(restoredForged.speakers[0].axisSpl, speakerSpec('TS-803C').axisSpl)
assert.equal(restoredForged.speakers[0].horizontal, speakerSpec('TS-803C').horizontal)
assert.equal(restoredForged.speakers[0].ratedPower, speakerSpec('TS-803C').ratedPower)

const componentData = {
  powerCaption: '每只按 25% 额定功率模拟',
  coverage: '88.2%',
  midline: '3.5–24.0 m',
  maxSpl: '96.4 dB',
  minSpl: '75.1 dB',
  spreadDb: '21.3 dB',
  total: '90.6',
  status: '高于目标 8.6 dB',
}
const payload = coverageRecord(scene, componentData)
assert.equal(payload.module, 'spl')
assert.deepEqual(Object.keys(payload.preferences), ['coverage'])
assert.equal(payload.title, '声场覆盖 · 2 只音箱')
assert(payload.resultText.includes('声场覆盖模拟'))
assert(payload.resultText.includes('目标声压：82.0 dB SPL'))
assert(payload.resultText.includes('x=5.4 m, y=4.3 m'))
assert(payload.resultText.includes('自由场直达声'))
assert(!payload.resultText.includes('声压级与功率估算'))

const project = records.createProject('声场覆盖记录回归')
assert(project)
const projectRecord = records.addRecordToProject(payload, project.id, { name: '主扩声场', note: 'A 区覆盖' })
assert(projectRecord)
assert.deepEqual(projectRecord.preferences, payload.preferences)
const favorite = records.saveFavoriteSnapshot(payload)
assert(favorite)
assert.deepEqual(favorite.preferences, payload.preferences)
assert.equal(checkFavoriteLoad(favorite).canLoad, true)
assert.equal(checkFavoriteLoad({ ...favorite, preferences: { coverage: { version: 1, speakers: [null] } } }).canLoad, false)

const favoriteSessionId = openRecordEditor(favorite, 'favorite')
const favoriteSession = getSession(favoriteSessionId)
assert(favoriteSessionId)
assert.equal(favoriteSession.module, 'spl')
assert.deepEqual(favoriteSession.preferences.coverage, payload.preferences.coverage)
assert.match(navigation.at(-1).url, /^\/pages\/spl\/spl\?editorSessionId=/)
const projectSessionId = openRecordEditor(projectRecord, 'project-record', project.id)
assert.deepEqual(getSession(projectSessionId).preferences.coverage, payload.preferences.coverage)
assert.deepEqual(
  restoreScene(getSession(favoriteSessionId).preferences.coverage).speakers.map((speaker) => speaker.group),
  scene.speakers.map((speaker) => speaker.group),
  '收藏重开后恢复常用组和自定义组',
)
assert.deepEqual(
  restoreScene(getSession(projectSessionId).preferences.coverage).speakers.map((speaker) => speaker.group),
  scene.speakers.map((speaker) => speaker.group),
  '项目重开后恢复常用组和自定义组',
)

const outsideAudienceScene = makeScene()
outsideAudienceScene.seatX = 2
const outsideAudiencePayload = coverageRecord(outsideAudienceScene, componentData)
const outsideAudienceProjectRecord = records.addRecordToProject(outsideAudiencePayload, project.id, {
  name: outsideAudiencePayload.title,
  note: '前排前听音点',
})
const outsideAudienceFavorite = records.saveFavoriteSnapshot(outsideAudiencePayload)
assert.equal(outsideAudienceProjectRecord.preferences.coverage.seatX, 2)
assert.equal(outsideAudienceFavorite.preferences.coverage.seatX, 2)
assert.equal(checkFavoriteLoad(outsideAudienceFavorite).canLoad, true)
const outsideAudienceFavoriteSessionId = openRecordEditor(outsideAudienceFavorite, 'favorite')
const outsideAudienceProjectSessionId = openRecordEditor(outsideAudienceProjectRecord, 'project-record', project.id)
assert.equal(restoreScene(getSession(outsideAudienceFavoriteSessionId).preferences.coverage).seatX, 2)
assert.equal(restoreScene(getSession(outsideAudienceProjectSessionId).preferences.coverage).seatX, 2)

const displayedRows = favoriteDetail.formatCoveragePreferenceRows(favorite.preferences)
assert.equal(displayedRows.length, 6)
assert(displayedRows.some((row) => row.label === '音箱 #1' && row.value.includes('5.4 m')))
assert(!displayedRows.some((row) => row.label.startsWith('原始字段')))
favoritePage.favoriteId = favorite.id
favoritePage.data = {}
favoritePage.setData = (patch) => { Object.assign(favoritePage.data, patch) }
assert.equal(favoritePage.refresh({ forceRefresh: true }), true)
assert.equal(favoritePage.data.favorite.moduleLabel, '声场覆盖')
assert.equal(favoritePage.data.favorite.trustLabel, '自由场直达声场模拟')

const measureContext = { measureText(value) { return { width: [...String(value)].length * 10 } } }
const report = buildReportImageTasks({ type: 'calculation', record: projectRecord }, project.name, measureContext)
assert.equal(report.ok, true, report.error)
assert(report.tasks.length > 0)
assert(report.tasks.every((task) => task.title.startsWith('声场覆盖 ·')))
assert(report.tasks.every((task) => task.height > 0 && task.width > 0))

function drawTasks(tasks) {
  const output = []
  const context = {
    font: '',
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, translate() {},
    moveTo() {}, lineTo() {}, quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {},
    setFillStyle() {}, setStrokeStyle() {}, setLineWidth() {}, setTextAlign() {}, fillRect() {},
    measureText(value) { return { width: [...String(value)].length * 10 } },
    fillText(value) { output.push(String(value)) },
  }
  tasks.forEach((task) => task.drawSegment(context, 0, task.height))
  return output.join('\n')
}

const twoSpeakerReport = drawTasks(report.tasks)
assert(twoSpeakerReport.includes('88.2%'))
assert(twoSpeakerReport.includes('82.0 dB SPL'))
assert(twoSpeakerReport.includes('#2 TS-803C'))
const outsideAudienceReport = buildReportImageTasks({
  type: 'calculation',
  record: outsideAudienceProjectRecord,
}, project.name, measureContext)
assert.equal(outsideAudienceReport.ok, true, outsideAudienceReport.error)
assert(drawTasks(outsideAudienceReport.tasks).includes('听音点：x=2.0 m, y=-2.4 m'), '项目报告保留观众区前方的听音点坐标')

const sixteenSpeakerScene = enrichScene(createScene({ model: 'TS-803C', count: 16 }))
const sixteenSpeakerPayload = coverageRecord(sixteenSpeakerScene, componentData)
const sixteenSpeakerReport = buildReportImageTasks({
  type: 'calculation',
  record: sixteenSpeakerPayload,
}, '大场地声场项目', measureContext)
assert.equal(sixteenSpeakerReport.ok, true, sixteenSpeakerReport.error)
assert(sixteenSpeakerReport.tasks.length > 1, '16 只音箱应分页输出完整布局')
const sixteenSpeakerDrawing = drawTasks(sixteenSpeakerReport.tasks)
assert(sixteenSpeakerDrawing.includes('#16 TS-803C'), '最后一只音箱应出现在末页报告图中')
assert(sixteenSpeakerDrawing.includes('88.2%'), '分页报告图仍应保留主要达标率')
assert(sixteenSpeakerDrawing.includes('80.0 dB SPL'), '分页报告图仍应保留主要目标读数')
assert(!sixteenSpeakerDrawing.includes('其余'), '声场覆盖分页不能用“其余”省略末端布局')

console.log('SPL coverage record round-trip regression passed')
