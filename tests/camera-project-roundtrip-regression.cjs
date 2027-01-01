'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { createDelayedEnvironment } = require('./p2-safety-remediation/minimal/delayed-environment.cjs')
const { createProject, addRecordToProject } = require('../utils/records')
const { getProjectReportSections, loadProjectReportSource } = require('../pages/records/report-model')
const { buildReportImageTasks } = require('../pages/records/report-snapshot-adapter')
const { createPdfFromJpegPages } = require('../pages/records/report-pdf')
const { decorateCameraResult, buildCameraResultText } = require('../pages/common/camera-result')
const { cameras } = require('../data/cameras')
const { resolveLibraryOptics } = require('../utils/camera-fov')

for (const preferences of [
  { sceneMode: 'ground', heightMode: 'auto' },
  { sceneMode: 'ground', heightMode: 'fixed' },
  { sceneMode: 'plane', heightMode: 'auto' },
  { sceneMode: 'plane', heightMode: 'fixed' },
  { cameraModel: 'TS-0650JSM', viewIndex: 1 },
  { cameraModel: 'TS-0650JSM', viewIndex: 1, sceneMode: 'plane', heightMode: 'fixed',
    planeWidthText: '6', planeHeightText: '2.5', planeBottomHeightText: '0.8', fixedCameraHeightText: '1.0010' },
  { heightMode: 'fixed', groundWidthText: '1.629', groundDepthText: '9.591', subjectHeightText: '1.697', fixedCameraHeightText: '8.258' },
  { cameraCalculationVersion: 1 },
]) {
  test(JSON.stringify(preferences), async () => {
    const env = createDelayedEnvironment()
    env.storage.set('audioTool.camera.preferences', { cameraModel: 'TV-6124HK', ...preferences })
    const tool = env.loadPage('pages/camera/camera.js')
    tool.onLoad()
    env.flushNextTicks()
    const payload = tool.getRecordPayload()
    const { presentation } = tool.data.result
    for (const [key, value] of Object.entries(preferences)) {
      if (key === 'cameraCalculationVersion') assert.ok(!(key in payload.preferences))
      else assert.equal(payload.preferences[key], value)
    }
    if (preferences.viewIndex) assert.equal(presentation.statusKind, 'horizontal-reference')
    if (preferences.fixedCameraHeightText && !(preferences.cameraModel === 'TS-0650JSM' && preferences.viewIndex === 1)) {
      assert.equal(presentation.statusKind, 'display-unverified')
    }
    const { id } = createProject('摄像机项目')
    addRecordToProject(payload, id)
    const projectsWithLegacySchedule = env.storage.get('audioTool.projects.v1')
    const legacyProject = projectsWithLegacySchedule.find((project) => project.id === id)
    legacyProject.wiringSchedule = {
      version: 1, revision: 1, nextNumber: 2, devices: [],
      lines: [{ id: 'legacy-camera-line', code: 'L001', fromDevice: '调音台', toDevice: '音箱', fromPort: '1', toPort: '2' }],
    }
    env.storage.set('audioTool.projects.v1', projectsWithLegacySchedule)
    const texts = []
    const createCanvas = env.wx.createCanvasContext
    env.wx.createCanvasContext = () => {
      const canvas = createCanvas()
      canvas.fillText = (value) => texts.push(String(value))
      return canvas
    }
    const report = env.loadPage('pages/records/report.js')
    report.onLoad({ id })
    env.flushNextTicks()
    const items = getProjectReportSections(report.reportSource).flatMap(section => section.items)
    const item = items.find(entry => entry.record?.module === 'camera')
    assert.equal(item.record.resultText, payload.resultText)
    assert.equal(Object.hasOwn(report.reportSource.project, 'wiringSchedule'), false)
    assert.deepEqual(items.map((entry) => entry.type), ['calculation'])
    const storageAfterLoad = structuredClone(env.storage)

    report.updateSelection(items.map(entry => entry.id))
    env.flushNextTicks()
    report.generateReport()
    env.flushNextTicks()
    let imageId = 0
    while (env.pending.draws.length || env.pending.canvases.length) {
      if (env.pending.draws.length) env.finishDraw(0)
      else env.finishCanvas(0, `wxfile://preview-${++imageId}.png`)
      env.flushNextTicks()
    }
    assert.equal(report.data.mode, 'preview', report.data.pageStatus)
    assert.deepEqual(env.storage, storageAfterLoad, 'report generation does not mutate the retired project snapshot')
    assert.equal(Object.hasOwn(report._buildingPayload, 'selectedSchedule'), false)
    assert.equal(report._buildingPayload.selectedTypes.includes('wiring'), false)
    assert.equal(JSON.stringify(report._buildingPayload).includes('legacy-camera-line'), false)
    for (const value of [presentation.distanceText, presentation.heightDisplayText, presentation.aimValue, presentation.statusText]) {
      assert.ok(texts.join('').includes(value), value)
    }
    if (preferences.cameraModel === 'TS-0650JSM' && preferences.sceneMode === 'plane') {
      assert.equal(presentation.distanceText, '7.51 m')
      assert.ok(item.record.resultText.includes('目标平面边界保持输入值'))
      assert.ok(item.record.resultText.includes('求解目标面水平距离'))
      assert.ok(texts.join('').includes('水平覆盖下界 · 目标平面'))
      assert.ok(texts.join('').includes('镜头中心 → 目标平面（水平）'))
    }
    if (preferences.sceneMode === 'ground' && preferences.heightMode === 'auto') {
      await checkMixedProjectPdf(env.wx, report)
    }
    const altered = structuredClone(item)
    altered.record.resultText += '!'
    assert.equal(buildReportImageTasks(altered, '', createCanvas()).ok, false)
    altered.record.resultText = payload.resultText
    altered.record.preferences.cameraCalculationVersion = 999
    assert.equal(buildReportImageTasks(altered, '', createCanvas()).ok, false)
    if (payload.preferences.cameraCalculationVersion === 2) {
      delete altered.record.preferences.cameraCalculationVersion
      assert.equal(buildReportImageTasks(altered, '', createCanvas()).ok, false)
    }
  })
}

