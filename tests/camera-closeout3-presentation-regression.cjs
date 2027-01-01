'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createDelayedEnvironment } = require('./p2-safety-remediation/minimal/delayed-environment.cjs')
const { drawPreviewAtSize } = require('../pages/common/preview-renderer')
const { buildCameraScene, fitCameraScene } = require('../pages/common/camera-scene')
const { buildCameraReportPayload, buildCameraReportLayout, drawCameraReport } = require('../pages/common/camera-report')
const { REPORT_WIDTH } = require('../utils/report-drawing')

const ROOT = path.resolve(__dirname, '..')
const PAGE_WXML = fs.readFileSync(path.join(ROOT, 'pages/camera/camera.wxml'), 'utf8')
const PAGE_WXSS = fs.readFileSync(path.join(ROOT, 'pages/camera/camera.wxss'), 'utf8')
const BASE_PREFERENCES = {
  cameraCalculationVersion: 2,
  sourceMode: 'library',
  cameraModel: 'TV-6124HK',
  viewIndex: 0,
  definitionMode: 'angles',
  sceneMode: 'ground',
  heightMode: 'auto',
  marginPercent: 10,
  groundWidthText: '6',
  groundDepthText: '4',
  subjectHeightText: '1.8',
  planeWidthText: '1',
  planeHeightText: '1',
  planeBottomHeightText: '0',
  fixedCameraHeightText: '2.3',
}

function openPage(overrides = {}) {
  const env = createDelayedEnvironment()
  env.storage.set('audioTool.camera.preferences', { ...BASE_PREFERENCES, ...overrides })
  const page = env.loadPage('pages/camera/camera.js')
  page.onLoad()
  env.flushNextTicks()
  page.onShow()
  env.flushNextTicks()
  assert(page.data.result, 'real camera Page should calculate from the isolated synthetic library preferences')
  return { env, page }
}

function createCanvasSpy() {
  const textCalls = []
  const textBoxes = []
  const fills = [], strokes = []
  const state = { font: '16px sans-serif', textAlign: 'left', fill: '', stroke: '', points: [] }
  const target = {
    get font() { return state.font },
    set font(value) { state.font = String(value) },
    get textAlign() { return state.textAlign },
    set textAlign(value) { state.textAlign = String(value) },
    setFontSize(value) { state.font = `${value}px sans-serif` },
    setFontWeight(value) { state.font = `${value} ${state.font}` },
    setTextAlign(value) { state.textAlign = String(value) },
    setFillStyle(value) { state.fill = value }, setStrokeStyle(value) { state.stroke = value },
    setLineWidth() {}, setLineDash() {}, setLineCap() {}, setLineJoin() {},
    createLinearGradient(...coordinates) {
      return { coordinates, stops: [], addColorStop(at, color) { this.stops.push([at, color]) } }
    },
    beginPath() { state.points = [] },
    moveTo(x, y) { state.points.push({ x, y }) }, lineTo(x, y) { state.points.push({ x, y }) },
    closePath() {}, arc() {},
    fill() { fills.push({ style: state.fill, points: [...state.points] }) },
    stroke() { strokes.push({ style: state.stroke, points: [...state.points] }) },
    save() {}, restore() {}, scale() {}, translate() {},
    measureText(value) { return { width: [...String(value)].length * 8 } },
    fillText(value, x = 0, y = 0) {
      const text = String(value)
      textCalls.push(text)
      const width = this.measureText(text).width
      const size = Number(state.font.match(/([\d.]+)px/)?.[1]) || 16
      const left = state.textAlign === 'center' ? x - (width / 2)
        : state.textAlign === 'right' ? x - width : x
      textBoxes.push({ text, x, y, font: state.font, align: state.textAlign,
        left, right: left + width, top: y - size, bottom: y + (size * 0.25), width })
    },
  }
  const context = new Proxy(target, {
    get(object, key) {
      if (key in object) return object[key]
      return () => {}
    },
  })
  return { context, textCalls, textBoxes, fills, strokes }
}

function checkScreenRange(result, spy, width, height, theme, label) {
  const scene = buildCameraScene(result)
  const gradients = spy.fills.filter((fill) => Array.isArray(fill.style?.stops))
  if (scene.horizontalOnly) {
    assert.equal(gradients.length, 0, `${label}: horizontal reference cannot show a two-axis range`)
    assert(spy.textCalls.includes('纵视角未提供 · 垂直未校核'))
    assert(!spy.textCalls.includes('计算取景范围'))
    return
  }
  const { project } = fitCameraScene(scene, width - 56, height)
  const lens = project(scene.lens), rim = (scene.outerFrame || scene.innerFrame).map(project)
  const blue = theme === 'light' ? '0,61,153' : '130,181,255'
  const rose = theme === 'light' ? '195,33,100' : '255,121,176'
  assert.equal(gradients.length, 2, `${label}: only the visible range faces are filled`)
  assert.deepEqual(gradients.map((fill) => fill.points), [[lens, rim[2], rim[3]], [lens, rim[1], rim[2]]],
    `${label}: both faces terminate at the actual calculated frame`)
  assert.deepEqual(gradients[0].style.stops, [[0, `rgba(${blue},0.43)`], [.55, `rgba(${blue},0.21)`], [1, `rgba(${blue},0.065)`]])
  assert.deepEqual(gradients[1].style.stops, [[0, `rgba(${rose},0.285)`], [.55, `rgba(${rose},0.125)`], [1, `rgba(${rose},0.04)`]])
  assert(spy.strokes.some((line) => line.style === `rgba(${blue},.68)`
    && JSON.stringify(line.points) === JSON.stringify([lens, rim[3]])), `${label}: horizontal edge is blue`)
  assert(spy.strokes.some((line) => line.style === `rgba(${rose},.66)`
    && JSON.stringify(line.points) === JSON.stringify([lens, rim[1]])), `${label}: vertical edge is rose`)
  assert(spy.textCalls.includes(`镜头横视角 ${Number(Number(result.horizontalFov).toFixed(2))}°`))
  assert(spy.textCalls.includes('计算取景范围'))
}

