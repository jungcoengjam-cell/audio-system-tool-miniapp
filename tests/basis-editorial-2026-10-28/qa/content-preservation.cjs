'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '../../..')
const baselinePath = path.join(__dirname, 'baseline/content.json')
const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
const { getTool } = require(path.join(root, 'utils/tool-registry.js'))
const { buildBasisPresentation } = require(path.join(root, 'pages/basis/presentation.js'))

function assertBaselineValues(expected, actual, where, stats) {
  if (Array.isArray(expected)) {
    assert(Array.isArray(actual), `${where}: original array was removed`)
    assert.equal(actual.length, expected.length, `${where}: original array length changed`)
    expected.forEach((item, index) => assertBaselineValues(item, actual[index], `${where}[${index}]`, stats))
    return
  }
  if (expected && typeof expected === 'object') {
    assert(actual && typeof actual === 'object' && !Array.isArray(actual), `${where}: original object was removed`)
    for (const key of Object.keys(expected)) {
      assert(Object.hasOwn(actual, key), `${where}.${key}: original field was removed`)
      assertBaselineValues(expected[key], actual[key], `${where}.${key}`, stats)
    }
    return
  }
  assert.equal(actual, expected, `${where}: original value changed`)
  stats.values += 1
}

const stats = { values: 0 }
for (const frozen of baseline.tools) {
  const current = getTool(frozen.id)
  assert(current, `Tool disappeared: ${frozen.id}`)
  const expectedSvgSrc = `/pages/basis/assets/${frozen.id}.svg`
  const expectedPngFallbackSrc = `/pages/basis/assets/${frozen.id}.png`
  const presentation = buildBasisPresentation(current)
  assert.equal(frozen.presentation.figure.src, expectedPngFallbackSrc,
    `${frozen.id}: the frozen baseline keeps the pre-SVG PNG path`)
  assert.equal(presentation.figure.src, expectedSvgSrc,
    `${frozen.id}: the single intentional content-path change is PNG to SVG`)
  assert.equal(presentation.figure.fallbackSrc, expectedPngFallbackSrc,
    `${frozen.id}: the SVG fallback stays on the same-name local PNG`)
  assert(fs.existsSync(path.join(root, expectedSvgSrc.slice(1))), `${frozen.id}: local SVG source exists`)
  assert(fs.existsSync(path.join(root, expectedPngFallbackSrc.slice(1))), `${frozen.id}: local PNG fallback exists`)
  const comparisonBaseline = JSON.parse(JSON.stringify(frozen))
  comparisonBaseline.presentation.figure.src = expectedSvgSrc
  if (frozen.id === 'gainStructure') {
    assert.equal(frozen.basis.sourceFiles[0], 'utils/gain-structure.js · calculateGainStructure')
    comparisonBaseline.basis.sourceFiles[0] = 'pages/gain-structure/calculation.js · calculateGainStructure'
    assert.equal(typeof require('../../../pages/gain-structure/calculation').calculateGainStructure, 'function')
  }
  comparisonBaseline.presentation = {
    figure: comparisonBaseline.presentation.figure,
    completeExplanation: comparisonBaseline.presentation.completeExplanation,
  }
  assertBaselineValues(comparisonBaseline, {

    id: frozen.id,
    title: current.title,
    category: current.category,
    route: current.path,
    icon: current.icon,
    basis: current.basis,
    presentation,
  }, `tool:${frozen.id}`, stats)
}

console.log(JSON.stringify({ tools: baseline.tools.length, frozenValuesPreserved: stats.values, baselinePath }, null, 2))