test('6.1.1 平面旧计算行精确识别并按当前精度导出', () => {
  const env = createDelayedEnvironment()
  const preferences = { cameraModel: 'TV-6124HK', sceneMode: 'plane', heightMode: 'fixed',
    planeWidthText: '6', planeHeightText: '2.5', planeBottomHeightText: '0.8', fixedCameraHeightText: '3.001' }
  env.storage.set('audioTool.camera.preferences', preferences)
  const tool = env.loadPage('pages/camera/camera.js')
  tool.onLoad()
  env.flushNextTicks()
  const payload = tool.getRecordPayload()
  const oldText = buildCameraResultText(tool.data.result, { legacyPlaneCalculationText: true })
  assert.notEqual(oldText, payload.resultText, '6.1.1 fixture differs only in the former plane calculation wording')
  assert.match(oldText, /场地纵深保持输入值/)
  assert.match(oldText, /求解前沿退距/)
  const item = { type: 'calculation', record: { ...payload, resultText: oldText } }
  const canvas = env.wx.createCanvasContext()
  const plan = buildReportImageTasks(item, '', canvas)
  assert.ok(plan.ok, plan.error)
  const texts = []
  canvas.fillText = value => texts.push(String(value))
  plan.tasks[0].drawSegment(canvas, 0, plan.tasks[0].height)
  assert.ok(texts.join('').includes('4.77 m'), '6.1.1 text uses the current displayed distance in the report')
  assert.deepEqual(item.record.preferences, payload.preferences, 'saved preferences remain unchanged')
  assert.equal(item.record.resultText, oldText, 'saved historical text remains unchanged')
  assert.equal(buildReportImageTasks({ ...item, record: { ...item.record, resultText: `${oldText}!` } }, '', canvas).ok, false)
})