function assertContainedBox(box, width, height, label) {
  assert(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height,
    `${label} text box must remain inside ${width}x${height}: ${JSON.stringify(box)}`)
}

function assertNoTextOverlap(first, second, label) {
  const overlaps = first.left < second.right && first.right > second.left
    && first.top < second.bottom && first.bottom > second.top
  assert(!overlaps, `${label} labels overlap: ${JSON.stringify(first)} / ${JSON.stringify(second)}`)
}

function parseDisplayedMeters(label, name) {
  const match = String(label).match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*m$/i)
  assert(match, `${name} must carry a parseable meter unit: ${label}`)
  return Number(match[1])
}

function parseDisplayedPitch(label) {
  const match = String(label).match(/^(俯角|仰角|水平)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)°$/)
  assert(match, `displayed pitch must include a direction and degree unit: ${label}`)
  const magnitude = Number(match[2])
  if (match[1] === '俯角') return -Math.abs(magnitude)
  if (match[1] === '仰角') return Math.abs(magnitude)
  assert.equal(magnitude, 0, 'horizontal label must represent zero degrees')
  return 0
}

// Independent pinhole corner projection. Inputs come only from actual final
// presentation strings plus the unmodified physical target dimensions.
function assessDisplayedTuple(result) {
  const presentation = result.presentation
  const distance = parseDisplayedMeters(presentation.distanceText, 'displayed distance')
  const cameraHeight = parseDisplayedMeters(presentation.heightDisplayText, 'displayed camera height')
  const pitchDegrees = parseDisplayedPitch(presentation.pitchLabel)
  const dimensions = result.worldDimensions
  const radians = pitchDegrees * Math.PI / 180
  const xValues = result.sceneMode === 'ground'
    ? [distance, distance + Number(dimensions.depth)]
    : [distance]
  const horizontal = []
  const vertical = []
  for (const x of xValues) for (const z of [Number(dimensions.bottom), Number(dimensions.top)]) {
    for (const y of [-Number(dimensions.width) / 2, Number(dimensions.width) / 2]) {
      const relativeHeight = z - cameraHeight
      const axialDepth = x * Math.cos(radians) + relativeHeight * Math.sin(radians)
      if (!(axialDepth > 0)) return { fits: false, distance, cameraHeight, pitchDegrees, requiredHorizontal: Infinity, requiredVertical: Infinity }
      horizontal.push(y / axialDepth)
      vertical.push((-x * Math.sin(radians) + relativeHeight * Math.cos(radians)) / axialDepth)
    }
  }
  const marginScale = 1 + Number(result.marginRatio)
  const requiredFromCenteredEnvelope = (coordinates) => {
    const minimum = Math.min(...coordinates)
    const maximum = Math.max(...coordinates)
    const center = (minimum + maximum) / 2
    const halfRange = (maximum - minimum) / 2
    const expandedMinimum = center - (halfRange * marginScale)
    const expandedMaximum = center + (halfRange * marginScale)
    return 2 * Math.atan(Math.max(Math.abs(expandedMinimum), Math.abs(expandedMaximum))) * 180 / Math.PI
  }
  const requiredHorizontal = requiredFromCenteredEnvelope(horizontal)
  const requiredVertical = requiredFromCenteredEnvelope(vertical)
  const tolerance = 1e-12
  return {
    fits: requiredHorizontal <= Number(result.calculationHorizontalFov) + tolerance
      && requiredVertical <= Number(result.calculationVerticalFov) + tolerance,
    distance, cameraHeight, pitchDegrees, requiredHorizontal, requiredVertical,
  }
}

