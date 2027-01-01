'use strict'

const assert = require('node:assert/strict')
const { test } = require('node:test')
const { buildReportImageTasks } = require('../pages/records/report-snapshot-adapter')
const { buildResultReportPayload } = require('../utils/result-report')
const reports = require('../pages/common/report-modules')

function page(module, preferences) {
  const name = module === 'gainStructure' ? 'gain-structure' : module
  global.wx = { getStorageSync: key => key === 'audioTool.' + module + '.preferences' ? preferences : '' }
  let definition
  global.Page = value => { definition = value }
  const entry = require.resolve('../pages/' + name + '/' + name)
  delete require.cache[entry]
  require(entry)
  const instance = {
    ...definition, data: structuredClone(definition.data),
    setData(patch, done) { Object.assign(this.data, patch); done?.() },
  }
  instance.onLoad()
  assert(instance.data.result, JSON.stringify(preferences))
  return instance
}

function canvas() {
  return new Proxy({
    texts: [], paths: [], fills: [], images: [], arcs: [], dashes: [], gradients: [], measurements: [],
    drawImage(...args) { this.images.push(args) },
    arc(...args) { this.arcs.push(args) },
    setLineDash(pattern) { this.dashes.push(pattern) },
    bezierCurveTo(...args) { this.points.push(args) },
    createLinearGradient(...coords) {
      const stops = []
      this.gradients.push({ coords, stops })
      return { addColorStop(offset, color) { stops.push([offset, color]) } }
    },
    measureText(text) {
      this.measurements.push(String(text))
      const size = Number(this.font.match(/([\d.]+)px/)[1])
      return { width: [...text].reduce((w, c) => w + (c.codePointAt(0) < 256 ? 0.57 : 1) * size, 0) }
    },
    fillText(text, x, y) { this.texts.push([text, x, y]) },
    setFillStyle(color) { this.fills.push(color) },
    beginPath() { this.points = [] },
    moveTo(x, y) { this.points.push([x, y]) },
    lineTo(x, y) { this.points.push([x, y]) },
    stroke() { this.paths.push(this.points) },
  }, { get: (object, key) => object[key] || (() => {}) })
}

function pdf(record) {
  const measureContext = canvas()
  const build = buildReportImageTasks({ type: 'calculation', record }, '', measureContext)
  assert(build.ok, build.error)
  const task = build.tasks[0]
  const ctx = canvas()
  task.drawSegment(ctx, 0, task.height)
  assert(ctx.texts.every(([, x, y]) => x >= 0 && x < 750 && y > 0 && y <= task.height))
  return ctx
}

function assertPreparedReportFlow(moduleName, preferences, expectedDrawMeasures) {
  const tool = page(moduleName, preferences)
  const report = reports[moduleName]()
  const record = moduleName === 'limiter'
    ? tool.buildResultReportRecord()
    : tool.getRecordPayload()
  const payload = moduleName === 'spl'
    ? report.buildSplReportPayload(tool.data)
    : buildResultReportPayload(record)
  if (moduleName === 'limiter') payload.power = tool.data.result
  if (moduleName === 'gainStructure') {
    payload.resultNature = report.getCanonicalResultNature(record.resultText)
    payload.gain = tool.data.result
  }

  const baselineMeasure = canvas()
  const baselineHeight = moduleName === 'spl'
    ? report.calculateSplReportHeight(payload, baselineMeasure)
    : report.calculateResultReportHeight(payload, baselineMeasure)
  const baselineDraw = canvas()
  if (moduleName === 'spl') report.drawSplReport(baselineDraw, payload, baselineHeight)
  else report.drawResultReport(baselineDraw, payload, baselineHeight)

  const pageMeasure = canvas()
  const priorWx = global.wx
  global.wx = {
    ...priorWx,
    createCanvasContext: () => pageMeasure,
    canvasToTempFilePath() {},
  }
  let drawing
  try {
    drawing = tool.generateResultReportImage({ prepare: true })
  } finally {
    global.wx = priorWx
  }
  assert(drawing && typeof drawing.draw === 'function', `${moduleName} page prepares a report drawing`)
  assert.equal(drawing.height, baselineHeight, `${moduleName} page keeps the calculated canvas height`)
  const pageDraw = canvas()
  drawing.draw(pageDraw)
  for (const key of ['texts', 'paths', 'images', 'arcs', 'dashes', 'gradients']) {
    assert.deepEqual(pageDraw[key], baselineDraw[key], `${moduleName} prepared page preserves ${key}`)
  }
  assert(pageMeasure.measurements.length + pageDraw.measurements.length
    < baselineMeasure.measurements.length + baselineDraw.measurements.length,
  `${moduleName} prepared page measures its layout only once`)
  assert.equal(pageDraw.measurements.length, expectedDrawMeasures,
    `${moduleName} draw retains only its measured dynamic labels`)

  const projectMeasure = canvas()
  const projectPlan = buildReportImageTasks({ type: 'calculation', record: tool.getRecordPayload() }, '', projectMeasure)
  assert(projectPlan.ok, projectPlan.error)
  const projectDraw = canvas()
  projectPlan.tasks[0].drawSegment(projectDraw, 0, projectPlan.tasks[0].height)
  assert.equal(projectDraw.measurements.length, expectedDrawMeasures,
    `${moduleName} project snapshot draw reuses its calculated layout`)
}

