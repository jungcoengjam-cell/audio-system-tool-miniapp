'use strict'

const assert = require('assert')
const { HEAT_COLORS } = require('../pages/products/coverage/field')
const { getExportDimensions } = require('../utils/report-drawing')

const state = {
  layerCaptures: [],
  finalCaptures: [],
  contexts: [],
  failNextLayer: false,
  failFinal: false,
  shareCalls: 0,
}

function createContext() {
  const operations = { images: [], text: [], textPositions: [], fillStyles: [], fills: [], measureText: 0 }
  let currentTextAlign
  return {
    operations,
    font: '16px sans-serif',
    setFillStyle(value) { operations.fillStyles.push(value) },
    setStrokeStyle() {},
    setLineWidth() {},
    setShadow() {},
    setTextAlign(value) { currentTextAlign = value },
    measureText(value) {
      operations.measureText += 1
      const size = Number.parseFloat((/([\d.]+)px/.exec(this.font) || [])[1]) || 16
      return { width: String(value).length * size * 0.52 }
    },
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    stroke() {},
    fill() {},
    fillRect(...args) { operations.fills.push(args) },
    drawImage(...args) { operations.images.push(args) },
    fillText(text, x, y) {
      operations.text.push(String(text))
      operations.textPositions.push({ text: String(text), x, y, align: currentTextAlign })
    },
    save() {},
    restore() {},
    draw(reserve, callback) { callback() },
  }
}

global.wx = {
  canvasToTempFilePath(options, owner) {
    if (options.canvas) {
      state.layerCaptures.push({ options, owner })
      if (state.failNextLayer) {
        state.failNextLayer = false
        options.fail()
      } else {
        options.success({ tempFilePath: `${options.canvas.id}.png` })
      }
      return
    }
    state.finalCaptures.push({ options, owner })
    if (state.failFinal) options.fail()
    else options.success({ tempFilePath: 'coverage-report.png' })
  },
  createCanvasContext(canvasId, owner) {
    const context = createContext()
    context.canvasId = canvasId
    context.owner = owner
    context.reportHeightAtCreation = owner?.data?.reportHeight
    state.contexts.push(context)
    return context
  },
  showShareImageMenu() { state.shareCalls += 1 },
}

const { exportCoverageReport } = require('../pages/products/coverage/report')

function reset() {
  state.layerCaptures.length = 0
  state.finalCaptures.length = 0
  state.contexts.length = 0
  state.failNextLayer = false
  state.failFinal = false
  state.shareCalls = 0
}

function createPanel() {
  const scene = {
    length: 20,
    width: 12,
    front: 3,
    rear: 18,
    ear: 1.2,
    target: 80,
    systemLevelDb: -10,
    seatX: 3,
    seatY: -1.5,
    speakers: [{
      id: 1,
      model: 'TS-803C',
      group: '主扩',
      on: true,
      x: 1,
      y: 4.2,
      yaw: -15,
      height: 5.2,
      tilt: 18,
      ratedPower: 300,
    }],
  }
  return {
    _heatCanvasNode: { id: 'heat', width: 780, height: 460 },
    _canvasNode: { id: 'overlay', width: 780, height: 652 },
    _canvasWidth: 390,
    _canvasHeight: 230,
    _scene: scene,
    _metrics: {
      coverage: '82.4%',
      maxSpl: '92.6',
      minSpl: '68.1',
      spreadDb: '24.5',
      midline: '3.0–18.0 m',
      total: '90.7',
      status: '高于目标 10.7 dB',
    },
    data: {
      powerLabel: '额定的 10%',
      systemLevelText: '−10 dB',
      theme: 'dark',
      speakers: [{ id: 1, missing: false }],
      reportHeight: 0,
    },
    reportHeightHistory: [],
    setData(changes, callback) {
      Object.assign(this.data, changes)
      if (Object.prototype.hasOwnProperty.call(changes, 'reportHeight')) this.reportHeightHistory.push(changes.reportHeight)
      if (callback) callback()
    },
  }
}

function createParentPage(reportHeight = 1250) {
  const page = {
    data: { resultReportCanvasWidth: 750, resultReportCanvasHeight: reportHeight },
    setData(changes, callback) { Object.assign(this.data, changes); if (callback) callback() },
  }
  return page
}