function checkSurfaces(label, page, { rawPreferences, expectedStatus, expectedHeightText, expectedAim }) {
  const result = page.data.result
  const summary = page.data.cameraSummary
  assert.equal(`${summary.distance} m`, result.presentation.distanceText, `${label}: summary retains the checked distance`)
  assert.equal(`${summary.height}${summary.heightHasUnit ? ' m' : ''}`, result.presentation.heightDisplayText,
    `${label}: summary retains the exact checked height`)
  const direction = { 俯: '俯角', 仰: '仰角', 水平: '水平' }[summary.direction]
  assert.equal(`${direction} ${summary.pitch}`, result.presentation.pitchLabel, `${label}: summary retains the checked pitch and direction`)
  assert.equal(result.framingVersion, 2, `${label}: current v2 calculation`)
  assert.equal(result.calculationRows[0].formula, result.sceneMode === 'ground'
    ? '场地纵深保持输入值，投影目标各角点到相机取景截面'
    : '目标平面边界保持输入值，投影目标各角点到相机取景截面',
  `${label}: calculation boundary explanation matches the target scene`)
  assert.equal(result.calculationRows[2].title, result.sceneMode === 'ground' ? '求解前沿退距' : '求解目标面水平距离',
    `${label}: distance-solving step names the calculated endpoint`)
  assert.equal(result.presentation.statusKind, expectedStatus, `${label}: presentation status`)
  const geometry = assessDisplayedTuple(result)
  assert.equal(geometry.fits, expectedStatus === 'verified-v2', `${label}: independently checked displayed tuple`)
  assert.equal(result.presentation.heightDisplayText, expectedHeightText, `${label}: exact displayed height text`)
  assert.equal(result.presentation.aimValue, expectedAim, `${label}: displayed aim direction and value`)
  assert.equal(result.presentation.validation.fits, geometry.fits, `${label}: production and independent tuple result agree`)
  assert.equal(result.presentation.recommendationAllowed, geometry.fits, `${label}: recommendation follows complete displayed tuple`)

  const rawAfter = JSON.stringify({
    primaryDistanceMeters: result.primaryDistanceMeters,
    calculationDistanceMeters: result.calculationDistanceMeters,
    calculationAimAngleDegrees: result.calculationAimAngleDegrees,
    cameraHeightMeters: result.cameraHeightMeters,
    worldDimensions: result.worldDimensions,
    groundWidthText: page.data.groundWidthText,
    groundDepthText: page.data.groundDepthText,
    planeWidthText: page.data.planeWidthText,
    planeHeightText: page.data.planeHeightText,
    fixedCameraHeightText: page.data.fixedCameraHeightText,
  })
  assert.equal(result.primaryDistanceMeters, Number(result.calculationDistanceMeters.toFixed(2)), `${label}: legacy numeric distance remains unchanged`)
  assert.equal(page.data.fixedCameraHeightText, rawPreferences.fixedCameraHeightText, `${label}: saved fixed-height input remains unchanged`)
  assert.equal(page.getPreferences().fixedCameraHeightText, rawPreferences.fixedCameraHeightText, `${label}: preference payload preserves original input text`)

  const pageText = page.getResultText(page.data, result)
  assert(pageText.includes(result.presentation.distanceText), `${label}: page text uses displayed distance`)
  assert(pageText.includes(result.presentation.heightDisplayText), `${label}: page text uses full displayed height`)
  assert(pageText.includes(result.presentation.aimValue), `${label}: page text uses displayed aim`)
  assert(pageText.includes(result.presentation.statusText), `${label}: page text exposes tuple status`)
  const recordPayload = page.getRecordPayload(page.data, result)
  assert(recordPayload.resultText.includes(result.presentation.statusText), `${label}: record text preserves tuple status`)
  assert(recordPayload.summary.includes(result.presentation.distanceText), `${label}: saved preview uses displayed distance`)

  const screenSpy = createCanvasSpy()
  drawPreviewAtSize(screenSpy.context, result, 331, 350, 'spatial', 'light')
  checkScreenRange(result, screenSpy, 331, 350, 'light', label)
  assert(screenSpy.textCalls.includes(result.sceneMode === 'ground' ? '理论最小前沿退距' : '理论最小水平距离'),
    `${label}: two-axis preview identifies the actual horizontal endpoint`)
  assert.equal(screenSpy.textBoxes.find((box) => box.text.startsWith('镜头横视角 ')).y, 32)
  if (!result.horizontalOnly) assert.equal(screenSpy.textBoxes.find((box) => box.text.startsWith('镜头纵视角 ')).y, 56)
  const narrowDark = createCanvasSpy()
  drawPreviewAtSize(narrowDark.context, result, 286, 340, 'spatial', 'dark')
  checkScreenRange(result, narrowDark, 286, 340, 'dark', `${label}: narrow dark`)
  narrowDark.textBoxes.forEach((box) => assertContainedBox(box, 286, 340, `${label}: narrow dark`))
  const pitch = result.horizontalOnly ? '未校核' : result.presentation.pitchLabel
  const height = result.presentation.heightDisplayText
  const heightLabel = height.length * 7 > 331 * 0.46 ? '高度完整数值见图下结果文字'
    : screenSpy.textCalls.includes(height) ? height : `高 ${height}`
  const previewLabels = [pitch, result.presentation.distanceText, heightLabel]
    .map((text) => screenSpy.textBoxes.find((box) => box.text === text))
  assert(previewLabels.every(Boolean), `${label}: screen retains exact pitch, distance and height or its reference`)
  previewLabels.forEach((box) => assertContainedBox(box, 331, 350, `${label}: preview`))
  assertNoTextOverlap(previewLabels[0], previewLabels[1], `${label}: pitch and distance`)
  assertNoTextOverlap(previewLabels[0], previewLabels[2], `${label}: pitch and height`)
  assertNoTextOverlap(previewLabels[1], previewLabels[2], `${label}: distance and height`)
  if (heightLabel === '高度完整数值见图下结果文字') {
    assert(!screenSpy.textCalls.includes(height), `${label}: long exact height is referenced below instead of clipped`)
  }
  const reportPayload = buildCameraReportPayload(result, { theme: 'light', generatedAt: '2026-10-19 12:00' })
  assert.equal(reportPayload.distanceValue, result.presentation.distanceText, `${label}: report uses displayed distance`)
  assert.equal(reportPayload.heightValue, result.presentation.heightDisplayText, `${label}: report uses exact height text`)
  assert.equal(reportPayload.aimValue, result.presentation.aimValue, `${label}: report uses displayed aim`)
  assert.equal(reportPayload.presentationStatusText, result.presentation.statusText, `${label}: report uses shared status`)
  const reportSpy = createCanvasSpy()
  const layout = buildCameraReportLayout(reportSpy.context, reportPayload)
  assert(layout.sections.some((section) => section.type === 'status' && section.lines.join('').includes(result.presentation.statusText)),
    `${label}: report lays out shared status`)
  const heightMetric = layout.sections.find((section) => section.type === 'metrics')?.metrics[0]
  assert(heightMetric && heightMetric.valueLines.join('') === result.presentation.heightDisplayText,
    `${label}: report wraps without dropping height characters`)
  const reportTextWidth = (text) => [...String(text)].length * 8
  const metricTextWidth = heightMetric.width - 36
  assert(heightMetric.labelLines.every((line) => reportTextWidth(line) <= metricTextWidth)
    && heightMetric.valueLines.every((line) => reportTextWidth(line) <= metricTextWidth),
  `${label}: report height label and value line boxes remain within their metric column`)
  assert(heightMetric.x >= 0 && heightMetric.x + heightMetric.width <= REPORT_WIDTH,
    `${label}: report metric column remains inside the report canvas`)
  assert(heightMetric.contentHeight >= (heightMetric.labelLines.length * 32) + 10 + (heightMetric.valueLines.length * 40),
    `${label}: report metric row reserves non-overlapping wrapped line height`)
  const statusSection = layout.sections.find((section) => section.type === 'status')
  const reportContentWidth = REPORT_WIDTH - 88 - 56
  assert(statusSection?.lines.every((line) => reportTextWidth(line) <= reportContentWidth),
    `${label}: report warning/status lines remain within the card content bounds`)
  const metricsSection = layout.sections.find((section) => section.type === 'metrics')
  const diagramSection = layout.sections.find((section) => section.type === 'diagram')
  assert(statusSection && statusSection.y >= metricsSection.y + metricsSection.height
    && diagramSection.y >= statusSection.y + statusSection.height,
  `${label}: report status and diagram sections have separate vertical layout bounds`)
  assert(drawCameraReport(reportSpy.context, reportPayload, layout), `${label}: report image draws`)
  checkScreenRange(result, reportSpy, 331, 350, 'light', `${label}: actual report`)
  for (const value of [result.presentation.distanceText, ...screenSpy.textCalls]) {
    assert(reportSpy.textCalls.includes(value), `${label}: report retains screen annotation ${value}`)
  }
  assert(reportSpy.textBoxes.some((box) => box.text === result.presentation.distanceText && /^600 20px\b/.test(box.font)),
    `${label}: report distance uses the same size and weight`)

  if (expectedStatus === 'display-unverified') {
    assert(result.heightSummary.startsWith('参考'), `${label}: warning result is not presented as a recommended height`)
    assert(result.resultNatureText.includes('不形成安装建议'), `${label}: warning result disclaims installation advice`)
    assert(result.calculationConclusion.includes('请勿据此安装'), `${label}: calculation conclusion blocks installation use`)
    assert(!result.mountGuidanceText.includes('初始俯仰参考'), `${label}: mount text does not publish a failed pitch as guidance`)
    assert(!/安装建议|推荐/.test(reportPayload.title), `${label}: report title must not frame an unverified tuple as installation advice`)
    assert(!/自动建议|推荐/.test(reportPayload.heightBasis), `${label}: report height basis must not frame the failed tuple as recommended`)
  }

  const rawAfterDraws = JSON.stringify({
    primaryDistanceMeters: result.primaryDistanceMeters,
    calculationDistanceMeters: result.calculationDistanceMeters,
    calculationAimAngleDegrees: result.calculationAimAngleDegrees,
    cameraHeightMeters: result.cameraHeightMeters,
    worldDimensions: result.worldDimensions,
    groundWidthText: page.data.groundWidthText,
    groundDepthText: page.data.groundDepthText,
    planeWidthText: page.data.planeWidthText,
    planeHeightText: page.data.planeHeightText,
    fixedCameraHeightText: page.data.fixedCameraHeightText,
  })
  assert.equal(rawAfterDraws, rawAfter, `${label}: rendering and report layout do not mutate raw solver geometry or inputs`)
  assert(PAGE_WXML.includes('result.presentationStatusText'), `${label}: Page markup exposes a live status region`)
  return {
    label,
    status: result.presentation.statusKind,
    rawDistance: result.calculationDistanceMeters,
    displayedDistance: result.presentation.distanceText,
    rawReportedCameraHeightMeters: result.cameraHeightMeters,
    rawWorldCameraHeightMeters: result.worldDimensions.cameraHeight,
    displayedHeight: result.presentation.heightDisplayText,
    rawPitchDegrees: result.calculationAimAngleDegrees,
    displayedPitch: result.presentation.pitchLabel,
    independentRequiredHorizontalFov: geometry.requiredHorizontal,
    independentRequiredVerticalFov: geometry.requiredVertical,
    horizontalFov: result.calculationHorizontalFov,
    verticalFov: result.calculationVerticalFov,
  }
}