function compare(tool) {
  const record = tool.getRecordPayload()
  const report = reports[record.module]()
  const output = pdf(record)
  const light = canvas()
  const dark = canvas()
  for (const [theme, ctx] of [['light', light], ['dark', dark]]) {
    if (record.module === 'spl') {
      const payload = report.buildSplReportPayload(tool.data)
      assert.deepEqual(payload.result.plotPoints, tool.data.result.plotPoints)
      report.drawSplReport(ctx, payload, report.calculateSplReportHeight(payload, ctx), theme)
    } else if (record.module === 'cable') {
      const payload = report.buildCableReportPayload(tool.data)
      assert.deepEqual(payload.chart, tool.data.chart)
      report.drawCableReport(ctx, payload, report.buildCableReportLayout(ctx, payload), theme)
    } else {
      const payload = buildResultReportPayload(tool.buildResultReportRecord?.() || record)
      if (record.module === 'limiter') payload.power = tool.data.result
      else payload.gain = tool.data.result
      report.drawResultReport(ctx, payload, report.calculateResultReportHeight(payload, ctx), theme)
    }
  }
  assert.deepEqual(dark.texts, light.texts)
  assert.deepEqual(dark.paths, light.paths)
  assert.notDeepEqual(dark.fills, light.fills)
  if (record.module === 'limiter') {
    const main = ctx => {
      const end = ctx.texts.findIndex(([s]) => s === '限幅器参数')
      assert(end > 0)
      return ctx.texts.slice(0, end)
    }
    assert.deepEqual(main(output), main(light))
  } else {
    assert.deepEqual(output.texts, light.texts)
    assert.deepEqual(output.paths, light.paths)
  }
  for (const key of ['images', 'arcs', 'dashes']) {
    assert.deepEqual(output[key], light[key])
    assert.deepEqual(dark[key], light[key])
  }
  assert.deepEqual(output.gradients, light.gradients)
  return output
}

