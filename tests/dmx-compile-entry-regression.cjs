'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const beforeRoot = path.join(root, 'tmp/architecture-continuation-2026-10-25/before')
const tracePath = path.join(root, 'tmp/architecture-continuation-2026-10-25/phase7-compile/before-entry-traces.json')
const helperPath = path.join(root, 'tests/helpers/dmx-compile.cjs')
const entryDirectories = [
  'dmx-ui-refactor-2026-10-18',
  'dmx-ui-refinements-2026-10-18',
  'dmx-ui-native-fixes-2026-10-18',
  'dmx-ui-round3-2026-10-18',
]
const nativeRuntimeByDirectory = {
  'dmx-ui-refactor-2026-10-18': 'NOT RUN',
  'dmx-ui-refinements-2026-10-18': 'NOT RUN',
  'dmx-ui-native-fixes-2026-10-18': 'See separate native evidence; compiler result alone does not verify runtime',
  'dmx-ui-round3-2026-10-18': 'NOT RUN',
}
const compileOutputRoot = 'tmp/architecture-continuation-2026-10-25/phase7-compile/contract'
const FIXED_NOW = '2026-10-25T12:34:56.000Z'
// Includes app.json's Wi-Fi preloadRule and the approved disclosure-motion UI source compilation.
// wcsc adds the shared styles/disclosure-motion.wxss input (-pc 5 -> 6).
// Authorized UI inputs: app.wxss, pages/dmx-address/dmx-address.wxml/.wxss,
// pages/dmx-layout/dmx-layout.wxml/.wxss, and styles/disclosure-motion.wxss.
// Previous trace digest after the Wi-Fi preloadRule: 1c3d8d27a747f8967d8c895b3b993bec3ec9bd8ffa3183194d0174e0a098ec0c
// Prior frozen digest before the identical reset/share mask rules moved from five page sheets into app.wxss.
// Trace field changes were limited to app.wxss content hashes; compile commands, inputs, exits, and other hashes match.
// Previous frozen digest: b0ded4aa08fb16dca2c2c39fd5ca935b75c50da9194f0bc1cc7367f5cc82a41a
// 2026-10-30 approved placement/marking UI update: all 16 traces were compared against the task-start source snapshot.
// Only the four DMX WXML/WXSS source hashes changed; commands, input paths, outputs, exit codes, and other hashes match.
// Previous frozen digest: 1ad376442c62e48a0c32d4375f921dbd65b0e6680a63db0824f2f65ec6609458
// 2026-10-30 overview-only style correction: compiler entry behavior remains unchanged (--compare-before).
// Previous frozen digest before the DMX overview WXSS source hash change: 22d9eb9ab2c8a749f0f235db2ae297b636edb14596324af704d9041d1b3672d9
// 2026-10-31 approved placement-panel markup/style update: --compare-before passes all 16 traces.
// Substituting the task-start dmx-layout hashes (WXML bad76b0e5d251321f6cf9bdff77d3923f7192fd089febb63507086ee074db8f2,
// WXSS 8e4da9205f413975e43da3ce41f71a3bfbcc2b38ccdb2e038d42c229e61e02ad) reproduces the previous digest exactly,
// confirming other source hashes and all compiler inputs, commands, outputs, and exits match.
// Previous frozen digest before this approved dmx-layout WXML/WXSS update: b5de3c051765f567bdaf381ea37f10e6fc663795fc5f7ff5f898eace237575c6
// 2026-10-31 canvas-locked single/double-tap panel revision: --compare-before passed all 16 traces.
// Against the task-start snapshot, compiler inputs changed only in the authorized placement WXML/WXSS
// and the paired address-mark WXSS; commands, outputs, and exit codes remained identical.
// Previous frozen digest before this approved placement/address-mark UI update: 692354c75927182db4f2842f78241389d9b8fc4b0524df659f69530811ae1faf
// 2026-10-31 approved removal of the shifting placement notice; --compare-before passes all 16 traces.
// The compiler commands, input paths, outputs, and exits are unchanged; only the authorized layout WXML/WXSS source hashes changed.
// Previous frozen digest before this placement notice update: 78ba62af39c69e5f5db3244b1170ccccb6a1550197c3b2ef36211a9256b194ac
// 2026-10-31 approved address-check corner alignment; compiler commands, paths, outputs, and exits are unchanged.
// Only the authorized DMX address-page WXSS source hash changed.
// Previous frozen digest before this address-chip alignment: 821af340a44db1729b7744aadb13aab70a9e574e4b456fdb15e4c6a6d3a461db
// 2026-10-31 approved products subpackage and control-protocol on-demand loading: --compare-before passes all 16 traces.
// Only the app.json hash changes in the frozen digest; compiler commands, inputs, outputs, and exit codes match.
// Previous/current app.json SHA-256: d6ebafed9ef4c9edb2b6ab06787026e56b79baac2de3c7b882db93d5fc5479ba / 1488791e84c1b4d5337351f7291b408c0364050ed5e7e26f2ff3fe29ab22281d.
// Previous frozen digest before this app.json update: 8fa90aee0114bc6bd0149b051170ce7e37568c23c49a022955f7450b04cbf946
// 2026-11-09 approved UI unification changed only DMX address WXSS and added one approved token input.
// All 16 traces were matched to baseline after reverting those two trace fields; the token remains digest-protected.
// Previous frozen digest before this approved UI update: 900bcacbbb5cc43f9dc4730e5f9c78f2bde6fa386f5095680b92ebb3ddacfba6
// 2026-11-17 approved group-domain controls add only the exact card, add, and confirmation selectors below.
// 2026-11-21 approved sticky 灯位图 footer: normalize only its exact WXML relocation and footer spacing styles.
// 2026-11-28 approved selected-address rod overview: update only the digest for the reviewed DMX WXML/WXSS inputs.
// Previous frozen digest before this overview update: ea91545935b473ad504ac1d39a9f6824d218f79f2edd2d2b757ee061c8c95267
// 2026-12-02 approved removal of lighting-manual filenames and PDF page references from both DMX guide WXML entries.
// Only those two input hashes changed; restoring their HEAD hashes reproduces the prior frozen digest exactly.
// Previous frozen digest before this source-display update: eff4b244c3ef86c90b44d39406c00f31585c1e10b3e4d7358bb5d1882149fab1
// 2026-12-03 approved moving project/report records into pages/records with project-page Wi-Fi preload.
// The registered DMX page list and compiler inputs are unchanged; the frozen trace includes app.json's source hash.
// Previous frozen digest before the records subpackage update: 449d73685db8375eb3c4ba67d328f1723d78e3ab1c02f7968895c95f069c9622
// 2026-12-05 approved DMX fixture card styles changed only the address WXSS source hash across all 16 traces.
// Previous frozen digest: eafee3dfca0ee2d5824e4a7341fe9b432eb52593e6ab9521283cb1ef0ffd6337
// 2026-12-12 approved address contrast and layout controls. Restoring the previous address WXSS
// and layout WXML/WXSS hashes in the 16 traces reproduced the previous digest exactly.
// Previous frozen digest: 1eddb9ca603f74b0dbb5333218e9e1c4220b9c1eb2c28ff4c553e82d25af082f
// 2026-12-12 DMX list typography and the shared player stylesheet imported by app.wxss.
// Restoring the two previous stylesheets reproduces the previous digest for all 16 traces.
// Previous frozen digest: 6a4a4d0eb6c4d7280acfdc10b50364b5137011b9c5af35554efcbe031e310f85
// The group-card and channel-guide update changes only the address page WXML/WXSS hashes.
// Previous digest: 831477e3c317ef38f5b8bd1b778c3a2a8d600ed132bf0e4a8cb0819fc306a460
// Resetting the range detail scroll position changes only the address page WXML hash.
// Previous digest: b83fa5a598e8e51e5e062879ab94ebe0330bdb5012aff34d3228179ee1647a0a
// Restricting swipe handling to the header and restoring ordinary scrolling changed only the address WXML/WXSS.
// Previous digest: 9452f530abeb767a1317f8505e6d9f9f8901d7a0973a6e65bba40550092eb9f1
// Keeping the guide and its channel list stationary changes only the address page WXML/WXSS.
// Previous digest: 515f2d066201a4ee2860a698fbfd1102f59c372a8b897d86e69d682391d8f31b
// Read-only two-column channel ranges change only the address page WXML/WXSS hashes.
// Previous digest: 554ce7176770e6e80dc62c7a1b744a4b7587c91732a6628f8a5835f224ce6b1c
// The guide header's icon-only return action changes only the address WXML/WXSS in all 16 traces.
// Previous digest: 70717e2927a596161ece87314ca7df6b1651f840628fa10ad7aaf65c5881eef2
// Backdrop dismissal and sliding address/guide panes change only the address page WXML/WXSS.
// Previous digest: 129add8a63b4096016d7be66c796d5b79c8a99f05bf70268d6be24a32e849139
// Restoring the previous layout WXML/WXSS removes both quick includes and imports
// and reproduces digest 0f17353289809c9d6b3e049d330b9cd858fbaba4d486418e8845bc717956b065.
// Single-canvas dock and rod management replace the separate quick board.
// Previous digest: ada2e4c0c8c29f041b1b666154ad34d8610a2cb20bb45a6dda3705c02277fff3
// Compact address markup, imported quick panel template and disabled undo colors.
// The placement drawer now separates viewing, rod placement and ground placement.
// Previous digest: a997330274c6824339afbbd08868bb2a787ddb8bd0d9d7e6d1c73bea39d7ad2f
// Raised dock clips the native surface while retaining the full stage coordinate space.
// Both dock picker arrows are positioned independently of wrapping text.
// Address footer prioritizes the layout after addressing. Stage dock reserves the bottom safe area.
// Previous digest: 779257b0ea228218e239c28b98e1cd564b160a6b4624eda6e57997cf616a4312
// Fixture thumbnails use the shared sheet and offset in the address and layout previews.
// Previous digest: a0e75f1e5cfba1ea7298528a11bfa6d0056eb022876d22c5740a9198c57a4f2b
// Preview dimensions and motion add pages/common/report-sheet.wxss to the layout compiler inputs.
// Previous digest: fef23ed34cc54680feadc324f8adaacf40aab49665172a9478ad7cb082d1013d
// Approved DMX deletion, fine placement and scoped undo update changes only the reviewed WXML/WXSS inputs.
// Previous frozen digest: af4a522c05eca56055cf2171e0f084453306bdfbe4d0d2d1992f2291c10d2a81
// The fine-layout controls moved into a fixed 44px row above the canvas. The compiler trace changed only for the reviewed DMX WXML/WXSS inputs.
// Previous frozen digest: 470f43e9c3f75b2e98d4ee87771597c882a66f1126efcaf26097809c7c8bc9e5
// The placement preview is shared by management and quick rod panels; temporary undo UI also changed only reviewed DMX WXML/WXSS inputs.
// Previous frozen digest: cc2f3b4fdcdcf31080c0be0a14e4aef1da0886ee6eec3b2626c1ef1dc0eb5546
// Address cards now use tap and selection, with a centered title and an SVG deletion icon.
// Previous frozen digest: de9f64fa0826f046a5e008762a95b1eaef547e234a19013743b7f23473955003
// Quick address selection uses an inset outline so scroll edges cannot clip it.
// Previous frozen digest: a0b6cd8eabe3291c0b9475d401c60fdbccf810899428a9724ae7a77d82f7a8e8
// Immediate placement replaces batch selection and confirmation in the quick panel.
// Previous frozen digest: 42e989a7d5eba0c8a2786bd17ffc421dfc24254286717cbb14a8c561e0dbd5a3
// The overview caption keeps its height as the first light is placed.
// Quick address cells now distinguish placement on this rod and allow withdrawal.
// Previous frozen digest: d2bd7165e7efeb607877849f21ee4e76b69c3b143e696b06db88b09e2c417736
// Address cards animate on mount and render their first 40 addresses before scrolling.
// Previous frozen digest: f0c35ffaefd77788fed5764967ace433b28000bbb6691a99fd4c536519629caf
// The full-layout action uses a four-corner frame icon.
// Previous frozen digest: 540e3d572558a7e2b9b696426386135ad13082395d71673df8bf02c7fd83e346
// Drag guidance occupies the fixed toolbar instead of the canvas.
// Previous frozen digest: 954d2933e57ff3cd781e5305a58bd25b8f79f8f569ee9770c7133401c7a50af6
// The ground action includes the amber platform legend.
// Previous frozen digest: d265f20fe394b68860cc5c4c786151ba2878a4035875ebd7cf9bb4106768be22
// Canvas display uses the measured dimensions and the drawer lift.
// Previous frozen digest: 457d5a1794430e6b852d6211bd3518fdf47560e3e1c55e7599f68b9c28676485
// The address-page WXSS and quick-panel WXML changes affect only their source hashes.
// Replacing those hashes with HEAD values reproduced all 16 traces and the previous digest.
// Previous frozen digest: 0196552caedda17af279d4e86d3f280c0a2265501697943cd960147b18b8de16
// 2026-12-30 DMX card layout and accessible controls change only the address WXML/WXSS hashes.
// Replacing those two hashes with HEAD content restores 4e162722f40b115a2f85c78f1a82f728b5050c4297e609bf6b963a9d80b28fa2 across all 16 traces.
const FROZEN_TRACE_SHA256 = '72b969e908d5a4230fcdfeb01a31cc5babe07d5649bbdcd3956c9c8b0b17a0cd'
// Hash of the approved result-subwindow CSS block in app.wxss. Any further
// changes in that block require review before this narrowly scoped removal.
const RESULT_PANEL_CSS_SHA256 = '7b8246563970fd68ac61a2ae4401b4810f564c936bc93d1df66b19ab89d63589'
const APPROVED_PROJECT_SELECT_STYLE_BLOCK = `
/* Project selection keeps the search and actions visible while only the list scrolls. */
.result-sheet.result-save.result-save.project-select-sheet{height:auto;max-height:calc(100vh - env(safe-area-inset-top) - 12px)}
.result-sheet.result-save.result-save.project-select-sheet.project-select-sheet{--project-select-row:96px}
.result-sheet.result-save.result-save.project-select-sheet .project-select-body{display:flex;box-sizing:border-box;width:100%;height:auto;min-height:0;max-height:none;flex:0 1 auto;flex-direction:column;overflow:visible}
.result-sheet.result-save.result-save.project-select-sheet .project-select-body>input{flex:none}
.result-sheet.result-save.result-save.project-select-sheet.project-select-sheet .project-select-list{display:block;height:var(--project-select-row);max-height:var(--project-select-row);flex:0 1 auto;padding-top:0;padding-bottom:0}
.result-sheet.result-save.result-save.project-select-sheet.project-select-sheet .project-select-row{min-height:var(--project-select-row);margin:0}
.result-sheet.result-save.result-save.project-select-sheet.project-select-sheet .project-select-list-with-status{--project-select-row:112px}
.result-sheet.result-save.result-save.project-select-sheet.project-keyboard-open,.result-sheet.result-save.result-save.project-select-sheet.camera-project-keyboard-open{--project-select-row:88px;padding-top:calc(8px + env(safe-area-inset-top));padding-bottom:8px}
.result-sheet.result-save.result-save.project-select-sheet.project-keyboard-open .result-header,.result-sheet.result-save.result-save.project-select-sheet.camera-project-keyboard-open .result-header{min-height:44px;margin:0;padding:0}
.result-sheet.result-save.result-save.project-select-sheet .project-select-hint{flex:none;margin:4px 8px 0;color:var(--rs-tertiary);font:400 12px/1.3 var(--rs-font);text-align:right}
.result-sheet.result-save.project-select-sheet.project-keyboard-open,.result-sheet.result-save.project-select-sheet.camera-project-keyboard-open{height:300px}
.result-sheet.result-save.project-select-sheet.project-keyboard-open .project-select-body,.result-sheet.result-save.project-select-sheet.camera-project-keyboard-open .project-select-body{height:0;min-height:0;flex:1 1 0;overflow-x:hidden;overflow-y:auto;-webkit-overflow-scrolling:touch}
.project-select-sheet.project-keyboard-open .project-select-body .project-list-wrap,.project-select-sheet.camera-project-keyboard-open .project-select-body .project-list-wrap,.project-select-sheet.camera-project-keyboard-open .project-select-body .camera-project-list-wrap,.project-select-sheet.project-keyboard-open .project-select-body .led-project-list-wrap,.project-select-sheet.camera-project-keyboard-open .project-select-body .led-project-list-wrap{display:flex;box-sizing:border-box;width:100%;height:0;min-height:0;max-height:none;flex:1 1 0;flex-direction:column;overflow:visible}
.project-select-sheet.project-keyboard-open .project-select-body .project-step-select,.project-select-sheet.camera-project-keyboard-open .project-select-body .project-step-select{display:flex;box-sizing:border-box;width:100%;height:0;min-height:0;max-height:none;flex:1 1 0;flex-direction:column;overflow:visible}
.result-sheet.result-save.result-save.project-select-sheet.project-keyboard-open .project-select-list,.result-sheet.result-save.result-save.project-select-sheet.camera-project-keyboard-open .project-select-list{display:block;box-sizing:border-box;width:100%;height:0;min-height:0;max-height:88px;flex:1 1 0;margin:0;padding-top:0;padding-bottom:0;overflow-y:auto;-webkit-overflow-scrolling:touch}
.result-sheet.result-save.project-select-sheet.project-keyboard-open .sheet-header,.result-sheet.result-save.project-select-sheet.camera-project-keyboard-open .sheet-header{min-height:44px;margin:0;padding:0}
`