function checkHorizontalReference(page, rawPreferences) {
  const result = page.data.result
  assert(result?.horizontalOnly, 'existing horizontal-only library view should use its actual composed Page path')
  assert.equal(result.selectedCamera?.model || page.data.selectedCamera?.model, 'TS-0650JSM', 'the existing TS-0650JSM catalog item is selected')
  assert.equal(page.data.viewIndex, 1, 'the existing Teacher panoramic lens view is selected')
  assert.equal(result.presentation.statusKind, 'horizontal-reference')
  assert.equal(result.presentation.distanceText, '7.51 m', 'the Teacher panoramic plane distance remains 7.51 m')
  assert.equal(page.data.cameraSummary.distance, '7.51', 'camera summary retains the target-plane distance')
  assert.equal(result.calculationRows[0].formula, '目标平面边界保持输入值，投影目标各角点到相机取景截面')
  assert.equal(result.calculationRows[2].title, '求解目标面水平距离')
  assert.equal(result.presentation.recommendationAllowed, false)
  assert.equal(result.presentation.validation, null, 'horizontal-only reference does not claim a full tuple verification')
  assert.equal(result.calculationVerticalFov, null)
  assert.equal(result.verticalCoverageVerified, false)
  assert.equal(result.worldDimensions.cameraHeight, Number(rawPreferences.fixedCameraHeightText))
  assert.equal(result.presentation.heightDisplayText, `${rawPreferences.fixedCameraHeightText} m`,
    'current v2 horizontal-only fixed height retains exact input text')
  assert.equal(page.getPreferences().fixedCameraHeightText, rawPreferences.fixedCameraHeightText)
  assert.equal(result.presentation.aimValue, '未校核')
  assert.equal(page.data.cameraSummary.pitch, result.presentationAimText)
  assert.equal(page.data.cameraSummary.pitch, '未校核')
  assert.equal(page.data.cameraSummary.direction, '', 'horizontal-only summary cannot imply a checked pitch')
  assert.equal(`${page.data.cameraSummary.height} m`, result.presentation.heightDisplayText)
  assert(result.presentation.statusText.includes('垂直覆盖未校核'))
  assert(!result.mountGuidanceText.includes('初始俯仰参考'))
  assert(result.mountGuidanceText.includes('不得作为完整安装建议'))
  assert(result.heightSummary.startsWith('参考'))

  const pageText = page.getResultText(page.data, result)
  assert(pageText.includes(result.presentation.heightDisplayText))
  assert(pageText.includes(result.presentation.statusText))
  assert(pageText.includes('垂直未校核'))
  const recordPayload = page.getRecordPayload(page.data, result)
  assert(recordPayload.resultText.includes(result.presentation.statusText))

  const previewSpy = createCanvasSpy()
  drawPreviewAtSize(previewSpy.context, result, 331, 350, 'spatial', 'light')
  assert(previewSpy.textCalls.includes('水平覆盖下界 · 目标平面'),
    'horizontal-only plane diagram identifies the target plane endpoint')
  assert(!previewSpy.textCalls.some((label) => /^(?:俯角|仰角)\s/.test(label)),
    'horizontal-only diagram must not draw an unverified pitch angle')
  const heightText = previewSpy.textCalls.includes(result.presentation.heightDisplayText)
    ? result.presentation.heightDisplayText : `高 ${result.presentation.heightDisplayText}`
  for (const label of [result.presentation.distanceText, heightText]) {
    assert(previewSpy.textCalls.includes(label), `horizontal reference diagram exposes ${label}`)
    assertContainedBox(previewSpy.textBoxes.find((box) => box.text === label), 331, 350, 'horizontal reference preview')
  }
  const screenSpy = createCanvasSpy()
  drawPreviewAtSize(screenSpy.context, result, 286, 340, 'spatial', 'light')
  checkScreenRange(result, screenSpy, 286, 340, 'light', 'horizontal reference')
  assert(screenSpy.textCalls.includes('初始瞄准未校核'))
  screenSpy.textBoxes.forEach((box) => assertContainedBox(box, 286, 340, 'horizontal reference'))

  const reportPayload = buildCameraReportPayload(result, { theme: 'light', generatedAt: '2026-10-19 12:00' })
  assert.equal(reportPayload.title, '摄像机水平覆盖参考')
  assert.equal(reportPayload.distanceValue, '7.51 m', 'report main distance retains the target-plane value')
  assert.equal(reportPayload.distanceEndpointText, '镜头中心 → 目标平面（水平）')
  assert.equal(reportPayload.heightValue, result.presentation.heightDisplayText)
  assert.equal(reportPayload.presentationStatusText, result.presentation.statusText)
  assert(!/安装建议|推荐/.test(reportPayload.title + reportPayload.heightBasis))
  const reportSpy = createCanvasSpy()
  const layout = buildCameraReportLayout(reportSpy.context, reportPayload)
  assert(layout.sections.some((section) => section.type === 'status' && section.lines.join('').includes(result.presentation.statusText)))
  const heightMetric = layout.sections.find((section) => section.type === 'metrics')?.metrics[0]
  assert.equal(heightMetric.valueLines.join(''), result.presentation.heightDisplayText)
  assert(drawCameraReport(reportSpy.context, reportPayload, layout))
  return { label: 'TS-0650JSM Teacher panoramic view', status: result.presentation.statusKind,
    horizontalFov: result.calculationHorizontalFov, verticalFov: result.calculationVerticalFov,
    inputFixedHeight: rawPreferences.fixedCameraHeightText, displayedFixedHeight: result.presentation.heightDisplayText }
}

