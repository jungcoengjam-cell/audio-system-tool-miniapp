'use strict'

const fs = require('node:fs')
const path = require('node:path')

const KiB = 1024
const SOURCE_BUDGETS = Object.freeze({
  totalWarning: 5120 * KiB,
  totalHard: 5632 * KiB,
  mainWarning: 1600 * KiB,
  mainJavaScriptWarning: 1088 * KiB,
  subPackageJavaScriptWarning: 384 * KiB,
  wxssWarning: 640 * KiB,
  wxmlWarning: 416 * KiB,
  mediaWarning: 1024 * KiB,
  mediaHard: 1680 * KiB,
  singleMediaHard: 200 * KiB,
  singleJavaScriptWarning: 160 * KiB,
  toolImageSoft: 160 * KiB,
  toolImageHard: 20 * KiB,
  wxmlGrowth: 20 * KiB,
  wxssGrowth: 32 * KiB,
  mediaGrowth: 100 * KiB,
})

const MEDIA_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.mp3', '.wav', '.aac', '.m4a'])
const NORMALIZED_TEXT_EXTENSIONS = new Set(['.js', '.cjs', '.mjs', '.json', '.wxml', '.wxss', '.wxs', '.svg', '.xml', '.html', '.css', '.ts', '.txt', '.md'])

function normalizeRelativePath(root, file) {
  return path.relative(root, file).replace(/\\/g, '/')
}

function fileOwner(relativePath, appConfig) {
  return (appConfig.subPackages || []).find(({ root }) => (
    relativePath === root || relativePath.startsWith(`${root}/`)
  ))?.root || ''
}

