'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { BASIS_TOOLS, getBasisTool } = require('../utils/tool-registry')
const { buildBasisPresentation } = require('../pages/basis/presentation')

const root = path.resolve(__dirname, '..')
const wxml = fs.readFileSync(path.join(root, 'pages/basis/detail.wxml'), 'utf8')
const wxss = fs.readFileSync(path.join(root, 'pages/basis/detail.wxss'), 'utf8')
const detailJs = fs.readFileSync(path.join(root, 'pages/basis/detail.js'), 'utf8')

function styleDeclarations(source, selector) {
  const rule = [...source.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .find(([, selectors]) => selectors.split(',').some((part) => part.trim() === selector))
  assert.ok(rule, `missing style rule for ${selector}`)
  return Object.fromEntries(rule[2].split(';').map((declaration) => declaration.trim())
    .filter(Boolean).map((declaration) => {
      const colon = declaration.indexOf(':')
      return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()]
    }))
}

function joinRows(rows) {
  return rows.flatMap((row) => row.segments.map((segment) => segment.text)).join('')
}

function formulaSegments(rows) {
  return rows.flatMap((row) => row.segments).filter((segment) => segment.type === 'formula')
}

assert.equal(BASIS_TOOLS.length, 6, 'the editorial template still covers the six calculation basis articles')

let diagramAssetBytes = 0
for (const tool of BASIS_TOOLS) {
  const basisTool = getBasisTool(tool.id)
  const presentation = buildBasisPresentation(basisTool)
  const svgSource = `/pages/basis/assets/${tool.id}.svg`
  const pngFallbackSource = `/pages/basis/assets/${tool.id}.png`
  assert.equal(presentation.figure.src, svgSource, `${tool.id} figure uses its bundled SVG as the normal source`)
  assert.equal(presentation.figure.fallbackSrc, pngFallbackSource,
    `${tool.id} SVG fallback keeps its same-name bundled PNG`)
  const figureSvgPath = path.join(root, svgSource.slice(1))
  const figurePngPath = path.join(root, pngFallbackSource.slice(1))
  const figureSvg = fs.readFileSync(figureSvgPath)
  const figurePng = fs.readFileSync(figurePngPath)
  const diagramSource = fs.readFileSync(path.join(root, 'tests/basis-editorial-2026-10-28/diagrams', `${tool.id}.svg`))
  assert.deepEqual(figureSvg, diagramSource, `${tool.id} packaged SVG is copied from the authored vector source`)
  const svgTag = /^<svg\b([^>]*)>/.exec(figureSvg.toString('utf8'))?.[1] || ''
  assert.match(svgTag, /\bwidth="1800"/, `${tool.id} SVG intrinsic width stays high density`)
  assert.match(svgTag, /\bheight="1344"/, `${tool.id} SVG intrinsic height stays high density`)
  assert.match(svgTag, /\bviewBox="0 0 750 560"/, `${tool.id} SVG keeps the authored 750×560 viewBox`)
  assert.deepEqual(figurePng.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    `${tool.id} fallback remains a valid PNG`)
  const figureWidth = figurePng.readUInt32BE(16)
  const figureHeight = figurePng.readUInt32BE(20)
  assert.equal(figureWidth, 750, `${tool.id} fallback PNG width matches the original layout size`)
  assert.equal(figureHeight, 560, `${tool.id} fallback PNG height matches the original layout size`)
  diagramAssetBytes += figureSvg.length + figurePng.length
  const complete = presentation.completeExplanation
  assert.deepEqual(Object.keys(complete), ['what', 'method', 'inputs', 'sourceSummary', 'limits'],
    `${tool.id} keeps the original completeExplanation object shape`)
  assert.deepEqual(complete, {
    what: basisTool.basis.what,
    method: basisTool.basis.method,
    inputs: basisTool.basis.inputs,
    sourceSummary: basisTool.basis.sourceSummary,
    limits: basisTool.basis.limits,
  }, `${tool.id} keeps every completeExplanation source value unchanged`)
  assert.deepEqual(Object.keys(presentation.article), ['what', 'figure', 'inputRows', 'methodSections', 'limitRows', 'sourceRows'],
    `${tool.id} runtime article contains only the fields rendered by the single-page template`)
  const methodSections = presentation.article.methodSections
  const reconstructedInputs = presentation.article.inputRows
    .map(({ label, separator, meaning, ending }) => `${label}${separator}${meaning}${ending}`).join('')
  const rawFields = [
    ['complete method', complete.method, methodSections.map(({ text }) => text).join('')],
    ['complete inputs', complete.inputs, reconstructedInputs],
    ['complete source', complete.sourceSummary, joinRows(presentation.article.sourceRows)],
    ['complete limits', complete.limits, joinRows(presentation.article.limitRows)],
  ]
  for (const [label, raw, displayed] of rawFields) {
    assert.equal(displayed, raw, `${tool.id} ${label} reassembles to the exact source string`)
  }

  const methodSectionCounts = { cable: 4, gainStructure: 4, limiter: 4, spl: 3, camera: 5, ledScreen: 7 }
  assert.equal(methodSections.reduce((count, section) => count + section.rows.length, 0), methodSectionCounts[tool.id],
    `${tool.id} article groups the original method paragraphs into the approved number of steps`)
  assert.equal(methodSections.map(({ text }) => text).join(''), complete.method,
    `${tool.id} article steps preserve and reassemble every original method character`)
  assert.equal(methodSections.flatMap(({ rows }) => rows).map((row) => row.segments.map(({ text }) => text).join('')).join(''), complete.method,
    `${tool.id} visible step rows preserve the exact method text`)
  assert.equal(presentation.article.inputRows.map(({ label, separator, meaning, ending }) => `${label}${separator}${meaning}${ending}`).join(''),
    complete.inputs, `${tool.id} article parameter rows reconstruct the exact input source`)
  for (const row of presentation.article.inputRows) {
    const displayValue = row.full ? row.meaning.replace(/[；。]$/, '') : row.meaning
    assert.equal(joinRows(row.valueRows), displayValue, `${tool.id} ${row.label || 'full-width input'} keeps its source value without a visual sentence ending`)
  }

  const allFormulaSegments = [
    ...formulaSegments(presentation.article.methodSections.flatMap(({ rows }) => rows)),
    ...presentation.article.inputRows.flatMap((row) => formulaSegments(row.valueRows)),
    ...formulaSegments(presentation.article.sourceRows),
    ...formulaSegments(presentation.article.limitRows),
  ]
  assert.ok(allFormulaSegments.length > 0, `${tool.id} keeps marked formula spans in the formula presentation`)
  assert.equal(new Set(allFormulaSegments.map((segment) => segment.id)).size, allFormulaSegments.length,
    `${tool.id} formula IDs are unique across the visible article`)
  for (const segment of allFormulaSegments) {
    assert.equal(segment.displayText.replace(/\u200b/g, ''), segment.text,
      `${tool.id} ${segment.id} display break opportunities preserve the exact formula`)
  }
}
const limiterFormulaLines = formulaSegments(buildBasisPresentation(getBasisTool('limiter')).article.methodSections[1].rows)
assert.deepEqual(limiterFormulaLines.map(({ displayBlock }) => displayBlock), [false, true, true],
  'the limiter comparison keeps its first equation in place and starts each following equation on a new line')