const scenarios = []
const mountGuidanceScenarios = []

{
  const { page } = openPage({ marginPercent: 0 })
  const result = page.data.result
  assert.equal(buildCameraScene(result).outerFrame, null, 'zero margin uses the target frame')
  const spy = createCanvasSpy()
  drawPreviewAtSize(spy.context, result, 286, 340, 'spatial', 'light')
  checkScreenRange(result, spy, 286, 340, 'light', 'zero margin')
  assert(spy.textCalls.includes('目标框 · 无额外余量'))
}

for (const [label, overrides, width, height] of [
  ['default height annotation', {}, 359, 398],
  ['wide stage height annotation', { groundWidthText: '18', groundDepthText: '6' }, 359, 398],
  ['narrow stage height annotation', { groundWidthText: '12', groundDepthText: '3', subjectHeightText: '2.5' }, 286, 340],
  ['low fixed height annotation', { heightMode: 'fixed', fixedCameraHeightText: '1.5' }, 359, 398],
]) {
  const { page } = openPage(overrides)
  const result = page.data.result, scene = buildCameraScene(result)
  const { project } = fitCameraScene(scene, width - 56, height)
  const body = scene.body.map(project), spy = createCanvasSpy()
  drawPreviewAtSize(spy.context, result, width, height, 'spatial', 'light')
  const short = project(scene.groundProjection).y - project(scene.lens).y < 44
  const heightBox = spy.textBoxes.find(box => box.text === `${short ? '高 ' : ''}${result.presentation.heightDisplayText}`)
  assert(heightBox, `${label}: exact height is displayed`)
  assert(heightBox.left >= Math.max(...body.map(p => p.x)) || heightBox.right <= Math.min(...body.map(p => p.x))
    || heightBox.top >= Math.max(...body.map(p => p.y)) || heightBox.bottom <= Math.min(...body.map(p => p.y)),
    `${label}: height does not overlap the camera body`)
  assert.equal(spy.textCalls.includes('镜头中心高'), !short, `${label}: omit the redundant title on a short ruler`)
}