test('声压级测点采用线性距离，20 m 外仅保留精确读数与提示', () => {
  for (const d of [1, 1.01, 1.1234567890123457, 2, 4, 6, 11.25, 20, 20.01, 1000]) {
    const tool = page('spl', { speakerModel: 'TS-803C', speakerCount: 1, distanceText: String(d), summationMode: 'distributed' })
    const ctx = compare(tool)
    const curve = ctx.paths.find(path => path.length === 10 && path[1].length === 6)
    assert(curve && curve[0][1] < curve.at(-1)[5])
    const text = ctx.texts.map(([s]) => s)
    const caption = ctx.texts.find(([s]) => s === '距离曲线 · 1–20 m')
    assert(caption && caption[2] < curve[0][1] - 40)
    assert(text.join('').includes('测量距离 ' + tool.data.result.distanceMeters + ' m'))
    if (d > 20) {
      const warning = ctx.texts.find(([s]) => s === '当前测量距离超出曲线范围')
      assert(caption[2] < warning[2] && warning[2] < curve[0][1] - 20)
    }
    const plotLabels = ctx.texts.filter(([, , y]) => y >= curve[0][1] - 40 && y <= curve[0][1] + 200)
    for (const point of tool.data.result.plotPoints) {
      const tick = point.distanceMeters + (point.distanceMeters === 20 ? ' m' : '')
      assert.equal(plotLabels.some(([s]) => s === tick), point.showTick)
      if (point.standard) {
        const reading = plotLabels.find(([s]) => s === String(point.spl))
        assert(reading)
        assert.equal(reading[2] > curve[0][1] + point.y * 1.27, point.distanceMeters === 2)
      }
    }
    for (const row of tool.data.result.distanceRows) {
      assert(text.includes(row.distanceMeters + ' m') && text.includes(row.spl + ' dB SPL'))
      if ([1, 2, 4, 8, 12, 16, 20].includes(row.distanceMeters)) assert(text.includes(String(row.spl)))
    }
    assert.equal(text.includes('当前测量距离超出曲线范围'), d > 20)
    assert.equal(ctx.gradients[0].stops.length, 2)
    assert(text.includes('理论声压级') && text.includes(tool.data.result.soundScene))
    const marker = ctx.arcs.find(([, , radius]) => radius === 20 || radius === 21)
    assert.equal(!!marker, d <= 20)
    if (marker) {
      const point = tool.data.result.plotPoints.find(p => p.isSelected)
      assert(Math.abs(marker[0] - (102 + point.x * 5.46)) < 1e-6)
      assert(Math.abs(marker[1] - (curve[0][1] + point.y * 1.27)) < 1e-6)
    }
  }
})

test('室外截断、未舍入设计带载功率跨档及表外警告与工具页一致', () => {
  for (const [mode, power, distance, bracket] of [
    ['constant', 100, 100, 100], ['constant', 100, 100.1234567, 250],
    ['constant', 1000, 750, 750], ['constant', 1000, 751, null],
    ['professional', 200, 100, 300], ['professional', 200.01, 100, 600],
    ['professional', 1000, 100, 1500], ['professional', 1000.02, 100, null],
    ['professional', 100, 101, null],
  ]) {
    const tool = page('cable', { mode, environment: power === 100 ? 'indoor' : 'outdoor',
      constantPowerText: String(power), constantDistanceText: String(distance),
      professionalPowerText: String(power), professionalDistanceText: String(distance) })
    const { chart, result } = tool.data
    assert.equal(chart?.bracket ?? null, bracket)
    const ctx = compare(tool)
    const text = ctx.texts.map(([s]) => s).join('')
    const stair = ctx.paths.find(path => path.length === 10 || path.length === 8)
    if (chart) {
      assert.equal(stair.length, chart.steps.length * 2)
      const captionEnd = ctx.texts.findIndex(([s]) => s === (result.hasFormula ? '公式校核下限' : '线材载流量'))
      assert(captionEnd > 0)
      const main = ctx.texts.slice(0, captionEnd).map(([s]) => s).join('')
      const markers = ctx.texts.slice(0, captionEnd).filter(([s]) => s === chart.marker || s.startsWith(chart.marker + ' · '))
      assert.equal(markers.length, 1, '读数标签只在图中或图注出现一次')
      assert(main.includes(result.hasFormula ? '单程距离 (m)' : '设计带载功率 (W)'))
      assert(ctx.fills.includes('#eaf3ff') && ctx.fills.includes('#005eb8'))
      assert.deepEqual(ctx.dashes, [[6, 4], []])
      assert.equal(ctx.arcs[0][0], 142 + chart.x * 5.26)
      assert(text.includes(result.hasFormula ? 'RVV 2×' + result.selectedArea : tool.data.speakerSpec.conductor))
      const power = result.hasFormula ? tool.data.constantPowerText : tool.data.professionalPowerText
      const lookup = result.hasFormula ? result.powerBracket : chart.bracket + ' W'
      assert(main.includes(`总功率 ${power} W → 设计带载 ${result.designPowerW} W → 查表 ${lookup} 档`))
      assert(main.includes(result.hasFormula ? '距离档 ' + result.distanceBracket : '专业音箱线'))
      if (result.hasFormula && tool.data.environmentIndex === 1) assert(main.includes('室外加粗'))
      if (chart.truncated) assert(text.includes('超过 750 m 的室外规格需工程复核'))
      if (mode === 'constant' && distance === 100) {
        assert.equal(text.split('距离档 100 m').length, 2)
        assert(text.includes('线材规格只能选大，不能选小。'))
        assert(!ctx.texts.some(([s]) => /^[，。；]+$/.test(s)))
      }
    } else {
      assert(!stair)
      assert.equal(text.split('工程复核条件').length, 2)
      assert(text.indexOf('工程复核条件') < text.indexOf('输入参数'))
      assert(ctx.fills.includes('#fff3df') && ctx.fills.includes('#fff8ea'))
      result.warnings.forEach(w => assert(text.includes(w)))
      if (result.indoorArea) {
        assert(text.includes('所示为室内规格，室外加粗后超出常用规格范围。'))
        assert(!text.includes('并按室外要求加粗约 1 mm²'))
      }
    }
  }
})

