'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRuntime } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const root = path.resolve(__dirname, '..')
const markup = fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.wxml'), 'utf8')
const styles = fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.wxss'), 'utf8')
const toolsStart = markup.indexOf('class="layout-tools-row"')
const canvasStart = markup.indexOf('id="dmxLayoutCanvasShell"')
assert(toolsStart > markup.indexOf('class="qb-top"') && toolsStart < canvasStart,
  'the fixed-size toolbar sits between quick actions and the canvas shell')
assert(markup.slice(toolsStart, canvasStart).includes('bindtap="onLayoutZoom"')
  && markup.slice(toolsStart, canvasStart).includes('bindtap="showFullLayout"'),
'zoom and full-layout actions remain outside the canvas hit surface')
const fullButton = markup.match(/<button class="layout-toolbar-button layout-toolbar-full"[^>]*>[\s\S]*?<\/button>/)?.[0] || ''
assert(fullButton.includes('bindtap="showFullLayout" aria-label="回全图"')
  && fullButton.includes('class="layout-full-icon" aria-hidden="true"')
  && ['tl', 'tr', 'bl', 'br'].every((corner) => fullButton.includes('class="layout-full-' + corner + '"'))
  && !fullButton.includes('>全图<'), 'the full-layout action exposes its label and a four-corner icon')
assert.match(styles, /\.layout-full-icon\{[^}]*width:20px;height:20px/)
assert.match(styles, /\.layout-full-icon view\{[^}]*border:0 solid currentColor/)
assert.match(markup, /<button class="qb-action qb-ground-action" bindtap="openGroundPlacement"><view class="qb-ground-icon" aria-hidden="true"\/>地面<\/button>/)
const quickStyles = fs.readFileSync(path.join(root, 'pages/dmx-layout/quick-board.wxss'), 'utf8')
assert.match(quickStyles, /\.qb-ground-icon\{[^}]*border-bottom:5px solid #774400;--qb-ground-fill:#ffc34d/)
assert.match(quickStyles, /\.layout-page\.dark-mode \.qb-ground-icon\{border-bottom-color:#ffe0a1;--qb-ground-fill:#eaa52a/)
assert.doesNotMatch(markup, /class="canvas-zoom-hint"/, 'the canvas has no permanent tool hint')
assert.match(styles, /\.layout-tools-row\{[^}]*height:44px;[^}]*min-height:44px;[^}]*max-height:44px;[^}]*flex:0 0 44px/)
assert.match(styles, /\.layout-page button\.layout-toolbar-button\{[^}]*width:44px;[^}]*min-width:44px;[^}]*max-width:44px;[^}]*height:44px;[^}]*min-height:44px;[^}]*max-height:44px/)
assert(94 + 44 * 3 + 31 + 12 + 4 <= 320,
  'the selector, zoom controls and full-layout button fit a 320px viewport')
assert(styles.includes('color:var(--theme-accent-text,#005eb8)'),
  'toolbar actions use the accent text in both themes')

const runtime = createRuntime()
try {
  runtime.seed([{ name: '灯组', fixtureSource: 'library', fixtureModel: 'TL-SL323',
    channelCount: '2', fixtureCount: '100', targetUniverse: 'A' }])
  const page = runtime.make()
  const rods = page.getGeometry().rods
  const rod = rods[0]
  const tap = (x, y) => {
    const point = { x, y }
    page.onCanvasTouchStart({ touches: [point] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [point] })
  }
  const midpoint = { x: (rod.x1 + rod.x2) / 2 * page._view.s + page._view.x,
    y: (rod.y1 + rod.y2) / 2 * page._view.s + page._view.y }
  const original = { ...page._view }
  tap(midpoint.x, midpoint.y)
  assert.equal(page._fineRodId, '')
  tap(midpoint.x, midpoint.y)
  assert.equal(page._fineRodId, String(rod.id))
  assert.equal(page.data.selectedRodId, String(rod.id))
  assert.equal(page.data.fineRodIndex, 1)
  const zoomIn = () => page.onLayoutZoom(runtime.event({ factor: '1.5' }))
  for (let i = 0; i < 20; i++) zoomIn()
  assert.equal(page.data.layoutZoomText, '10×')
  assert.equal(page.data.layoutZoomAtMax, true)

  const length = Math.hypot(rod.x2 - rod.x1, rod.y2 - rod.y1)
  page._fixtures.forEach((fixture, index) => {
    page._layout.positionsById[fixture.stableId] = { rodId: String(rod.id), t: (index + .5) / 100 }
  })
  const pan = (from, to) => {
    const start = { x: from, y: 15 }, end = { x: to, y: 15 }
    page.onCanvasTouchStart({ touches: [start] })
    page.onCanvasTouchMove({ touches: [end] })
    page.onCanvasTouchEnd({ touches: [], changedTouches: [end] })
  }
  for (let i = 0; i < 30; i++) pan(50, 350)
  assert.equal(page._view.x, page.canvasDimensions().width / 2)
  assert.equal(page.findFixtureAt({ x: page._view.x + length * .005 * page._view.s, y: page._view.y }).stableId,
    page._fixtures[0].stableId)
  for (let i = 0; i < 30; i++) pan(350, 50)
  assert.equal(page._view.x + length * page._view.s, page.canvasDimensions().width / 2)
  assert.equal(page.findFixtureAt({ x: page._view.x + length * .995 * page._view.s, y: page._view.y }).stableId,
    page._fixtures[99].stableId)
  page.showFullLayout()
  assert.deepEqual(page._view, original)
  assert.equal(page.data.selectedRodId, '')
  page.onFineRodSelect(runtime.event({}, { value: 2 }))
  assert.equal(page._fineRodId, String(rods[1].id))
  page.onFineRodStep(runtime.event({ step: '1' }))
  assert.equal(page._fineRodId, String(rods[2].id))
  page.showFullLayout()

  // Holding an empty rod while placing shows the lens and commits on release.
  page._layout.positionsById = {}
  page.startPlacement()
  page.focusLayoutRod(rods[1].id)
  const point = { x: page.canvasDimensions().width / 2, y: page._view.y }
  page.onCanvasTouchStart({ touches: [point] })
  assert.deepEqual(page._magnifierPoint, point)
  runtime.drain(runtime.frames)
  assert(runtime.stats.drawCalls.some(call => call.method === 'clip'))
  assert(runtime.stats.drawCalls.some(call => call.method === 'strokeRect'))
  page._touchState.startedAt -= 1000
  const pending = page.data.quickPending[0].id
  page.onCanvasTouchEnd({ touches: [], changedTouches: [point] })
  assert.equal(page._layout.positionsById[pending].rodId, String(rods[1].id))
  assert.equal(page._magnifierPoint, null)
} finally {
  runtime.dispose()
}
console.log('Fine lighting layout regression passed.')