reset()
const panel = createPanel()
const parentPage = createParentPage(1906)
const originalParentCanvas = { ...parentPage.data }
let success
let failure
assert.strictEqual(exportCoverageReport(panel, parentPage, {
  isCurrent: () => true,
  onSuccess: (path, height) => { success = { path, height } },
  onFailure: message => { failure = message },
}), true)
assert.deepStrictEqual(state.layerCaptures.map(({ options, owner }) => ({
  id: options.canvas.id, x: options.x, y: options.y, width: options.width, height: options.height,
  destWidth: options.destWidth, destHeight: options.destHeight, owner,
})), [
  { id: 'heat', x: 0, y: 0, width: 780, height: 460, destWidth: 780, destHeight: 460, owner: panel },
  { id: 'overlay', x: 0, y: 0, width: 780, height: 652, destWidth: 780, destHeight: 652, owner: panel },
])
assert.strictEqual(failure, undefined, `报告绘制失败：${failure}`)
assert(success.height > 700 && success.height < 1000, `原场景报告高度应保持精简范围，实际 ${success.height}`)
assert.deepStrictEqual(success, { path: 'coverage-report.png', height: success.height })
assert.strictEqual(failure, undefined)
assert.strictEqual(state.finalCaptures.length, 1)
assert.strictEqual(state.finalCaptures[0].owner, panel, '最终导出由覆盖组件作为 owner')
assert.strictEqual(state.finalCaptures[0].options.canvasId, 'coverageReport')
assert.strictEqual(state.finalCaptures[0].options.width, 750)
assert.strictEqual(state.finalCaptures[0].options.height, success.height)
assert.deepStrictEqual({
  destWidth: state.finalCaptures[0].options.destWidth,
  destHeight: state.finalCaptures[0].options.destHeight,
}, getExportDimensions(success.height))
assert.deepStrictEqual(parentPage.data, originalParentCanvas, '声压估算画布尺寸不被覆盖导出更改')
assert.strictEqual(state.contexts[0].canvasId, 'resultReportCanvas', '父页画布只作为测字上下文')
assert.strictEqual(state.contexts[0].owner, parentPage)
assert.strictEqual(state.contexts.at(-1).canvasId, 'coverageReport', '报告绘制在组件独立画布')
assert.strictEqual(state.contexts.at(-1).owner, panel)
assert.strictEqual(state.contexts.at(-1).reportHeightAtCreation, success.height,
  '组件画布挂载时已有完整最终高度')
