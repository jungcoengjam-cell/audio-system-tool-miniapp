'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { calculateProfessionalSpeakerCable } = require('../utils/cable')
const records = require('../utils/records')
const { STORAGE_KEY } = require('../utils/primary-navigation')

const storage = new Map()
global.wx = {
  getStorageSync: key => storage.has(key) ? structuredClone(storage.get(key)) : '',
  setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
  removeStorageSync: key => storage.delete(key),
  showToast() {},
}

function page(route) {
  let definition
  global.Page = value => { definition = value }
  const entry = require.resolve('../pages/' + route)
  delete require.cache[entry]
  require(entry)
  return {
    ...definition,
    data: structuredClone(definition.data),
    setData(patch, done) { Object.assign(this.data, patch); done?.() },
  }
}

test('专业音箱线按未舍入的功率查表，所有档位均包含上限', () => {
  const rows = [[50, 0.8], [300, 1.6], [600, 2.4], [800, 3.2], [1500, 4]]
  const select = totalPowerW => calculateProfessionalSpeakerCable({ totalPowerW, distanceMeters: 50 })
  rows.forEach(([threshold, area], index) => {
    assert.equal(select(threshold / 1.5 - 0.01).selectedArea, area)
    assert.equal(select(threshold / 1.5).selectedArea, area)
    assert.equal(select(threshold / 1.5 + 0.01).selectedArea, rows[index + 1]?.[1] || 0)
  })
  assert.equal(select(200.01).designPowerW, 300.015)
  assert.equal(select(1000).isWithinStandard, true)
  assert.equal(select(1000.04).designPowerW, 1500.1)
})

test('线材页、原生图片与新记录一致，旧记录有差异时不生成替代图', () => {
  const cable = page('cable/cable')
  cable.onLoad()
  cable.onModeTap({ currentTarget: { dataset: { index: 1 } } })
  for (const [field, value] of [['professionalDistanceText', '50'], ['professionalPowerText', '1000.02']]) {
    cable.onInput({ currentTarget: { dataset: { field } }, detail: { value } })
    cable.onInputBlur()
  }
  const record = cable.getRecordPayload()
  assert.equal(cable.data.result.status, '需工程复核')
  assert.match(record.resultText, /设计带载功率：1500\.03 W/)
  assert.match(record.summary, /需工程复核/)
  const image = require('../pages/cable/cable-report').buildCableReportPayload(cable.data)
  assert.equal(image.spec, '超出公司线材表范围')
  assert.match(image.warnings[0], /1500\.03 W/)
  const { buildReportImageTasks } = require('../pages/records/report-snapshot-adapter')
  const measure = { measureText: text => ({ width: text.length * 20 }) }
  const build = record => buildReportImageTasks({ type: 'calculation', record }, '', measure)
  assert.equal(build(record).ok, true)
  const legacy = cable.getRecordPayload(cable.data, calculateProfessionalSpeakerCable({ totalPowerW: 1000, distanceMeters: 50 }))
  const frozen = structuredClone(legacy)
  assert.match(build(legacy).error, /不一致/)
  assert.deepEqual(legacy, frozen)
  cable.onUnload()
})

test('工具、依据切回项目时，实际页面同步最近标签', () => {
  const projects = page('projects/projects')
  for (const [route, tab] of [['tools/tools', 'tools'], ['index/index', 'basis']]) {
    page(route).onShow()
    assert.equal(storage.get(STORAGE_KEY), tab)
    projects.onShow()
    assert.equal(storage.get(STORAGE_KEY), 'projects')
  }
})

