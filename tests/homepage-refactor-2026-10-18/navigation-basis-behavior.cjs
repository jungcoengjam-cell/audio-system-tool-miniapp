'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../..')
const app = require(path.join(root, 'app.json'))
const { MODULES } = require(path.join(root, 'utils/records'))
const registry = require(path.join(root, 'utils/tool-registry'))
const navigation = require(path.join(root, 'utils/primary-navigation'))

function pageAvailable(route) {
  const normalized = route.replace(/^\//, '')
  if (app.pages.includes(normalized)) return true
  return app.subPackages.some((pack) => normalized === `${pack.root}/${pack.pages.find((page) => `${pack.root}/${page}` === normalized)?.split('/').pop()}`)
}

assert.deepEqual(app.tabBar.list.map(({ text }) => text), ['工具', '项目', '依据'])
assert.deepEqual(app.tabBar.list.map(({ pagePath }) => `/${pagePath}`), navigation.PRIMARY_TABS.map(({ route }) => route))
assert.equal(app.pages[0], 'pages/tools/tools', 'ordinary app launch opens the tools tab')
assert.equal(app.tabBar.list[2].pagePath, 'pages/index/index', 'the established index route remains the basis tab')
assert.ok(app.pages.includes('pages/settings/settings'))
assert.ok(pageAvailable('/pages/basis/detail'))
assert.ok(!pageAvailable('/pages/projects/favorite-detail'), '收藏仅在列表直达工具或展开历史结果')
assert.ok(app.pages.includes('pages/projects/recovery'))
assert.ok(pageAvailable('/pages/records/project'))
assert.ok(!app.subPackages.some(({ root }) => root === 'pages/project-wiring'), 'retired project wiring package is not registered')
assert.ok(pageAvailable('/pages/records/report'))
assert.deepEqual(app.subPackages.find(({ root }) => root === 'pages/records').pages, ['project', 'report'],
  'project and report routes keep their paths while loading from the records subpackage')

assert.deepEqual(registry.CATEGORY_FILTERS, ['全部', '布线', '音频', '视频', '灯光', '中控', '资料'])
assert.equal(registry.getTools().length, 10)
assert.deepEqual(registry.getTools().map(({ id }) => id), [
  'audioWiring', 'cable', 'gainStructure', 'limiter', 'spl', 'camera', 'ledScreen', 'dmxAddress',
  'controlProtocol', 'productLibrary',
])
assert.equal(new Set(registry.getTools().map(({ id }) => id)).size, 10)
assert.deepEqual(registry.getTools('布线').map(({ id }) => id), ['audioWiring', 'cable'])
assert.equal(registry.getTools().at(-1).id, 'productLibrary', '产品资料库始终位于工具目录末尾')
assert.deepEqual(registry.getTools('资料').map(({ id }) => id), ['productLibrary'])
assert.equal(registry.getTool('productLibrary').title, '产品资料库')
assert.equal(registry.getTool('productLibrary').path, '/pages/products/library')
assert.equal(Object.hasOwn(registry.getTool('productLibrary'), 'basis'), false)
assert.equal(registry.getBasisTool('productLibrary'), null)
for (const category of registry.CATEGORY_FILTERS.slice(1)) {
  assert.ok(registry.getTools(category).length > 0, `${category} must have at least one tool`)
  assert.ok(registry.getTools(category).every((tool) => tool.category === category))
}
for (const tool of registry.getTools()) {
  assert.ok(pageAvailable(tool.path), `${tool.id} route must exist in app.json: ${tool.path}`)
  if (MODULES[tool.id]) assert.equal(tool.path, MODULES[tool.id].path, `${tool.id} must reuse records registry route`)
}
assert.equal(registry.getTool('controlProtocol').path, '/pages/control-protocol/detail')
assert.equal(registry.getTool('projectWiring'), null)
assert.equal(fs.existsSync(path.join(root, 'pages/project-wiring')), false)
assert.equal(registry.getTool('unknown'), null)

const basisTools = registry.getBasisTools()
assert.deepEqual(basisTools.map(({ id }) => id), ['cable', 'gainStructure', 'limiter', 'spl', 'camera', 'ledScreen'])
for (const item of basisTools) assert.equal(item.path, `/pages/basis/detail?tool=${item.id}`)
const { buildBasisPresentation } = require(path.join(root, 'pages/basis/presentation'))
for (const tool of registry.BASIS_TOOLS) {
  const view = buildBasisPresentation(tool)
  assert.equal(view.article.what, tool.basis.what, `${tool.id} article introduction is preserved`)
  assert.equal(view.article.figure.src, `/pages/basis/assets/${tool.id}.svg`, `${tool.id} article uses its source SVG`)
  assert.equal(view.article.figure.fallbackSrc, `/pages/basis/assets/${tool.id}.png`, `${tool.id} article retains its PNG fallback`)
  assert.equal(view.article.inputRows.map(({ label, separator, meaning, ending }) => `${label}${separator}${meaning}${ending}`).join(''),
    tool.basis.inputs, `${tool.id} article parameter text remains complete`)
  assert.equal(view.article.methodSections.map(({ text }) => text).join(''), tool.basis.method,
    `${tool.id} article method sections preserve every source character`)
  assert.equal(view.article.limitRows.map(({ segments }) => segments.map(({ text }) => text).join('')).join(''), tool.basis.limits,
    `${tool.id} article boundary notes remain complete`)
  assert.equal(view.article.sourceRows.map(({ segments }) => segments.map(({ text }) => text).join('')).join(''),
    tool.basis.sourceSummary, `${tool.id} article source copy remains complete`)
}
const ledInputs = registry.getBasisTool('ledScreen').basis.inputs
assert.match(ledInputs, /上下预留和观看距离：m；包边：cm\/边；单元尺寸：mm；内部统一换算为 m 计算/)
assert.match(ledInputs, /目标画面比例；点间距 P：mm。输出净屏和包边尺寸：m/)
const ledForm = fs.readFileSync(path.join(root, 'pages/led-screen/led-screen.wxml'), 'utf8')
const ledScript = fs.readFileSync(path.join(root, 'pages/led-screen/led-screen.js'), 'utf8')
const frameField = ledForm.split(/\r?\n/).find((line) => line.includes('<template is="led-number-field"')
  && line.includes("field: 'frameWidthText'")) || ''
assert(frameField.includes('value: frameWidthText') && frameField.includes("label: '包边（每边）'")
  && frameField.includes("unit: 'cm'") && frameField.includes('fieldErrors'),
  'the frame width field retains its label, value, errors and centimetre unit')
assert.match(ledForm, /<template name="led-number-field">[\s\S]*?<view class="field-label">\{\{label\}\}<\/view>[\s\S]*?<text class="\{\{unit == 'cm' \? 'field-unit-centimeters' : ''\}\}">\{\{unit\}\}<\/text>/)
assert.match(ledForm, /<view wx:if="\{\{fieldErrors\[field\]\}\}" class="field-error-text">\{\{fieldErrors\[field\]\}\}<\/view>/)
assert.match(ledScript, /unitWidthMm/)
assert.match(ledScript, /unitHeightMm/)
assert.match(ledScript, /frameWidthMeters: frameWidthCm === null \? NaN : frameWidthCm \/ 100/)

const moduleUtils = new Map()
for (const tool of registry.BASIS_TOOLS) {
  const basis = tool.basis
  for (const field of ['subject', 'summary', 'what', 'method', 'inputs', 'sourceSummary', 'limits']) {
    assert.ok(typeof basis[field] === 'string' && basis[field].trim(), `${tool.id}.${field} must have user-facing copy`)
  }
  assert.ok(!/(?:utils|data)\/[\w./-]+/.test(basis.sourceSummary), `${tool.id} source UI must not show implementation paths`)
  assert.ok(Array.isArray(basis.sourceFiles) && basis.sourceFiles.length > 0, `${tool.id} needs an internal audit mapping`)
  for (const source of basis.sourceFiles) {
    const [relativePath, detail = ''] = source.split(' · ')
    assert.ok(fs.existsSync(path.join(root, relativePath)), `${tool.id} audit source exists: ${relativePath}`)
    if (relativePath.startsWith('utils/')) {
      let exports = moduleUtils.get(relativePath)
      if (!exports) {
        exports = require(path.join(root, relativePath))
        moduleUtils.set(relativePath, exports)
      }
      const functionNames = detail.match(/[A-Za-z][A-Za-z0-9]*(?=\s*(?:\/|$))/g) || []
      for (const name of functionNames) assert.equal(typeof exports[name], 'function', `${relativePath} exports ${name}`)
    }
  }
}

const camera = registry.getBasisTool('camera').basis
assert.match(camera.method, /8 个三维角点/)
assert.match(camera.method, /4 个角点/)
assert.match(camera.method, /每个候选距离都会重算俯仰与投影/)
assert.match(camera.limits, /水平角时只算水平约束并明确标注未完成垂直校核/)
assert.match(camera.sourceSummary, /镜头说明书/)
assert.match(registry.getBasisTool('gainStructure').basis.sourceSummary, /用户设备实测/)
assert.match(registry.getBasisTool('limiter').basis.sourceSummary, /不适用于所有 DSP/)
assert.match(registry.getBasisTool('cable').basis.method, /S ≥ P × L × 5/)
assert.match(registry.getBasisTool('cable').basis.method, /单程距离/)

const toolWxml = fs.readFileSync(path.join(root, 'pages/tools/tools.wxml'), 'utf8')
assert.match(toolWxml, /button wx:for="\{\{tools\}\}"/)
assert.match(toolWxml, /aria-label="打开\{\{item.title\}\}，\{\{item.subtitle\}\}"/)
assert.doesNotMatch(toolWxml, /home-tool-subtitle/)
const basisWxml = fs.readFileSync(path.join(root, 'pages/basis/detail.wxml'), 'utf8')
assert.doesNotMatch(basisWxml, /sourceFiles/)
for (const field of ['what', 'method', 'inputs', 'sourceSummary', 'limits']) {
  assert.match(basisWxml, new RegExp(`data-basis-field="${field}"`), `single article exposes ${field} for content-preservation checks`)
}
assert.match(basisWxml, /article\.figure/)
assert.match(basisWxml, /article\.inputRows/)
assert.match(basisWxml, /article\.methodSections/)
assert.match(basisWxml, /article\.limitRows/)
assert.match(basisWxml, /article\.sourceRows/)
assert.match(basisWxml, /data-basis-formula-id="\{\{segment\.id\}\}"/)
assert.match(basisWxml, /\{\{segment\.displayText\}\}/)
const basisArticleOrder = ['what', 'inputs', 'method', 'limits', 'sourceSummary']
  .map((field) => basisWxml.indexOf(`data-basis-field="${field}"`))
const basisFigurePosition = basisWxml.indexOf('src="{{figureSrc}}"')
assert(basisArticleOrder.every((position, index) => position >= 0 && (index === 0 || position > basisArticleOrder[index - 1])),
  'the single article keeps the requested purpose, parameters, method, limits and source order')
assert(basisFigurePosition > basisArticleOrder[0] && basisFigurePosition < basisArticleOrder[1],
  'the article figure follows the introduction and precedes parameters')
assert.doesNotMatch(basisWxml, /data-reading-tab|data-reading-panel|activeTab|selectReadingTab|basis-detail-tabs|basis-detail-tab-active/)
assert.doesNotMatch(basisWxml, /toggleFullExplanation|basis-full-toggle|disclosure-motion/)
const basisIndexWxml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8')
assert.match(basisIndexWxml, /wx:for="\{\{basisGroups\}\}"/)
assert.match(basisIndexWxml, /wx:for="\{\{[A-Za-z][\w]*\.tools\}\}"/)
assert.match(basisIndexWxml, /\{\{[A-Za-z][\w]*\.category\}\}/)
assert.match(basisIndexWxml, /\{\{tool\.title\}\}/)
assert.match(basisIndexWxml, /url="\{\{tool\.path\}\}"[^>]*aria-label="查看\{\{tool\.title\}\}计算依据"/)
assert.doesNotMatch(basisIndexWxml, /home-basis-summary|\{\{tool\.summary\}\}/, 'directory rows omit subtitles')
assert.doesNotMatch(basisIndexWxml, /sourceFiles|utils\/|data\//)
const toolsWxss = fs.readFileSync(path.join(root, 'pages/tools/tools.wxss'), 'utf8')
const basisWxss = fs.readFileSync(path.join(root, 'pages/basis/detail.wxss'), 'utf8')
const basisIndexWxss = fs.readFileSync(path.join(root, 'pages/index/index.wxss'), 'utf8')
const settingsWxss = fs.readFileSync(path.join(root, 'pages/settings/settings.wxss'), 'utf8')
const aboutWxss = fs.readFileSync(path.join(root, 'pages/settings/about.wxss'), 'utf8')
const settingsWxml = fs.readFileSync(path.join(root, 'pages/settings/settings.wxml'), 'utf8')
const homeSharedWxss = fs.readFileSync(path.join(root, 'styles/homepage.wxss'), 'utf8')
assert.match(homeSharedWxss, /max-width:\s*340px/)
assert.match(settingsWxss, /\.settings-tool-row,\.settings-links-panel \.settings-link-row\{[^}]*width:100%[^}]*min-height:56px/,
  'settings rows span the screen and retain a usable touch area')
assert.match(settingsWxss, /\.settings-tool-group-disabled \.settings-tool-icon\{[^}]*grayscale\(1\)/)
for (const source of [basisWxss, basisIndexWxss]) assert.match(source, /max-width:\s*374px/)
assert.match(basisWxss, /\.basis-formula-text\{[^}]*white-space:normal/)
assert.match(basisWxss, /\.basis-method-step\+\.basis-method-step/)
assert.match(basisWxss, /@media\s*\(max-width:374px\)\{[\s\S]*?\.basis-method-copy\{margin-left:0\}/,
  'the narrow layout gives long calculation formulas the full article width')
assert.match(basisIndexWxss, /\.home-basis-row\{[^}]*min-height:56px[^}]*align-items:center/)
assert.match(basisIndexWxss, /\.home-basis-title\{[^}]*overflow-wrap:anywhere/)
assert.doesNotMatch(basisIndexWxss, /\.home-basis-summary\{/)
assert.match(basisIndexWxml, /home-basis-icon home-basis-icon-\{\{tool\.id\}\}/)
for (const id of ['cable', 'gainStructure', 'limiter', 'spl', 'camera', 'ledScreen']) {
  assert.match(basisIndexWxss, new RegExp(`\\.home-basis-icon-${id}\\{background-image:url\\("data:image/svg\\+xml,`))
}
assert.match(basisIndexWxss, /@media\s*\(prefers-color-scheme:\s*dark\)/)
assert.doesNotMatch(basisIndexWxss, /\.\/basis-icons\//)
assert.match(basisWxss, /\.basis-figure\{[^}]*width:100%/)
assert.doesNotMatch(basisWxss, /\.basis-detail-tabs|\.basis-detail-tab-active/)
for (const selector of ['.basis-category-group', '.basis-category-title']) {
  assert([basisIndexWxss, homeSharedWxss].some((source) => source.includes(selector)),
    `${selector} has a matching category style`)
}
assert.match(settingsWxss, /\.settings-tool-group-disabled \.settings-tools-panel\{[^}]*background:var\(--theme-surface-muted\)/)
assert.match(settingsWxss, /\.home-page\.settings-page\{[^}]*background:var\(--theme-page-bg\)/)
assert.match(aboutWxss, /\.home-page\.about-page\{[^}]*background:var\(--theme-page-bg\)/)
assert.match(settingsWxss, /\.settings-group-dot\{[^}]*background:#249a53/)
assert.match(settingsWxml, /<switch\b[^>]*color="#249a53"[^>]*bindchange="onToolVisibilityChange"/)
assert.match(settingsWxml, /<button\b[^>]*class="settings-link-row"[^>]*open-type="feedback"/)
assert.match(settingsWxss, /\.settings-chevron::after\{[^}]*border-top:1\.5px solid currentColor;border-right:1\.5px solid currentColor/)
const settingsPressed = settingsWxss.match(/\.settings-links-panel \.settings-link-pressed\{([^}]*)\}/)?.[1] || ''
assert(settingsPressed.includes('background:') && !/transform|scale/.test(settingsPressed),
  'settings rows show a pressed background without scaling')
assert.doesNotMatch(toolWxml, /home-library-card/)
assert.doesNotMatch(toolsWxss, /home-library-card|home-library-title/)
assert.match(toolWxml, /item\.id === 'productLibrary'[\s\S]*?home-tool-title-line">产品<\/view><view class="home-tool-title-line">资料库/)

const framing = require(path.join(root, 'utils/camera-framing'))
const fov = require(path.join(root, 'utils/camera-fov'))
const groundOptions = { widthMeters: 4, depthMeters: 6, subjectHeightMeters: 2.2, marginRatio: 0.1 }
const groundPlacement = fov.calculateGroundAreaPlacement({ horizontalFov: 90, verticalFov: 60, diagonalFov: 100 }, groundOptions)
assert.equal(groundPlacement.framingVersion, 2)
assert.equal(groundPlacement.worldDimensions.depth, 6)
assert.equal(groundPlacement.worldDimensions.top, 2.2)
assert.ok(groundPlacement.coverageVerified)
const groundCorners = framing.targetCorners({ distance: groundPlacement.primaryDistanceMeters, width: 4, depth: 6, top: 2.2 })
assert.equal(groundCorners.length, 8)
assert.ok(groundPlacement.requiredHorizontalFov <= groundPlacement.horizontalFov)
assert.ok(groundPlacement.requiredVerticalFov <= groundPlacement.verticalFov)
const planeCorners = framing.targetCorners({ distance: 5, width: 4, bottom: 0.5, top: 3 })
assert.equal(planeCorners.length, 4)

let appDefinition
globalThis.App = (definition) => { appDefinition = definition }
require(path.join(root, 'app.js'))
function launchApp(options) {
  const appState = { globalData: { primaryNavigation: { launchPath: '', restoreAllowed: false, restoreChecked: true } } }
  appDefinition.onLaunch.call(appState, options)
  return appState
}

const saved = new Map([
  ['audioTool.activeProject.v1', 'project-17'],
  ['audioTool.cable.preferences', { distance: '120', conductor: 'copper' }],
])
let appState = launchApp({ path: 'pages/tools/tools', scene: 1001 })
const switchCalls = []
globalThis.getApp = () => appState
globalThis.wx = {
  getStorageSync: (key) => saved.get(key),
  setStorageSync: (key, value) => saved.set(key, value),
  switchTab: ({ url }) => switchCalls.push(url),
}
assert.deepEqual(appState.globalData.primaryNavigation, {
  launchPath: 'pages/tools/tools', restoreAllowed: false, restoreChecked: true,
})
assert.equal(navigation.activatePrimaryTab('tools'), true, 'first ordinary default launch remains on tools')
assert.deepEqual(switchCalls, [])
assert.equal(saved.get(navigation.STORAGE_KEY), 'tools')
assert.equal(navigation.activatePrimaryTab('projects'), true, 'a user-selected tab is still recorded')
assert.equal(saved.get(navigation.STORAGE_KEY), 'projects')
assert.equal(navigation.activatePrimaryTab('projects'), true, 'returning to the selected tab is not redirected')
assert.deepEqual(switchCalls, [])

saved.set(navigation.STORAGE_KEY, 'basis')
appState = launchApp({ path: 'pages/tools/tools', scene: 1005 })
switchCalls.length = 0
assert.equal(navigation.activatePrimaryTab('tools'), true, 'every ordinary default launch stays on tools')
assert.deepEqual(switchCalls, [], 'the previously selected tab is not restored on launch')
assert.equal(saved.get(navigation.STORAGE_KEY), 'tools', 'the active tools tab is recorded after launch')
assert.equal(navigation.activatePrimaryTab('basis'), true)
assert.equal(saved.get(navigation.STORAGE_KEY), 'basis')
assert.equal(navigation.activatePrimaryTab('projects'), true)
assert.equal(navigation.activatePrimaryTab('projects'), true, 'returning from another page keeps the selected tab')
assert.deepEqual(switchCalls, [])

saved.set(navigation.STORAGE_KEY, 'basis')
appState = launchApp({ path: 'pages/camera/camera', scene: 1007 })
switchCalls.length = 0
assert.equal(appState.globalData.primaryNavigation.restoreAllowed, false, 'calculator deep links disable tab restoration')
assert.equal(appState.globalData.primaryNavigation.restoreChecked, true)
assert.equal(navigation.activatePrimaryTab('projects'), true, 'the first user tab after a calculator deep link is honored')
assert.deepEqual(switchCalls, [])
assert.equal(saved.get(navigation.STORAGE_KEY), 'projects')
assert.equal(navigation.activatePrimaryTab('basis'), true)
assert.equal(navigation.activatePrimaryTab('projects'), true, 'tab returns after a deep link do not replay launch restoration')
assert.deepEqual(switchCalls, [])

for (const [launchPath, selectedTab, expectedSaved] of [
  ['pages/projects/projects', 'projects', 'projects'],
  ['pages/index/index', 'basis', 'basis'],
]) {
  saved.set(navigation.STORAGE_KEY, 'basis')
  appState = launchApp({ path: launchPath, scene: 1007 })
  switchCalls.length = 0
  assert.equal(appState.globalData.primaryNavigation.restoreAllowed, false, `${launchPath} explicit launch disables restoration`)
  assert.equal(navigation.activatePrimaryTab(selectedTab), true, `${selectedTab} explicit launch is honored`)
  assert.deepEqual(switchCalls, [])
  assert.equal(saved.get(navigation.STORAGE_KEY), expectedSaved)
}

saved.set(navigation.STORAGE_KEY, 'basis')
appState = launchApp({ path: 'pages/tools/tools?source=share', query: { source: 'share' }, scene: 1007 })
switchCalls.length = 0
assert.equal(appState.globalData.primaryNavigation.restoreAllowed, false, 'a parameterized tools deep link is not treated as an ordinary launch')
assert.equal(navigation.activatePrimaryTab('tools'), true)
assert.deepEqual(switchCalls, [])
assert.equal(saved.get(navigation.STORAGE_KEY), 'tools')

assert.equal(navigation.initializePrimaryNavigation({}).restoreAllowed, false, 'missing launch path fails closed')
assert.equal(navigation.initializePrimaryNavigation({ path: 'pages/tools/tools', scene: 9999 }).restoreAllowed, false, 'ordinary launch never restores a previously selected tab')

saved.set(navigation.STORAGE_KEY, 'legacy-page-route')
appState = launchApp({ path: 'pages/tools/tools', scene: 1001 })
switchCalls.length = 0
assert.equal(navigation.activatePrimaryTab('tools'), true)
assert.deepEqual(switchCalls, [])
assert.equal(saved.get(navigation.STORAGE_KEY), 'tools', 'invalid preference safely falls back to the tools tab')
assert.equal(saved.get('audioTool.activeProject.v1'), 'project-17')
assert.deepEqual(saved.get('audioTool.cable.preferences'), { distance: '120', conductor: 'copper' })
assert.equal(navigation.normalizeLaunchPath('/pages/camera/camera?tool=test'), 'pages/camera/camera')

let detailPage
globalThis.Page = (definition) => { detailPage = definition }
require(path.join(root, 'pages/basis/detail.js'))
let basisPageData = {}
detailPage.onLoad.call({ setData: (values) => { basisPageData = { ...basisPageData, ...values } } }, { tool: 'limiter' })
assert.equal(basisPageData.basisTool.path, registry.getBasisTool('limiter').path)
assert.equal(basisPageData.article.what, registry.getBasisTool('limiter').basis.what)
assert.equal(basisPageData.article.methodSections.map(({ text }) => text).join(''), registry.getBasisTool('limiter').basis.method)
assert.equal(basisPageData.article.inputRows.map(({ label, separator, meaning, ending }) => `${label}${separator}${meaning}${ending}`).join(''),
  registry.getBasisTool('limiter').basis.inputs)
assert.equal(basisPageData.article.figure.src, '/pages/basis/assets/limiter.svg')
let backCalls = 0
let navigateCalls = 0
globalThis.getCurrentPages = () => [{ route: 'pages/limiter/limiter' }, { route: 'pages/basis/detail' }]
globalThis.wx.navigateBack = ({ delta }) => { backCalls = delta }
globalThis.wx.navigateTo = () => { navigateCalls += 1 }
detailPage.openTool.call({ data: basisPageData })
assert.equal(backCalls, 1, 'opening the calculator from its basis detail returns to the existing calculator instance')
assert.equal(navigateCalls, 0)

let settingsPage
globalThis.Page = (definition) => { settingsPage = definition }
require(path.join(root, 'pages/settings/settings.js'))
let settingsRoute
globalThis.wx.navigateTo = (options) => { settingsRoute = options.url }
const settingsInstance = { ...settingsPage, data: { ...settingsPage.data }, setData(values) { Object.assign(this.data, values) } }
saved.set('audioTool.spl.coverage.preferences', { coverage: { length: 8 } })
saved.set('audioTool.projects.v1', [{ id: 'project-17' }])
saved.set('audioTool.favorites.v1', [{ id: 'favorite-1' }])
const beforeSettings = structuredClone(saved)
settingsInstance.onShow()
assert.equal(typeof settingsInstance.resetPreferences, 'undefined')
settingsInstance.openAbout()
assert.equal(settingsRoute, '/pages/settings/about')
assert.deepEqual(saved, beforeSettings, 'opening settings and about preserves calculator, project and navigation data')

const toolRow = settingsWxml.match(/<view\b[^>]*class="settings-tool-row"[^>]*>/)?.[0]
assert.ok(toolRow, 'tool rows use a view container')
assert.doesNotMatch(toolRow, /(?:bind|catch):?tap\s*=/, 'tool rows do not toggle on tap')

console.log('navigation-basis-behavior: all checks passed')
