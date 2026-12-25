'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRuntime, clone } = require('./dmx-ui-refactor-2026-10-18/controller-runtime.cjs')

const root = path.resolve(__dirname, '..')
const wxml = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxml'), 'utf8')
const floatingStart = wxml.indexOf('<view wx:if="{{floatingVisible && floatingGroup}}" class="floating-card')
const reportStart = wxml.indexOf('<view wx:if="{{resultReportPreviewVisible}}"', floatingStart)
const floatingEnd = wxml.lastIndexOf('</view>', reportStart)
assert(floatingStart >= 0 && floatingEnd > floatingStart, 'Current floating-card WXML block is missing')
const floatingMarkup = wxml.slice(floatingStart, floatingEnd)

assert.equal(wxml.match(/bindtap="openFloatingCard"/g)?.length, 1, 'The whole card should be a single open surface')
assert.match(wxml, /<view\b(?=[^>]*class="fixture-card(?: |"))(?=[^>]*data-index="\{\{groupIndex\}\}")[^>]*bindtap="openFloatingCard"/)
assert.match(floatingMarkup, /(?:bind|catch)tap="editFloatingGroup"/)
assert.match(floatingMarkup, /(?:bind|catch)tap="openFixtureChannelGuide"/)
assert(wxml.includes('bindchange="onPendingModeChange"'))
assert(wxml.includes('bindinput="onPendingQuantityInput"') && wxml.includes('bindblur="onPendingQuantityBlur"'))
assert(wxml.includes('class="floating-backdrop {{floatingClosing ? \'floating-backdrop-closing\' : \'\'}}" bindtap="closeFloatingCard"'),
  'Outside tap must reach the card close handler while exposing the close animation state')
const gestureBindings = [
  ['bindtouchstart="onFloatingTouchStart"', 'onFloatingTouchStart'],
  ['bindtouchmove="onFloatingTouchMove"', 'onFloatingTouchMove'],
  ['bindtouchend="onFloatingTouchEnd"', 'onFloatingTouchEnd'],
  ['bindtouchcancel="onFloatingTouchCancel"', 'onFloatingTouchCancel'],
]
const identity = floatingMarkup.match(/<view\b[^>]*class="floating-identity"[^>]*>/)?.[0]
assert(identity, 'The fixture identity provides a dedicated swipe area')
for (const [binding, method] of gestureBindings) {
  assert(identity.includes(binding), method + ' must be scoped to the fixture identity')
}
let identityDepth = 0
for (const [tag] of floatingMarkup.slice(floatingMarkup.indexOf(identity)).matchAll(/<\/?view\b[^>]*>|<scroll-view\b/g)) {
  assert(!tag.startsWith('<scroll-view'), 'The swipe area must end before the scroll content')
  if (tag.endsWith('/>')) continue
  identityDepth += tag.startsWith('</') ? -1 : 1
  if (!identityDepth) break
}
const outsideIdentity = floatingMarkup.replace(identity, '')
assert.doesNotMatch(outsideIdentity, /(?:bind|catch):?touch(?:start|move)=|="onFloatingTouch(?:End|Cancel)"/,
  'The card and scroll content must leave touch events to the native controls')
