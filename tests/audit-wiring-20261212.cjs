const assert = require('node:assert/strict')
const path = require('node:path')
const { test } = require('node:test')
const pageRoot = path.resolve(__dirname, '../pages/project-wiring') + path.sep
const performancePath = require.resolve('../utils/performance')
const wiring = require('../utils/project-wiring')
const { normalizeSchedule } = wiring
let calls = 0
wiring.normalizeSchedule = (value) => {
  calls++
  return normalizeSchedule(value)
}
const { createProject, saveProjectWiring } = require('../utils/records')

for (const envVersion of ['develop', 'trial', 'release']) {
  for (const scenario of ['空项目', '无设备表的历史线路', '已登记设备的项目']) {
    test(`${envVersion} 加载${scenario}`, (t) => {
      t.mock.method(console, 'info', () => {})
      // 性能开关首次读取后缓存，每个环境都重新加载页面和探针。
      for (const key of Object.keys(require.cache)) {
        if (key.startsWith(pageRoot) || key === performancePath) delete require.cache[key]
      }
      const storage = new Map()
      let clipboard
      global.wx = {
        getAccountInfoSync: () => ({ miniProgram: { envVersion } }),
        setClipboardData: ({ data }) => { clipboard = data },
        getStorageSync: (key) => structuredClone(storage.get(key) ?? ''),
        setStorageSync: (key, value) => storage.set(key, structuredClone(value)),
        removeStorageSync: (key) => storage.delete(key),
      }
      let page
      global.Page = (definition) => {
        page = { ...definition, setData(patch, done) { Object.assign(this.data, patch); done?.() } }
      }
      require('../pages/project-wiring/index')
      assert.equal(require(performancePath).isPerformanceMeasurementEnabled(), envVersion !== 'release')
      const { id } = createProject('测试项目')
      const legacy = scenario === '无设备表的历史线路'
      const hasDevices = scenario === '已登记设备的项目'
      const expectedReads = scenario === '空项目' ? 0 : 1
      if (legacy) {
        const saved = saveProjectWiring(id, {
          type: 'upsert',
          line: { fromDevice: '调音台', fromPort: '1', toPort: '2', buildType: 'finished', cableType: 'balanced', status: 'pending' },
        }, 0)
        assert.equal(saved.ok, true, saved.error)
        assert.equal(saved.schedule.devices, undefined)
      } else if (hasDevices) {
        const saved = saveProjectWiring(id, {
          type: 'add-devices', devices: [{ type: 'mixer', name: '数字调音台' }],
        }, 0)
        assert.equal(saved.ok, true, saved.error)
      }
      calls = 0
      page.onLoad({ id })
      page.onShow()
      assert.equal(page.data.project.id, id)
      assert.equal(page.data.lineCount, legacy ? 1 : 0)
      assert.equal(page.data.deviceCount, legacy || hasDevices ? 1 : 0)
      assert.equal(calls, expectedReads, '只在读取存储的线路时规范化')
      page.refreshWorkspace()
      page.copyCurrentText()
      assert.match(clipboard, legacy ? /调音台/ : /暂无线路/)
      assert.equal(calls, expectedReads, '刷新和复制时复用已经规范化的线路')
      if (hasDevices) assert.equal(page._schedule.devices[0].name, '数字调音台')
      else assert.equal(page._schedule.devices, undefined)
      page.onUnload()
      const { buildWorkspace } = require('../pages/project-wiring/workspace-model')
      assert.equal(buildWorkspace(undefined).lineCount, 0, '独立入口仍接受原始值')
    })
  }
}

test('独立清单、报告和汇总入口各规范化一次', () => {
  const { buildScheduleText, buildMaterialSummary } = require('../pages/project-wiring/schedule-summary')
  const { buildScheduleReportPages } = require('../pages/project-wiring/report')
  const raw = { version: 1, lines: [null] }
  calls = 0
  const report = buildScheduleReportPages('测试', raw, 'lines')
  assert.equal(report.lineCount, 0)
  assert.equal(calls, 1)
  assert.equal(report.text, buildScheduleText('测试', raw))
  assert.equal(calls, 2)
  assert.equal(buildMaterialSummary(raw).lineCount, 0)
  assert.equal(calls, 3)
})