assert(state.contexts[0].operations.measureText > 0, '排版测量应在独立测量上下文完成')
assert.strictEqual(state.contexts[1].operations.measureText, 0, '实际绘制不应重新测量同一布局')
assert.deepStrictEqual(panel.reportHeightHistory, [success.height, 0], '画布按最终高度挂载，完成后卸载')
assert.strictEqual(panel.data.reportHeight, 0)
const mapImages = state.contexts.at(-1).operations.images
assert.deepStrictEqual(mapImages.map(([path]) => path), ['heat.png', 'overlay.png'])
assert.strictEqual(mapImages[1].length, 9, 'overlay 仍使用完整 9 参数裁切绘制')
assert.deepStrictEqual(mapImages[1].slice(1, 5), [0, 0, 780, 460], '叠层只裁取与底图对应的区域')
assert.deepStrictEqual(mapImages[0].slice(1), mapImages[1].slice(5), '底图和裁切叠层应按同一矩形叠放')
assert.strictEqual(mapImages[0][3], 658)
assert.strictEqual(mapImages[0][4], Math.round(658 * 460 / 780))
const reportText = state.contexts.at(-1).operations.text.join('\n')
for (const text of [
  '声场覆盖模拟', '观众区达标率', '82.4%', '目标 80 dB', '听音点', '90.7 dB',
  '高于目标 10.7 dB', '场地尺寸', '20.0 × 12.0 m',
  '前排 · 后排', '3.0 · 18.0 m', '耳高', '1.2 m', '模拟输入功率',
  '额定的 10%（−10 dB）', '0 dB 以每只音箱的额定功率为基准',
]) assert(reportText.includes(text), `报告应包含 ${text}`)
assert(!reportText.includes('undefined'), '报告不得输出缺失值占位的 undefined')
for (const text of ['中线达标范围', '最高', '最低', '级差', '音箱与位置', 'TS-803C', '主扩', '额定 300 W', '等效输入 30 W']) {
  assert(!reportText.includes(text), `效果图不应包含 ${text}`)
}
const textPositions = state.contexts.at(-1).operations.textPositions
const reportTitle = textPositions.find(({ text }) => text === '声场覆盖模拟')
const coverageLabel = textPositions.find(({ text }) => text === '观众区达标率')
const coverageValue = textPositions.find(({ text }) => text === '82.4%')
assert(reportTitle && coverageLabel && coverageValue, '报告页头应绘制标题和达标率')
assert.strictEqual(reportTitle.y, coverageValue.y, '报告标题和达标率数值应位于同一行')
assert(Math.abs(coverageLabel.y - coverageValue.y) <= 5, '达标率标签和数值应位于同一行')
assert.strictEqual(coverageLabel.align, 'right', '达标率标签应靠右对齐')
assert.strictEqual(coverageValue.align, 'right', '达标率数值应靠右对齐')
const roomLabels = ['场地尺寸', '前排 · 后排', '耳高'].map(label => (
  textPositions.find(({ text }) => text === label)
))
const roomValues = ['20.0 × 12.0 m', '3.0 · 18.0 m', '1.2 m'].map(value => (
  textPositions.find(({ text }) => text === value)
))
assert(roomLabels.every(Boolean) && roomValues.every(Boolean), '场地摘要应绘制三项标签和对应的一位小数值')
assert(roomLabels.every(({ y }) => y === roomLabels[0].y), '场地摘要标签应横向对齐')
assert(roomValues.every(({ y }) => y === roomValues[0].y) && roomValues[0].y > roomLabels[0].y,
  '场地摘要数值应在标签下方横向对齐')
const powerLabelPosition = textPositions.find(({ text }) => text === '模拟输入功率')
const powerValuePosition = textPositions.find(({ text }) => text === '额定的 10%（−10 dB）')
const powerBasisPosition = textPositions.find(({ text }) => text.startsWith('0 dB 以每只音箱的额定功率为基准'))
assert(powerLabelPosition && powerValuePosition && powerBasisPosition, '场地摘要应包含模拟功率及额定功率基准')
assert.strictEqual(powerLabelPosition.y, powerValuePosition.y, '模拟功率标签和对应值应同行显示')
assert(powerBasisPosition.y > powerLabelPosition.y, '0 dB 额定功率说明应位于场地摘要之后')
const darkFillStyles = state.contexts.at(-1).operations.fillStyles
assert(darkFillStyles.includes('#000000') && darkFillStyles.includes('#ffffff') && darkFillStyles.includes('#8ac8ff'),
  '深色报告应使用深色背景、浅色正文和蓝色强调色')
assert.strictEqual(darkFillStyles.filter(color => HEAT_COLORS.includes(color)).length, 16)
assert.strictEqual(state.shareCalls, 0, '导出模块不应直接触发分享菜单')

reset()
const multiPanel = createPanel()
const baseSpeaker = multiPanel._scene.speakers[0]
multiPanel._scene.speakers = Array.from({ length: 5 }, (_, index) => {
  const speaker = { ...baseSpeaker, id: index + 1, on: index !== 4 }
  if (index === 3) {
    delete speaker.model
    speaker.missing = true
  }
  return speaker
})
multiPanel.data.speakers = multiPanel._scene.speakers.map(({ id, missing }) => ({ id, missing: missing === true }))
let multiHeight
exportCoverageReport(multiPanel, parentPage, {
  isCurrent: () => true,
  onSuccess: (_path, height) => { multiHeight = height },
  onFailure: message => assert.fail(message),
})
assert.strictEqual(multiHeight, success.height, '同一场地和热图尺寸下，音箱数量或缺参/停用状态不应改变效果图高度')
assert.strictEqual(state.finalCaptures[0].owner, multiPanel)
assert.strictEqual(state.finalCaptures[0].options.height, multiHeight)
assert.strictEqual(state.contexts.at(-1).reportHeightAtCreation, multiHeight, '多音箱场景仍按完整高度挂载画布')
assert.deepStrictEqual(parentPage.data, originalParentCanvas, '后续覆盖导出仍不改写父页旧画布尺寸')
assert.deepStrictEqual(multiPanel.reportHeightHistory, [multiHeight, 0])
assert.strictEqual(state.contexts.at(-1).operations.text.join('\n'), reportText,
  '缺型号和停用音箱不应在精简效果图中引入明细或不同文本')

