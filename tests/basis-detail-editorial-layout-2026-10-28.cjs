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
  const rawFields = [
    ['quick method', presentation.quick.method, joinRows(presentation.article.quickMethodRows)],
    ['quick source', presentation.quick.source, joinRows(presentation.article.quickSourceRows)],
    ['complete method', complete.method, joinRows(presentation.article.completeExplanation.methodRows)],
    ['complete inputs', complete.inputs, joinRows(presentation.article.completeExplanation.inputRows)],
    ['complete source', complete.sourceSummary, joinRows(presentation.article.completeExplanation.sourceRows)],
    ['complete limits', complete.limits, joinRows(presentation.article.completeExplanation.limitRows)],
  ]
  for (const [label, raw, displayed] of rawFields) {
    assert.equal(displayed, raw, `${tool.id} ${label} reassembles to the exact source string`)
  }

  for (const row of presentation.article.quickParameterRows) {
    const source = presentation.quick.parameters.find((parameter) => parameter.label === row.label)
    assert.ok(source, `${tool.id} retains the original parameter label`)
    assert.equal(joinRows(row.valueRows), source.value, `${tool.id} ${row.label} value is unchanged`)
    assert.equal(row.numeric, Number.isFinite(Number(source.value.replace('−', '-'))),
      `${tool.id} ${row.label} only a standalone number is right-aligned`)
  }

  const allFormulaSegments = [
    ...formulaSegments(presentation.article.quickMethodRows),
    ...formulaSegments(presentation.article.quickSourceRows),
    ...presentation.article.quickParameterRows.flatMap((row) => formulaSegments(row.valueRows)),
    ...formulaSegments(presentation.article.completeExplanation.methodRows),
    ...formulaSegments(presentation.article.completeExplanation.inputRows),
    ...formulaSegments(presentation.article.completeExplanation.sourceRows),
    ...formulaSegments(presentation.article.completeExplanation.limitRows),
  ]
  assert.ok(allFormulaSegments.length > 0, `${tool.id} keeps marked formula spans in the formula presentation`)
  assert.equal(new Set(allFormulaSegments.map((segment) => segment.id)).size, allFormulaSegments.length,
    `${tool.id} formula IDs are unique across the visible article`)
  for (const segment of allFormulaSegments) {
    assert.equal(segment.displayText.replace(/\u200b/g, ''), segment.text,
      `${tool.id} ${segment.id} display break opportunities preserve the exact formula`)
  }
}
assert(diagramAssetBytes <= 148 * 1024,
  `six high-density SVGs and their compatibility PNGs stay within 148 KiB (${diagramAssetBytes} B)`)

for (const field of ['what', 'method', 'inputs', 'sourceSummary', 'limits']) {
  assert.ok(wxml.includes(`data-basis-field="${field}"`), `full explanation exposes ${field} for field-level DOM checks`)
}
assert.ok(wxml.includes('class="basis-equation-box basis-copy-flow"'), 'quick formula rows remain grouped in the equation panel')
const paragraphRows = [
  'presentation.article.quickMethodRows',
  'item.valueRows',
  'presentation.article.quickSourceRows',
  'presentation.article.completeExplanation.methodRows',
  'presentation.article.completeExplanation.inputRows',
  'presentation.article.completeExplanation.sourceRows',
  'presentation.article.completeExplanation.limitRows',
]
const rowTemplates = [...wxml.matchAll(/<template is="basis-copy-rows" data="\{\{rows: ([^}]+)\}\}"\/>/g)].map(([, binding]) => binding)
assert.deepEqual(rowTemplates, [paragraphRows[0] + ', equation: true', ...paragraphRows.slice(1)],
  'each reading section binds its own rows and only the quick method uses equation styling')
assert.equal((wxml.match(/<template is="basis-copy-rows"/g) || []).length, paragraphRows.length)
assert.match(wxml, /<view wx:for="\{\{rows\}\}" wx:key="id" class="basis-copy-paragraph\{\{equation \? ' basis-equation-row' : ''\}\}">/,
  'the shared row preserves paragraph keys and the equation-row class')
assert.match(wxml, /<block wx:for="\{\{item\.segments\}\}" wx:for-item="segment" wx:key="id">/,
  'each row renders its own keyed text and formula segments')
assert.ok(wxml.includes('data-basis-formula-id="{{segment.id}}"'), 'formula spans expose stable IDs for visual checks')
assert.ok(wxml.includes('aria-label="{{segment.text}}"') && wxml.includes('{{segment.displayText}}'),
  'formula display uses only a soft-break copy while its accessible label keeps the source text')
const pageStyle = styleDeclarations(wxss, '.basis-detail-page')
assert.equal(pageStyle['max-width'], '672px', '40 Chinese characters at 16px plus two 16px gutters')
assert.equal(pageStyle['font-weight'], '400')
assert.equal(pageStyle['text-align'], 'left')
assert.equal(styleDeclarations(wxss, '.basis-copy-paragraph+.basis-copy-paragraph')['margin-top'], '8px')
assert.equal(styleDeclarations(wxss, '.basis-full-field+.basis-full-field')['margin-top'], '32px')
for (const [selector, size] of [['.basis-detail-title', '25px'], ['.basis-reading-title', '20px'], ['.basis-full-label', '20px']]) {
  const heading = styleDeclarations(wxss, selector)
  assert.equal(heading['font-size'], size)
  assert.equal(heading['font-weight'], '600')
}
assert.equal(styleDeclarations(wxss, '.basis-parameter-number')['text-align'], 'right')
assert.ok(wxml.includes("item.numeric ? 'basis-parameter-number' : ''"))
const formulaTextStyle = styleDeclarations(wxss, '.basis-formula-text')
assert.equal(formulaTextStyle['font-size'], '16px')
assert.equal(formulaTextStyle['font-variant-numeric'], 'tabular-nums')
assert.match(formulaTextStyle['white-space'] || '', /^(normal|pre-wrap)$/)
assert.notEqual(formulaTextStyle['min-width'], 'max-content',
  'formula display can use its authored soft-break opportunities within the panel width')