function checkMountGuidanceUsesPresentation(overrides, expected) {
  const { page } = openPage(overrides)
  const result = page.data.result
  assert.equal(result.mountType, expected.mountType)
  assert.equal(result.presentation.statusKind, 'verified-v2')
  assert.equal(result.presentation.heightText, expected.heightText)
  assert.equal(result.presentation.pitchText, expected.pitchText)
  assert.equal(result.presentation.pitchLabel, expected.pitchLabel)
  assert.equal(result.presentation.aimValue, expected.aimValue)
  assert.equal(result.presentation.precision.heightPlaces, expected.heightPlaces)
  assert.equal(result.presentation.precision.pitchPlaces, expected.pitchPlaces)
  assert.equal(result.aimText, expected.rawAimText)
  assert.notEqual(result.aimText, result.presentation.aimValue,
    'this catalog case must expose the raw-versus-presented precision difference')
  assert(result.mountGuidanceText.includes(expected.aimValue),
    'mount guidance must use the same presented angle as the Page tuple')
  assert(!result.mountGuidanceText.includes(result.aimText),
    'mount guidance must not reinsert the lower-precision raw angle')

  const pageText = page.getResultText(page.data, result)
  assert(pageText.includes('取景方式：' + result.mountGuidanceText))
  assert(pageText.includes(result.presentation.aimValue))
  const report = buildCameraReportPayload(result, { theme: 'light', generatedAt: '2026-10-19 12:00' })
  assert.equal(report.aimValue, result.presentation.aimValue)
  assert.equal(report.mountGuidanceText, result.mountGuidanceText)
  assert(report.mountGuidanceText.includes(result.presentation.aimValue))
  assert(!report.mountGuidanceText.includes(result.aimText))
  return {
    model: overrides.cameraModel,
    viewIndex: overrides.viewIndex,
    mountType: result.mountType,
    displayedHeight: result.presentation.heightText,
    displayedAim: result.presentation.aimValue,
    rawAim: result.aimText,
    guidance: result.mountGuidanceText,
    reportAim: report.aimValue,
    reportGuidance: report.mountGuidanceText,
  }
}

