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
const select = (model) => library.toggleProductCompare({ currentTarget: { dataset: { model } } })
const toggle = (value) => library.onDifferenceChange({ detail: { value } })
const models = ['TS-603B', 'TS-603W', 'TS-603C']
for (const model of models) assert.ok(data.products.some((product) => product.model === model))
select(models[0])
assert.equal(data.productComparison, null)
select(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
toggle(true)
assert.equal(data.productComparison.hasDifferences, false)
select(models[2])
assert.equal(data.productComparison.onlyDifferent, true)
assert.equal(data.productComparison.hasDifferences, true)
const rows = buildProductComparison('speaker', models).rows
assert.deepEqual(data.productComparison.rows, rows)
assert.ok(rows.some((row) => row.different && row.values.some((value) => value.text === '未提供')))
assert.ok(rows.some((row) => !row.different))
toggle(false)
assert.equal(data.productComparison.onlyDifferent, false)
assert.deepEqual(data.productComparison.rows, rows)
toggle(true)
const before = JSON.stringify(data)
library.openProduct({ currentTarget: { dataset: { model: models[2] } } })
route.fail()
assert.match(toasts.at(-1), /重试/)
assert.equal(JSON.stringify(data), before)
assert.match(route.url, /type=speaker&model=TS-603C/)
select(models[1])
assert.equal(data.productComparison.onlyDifferent, true)
select(models[2])
assert.equal(data.productComparison, null)
select(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
toggle(true)
library.onCategoryTap({ currentTarget: { dataset: { index: 1 } } })
assert.equal(data.productComparison.onlyDifferent, false)
toggle(true)
library.clearProductComparison()
assert.equal(data.productComparison, null)
select(models[0])
select(models[1])
assert.equal(data.productComparison.onlyDifferent, false)
toggle(true)
library.onTypeTap({ currentTarget: { dataset: { index: 0 } } })
assert.equal(data.productComparison, null)
const template = fs.readFileSync(require.resolve('../pages/products/library.wxml'), 'utf8')
assert.match(template, /!productComparison.onlyDifferent \|\| row.different/)
assert.match(template, /!productComparison.hasDifferences.*现有参数没有差异/)
assert.match(template, /wx:if="{{item.spriteSrc}}" class="product-mark fixture-mark"><image src="{{item.spriteSrc}}" style="transform:translateX\({{item.spriteOffset}}\)"/)
assert.match(template, /wx:else class="product-mark".*'LGT'/)
assert(data.products.every(item => !item.spriteSrc))
library.onTypeTap({ currentTarget: { dataset: { index: 3 } } })
const { stageLightingProducts } = require('../data/stage-lighting')
const { getFixtureVisual } = require('../pages/common/fixture-visual')
for (let i = 0; i < stageLightingProducts.length && data.hasMoreProducts; i++) library.loadMoreProducts()
const byModel = new Map(data.products.map(item => [item.model, item]))
assert.equal(byModel.size, 149)
assert.equal(data.products.filter(item => item.spriteSrc).length, 123)
for (const product of stageLightingProducts) {
  const { spriteSrc, spriteOffset } = byModel.get(product.model)
  if (product.type === 'lightingFixture') assert.deepEqual({ spriteSrc, spriteOffset }, getFixtureVisual(product), product.model)
  else assert.equal(spriteSrc, undefined, product.model)
}

const settings = loadPage('../pages/settings/settings')
settings.onShow()
assert.equal(settings.data.storageHealth, null)
for (const currentSize of [0, 79, 80, 100]) {
  wx.getStorageInfoSync = () => ({ currentSize, limitSize: 100 })
  settings.onShow()
  const health = settings.data.storageHealth
  assert.equal(health.percent, currentSize)
  assert.equal(health.currentSize, currentSize)
  assert.equal(health.limitSize, 100)
  assert.equal(health.warning, currentSize >= 80)
}
wx.getStorageInfoSync = () => ({ currentSize: 1, limitSize: 0 })
settings.onShow()
assert.equal(settings.data.storageHealth, null)
wx.getStorageInfoSync = () => { throw new Error('unavailable') }
settings.onShow()
assert.equal(settings.data.storageHealth, null)
assert.ok(settings.data.toolRows.length)
console.log('Product comparison, detail failure and storage health passed.')
