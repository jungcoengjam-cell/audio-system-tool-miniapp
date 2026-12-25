'use strict'

const assert = require('node:assert/strict')
const { createRuntime, clone, stageLightingProductIndex } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

function reset(runtime, count = 5) {
  const product = stageLightingProductIndex.get('TL-SL323')
  runtime.seed([{
    name: product.name, fixtureSource: 'library', fixtureModel: product.model,
    channelCount: '2', libraryChannelCount: '2', fixtureCount: String(count), targetUniverse: 'A',
  }])
}

function openQuickView(page, targetId) {
  page.setData({ quickPanel: 'overview', quickPanelClosing: false, quickView: { targetId }, placementVisible: false })
}

function choose(runtime, page, title) {
  page.onQuickOrganize()
  const menu = runtime.modals.shift()
  assert(!menu.itemList.includes('调整灯位'), 'Organize must not offer adjustment')
  assert(menu && menu.itemList.includes(title), 'Missing menu action ' + title)
  menu.success({ tapIndex: menu.itemList.indexOf(title) })
}

const runtime = createRuntime()
try {
  reset(runtime)
  const page = runtime.make('portrait')
  const ids = page._fixtures.map(f => String(f.stableId))
  const [rod, secondRod] = page._layout.internalRods.map(r => String(r.id))
  const original = clone(page._layout)
  original.positionsById = {
    [ids[0]]: { rodId: rod, t: .78 },
    [ids[1]]: { rodId: rod, t: .18 },
    [ids[2]]: { rodId: rod, t: .47 },
    [ids[3]]: { rodId: secondRod, t: .4 },
    [ids[4]]: { kind: 'ground', x: .3, y: .6 },
  }
  page._layout = clone(original)
  assert(page.saveLayoutOnly(original))
  page.setData({ quickPanel: 'tour', quickPanelClosing: false, quickView: { current: { id: ids[0] } } })
  page.toggleSelectedFixtureMark(ids[0])
  const checked = clone(page._scheme.checksById)

  openQuickView(page, rod)
  choose(runtime, page, '当前灯杆均匀排列')
  assert.equal(runtime.modals[0].title, '均匀排列当前灯杆')
  runtime.answer(true)
  const uniform = clone(page._layout.positionsById)
  const orderedIds = Object.entries(original.positionsById)
    .filter(([, position]) => String(position.rodId || '') === rod)
    .sort((a, b) => a[1].t - b[1].t).map(([id]) => id)
  assert.deepEqual(orderedIds.slice().sort((a, b) => uniform[a].t - uniform[b].t), orderedIds,
    'uniform arrangement preserves the physical order')
  const arranged = orderedIds.map(id => uniform[id].t)
  assert(Math.abs(arranged[1] - arranged[0] - (arranged[2] - arranged[1])) < 1e-10)
  assert.deepEqual(uniform[ids[3]], original.positionsById[ids[3]], 'other rod remains unchanged')
  assert.deepEqual(page._scheme.checksById, checked, 'verification state remains unchanged')
  assert.equal(page.data.quickPanel, '')
  page.undoLayoutArrangement()
  assert.deepEqual(page._layout.positionsById, original.positionsById)

  openQuickView(page, rod)
  choose(runtime, page, '按地址排序当前灯杆')
  assert.equal(runtime.modals[0].title, '按地址排序当前灯杆')
  runtime.answer(true)
  assert.equal(page.data.quickPanel, '')
  assert(page.data.layoutUndoVisible)
  page.undoLayoutArrangement()
  assert.deepEqual(page._layout.positionsById, original.positionsById)
  assert.deepEqual(page._scheme.checksById, checked)

  openQuickView(page, rod)
  choose(runtime, page, '清空当前灯杆')
  assert.match(runtime.modals[0].content, /3 台/)
  runtime.answer(true)
  assert.deepEqual(Object.keys(page._layout.positionsById).sort(), [ids[3], ids[4]].sort())
  assert.equal(page.data.quickCanRestore, true)
  assert.equal(page.data.quickPanel, '')
  assert(page.undoQuick())
  assert.deepEqual(page._layout.positionsById, original.positionsById)
  assert.deepEqual(page._scheme.checksById, checked)

  openQuickView(page, rod)
  choose(runtime, page, '清空全图')
  assert.match(runtime.modals[0].content, /5 台/)
  runtime.answer(false)
  assert.deepEqual(page._layout.positionsById, original.positionsById, 'cancel preserves all positions')
  choose(runtime, page, '清空全图')
  runtime.answer(true)
  assert.deepEqual(page._layout.positionsById, {})
  assert(page.undoQuick())
  assert.deepEqual(page._layout.positionsById, original.positionsById, 'bulk restore returns rod and ground positions')

  openQuickView(page, rod)
  page.onQuickOrganize()
  const staleMenu = runtime.modals.shift()
  page.setData({ quickView: { targetId: rod } })
  staleMenu.success({ tapIndex: staleMenu.itemList.indexOf('清空当前灯杆') })
  assert.equal(runtime.modals.length, 0, 'a changed quick view invalidates the old organize menu')

  openQuickView(page, rod)
  choose(runtime, page, '按地址排序当前灯杆')
  const staleConfirm = runtime.modals.shift()
  page.closeQuickPanel(true)
  openQuickView(page, rod)
  staleConfirm.success({ confirm: true })
  assert.deepEqual(page._layout.positionsById, original.positionsById, 'a reopened same-rod panel invalidates an old confirmation')

  openQuickView(page, rod)
  page.onQuickOrganize()
  const actions = runtime.modals.shift().itemList
  assert(!actions.includes('调整灯位'))
  assert(actions.includes('按地址排序当前灯杆') && actions.includes('清空当前灯杆'))
  assert.equal(page.data.placementVisible, false)

  const groundPage = runtime.make('portrait')
  groundPage.openGroundPlacement()
  assert.equal(groundPage.data.placementVisible, true, 'top-level ground entry opens original management')
  assert.equal(groundPage._activeRodId, '')

  const event = { currentTarget: { dataset: { fixtureId: ids[0] } }, detail: { scrollLeft: 24 } }
  let previewTap, previewScroll
  page.data.placementVisible = false
  page.data.quickPanel = 'overview'
  page.onQuickPreviewTap = value => { previewTap = value }
  page.onQuickPreviewScroll = value => { previewScroll = value }
  page.onPreviewFixtureTap(event)
  page.onPreviewScroll(event)
  assert.equal(previewTap, event, 'quick panel preview taps use the shared quick handler')
  assert.equal(previewScroll, event, 'quick panel preview scrolling uses the shared quick handler')
  console.log('PASS quick manage overview actions')
} finally {
  runtime.dispose()
}
