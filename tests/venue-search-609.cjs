'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const expandIncludes = require('./helpers/expand-wxml.cjs')
const { projectChoice } = require('../pages/common/project-save')
const projects = [
  { id: '1', name: '演出', venueName: '南区会展中心东侧主楼 Hall-B 二层', wiringSchedule: { lines: [1] }, notes: '不参与' },
  { id: '2', name: 'Hall-A', venueName: '北馆' },
  { id: '3', name: '旧项目' },
]
const css = fs.readFileSync(path.join(__dirname, '../app.wxss'), 'utf8')
assert.match(css, /\.project-venue-title\{[^}]*-webkit-line-clamp:2;[^}]*max-height:44px/)
assert.match(css, /\.project-venue-hint\{display:block;[^}]*white-space:nowrap;text-overflow:ellipsis;[^}]*13px\/20px/)
const choices = projects.map(projectChoice)
assert.deepEqual(choices[0], { id: '1', name: '演出', venueName: projects[0].venueName })
for (const [folder, name, moduleName] of [
  ['audio-wiring', 'wiring'], ['camera', 'camera', 'Camera'], ['led-screen', 'led', 'Led'],
  ['cable', 'cable', 'Cable'], ['limiter', 'limiter', 'Limiter'], ['spl', 'spl', 'Spl'],
  ['gain-structure', 'gain', 'Gain'],
]) {
  const base = path.join(__dirname, '../pages', folder, name)
  const markupPath = base + (name === 'spl' ? '.wxml' : '-overlays.wxml')
  const markup = expandIncludes(fs.readFileSync(markupPath, 'utf8'), markupPath)
  assert.match(markup, /placeholder="搜索项目名称或场地"/)
  assert.match(markup, /data-id="{{item.id}}"[^>]*>[\s\S]*?{{item.name}}[^]*?{{item.venueHint}}/)
  assert.match(markup, /item.venueHint \? 'project-venue-title' : ''[^>]+>{{item.name}}<\/view><view wx:if="{{item.venueHint}}" class="project-venue-hint">{{item.venueHint}}/)
  const controller = require(base + '-project')
  const page = {
    ...(moduleName ? controller['create' + moduleName + 'ProjectMethods']() : controller.methods),
    data: { projectDialogVisible: true, projectDialogStep: 'select', projectSheetVisible: true,
      projectStep: 'select', projectProjects: choices, projectTargetId: '' },
    _projectSnapshot: { projects }, _projectRevision: 1, _projectKeyboardEpisode: 2,
    _projectDialogRevision: 1, _ledProjectRevision: 1,
    setData(patch, done) { Object.assign(this.data, patch); if (done) done() },
  }
  const search = (value) => {
    const dataset = { step: 'select', dialogRevision: 1, projectRevision: 1, projectEpisode: 2 }
    const handler = page.onCameraProjectSearch || page.onProjectSearch
    handler.call(page, { currentTarget: { dataset }, detail: { value } })
    return page.data.filteredProjects || page.data.projectItems
  }
  const rows = search(' hall-b ')
  assert.equal(rows.length, 1, name)
  assert.equal(rows[0].id, '1')
  assert.equal(rows[0].name, '演出')
  assert.match(rows[0].venueHint, /….*Hall-B/)
  assert.deepEqual(Object.keys(rows[0]).sort(), ['id', 'name', 'venueHint'])
  assert.deepEqual(search('hall').map((row) => row.id), ['1', '2'])
  assert.deepEqual(search('旧项目'), [{ id: '3', name: '旧项目' }])
  assert.deepEqual(search('不参与'), [])
  assert.deepEqual(search(' '), projects.map(({ id, name }) => ({ id, name })))
  const long = { id: 'long', name: '项'.repeat(30), venueName: '馆'.repeat(46) + '东侧剧院' }
  page._projectSnapshot = { projects: [long] }
  page.data.projectProjects = [projectChoice(long)]
  assert.deepEqual(search('东侧剧院'), [{ id: long.id, name: long.name, venueHint: '…' + '馆'.repeat(6) + '东侧剧院' }])
}
console.log('Venue search passed for all seven project save dialogs')