{
  const rawPreferences = { ...BASE_PREFERENCES, sceneMode: 'plane', heightMode: 'fixed',
    planeWidthText: '1', planeHeightText: '1', planeBottomHeightText: '0',
    fixedCameraHeightText: '1.0010000000000000000000' }
  const { page } = openPage(rawPreferences)
  scenarios.push(checkSurfaces('TV-6124HK 1m plane, exact long fixed input', page, {
    rawPreferences, expectedStatus: 'verified-v2', expectedHeightText: '1.0010000000000000000000 m', expectedAim: '向下 19.6°',
  }))
}

{
  const rawPreferences = { ...BASE_PREFERENCES, sceneMode: 'ground', heightMode: 'auto',
    groundWidthText: '0.465', groundDepthText: '6.357', subjectHeightText: '4.667' }
  const { page } = openPage(rawPreferences)
  const result = page.data.result
  assert.equal(result.presentation.heightText, '5.17', 'precision refinement keeps auto height at two decimals')
  assert.equal(result.presentation.pitchText, '-21.91°', 'precision refinement uses the first passing two-decimal pitch')
  assert.equal(result.presentation.precision.heightPlaces, 2)
  assert.equal(result.presentation.precision.pitchPlaces, 2)
  scenarios.push(checkSurfaces('TV-6124HK wide ground: auto-height/pitch precision refinement', page, {
    rawPreferences, expectedStatus: 'verified-v2', expectedHeightText: '5.17 m', expectedAim: '向下 21.91°',
  }))
}

{
  const rawPreferences = { ...BASE_PREFERENCES, sceneMode: 'ground', heightMode: 'fixed',
    groundWidthText: '1.629', groundDepthText: '9.591', subjectHeightText: '1.697',
    fixedCameraHeightText: '8.258' }
  const { page } = openPage(rawPreferences)
  const result = page.data.result
  assert.equal(result.presentation.statusKind, 'display-unverified', 'legal fixed-height Page counterexample blocks all display candidates')
  assert.equal(result.presentation.pitchText, '-45.640°', 'warning reports the highest tested pitch precision')
  const geometry = assessDisplayedTuple(result)
  assert(geometry.requiredVertical > result.calculationVerticalFov,
    `real Page counterexample must remain over vertical FOV: ${geometry.requiredVertical} > ${result.calculationVerticalFov}`)
  scenarios.push(checkSurfaces('TV-6124HK wide ground: legal fixed-height tuple warning', page, {
    rawPreferences, expectedStatus: 'display-unverified', expectedHeightText: '8.258 m', expectedAim: '向下 45.640°',
  }))
}

{
  const rawPreferences = { ...BASE_PREFERENCES, sceneMode: 'plane', heightMode: 'fixed',
    planeWidthText: '6', planeHeightText: '2.5', planeBottomHeightText: '0.8', fixedCameraHeightText: '3.001' }
  const { page } = openPage(rawPreferences)
  scenarios.push(checkSurfaces('TV-6124HK standard plane: non-step fixed 3.001 m', page, {
    rawPreferences, expectedStatus: page.data.result.presentation.statusKind,
    expectedHeightText: '3.001 m', expectedAim: page.data.result.presentation.aimValue,
  }))
}

{
  const rawPreferences = { ...BASE_PREFERENCES, cameraModel: 'TS-0650JSM', viewIndex: 1,
    sceneMode: 'plane', heightMode: 'fixed', planeWidthText: '6', planeHeightText: '2.5',
    planeBottomHeightText: '0.8', fixedCameraHeightText: '1.0010' }
  const { page } = openPage(rawPreferences)
  scenarios.push(checkHorizontalReference(page, rawPreferences))
}

{
  const { page } = openPage({ cameraModel: 'TS-0650JSM', viewIndex: 1, sceneMode: 'ground' })
  const spy = createCanvasSpy()
  drawPreviewAtSize(spy.context, page.data.result, 331, 350, 'spatial', 'light')
  assert(spy.textCalls.includes('水平覆盖下界 · 前沿'), 'horizontal-only ground diagram retains the actual front edge label')
  assert(!spy.textCalls.includes('水平覆盖下界 · 目标平面'), 'horizontal-only ground diagram does not name a plane')
  const report = buildCameraReportPayload(page.data.result, { theme: 'light', generatedAt: '2026-10-19 12:00' })
  assert.equal(report.distanceEndpointText, '镜头中心 → 拍摄区前沿（水平）')
}

