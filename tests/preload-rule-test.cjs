'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const appPath = path.join(__dirname, '..', 'app.json')
const app = JSON.parse(fs.readFileSync(appPath, 'utf8'))
const triggerPage = 'pages/tools/tools'
const expectedPackages = [
  'pages/audio-wiring',
  'pages/dmx-address',
  'pages/camera',
  'pages/led-screen',
  'pages/gain-structure',
]
const onDemandPackages = [
  'pages/control-protocol',
  'pages/products',
]
const rule = app.preloadRule && app.preloadRule[triggerPage]

assert.ok(app.pages.includes(triggerPage), 'preload trigger must be a main-package page')
assert.ok(rule && typeof rule === 'object', 'tools page must have a preload rule')
assert.equal(rule.network, 'wifi', 'preload must run only on Wi-Fi')
assert.deepEqual(Object.keys(rule).sort(), ['network', 'packages'])
assert.ok(Array.isArray(rule.packages), 'preload packages must be an array')
assert.equal(new Set(rule.packages).size, rule.packages.length, 'preload packages must be unique')
assert.deepEqual([...rule.packages].sort(), [...expectedPackages].sort())
assert.ok(onDemandPackages.every((root) => !rule.packages.includes(root)),
  'control protocol and products packages must remain on-demand from the tools page')
assert.ok(!(app.subPackages || []).some((item) => item.root === 'pages/project-wiring'),
  'retired project wiring package must not remain registered')
for (const page of ['pages/dmx-address/dmx-address', 'pages/records/project']) {
  assert.deepEqual(app.preloadRule[page], { network: 'wifi', packages: ['pages/dmx-layout'] })
}

for (const root of [...expectedPackages, ...onDemandPackages, 'pages/dmx-layout']) {
  const subpackage = app.subPackages.find((item) => item.root === root)
  assert.ok(subpackage, `package root must exist in app.json subPackages: ${root}`)
  assert.ok(Array.isArray(subpackage.pages) && subpackage.pages.length > 0, `package must declare pages: ${root}`)
}

console.log('preload-rule-test: all assertions passed')