test('平面旧精度文本只按完整历史文本识别并保留原展示距离', () => {
  const env = createDelayedEnvironment()
  const preferences = { cameraModel: 'TV-6124HK', sceneMode: 'plane', heightMode: 'fixed',
    planeWidthText: '6', planeHeightText: '2.5', planeBottomHeightText: '0.8', fixedCameraHeightText: '3.001' }
  env.storage.set('audioTool.camera.preferences', preferences)
  const tool = env.loadPage('pages/camera/camera.js')
  tool.onLoad()
  env.flushNextTicks()
  const payload = tool.getRecordPayload()
  const oldResult = structuredClone(tool.data.result)
  const camera = cameras.find(item => item.model === preferences.cameraModel)
  const fov = resolveLibraryOptics(camera, 0)
  const presentation = { statusKind: 'legacy-snapshot', recommendationAllowed: false,
    distanceMeters: oldResult.primaryDistanceMeters, distanceText: `${oldResult.primaryDistanceMeters} m` }
  decorateCameraResult(oldResult, camera, fov, preferences, presentation)
  const oldText = buildCameraResultText(oldResult)
  assert.notEqual(oldText, payload.resultText, 'legacy precision fixture differs from the current presentation')
  assert.match(oldText, /摄像机距目标平面：4.76 m/)
  const item = { type: 'calculation', record: { ...payload, resultText: oldText } }
  const canvas = env.wx.createCanvasContext()
  const plan = buildReportImageTasks(item, '', canvas)
  assert.ok(plan.ok, plan.error)
  const texts = []
  canvas.fillText = value => texts.push(String(value))
  plan.tasks[0].drawSegment(canvas, 0, plan.tasks[0].height)
  assert.ok(texts.join('').includes('4.76 m'), 'legacy report keeps the exact historical distance')
  assert.ok(texts.join('').includes('旧版展示值，未按当前展示精度校核，请勿据此安装。'))
  assert.ok(!texts.join('').includes('摄像机安装建议'))
  const tamperedText = oldText.replace('摄像机距目标平面：4.76 m', '摄像机距目标平面：4.77 m')
  assert.notEqual(tamperedText, oldText)
  assert.equal(buildReportImageTasks({ ...item, record: { ...item.record, resultText: tamperedText } }, '', canvas).ok, false,
    'a changed legacy distance fails complete-text verification')
})

async function checkMixedProjectPdf(wx, report) {
  // 模拟微信 Canvas 2D 和文件系统，使用页面自己的 JPEG 转换流程与 PDF 写入器。
  const files = new Map()
  const canvas = {
    getContext: wx.createCanvasContext,
    createImage: () => ({ set src(path) { this.onload() } }),
  }
  let jpegCount = 0
  wx.env = { USER_DATA_PATH: '/user' }
  wx.getImageInfo = ({ src, success }) => success(report._reportPages.find(page => page.path === src))
  wx.createSelectorQuery = () => ({
    in() { return this }, select() { return this }, fields() { return this },
    exec(callback) { callback([{ node: canvas }]) },
  })
  wx.canvasToTempFilePath = ({ fileType, success }) => {
    assert.equal(fileType, 'jpg')
    const tempFilePath = `/tmp/page-${++jpegCount}.jpg`
    files.set(tempFilePath, Uint8Array.of(0xff, 0xd8, jpegCount, 0xff, 0xd9).buffer)
    success({ tempFilePath })
  }
  wx.getFileSystemManager = () => ({
    getFileInfo({ filePath, success }) { success({ size: files.get(filePath).byteLength }) },
    readFile({ filePath, success }) { success({ data: files.get(filePath) }) },
    writeFile({ filePath, data, success }) { files.set(filePath, data); success() },
    appendFile({ filePath, data, success }) {
      files.set(filePath, Buffer.concat([Buffer.from(files.get(filePath)), Buffer.from(data)]))
      success()
    },
    unlink({ filePath, success }) { files.delete(filePath); success() },
  })
  const { pageCount } = report.data
  report.generateReportPdf()
  await report._pdfPromise
  const { reportPdfPath, pdfStatusText } = report.data
  assert.match(reportPdfPath, /^\/user\/摄像机项目-项目报告-.+\.pdf$/, pdfStatusText)
  assert.deepEqual([...files.keys()], [reportPdfPath])
  assert.equal(jpegCount, pageCount)
  const pdf = Buffer.from(files.get(reportPdfPath)).toString('latin1')
  assert.ok(pdf.startsWith('%PDF-1.4\n'))
  assert.equal(Number(pdf.match(/\/Type \/Pages \/Count (\d+)/)[1]), pageCount)
  assert.equal(pdf.match(/\/Type \/Page /g).length, pageCount)
  const expectedPdf = createPdfFromJpegPages(report._reportPages.map((page, index) => ({
    data: Uint8Array.of(0xff, 0xd8, index + 1, 0xff, 0xd9),
    width: page.width,
    height: page.height,
    logicalWidth: page.width,
    logicalHeight: page.height,
  })))
  assert.deepEqual(Buffer.from(files.get(reportPdfPath)), Buffer.from(expectedPdf))
  const xref = Number(pdf.match(/startxref\n(\d+)\n%%EOF\n$/)[1])
  assert.equal(pdf.slice(xref, xref + 4), 'xref')
}

