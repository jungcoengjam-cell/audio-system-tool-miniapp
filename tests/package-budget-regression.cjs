'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { SOURCE_BUDGETS, assessSource, measureSource } = require('./release-check/source-budget.cjs')
const { LIMITS, assessCompiled, buildPreloadBySource } = require('./release-check/compiled-budget.cjs')
const baselinePath = path.join(__dirname, 'release-check/budget-baseline.json')
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
const frozenBaseline = fs.readFileSync(baselinePath)
const clone = (value) => structuredClone(value)

function checkFixedBaselineIntegrity() {
  const source = baseline.source
  assert(source && source.files && Object.keys(source.files).length > 0, 'release baseline holds per-file source sizes')
  assert.equal(Object.values(source.files).reduce((sum, bytes) => sum + bytes, 0), source.total,
    'normalized source baseline equals its immutable per-file snapshot')
  assert.equal(Object.values(baseline.compiled.packages).reduce((sum, bytes) => sum + bytes, 0), baseline.compiled.total,
    'compiled baseline equals the sum of registered packages')
  assert(baseline.app.pages.length > 0 && baseline.app.subPackages.length > 0,
    'release baseline includes the page roots required to classify historical preloads')
  assert(baseline.app.preloadRule && typeof baseline.app.preloadRule === 'object',
    'release baseline stores the historical preload configuration')
}

function makeInfo(packages) {
  const total = Object.values(packages).reduce((sum, bytes) => sum + bytes, 0)
  return { size: { total, packages: [{ name: 'TOTAL', size: total }, ...Object.entries(packages).map(([name, size]) => ({
    name: name === 'main' ? 'main' : `/${name}/`, size,
  }))] } }
}