{
  mountGuidanceScenarios.push(checkMountGuidanceUsesPresentation({
    ...BASE_PREFERENCES, cameraModel: 'TS-0650JSP', viewIndex: 1, sceneMode: 'ground',
    heightMode: 'auto', groundWidthText: '0.465', groundDepthText: '6.357', subjectHeightText: '4.667',
  }, {
    mountType: 'fixed', heightText: '5.167', pitchText: '-13.51°', pitchLabel: '俯角 13.51°',
    aimValue: '向下 13.51°', rawAimText: '向下 13.5°', heightPlaces: 3, pitchPlaces: 2,
  }))
}

{
  mountGuidanceScenarios.push(checkMountGuidanceUsesPresentation({
    ...BASE_PREFERENCES, cameraModel: 'TS-0663JP', viewIndex: 0, sceneMode: 'ground',
    heightMode: 'auto', groundWidthText: '0.303', groundDepthText: '9.302', subjectHeightText: '1.407',
  }, {
    mountType: 'eptz', heightText: '1.91', pitchText: '-13.53°', pitchLabel: '俯角 13.53°',
    aimValue: '向下 13.53°', rawAimText: '向下 13.5°', heightPlaces: 2, pitchPlaces: 2,
  }))
}

{
  const invalidPreferences = { ...BASE_PREFERENCES, sceneMode: 'plane', planeWidthText: '' }
  const env = createDelayedEnvironment()
  env.storage.set('audioTool.camera.preferences', invalidPreferences)
  const page = env.loadPage('pages/camera/camera.js')
  page.onLoad()
  env.flushNextTicks()
  page.onShow()
  env.flushNextTicks()
  assert.equal(page.data.result, null, 'invalid page input must not create a presentation/result')
  assert(page.data.inputErrors.planeWidthText, 'invalid page input must show its existing field validation error')
  assert.equal(page.getResultText(page.data, null), '', 'invalid page input has no result text')
  assert.equal(page.getRecordPayload(page.data, null), null, 'invalid page input cannot create a record/report payload')
  assert.equal(buildCameraReportPayload(null), null, 'invalid page input cannot export a report payload')
  assert.equal(env.pending.canvases.length, 0, 'invalid page input does not enqueue a report image')
}

assert(PAGE_WXML.includes('aria-label="{{result.displayModel}}')
  && PAGE_WXML.includes('{{result.presentationDistanceText}}')
  && PAGE_WXML.includes('{{result.presentationHeightText}}')
  && PAGE_WXML.includes('{{result.presentationPitchLabel}}')
  && PAGE_WXML.includes("role=\"status\" aria-live=\"polite\">{{result.presentationStatusKind == 'verified-v2' ? '模型双轴校核通过，实际安装仍需现场复核。' : result.presentationStatusText}}"),
'canvas accessibility summary retains shared values; only verified v2 status is shortened on screen')
assert(PAGE_WXML.includes('class="camera-presentation-group"')
  && PAGE_WXML.includes('result.distanceReferenceText') && PAGE_WXML.includes('result.heightDisplayLabel')
  && PAGE_WXML.includes('cameraSummary.distance') && PAGE_WXML.includes('cameraSummary.height')
  && PAGE_WXML.includes('cameraSummary.pitch') && PAGE_WXML.includes('cameraSummary.direction')
  && /\.camera-presentation-group\{[^}]*flex:1 1 0[^}]*align-items:center;text-align:center/.test(PAGE_WXSS)
  && /\.camera-presentation-unit\{[^}]*font-size:12px;font-weight:400/.test(PAGE_WXSS)
  && /\.camera-presentation-value\{[^}]*word-break:normal;overflow-wrap:anywhere/.test(PAGE_WXSS)
  && /\.camera-presentation-status\{[^}]*word-break:normal;overflow-wrap:anywhere/.test(PAGE_WXSS),
'grouped display values and warnings retain their full text and wrap within the result panel')

console.log(JSON.stringify({
  passed: true,
  scenarios,
  mountGuidanceScenarios,
  checks: [
    'actual composed camera Page onLoad/onShow with isolated synthetic preferences',
    'independent trigonometric projection of parsed displayed meter and signed-degree strings',
    'auto precision refinement selects H2/P2 for the documented TV-6124HK case',
    'legal fixed-height failure warns and suppresses installation recommendation across page/report',
    'fixed input text, raw solver fields, original geometry, and preferences remain unchanged',
    'page text, canvas aria, 3D diagram, and report share the same presentation tuple',
    'preview labels fit mocked measured bounds without overlap; report labels wrap within measured columns',
    'long fixed-height labels are retained and wrapped or referenced instead of clipped',
    'horizontal-only catalog view remains explicitly reference-only and preserves fixed input precision',
    'invalid page input produces no verified result, record payload, or report payload',
    'real fixed and EPTZ catalog guidance plus report use the precision-refined presented angle',
  ],
  textMeasurement: 'deterministic harness measureText widths, not native font or pixel rendering',
}, null, 2))