const resultPanelRoleCounts = {
  'pages/dmx-address/dmx-address.wxml': {
    'result-sheet-overlay': 1, 'result-sheet': 2, 'result-share': 1, 'result-save': 1,
    'result-header': 2, 'result-title': 2, 'result-scroll': 1, 'result-footer': 1,
    'result-row': 1, 'result-row-name': 1, 'result-placeholder': 1,
  },
  'pages/dmx-layout/dmx-layout.wxml': {
    'result-sheet-overlay': 1, 'result-sheet': 1, 'result-share': 1,
    'result-header': 1, 'result-title': 1, 'result-copy': 1, 'result-scroll': 1,
    'result-footer': 1,
  },
}
const resultPanelRoleNames = [
  'result-sheet-overlay', 'result-sheet', 'result-share', 'result-save', 'result-header',
  'result-title', 'result-copy', 'result-scroll', 'result-scroll-swiper', 'result-image-frame',
  'result-footer', 'result-row', 'result-row-name', 'result-placeholder',
]

function withoutApprovedResultPanelRoles(relativePath, source) {
  const expected = resultPanelRoleCounts[relativePath]
  if (!expected) return source
  const attributes = [...source.matchAll(/(?:class|placeholder-class)="([^"]*)"/g)]
  for (const name of resultPanelRoleNames) {
    const actual = attributes.reduce((count, match) => count
      + ([...match[1].matchAll(new RegExp(`(?:^|\\s)${name}(?=\\s|$)`, 'g'))].length), 0)
    assert.equal(actual, expected[name] || 0,
      `${relativePath}: expected only ${expected[name] || 0} approved ${name} role token(s)`)
  }
  return source.replace(/\s((?:class|placeholder-class))="([^"]*)"/g, (_match, name, value) => {
    let normalized = value
    for (const name of resultPanelRoleNames) {
      normalized = normalized.replace(new RegExp(`\\s${name}(?=\\s|$)`, 'g'), '')
    }
    if (resultPanelRoleNames.includes(normalized)) return ''
    return ` ${name}="${normalized}"`
  })
}