assert.doesNotMatch(floatingMarkup, /首地址/)
const bodyStart = floatingMarkup.indexOf('class="floating-body"')
assert.doesNotMatch(floatingMarkup, /floating-close|="closeFloatingCard"|×/, 'Only the backdrop may close the whole card by tap')
assert(bodyStart > 0, 'The two panes must share the floating body')
const header = floatingMarkup.slice(floatingMarkup.indexOf('class="floating-header"'), bodyStart)
const body = floatingMarkup.slice(bodyStart)
assert.match(floatingMarkup, /fixtureChannelGuideClosing \? 'guide-closing'/)
assert.match(body, /<view class="floating-address-pane"[^>]*>[\s\S]*?class="floating-chip-scroll"[\s\S]*?<view class="floating-guide-pane"[^>]*>[\s\S]*?class="fixture-channel-guide-scroll"/)
assert.doesNotMatch(body, /wx:if="\{\{!fixtureChannelGuide\}\}"/, 'Returning should reveal the existing address pane')
assert.equal(header.match(/="onUserCloseFixtureChannelGuide"/g)?.length, 1)
const back = header.match(/<view\b([^>]*bindtap="onUserCloseFixtureChannelGuide"[^>]*)>\s*<view class="floating-back-icon" aria-hidden="true"\/>\s*<\/view>/)
assert(back, 'The channel guide return control must display only its icon')
assert.match(back[1], /wx:if="\{\{fixtureChannelGuide\}\}"/)
assert.match(back[1], /aria-label="返回地址码"/)
assert.match(back[1], /role="button"/)
assert.match(body, /class="floating-guide-pane"[^>]*>\s*<block wx:if="\{\{fixtureChannelGuide\}\}">/, 'Only guide contents mount on demand')
const wxss = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxss'), 'utf8')
assert.match(wxss, /\.floating-address-pane,\.floating-guide-pane\s*\{[^}]*transition:transform (?:\.18s|180ms)/)
assert.match(wxss, /\.floating-guide-pane\s*\{[^}]*visibility:hidden;[^}]*pointer-events:none;[^}]*transform:translateX\(100%\)/)
assert.match(wxss, /\.floating-guide:not\(\.guide-closing\) \.floating-guide-pane\s*\{[^}]*visibility:visible;[^}]*pointer-events:(?:auto|inherit);[^}]*transform:translateX\(0\)/)
assert.match(wxss, /\.floating-guide:not\(\.guide-closing\) \.floating-address-pane\s*\{[^}]*visibility:hidden;[^}]*pointer-events:none;[^}]*transform:translateX\(-/)
assert.doesNotMatch(wxss, /\.floating-guide \.floating-content[^{]*\{[^}]*animation:backdrop-(?:in|out)/)
assert.match(wxss, /@media\s*\(prefers-reduced-motion: reduce\)[\s\S]*?\.floating-address-pane,\.floating-guide-pane[^{]*\{[^}]*transition:none/)
const scrollers = [...floatingMarkup.matchAll(/<scroll-view\b([^>]*)>([\s\S]*?)<\/scroll-view>/g)]
for (const [name, action] of [
  ['floating-chip-scroll', 'toggleFixtureCheck'],
  ['fixture-channel-guide-scroll', 'selectFixtureChannelGuideDetail'],
  ['fixture-channel-guide-detail', 'closeFixtureChannelGuideDetail'],
]) {
  const scroll = scrollers.find(([, attrs]) => attrs.includes('class="' + name + '"'))
  assert(scroll && /\bscroll-y\b/.test(scroll[1]) && !/\benhanced\b/.test(scroll[1]), name + ' needs ordinary vertical scrolling')
  assert(scroll[2].includes('="' + action + '"'), name + ' must contain its interactive control')
  if (name === 'floating-chip-scroll') {
    assert.match(scroll[2], /<view(?=[^>]*bindtap="toggleFixtureCheck")(?=[^>]*catchlongpress="stopPropagation")[^>]*>/)
  } else if (name === 'fixture-channel-guide-scroll') {
    assert.doesNotMatch(scroll[1], /\bscroll-(?:into-view|top)=/, 'Selecting a channel must preserve the list scroll position')
  } else {
    assert.match(scroll[1], /scroll-into-view="[^"]*fixtureChannelGuideDetail\.channel/)
  }
}

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

async function main() {
  const runtime = createRuntime()
  runtime.seed([
    { name: '200W平板柔光灯', fixtureSource: 'library', fixtureModel: 'TL-SK3101', channelCount: '2', libraryChannelCount: '2', fixtureCount: '3', targetUniverse: 'A' },
    { name: '200W成像灯', fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', libraryChannelCount: '2', fixtureCount: '2', targetUniverse: 'B' },
  ])
  try {
    const page = runtime.make('main')
    const layoutPage = runtime.make()
    const otherFixture = layoutPage._fixtures.find((item) => item.groupIndex === 1)
    assert(otherFixture, 'The unrelated second group fixture must exist')
    runtime.place(layoutPage, layoutPage._fixtures.indexOf(otherFixture))
    page.onShow()

    const initial = clone(runtime.workspace.readLightingWorkspace().scheme)
    const firstGroupId = initial.groupIds[0]
    const otherGroupId = initial.groupIds[1]
    const firstFixtureIds = clone(initial.fixtureIdsByGroup[firstGroupId])
    const otherFixtureIds = clone(initial.fixtureIdsByGroup[otherGroupId])
    const otherFixtureId = otherFixtureIds[0]
    const otherPlacement = clone(initial.layout.positionsById[otherFixtureId])
    assert(otherPlacement, 'The unrelated group fixture must have a persisted layout position')

    page.openFloatingCard(runtime.event({ index: 0 }))
    await wait(35)
    assert.equal(page.data.floatingVisible, true)
    assert.equal(page.data.floatingGroup._lightingGroupId, firstGroupId)
    assert.deepEqual(page.data.floatingGroup.channelModes, [2, 5], 'The card must expose the actual catalog modes')

    const writesBeforeModeChange = runtime.stats.writes
    page.editFloatingGroup()
    page.onPendingModeChange(runtime.event({}, { value: '1' }))
    assert.equal(page.data.pendingChange?.kind, 'edit')
    assert.equal(page.data.pendingChange?.valid, true)
    assert.equal(runtime.stats.writes, writesBeforeModeChange, 'Catalog preview must wait for confirmation before persisting')
    page.confirmPendingChange()

    await wait(260)
    let snapshot = runtime.workspace.readLightingWorkspace().scheme
    assert.equal(snapshot.preferences.groups[0].channelCount, '5', 'Confirmed catalog mode must be persisted')
    assert.deepEqual(snapshot.fixtureIdsByGroup[firstGroupId], firstFixtureIds)
    assert.equal(snapshot.preferences.groups[1].fixtureModel, 'TL-SL323')
    assert.equal(snapshot.preferences.groups[1].fixtureCount, '2')
    assert.equal(snapshot.preferences.groups[1].targetUniverse, 'B')
    assert.deepEqual(snapshot.fixtureIdsByGroup[otherGroupId], otherFixtureIds)
    assert.deepEqual(snapshot.layout.positionsById[otherFixtureId], otherPlacement, 'Editing the first group changed an unrelated fixture placement')

    assert.equal(page.data.floatingGroup.channelCount, '5')
    page.editFloatingGroup()
    for (const value of ['', '0', '201', '1.5']) {
      const label = JSON.stringify(value)
      const before = clone(runtime.workspace.readLightingWorkspace().scheme)
      const writesBeforeInvalid = runtime.stats.writes
      page.onPendingQuantityInput(runtime.event({}, { value }))
      page.onPendingQuantityBlur()
      assert.equal(page.data.pendingChange.valid, false)
      assert.equal(runtime.stats.writes, writesBeforeInvalid, 'Invalid quantity ' + label + ' must not write storage')
      assert.deepEqual(runtime.workspace.readLightingWorkspace().scheme, before, 'Invalid quantity ' + label + ' changed persisted groups')
      assert.equal(page.data.groups[0].fixtureCount, '3', 'Invalid quantity ' + label + ' must restore the saved count')
      assert.deepEqual(page._scheme.fixtureIdsByGroup[firstGroupId], firstFixtureIds)
      assert.deepEqual(page._scheme.fixtureIdsByGroup[otherGroupId], otherFixtureIds)
    }

    const writesBeforeValidQuantity = runtime.stats.writes
    page.onPendingQuantityInput(runtime.event({}, { value: '5' }))
    page.onPendingQuantityBlur()
    assert.equal(page.data.pendingChange?.kind, 'edit')
    assert.equal(page.data.pendingChange?.valid, true)
    assert.equal(runtime.stats.writes, writesBeforeValidQuantity, 'Quantity impact preview must not persist before confirmation')
    page.confirmPendingChange()

    snapshot = runtime.workspace.readLightingWorkspace().scheme
    assert.equal(snapshot.preferences.groups[0].fixtureCount, '5', 'Confirmed quantity must be persisted')
    assert.equal(snapshot.preferences.groups[0].channelCount, '5')
    assert.equal(snapshot.preferences.groups[1].fixtureModel, 'TL-SL323')
    assert.equal(snapshot.preferences.groups[1].fixtureCount, '2')
    assert.deepEqual(snapshot.fixtureIdsByGroup[firstGroupId].slice(0, 3), firstFixtureIds)
    assert.deepEqual(snapshot.fixtureIdsByGroup[otherGroupId], otherFixtureIds)
    assert.deepEqual(snapshot.layout.positionsById[otherFixtureId], otherPlacement, 'Quantity editing changed an unrelated fixture placement')

    await wait(260)
    assert.equal(page.data.floatingGroup.fixtureChips.length, 5)
    assert.equal(page.data.floatingVisible, true)
    page.closeFloatingCard()
    await wait(260)
    assert.equal(page.data.floatingVisible, false, 'The outside-tap handler must dismiss the floating card')
    assert.equal(page.data.floatingGroup, null)

    page.openFloatingCard(runtime.event({ index: 0 }))
    await wait(35)
    const start = { clientX: 80, clientY: 100 }
    page.onFloatingTouchStart({ touches: [start], changedTouches: [start] })
    page.onFloatingTouchMove({ touches: [{ clientX: 180, clientY: 103 }], changedTouches: [{ clientX: 180, clientY: 103 }] })
    assert.equal(page.data.floatingSwipeDragging, true)
    assert.equal(page.data.floatingSwipeOffset, 100)
    page.onFloatingTouchEnd({ touches: [], changedTouches: [{ clientX: 180, clientY: 103 }] })
    await wait(260)
    assert.equal(page.data.floatingVisible, false, 'A right swipe must dismiss the floating card')

    page.openFloatingCard(runtime.event({ index: 0 }))
    await wait(35)
    page.onFloatingTouchStart({ touches: [start], changedTouches: [start] })
    page.onHide()
    const patchesAfterHide = page._qaPatches.length
    const writesAfterHide = runtime.stats.writes
    page.onFloatingTouchCancel()
    assert.equal(page._qaPatches.length, patchesAfterHide, 'A late gesture callback must not update a hidden page')
    assert.equal(runtime.stats.writes, writesAfterHide, 'A late gesture callback must not write from a hidden page')

    page.onShow()
    page.openFloatingCard(runtime.event({ index: 0 }))
    await wait(35)
    page.onFloatingTouchStart({ touches: [start], changedTouches: [start] })
    page.onUnload()
    const patchesAfterUnload = page._qaPatches.length
    const writesAfterUnload = runtime.stats.writes
    page.onFloatingTouchCancel()
    assert.equal(page._qaPatches.length, patchesAfterUnload, 'A late gesture callback must not update an unloaded page')
    assert.equal(runtime.stats.writes, writesAfterUnload, 'A late gesture callback must not write from an unloaded page')

    console.log('DMX floating-card contract passed: catalog mode, invalid/valid quantity, persisted unrelated state, outside tap, right swipe, lifecycle')
  } finally {
    runtime.dispose()
  }
}

main().catch((error) => {
  console.error(error.stack || error)
  process.exitCode = 1
})