const gainStepText = buildBasisPresentation(getBasisTool('gainStructure')).article.methodSections[1]
assert.match(gainStepText.text, /V_in = V_amp ÷ 10\^\(Gain\/20\) 反算。/)
assert.deepEqual(formulaSegments(gainStepText.rows).map(({ displayBlock }) => displayBlock), [false, true],
  'the voltage-in equation starts on a new line while its original concluding phrase remains')
assert.deepEqual(formulaSegments(buildBasisPresentation(getBasisTool('cable')).article.methodSections[0].rows)
  .map(({ displayBlock }) => displayBlock), [false], 'a single short formula remains inline')
assert(diagramAssetBytes <= 148 * 1024,
  `six high-density SVGs and their compatibility PNGs stay within 148 KiB (${diagramAssetBytes} B)`)

for (const field of ['what', 'method', 'inputs', 'sourceSummary', 'limits']) {
  assert.ok(wxml.includes(`data-basis-field="${field}"`), `full explanation exposes ${field} for field-level DOM checks`)
}
assert.deepEqual([...wxml.matchAll(/data-basis-field="([^"]+)"/g)].map(([, field]) => field),
  ['what', 'inputs', 'method', 'limits', 'sourceSummary'], 'the article keeps the original five fields in reading order')
assert.doesNotMatch(wxml, /速查|basis-detail-tabs|data-reading-tab|data-reading-panel|basis-equation-box/)
assert.doesNotMatch(detailJs, /activeTab|selectReadingTab|vibrate/)
assert.ok(wxml.includes('article.methodSections') && wxml.includes('item.title') && wxml.includes('item.number'))
assert.ok(wxml.includes('article.inputRows') && wxml.includes('item.valueRows'))
assert.ok(wxml.includes('aria-label="{{item.label}}{{item.separator}}{{item.meaning}}{{item.ending}}"')
  && wxml.includes("item.full ? ' basis-parameter-full' : ''"),
  'parameter rows keep their complete accessible source text and full-width unlabeled entries')