function withoutApprovedDmxResultImageCopy(relativePath, source) {
  const replacements = {
    'pages/dmx-address/dmx-address.wxml': [
      ['<button class="result-report-preview-action result-report-preview-action-primary" bindtap="shareResultReportImage">分享图片</button>',
        '<button class="result-report-preview-action result-report-preview-action-primary" bindtap="shareResultReportImage">转发图片</button>'],
    ],
    'pages/dmx-layout/dmx-layout.wxml': [
      ['<button class="export-share" bindtap="shareImage">分享图片</button>',
        '<button class="export-share" bindtap="shareImage">转发图片</button>'],
      ['<button class="export-save-current" bindtap="saveImage">保存到相册</button>',
        '<button class="export-save-current" bindtap="saveImage">保存图片</button>'],
    ],
  }
  let normalized = source
  for (const [current, frozen] of replacements[relativePath] || []) {
    assert.equal(normalized.split(current).length - 1, 1,
      `${relativePath}: expected one approved result-image action label`)
    assert.equal(normalized.split(frozen).length - 1, 0,
      `${relativePath}: old result-image action label unexpectedly remains`)
    normalized = normalized.replace(current, frozen)
  }
  return normalized
}

function withoutApprovedDmxProjectSelection(relativePath, source) {
  if (relativePath !== 'pages/dmx-address/dmx-address.wxml') return source
  const modifier = ` {{!showNewProjectNameInput ? 'project-select-sheet' : ''}}`
  assert.equal(source.split(modifier).length - 1, 1,
    'DMX save sheet must add one selection-only compact layout modifier')
  source = source.replace(modifier, '')

  const currentList = '<scroll-view wx:if="{{!showNewProjectNameInput && projectSaveRows.length}}" class="project-save-list project-select-list project-select-list-with-status" scroll-y enhanced show-scrollbar="{{projectSaveRows.length > 1}}" aria-label="项目列表">'
  const legacyList = '<scroll-view wx:if="{{!showNewProjectNameInput && projectSaveRows.length}}" class="project-save-list" scroll-y enhanced show-scrollbar="{{false}}">'
  const currentRow = 'class="project-save-row project-select-row"'
  const legacyRow = 'class="project-save-row"'
  const hint = '<view wx:if="{{!showNewProjectNameInput && projectSaveRows.length > 1}}" class="project-select-hint">上下滑动查看更多</view>'
  const hintLine = `\n      ${hint}\n`
  assert.equal(source.split(currentList).length - 1, 1,
    'DMX save selection must have one compact project-list scroller')
  assert.equal(source.split(legacyList).length - 1, 0,
    'DMX save selection must not retain the legacy list scroller before normalization')
  assert.equal(source.split(currentRow).length - 1, 1,
    'DMX save selection must make exactly one project row fill the compact viewport')
  assert.equal(source.split(hint).length - 1, 1,
    'DMX save selection must have one multi-row scroll hint')
  assert.equal(source.split(hintLine).length - 1, 1,
    'DMX compact-list hint must occupy exactly one indented line')
  source = source.replace(currentList, legacyList)
  source = source.replace(currentRow, legacyRow)
  source = source.replace(hintLine, '\n')
  assert(!source.includes('project-select-list')
    && !source.includes('project-select-row')
    && !source.includes('project-select-hint'),
  'DMX compact-list-only classes must be fully normalized')
  return source
}

const approvedDmxDevicePickerClassCounts = {
      'device-picker-scope': 1,
      'device-picker-header': 1,
      'device-picker-title': 1,
      'device-picker-dismiss': 1,
      'device-picker-search-control': 1,
      'device-picker-search-input': 1,
      'device-picker-category-scroll': 1,
      'device-picker-category': 1,
      'device-picker-category-active': 1,
      'device-picker-count': 1,
      'device-picker-list': 1,
      'device-picker-row': 1,
      'device-picker-row-selected': 1,
      'device-picker-item-title': 1,
      'device-picker-item-meta': 1,
      'device-picker-empty': 1,
}

