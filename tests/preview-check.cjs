'use strict'

const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const childProcess = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const root = path.resolve(__dirname, '..')
const baselinePath = path.join(root, 'tests/release-check/budget-baseline.json')
const { createPackageChecks } = require('./release-check/package-checks.cjs')
const { assessSource, measureSource } = require('./release-check/source-budget.cjs')
const { assessCompiled } = require('./release-check/compiled-budget.cjs')
const { APP_VERSION } = require('../data/app-meta')

function findCliPath() {
  const candidates = [
    process.env.WECHAT_DEVTOOLS_CLI,
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Tencent', '微信web开发者工具', 'cli.bat'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tencent', '微信web开发者工具', 'cli.bat'),
  ].filter(Boolean)
  const cli = candidates.find((candidate) => fs.existsSync(candidate))
  if (!cli) throw new Error('找不到微信开发者工具 cli.bat，请检查安装位置或 WECHAT_DEVTOOLS_CLI')
  return cli
}

function hashInputs(files) {
  const hash = crypto.createHash('sha256')
  for (const file of [...files].sort((left, right) => left.localeCompare(right))) {
    hash.update(path.relative(root, file).replace(/\\/g, '/'))
    hash.update(Buffer.from([0]))
    hash.update(fs.readFileSync(file))
    hash.update(Buffer.from([0]))
  }
  return hash.digest('hex')
}

function formatAssessment(title, assessment) {
  const lines = [title, ...assessment.lines]
  if (assessment.warnings.length) lines.push(...assessment.warnings.map((item) => `⚠ 预警 ${item}`))
  if (assessment.reviews?.length) lines.push(...assessment.reviews.map((item) => `⚠ 发布复核 ${item}`))
  if (assessment.blocks.length) lines.push(...assessment.blocks.map((item) => `⛔ 阻断 ${item}`))
  return lines
}

function invokePreview(cli, qrPath, infoPath) {
  const args = [
    'preview',
    '--project', root,
    '--qr-format', 'image',
    '--qr-output', qrPath,
    '--info-output', infoPath,
  ]
  const options = { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 300000, maxBuffer: 8 * 1024 * 1024 }
  if (process.platform !== 'win32') {
    const result = childProcess.spawnSync(cli, args, options)
    if (result.error) throw result.error
    return result
  }
  const quote = (value) => `"${String(value).replace(/"/g, '""')}"`
  const command = [cli, ...args].map(quote).join(' ')
  const result = childProcess.spawnSync(process.env.ComSpec || 'cmd.exe', [
    '/d',
    '/s',
    '/c',
    `"${command}"`,
  ], { ...options, windowsVerbatimArguments: true })
  if (result.error) throw result.error
  return result
}

function readPreviewArtifacts(result, qrPath, infoPath) {
  const cliOutput = String(result.stderr || result.stdout || '').trim().slice(-4000)
  if (result.status !== 0) {
    throw new Error('微信开发者工具预览失败（退出码 ' + result.status + '）'
      + (cliOutput ? '\n' + cliOutput : ''))
  }
  if (!fs.existsSync(qrPath) || fs.statSync(qrPath).size === 0) {
    throw new Error('微信 CLI 返回成功但未写入本次预览二维码'
      + (cliOutput ? '\n' + cliOutput : ''))
  }
  if (!fs.existsSync(infoPath) || fs.statSync(infoPath).size === 0) {
    throw new Error('微信 CLI 返回成功但未写入本次编译信息'
      + (cliOutput ? '\n' + cliOutput : ''))
  }
  return JSON.parse(fs.readFileSync(infoPath, 'utf8'))
}

function toCandidateBaseline(app, source, compiled) {
  return {
    version: APP_VERSION,
    app: {
      pages: app.pages,
      subPackages: app.subPackages,
      preloadRule: app.preloadRule || {},
    },
    source: {
      total: source.total,
      rawTotal: source.rawTotal,
      main: source.main,
      mainJS: source.mainJS,
      wxml: source.wxml,
      wxss: source.wxss,
      media: source.media,
      subJS: source.subJS,
      files: source.files,
    },
    compiled,
  }
}

