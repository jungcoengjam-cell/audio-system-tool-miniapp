'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const app = require('../app.json')

const root = path.resolve(__dirname, '..')
const routes = app.pages.concat(app.subPackages.flatMap(group => group.pages.map(page => group.root + '/' + page)))
for (const route of routes) {
  assert.doesNotMatch(route, /^pages\/(knowledge|troubleshoot)\//, '已下线页面不能重新注册')
}

const images = [
  ...['limiter', 'distance', 'cable', 'fill'].map(name => 'assets/home/knowledge-' + name + '.jpg'),
  ...['camera', 'dmx-address', 'gain-structure', 'led-screen'].map(name => 'assets/home/module-' + name + '-catalog.jpg'),
]
for (const file of ['data/knowledge.js', ...images]) {
  assert(!fs.existsSync(path.join(root, file)), '已下线页面的专用数据或素材仍在生产目录中 ' + file)
}

const sources = ['app.js', 'app.json', 'app.wxss']
for (const dir of ['pages', 'data', 'utils', 'templates', 'styles']) {
  for (const file of fs.readdirSync(path.join(root, dir), { recursive: true })) {
    if (/\.(js|json|wxml|wxss)$/.test(file)) sources.push(path.join(dir, file))
  }
}
for (const file of sources) {
  assert.doesNotMatch(file, /^pages[\\/](knowledge|troubleshoot)[\\/]/, file)
  const source = fs.readFileSync(path.join(root, file), 'utf8')
  assert.doesNotMatch(source, /(?:pages\/|\.\.\/)(?:knowledge|troubleshoot)\/|data\/knowledge\b/, file)
  for (const image of images) {
    assert(!source.includes(path.basename(image)), file + ' 仍在引用 ' + image)
  }
}
console.log('已确认知识详情和现场排查的路由、页面、专用数据与配图均已移除')
