'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { TOOLS } = require('../utils/tool-registry')

const root = path.resolve(__dirname, '..')
const backups = path.join(root, 'docs/asset-source/png')
const retiredProductionAssets = new Set(['assets/home/module-project-wiring-catalog.png'])
const files = fs.readdirSync(backups, { recursive: true })
  .filter(name => name.endsWith('.png')).map(name => name.split(path.sep).join('/')).sort()
assert.equal(files.length, 23)
const pairs = crypto.createHash('sha256')
let saved = 0
for (const file of files) {
  const original = fs.readFileSync(path.join(backups, file))
  const target = file.replace(/\.png$/, '.webp')
  const image = fs.readFileSync(path.join(root, 'docs/asset-source/webp', target))
  if (retiredProductionAssets.has(file)) {
    assert.equal(fs.existsSync(path.join(root, file)), false, file + ' was retired from production')
  } else {
    assert.deepEqual(fs.readFileSync(path.join(root, file)), original, file)
  }
  assert(!fs.existsSync(path.join(root, target)), target + ' belongs only in the WebP trial')
  assert.equal(image.toString('ascii', 0, 4), 'RIFF', target)
  assert.equal(image.readUInt32LE(4) + 8, image.length, target)
  assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8L', target)
  assert.equal(image[20], 0x2f, target)
  const dimensions = image.readUInt32LE(21)
  assert.equal((dimensions & 0x3fff) + 1, original.readUInt32BE(16), target)
  assert.equal(((dimensions >>> 14) & 0x3fff) + 1, original.readUInt32BE(20), target)
  assert(image.length < original.length, target)
  saved += original.length - image.length
  pairs.update(file).update('\0').update(original).update(image)
}
// Both files of each pair were independently decoded and compared as RGBA.
assert.equal(pairs.digest('hex'), 'cfc32de9cf18bf0832b449877645767262b469d8fae9248d42e119979dd4b701',
  'WebP or PNG changed. Recheck decoded pixels and transparency before updating the asset set.')

for (const tool of TOOLS) assert(fs.existsSync(path.join(root, tool.icon)), tool.icon)
console.log(files.length, 'PNG assets verified, standalone WebP file savings before packaging:', saved, 'bytes')