function checkCompiledBoundaries() {
  const app = clone(baseline.app)
  const sizes = clone(baseline.compiled.packages)
  const ordinary = assessCompiled(makeInfo(sizes), app, baseline)
  assert.deepEqual(ordinary.blocks, [])
  assert(ordinary.lines.some((line) => line.includes(baseline.version)), 'report identifies the release baseline')

  const preloadApp = {
    pages: ['pages/home', 'pages/project'],
    subPackages: [
      { root: 'pages/a', pages: ['page'] },
      { root: 'pages/b', pages: ['page'] },
      { root: 'pages/c', pages: ['page'] },
    ],
    preloadRule: {
      'pages/home': { network: 'wifi', packages: ['pages/a', 'pages/b'] },
      'pages/project': { network: 'wifi', packages: ['pages/a', 'pages/c'] },
      'pages/a/page': { network: 'wifi', packages: ['pages/c'] },
      'pages/b/page': { network: 'wifi', packages: ['pages/c'] },
    },
  }
  const preloadSizes = new Map([['main', 100], ['pages/a', 50], ['pages/b', 60], ['pages/c', 70]])
  const preloadGroups = buildPreloadBySource(preloadApp, preloadSizes)
  assert.deepEqual(Object.keys(preloadGroups).sort(), ['main', 'pages/a', 'pages/b'])
  assert.deepEqual(preloadGroups.main.packages, ['pages/a', 'pages/b', 'pages/c'])
  assert.equal(preloadGroups.main.bytes, 180, 'targets across same-source pages count once')
  assert.equal(preloadGroups['pages/a'].bytes, 70)
  assert.equal(preloadGroups['pages/b'].bytes, 70)
  assert(preloadGroups.main.bytes + preloadGroups['pages/a'].bytes + preloadGroups['pages/b'].bytes > 200,
    'different preload source groups remain independent and do not trigger a global sum')

  assert.throws(() => buildPreloadBySource({
    ...preloadApp,
    preloadRule: { 'pages/b/not-registered': { network: 'wifi', packages: ['pages/c'] } },
  }, preloadSizes), /preloadRule 来源页未在 app\.json 注册/,
  'a subpackage root prefix does not make an unregistered page a valid preload source')

  const atMainWarning = { ...sizes, main: LIMITS.main.warning }
  assert(assessCompiled(makeInfo(atMainWarning), app, baseline).warnings.some((line) => line.includes('主包')))
  const atSubWarning = { ...sizes, 'pages/audio-wiring': LIMITS.subPackage.warning }
  assert(assessCompiled(makeInfo(atSubWarning), app, baseline).warnings.some((line) => line.includes('pages/audio-wiring')))
  const atMainReview = { ...sizes, main: LIMITS.main.review }
  const reviewedMain = assessCompiled(makeInfo(atMainReview), app, baseline)
  assert(reviewedMain.reviews.some((line) => line.includes('主包')))
  assert.deepEqual(reviewedMain.blocks, [])
  const atCap = { ...sizes, main: 2 * 1024 * 1024 }
  assert.deepEqual(assessCompiled(makeInfo(atCap), app, baseline).blocks, [])
  const overCap = { ...atCap, main: atCap.main + 1 }
  assert(assessCompiled(makeInfo(overCap), app, baseline).blocks.some((line) => line.includes('主包')))
  const atSubCap = { ...sizes, 'pages/audio-wiring': 2 * 1024 * 1024 }
  assert.deepEqual(assessCompiled(makeInfo(atSubCap), app, baseline).blocks, [])
  const overSubCap = { ...atSubCap, 'pages/audio-wiring': atSubCap['pages/audio-wiring'] + 1 }
  assert(assessCompiled(makeInfo(overSubCap), app, baseline).blocks.some((line) => line.includes('pages/audio-wiring')))

  const totalBefore = Object.values(sizes).reduce((sum, bytes) => sum + bytes, 0)
  const atTotalWarning = { ...sizes, 'pages/basis': sizes['pages/basis'] + LIMITS.total.warning - totalBefore }
  assert(assessCompiled(makeInfo(atTotalWarning), app, baseline).warnings.some((line) => line.includes('总包')))
  const atTotalReview = { ...sizes, 'pages/basis': sizes['pages/basis'] + LIMITS.total.review - totalBefore }
  assert(assessCompiled(makeInfo(atTotalReview), app, baseline).reviews.some((line) => line.includes('总包')))
  const atTotalGrowth = { ...sizes, 'pages/basis': sizes['pages/basis'] + LIMITS.total.increase }
  assert(assessCompiled(makeInfo(atTotalGrowth), app, baseline).warnings.some((line) => line.includes('总包增长')),
    'exact single-release total growth threshold warns')
  const atMainGrowth = { ...sizes, main: sizes.main + LIMITS.main.increase }
  assert(assessCompiled(makeInfo(atMainGrowth), app, baseline).warnings.some((line) => line.includes('主包增长')),
    'exact single-release main growth threshold warns')
  const atPackageGrowth = { ...sizes, 'pages/control-protocol': sizes['pages/control-protocol'] + LIMITS.subPackage.increase }
  assert(assessCompiled(makeInfo(atPackageGrowth), app, baseline).warnings.some((line) => line.includes('pages/control-protocol') && line.includes('增长')),
    'exact single-release subpackage growth threshold warns')
  const atPreloadGrowth = { ...sizes, 'pages/audio-wiring': sizes['pages/audio-wiring'] + LIMITS.preload.increase }
  assert(assessCompiled(makeInfo(atPreloadGrowth), app, baseline).warnings.some((line) => line.includes('预下载') && line.includes('增长')),
    'exact trigger-source preload growth threshold warns')

  const preloadBase = buildPreloadBySource(app, new Map(Object.entries(sizes))).main.bytes
  const atPreloadWarning = { ...sizes, 'pages/audio-wiring': sizes['pages/audio-wiring'] + LIMITS.preload.warning - preloadBase }
  assert(assessCompiled(makeInfo(atPreloadWarning), app, baseline).warnings.some((line) => line.includes('main 预下载')))
  const atPreloadReview = { ...sizes, 'pages/audio-wiring': sizes['pages/audio-wiring'] + LIMITS.preload.review - preloadBase }
  assert(assessCompiled(makeInfo(atPreloadReview), app, baseline).reviews.some((line) => line.includes('main 预下载')))
  assert.throws(() => assessCompiled({ size: { total: 1, packages: [] } }, app, baseline), /TOTAL/)
  assert.throws(() => assessCompiled(makeInfo({ ...sizes, 'pages/unknown': 1 }), app, baseline), /未注册/)

  const additionApp = clone(app)
  additionApp.subPackages.push({ root: 'pages/new-tool', pages: ['index'] })
  assert.doesNotThrow(() => assessCompiled(makeInfo({ ...sizes, 'pages/new-tool': 12 * 1024 }), additionApp, baseline),
    'a new current subpackage compares against the fixed previous release')
  const removalApp = clone(app)
  removalApp.subPackages = removalApp.subPackages.filter((item) => item.root !== 'pages/basis')
  const withoutBasis = Object.fromEntries(Object.entries(sizes).filter(([name]) => name !== 'pages/basis'))
  const removedResult = assessCompiled(makeInfo(withoutBasis), removalApp, baseline)
  assert(removedResult.lines.some((line) => line.includes('pages/basis -')),
    'a removed current subpackage compares against the fixed previous release')
}