const articleOrder = [
  wxml.indexOf('data-basis-field="what"'),
  wxml.indexOf('data-basis-field="inputs"'),
  wxml.indexOf('data-basis-field="method"'),
  wxml.indexOf('data-basis-field="limits"'),
  wxml.indexOf('data-basis-field="sourceSummary"'),
  wxml.indexOf('bindtap="openTool"'),
]
assert.ok(articleOrder.every((position, index) => position >= 0 && (index === 0 || position > articleOrder[index - 1])),
  'the article presents purpose, inputs, steps, limits, sources, and the tool action in order')
assert.ok(wxml.indexOf('class="basis-article-intro') < wxml.indexOf('class="basis-article-figure"')
  && wxml.indexOf('class="basis-article-figure"') < wxml.indexOf('data-basis-field="inputs"'),
  'the original illustration is placed after the introduction and before the parameter table')
const paragraphRows = [
  'item.valueRows',
  'item.rows',
  'article.limitRows',
  'article.sourceRows',
]
const rowTemplates = [...wxml.matchAll(/<template is="basis-copy-rows" data="\{\{rows: ([^}]+)\}\}"\/>/g)].map(([, binding]) => binding)
assert.deepEqual(rowTemplates, paragraphRows, 'article parameter, method, limit, and source content bind their prepared rows')
assert.equal((wxml.match(/<template is="basis-copy-rows"/g) || []).length, paragraphRows.length)
assert.match(wxml, /<view wx:for="\{\{rows\}\}" wx:key="id" class="basis-copy-paragraph">/,
  'the shared article row preserves paragraph keys')
assert.match(wxml, /<block wx:for="\{\{item\.segments\}\}" wx:for-item="segment" wx:key="id">/,
  'each row renders its own keyed text and formula segments')
assert.ok(wxml.includes('data-basis-formula-id="{{segment.id}}"'), 'formula spans expose stable IDs for visual checks')
assert.ok(wxml.includes('aria-label="{{segment.text}}"') && wxml.includes('{{segment.displayText}}'),
  'formula display uses only a soft-break copy while its accessible label keeps the source text')
assert.ok(wxml.includes('wx:if="{{segment.displayBlock}}" class="basis-formula-break"')
  && styleDeclarations(wxss, '.basis-formula-break').height === '0',
  'only consecutive formulas receive a line break before them, leaving following sentence text inline')
const pageStyle = styleDeclarations(wxss, '.basis-detail-page')
assert.equal(pageStyle['max-width'], '672px', 'the centered article stays within its reading measure')
assert.match(pageStyle.padding, /16px 20px/)
assert.equal(pageStyle['font-weight'], '400')
assert.equal(pageStyle['text-align'], 'left')
assert.equal(styleDeclarations(wxss, '.basis-copy-paragraph+.basis-copy-paragraph')['margin-top'], '8px')
assert.equal(styleDeclarations(wxss, '.basis-article-section')['margin-top'], '30px')
assert.equal(styleDeclarations(wxss, '.basis-detail-title')['font-size'], '27px')
assert.equal(styleDeclarations(wxss, '.basis-detail-title')['font-weight'], '700')
for (const [selector, size] of [['.basis-article-section-title', '20px'], ['.basis-method-step-title', '19px']]) {
  const heading = styleDeclarations(wxss, selector)
  assert.equal(heading['font-size'], size)
  assert.equal(heading['font-weight'], '600')
}
assert.equal(styleDeclarations(wxss, '.basis-parameter-label')['font-size'], '14px')
assert.equal(styleDeclarations(wxss, '.basis-parameter-full .basis-parameter-value').width, '100%')
assert.equal(styleDeclarations(wxss, '.basis-method-copy').margin, '4px 0 0 28px', 'standard article width keeps step copy aligned below its title')
assert.ok(wxss.includes('@media (max-width:374px){') && wxss.includes('.basis-method-copy{margin-left:0}'),
  'narrow article width gives step copy the full available line width')
const formulaTextStyle = styleDeclarations(wxss, '.basis-formula-text')
assert.equal(formulaTextStyle['font-size'], '16px')
assert.equal(formulaTextStyle['font-variant-numeric'], 'tabular-nums')
assert.match(formulaTextStyle['white-space'] || '', /^(normal|pre-wrap)$/)
assert.notEqual(formulaTextStyle['min-width'], 'max-content',
  'formula display can use its authored soft-break opportunities within the panel width')
const formulaFontRules = [...wxss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, selector]) => selector.split(',').some((part) => part.trim() === '.basis-formula-text'))
  .map(([, , declarations]) => /font-size:\s*([\d.]+)px/.exec(declarations))
  .filter(Boolean)