function measureSource(root, appConfig, absoluteEffectiveFiles) {
  const files = Object.create(null)
  const subJS = Object.create(null)
  let total = 0
  let rawTotal = 0
  let main = 0
  let mainJS = 0
  let wxml = 0
  let wxss = 0
  let media = 0
  let largestJS = { path: '', bytes: 0 }
  let largestMedia = { path: '', bytes: 0 }

  for (const file of absoluteEffectiveFiles) {
    const relativePath = normalizeRelativePath(root, file)
    const raw = fs.readFileSync(file)
    const extension = path.extname(file).toLowerCase()
    const normalized = NORMALIZED_TEXT_EXTENSIONS.has(extension)
      ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
      : raw
    const bytes = normalized.length
    const owner = fileOwner(relativePath, appConfig)

    files[relativePath] = bytes
    total += bytes
    if (!owner) main += bytes
    if (extension === '.js') {
      if (!owner) mainJS += bytes
      else subJS[owner] = (subJS[owner] || 0) + bytes
      if (bytes > largestJS.bytes) largestJS = { path: relativePath, bytes }
    }
    if (extension === '.wxml') wxml += bytes
    if (extension === '.wxss') wxss += bytes
    if (MEDIA_EXTENSIONS.has(extension)) {
      const mediaBytes = raw.length
      media += mediaBytes
      if (mediaBytes > largestMedia.bytes) largestMedia = { path: relativePath, bytes: mediaBytes }
    }
    rawTotal += raw.length
  }

  let registeredToolImageBytes = 0
  let largestToolImage = { path: '', bytes: 0 }
  const missingToolImages = []
  const registeredToolIcons = require(path.join(root, 'utils/tool-registry.js')).TOOLS.map((tool) => tool.icon.replace(/^\//, ''))
  for (const relativePath of new Set(registeredToolIcons)) {
    const bytes = files[relativePath] || 0
    if (!bytes) missingToolImages.push(relativePath)
    registeredToolImageBytes += bytes
    if (bytes > largestToolImage.bytes) largestToolImage = { path: relativePath, bytes }
  }
  return {
    total,
    rawTotal,
    main,
    mainJS,
    wxml,
    wxss,
    media,
    subJS,
    files,
    largestJS,
    largestMedia,
    registeredToolImageBytes,
    largestToolImage,
    missingToolImages,
  }
}

function assessSource(metrics, baseline) {
  const lines = []
  const warnings = []
  const blocks = []
  const addBudgetLine = (name, bytes, limit, level = 'warning') => {
    lines.push(`  ${level === 'hard' && bytes > limit ? '🔴' : level === 'warning' && bytes >= limit ? '🟡' : '🟢'} ${name} ${(bytes / KiB).toFixed(1)} / ${(limit / KiB).toFixed(0)} KiB`)
    if (level === 'hard' && bytes > limit) blocks.push(`${name} 超过 ${(limit / KiB).toFixed(0)} KiB：${(bytes / KiB).toFixed(1)} KiB`)
    else if (level === 'warning' && bytes >= limit) warnings.push(`${name} 达到建议预警线 ${(limit / KiB).toFixed(0)} KiB：${(bytes / KiB).toFixed(1)} KiB`)
  }

  lines.push('源码体积（文本按 LF 规范化，媒体按原始二进制字节）')
  addBudgetLine('全项目源码预警', metrics.total, SOURCE_BUDGETS.totalWarning)
  addBudgetLine('全项目源码硬上限', metrics.total, SOURCE_BUDGETS.totalHard, 'hard')
  addBudgetLine('主包源码', metrics.main, SOURCE_BUDGETS.mainWarning)
  addBudgetLine('主包 JavaScript', metrics.mainJS, SOURCE_BUDGETS.mainJavaScriptWarning)
  addBudgetLine('WXML', metrics.wxml, SOURCE_BUDGETS.wxmlWarning)
  addBudgetLine('WXSS', metrics.wxss, SOURCE_BUDGETS.wxssWarning)

  const subPackages = Object.entries(metrics.subJS).sort((left, right) => right[1] - left[1])
  for (const [root, bytes] of subPackages) addBudgetLine(`${root} JavaScript`, bytes, SOURCE_BUDGETS.subPackageJavaScriptWarning)
  addBudgetLine('图片、SVG 与音频', metrics.media, SOURCE_BUDGETS.mediaWarning)
  addBudgetLine('图片、SVG 与音频硬上限', metrics.media, SOURCE_BUDGETS.mediaHard, 'hard')
  addBudgetLine(`最大单个 JavaScript（${metrics.largestJS.path || '无'}）`, metrics.largestJS.bytes, SOURCE_BUDGETS.singleJavaScriptWarning)
  addBudgetLine(`最大单个媒体文件（${metrics.largestMedia.path || '无'}）`, metrics.largestMedia.bytes, SOURCE_BUDGETS.singleMediaHard, 'hard')
  addBudgetLine('工具入口图片合计', metrics.registeredToolImageBytes, SOURCE_BUDGETS.toolImageSoft)
  addBudgetLine(`最大单张工具入口图片（${metrics.largestToolImage.path || '无'}）`, metrics.largestToolImage.bytes, SOURCE_BUDGETS.toolImageHard, 'hard')

  for (const file of metrics.missingToolImages) blocks.push(`注册的工具入口图片未包含在有效打包文件中：${file}`)

  lines.push(`  生产源码行尾偏差 ${metrics.rawTotal - metrics.total} B（原始磁盘体积 ${metrics.rawTotal.toLocaleString()} B）`)
  if (baseline?.source?.files) {
    const previousFiles = baseline.source.files
    const changes = Object.keys({ ...previousFiles, ...metrics.files }).map((file) => ({
      file,
      bytes: (metrics.files[file] || 0) - (previousFiles[file] || 0),
    })).filter((item) => item.bytes !== 0)
    const previous = baseline.source
    const delta = Object.fromEntries(['total', 'main', 'mainJS', 'wxml', 'wxss', 'media'].map((key) => [
      key,
      metrics[key] - previous[key],
    ]))
    lines.push(`  相对 ${baseline.version} 全源码 ${delta.total >= 0 ? '+' : ''}${delta.total.toLocaleString()} B，主包 ${delta.main >= 0 ? '+' : ''}${delta.main.toLocaleString()} B，主包 JS ${delta.mainJS >= 0 ? '+' : ''}${delta.mainJS.toLocaleString()} B，WXML ${delta.wxml >= 0 ? '+' : ''}${delta.wxml.toLocaleString()} B，WXSS ${delta.wxss >= 0 ? '+' : ''}${delta.wxss.toLocaleString()} B，媒体 ${delta.media >= 0 ? '+' : ''}${delta.media.toLocaleString()} B`)
    for (const [root, bytes] of Object.entries(metrics.subJS)) {
      const packageDelta = bytes - (baseline.source.subJS?.[root] || 0)
      if (packageDelta) lines.push(`  相对 ${baseline.version} ${root} JS ${packageDelta >= 0 ? '+' : ''}${packageDelta.toLocaleString()} B`)
    }
    for (const [key, limit, label] of [
      ['wxml', SOURCE_BUDGETS.wxmlGrowth, 'WXML'],
      ['wxss', SOURCE_BUDGETS.wxssGrowth, 'WXSS'],
      ['media', SOURCE_BUDGETS.mediaGrowth, '媒体资源'],
    ]) {
      if (delta[key] >= limit) warnings.push(`${label} 相对 ${baseline.version} 增长达到 ${(delta[key] / KiB).toFixed(1)} KiB，触及 ${(limit / KiB).toFixed(0)} KiB 增长预警线`)
    }
    const topChanges = [...changes].filter((item) => item.bytes > 0).sort((left, right) => right.bytes - left.bytes).slice(0, 4)
    if (topChanges.length) lines.push(`  新增或增长较大的文件 ${topChanges.map(({ file, bytes }) => `${file} +${bytes.toLocaleString()} B`).join('；')}`)
  }
  return { lines, warnings, blocks }
}

module.exports = { SOURCE_BUDGETS, assessSource, measureSource }