reset()
multiPanel._heatCanvasNode.height = 540
multiPanel._canvasNode.height = 732
let changedAspectHeight
exportCoverageReport(multiPanel, parentPage, {
  isCurrent: () => true,
  onSuccess: (_path, height) => { changedAspectHeight = height },
  onFailure: message => assert.fail(message),
})
assert.notStrictEqual(changedAspectHeight, multiHeight, '热图宽高比变化应按最终画布高度重新排版')
assert.deepStrictEqual(state.layerCaptures.map(({ options }) => [options.width, options.height]), [[780, 540], [780, 732]])
assert.strictEqual(state.finalCaptures[0].options.height, changedAspectHeight)
assert.strictEqual(state.contexts.at(-1).reportHeightAtCreation, changedAspectHeight, '宽高比变化后先以新报告高度挂载画布')
assert.deepStrictEqual(parentPage.data, originalParentCanvas, '宽高比变化仍不改写父页旧画布尺寸')
const changedMapImages = state.contexts.at(-1).operations.images
assert.deepStrictEqual(changedMapImages[1].slice(1, 5), [0, 0, 780, 540], '不同宽高比时仍只裁取热图对应区域')
assert.deepStrictEqual(changedMapImages[0].slice(1), changedMapImages[1].slice(5), '不同宽高比时热图与浮标叠层仍等比重合')
assert.strictEqual(changedMapImages[0][4], Math.round(658 * 540 / 780))
assert.deepStrictEqual(multiPanel.reportHeightHistory, [multiHeight, 0, changedAspectHeight, 0])
assert(!state.contexts.at(-1).operations.text.join('\n').includes('undefined'))

reset()
state.failNextLayer = true
failure = ''
const layerFailurePanel = createPanel()
exportCoverageReport(layerFailurePanel, createParentPage(), {
  isCurrent: () => true,
  onSuccess: () => assert.fail('图层导出失败时不能成功'),
  onFailure: message => { failure = message },
})
assert.strictEqual(failure, '声场图层导出失败，请重试。')
assert.strictEqual(state.layerCaptures.length, 1)
assert.strictEqual(state.finalCaptures.length, 0)
assert.strictEqual(state.layerCaptures[0].owner, layerFailurePanel)
assert.strictEqual(layerFailurePanel.data.reportHeight, 0, '图层失败时组件画布保持卸载')

reset()
state.failFinal = true
failure = ''
const finalFailurePanel = createPanel()
exportCoverageReport(finalFailurePanel, createParentPage(), {
  isCurrent: () => true,
  onSuccess: () => assert.fail('最终图片导出失败时不能成功'),
  onFailure: message => { failure = message },
})
assert.strictEqual(failure, '声场报告生成失败，请重试。')
assert.strictEqual(state.finalCaptures.length, 1)
assert.strictEqual(state.finalCaptures[0].owner, finalFailurePanel)
assert(finalFailurePanel.reportHeightHistory.some(height => height > 0), '导出失败前报告画布已挂载')
assert.strictEqual(finalFailurePanel.data.reportHeight, 0, '最终导出失败后组件画布卸载')
assert.strictEqual(finalFailurePanel.reportHeightHistory.at(-1), 0)

reset()
let currentChecks = 0
let canceledSuccess = false
let canceledFailure = false
exportCoverageReport(createPanel(), createParentPage(), {
  isCurrent: () => { currentChecks += 1; return currentChecks === 1 },
  onSuccess: () => { canceledSuccess = true },
  onFailure: () => { canceledFailure = true },
})
assert.strictEqual(state.layerCaptures.length, 1)
assert.strictEqual(state.finalCaptures.length, 0)
assert.strictEqual(canceledSuccess, false)
assert.strictEqual(canceledFailure, false)

console.log('spl coverage report tests passed')