function assertApprovedDmxDevicePickerMarkup(source) {
  const attributes = [...source.matchAll(/(?:class|placeholder-class)="([^"]*)"/g)]
  const actualNames = attributes.flatMap((match) => [...match[1].matchAll(/(?:^|\s)(device-picker-[\w-]+)(?=\s|['"]|$)/g)]
    .map((token) => token[1]))
  for (const [name, expected] of Object.entries(approvedDmxDevicePickerClassCounts)) {
    assert.equal(actualNames.filter((actual) => actual === name).length, expected,
      `DMX picker markup must keep exactly ${expected} approved ${name} role token(s)`)
  }
  assert.deepEqual([...new Set(actualNames)].sort(), Object.keys(approvedDmxDevicePickerClassCounts).sort(),
    'DMX picker markup added an unreviewed shared device-picker role token')
}

function withoutApprovedDevicePickerClasses(relativePath, source) {
  if (relativePath === 'pages/dmx-address/dmx-address.wxml') {
    if (!source.includes('device-picker-')) return source
    assertApprovedDmxDevicePickerMarkup(source)
    source = source.replace(/\s((?:class|placeholder-class)="([^"]*)")/g, (match, attribute, value) => {
      if (!value.includes('device-picker-')) return match
      const normalized = value.replace(/(?:^|\s)device-picker-[\w-]+(?=\s|['"]|$)/g, '')
      if (!normalized.trim()) return ''
      return ` ${attribute.replace(value, normalized)}`
    })
  } else if (relativePath === 'pages/dmx-address/dmx-address.wxss') {
    const sharedPickerImport = '@import "../../styles/device-picker-shared.wxss";\n'
    const imports = source.split(sharedPickerImport).length - 1
    assert(imports <= 1, 'DMX picker must not import shared device-picker styles more than once')
    if (imports === 1) source = source.replace(sharedPickerImport, '')
  }
  return source
}

function verifyApprovedDmxDevicePickerChanges() {
  const wxmlPath = path.join(root, 'pages/dmx-address/dmx-address.wxml')
  const wxssPath = path.join(root, 'pages/dmx-address/dmx-address.wxss')
  const wxml = fs.readFileSync(wxmlPath, 'utf8')
  const wxss = fs.readFileSync(wxssPath, 'utf8')
  assertApprovedDmxDevicePickerMarkup(wxml)
  const sharedPickerImport = '@import "../../styles/device-picker-shared.wxss";'
  const toolUiTokensImport = '@import "../../styles/tool-ui-tokens.wxss";'
  assert.equal(wxss.split(sharedPickerImport).length - 1, 1,
    'DMX picker must import the reviewed shared visual styles exactly once')
  assert.equal(wxss.split(toolUiTokensImport).length - 1, 1,
    'DMX page must import the approved shared UI tokens exactly once')
  assert.ok(wxss.indexOf(toolUiTokensImport) > wxss.indexOf(sharedPickerImport),
    'DMX page tokens must follow the shared picker stylesheet import')
}

function normalizeApprovedDevicePickerCompileInput(trace) {
  const sharedPickerStyle = 'styles/device-picker-shared.wxss'
  const toolUiTokensStyle = 'styles/tool-ui-tokens.wxss'
  const args = trace.summary.results[1].args
  const occurrences = args.slice(3).filter((file) => file === sharedPickerStyle).length
  if (occurrences === 0) return trace
  assert.equal(occurrences, 1, 'DMX compiler input must include one shared picker stylesheet')
  assert.equal(args.slice(3).filter((file) => file === toolUiTokensStyle).length, 1,
    'DMX compiler input must include one approved shared token stylesheet')
  assert.equal(args[2], '12', 'compiler input count includes quick layout and shared report stylesheets')
  assert.equal(args[9], sharedPickerStyle,
    'shared picker stylesheet must follow the page theme stylesheet in compiler inputs')
  assert.equal(args[10], toolUiTokensStyle,
    'shared token stylesheet must follow the shared picker stylesheet in compiler inputs')
  assert.ok(Object.hasOwn(trace.summary.sources, sharedPickerStyle),
    'compiler summary must record the shared picker stylesheet source hash')
  assert.ok(Object.hasOwn(trace.summary.sources, toolUiTokensStyle),
    'compiler summary must record the shared token stylesheet source hash')
  assert.deepEqual(trace.spawnCalls[1].args, args,
    'the executed style compiler input list must match its recorded summary')

  const normalizedTrace = JSON.parse(JSON.stringify(trace))
  const normalizedArgs = normalizedTrace.summary.results[1].args
  normalizedArgs.splice(9, 1)
  normalizedArgs[2] = String(normalizedArgs.length - 3)
  normalizedTrace.spawnCalls[1].args = normalizedArgs.slice()
  delete normalizedTrace.summary.sources[sharedPickerStyle]
  const serializedSummary = JSON.stringify(normalizedTrace.summary, null, 2)
  normalizedTrace.consoleCalls[0] = serializedSummary
  const compileWrite = normalizedTrace.writes.find((write) => write.path.endsWith('compile.json'))
  assert(compileWrite, 'compiler trace must keep its compile summary output')
  compileWrite.contents = serializedSummary
  return normalizedTrace
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

function digest(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function normalizeAuthorizedAnimationSource(relativePath, source) {
  const replaceExactlyOnce = (marker, replacement) => {
    const occurrences = source.split(marker).length - 1
    assert.equal(occurrences, 1, `${relativePath}: expected one authorized marker`)
    source = source.replace(marker, replacement)
  }

  // Validate the package moves before comparing the unchanged DMX compiler trace.
  if (relativePath === 'app.json') {
    const app = JSON.parse(source)
    assert.equal(app.pages.at(-1), 'pages/settings/about', '关于页应为新增的末项主包路由')
    app.pages.pop()
    assert(!app.pages.includes('pages/settings/about'), '关于页路由应只注册一次')
    assert(!app.pages.includes('pages/projects/favorite-detail'), '收藏详情路由已移除')
    const recoveryPageIndex = app.pages.indexOf('pages/projects/recovery')
    assert.equal(recoveryPageIndex, 4, '历史收藏详情应位于回收站之前')
    app.pages.splice(recoveryPageIndex, 0, 'pages/projects/favorite-detail')
    const moved = ['camera', 'led-screen', 'dmx-layout', 'gain-structure']
    assert.deepEqual(app.subPackages.splice(0, moved.length),
      moved.map(name => ({ root: `pages/${name}`, pages: [name] })))
    assert(!app.subPackages.some((item) => item.root === 'pages/project-wiring'),
      'current app.json intentionally removes the project wiring package')
    const toolPreloadPackages = app.preloadRule['pages/tools/tools'].packages
    assert.deepEqual(toolPreloadPackages,
      ['pages/audio-wiring', 'pages/dmx-address', 'pages/camera', 'pages/led-screen', 'pages/gain-structure'],
      '工具页有意取消项目布线分包的 Wi-Fi 预加载')
    toolPreloadPackages.splice(1, 0, 'pages/project-wiring')
    assert.deepEqual(toolPreloadPackages.splice(-3),
      ['pages/camera', 'pages/led-screen', 'pages/gain-structure'])
    const productsPackage = app.subPackages.find((item) => item.root === 'pages/products')
    assert(productsPackage, 'historical app.json reconstruction keeps the products package')
    assert.deepEqual(productsPackage.pages, ['library', 'detail', 'comparison'],
      'the native comparison route is the only current products-page addition')
    productsPackage.pages.pop()
    const controlProtocolIndex = app.subPackages.findIndex((item) => item.root === 'pages/control-protocol')
    assert(controlProtocolIndex > 0, 'historical app.json reconstruction keeps the control protocol package')
    app.subPackages.splice(controlProtocolIndex, 0, { root: 'pages/project-wiring', pages: ['index', 'report-bridge'] })
    for (const page of ['pages/dmx-address/dmx-address', 'pages/records/project']) {
      assert.deepEqual(app.preloadRule[page], { network: 'wifi', packages: ['pages/dmx-layout'] })
      delete app.preloadRule[page]
    }
    app.pages.push('pages/camera/camera', 'pages/led-screen/led-screen', 'pages/gain-structure/gain-structure')
    app.pages.push('pages/dmx-layout/dmx-layout', 'pages/knowledge/detail', 'pages/troubleshoot/index')
    source = JSON.stringify(app, null, 2) + '\n'
  }

  if (relativePath === 'pages/dmx-address/dmx-address.wxml') {
    source = source.replace(/^\t+/gm, tabs => '  '.repeat(tabs.length))
    // 首页、四列首地址及双列通道表直接纳入编译摘要，保留独立的分页与弹窗检查。
    replaceExactlyOnce('已展示 {{fixtureSearchResults.length}} / {{fixtureSearchTotal}} 款灯具', '{{fixtureSearchTotal}} 款灯具')
    replaceExactlyOnce(' bindscrolltolower="loadMoreFixtures"', '')
    replaceExactlyOnce(
      '<text wx:if="{{fixture.aliasMatch}}" class="fixture-result-alias">对照型号：{{fixture.aliasMatch}}</text>',
      '',
    )
    replaceExactlyOnce(
      `      <view wx:if="{{pendingChange.kind == 'allocationMode' && pendingChange.universeGroups.length}}" class="pending-universe-list">\n        <view wx:for="{{pendingChange.universeGroups}}" wx:for-item="item" wx:key="groupIndex" class="pending-universe-row" data-gesture-ignore="true">\n          <text class="pending-universe-name" data-gesture-ignore="true">{{item.name}}</text>\n          <picker class="pending-universe-picker" mode="selector" range="{{universeOptions}}" value="{{item.targetUniverseIndex}}" data-index="{{item.groupIndex}}" data-gesture-ignore="true" bindchange="onPendingUniverseChange"><view class="pending-picker" data-gesture-ignore="true">{{item.targetUniverse}}域<text data-gesture-ignore="true">⌄</text></view></picker>\n        </view>\n      </view>\n`,
      '',
    )
    replaceExactlyOnce('      <block wx:if="{{pendingChange.showEffectPreview}}">\n', '')
    replaceExactlyOnce('      </block>\n      <view wx:if="{{pendingChange.error}}" class="pending-error">{{pendingChange.error}}</view>\n      </block>\n      </scroll-view>',
      '      <view wx:if="{{pendingChange.error}}" class="pending-error">{{pendingChange.error}}</view>\n      </block>\n      </scroll-view>')
    replaceExactlyOnce(
      '        <view wx:if="{{allocationMode == \'manual\'}}" class="fixture-control-row" data-gesture-ignore="true"><text class="fixture-control-label" data-gesture-ignore="true">起排域</text><picker class="fixture-control-picker" mode="selector" range="{{universeOptions}}" value="{{pendingChange.targetUniverseIndex}}" data-index="{{pendingChange.groupIndex}}" data-gesture-ignore="true" aria-label="灯组起排域" bindchange="onPendingUniverseChange"><view class="fixture-control-box" data-gesture-ignore="true">{{pendingChange.targetUniverse}}域<text class="select-chevron" data-gesture-ignore="true">⌄</text></view></picker></view>\n',
      '',
    )
    replaceExactlyOnce(
      `class="floating-backdrop {{floatingClosing ? 'floating-backdrop-closing' : ''}}"`,
      'class="floating-backdrop"',
    )
    replaceExactlyOnce(
      '<button class="result-report-preview-close panel-close-control" aria-label="关闭灯位地址方案图预览" bindtap="onUserCloseResultReportPreview"><view class="panel-close-icon" aria-hidden="true"></view></button>',
      '<button class="result-report-preview-close" bindtap="onUserCloseResultReportPreview">关闭</button>',
    )
    replaceExactlyOnce(
      '<view class="sheet-dismiss panel-close-control" aria-label="关闭项目保存面板" bindtap="onUserCloseSaveProjectDialog"><view class="panel-close-icon" aria-hidden="true"></view></view>',
      '<view class="sheet-dismiss" bindtap="onUserCloseSaveProjectDialog">完成</view>',
    )
  } else if (relativePath === 'pages/dmx-address/dmx-address.wxss') {
    replaceExactlyOnce('  .layout-footer{padding-right:12px;padding-left:12px}\n', '')
    replaceExactlyOnce(
      '.fixture-control-row{display:grid;height:var(--tool-inline-height);min-height:var(--tool-inline-height);grid-template-columns:36px minmax(0,1fr);align-items:center;gap:4px}\n',
      '.fixture-control-row{display:grid;height:var(--tool-inline-height);min-height:var(--tool-inline-height);grid-template-columns:28px minmax(0,1fr);align-items:center;gap:4px}\n',
    )
    replaceExactlyOnce(
      '.add-confirm-product .fixture-control-row{grid-template-columns:27px minmax(0,1fr);gap:2px}',
      '.add-confirm-product .fixture-control-row{grid-template-columns:25px minmax(0,1fr)}',
    )
    replaceExactlyOnce(
      '.pending-universe-list{display:flex;min-width:0;margin-top:10px;flex-direction:column}\n.pending-universe-row{display:grid;min-width:0;grid-template-columns:minmax(0,1fr) minmax(88px,118px);align-items:center;gap:8px;padding:5px 0}\n.pending-universe-name{min-width:0;color:var(--text);font-size:12px;line-height:1.35;overflow-wrap:anywhere}\n.pending-universe-picker{display:block;min-width:0}\n',
      '',
    )
    replaceExactlyOnce(
      '.fixture-result-alias{color:var(--theme-text-secondary);font-size:11px;line-height:1.35;white-space:normal;overflow-wrap:anywhere}\n',
      '',
    )
    replaceExactlyOnce(
      '.floating-backdrop.floating-backdrop-closing{animation:backdrop-out .23s ease-in both}\n',
      '',
    )
    replaceExactlyOnce('@keyframes backdrop-out{from{opacity:1}to{opacity:0}}\n', '')
    replaceExactlyOnce(
      '.floating-backdrop,.floating-backdrop.floating-backdrop-closing,.floating-card,.fixture-card,.address-chip,.add-group-button',
      '.floating-backdrop,.floating-card,.fixture-card,.address-chip,.add-group-button',
    )
    replaceExactlyOnce(
      '\n.result-report-preview-close.panel-close-control{box-sizing:border-box;display:flex;width:44px;min-width:44px;max-width:44px;height:44px;min-height:44px;max-height:44px;margin:0;padding:0;align-items:center;justify-content:center;border:0;border-radius:50%;background:var(--theme-panel-close-bg);color:var(--theme-panel-close-color);font-size:0;line-height:1}\n',
      '',
    )
  } else if (relativePath === 'pages/dmx-layout/dmx-layout.wxml') {
    source = source.replace(/^\t+/gm, tabs => '  '.repeat(tabs.length))
    const start = source.indexOf('  <view wx:if="{{locateVisible}}" class="overlay locate-overlay ')
    const end = source.indexOf('  <view wx:if="{{placementVisible}}" class="overlay placement-overlay ')
    assert(start >= 0 && end > start && !source.includes('bindtap="openLocatePanel"'),
      'the project-only locator precedes placement without adding a permanent stage control')
    const locator = source.slice(start, end)
    assert(locator.includes('bindtap="closeLocatePanel"') && locator.includes('bindconfirm="searchFixture"')
      && locator.includes('data-fixture-id="{{item.id}}" bindtap="onLocateResultTap"'),
    'the locator must close, search and select the fixture by stable ID')
    assert.equal(crypto.createHash('sha256').update(locator.replace('<view class="sheet-handle"/>', '<view class="sheet-handle"></view>')).digest('hex'),
      '6c34a67bcedbc4889c01f8534a04201562d710eae693f6a246a9f3a7a25db956',
      'project locator markup changed outside the approved 6.0.9 panel')
    replaceExactlyOnce(locator, '')
    replaceExactlyOnce(
      '<view wx:for="{{placementGroups}}" wx:key="renderId" class="fixture-group">\n            <view wx:if="{{item.showPriorityDivider}}" class="fixture-priority-divider"/>\n',
      '<view wx:for="{{placementGroups}}" wx:key="id" class="fixture-group">\n',
    )
    replaceExactlyOnce(
      '<button class="sheet-close panel-close-control" aria-label="关闭灯位图预览" bindtap="closePreview"><view class="panel-close-icon" aria-hidden="true"></view></button>',
      '<button class="sheet-close" bindtap="closePreview">关闭</button>',
    )
    assert.equal((source.match(/class="export-overlay[^\"]*" style="padding-top:\{\{overlaySafeTop \+ 12\}\}px;"/g) || []).length, 1,
      '灯位图顶部安全区/胶囊避让绑定必须保留一次')
  } else if (relativePath === 'pages/dmx-layout/dmx-layout.wxss') {
    // Restore only the locator's previous dimensions, contrast and truncation for the frozen trace.
    replaceExactlyOnce(
      '.locate-results{box-sizing:border-box;width:calc(100% - 24px);max-height:54vh;margin:0 12px;flex:0 1 auto}',
      '.locate-results{box-sizing:border-box;height:42vh;max-height:54vh;min-height:110px;margin:0 12px;flex:0 1 auto;overflow-y:auto}',
    )
    replaceExactlyOnce(
      '.locate-result-address{overflow:hidden;color:var(--theme-text,#1d1d1f);font-size:13px;font-weight:700;text-overflow:ellipsis;white-space:nowrap}',
      '.locate-result-address{color:var(--theme-text,#1d1d1f);font-size:13px;font-weight:700}',
    )
    replaceExactlyOnce(
      '.locate-result-detail{overflow:hidden;margin-top:3px;color:var(--theme-text-secondary,#636366);font-size:12px;text-overflow:ellipsis;white-space:nowrap}',
      '.locate-result-detail{overflow:hidden;margin-top:3px;color:var(--theme-text-tertiary,#86868b);font-size:10px;text-overflow:ellipsis;white-space:nowrap}',
    )
    replaceExactlyOnce(
      '.locate-result-rod{max-width:82px;overflow:hidden;color:var(--theme-accent-text,#005eb8);font-size:12px;text-align:right;text-overflow:ellipsis;white-space:nowrap}',
      '.locate-result-rod{max-width:82px;color:var(--theme-accent-text,#005eb8);font-size:10px;text-align:right}',
    )
    replaceExactlyOnce(
      '.locate-card{height:auto;max-height:100%;padding-bottom:calc(10px + env(safe-area-inset-bottom))}',
      '.locate-card{height:auto;max-height:100%}',
    )
    const searchButton = '.locate-search-row button.search-button{box-sizing:border-box;width:62px;min-width:62px;max-width:62px;height:44px;min-height:44px;max-height:44px;flex:0 0 62px;margin:0;padding:0'
    replaceExactlyOnce(searchButton + ';background:var(--theme-primary-fill,#0066cc);color:#fff}', searchButton + '}')
    replaceExactlyOnce(
      '.fixture-priority-divider{height:1px;margin:10px 8px 7px;background:var(--theme-divider,#dbdbe0)}\n',
      '',
    )
    replaceExactlyOnce(
      '\n.export-heading button.sheet-close.panel-close-control{box-sizing:border-box;display:flex;flex:0 0 44px;width:44px;min-width:44px;max-width:44px;height:44px;min-height:44px;max-height:44px;margin:0;padding:0;align-items:center;justify-content:center;border:0;border-radius:50%;background:var(--theme-panel-close-bg);color:var(--theme-panel-close-color);font-size:0;line-height:1}\n',
      '',
    )
  } else if (relativePath === 'app.wxss') {
    replaceExactlyOnce(
      '.result-row-name .project-venue-title{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-height:22px;max-height:44px}\n'
      + '.result-row-name .project-venue-hint{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--rs-secondary);font:400 13px/20px var(--rs-font)}\n',
      '',
    )
    replaceExactlyOnce(
      '--theme-control:#e8e8ed;--theme-panel-close-bg:var(--theme-control);--theme-panel-close-color:var(--theme-text-secondary);--theme-accent:#007aff;',
      '--theme-control:#e8e8ed;--theme-accent:#007aff;',
    )
    replaceExactlyOnce(
      '\n/* Shared close control for panel headers; the hit target stays 44px in both themes. */\n.panel-close-control{display:flex;box-sizing:border-box;width:44px;min-width:44px;max-width:44px;height:44px;min-height:44px;max-height:44px;flex:0 0 44px;margin:0;padding:0;align-items:center;justify-content:center;border:0;border-radius:50%;background:var(--theme-panel-close-bg);color:var(--theme-panel-close-color);font-size:0;line-height:1}\n.panel-close-control::after{border:0}\n.panel-close-icon{position:relative;display:block;box-sizing:border-box;flex:0 0 20px;width:20px;height:20px}\n.panel-close-icon::before,.panel-close-icon::after{position:absolute;top:50%;left:50%;display:block;width:18px;height:2px;border-radius:2px;background:currentColor;content:"";transform:translate(-50%,-50%) rotate(45deg)}\n.panel-close-icon::after{transform:translate(-50%,-50%) rotate(-45deg)}\n',
      '',
    )
    const resultPanelMarker = '/* Shared only by result share and project-save panels. */'
    assert.equal(source.split(resultPanelMarker).length - 1, 1,
      'app.wxss must contain one reviewed result-subwindow style block')
    const resultPanelStart = source.indexOf(resultPanelMarker)
    const resultPanelBlock = source.slice(resultPanelStart)
    const projectSelectMarker = '/* Project selection keeps the search and actions visible while only the list scrolls. */'
    assert.equal(resultPanelBlock.split(projectSelectMarker).length - 1, 1,
      'app.wxss must contain one approved compact project-selection style block')
    const projectSelectStart = resultPanelBlock.indexOf(projectSelectMarker)
    const approvedProjectSelectBlock = resultPanelBlock.slice(projectSelectStart - 1)
    assert.equal(approvedProjectSelectBlock, APPROVED_PROJECT_SELECT_STYLE_BLOCK,
      'compact project-selection CSS changed beyond the approved responsive list rules')
    const frozenResultPanelBlock = resultPanelBlock.slice(0, projectSelectStart - 1)
    const resultPanelHash = crypto.createHash('sha256').update(frozenResultPanelBlock).digest('hex')
    assert.equal(resultPanelHash, RESULT_PANEL_CSS_SHA256,
      'shared result-subwindow CSS changed beyond the frozen approved styles')
    assert.equal(source[resultPanelStart - 1], '\n',
      'result-subwindow styles must start after the single approved line break')
    source = source.slice(0, resultPanelStart - 1)
  }
  source = withoutApprovedResultPanelRoles(relativePath, source)
  source = withoutApprovedDmxResultImageCopy(relativePath, source)
  source = withoutApprovedDmxProjectSelection(relativePath, source)
  source = withoutApprovedDevicePickerClasses(relativePath, source)
  if (relativePath === 'pages/dmx-layout/dmx-layout.wxml') {
    const currentScroll = '<scroll-view class="export-image-scroll" scroll-y enhanced show-scrollbar="{{false}}">'
    const frozenScroll = '<scroll-view class="export-image-scroll" style="height:{{(canvasWidth > 706 ? 654 : canvasWidth - 50) * exportCanvasHeight / exportCanvasWidth}}px;" scroll-y enhanced show-scrollbar="{{false}}">'
    assert.equal(source.split(currentScroll).length - 1, 1,
      '灯位图 export must retain exactly one flex scroll-view without an inline height')
    source = source.replace(currentScroll, frozenScroll)
  }
  return source
}

function buildNormalizedHashMap(traces) {
  const normalizedHashes = new Map()
  const addFileHash = (relativePath) => {
    const contents = fs.readFileSync(path.join(root, relativePath))
    const rawHash = crypto.createHash('sha256').update(contents).digest('hex')
    const lfContents = contents.toString('utf8').replace(/\r\n?/g, '\n')
    const normalizedContents = normalizeAuthorizedAnimationSource(relativePath, lfContents)
    const normalizedHash = crypto.createHash('sha256').update(normalizedContents).digest('hex')
    const previous = normalizedHashes.get(rawHash)
    assert.ok(previous === undefined || previous === normalizedHash,
      `conflicting canonical hash for ${relativePath}`)
    normalizedHashes.set(rawHash, normalizedHash)
  }
  addFileHash('app.json')
  traces.forEach((trace) => Object.keys(trace.summary.sources).forEach(addFileHash))
  return normalizedHashes
}

function normalizeTraceForDigest(value, normalizedHashes) {
  const escapedRoot = JSON.stringify(root).slice(1, -1)
  const normalizeString = (text) => {
    let normalized = text
    normalizedHashes.forEach((canonicalHash, rawHash) => {
      normalized = normalized.split(rawHash).join(canonicalHash)
    })
    return normalized
      .split(escapedRoot).join('<CHECKOUT_ROOT>')
      .split(root).join('<CHECKOUT_ROOT>')
  }

  if (typeof value === 'string') return normalizeString(value)
  if (Array.isArray(value)) return value.map((item) => normalizeTraceForDigest(item, normalizedHashes))
  if (value && typeof value === 'object') {
    const normalizedInput = Array.isArray(value.spawnCalls) && value.summary
      ? normalizeApprovedDevicePickerCompileInput(value)
      : value
    return Object.fromEntries(Object.entries(normalizedInput).map(([key, item]) => [
      normalizeString(key), normalizeTraceForDigest(item, normalizedHashes),
    ]))
  }
  return value
}

function evaluateModule(context, source, filename, moduleRequire) {
  const wrapper = vm.runInContext(
    `(function (exports, require, module, __filename, __dirname) {\n${source}\n})`,
    context,
    { filename, timeout: 10000 },
  )
  const module = { exports: {} }
  wrapper(module.exports, moduleRequire, module, filename, path.dirname(filename))
  return module.exports
}

function makeFixedDate() {
  const fixedMilliseconds = Date.parse(FIXED_NOW)
  return class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [fixedMilliseconds])) }
    static now() { return fixedMilliseconds }
  }
}

function makeOutputOverride(directory, scenario) {
  return path.posix.join(compileOutputRoot, directory, scenario)
}

function runEntry({ directory, sourcePath, source, scenario, spawnMode, override }) {
  const entryPath = path.join(root, 'tests', directory, 'compile.cjs')
  const entryDirectory = path.dirname(entryPath)
  const projectRoot = path.resolve(entryDirectory, '../..')
  const writes = []
  const directories = []
  const spawnCalls = []
  const consoleCalls = []
  const processMock = {
    env: override ? { DMX_COMPILE_OUTPUT_DIR: override } : {},
    exitCode: undefined,
  }
  const fsMock = new Proxy(fs, {
    get(target, property) {
      if (property === 'mkdirSync') return (directoryPath, options) => {
        directories.push({ path: path.resolve(directoryPath), options: clone(options) })
      }
      if (property === 'writeFileSync') return (filePath, contents, options) => {
        writes.push({ path: path.resolve(filePath), contents: String(contents), options: clone(options) })
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
  const childProcessMock = {
    spawnSync(exe, args, options) {
      const call = { exe, args: Array.from(args), options: clone(options) }
      spawnCalls.push(call)
      const commandName = path.basename(exe, '.exe')
      if (spawnMode === 'missing-wcc' && commandName === 'wcc') {
        return { status: null, error: { message: 'spawnSync ENOENT' }, stdout: undefined, stderr: undefined }
      }
      if (spawnMode === 'nonzero-wcsc' && commandName === 'wcsc') {
        return { status: 7, error: undefined, stdout: 'wcsc stdout failure fixture', stderr: 'wcsc stderr failure fixture' }
      }
      return { status: 0, error: undefined, stdout: `${commandName} stdout fixture`, stderr: '' }
    },
  }
  const context = vm.createContext({
    Buffer,
    Date: makeFixedDate(),
    process: processMock,
    console: { log(value) { consoleCalls.push(String(value)) } },
  })
  const builtins = {
    'node:fs': fsMock,
    'node:path': path,
    'node:crypto': crypto,
    'node:child_process': childProcessMock,
  }
  const builtinRequire = (specifier) => {
    assert.ok(Object.prototype.hasOwnProperty.call(builtins, specifier), `unexpected compiler tool dependency: ${specifier}`)
    return builtins[specifier]
  }
  let helperExports = null
  const entryRequire = (specifier) => {
    if (specifier !== '../helpers/dmx-compile.cjs') return builtinRequire(specifier)
    if (!helperExports) {
      const helperSource = fs.readFileSync(helperPath, 'utf8')
      helperExports = evaluateModule(context, helperSource, helperPath, builtinRequire)
    }
    return helperExports
  }
  evaluateModule(context, source, entryPath, entryRequire)

  const compileWrite = writes.find((write) => path.basename(write.path) === 'compile.json')
  const summary = compileWrite ? JSON.parse(compileWrite.contents) : null
  const trace = {
    directory,
    scenario,
    spawnMode,
    override: override || null,
    projectRoot,
    exitCode: processMock.exitCode ?? null,
    spawnCalls,
    directories,
    writes,
    consoleCalls,
    summary,
  }
  return trace
}

function runSuite(sourceKind) {
  const traces = []
  for (const directory of entryDirectories) {
    const relative = path.join('tests', directory, 'compile.cjs')
    const sourcePath = sourceKind === 'before'
      ? path.join(beforeRoot, relative)
      : path.join(root, relative)
    const source = fs.readFileSync(sourcePath, 'utf8')
    const overrideName = makeOutputOverride(directory, 'override-success')
    traces.push(runEntry({ directory, sourcePath, source, scenario: 'default-success', spawnMode: 'success' }))
    traces.push(runEntry({ directory, sourcePath, source, scenario: 'override-success', spawnMode: 'success', override: overrideName }))
    traces.push(runEntry({
      directory, sourcePath, source, scenario: 'missing-wcc', spawnMode: 'missing-wcc',
      override: makeOutputOverride(directory, 'missing-wcc'),
    }))
    traces.push(runEntry({
      directory, sourcePath, source, scenario: 'nonzero-wcsc', spawnMode: 'nonzero-wcsc',
      override: makeOutputOverride(directory, 'nonzero-wcsc'),
    }))
  }
  return traces
}

function expectedDmxRoutes() {
  const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  return [...(appConfig.pages || []), ...(appConfig.subPackages || []).flatMap((pkg) =>
    (pkg.pages || []).map((page) => path.posix.join(pkg.root, page)))].filter((entry) => /^pages\/dmx-/.test(entry))
}

function verifyTrace(trace) {
  const nativeRuntime = nativeRuntimeByDirectory[trace.directory]
  const entryDirectory = path.join(root, 'tests', trace.directory)
  const projectRoot = path.resolve(entryDirectory, '../..')
  const output = trace.override
    ? path.resolve(projectRoot, trace.override)
    : path.join(entryDirectory, 'evidence/compile')
  const summary = trace.summary
  assert.ok(summary, `${trace.directory}/${trace.scenario}: compile summary should be written`)
  assert.deepEqual(Object.keys(summary), [
    'runAt', 'registeredDmxPages', 'appJsonSha256', 'officialSourceCompilation',
    'nativeRuntime', 'physicalDevice', 'sources', 'results',
  ])
  assert.equal(summary.runAt, FIXED_NOW)
  assert.deepEqual(summary.registeredDmxPages, expectedDmxRoutes())
  assert.equal(summary.appJsonSha256, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'app.json'))).digest('hex'))
  assert.equal(summary.officialSourceCompilation, true)
  assert.equal(summary.nativeRuntime, nativeRuntime)
  assert.equal(summary.physicalDevice, 'NOT RUN')
  assert.equal(summary.results.length, 2)
  assert.deepEqual(trace.directories, [{ path: output, options: { recursive: true } }])
  assert.equal(trace.spawnCalls.length, 2, 'both compilers must run even if one fails')

  const [wcc, wcsc] = summary.results
  const expectedBinaryDirectory = 'E:/微信web开发者工具/resources/app.asar.unpacked/node_modules/wcc-exec'
  const wxmlOutput = path.join(output, 'wxml.compiled.txt')
  assert.equal(wcc.name, 'wcc')
  assert.equal(wcc.exe, path.join(expectedBinaryDirectory, 'wcc.exe'))
  assert.deepEqual(wcc.args.slice(0, 3), ['-d', '-o', wxmlOutput])
  assert.equal(wcsc.name, 'wcsc')
  assert.equal(wcsc.exe, path.join(expectedBinaryDirectory, 'wcsc.exe'))
  assert.deepEqual(wcsc.args.slice(0, 3), ['-js', '-pc', String(wcsc.args.length - 3)])
  assert.equal(Number(wcsc.args[2]), wcsc.args.length - 3)
  assert.equal(wcsc.args[2], '12', 'compiler includes the shared preview and both quick layout stylesheets')
  assert.equal(wcsc.args[4], 'pages/common/report-sheet.wxss')
  assert.equal(wcsc.args.slice(3).filter(file => file === 'pages/common/report-sheet.wxss').length, 1)
  for (const partial of ['quick-board', 'quick-panels']) {
    for (const [command, extension] of [[wcc, 'wxml'], [wcsc, 'wxss']]) {
      const source = `pages/dmx-layout/${partial}.${extension}`
      assert.equal(command.args.slice(3).filter(file => file === source).length, 1, source)
    }
  }
  assert.equal(wcsc.args.slice(3).filter(file => file === 'styles/result-actions.wxss').length, 1)
  const toolUiTokensStyle = 'styles/tool-ui-tokens.wxss'
  assert.equal(wcsc.args.slice(3).filter((file) => file === toolUiTokensStyle).length, 1,
    'DMX compiler must include exactly one shared token stylesheet')
  assert.equal(wcsc.args[10], toolUiTokensStyle,
    'shared token stylesheet must follow the shared picker stylesheet')
  assert.ok(Object.hasOwn(summary.sources, toolUiTokensStyle),
    'compiler summary must record the shared token stylesheet source hash')
  assert.equal(wcsc.args.slice(3).filter((file) => file === 'styles/device-picker-shared.wxss').length, 1,
    'DMX compiler must include exactly one shared picker stylesheet')
  assert.equal(wcsc.args[9], 'styles/device-picker-shared.wxss',
    'shared picker stylesheet must follow the page theme stylesheet')
  assert.ok(wcc.args.length > 3)
  assert.ok(wcsc.args.length > 3)
  assert.ok(wcc.args.slice(3).every((file) => file.endsWith('.wxml')))
  assert.ok(wcsc.args.slice(3).every((file) => file.endsWith('.wxss')))
  assert.ok(wcc.args.slice(3).every((file) => Object.hasOwn(summary.sources, file)))
  assert.ok(wcsc.args.slice(3).every((file) => Object.hasOwn(summary.sources, file)))
  for (const [file, expectedHash] of Object.entries(summary.sources)) {
    assert.equal(expectedHash, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex'), `${file} input hash changed`)
  }
  assert.ok(wcc.args.slice(3).some((file) => expectedDmxRoutes().some((route) => file === `${route}.wxml`)))
  assert.ok(wcsc.args.slice(3).some((file) => expectedDmxRoutes().some((route) => file === `${route}.wxss`)))

  trace.spawnCalls.forEach((call, index) => {
    const command = summary.results[index]
    assert.equal(call.exe, command.exe)
    assert.deepEqual(call.args, command.args)
    assert.deepEqual(call.options, {
      cwd: projectRoot, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024,
    })
  })

  const expectedWrites = [
    path.join(output, 'wcc.stdout.txt'), path.join(output, 'wcc.stderr.txt'),
    path.join(output, 'wcsc.stdout.txt'), path.join(output, 'wcsc.stderr.txt'),
    path.join(output, 'compile.json'),
  ]
  assert.deepEqual(trace.writes.map((write) => write.path), expectedWrites)
  assert.equal(trace.writes.find((write) => write.path.endsWith('compile.json')).contents, trace.consoleCalls[0])
  assert.equal(trace.consoleCalls.length, 1)
  assert.equal(trace.consoleCalls[0], JSON.stringify(summary, null, 2))

  if (trace.spawnMode === 'success') {
    assert.equal(trace.exitCode, null)
    assert.deepEqual(summary.results.map((result) => [result.exitCode, result.error, result.stdoutBytes]), [
      [0, null, Buffer.byteLength('wcc stdout fixture')],
      [0, null, Buffer.byteLength('wcsc stdout fixture')],
    ])
    assert.deepEqual(trace.writes.map((write) => write.contents), [
      'wcc stdout fixture', '', 'wcsc stdout fixture', '', trace.writes[4].contents,
    ])
  } else if (trace.spawnMode === 'missing-wcc') {
    assert.equal(trace.exitCode, 1)
    assert.deepEqual(summary.results.map((result) => [result.exitCode, result.error]), [
      [null, 'spawnSync ENOENT'], [0, null],
    ])
    assert.equal(trace.writes[0].contents, '')
    assert.equal(trace.writes[1].contents, '')
  } else {
    assert.equal(trace.exitCode, 1)
    assert.deepEqual(summary.results.map((result) => [result.exitCode, result.error, result.stderr]), [
      [0, null, ''], [7, null, 'wcsc stderr failure fixture'],
    ])
    assert.equal(trace.writes[2].contents, 'wcsc stdout failure fixture')
    assert.equal(trace.writes[3].contents, 'wcsc stderr failure fixture')
  }
}

function main() {
  if (process.argv.includes('--capture-before')) {
    const beforeTraces = runSuite('before')
    beforeTraces.forEach(verifyTrace)
    const beforeHash = digest(beforeTraces)
    fs.mkdirSync(path.dirname(tracePath), { recursive: true })
    fs.writeFileSync(tracePath, `${JSON.stringify(beforeTraces, null, 2)}\n`)
    process.stdout.write(`captured ${beforeHash} to ${path.relative(root, tracePath)}\n`)
    return
  }
  verifyApprovedDmxDevicePickerChanges()
  const traces = runSuite('current')
  traces.forEach(verifyTrace)
  const traceHash = digest(traces)
  if (process.argv.includes('--compare-before')) {
    const beforeTraces = runSuite('before')
    beforeTraces.forEach(verifyTrace)
    assert.deepEqual(traces, beforeTraces, 'compiler commands, summaries, output files, and exit codes changed from before')
    process.stdout.write(`PASS --compare-before ${traceHash}\n`)
    return
  }
  const normalizedHashes = buildNormalizedHashMap(traces)
  const normalizedTraceHash = digest(normalizeTraceForDigest(traces, normalizedHashes))
  assert.equal(normalizedTraceHash, FROZEN_TRACE_SHA256,
    `DMX compile entry contract changed: ${normalizedTraceHash}`)
  process.stdout.write(`PASS DMX compile entry contract ${normalizedTraceHash}\n`)
}

main()