function runPreview() {
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const projectConfig = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
  const checks = createPackageChecks({
    assert,
    childProcess,
    fs,
    path,
    vm,
    root,
  })
  const effectiveFiles = checks.getEffectivePackageFiles(projectConfig)
  const source = measureSource(root, app, effectiveFiles)
  const sourceAssessment = assessSource(source, baseline)
  const beforeFingerprint = hashInputs(effectiveFiles)
  const tmpRoot = path.join(root, 'tmp')
  fs.mkdirSync(tmpRoot, { recursive: true })
  const runDirectory = fs.mkdtempSync(path.join(tmpRoot, `preview-budget-${APP_VERSION}-`))
  const qrPath = path.join(runDirectory, 'qr.jpg')
  const infoPath = path.join(runDirectory, 'info.json')
  const reportPath = path.join(runDirectory, 'report.json')
  const candidateBaselinePath = path.join(runDirectory, 'candidate-baseline.json')
  const report = {
    createdAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    baselineVersion: baseline.version,
    baselineCommit: baseline.commit || null,
    gitCommit: '',
    hasUncommittedChanges: false,
    sourceFingerprint: beforeFingerprint,
    source: sourceAssessment,
    compiled: null,
    status: 'pending',
    qrPath: path.relative(root, qrPath).replace(/\\/g, '/'),
    infoPath: path.relative(root, infoPath).replace(/\\/g, '/'),
  }

  try {
    report.gitCommit = childProcess.execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    report.hasUncommittedChanges = Boolean(childProcess.execFileSync('git', ['status', '--porcelain'], {
      cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim())
  } catch {}

  if (sourceAssessment.blocks.length) {
    report.status = 'blocked-by-source-budget'
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')
    console.error(formatAssessment('源码检查', sourceAssessment).join('\n'))
    console.error(`源码超出硬上限，未运行微信预览。记录保存在 ${reportPath}`)
    process.exitCode = 1
    return report
  }

  const cli = findCliPath()
  const result = invokePreview(cli, qrPath, infoPath)
  const info = readPreviewArtifacts(result, qrPath, infoPath)
  const afterFingerprint = hashInputs(checks.getEffectivePackageFiles(JSON.parse(
    fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'),
  )))
  if (afterFingerprint !== beforeFingerprint) {
    throw new Error('预览编译期间项目源码或打包配置发生变化，结果未与当前源码匹配')
  }
  const compiledAssessment = assessCompiled(info, app, baseline)
  report.compiled = compiledAssessment
  report.status = compiledAssessment.blocks.length
    ? 'blocked-by-platform-limit'
    : compiledAssessment.reviews.length
      ? 'requires-release-review'
      : compiledAssessment.warnings.length || sourceAssessment.warnings.length
        ? 'warnings'
        : 'passed'
  const packages = Object.fromEntries(info.size.packages
    .filter((entry) => entry.name !== 'TOTAL')
    .map((entry) => [entry.name === 'main' ? 'main' : entry.name.split('/').filter(Boolean).join('/'), entry.size]))
  const candidate = toCandidateBaseline(app, source, {
    total: info.size.total,
    packages,
  })
  if (!compiledAssessment.blocks.length) {
    fs.writeFileSync(candidateBaselinePath, JSON.stringify(candidate, null, 2) + '\n')
    report.candidateBaselineReady = true
    report.candidateBaselinePath = path.relative(root, candidateBaselinePath).replace(/\\/g, '/')
  } else {
    report.candidateBaselineReady = false
  }
  report.generatedInfo = info.size
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n')

  const lines = [
    ...formatAssessment('源码预算', sourceAssessment),
    ...formatAssessment('微信编译预算', compiledAssessment),
    `二维码 ${path.relative(root, qrPath)}`,
    `编译信息 ${path.relative(root, infoPath)}`,
    `本次报告 ${path.relative(root, reportPath)}`,
  ]
  if (report.candidateBaselineReady) {
    lines.push(`候选基线 ${path.relative(root, candidateBaselinePath)}（需人工核对后更新，不会自动覆盖正式基线）`)
  }
  console.log(lines.join('\n'))
  if (compiledAssessment.blocks.length) process.exitCode = 1
  return report
}

if (require.main === module) {
  try {
    runPreview()
  } catch (error) {
    console.error(error?.stack || String(error))
    process.exitCode = 1
  }
}

module.exports = { readPreviewArtifacts, runPreview }