test('三种功率关系、旧记录缺参数与原值冲突', () => {
  for (const [amplifierModel, speakerModel, message] of [
    ['KT-P21000', 'KA-2100H', '超出音箱额定'], ['KT-P21000', 'KS-405S', '动态余量有限'],
    ['TC-2200B', 'KA-2100H', '功放输出受限，注意削波风险'],
  ]) {
    const tool = page('limiter', { amplifierModel, speakerModel, count: 1, mode: 'stereo',
      wiring: 'parallel', sensitivityVoltage: 1, highPassFrequency: 40 })
    const ctx = compare(tool)
    const text = ctx.texts.map(([s]) => s)
    const { amplifierRatedPower: amp, totalRatedPower: speaker } = tool.data.result
    assert(text.includes(message) && text.includes('功放脉冲') && text.includes(amp + ' W'))
    assert(text.includes('音箱额定') && text.includes(speaker + ' W'))
    assert.equal(ctx.images[0][0], amp < speaker ? '/assets/diagram/amp.png' : '/assets/diagram/speaker.png')
    assert.equal(ctx.images[1][0], amp < speaker ? '/assets/diagram/speaker.png' : '/assets/diagram/amp.png')
    assert(text.includes('−' + -tool.data.result.thresholdDbfs))
    for (const label of ['建立', '释放', '高通', '40', 'Hz']) assert(text.includes(label))
    assert(text.includes('限幅点 ' + Math.min(amp, speaker) + ' W'))
    assert(text.includes('目标输出电压') && text.includes(tool.data.voltageText))
    assert(text.includes('DSP 模拟输出') && text.includes(tool.data.dbuText))
    assert(ctx.arcs.some(([x, , radius]) => radius === 14 && Math.abs(x - 82 - 586 * tool.data.limitPercent / 100) < 1e-6))
    assert.equal(ctx.paths.some(p => p.length === 2 && p[1][0] - p[0][0] === -20), amp !== speaker)
    const record = tool.getRecordPayload()
    for (const old of [{ ...record, preferences: {} },
      { ...record, resultText: record.resultText.replace('总负载：8 Ω', '总负载：7 Ω') },
      { ...record, resultText: record.resultText.replace('通道 HPF：40 Hz', '通道 HPF：80 Hz') }]) {
      const original = structuredClone(old)
      assert.equal(pdf(old).images.length, 0)
      assert.deepEqual(old, original)
    }
  }
})

