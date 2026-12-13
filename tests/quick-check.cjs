'use strict'

const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { createPackageChecks } = require('./release-check/package-checks.cjs')

const quickRegressionScripts = [
  'camera-project-roundtrip-regression.cjs',
  'project-report-selection-regression.cjs',
  'project-workspace-refresh-regression.cjs',
  'dmx-placement-payload-regression.cjs',
  'dmx-product-import-test.js',
  'subpackage-navigation-regression.cjs',
  'project-save-shared-regression.cjs',
  'load-timing-probe-regression.cjs',
  'wiring-field-609.cjs',
  'project-find-609.cjs',
  'report-navigation-609.cjs',
  'catalog-storage-609.cjs',
  'venue-search-609.cjs',
]

function checkProductionSources() {
  const root = path.resolve(__dirname, '..')
  const app = require('../app.json')
  const ignore = require('../project.config.json').packOptions.ignore
  const checks = createPackageChecks({ assert, fs, path, vm, root })
  const files = new Set()
  function collect(directory) {
    for (const entry of fs.readdirSync(path.join(root, directory), { withFileTypes: true })) {
      const file = path.posix.join(directory, entry.name)
      if (entry.name === '.git' || checks.isPackageIgnored(file, ignore)) continue
      if (entry.isDirectory()) collect(file)
      else files.add(file)
    }
  }
  collect('')
  const pages = checks.getRegisteredPagePaths(app)
  assert.deepEqual([...pages].sort(), [...checks.EXPECTED_APP_PAGES].sort(), '注册页面与发布基线不一致')
  for (const page of pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      assert(files.has(page + '.' + ext), '缺少打包页面文件 ' + page + '.' + ext)
    }
    JSON.parse(fs.readFileSync(path.join(root, page + '.json'), 'utf8'))
  }
  for (const item of app.tabBar.list) assert(pages.includes(item.pagePath), '未注册的标签页 ' + item.pagePath)

  const scripts = [...files].filter(file => file.endsWith('.js'))
  const groups = checks.getPackageGroups(scripts.map(file => path.join(root, file)), app)
  const dependencies = checks.checkPackageDependencies(groups, app)

  const active = new Set()
  const checked = new Set()
  function visit(file) {
    if (checked.has(file)) return
    assert(!active.has(file), 'JS 循环依赖 ' + [...active, file].join(' -> '))
    active.add(file)
    new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file })
    dependencies.get(file).forEach(visit)
    active.delete(file)
    checked.add(file)
  }
  scripts.forEach(visit)
  console.log('生产源码检查通过，' + scripts.length + ' 个 JS 文件，' + pages.length + ' 个页面')
}

checkProductionSources()
for (const file of quickRegressionScripts) execFileSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit' })
console.log('快速检查通过，已运行 ' + quickRegressionScripts.length + ' 项专项回归')
