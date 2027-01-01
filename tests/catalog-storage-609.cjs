const assert = require('node:assert/strict')
const fs = require('node:fs')
const { buildProductComparison } = require('../pages/products/utils/products')

const toasts = []
let route
global.wx = {
  getStorageSync() {},
  navigateTo(options) { route = options },
  showToast({ title }) { toasts.push(title) },
}

function loadPage(path) {
  let page
  global.Page = (definition) => { page = definition }
  delete require.cache[require.resolve(path)]
  require(path)
  page.setData = (patch, callback) => {
    for (const [key, value] of Object.entries(patch)) {
      const match = key.match(/^products\[(\d+)\](\.compareSelected)?$/)
      if (match?.[2]) page.data.products[match[1]].compareSelected = value
      else if (match) page.data.products[match[1]] = value
      else if (key === 'productComparison.onlyDifferent') page.data.productComparison.onlyDifferent = value
      else page.data[key] = value
    }
    callback?.()
  }
  return page
}

const library = loadPage('../pages/products/library')
library.onLoad({ type: 'speaker' })
library.onSearchConfirm({ detail: { value: 'TS-603' } })
const { data } = library
const tapModel = (model) => library.onProductRowTap({ currentTarget: { dataset: { model } } })
const removeModel = (model) => library.toggleProductCompare({ currentTarget: { dataset: { model } } })
const models = ['TS-603B', 'TS-603W', 'TS-603C']
for (const model of models) assert.ok(data.products.some((product) => product.model === model))
const beforeOpen = JSON.stringify(data)
tapModel(models[2])
route.fail()
assert.match(toasts.at(-1), /重试/)
assert.equal(JSON.stringify(data), beforeOpen)
assert.match(route.url, /type=speaker&model=TS-603C/)
library.enterComparisonMode()
tapModel(models[0])
assert.equal(data.productComparison, null)
tapModel(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
let comparisonPage = openComparisonPage()
assert.equal(comparisonPage.data.hasDifferences, false)
comparisonPage.onDifferenceChange({ detail: { value: true } })
assert.equal(data.productComparison.onlyDifferent, true)
library.exitComparisonMode()
const beforeSelectedOpen = JSON.stringify(data)
tapModel(models[2])
route.fail()
assert.match(toasts.at(-1), /重试/)
assert.equal(JSON.stringify(data), beforeSelectedOpen)
assert.deepEqual(data.compareSelectedModels, models.slice(0, 2))
library.enterComparisonMode()
tapModel(models[2])
assert.equal(data.productComparison.onlyDifferent, true)
assert.equal(data.productComparison.hasDifferences, true)
const rows = buildProductComparison('speaker', models).rows
assert.deepEqual(data.productComparison.rows, rows)
assert.ok(rows.some((row) => row.different && row.values.some((value) => value.text === '未提供')))
assert.ok(rows.some((row) => !row.different))
comparisonPage = openComparisonPage()
assert.deepEqual(comparisonPage.data.rows.map(({ key, ...row }) => row), rows)
comparisonPage.onDifferenceChange({ detail: { value: false } })
assert.equal(data.productComparison.onlyDifferent, false)
comparisonPage.onDifferenceChange({ detail: { value: true } })
removeModel(models[1])
assert.equal(data.productComparison.onlyDifferent, true)
assert.deepEqual(data.compareSelectedModels, [models[0], models[2]])
assert.equal(data.comparisonMode, true)
assert.equal(data.products.find((product) => product.model === models[1]).compareSelected, false)
tapModel(models[1])
assert.equal(data.productComparison.onlyDifferent, true)
library.onCategoryTap({ detail: { value: '1' } })
assert.equal(data.productComparison.onlyDifferent, false)
assert.deepEqual(data.compareSelectedModels, [models[0], models[2], models[1]])
assert.ok(data.products.every((product) => !models.includes(product.model)))
removeModel(models[1])
assert.deepEqual(data.compareSelectedModels, [models[0], models[2]])
assert.equal(data.comparisonMode, true)
removeModel(models[2])
assert.deepEqual(data.compareSelectedModels, [models[0]])
assert.equal(data.productComparison, null)
assert.equal(data.comparisonMode, true)
const oneSelectedRoute = route
library.openComparison()
assert.equal(route, oneSelectedRoute)
library.onCategoryTap({ detail: { value: '0' } })
tapModel(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
removeModel(models[1])
assert.equal(data.productComparison, null)
assert.deepEqual(data.compareSelectedModels, [models[0]])
assert.equal(data.products.find((product) => product.model === models[1]).compareSelected, false)
assert.equal(data.comparisonMode, true)
const oneRemainingRoute = route
library.openComparison()
assert.equal(route, oneRemainingRoute)
removeModel(models[0])
assert.deepEqual(data.compareSelectedModels, [])
assert.equal(data.productComparison, null)
assert.equal(data.products.find((product) => product.model === models[0]).compareSelected, false)
assert.equal(data.comparisonMode, true)
const emptySelectionRoute = route
library.openComparison()
assert.equal(route, emptySelectionRoute)
tapModel(models[0])
tapModel(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
library.exitComparisonMode()
assert.equal(data.comparisonMode, false)
assert.deepEqual(data.compareSelectedModels, models.slice(0, 2))
library.enterComparisonMode()
assert.equal(data.comparisonMode, true)
library.onTypeTap({ currentTarget: { dataset: { index: 0 } } })
assert.equal(data.productComparison, null)
assert.equal(data.comparisonMode, false)
assert.deepEqual(data.compareSelectedModels, [])
const template = fs.readFileSync(require.resolve('../pages/products/library.wxml'), 'utf8')
const styles = fs.readFileSync(require.resolve('../pages/products/library.wxss'), 'utf8')
const comparisonTemplate = fs.readFileSync(require.resolve('../pages/products/comparison.wxml'), 'utf8')
const comparisonStyles = fs.readFileSync(require.resolve('../pages/products/comparison.wxss'), 'utf8')
assert.match(template, /bindtap="openComparison"/)
assert.match(template, /class="compare-entry" bindtap="exitComparisonMode">完成/)
assert.doesNotMatch(template, /clearProductComparison|comparison-toolbar-link|>清除/)
assert.match(template, /bindtap="openComparison">查看对比/)
assert.match(template, /class="comparison-toolbar">\s*<scroll-view class="comparison-selection-list"[\s\S]*?<\/scroll-view>\s*<view class="comparison-view-button /)
assert.match(template, /class="comparison-view-button \{\{productComparison \? '' : 'comparison-view-button-disabled'\}\}" aria-disabled="\{\{!productComparison\}\}" bindtap="openComparison"/)
assert.match(styles, /\.comparison-view-button\s*\{[^}]*width:\s*100%/s)
assert.doesNotMatch(template, /product-comparison-table|comparisonExpanded/)
assert.match(comparisonTemplate, /!onlyDifferent \|\| row.different/)
assert.match(comparisonTemplate, /onlyDifferent && !hasDifferences.*现有参数没有差异/)
assert.match(comparisonTemplate, /wx:if="\{\{!row.groupHeader\}\}"/)
assert.doesNotMatch(comparisonTemplate, /comparison-toolbar|comparison-selection-list|调整型号|移除对比型号/)
assert.match(template, /<picker mode="selector" range="{{categories}}" value="{{categoryIndex}}" bindchange="onCategoryTap"/)
assert.match(template, /<picker mode="selector" range="{{capabilityFilters}}" range-key="label" value="{{capabilityFilterIndex}}" bindchange="onCapabilityTap"/)
assert.match(template, /bindtap="onProductRowTap"/)
assert.match(template, /comparison-selection-item" .*catchtap="toggleProductCompare"/)
assert.match(template, /已选中，点按取消选择/)
assert.match(template, /aria-label="移除对比型号 \{\{item\}\}"/)
assert.doesNotMatch(template, /'AMP'|'SPK'|'CAM'|'LGT'/)
assert.match(template, /class="fixture-thumb"><image src="{{item.spriteSrc}}" style="transform:translateX\({{item.spriteOffset}}\)"/)
assert.doesNotMatch(template, /class="product-meta"/)
assert.ok(template.includes("item.meta") && template.includes("item.category"), '隐藏参数仍保留在屏幕阅读说明中')
assert.match(template, /item.statusKey == 'partial' \|\| item.statusLabel == '分通道参数已录入'/)
assert.match(comparisonTemplate, /<scroll-view class="comparison-table-scroll" scroll-y/)
assert.match(comparisonStyles, /\.product-comparison-different \.product-comparison-label/)
assert.match(comparisonStyles, /\.product-comparison-row\s*\{[^}]*grid-template-columns:\s*[^;]*repeat\(2,\s*minmax\(0, 1fr\)\)/s)
assert.match(comparisonStyles, /\.columns-3\s+\.product-comparison-row\s*\{[^}]*grid-template-columns:\s*[^;]*repeat\(3,\s*minmax\(0, 1fr\)\)/s)
const narrowStylesStart = comparisonStyles.indexOf('@media (max-width')
const narrowStylesEnd = comparisonStyles.indexOf('@media (prefers-color-scheme', narrowStylesStart)
const narrowComparisonStyles = comparisonStyles.slice(narrowStylesStart, narrowStylesEnd > narrowStylesStart ? narrowStylesEnd : undefined)
assert.match(narrowComparisonStyles, /\.product-comparison-row\s*\{[^}]*grid-template-columns:\s*[^;]*repeat\(2,\s*minmax\(0, 1fr\)\)/s)
assert.match(narrowComparisonStyles, /\.columns-3\s+\.product-comparison-row\s*\{[^}]*grid-template-columns:\s*[^;]*repeat\(3,\s*minmax\(0, 1fr\)\)/s)
assert.doesNotMatch(styles, /\.product-meta\s*\{/)
assert.match(styles, /\.product-row\s*\{[^}]*min-height:\s*56px/s)
assert(data.products.every(item => !item.spriteSrc))
library.onTypeTap({ currentTarget: { dataset: { index: 1 } } })
library.onSearchConfirm({ detail: { value: 'KS-153' } })
assert.equal(data.products.find((product) => product.model === 'KS-153').statusLabel, '分通道参数已录入')
assert.equal('abilityLabels' in data.products.find((product) => product.model === 'KS-153'), false)
library.onTypeTap({ currentTarget: { dataset: { index: 3 } } })
const { stageLightingProducts } = require('../data/stage-lighting')
const { getFixtureVisual } = require('../pages/common/fixture-visual')
for (let i = 0; i < stageLightingProducts.length && data.hasMoreProducts; i++) library.loadMoreProducts()
const byModel = new Map(data.products.map(item => [item.model, item]))
assert.equal(byModel.size, 149)
assert.equal(data.products.filter(item => item.spriteSrc).length, 123)
assert.equal(byModel.get('TL-SE3401').statusLabel, '4 种 DMX 通道模式')
for (const product of stageLightingProducts) {
  const { spriteSrc, spriteOffset } = byModel.get(product.model)
  if (product.type === 'lightingFixture') assert.deepEqual({ spriteSrc, spriteOffset }, getFixtureVisual(product), product.model)
  else assert.equal(spriteSrc, undefined, product.model)
}

library.onTypeTap({ currentTarget: { dataset: { index: 0 } } })
assert.equal(data.types[data.typeIndex].key, 'amplifier')
function selectAmplifiers(modelNames) {
  if (!data.comparisonMode) library.enterComparisonMode()
  for (const model of [...data.compareSelectedModels]) removeModel(model)
  for (const model of modelNames) {
    library.onSearchConfirm({ detail: { value: model } })
    assert.ok(data.products.some((product) => product.model === model), `功放搜索未显示 ${model}`)
    library.onProductRowTap({ currentTarget: { dataset: { model } } })
  }
}
function openComparisonPage() {
  library.openComparison()
  assert.equal(route.url, '/pages/products/comparison')
  let comparisonData
  const eventChannel = {
    emit(name, value) {
      if (name === 'comparison') comparisonData = value
      else if (name === 'comparisonChanged') route.events.comparisonChanged(value)
    },
    on(name, handler) {
      if (name === 'comparison') handler(comparisonData)
    },
  }
  route.success({ eventChannel })
  const page = loadPage('../pages/products/comparison')
  page.getOpenerEventChannel = () => eventChannel
  page.onLoad()
  return page
}

selectAmplifiers(['KT-P21000', 'TC-2200B'])
comparisonPage = openComparisonPage()
assert.deepEqual(comparisonPage.data.models, ['KT-P21000', 'TC-2200B'])
assert.equal(comparisonPage.data.typeLabel, '功放')
let ampRows = new Map(comparisonPage.data.rows.map((row) => [row.key, row]))
assert.equal(ampRows.get('stereoPower-group').groupHeader, true)
assert.equal(ampRows.get('bridgePower-group').groupHeader, true)
assert.equal(ampRows.get('stereoPower-2').label, '2 Ω')
assert.deepEqual(ampRows.get('stereoPower-2').values.map((value) => value.text), ['2900 W', '未提供'])
assert.deepEqual(ampRows.get('stereoPower-4').values.map((value) => value.text), ['1700 W', '400 W'])
assert.deepEqual(ampRows.get('bridgePower-4').values.map((value) => value.text), ['5800 W', '未提供'])
assert.deepEqual(ampRows.get('bridgePower-16').values.map((value) => value.text), ['2000 W', '400 W'])
assert.equal(ampRows.get('系列').different, true)
comparisonPage.onDifferenceChange({ detail: { value: true } })
assert.equal(comparisonPage.data.onlyDifferent, true)
assert.equal(data.productComparison.onlyDifferent, true)
library.onShow()
assert.deepEqual(data.compareSelectedModels, ['KT-P21000', 'TC-2200B'])
assert.equal(data.productComparison.onlyDifferent, true)
library.toggleProductCompare({ currentTarget: { dataset: { model: 'TC-2200B' } } })
assert.deepEqual(data.compareSelectedModels, ['KT-P21000'])
assert.equal(data.productComparison, null)
library.exitComparisonMode()
assert.equal(data.comparisonMode, false)
assert.deepEqual(data.compareSelectedModels, ['KT-P21000'])
library.enterComparisonMode()
library.onSearchConfirm({ detail: { value: 'KT-P21000' } })
assert.equal(data.products.find((product) => product.model === 'KT-P21000').compareSelected, true)
removeModel('KT-P21000')
assert.deepEqual(data.compareSelectedModels, [])
assert.equal(data.productComparison, null)
assert.equal(data.products.find((product) => product.model === 'KT-P21000').compareSelected, false)
assert.equal(data.comparisonMode, true)
const emptyAmplifierRoute = route
library.openComparison()
assert.equal(route, emptyAmplifierRoute)

selectAmplifiers(['TC-2350B', 'TC-D4350', 'TC-X2350B'])
comparisonPage = openComparisonPage()
assert.deepEqual(comparisonPage.data.models, ['TC-2350B', 'TC-D4350', 'TC-X2350B'])
assert.equal(comparisonPage.data.rows.filter((row) => row.key.endsWith('-group')).length, 2)
ampRows = new Map(comparisonPage.data.rows.map((row) => [row.key, row]))
assert.deepEqual(ampRows.get('stereoPower-8').values.map((value) => value.text), ['350 W', '350 W', '350 W'])
assert.equal(ampRows.get('stereoPower-8').different, false)
assert.equal(ampRows.get('bridgePower-group').different, false)
assert.equal(ampRows.get('系列').different, true)
comparisonPage.onDifferenceChange({ detail: { value: true } })
const visibleDifferentAmpRows = comparisonPage.data.rows.filter((row) => !comparisonPage.data.onlyDifferent || row.different)
assert(visibleDifferentAmpRows.some((row) => row.key === 'stereoPower-4'))
assert(!visibleDifferentAmpRows.some((row) => ['stereoPower-8', 'bridgePower-group', 'bridgePower-8', 'bridgePower-16'].includes(row.key)))

selectAmplifiers(['TC-2500', 'TC-4500'])
comparisonPage = openComparisonPage()
assert.equal(comparisonPage.data.hasDifferences, false)
comparisonPage.onDifferenceChange({ detail: { value: true } })
assert.equal(comparisonPage.data.hasDifferences, false)
assert.match(comparisonTemplate, /onlyDifferent && !hasDifferences.*现有参数没有差异/)

library.onTypeTap({ currentTarget: { dataset: { index: 1 } } })
function selectSpeakers(modelNames) {
  if (!data.comparisonMode) library.enterComparisonMode()
  for (const model of [...data.compareSelectedModels]) removeModel(model)
  for (const model of modelNames) {
    library.onSearchConfirm({ detail: { value: model } })
    assert.ok(data.products.some((product) => product.model === model), `音箱搜索未显示 ${model}`)
    tapModel(model)
  }
  return openComparisonPage()
}
function speakerRows(page) {
  return new Map(page.data.rows.map((row) => [row.key, row]))
}
function texts(row) {
  return row.values.map((value) => value.text)
}

for (const model of ['KS-153', 'KS-208A', 'TS-405HBS', 'TX-1508', 'TX-1510']) {
  comparisonPage = selectSpeakers([model, 'KA-2100H'])
  assert.deepEqual(comparisonPage.data.models, [model, 'KA-2100H'])
  const rows = speakerRows(comparisonPage)
  const highBand = ['KS-153', 'TX-1508', 'TX-1510'].includes(model) ? 'MHF' : 'HF'
  assert.equal(rows.get(`${highBand}-group`).groupHeader, true, model)
  assert.deepEqual(texts(rows.get(`${highBand}-impedance`)), [
    model === 'TS-405HBS' ? '4 Ω' : model === 'KS-208A' ? '8 Ω' : '16 Ω', '不适用',
  ], model)
  assert.equal(rows.get(`${highBand}-impedance`).different, true)
  assert.deepEqual(texts(rows.get('whole-minimumFrequency')), [
    ['KS-153', 'TS-405HBS', 'TX-1510'].includes(model) ? '45 Hz' : '55 Hz', '55 Hz',
  ], model)
  assert.deepEqual(texts(rows.get('whole-horizontalCoverageDeg')), [
    model === 'KS-153' || model === 'TS-405HBS' ? '90°' : model === 'TX-1508' ? '60°' : '110°', '110°',
  ], model)
  assert.equal(rows.has('whole-ratedPower') && rows.get('whole-ratedPower').values[0].text !== '不适用', false)
  comparisonPage.onDifferenceChange({ detail: { value: true } })
  assert.equal(data.productComparison.onlyDifferent, true)
  assert.equal(comparisonPage.data.hasDifferences, true)
  const visible = comparisonPage.data.rows.filter((row) => row.different)
  assert.ok(visible.some((row) => row.key === `${highBand}-group`))
  assert.ok(visible.some((row) => row.key === `${highBand}-impedance`))
  comparisonPage.onDifferenceChange({ detail: { value: false } })
}

comparisonPage = selectSpeakers(['KS-153', 'KS-208A', 'TS-405HBS'])
let speakerComparisonRows = speakerRows(comparisonPage)
assert.deepEqual(texts(speakerComparisonRows.get('LF-impedance')), ['8 Ω', '8 Ω', '8 Ω'])
assert.equal(speakerComparisonRows.get('LF-impedance').different, false)
assert.deepEqual(texts(speakerComparisonRows.get('MHF-impedance')), ['16 Ω', '不适用', '不适用'])
assert.deepEqual(texts(speakerComparisonRows.get('HF-impedance')), ['不适用', '8 Ω', '4 Ω'])
assert.deepEqual(texts(speakerComparisonRows.get('MHF-sensitivityDb')), ['104 dB', '不适用', '不适用'])
assert.deepEqual(texts(speakerComparisonRows.get('whole-maximumSplDb')), ['未提供', '138 dB SPL', '130 dB SPL'])
comparisonPage.onDifferenceChange({ detail: { value: true } })
const visibleSpeakerRows = comparisonPage.data.rows.filter((row) => row.different)
assert.ok(visibleSpeakerRows.some((row) => row.key === 'MHF-group'))
assert.ok(visibleSpeakerRows.some((row) => row.key === 'HF-group'))
assert.ok(!visibleSpeakerRows.some((row) => row.key === 'LF-impedance'))
comparisonPage = selectSpeakers(['TX-1508', 'TX-1510'])
speakerComparisonRows = speakerRows(comparisonPage)
assert.deepEqual(texts(speakerComparisonRows.get('MHF-ratedPower')), ['200 W', '600 W'])
assert.equal(speakerComparisonRows.has('HF-group'), false)
assert.equal(speakerComparisonRows.has('MHF-sensitivityDb'), false)
assert.equal(speakerComparisonRows.get('whole-verticalCoverageDeg').values[1].text, '随线阵尺寸和倾斜角度变化')
comparisonPage = selectSpeakers(['KS-153', 'KA-2100H', 'KS-208AS'])
speakerComparisonRows = speakerRows(comparisonPage)
assert.deepEqual(texts(speakerComparisonRows.get('LF-impedance')), ['8 Ω', '不适用', '不适用'])
assert.deepEqual(texts(speakerComparisonRows.get('whole-ratedPower')), ['不适用', '700 W', '700 W'])
assert.deepEqual(texts(speakerComparisonRows.get('whole-sensitivityDb')), ['不适用', '104 dB', '102 dB'])
comparisonPage = selectSpeakers(['KA-2100H', 'KS-208AS'])
assert.deepEqual(comparisonPage.data.rows.map(({ key, ...row }) => row),
  buildProductComparison('speaker', ['KA-2100H', 'KS-208AS']).rows)
assert.doesNotMatch(template, /产品参数以当前资料库复核结果为准|class="data-note"/)
assert.doesNotMatch(styles, /\.data-note\s*\{/)

const settings = loadPage('../pages/settings/settings')
const about = loadPage('../pages/settings/about')
settings.onShow()
about.onShow()
assert.equal(about.data.storageHealth, null)
assert.equal(settings.data.storageWarning, false)
for (const currentSize of [0, 79, 80, 100]) {
  wx.getStorageInfoSync = () => ({ currentSize, limitSize: 100 })
  settings.onShow()
  about.onShow()
  const health = about.data.storageHealth
  assert.equal(health.percent, currentSize)
  assert.equal(health.currentSize, currentSize)
  assert.equal(health.limitSize, 100)
  assert.equal(health.warning, currentSize >= 80)
  assert.equal(settings.data.storageWarning, currentSize >= 80)
}
wx.getStorageInfoSync = () => ({ currentSize: 1, limitSize: 0 })
settings.onShow()
about.onShow()
assert.equal(about.data.storageHealth, null)
assert.equal(settings.data.storageWarning, false)
wx.getStorageInfoSync = () => { throw new Error('unavailable') }
settings.onShow()
about.onShow()
assert.equal(about.data.storageHealth, null)
assert.equal(settings.data.storageWarning, false)
assert.ok(settings.data.toolGroups[0].rows.length)
console.log('Product comparison, detail failure and storage health passed.')