for (const [path, key, preferences] of [
  ['spl', 'spl', { speakerModel: 'TS-803C', distanceText: '4', speakerCount: 1, summationMode: 'distributed' }],
  ['cable', 'cable', { mode: 'constant', environment: 'indoor', constantPowerText: '100', constantDistanceText: '100' }],
  ['led-screen', 'ledScreen', {}],
]) {
  test(`${key} 新记录保存后可生成项目报告图片任务`, () => {
    const env = createDelayedEnvironment()
    env.storage.set(`audioTool.${key}.preferences`, preferences)
    const tool = env.loadPage(`pages/${path}/${path}.js`)
    tool.onLoad({})
    env.flushNextTicks()
    const payload = tool.getRecordPayload()
    assert.equal(payload.module, key)
    const { id } = createProject('工具报告')
    addRecordToProject(payload, id)
    const item = getProjectReportSections(loadProjectReportSource(id)).flatMap(section => section.items)
      .find(entry => entry.record?.module === key)
    assert.equal(item.record.resultText, payload.resultText)
    const plan = buildReportImageTasks(item, '', env.wx.createCanvasContext())
    assert.ok(plan.ok, plan.error)
    assert.ok(plan.tasks.some(task => task.module === key && task.height > 0))
    item.record.resultText += '!'
    assert.equal(buildReportImageTasks(item, '', env.wx.createCanvasContext()).ok, false)
  })
}

test('旧版展示格式保留原始距离，拒绝替换值与损坏的参数', () => {
  const env = createDelayedEnvironment()
  const { createReportQaStorage, projectId } = require('./homepage-refactor-2026-10-18/revision-2/qa-report-seed.cjs')
  for (const [key, value] of Object.entries(createReportQaStorage())) env.storage.set(key, value)
  const saved = structuredClone(env.storage)
  const expectedProjects = saved.get('audioTool.projects.v1')
  expectedProjects.forEach((project) => { delete project.wiringSchedule })
  const items = getProjectReportSections(loadProjectReportSource(projectId)).flatMap(section => section.items)
  const { record } = items.find(entry => entry.record?.module === 'camera')
  const before = structuredClone(record)
  const canvas = env.wx.createCanvasContext()
  const texts = []
  canvas.fillText = value => texts.push(String(value))
  const build = candidate => buildReportImageTasks({ type: 'calculation', record: candidate }, '', canvas)
  const plan = build(record)
  assert.ok(plan.ok, plan.error)
  const [task] = plan.tasks
  task.drawSegment(canvas, 0, task.height)
  const drawn = texts.join('')
  assert.match(drawn, /摄像机历史记录/)
  assert.match(drawn, /4\.65 m/)
  assert.match(drawn, /旧版展示值.*请勿据此安装/)
  assert.doesNotMatch(drawn, /4\.66 m|摄像机安装建议/)
  assert.deepEqual(record, before)
  assert.ok(env.storage.get('audioTool.projects.v1').every((project) => !Object.hasOwn(project, 'wiringSchedule')))
  assert.deepEqual(env.storage, saved)
  assert.equal(build({ ...record, resultText: record.resultText.replace('4.65 m', '4.66 m') }).ok, false)
  for (const patch of [{ cameraModel: 'unknown' }, { viewLabel: '错误' }, { groundWidthText: '' },
    { cameraCalculationVersion: null }, { cameraCalculationVersion: 3 }, { marginPercent: 15 },
    { groundWidthText: ['6'] }, { marginPercent: [10] }]) {
    assert.equal(build({ ...record, preferences: { ...record.preferences, ...patch } }).ok, false)
  }
})