function checkSourceBoundariesAndLineEndings() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tunebuddy-budget-'))
  const paths = ['pages/index/index.wxml', 'pages/tool/index.js', 'pages/tool/assets/help.svg', 'pages/tool/assets/voice.mp3', 'assets/home/module-test.png']
    .map((relative) => path.join(root, relative))
  const app = { pages: ['pages/index/index'], subPackages: [{ root: 'pages/tool', pages: ['index'] }] }
  try {
    paths.forEach((file) => fs.mkdirSync(path.dirname(file), { recursive: true }))
    fs.writeFileSync(paths[0], '<view>one</view>\r\n<view>two</view>\r\n')
    fs.writeFileSync(paths[1], 'module.exports = 1\r\n')
    fs.writeFileSync(paths[2], '<svg/>\r\n')
    fs.writeFileSync(paths[3], Buffer.alloc(17))
    fs.mkdirSync(path.join(root, 'utils'), { recursive: true })
    fs.mkdirSync(path.dirname(paths[4]), { recursive: true })
    fs.writeFileSync(path.join(root, 'utils/tool-registry.js'), 'module.exports = { TOOLS: [{ icon: "/assets/home/module-test.png" }] }\n')
    fs.writeFileSync(paths[4], Buffer.alloc(20 * 1024))
    const crlf = measureSource(root, app, paths)
    fs.writeFileSync(paths[0], '<view>one</view>\n<view>two</view>\n')
    fs.writeFileSync(paths[1], 'module.exports = 1\n')
    const lf = measureSource(root, app, paths)
    assert.equal(crlf.total, lf.total)
    assert.equal(crlf.wxml, lf.wxml)
    assert(crlf.rawTotal > crlf.total, 'raw disk size is reported separately')
    assert.equal(crlf.media, Buffer.byteLength('<svg/>\r\n') + 17 + 20 * 1024, 'SVG, audio and the registered tool icon contribute to media')
    assert.equal(crlf.subJS['pages/tool'], Buffer.byteLength('module.exports = 1\n'))
    assert.equal(crlf.registeredToolImageBytes, 20 * 1024)
    assert.equal(crlf.largestToolImage.bytes, 20 * 1024)

    const metrics = { total: SOURCE_BUDGETS.totalWarning, main: SOURCE_BUDGETS.mainWarning,
      mainJS: SOURCE_BUDGETS.mainJavaScriptWarning, wxml: SOURCE_BUDGETS.wxmlWarning,
      wxss: SOURCE_BUDGETS.wxssWarning, media: SOURCE_BUDGETS.mediaWarning,
      subJS: { 'pages/tool': SOURCE_BUDGETS.subPackageJavaScriptWarning },
      largestJS: { path: 'pages/tool/index.js', bytes: SOURCE_BUDGETS.singleJavaScriptWarning },
      largestMedia: { path: '', bytes: 0 }, largestToolImage: { path: '', bytes: 0 },
      missingToolImages: [], registeredToolImageBytes: 0,
      rawTotal: SOURCE_BUDGETS.totalWarning, files: {} }
    const atWarnings = assessSource(metrics, { version: baseline.version })
    for (const name of ['全项目源码预警', '主包源码', '主包 JavaScript', 'WXML', 'WXSS', 'pages/tool JavaScript', '图片、SVG 与音频']) {
      assert(atWarnings.warnings.some((line) => line.includes(name)), `${name} warns at exact threshold`)
    }
    assert(atWarnings.warnings.some((line) => line.includes('最大单个 JavaScript')), 'exact 160 KiB single JS threshold warns')
    assert.deepEqual(atWarnings.blocks, [], 'warning-line equality does not block')
    assert.deepEqual(assessSource({ ...metrics,
      largestJS: { path: 'pages/tool/index.js', bytes: SOURCE_BUDGETS.singleJavaScriptWarning + 1 } }, {}).blocks, [],
    'single-JS growth remains a warning-only check')
    assert.deepEqual(assessSource({ ...metrics, total: SOURCE_BUDGETS.totalHard }, {}).blocks, [], 'exact total hard cap is accepted')
    assert.deepEqual(assessSource({ ...metrics, total: 0, media: SOURCE_BUDGETS.mediaHard }, {}).blocks, [], 'exact aggregate-media hard cap is accepted')
    assert.deepEqual(assessSource({ ...metrics, total: 0,
      largestMedia: { path: 'large.svg', bytes: SOURCE_BUDGETS.singleMediaHard } }, {}).blocks, [], 'exact single-media hard cap is accepted')
    assert(assessSource({ ...metrics, total: SOURCE_BUDGETS.totalHard + 1 }, {}).blocks.some((line) => line.includes('硬上限')))
    assert(assessSource({ ...metrics, total: 0, media: SOURCE_BUDGETS.mediaHard + 1 }, {}).blocks.some((line) => line.includes('硬上限')))
    assert(assessSource({ ...metrics, total: 0,
      largestMedia: { path: 'large.svg', bytes: SOURCE_BUDGETS.singleMediaHard + 1 } }, {})
      .blocks.some((line) => line.includes('large.svg')))
    assert(assessSource({ ...metrics, total: 0,
      largestToolImage: { path: 'large.png', bytes: SOURCE_BUDGETS.toolImageHard + 1 } }, {})
      .blocks.some((line) => line.includes('large.png')))
    fs.writeFileSync(paths[4], Buffer.alloc(SOURCE_BUDGETS.toolImageHard + 1))
    const overSizedToolIcon = measureSource(root, app, paths)
    assert(assessSource(overSizedToolIcon, {}).blocks.some((line) => line.includes('module-test.png')),
      'an oversized registered icon blocks above the hard cap')
    assert(assessSource({ ...metrics, total: 0, registeredToolImageBytes: SOURCE_BUDGETS.toolImageSoft }, {})
      .warnings.some((line) => line.includes('工具入口图片合计')), 'tool-icon aggregate warns at equality')
    const growth = assessSource({ ...metrics, total: 0,
      wxml: SOURCE_BUDGETS.wxmlGrowth, wxss: SOURCE_BUDGETS.wxssGrowth, media: SOURCE_BUDGETS.mediaGrowth },
    { version: baseline.version, source: { files: {}, wxml: 0, wxss: 0, media: 0 } })
    for (const name of ['WXML', 'WXSS', '媒体资源']) assert(growth.warnings.some((line) => line.includes(name)), `${name} growth warns at equality`)
    assert.deepEqual(fs.readFileSync(baselinePath), frozenBaseline, 'checks never roll the fixed release baseline')
  } finally {
    if (path.resolve(root).startsWith(`${path.resolve(os.tmpdir())}${path.sep}`)) fs.rmSync(root, { recursive: true, force: true })
  }
}

checkFixedBaselineIntegrity()
checkCompiledBoundaries()
checkSourceBoundariesAndLineEndings()
console.log('Package budget regression passed (fixed baseline, LF normalization, warnings, hard caps, package and preload growth).')