assert(formulaFontRules.every(([, size]) => Number(size) >= 16), 'formula typography never drops below 16px at narrow widths')
const fullCopyStyle = styleDeclarations(wxss, '.basis-article-copy')
assert.equal(fullCopyStyle.color, 'var(--theme-text)', 'full explanation body copy uses primary text color')
assert.equal(fullCopyStyle['font-size'], '16px', 'full explanation body copy remains readable at 16px')
assert.equal(fullCopyStyle['line-height'], '1.7', 'full explanation body copy keeps readable line spacing')
assert.ok(styleDeclarations(wxss, '.basis-source-copy').color === 'var(--theme-text-secondary)'
  && wxml.includes('basis-source-section" data-basis-field="sourceSummary"'),
  'the complete source summary keeps secondary text styling')
assert.equal(styleDeclarations(wxss, '.basis-article-section-title').color, 'var(--theme-text)')
assert.ok(!wxml.includes('disclosure-motion') && !wxml.includes('toggleFullExplanation'),
  'the complete explanation is the only reading mode and uses no disclosure control')
assert.ok(wxml.includes('bindtap="openFigureZoom"') && wxml.includes('点击放大 · 双指缩放')
  && wxml.includes('点击图片全屏查看，双指缩放并拖动'),
  'the illustration opens a fullscreen image with native pinch and drag gestures')
const figureImageButtonStart = wxml.indexOf('class="basis-figure-image-button"')
const figureCaptionStart = wxml.indexOf('class="basis-figure-caption"')
assert.ok(figureImageButtonStart >= 0 && figureCaptionStart > figureImageButtonStart
  && !wxml.slice(figureImageButtonStart, figureCaptionStart).includes('basis-figure-caption'))
assert.equal(styleDeclarations(wxss, '.basis-figure-caption').width, '100%',
  'the normal figure caption uses the full reading panel width')
assert.ok(/<page-container\b[^>]*id="basis-figure-viewer"[^>]*show="\{\{figureZoomOpen\}\}"/.test(wxml)
  && wxml.includes('bindafterenter="onFigureViewerAfterEnter"')
  && wxml.includes('bindbeforeleave="onFigureViewerBeforeLeave"'),
  'the in-page viewer measures after entering and returns cleanly on native dismissal')
assert.ok(/<view\b[^>]*id="basis-zoom-stage"[^>]*class="basis-zoom-stage"/.test(wxml)
  && wxml.includes('bindtouchstart="onFigureViewerTouchStart"')
  && wxml.includes('bindtouchmove="onFigureViewerTouchMove"')
  && wxml.includes('bindtouchcancel="onFigureViewerTouchCancel"'),
  'the ordinary viewer stage records gestures without consuming native movable events')
assert.ok(/<movable-area\b[^>]*class="basis-zoom-area"[^>]*style="width:\{\{figureZoomFrame\.areaWidth\}\}px;height:\{\{figureZoomFrame\.areaHeight\}\}px;"[^>]*scale-area/.test(wxml)
  && /<movable-view\b[^>]*class="basis-zoom-content"[^>]*direction="all"[^>]*scale=/.test(wxml)
  && wxml.includes('scale-min="1"') && wxml.includes('scale-max="4"')
  && wxml.includes('width:{{figureZoomFrame.imageWidth}}px;height:{{figureZoomFrame.imageHeight}}px;')
  && wxml.includes('bindtap="onFigureViewerTap"')
  && wxml.includes('aria-label="{{article.figure.alt}}；单击关闭，双指缩放并拖动查看"'),
  'the image and native movable-view use explicit measured sizes and tap-to-close accessibility')
assert.ok(!/id="basis-zoom-(close|scale|reset)"/.test(wxml)
  && !wxml.includes('basis-zoom-header') && !wxml.includes('basis-zoom-footer')
  && !wxml.includes('basis-zoom-caption')
  && !detailJs.includes('zoomFigure') && !detailJs.includes('resetFigureZoom'),
  'the fullscreen view contains only the image, without buttons, title, or repeated caption')
assert.ok(!wxml.includes('bindscale=') && !detailJs.includes('onFigureZoomScale'),
  'pinch gestures do not dispatch high-frequency state updates')
assert.ok(wxml.includes('binderror="onFigureImageError"') && wxml.includes('src="{{figureSrc}}"')
  && wxml.includes('bindtap="retryFigureImage"') && wxml.includes('wx:if="{{!figureImageFailed}}" class="basis-figure-hint"'),
  'the SVG and PNG fallback share decode-error handling and the failed image can be retried')
assert.equal(styleDeclarations(wxss, '.basis-figure-frame')['padding-top'], '74.6667%',
  'the image slot retains its 750:560 footprint while the fullscreen copy is open')
assert.equal(styleDeclarations(wxss, '.basis-figure-caption').width, '100%')
assert.ok(wxml.includes('bindtap="openTool"'), 'the open-tool navigation action remains')

console.log('Basis detail editorial layout checks passed (six articles, source preservation, inline figures, article steps, formula layout, and navigation).')