test('限幅器未选 HPF 时保留阈值与设备，使用简短提示', () => {
  const tool = page('limiter', { amplifierModel: 'KT-P21000', speakerModel: 'KA-2100H', count: 1,
    mode: 'stereo', wiring: 'parallel', sensitivityVoltage: 1, highPassFrequency: null })
  const ctx = compare(tool)
  const text = ctx.texts.map(([s]) => s)
  assert.equal(ctx.images.length, 2)
  const hero = text.slice(0, text.indexOf('限幅器参数'))
  assert(!hero.includes('—') && !hero.includes('未选择'))
  assert(!hero.includes('建立') && !hero.includes('释放') && !hero.includes('高通'))
  assert(hero.includes('阈值已可用，选择 HPF 查看建议时间。'))
  assert(hero.includes('−' + -tool.data.result.thresholdDbfs) && hero.includes('功放脉冲') && hero.includes('音箱额定'))
  const report = reports.limiter()
  const payload = buildResultReportPayload(tool.buildResultReportRecord())
  const without = report.buildReportModel({ ...payload, power: tool.data.result }, canvas()).commands.find(c => c.type === 'power')
  const withHpf = report.buildReportModel({ ...payload, power: { ...tool.data.result, timingReady: true } }, canvas()).commands.find(c => c.type === 'power')
  assert.equal(withHpf.height - without.height, 50, '未选 HPF 使用单行提示并缩短主卡')
})

test('增益链保留记录的 dBu 精度，衰减、直通及驱动不足方向正确', () => {
  const tool = page('gainStructure', { amplifierModel: 'TC-2200B', stageValue: 1, mode: 'stereo', loadImpedance: null, targetPeakDbfs: -6 })
  const ctx = compare(tool)
  const text = ctx.texts.map(([s]) => s)
  const result = tool.data.result
  assert(text.includes(result.dspLevelText + ' dBu') && text.includes(result.ampLevelText + ' dBu'))
  assert(text.includes('−' + result.primaryValue) && text.includes('DSP 最终输出增益'))
  assert.deepEqual(ctx.images.map(([src]) => src), ['/assets/diagram/dsp.png', '/assets/diagram/amp.png'])
  assert(text.includes('调低 ' + result.primaryValue + ' dB'))
  const drive = page('gainStructure', { amplifierModel: 'TC-22000', stageValue: 33, mode: 'bridge', loadImpedance: 8, targetPeakDbfs: -3 })
  const shortfall = compare(drive)
  assert(shortfall.texts.some(([s]) => s === '还差 ' + drive.data.result.primaryValue))
  assert(shortfall.texts.some(([s]) => s === '33 dB'))
  const record = tool.getRecordPayload()
  for (const [line, direction] of [['系统对齐衰减：10.19 dB', 1], ['系统对齐衰减：0 dB', 0], ['驱动差额：2 dB', -1]]) {
    const output = pdf({ ...record, resultText: record.resultText.replace(/系统对齐衰减：[^\n]+/, line) })
    const [start, end] = output.arcs
    assert.equal(Math.sign(end[1] - start[1]), direction)
    assert.equal(output.dashes.some(d => d.length), direction !== 0)
    assert.equal(output.arcs.length, direction < 0 ? 3 : 2)
    assert.equal(output.images[0][2] > output.images[1][2], direction < 0)
  }
})

test('三类报告预生成复用 layout/model，保留工具页与项目图输出', () => {
  assertPreparedReportFlow('spl', {
    speakerModel: 'TS-803C', speakerCount: 1, distanceText: '12', summationMode: 'distributed',
  }, 0)
  assertPreparedReportFlow('limiter', {
    amplifierModel: 'TC-2350B', speakerModel: 'TS-803C', count: 1,
    wiring: 'parallel', mode: 'stereo', sensitivityVoltage: 1, highPassFrequency: 80,
  }, 7)
  assertPreparedReportFlow('gainStructure', {
    amplifierModel: 'TC-2200B', stageValue: 1, mode: 'stereo', loadImpedance: null, targetPeakDbfs: -6,
  }, 2)
})