const formulaFontRules = [...wxss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(([, selector]) => selector.split(',').some((part) => ['.basis-formula-text', '.basis-equation-row'].includes(part.trim())))
  .map(([, , declarations]) => /font-size:\s*([\d.]+)px/.exec(declarations))
  .filter(Boolean)
assert(formulaFontRules.every(([, size]) => Number(size) >= 16), 'formula typography never drops below 16px at narrow widths')
const fullCopyStyle = styleDeclarations(wxss, '.basis-full-copy')
assert.equal(fullCopyStyle.color, 'var(--theme-text)', 'full explanation body copy uses primary text color')
assert.equal(fullCopyStyle['font-size'], '16px', 'full explanation body copy remains readable at 16px')
assert.equal(fullCopyStyle['line-height'], '1.7', 'full explanation body copy keeps readable line spacing')
assert.ok(styleDeclarations(wxss, '.basis-full-reference-copy').color === 'var(--theme-text-secondary)'
  && wxml.includes('basis-full-reference-copy" data-basis-field="sourceSummary"'),
  'the complete source summary keeps secondary text styling')
assert.equal(styleDeclarations(wxss, '.basis-full-label').color, 'var(--theme-text)',
  'full explanation subheads use the primary text color')
const referenceStyle = styleDeclarations(wxss, '.basis-reference-copy')
assert.equal(referenceStyle.color, 'var(--theme-text-secondary)', 'sources and limits use secondary text color')
assert.equal(referenceStyle['font-size'], '16px', 'sources and limits use readable 16px text')
assert.equal(referenceStyle['line-height'], '1.7', 'sources and limits keep readable line spacing')
assert.equal(styleDeclarations(wxss, '.basis-equation-row+.basis-equation-row')['border-top'],
  '1px solid var(--theme-divider)', 'formula rows are separated with a thin divider')
assert.doesNotMatch(wxss, /\.basis-equation-box\s*\{[^}]*(?:border-radius|box-shadow)/)
for (const tab of ['quick', 'figure', 'full']) {
  const tabMarkup = wxml.split(/\r?\n/).find((line) => line.includes(`data-reading-tab="${tab}"`)) || ''
  const panelMarkup = wxml.split(/\r?\n/).find((line) => line.includes(`data-reading-panel="${tab}"`)) || ''
  assert.ok(tabMarkup.includes(`id="basis-tab-${tab}"`) && tabMarkup.includes('role="tab"')
    && tabMarkup.includes(`aria-selected="{{activeTab == '${tab}'}}"`),
    `${tab} reading tab keeps its active accessibility state`)
  assert.ok(panelMarkup.includes(`id="basis-panel-${tab}"`) && panelMarkup.includes('role="tabpanel"')
    && panelMarkup.includes(`wx:if="{{activeTab == '${tab}'}}"`)
    && panelMarkup.includes(`aria-labelledby="basis-tab-${tab}"`),
  `${tab} panel is mounted only while selected and remains labelled by its tab`)
}
assert.ok(!wxml.includes('disclosure-motion') && !wxml.includes('toggleFullExplanation'),
  'the complete explanation is selected as a reading mode rather than a disclosure')
assert.ok(wxml.includes('class="basis-detail-tabs"') && wxml.includes('class="basis-detail-panel'),
  'reading modes keep dedicated tab and panel containers')
assert.ok(wxml.includes('bindtap="openFigureZoom"') && wxml.includes('点击图片全屏查看 · 双指缩放 · 拖动查看'),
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
  && wxml.includes('aria-label="{{presentation.figure.alt}}；单击关闭，双指缩放并拖动查看"'),
  'the image and native movable-view use explicit measured sizes and tap-to-close accessibility')
assert.ok(!/id="basis-zoom-(close|scale|reset)"/.test(wxml)
  && !wxml.includes('basis-zoom-header') && !wxml.includes('basis-zoom-footer')
  && !wxml.includes('basis-zoom-caption')
  && !detailJs.includes('zoomFigure') && !detailJs.includes('resetFigureZoom'),
  'the fullscreen view contains only the image, without buttons, title, or repeated caption')
assert.ok(!wxml.includes('bindscale=') && !detailJs.includes('onFigureZoomScale'),
  'pinch gestures do not dispatch high-frequency state updates')
assert.ok(wxml.includes('binderror="onFigureImageError"') && wxml.includes('src="{{figureSrc}}"')
  && wxml.includes('bindtap="retryFigureImage"'),
  'the SVG and PNG fallback share decode-error handling and the failed image can be retried')
assert.ok(wxml.includes('bindtap="openTool"'), 'the open-tool navigation action remains')

console.log('Basis detail editorial layout checks passed (six tools, source reconstruction, SVG/PNG fallback assets, reading tabs, formula styles, and navigation).')
