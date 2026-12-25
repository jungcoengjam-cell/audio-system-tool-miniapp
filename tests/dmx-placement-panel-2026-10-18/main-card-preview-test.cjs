const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRuntime, stageLightingProductIndex } = require('../dmx-ui-refactor-2026-10-18/controller-runtime.cjs')
const { computeFloatingCardFrame } = require('../../pages/dmx-address/viewport')

function seed(runtime, quantity) {
  const product = stageLightingProductIndex.get('TL-SL323')
  runtime.seed([{
    name: product.name,
    fixtureSource: 'library',
    fixtureModel: product.model,
    channelCount: '2',
    libraryChannelCount: '2',
    fixtureCount: String(quantity),
    targetUniverse: 'A',
  }])
}

function inspectPreview(group) {
  assert.equal(group.numberText, '01')
  assert.deepEqual(group.rangeLines, ['A001–A400'])
  assert.equal(group.fixtureChips.length, 200)
  assert.equal(new Set(group.fixtureChips.map(chip => chip.stableId)).size, 200)
  assert.equal(group.fixtureChips.at(-1).addressText, 'A399')
  assert(!('cardFixtureChips' in group), 'The collapsed grid must not duplicate fixture chips')
}

const root = path.resolve(__dirname, '../..')
const wxml = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxml'), 'utf8')
const wxss = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxss'), 'utf8')
const cases = [
  ['floating cards open once with enough rows and load all remaining chips on demand', async () => {
    const runtime = createRuntime()
    seed(runtime, 200)
    try {
      const page = runtime.make('main')
      inspectPreview(page.data.groupCards[0])

      page.onResize({ size: { windowWidth: 320, windowHeight: 568, statusBarHeight: 24 } })
      inspectPreview(page.data.groupCards[0])

      page.onResize({ size: { windowWidth: 430, windowHeight: 844, statusBarHeight: 24 } })
      inspectPreview(page.data.groupCards[0])
      const start = page._qaPatches.length
      page.openFloatingCard(runtime.event({ index: 0 }))
      const opening = page._qaPatches.slice(start).filter(patch => patch.floatingVisible === true)
      assert.equal(opening.length, 1, 'Opening commits the card and its initial chips together')
      const frame = computeFloatingCardFrame(page.data.floatingGroup, page.data, page.data.overlaySafeTop, page.data.overlaySafeBottom)
      const initialLimit = (Math.ceil(frame.cardHeight / 70) + 2) * 4
      assert.equal(page.data.floatingChipLimit, initialLimit)
      assert(initialLimit < 200 && initialLimit / 4 > frame.cardHeight / 70, 'Initial chips cover the viewport with spare rows')
      assert.equal(page.data.floatingGroup.fixtureChips.length, 200, 'The full fixture data remains available')
      const beforeExpand = page._qaPatches.length
      page.showAllFloatingChips()
      assert.equal(page.data.floatingChipLimit, 200)
      assert.equal(page._qaPatches.length, beforeExpand + 1, 'Remaining chips load in one update')
      page.showAllFloatingChips()
      assert.equal(page._qaPatches.length, beforeExpand + 1, 'Repeated scroll events do not submit again')
      page.closeFloatingCard()
      await new Promise(resolve => setTimeout(resolve, 260))
      assert.equal(page.data.floatingGroup, null)
      page.openFloatingCard(runtime.event({ index: 0 }))
      assert.equal(page.data.floatingChipLimit, initialLimit, 'Reopening starts with the viewport-sized batch')
    } finally { runtime.dispose() }
  }],
  ['changing the start address preserves the model guide and separates each universe', async () => {
    const runtime = createRuntime()
    seed(runtime, 4)
    try {
      const page = runtime.make('main')
      const event = runtime.event
      page.openFloatingCard(event({ index: 0 }))
      page.openFixtureChannelGuide()
      const initialGuide = page.data.fixtureChannelGuide
      assert.equal(initialGuide.model, 'TL-SL323')
      assert.equal(initialGuide.singleRangeRow, true)
      for (const channelIndex of [0, 1]) {
        page.selectFixtureChannelGuideDetail(event({ channelIndex }))
        assert.equal(page.data.fixtureChannelGuideDetail.ranges.length, channelIndex + 1)
        assert.equal(page.data.fixtureChannelGuide.singleRangeRow, true)
      }
      page.closeFloatingCard()
      await new Promise(resolve => setTimeout(resolve, 260))
      const before = runtime.stats.writes
      page.openAllocationSettings()
      assert.equal(page.data.pendingChange.isSetup, true)
      page.onPendingAllocationModeChange(event({}, { value: '1' }))
      page.onPendingStartAddressInput(event({}, { value: '509' }))
      assert.equal(page.data.pendingChange.valid, true)
      assert.equal(runtime.stats.writes, before)
      assert.deepEqual(page.data.groupCards[0].rangeLines, ['A001–A008'])
      page.confirmPendingChange()
      await new Promise(resolve => setTimeout(resolve, 200))
      assert.equal(page.data.allocationMode, 'manual')
      assert.equal(page.data.startAddressText, '509')
      assert.deepEqual(page.data.groupCards[0].rangeLines, ['A509–A512', 'B001–B004'])
      page.openFloatingCard(event({ index: 0 }))
      const chips = page.data.floatingGroup.fixtureChips
      assert.deepEqual(chips.map(chip => chip.addressText), ['A509', 'A511', 'B001', 'B003'])
      assert.deepEqual(chips.map(chip => chip.zoneTitle), ['A 域 · 2 台', undefined, 'B 域 · 2 台', undefined])
      page.openFixtureChannelGuide()
      assert.deepEqual(page.data.fixtureChannelGuide, initialGuide)
      page.closeFixtureChannelGuide()
      page.toggleFixtureCheck(event({ stableId: chips[2].stableId }))
      assert.equal(page.data.totalCheckedCount, 1)
      assert.equal(page.data.totalFixtureCount, 4)
      assert.equal(page.data.groupCards[0].checkedCount, 1)
      assert.equal(page.data.floatingGroup.fixtureChips[2].checked, true)
      page.editFloatingGroup()
      page.onPendingUniverseChange(event({ index: 0 }, { value: '2' }))
      assert.equal(page.data.pendingChange.targetUniverse, 'C')
      assert.equal(page.data.groups[0].targetUniverse, 'A')
      page.confirmPendingChange()
      assert.equal(page.data.groups[0].targetUniverse, 'C')
      assert.equal(page.data.totalCheckedCount, 0)
    } finally { runtime.dispose() }
  }],
  ['opening channel details keeps the card top and list viewport stable', () => {
    const guide = wxss.match(/\.floating-guide\s*\{([^}]*)\}/)[1]
    const open = wxss.match(/\.floating-guide:not\(\.guide-closing\)\s*\{([^}]*)\}/)[1]
    const expanded = wxss.match(/\.floating-guide\.guide-detail-open:not\(\.guide-closing\)\s*\{([^}]*)\}/)[1]
    assert.match(open, /\btop:[^;]*--guide-list-size[^;]*--guide-detail-height/)
    assert.match(expanded, /\bheight:[^;]*--guide-detail-height/)
    assert.doesNotMatch(expanded, /\btop:|--guide-list-size:/, 'Showing a range must not reposition the channel list')
    assert.doesNotMatch(guide + open, /margin(?:-top)?:\s*auto|translateY\(-50%/, 'A growing card must not recenter on its current height')
    assert.match(wxml, /class="guide-viewport"[^>]*>\s*<scroll-view class="fixture-channel-guide-scroll"[^]*?<\/scroll-view>\s*<\/view>\s*<view id="fixture-channel-guide-detail"/)
    const card = wxml.slice(wxml.indexOf('class="floating-card '), wxml.indexOf('class="result-report-preview-overlay'))
    assert.match(card, /--guide-list-height:[^"]*fixtureChannelGuide\.channels\.length/)
    assert.doesNotMatch(card, /style="[^"]*fixtureChannelGuideDetail/, 'Channel selection and range count must not drive the card geometry')
    assert.match(wxss, /\.guide-viewport\s*\{[^}]*overflow:hidden/)
    assert.match(wxss, /\.fixture-channel-guide-scroll\s*\{[^}]*\bheight:var\(--guide-list-size\)/)
    assert.match(wxss, /\.fixture-channel-guide-detail\s*\{[^}]*\bheight:var\(--guide-detail-height\)/)
    assert.match(guide, /--guide-list-size:[^;]*--overlay-guide-height[^;]*--guide-detail-height/)
    assert.match(card, /fixtureChannelGuide\.singleRangeRow\s*\?\s*'guide-single-row'/)
    assert.match(guide, /--guide-detail-height:[^;]*--guide-detail-cap[^;]*--overlay-guide-height/)
    const normalCap = guide.match(/var\(--guide-detail-cap,\s*(\d+)px\)/)
    const compactCap = wxss.match(/\.floating-guide\.guide-single-row\s*\{[^}]*--guide-detail-cap:\s*(\d+)px/)
    assert(Number(compactCap[1]) < Number(normalCap[1]))
    assert.match(wxss, /@media\s*\(max-height:[^)]+\)\s*\{[^@]*?\.floating-guide\s*\{[^}]*--guide-detail-cap:/)
  }],
  ['switching channels targets the top of the read-only two-column range grid', () => {
    const detail = wxml.match(/<scroll-view\b([^>]*class="fixture-channel-guide-detail"[^>]*)>([\s\S]*?)<\/scroll-view>/)
    assert(detail, 'The lower range detail must have its own scroll view')
    assert.match(detail[1], /scroll-into-view="\{\{fixtureChannelGuideDetailExpanded \? 'guide-top-' \+ fixtureChannelGuideDetail\.channel : ''\}\}"/)
    assert.doesNotMatch(detail[2], /<(?:slider|input)\b|guideMatchText|guide-value|range\.hit/)
    assert.match(detail[2], /^\s*<view id="guide-top-\{\{fixtureChannelGuideDetail\.channel\}\}"[^>]*>[\s\S]*?class="guide-ranges"/)
    const item = detail[2].match(/<view wx:for="\{\{fixtureChannelGuideDetail\.ranges\}\}"[^>]*class="guide-range"[^>]*>([\s\S]*?)<\/view>/)
    assert(item && item[1].includes('{{range.range}}') && item[1].includes('{{range.description'),
      'Each grid item must keep the range and its description together')
    assert.match(wxss, /\.guide-ranges\s*\{[^}]*display:grid;[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
    assert.match(detail[2], /wx:else class="guide-summary"[^>]*>[^<]*暂无数值资料/)
    const runtime = createRuntime()
    runtime.seed([{ name: 'TL-SL113', fixtureSource: 'library', fixtureModel: 'TL-SL113',
      channelCount: '25', libraryChannelCount: '25', fixtureCount: '1', targetUniverse: 'A' }])
    try {
      const page = runtime.make('main')
      page.openFloatingCard(runtime.event({ index: 0 }))
      page.openFixtureChannelGuide()
      page.selectFixtureChannelGuideDetail(runtime.event({ channelIndex: 0 }))
      assert.equal(page.data.fixtureChannelGuideDetailExpanded, true)
      assert.equal(page.data.fixtureChannelGuideDetail.name, 'X轴')
      assert.deepEqual(page.data.fixtureChannelGuideDetail.ranges, [])
    } finally { runtime.dispose() }
  }],
  ['fixed footer promotes layout only after addressing and retains the group limit', () => {
    assert(wxml.includes(`class="layout-footer {{totalFixtureCount>0?'plan':'new'}}"`))
    assert.match(wxml, /class="layout-entry" bindtap="openFixtureLayout">灯位图<\/view>\s*<view class="add-group-button \{\{groups.length >= maximumGroups \? 'is-disabled' : ''\}\}" bindtap="addGroup"/)
    assert.match(wxss, /\.layout-footer\{[^}]*grid-template-columns:52fr 48fr;[^}]*env\(safe-area-inset-bottom\)/)
    assert.match(wxss, /\.layout-entry,\.add-group-button\{[^}]*line-height:48px;[^}]*color:var\(--theme-accent-text\);background:var\(--theme-accent-soft\)/)
    assert(wxss.includes('.layout-footer.plan .layout-entry,.layout-footer.new .add-group-button{background:var(--theme-primary-fill);color:#fff}'))
    const { MAX_GROUPS } = require('../../utils/dmx-address')
    for (const count of [0, MAX_GROUPS]) {
      const runtime = createRuntime()
      try {
        runtime.seed(Array.from({ length: count }, (_, i) => ({
          name: '灯组' + i, fixtureSource: 'library', fixtureModel: 'TL-SL323', channelCount: '2', fixtureCount: '1', targetUniverse: 'A',
        })))
        const page = runtime.make('main')
        assert.equal(page.data.totalFixtureCount, count)
        page.addGroup()
        assert.equal(page.data.fixtureSearchOpen, count === 0)
        if (count) assert.equal(runtime.toasts.at(-1).title, `最多添加 ${MAX_GROUPS} 组`)
      } finally { runtime.dispose() }
    }
  }],
  ['three group columns, four numbered addresses and two channels per row', () => {
    for (const [selector, columns] of [['group-list', 3], ['floating-chips', 4], ['fixture-channel-guide-list', 2]]) {
      assert(wxss.includes('.' + selector + '{display:grid;grid-template-columns:repeat(' + columns + ',minmax(0,1fr))'))
      assert(wxml.includes('class="' + selector + '"'))
    }
    assert.match(wxml, /class="floating-chip-scroll"[^>]*scroll-y/)
    assert.match(wxml, /class="chip-index">[^<]*第[^<]*index \+ 1[^<]*台/)
    assert.match(wxss, /\.zone-title\{grid-column:1\/-1/)
    assert.match(wxml, /wx:for="\{\{group\.rangeLines\}\}"/)
    assert.doesNotMatch(wxml, /group\.cardFixtureChips|address-chips-preview/)
    assert.match(wxml, /wx:for="\{\{floatingGroup\.fixtureChips\}\}"/, 'Expanded address details must not use the truncated adapter')
    assert.match(wxml, /wx:for="\{\{pendingChange\.addPreview\.fixtureChips\}\}"/, 'Add preview must continue showing its full calculated list')
  }],
]

;(async () => {
  const failures = []
  for (const [name, run] of cases) {
    try {
      await run()
      console.log('PASS ' + name)
    } catch (error) {
      failures.push({ name, error })
      console.error('FAIL ' + name + '\n' + error.stack)
    }
  }
  assert.equal(failures.length, 0, 'Card preview adapter checks failed')
})().catch(error => { console.error(error); process.exitCode = 1 })