test('生成前刷新一次来源指纹，项目选择页同步更名', t => {
  const project = records.createProject('更名前')
  records.saveRecord({
    module: 'cable', title: '项目线材计算', summary: '测试记录',
    resultText: '回归测试记录', preferences: { mode: 'professional', distanceMeters: 10 },
  }, { projectId: project.id })
  const model = require('../pages/records/report-model')
  const fingerprint = t.mock.method(model, 'getReportSourceFingerprint')
  const report = page('records/report')
  report.onLoad({ id: project.id })
  records.updateProject(project.id, { name: '更名后' })
  fingerprint.mock.resetCalls()
  report.generateReport()
  assert.equal(report.data.projectName, '更名后')
  assert.equal(report.reportSource.project.name, '更名后')
  assert.equal(fingerprint.mock.callCount(), 1)
  assert.equal(report.data.mode, 'select')
  assert.match(report.data.pageStatus, /重新生成/)
})

test('不支持直接分享 PDF 时，打开弹窗失败后可再次确认打开', () => {
  const report = page('records/report')
  report._reportPdfPath = '/user/project.pdf'
  report.reportSignature = report._reportPdfSignature = 'current'
  let modal
  wx.showModal = options => { modal = options }
  report.shareReportPdf()
  assert.ok([...modal.confirmText].length <= 4)
  modal.fail()
  assert.match(report.data.pdfStatusText, /失败/)
  let opened = 0
  report.openReportPdf = () => { opened++ }
  report.shareReportPdf()
  modal.success({ confirm: true })
  assert.equal(opened, 1)
})

test('设置与关于页保留已有偏好，设置不提供一键重置', () => {
  const settings = page('settings/settings')
  const keys = [
    'audioTool.limiter.preferences', 'audioTool.spl.preferences', 'audioTool.spl.coverage.preferences',
    'audioTool.cable.preferences', 'audioTool.camera.preferences', 'audioTool.ledScreen.preferences',
    'audioTool.gainStructure.preferences', 'audioTool.dmxAddress.preferences', 'audioTool.toolVisibility.v1',
  ]
  keys.forEach(key => storage.set(key, { retained: true }))
  storage.set('audioTool.toolVisibility.v1', { version: 1, hiddenToolIds: ['camera'] })
  const before = structuredClone(storage)
  let route
  wx.navigateTo = options => { route = options.url }
  wx.getStorageInfoSync = () => ({ currentSize: 90, limitSize: 100 })
  settings.onShow()
  assert.equal(typeof settings.resetPreferences, 'undefined')
  assert.equal(settings.data.storageWarning, true)
  settings.openAbout()
  assert.equal(route, '/pages/settings/about')
  const about = page('settings/about')
  about.onShow()
  assert.equal(about.data.storageHealth.percent, 90)
  assert.deepEqual(storage, before, '查看设置和关于页不得修改任何偏好')
})

test('项目新建遇到同名时保留输入，明确选择后才打开已有记录', t => {
  let modal, url
  wx.showModal = options => { modal = options }
  wx.navigateTo = options => { url = options.url }
  t.after(() => { delete wx.showModal; delete wx.navigateTo })
  const name = '场'.repeat(30)
  const original = records.createProject(name)
  const before = records.getProjects()
  const home = page('projects/projects')
  for (const input of [name, '  ' + name + '  ', name + '超长']) {
    home.createProject()
    home.onProjectNameInput({ detail: { value: input } })
    modal = null
    home.submitCreateProject()
    assert(modal && modal.title === '已有同名项目')
    assert.equal(modal.cancelText, '返回改名')
    modal.success({ confirm: false })
    assert.equal(home.data.createProjectVisible, true)
    assert.equal(home.data.projectNameDraft, input)
    assert.equal(url, undefined)
  }
  home.createProject()
  home.onProjectNameInput({ detail: { value: name } })
  home.submitCreateProject()
  modal.success({ confirm: true })
  assert.equal(url, '/pages/records/project?id=' + original.id)
  assert.equal(home.data.createProjectVisible, false)
  assert.deepEqual(records.getProjects(), before)
  home.createProject()
  home.onProjectNameInput({ detail: { value: name } })
  home.submitCreateProject()
  modal.success({ confirm: false })
  home.onProjectNameInput({ detail: { value: '独立场地' } })
  home.submitCreateProject()
  assert.equal(records.getProjects().length, before.length + 1)
})
