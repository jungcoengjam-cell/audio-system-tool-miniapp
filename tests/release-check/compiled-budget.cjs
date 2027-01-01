'use strict'

const KiB = 1024
const MiB = KiB * KiB

const LIMITS = Object.freeze({
  total: { warning: 4096 * KiB, review: 5120 * KiB, increase: 128 * KiB },
  main: { warning: 1280 * KiB, review: 1536 * KiB, increase: 64 * KiB, platform: 2 * MiB },
  subPackage: { warning: 768 * KiB, review: 1536 * KiB, increase: 64 * KiB, platform: 2 * MiB },
  preload: { warning: 1792 * KiB, review: 1920 * KiB, increase: 32 * KiB },
})

function isSize(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function packageRootFromName(name) {
  if (name === 'TOTAL') return 'TOTAL'
  if (name === 'main') return 'main'
  if (typeof name !== 'string') return ''
  const root = name.replace(/^\/+|\/+$/g, '')
  return root.startsWith('pages/') ? root : ''
}

function packageSizesFromInfo(info, app) {
  if (!info || typeof info !== 'object' || !info.size || typeof info.size !== 'object'
    || !Array.isArray(info.size.packages) || !isSize(info.size.total)) {
    throw new TypeError('微信预览 info.json 缺少有效的 size.total 或 size.packages')
  }
  if (!Array.isArray(app?.pages) || !Array.isArray(app?.subPackages)) {
    throw new TypeError('app.json 缺少 pages 或 subPackages')
  }
  const expected = ['main', ...app.subPackages.map((item) => item?.root)]
  if (expected.some((root) => typeof root !== 'string'
    || (root !== 'main' && !root.startsWith('pages/')))
    || new Set(expected).size !== expected.length) {
    throw new TypeError('app.json subPackages 包含无效或重复 root')
  }

  const sizes = new Map()
  let declaredTotal = null
  for (const entry of info.size.packages) {
    const key = packageRootFromName(entry?.name)
    if (!key || !isSize(entry.size)) throw new TypeError('微信预览含无效包名或包体字节数')
    if (key === 'TOTAL') {
      if (declaredTotal !== null) throw new TypeError('微信预览重复声明 TOTAL')
      declaredTotal = entry.size
      continue
    }
    if (!expected.includes(key)) throw new TypeError(`微信预览出现 app.json 未注册的包：${entry.name}`)
    if (sizes.has(key)) throw new TypeError(`微信预览重复声明包：${entry.name}`)
    sizes.set(key, entry.size)
  }
  if (declaredTotal !== info.size.total) throw new TypeError('微信预览 TOTAL 与 size.total 不一致')
  if (sizes.size !== expected.length || expected.some((root) => !sizes.has(root))) {
    throw new TypeError('微信预览包清单与 app.json 注册包不一致')
  }
  const summed = [...sizes.values()].reduce((sum, size) => sum + size, 0)
  if (summed !== info.size.total) throw new TypeError('微信预览总量与各包字节数之和不一致')
  return sizes
}

function packageSizesFromBaseline(baseline) {
  const source = baseline?.compiled
  if (!source || typeof source !== 'object' || !isSize(source.total)
    || !source.packages || typeof source.packages !== 'object' || Array.isArray(source.packages)) {
    throw new TypeError('预算基线缺少有效的 compiled.total 或 compiled.packages')
  }
  if (!Array.isArray(baseline.app.subPackages) || !Array.isArray(baseline.app.pages)) {
    throw new TypeError('预算基线 app 缺少 pages 或 subPackages')
  }
  const baselineRoots = ['main', ...baseline.app.subPackages.map((item) => item?.root)]
  if (baselineRoots.some((root) => typeof root !== 'string'
    || (root !== 'main' && !root.startsWith('pages/')))
    || new Set(baselineRoots).size !== baselineRoots.length) {
    throw new TypeError('正式版 app 基线含无效或重复分包 root')
  }
  const sizes = new Map()
  for (const [name, size] of Object.entries(source.packages)) {
    const root = packageRootFromName(name)
    if (!root || root === 'TOTAL' || !baselineRoots.includes(root) || sizes.has(root) || !isSize(size)) {
      throw new TypeError(`预算基线含无效包名或包体字节数：${name}`)
    }
    sizes.set(root, size)
  }
  if (sizes.size !== baselineRoots.length || baselineRoots.some((root) => !sizes.has(root))) {
    throw new TypeError('预算基线包清单与基线 app.json 不一致')
  }
  const summed = [...sizes.values()].reduce((sum, size) => sum + size, 0)
  if (summed !== source.total) throw new TypeError('预算基线总量与各包字节数之和不一致')
  return sizes
}

function buildPreloadBySource(app, sizes) {
  if (!app.preloadRule || typeof app.preloadRule !== 'object' || Array.isArray(app.preloadRule)) {
    return {}
  }
  const sourceByPage = new Map(app.pages.map((page) => [page, 'main']))
  for (const { root, pages } of app.subPackages) {
    for (const page of pages) sourceByPage.set(`${root}/${page}`, root)
  }
  const groups = new Map()
  for (const [page, rule] of Object.entries(app.preloadRule)) {
    const source = sourceByPage.get(page)
    if (!source) {
      throw new TypeError(`preloadRule 来源页未在 app.json 注册：${page}`)
    }
    if (!rule || !Array.isArray(rule.packages)) {
      throw new TypeError(`preloadRule 缺少 packages 数组：${page}`)
    }
    const targets = groups.get(source) || new Set()
    for (const target of rule.packages) {
      if (!sizes.has(target) || target === 'main') {
        throw new TypeError(`preloadRule 目标不是已注册分包 root：${page} → ${target}`)
      }
      targets.add(target)
    }
    groups.set(source, targets)
  }
  return Object.fromEntries([...groups.entries()].map(([source, targets]) => {
    const packages = [...targets].sort()
    return [source, {
      packages,
      bytes: packages.reduce((sum, root) => sum + sizes.get(root), 0),
    }]
  }))
}

function formatKiB(bytes) {
  return `${(bytes / KiB).toFixed(1)} KiB`
}

function formatChange(bytes) {
  return Math.abs(bytes) < KiB ? `${bytes.toLocaleString()} B` : formatKiB(bytes)
}

function addThresholdResult({ lines, warnings, reviews, blocks }, label, bytes, limits) {
  const thresholds = [`${label} ${formatKiB(bytes)}`]
  if (limits.warning) thresholds.push(`预警 ${formatKiB(limits.warning)}`)
  if (limits.review) thresholds.push(`重点复核 ${formatKiB(limits.review)}`)
  if (limits.platform) thresholds.push('平台限制 2048.0 KiB')
  lines.push(thresholds.join('，'))
  if (limits.platform && bytes > limits.platform) {
    blocks.push(`${label} 超过 2 MiB 平台包体限制`)
  } else if (bytes >= limits.review) reviews.push(`${label} 达到重点复核线 ${formatKiB(limits.review)}`)
  else if (bytes >= limits.warning) warnings.push(`${label} 达到预警线 ${formatKiB(limits.warning)}`)
}

function getPreloadDelta(currentBySource, previousBySource, currentSizes, previousSizes) {
  const sources = new Set([...Object.keys(currentBySource), ...Object.keys(previousBySource)])
  return [...sources].map((source) => {
    const current = currentBySource[source]
    const previous = previousBySource[source]
    const currentTargets = new Set(current?.packages || [])
    const previousTargets = new Set(previous?.packages || [])
    const currentBytes = current?.bytes || 0
    const previousBytes = previous?.bytes || 0
    return {
      source,
      currentBytes,
      previousBytes,
      delta: currentBytes - previousBytes,
      currentTargets: [...currentTargets].sort(),
    }
  }).sort((left, right) => left.source.localeCompare(right.source))
}

function assessCompiled(info, app, baseline) {
  if (typeof baseline?.version !== 'string' || !baseline.version.trim()) {
    throw new TypeError('预算基线缺少 version')
  }
  if (!baseline.app || typeof baseline.app !== 'object') {
    throw new TypeError('预算基线缺少正式版 app 配置')
  }
  const currentSizes = packageSizesFromInfo(info, app)
  const previousSizes = packageSizesFromBaseline(baseline)
  const currentPreload = buildPreloadBySource(app, currentSizes)
  const previousPreload = buildPreloadBySource(baseline.app, previousSizes)
  const result = { lines: [], warnings: [], reviews: [], blocks: [] }

  addThresholdResult(result, '微信编译总包', info.size.total, LIMITS.total)
  addThresholdResult(result, '微信编译主包', currentSizes.get('main'), LIMITS.main)
  const subPackages = [...currentSizes.entries()]
    .filter(([root]) => root !== 'main')
    .sort(([left], [right]) => left.localeCompare(right))
  for (const [root, bytes] of subPackages) {
    addThresholdResult(result, `微信编译分包 ${root}`, bytes, LIMITS.subPackage)
  }

  const currentPreloadDeltas = getPreloadDelta(currentPreload, previousPreload, currentSizes, previousSizes)
  result.lines.push(`正式基线版本 ${baseline.version}`)
  for (const entry of currentPreloadDeltas) {
    const bytes = entry.currentBytes
    const label = `触发分包来源 ${entry.source} 预下载估算`
    result.lines.push(`${label} ${formatKiB(bytes)}（预警 ${formatKiB(LIMITS.preload.warning)}，重点复核 ${formatKiB(LIMITS.preload.review)}，${entry.currentTargets.length} 个目标包）`)
    if (bytes >= LIMITS.preload.review) {
      result.reviews.push(`${label} 达到重点复核线 ${formatKiB(LIMITS.preload.review)}`)
    } else if (bytes >= LIMITS.preload.warning || entry.delta >= LIMITS.preload.increase) {
      const reasons = [
        ...(bytes >= LIMITS.preload.warning ? [`达到预警线 ${formatKiB(LIMITS.preload.warning)}`] : []),
        ...(entry.delta >= LIMITS.preload.increase
          ? [`较 ${baseline.version} 增长 ${formatChange(entry.delta)}`]
          : []),
      ]
      result.warnings.push(`${label} ${reasons.join('，')}`)
    }
  }

  const totalDelta = info.size.total - baseline.compiled.total
  const mainDelta = currentSizes.get('main') - previousSizes.get('main')
  result.lines.push(`较 ${baseline.version} 总包变化 ${totalDelta >= 0 ? '+' : ''}${formatChange(totalDelta)}`)
  result.lines.push(`较 ${baseline.version} 主包变化 ${mainDelta >= 0 ? '+' : ''}${formatChange(mainDelta)}`)
  if (totalDelta >= LIMITS.total.increase && info.size.total < LIMITS.total.warning) {
    result.warnings.push(`较 ${baseline.version} 总包增长 ${formatKiB(totalDelta)}，达到单版本预警线`)
  }
  if (mainDelta >= LIMITS.main.increase && currentSizes.get('main') < LIMITS.main.warning) {
    result.warnings.push(`较 ${baseline.version} 主包增长 ${formatKiB(mainDelta)}，达到单版本预警线`)
  }
  const packageChanges = [...new Set([
    ...subPackages.map(([root]) => root),
    ...previousSizes.keys(),
  ])]
    .filter((root) => root !== 'main')
    .map((root) => ({ root, delta: (currentSizes.get(root) || 0) - (previousSizes.get(root) || 0) }))
    .filter(({ delta }) => delta !== 0)
    .sort((left, right) => Math.abs(right.delta) - Math.abs(left.delta))
  result.lines.push(packageChanges.length
    ? `分包变化来源 ${packageChanges.slice(0, 5).map(({ root, delta }) => (
      `${root} ${delta >= 0 ? '+' : ''}${formatChange(delta)}`
    )).join('，')}`
    : '分包变化来源 无')
  for (const { root, delta } of packageChanges) {
    if (delta >= LIMITS.subPackage.increase
      && (currentSizes.get(root) || 0) < LIMITS.subPackage.warning) {
      result.warnings.push(`${root} 较 ${baseline.version} 增长 ${formatKiB(delta)}，达到单分包预警线`)
    }
  }
  return result
}

module.exports = { LIMITS, assessCompiled, buildPreloadBySource, packageSizesFromInfo }
