'use strict'

const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { mock } = require('node:test')
const { createDelayedEnvironment, clone } = require('./p2-safety-remediation/minimal/delayed-environment.cjs')
const { getBasisTools, getBasisTool } = require('../utils/tool-registry')

const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })
const source = file => readFileSync(require.resolve('../' + file), 'utf8')
const tools = getBasisTools()
assert.equal(tools.length, 6)
mock.timers.enable({ apis: ['setTimeout'] })
try {
  for (const { id } of tools) {
    const env = createDelayedEnvironment()
    const { flushNextTicks: flush, wx } = env
    const tool = getBasisTool(id)
    const route = tool.path.slice(1)
    const template = source(route + '.wxml')
    assert.doesNotMatch(template, /计算依据|openBasis|tool-basis-|basis-detail-link|\/pages\/basis\//, id)
    assert.doesNotMatch(source(route + '.js'), /openBasis|_toolLinkPending|basisPath|\/pages\/basis\//, id)
    assert.equal((template.match(/<button [^>]*class="(?:camera-)?action-button"/g) || []).length, 4)
    if (id === 'limiter') assert(template.includes(`aria-label="{{currentFavorite ? '取消收藏当前配置' : '收藏当前配置'}}" aria-pressed="{{currentFavorite}}"`))
    const page = env.loadPage(route + '.js')
    page.route = route
    const article = env.loadPage('pages/basis/detail.js')
    article.route = 'pages/basis/detail'
    const stack = [page]
    global.getCurrentPages = () => stack
    const calls = []
    wx.navigateTo = wx.navigateBack = options => calls.push(options)
    page.onLoad({})
    flush()
    page.onShow()
    flush()
    if (id === 'cable') page.onInput(event({ field: 'constantPowerText' }, '123'))
    if (id === 'ledScreen') page.onFieldInput(event({ field: 'wallWidthText' }, '8.5'))
    if (id === 'camera') page.onFieldInput(event({ field: 'groundWidthText' }, '3.2'))
    if (id === 'spl') {
      page.onDistanceInput(event({}, '7'))
      page.flushDistanceCalculation()
      page.setData({ notesExpanded: true })
    }
    if (id === 'gainStructure' || id === 'limiter') page.onGroupTap(event({ group: page.data.groupTabs[1].key }))
    flush()
    const before = clone(page.getEditorPreferences())
    const activeGroup = page.data.activeGroup
    // Simulate a tool below the article to cover the navigateBack branch.
    page.onHide()
    stack.push(article)
    article.onLoad({ tool: id })
    article.onShow()
    flush()
    assert.equal(article.data.basisTool.id, id)
    article.openTool()
    article.openTool()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].delta, 1)
    calls[0].fail()
    assert.match(env.effects.toasts.at(-1).title, /工具.*重试/)
    article.openTool()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].delta, 1)
    stack.pop()
    page.onShow()
    flush()
    assert.deepEqual(clone(page.getEditorPreferences()), before, id)
    assert.equal(page.data.activeGroup, activeGroup)
    if (id === 'spl') {
      assert.equal(page.data.notesExpanded, false)
      assert.equal(page.data.distanceText, '7')
    }
    stack.splice(0, 1, article)
    calls.length = 0
    article.onShow()
    article.openTool()
    article.openTool()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, tool.path)
    calls[0].fail()
    assert.match(env.effects.toasts.at(-1).title, /工具.*重试/)
    article.openTool()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].url, tool.path)
    article.onHide()
    const draft = env.loadPage(route + '.js')
    draft.route = route
    stack.push(draft)
    draft.onLoad({})
    flush()
    draft.onShow()
    flush()
    if (id === 'spl') {
      draft.onDistanceInput(event({}, '11.5'))
      draft.flushDistanceCalculation()
      draft.setData({ notesExpanded: true })
    }
    if (id === 'cable') draft.onInput(event({ field: 'constantPowerText' }, '456'))
    if (id === 'ledScreen') draft.onFieldInput(event({ field: 'wallWidthText' }, '9.5'))
    if (id === 'camera') draft.onFieldInput(event({ field: 'groundWidthText' }, '4.8'))
    if (id === 'gainStructure' || id === 'limiter') draft.onGroupTap(event({ group: draft.data.groupTabs[1].key }))
    flush()
    const unsaved = clone(draft.getEditorPreferences())
    const group = draft.data.activeGroup
    for (let visit = 0; visit < 2; visit++) {
      calls.length = 0
      draft.onHide()
      const reference = env.loadPage('pages/basis/detail.js')
      reference.route = 'pages/basis/detail'
      stack.push(reference)
      reference.onLoad({ tool: id })
      reference.onShow()
      flush()
      reference.openTool()
      assert.equal(calls.length, 1)
      assert.equal(calls.at(-1).delta, 1)
      stack.pop().onUnload?.()
      assert.deepEqual(stack, [article, draft])
      draft.onShow()
      flush()
      assert.deepEqual(clone(draft.getEditorPreferences()), unsaved, id)
      assert.equal(draft.data.activeGroup, group)
      if (id === 'spl') assert.equal(draft.data.distanceText, '11.5')
    }
    draft.onUnload()
    stack.splice(0, 2, page)
    flush()
    if (['limiter', 'gainStructure', 'spl'].includes(id)) {
      for (const type of id === 'limiter' ? ['amplifier', 'speaker'] : [id === 'spl' ? 'speaker' : 'amplifier']) {
        const keyword = type === 'speaker' ? 'AK-6566D' : 'AK-2C2000'
        if (id === 'limiter') page.openEquipmentSelector(event({ type }))
        else if (id === 'spl') page.openSpeakerSelector()
        else page.openAmplifierSelector()
        flush()
        page.onSelectorInput(event({}, keyword))
        flush()
        const { selectorItems, selectorKeyword, selectorCategoryIndex } = page.data
        const model = selectorItems[0].model
        const showProduct = () => {
          const method = { limiter: 'openEquipmentDetail', gainStructure: 'openAmplifierDetail', spl: 'openSpeakerDetail' }[id]
          page[method](event({ model }))
          flush()
          if (page.data.pageContainerSupported) page.onPageContainerAfterLeave()
          mock.timers.tick(300)
          flush()
          assert(!page.data.selectorVisible)
          assert.equal(calls.at(-1).url, `/pages/products/detail?type=${type}&model=${encodeURIComponent(model)}`)
        }
        showProduct()
        calls.at(-1).fail()
        flush()
        assert.match(env.effects.toasts.at(-1).title, /资料.*重试/)
        assert(page.data.selectorVisible)
        assert.deepEqual(page.data.selectorItems, selectorItems)
        assert.equal(page.data.selectorKeyword, selectorKeyword)
        assert.equal(page.data.selectorCategoryIndex, selectorCategoryIndex)
        assert.deepEqual(clone(page.getEditorPreferences()), before)
        showProduct()
      }
    }
    page.onUnload()
    flush()
  }
  const env = createDelayedEnvironment()
  const index = env.loadPage('pages/index/index.js')
  assert(source('pages/index/index.wxml').includes('url="{{tool.path}}" bindfail="onBasisOpenFail"'))
  assert(source('pages/basis/detail.wxml').includes('bindtap="openTool"'))
  index.refreshBasisTools()
  index.onBasisOpenFail()
  assert.match(env.effects.toasts.at(-1).title, /依据.*重试/)
  assert.deepEqual(index.data.basisTools, tools)
  console.log('PASS six tools without basis links, article navigation, input retention, retries, four controls, product selector restoration')
} finally {
  mock.timers.reset()
}
