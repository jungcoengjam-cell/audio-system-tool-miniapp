const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

let registeredPage
let registeredComponent
global.Page = (definition) => { registeredPage = definition }
global.Component = (definition) => { registeredComponent = definition }

const modalCalls = []
const toastCalls = []
const timers = new Map()
const animationFrames = new Map()
let nextTimerId = 1
let nextFrameId = 1
let selectorQueries = 0
let canceledFrames = 0
const vibrationCalls = []
let heatCanvasNode
let overlayCanvasNode
let selectorCanvasWidth = 320
let selectorCanvasHeight = 300

global.setTimeout = (callback, delay = 0) => {
  const id = nextTimerId++
  timers.set(id, { callback, delay })
  return id
}
global.clearTimeout = (id) => timers.delete(id)

function makeCanvas() {
  const context = new Proxy({
    fieldRect: null,
    createImageData(width, height) {
      return { data: new Uint8ClampedArray(width * height * 4), width, height }
    },
    measureText() { return { width: 20 } },
    strokeRect(x, y, width, height) { this.fieldRect = { x, y, width, height } },
  }, {
    get(target, property) {
      if (property in target) return target[property]
      if (typeof property === 'string') return () => {}
      return undefined
    },
  })
  const canvas = {
    width: 0,
    height: 0,
    getContext() { return context },
    requestAnimationFrame(callback) {
      const id = nextFrameId++
      animationFrames.set(id, callback)
      return id
    },
    cancelAnimationFrame(id) {
      if (animationFrames.delete(id)) canceledFrames += 1
    },
  }
  return canvas
}

global.wx = {
  getAppBaseInfo: () => ({ theme: 'light' }),
  getWindowInfo: () => ({ pixelRatio: 1 }),
  createSelectorQuery() {
    let selections = []
    let rectCallback
    return {
      in() { return this },
      select(selector) { selections.push(selector); return this },
      fields() { return this },
      boundingClientRect(callback) { rectCallback = callback; return this },
      exec(callback) {
        selectorQueries += 1
        if (rectCallback) {
          rectCallback({ height: 220 })
          return
        }
        callback([
          { node: heatCanvasNode, width: selectorCanvasWidth, height: selectorCanvasHeight, left: 20, top: 100 },
          { node: overlayCanvasNode, width: selectorCanvasWidth, height: selectorCanvasHeight + 96, left: 20, top: 100 },
        ].slice(0, selections.length))
      },
    }
  },
  nextTick(callback) { callback() },
  onThemeChange() {},
  offThemeChange() {},
  onWindowResize() {},
  offWindowResize() {},
  vibrateShort(options) { vibrationCalls.push(options) },
  showModal(options) { modalCalls.push(options) },
  showToast(options) { toastCalls.push(options) },
}

require('../pages/spl/spl.js')
require('../pages/products/coverage/index.js')
const { SYSTEM_LEVELS, GROUPS, NEW_GROUP_OPTION, availableSpeakers, catalog, speakerSpec, createScene } = require('../pages/products/coverage/scene')
const { coveragePreferences } = require('../pages/products/coverage/record')
const { HEAT_COLORS } = require('../pages/products/coverage/field')

assert(registeredPage, '声压估算页面通过真实 Page 注册接口注册')
assert(registeredComponent, '声场覆盖面板通过真实 Component 注册接口注册')
assert(availableSpeakers.length > 1)
const primaryModel = availableSpeakers[0].model
const secondModel = availableSpeakers[1].model
const incompleteModel = catalog.find((item) => !Number.isFinite(item.horizontal) || !Number.isFinite(item.vertical)).model

const splWxml = fs.readFileSync(path.join(__dirname, '../pages/spl/spl.wxml'), 'utf8')
const splJs = fs.readFileSync(path.join(__dirname, '../pages/spl/spl.js'), 'utf8')
const splJson = JSON.parse(fs.readFileSync(path.join(__dirname, '../pages/spl/spl.json'), 'utf8'))
const app = JSON.parse(fs.readFileSync(path.join(__dirname, '../app.json'), 'utf8'))
const wxml = fs.readFileSync(path.join(__dirname, '../pages/products/coverage/index.wxml'), 'utf8')
const coverageWxss = fs.readFileSync(path.join(__dirname, '../pages/products/coverage/index.wxss'), 'utf8')
assert(Buffer.byteLength(wxml) <= 7980, '覆盖组件 WXML 保持在预算内')
assert(!/<details|<summary/i.test(wxml), '折叠交互使用微信原生控件')
assert(wxml.includes('id="heatCanvas"') && wxml.includes('id="coverageCanvas"'), '热图和交互覆盖层分属两张画布')
assert(wxml.includes('catchtouchmove="onCanvasTouchMove"'), '画布拖动阻止页面滚动')
assert(!wxml.includes('快速调整') && !/<slider\b/i.test(wxml), '移除独立快速调整卡和页面滑杆')
const summaryOffset = wxml.indexOf('class="field-summary"')
const fieldOffset = wxml.indexOf('class="card field-card"')
const settingsOffset = wxml.indexOf('class="card settings-card"')
const fieldStageOffset = wxml.indexOf('class="field-stage"')
const legendOffset = wxml.indexOf('class="legend"')
const notesOffset = wxml.indexOf('class="result-notes"')
assert(!wxml.includes('class="card readout"') && !wxml.includes('summaryMetrics'), '结果信息不再生成独立读数卡或六项指标循环')
assert(fieldOffset < summaryOffset && summaryOffset < fieldStageOffset && fieldStageOffset < legendOffset, '紧凑统计行位于画布卡顶部并在热图前')
assert(fieldStageOffset < legendOffset && legendOffset < notesOffset && notesOffset < settingsOffset, '说明紧随热图图例且位于设置卡之前')
const gestureHintOffset = wxml.indexOf('class="gesture-hint"')
assert(legendOffset < gestureHintOffset && gestureHintOffset < notesOffset
  && wxml.includes('class="gesture-hint">点音箱调朝向 · 拖准星测压</view>')
  && (wxml.match(/class="gesture-hint"/g) || []).length === 1
  && /\.gesture-hint\{[^}]*font-size:12px/.test(coverageWxss),
'手势提示常驻图例之后、说明之前且保持可读字号')
assert(!wxml.includes('seat-actions') && !wxml.includes('bindtap="selectSeat"') && !registeredComponent.methods.selectSeat, '移除快捷听音点入口与处理器')
assert.equal((wxml.match(/class="settings-tab /g) || []).length, 2, '音箱与场地设置显示为两个并列标签')
const settingsGroup = (wxml.match(/<view class="settings-tabs"[\s\S]*?<\/view>/) || [])[0] || ''
const settingsButtons = [...settingsGroup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
assert(settingsGroup.includes('role="group"') && settingsGroup.includes('aria-label="设置区域"'), '设置切换使用有名称的按钮组')
assert.equal(settingsButtons.length, 2, '设置按钮组包含两个原生按钮')
assert(settingsButtons.some(([, attributes, label]) => attributes.includes('aria-pressed="{{settingsTab == \'speaker\'}}"')
  && attributes.includes('data-tab="speaker"') && attributes.includes('bindtap="switchSettingsTab"') && label === '音箱设置'),
'音箱设置按钮暴露可访问的按下状态')
assert(settingsButtons.some(([, attributes, label]) => attributes.includes('aria-pressed="{{settingsTab == \'venue\'}}"')
  && attributes.includes('data-tab="venue"') && attributes.includes('bindtap="switchSettingsTab"') && label === '场地设置'),
'场地设置按钮暴露可访问的按下状态')
assert(!/role="tablist"|role="tab"|role="tabpanel"|aria-selected=/.test(wxml), '设置区域移除旧标签页语义')
assert(wxml.includes('wx:if="{{settingsTab == \'speaker\'}}"') && wxml.includes('wx:if="{{settingsTab == \'venue\'}}"'), '设置卡一次只展示一个标签面板')
assert(wxml.includes('aria-label="听音点') && wxml.includes('{{total ==') && wxml.includes('{{status}}') && wxml.includes('{{seatX}}') && wxml.includes('{{seatYText}}'), '听音点准确声压、状态和坐标保留给屏幕阅读器')
assert(wxml.includes('最高 {{maxSpl}}') && wxml.includes('最低 {{minSpl}}') && wxml.includes('级差 {{spreadDb}}'), '最高、最低与级差显示在图例附近单行')
assert(wxml.includes('class="speaker-switch-label"><switch') && /\.speaker-switch-label\{[^}]*width:44px;height:44px/.test(coverageWxss), '原生开关拥有至少 44×44 触区')
assert(/\.speaker-row\{[^}]*padding:0 8px 0 3px/.test(coverageWxss)
  && !/\.speaker-row\{[^}]*border-left:/.test(coverageWxss)
  && !coverageWxss.includes('.speaker-row.selected'), '选中行移除左侧竖条与整行底色，保留原文字起点')
assert(/\.selected \.num,\.selected \.name\{[^}]*color:var\(--theme-accent-text/.test(coverageWxss),
  '选中音箱编号与型号共同强调')
const editActionsMarkup = (wxml.match(/<view class="edit-actions">([\s\S]*?)<\/view>/) || [])[1] || ''
assert(!wxml.includes('class="field speaker-field"') && !coverageWxss.includes('.speaker-field') && !coverageWxss.includes('.equipment-value') && !coverageWxss.includes('.equipment-model'), '音箱型号不再常驻为独立选择行')
assert(/<button class="btn action" aria-label="更换音箱型号" bindtap="toggleCatalogPicker">更换<\/button>/.test(editActionsMarkup), '更换操作按下后打开型号选择器')
const groupActionsOffset = wxml.indexOf('<view class="group-actions">')
const editActionsOffset = wxml.indexOf('<view class="edit-actions">')
const groupActionsMarkup = wxml.slice(groupActionsOffset, editActionsOffset)
const groupPickerValueRule = (coverageWxss.match(/\.picker-value\{([^}]*)\}/) || [])[1] || ''
assert(groupActionsOffset >= 0 && editActionsOffset > groupActionsOffset
  && groupActionsMarkup.includes('<picker class="group-picker"') && groupActionsMarkup.includes('bindtap="toggleGroup"')
  && (editActionsMarkup.match(/<button\b/g) || []).length === 4
  && /\.group-actions\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:6px\}/.test(coverageWxss)
  && /\.edit-actions\{display:grid;grid-template-columns:repeat\(4/.test(coverageWxss),
'分组选择与整组操作、四项编辑操作保留为两行，分别使用两列和四列')
assert(groupPickerValueRule.includes('min-height:44px') && groupPickerValueRule.includes('justify-content:center')
  && groupPickerValueRule.includes('white-space:normal') && groupPickerValueRule.includes('word-break:break-all'),
'分组选择器保留44px触区并居中显示，长组名可以换行')
assert(/\.room-fields\{display:grid;grid-template-columns:repeat\(2/.test(coverageWxss), '六项场地输入按两列三行紧凑排列')
assert(wxml.includes('暂无音箱，点击「＋添加」选择型号。') && !wxml.includes('reimportEstimate')
  && !coverageWxss.includes('.room-actions') && !registeredComponent.methods.reimportEstimate, '场地设置不再提供手动重新带入入口')
assert(!coverageWxss.includes('.settings-panel') && /\.legend-stats\{[^}]*font-size:11px/.test(coverageWxss), '移除无用面板样式且统计行维持可读字号')
assert(wxml.includes('<scroll-view class="contributions" scroll-x="{{true}}"') && wxml.includes('contribution-list'), '多箱贡献可单行横向查看')
assert(wxml.includes('aria-live="polite"') && wxml.includes('class="loss-grid"') && wxml.indexOf('class="loss-grid"') > notesOffset, '听音点实时更新保留，损失分项放在说明内')
assert(wxml.includes('catchtap="toggleResultNotes"') && wxml.includes('wx:if="{{notesExpanded}}"'), '产品与安装说明默认收起并与读数区结果操作隔离')
assert(registeredComponent.methods.requestResultActions && registeredComponent.methods.dismissResultActions
  && registeredComponent.methods.showPowerHelp
  && registeredComponent.methods.getCoverageRecord && registeredComponent.methods.getCoveragePreferences
  && registeredComponent.methods.resetCoverage && registeredComponent.properties.actionsVisible,
'覆盖操作显隐由父页控制，组件提供记录、偏好、重置和功率说明接口')
assert(!Object.hasOwn(registeredComponent.data, 'resultActionsVisible'), '覆盖组件不再复制父页操作栏显隐状态')
const summaryMarkup = (wxml.match(/<view class="field-summary"[^>]*>/) || [])[0] || ''
const legendMarkup = (wxml.match(/<view class="legend"[^>]*>/) || [])[0] || ''
assert(summaryMarkup.includes('role="group"') && summaryMarkup.includes('bindtap="requestResultActions"'), '覆盖读数可请求显示四项结果操作')
assert(legendMarkup.includes('role="button"') && legendMarkup.includes('bindtap="requestResultActions"'), '覆盖图例可请求显示四项结果操作')
assert(wxml.includes('<slot/>') && /\.field-card\{[^}]*position:relative/.test(coverageWxss)
  && !wxml.includes('cov-share') && !coverageWxss.includes('.cov-share'), '覆盖卡用默认 slot 投放父页操作，不再维护独立单键样式')
const actionTemplate = (splWxml.match(/<template name="splResultActions">([\s\S]*?)<\/template>/) || [])[1] || ''
const actionButtons = [...actionTemplate.matchAll(/<button\b[^>]*class="action-button"[^>]*>([\s\S]*?)<\/button>/g)]
assert.equal(actionButtons.length, 4, '父页共享模板精确包含四个结果操作')
assert(actionTemplate.includes("resultActionsVisible ? 'result-actions-visible' : ''")
  && actionTemplate.includes('aria-hidden="{{!resultActionsVisible}}"') && actionTemplate.includes('class="result-scrim')
  && actionTemplate.includes('bindtap="requestReset"') && actionTemplate.includes('bindtap="openSharePreview"')
  && actionTemplate.includes('bindtap="toggleCurrentFavorite"') && actionTemplate.includes('bindtap="openProjectSheet"'),
'估算和覆盖通过同一个四键模板共享遮罩、禁用状态和动作入口')
assert.equal((splWxml.match(/is="splResultActions"/g) || []).length, 2, '声压估算与声场覆盖各投放同一个结果操作模板')
assert(splWxml.includes('wx:if="{{!covering}}" is="splResultActions"')
  && splWxml.includes('wx:if="{{covering}}" is="splResultActions"')
  && splWxml.includes('bind:actions="toggleCoverageActions"') && splWxml.includes('bind:dismiss="hideResultActions"')
  && splWxml.includes('actions-visible="{{covering && resultActionsVisible}}"'),
'模式条件只显示一组固定 ID，组件只在读数、图例请求显隐并在触摸时关闭')
assert(!/class="overlay"[^>]*bindtap="requestResultActions"/.test(wxml), '画布交互不触发结果操作栏')
assert(wxml.includes('wx:for="{{speakerSummaryRows}}"'), '音箱参数使用紧凑五行数据列表')
const notesMarkup = wxml.slice(notesOffset, settingsOffset)
assert(!/<input\b|<picker\b/.test(notesMarkup), '结果区产品与安装参数只读展示')
assert(wxml.includes('{{seatX}}') && wxml.includes('{{seatYText}}') && wxml.includes('{{total') && wxml.includes('{{status}}'), '听音点精确声压、状态和坐标在画布可访问标签中保留')
assert(notesMarkup.includes('{{contributions}}') && notesMarkup.includes('{{lossMetrics}}'), '音箱贡献与三项损耗在说明中保留')
assert(notesMarkup.includes('{{speakerSummaryRows}}') && notesMarkup.includes('0 dB 对应额定功率'), '说明中保留紧凑参数行和额定功率提示')
assert(wxml.includes('<block wx:if="{{modelPickerOpen}}">') && wxml.includes('<block wx:else>')
  && wxml.includes('class="catalog-options"') && wxml.includes('wx:for="{{catalogOptions}}" wx:key="model"')
  && wxml.includes('data-model="{{item.model}}"') && wxml.includes('bindtap="onCatalogChange"')
  && !wxml.includes('range="{{catalogOptions}}"') && !wxml.includes('catalogIndex'), '型号搜索结果显示为可直接点击的过滤列表')
assert(wxml.includes("{{addingSpeaker ? '添加音箱' : '更换 #") && wxml.includes('bindtap="cancelAddSpeaker"'), '选型界面明确添加或换型并可取消')
assert(wxml.includes('无匹配型号，请改关键词。'), '空搜索结果提示用户调整关键词')
assert(wxml.includes('class="room-fields"') && wxml.includes('{{item.unit}}') && !wxml.includes('roomExpanded'), '场地输入和单位在场地标签内保留')
assert(/<button\b(?=[^>]*class="info")(?=[^>]*aria-label="模拟功率说明")(?=[^>]*catchtap="showPowerHelp")[^>]*>[\s\S]*?<\/button>\s*<picker class="system-level-picker"/.test(wxml), '模拟功率帮助按钮独立位于 picker 前并通过 catchtap 触发')
assert(wxml.includes('<picker class="system-level-picker" range="{{systemLevelOptions}}" value="{{systemLevelIndex}}" bindchange="onSystemLevelChange"'), '工作电平使用原生六档 picker')
assert(wxml.includes('模拟输入功率') && wxml.includes('{{powerLabel}}') && wxml.includes('{{powerExample}}'), '工作电平控件显示当前额定功率比例和单箱示例')
assert(wxml.includes('{{systemLevelText}}'), '系统电平 dB 独立显示，比例标签不重复 dB')
assert(wxml.includes('class="legend-meta"') && wxml.includes('每格 3 dB') && wxml.includes('{{powerCaption}}') && wxml.includes('{{maxSpl}}') && wxml.includes('{{minSpl}}') && wxml.includes('{{spreadDb}}'), '热图图例解释每格声压与系统电平模拟比例')
assert(wxml.includes('wx:for="{{heatColors}}" wx:key="*this"') && wxml.includes('style="background-color: {{item}}"'), '色条离散颜色按渲染器色阶同源循环')
assert(/\.legend-target-mark\{[^}]*left:37\.5%/.test(coverageWxss) && /\.legend-target-label\{[^}]*left:37\.5%/.test(coverageWxss), '目标标记和标签对齐色条第六格起点')
assert(/\.canvas\{[^}]*height:435rpx;min-height:190px;max-height:300px/.test(coverageWxss) && /\.field-stage\{[^}]*padding-bottom:96px/.test(coverageWxss), '热图高度紧凑且保留画布控制区')
assert.equal((splWxml.match(/class="spl-mode-button /g) || []).length, 2, '同页保留两个常驻分段按钮')
assert(splWxml.includes('aria-pressed="{{!covering}}"') && splWxml.includes('aria-pressed="{{covering}}"'), '分段按钮状态有 aria-pressed')
assert(splWxml.includes('hidden="{{covering}}"') && splWxml.includes('hidden="{{!covering}}"'), '两层内容由 hidden 原生属性切换')
assert(splWxml.includes('class="spl-coverage-stage') && splWxml.includes('正在准备声场排布'), '保留覆盖 stage 与异步加载提示')
assert(splWxml.includes('<coverage-panel wx:if="{{coverageRequested}}"')
  && splWxml.includes('bind:ready="onCoverageReady"')
  && splWxml.includes('actions-visible="{{covering && resultActionsVisible}}"')
  && splWxml.includes('bind:actions="toggleCoverageActions"')
  && splWxml.includes('bind:dismiss="hideResultActions"')
  && splWxml.includes('is="splResultActions"'), '面板首次需要时挂载并使用父页四键操作栏')
assert(splWxml.includes('isCalculationPending&&!covering'), '覆盖报告在估算输入仍待计算时也能分享')
assert.equal([...splWxml.matchAll(/disabled="\{\{[^\"]*\(isCalculationPending&&!covering\)/g)].length, 3, '分享、保存和重试仍在估算待计算时禁用')
assert(splWxml.includes('aria-label="{{covering ? \'声场覆盖\' : \'声压级\'}}结果图片"'), '预览图片的辅助名称随当前模式变化')
assert.equal(splJson.usingComponents['coverage-panel'], '/pages/products/coverage/index')
assert.equal(splJson.componentPlaceholder['coverage-panel'], 'view')
assert.equal(splJson.navigationBarTitleText, '声压级')
assert(!/navigateTo|navigateBack|redirectTo|getCurrentPages/.test(splJs), '同页切换不使用路由堆栈或传草稿')
assert.match(fs.readFileSync(path.join(__dirname, '../styles/spl-modes.wxss'), 'utf8'), /prefers-reduced-motion/)
assert.match(fs.readFileSync(path.join(__dirname, '../styles/spl-modes.wxss'), 'utf8'), /transform:translateX\(100%\)/)
assert(!app.subPackages.find((item) => item.root === 'pages/products').pages.includes('coverage/index'), '组件不再单独注册为页面路由')
assert(!wxml.includes('自定义') && !wxml.includes('loadDemo') && !wxml.includes('onSpeakerFieldBlur'), '不提供虚构音箱或音箱参数手填')
assert(!wxml.includes('restoreSpeakerSpec') && !wxml.includes('referenceSpec'), '没有手动恢复或覆盖产品声学参数入口')

function createPage() {
  return {
    ...registeredPage,
    data: JSON.parse(JSON.stringify(registeredPage.data)),
    setData(values, callback) {
      Object.assign(this.data, values)
      if (callback) callback()
    },
  }
}

function applyComponentSetData(instance, values) {
  for (const [path, value] of Object.entries(values)) {
    const match = /^(\w+)\[(\d+)\]\.(\w+)$/.exec(path)
    if (match) instance.data[match[1]][Number(match[2])][match[3]] = value
    else instance.data[path] = value
  }
  instance.lastSetData = values
}

assert.equal(registeredComponent.properties.source.value, null, '隐藏预挂载默认不生成声场输入')
assert.deepEqual(registeredComponent.data.catalogOptions, [], '预挂载不提前组装完整型号列表')

function createComponent(source = { model: '', count: 0 }, active = true, ready = true, onReady, canvasSize = { width: 320, height: 300 }) {
  selectorCanvasWidth = canvasSize.width
  selectorCanvasHeight = canvasSize.height
  heatCanvasNode = makeCanvas()
  overlayCanvasNode = makeCanvas()
  const instance = {
    data: JSON.parse(JSON.stringify(registeredComponent.data)),
    setDataCalls: 0,
    setData(values, callback) {
      this.setDataCalls += 1
      applyComponentSetData(this, values)
      if (callback) callback()
    },
    triggerEvent(name) {
      if (name === 'ready' && onReady) onReady()
    },
  }
  for (const [key, value] of Object.entries(registeredComponent.methods)) instance[key] = value
  instance.data.source = source
  instance.data.active = active
  registeredComponent.lifetimes.attached.call(instance)
  if (ready) registeredComponent.lifetimes.ready.call(instance)
  return instance
}

function setSource(instance, source) {
  instance.data.source = source
  registeredComponent.properties.source.observer.call(instance, source)
}

function canvasPointFor(instance, x, y) {
  const { length, width } = instance._scene
  const rect = instance._heatCanvasNode.getContext('2d').fieldRect
  assert(rect, 'the rendered field border supplies test coordinates')
  const scale = rect.width / length
  return {
    x: rect.x + x * scale,
    y: rect.y + (width / 2 - y) / width * rect.height,
    scale,
    left: rect.x,
    top: rect.y,
  }
}

function setActive(instance, active) {
  instance.data.active = active
  registeredComponent.properties.active.observer.call(instance, active)
}

function event(field, value) {
  return { currentTarget: { dataset: { field } }, detail: { value } }
}

function confirmModal(index, confirm, content) {
  const call = modalCalls[index]
  assert(call, '预期的确认弹窗已显示')
  call.success({ confirm, content })
}

function flushAnimationFrame(id) {
  const callback = animationFrames.get(id)
  assert(callback, '排队的画布帧仍有效')
  animationFrames.delete(id)
  callback()
}

function flushTimer(id) {
  const timer = timers.get(id)
  assert(timer, '待执行的节流定时器有效')
  timers.delete(id)
  timer.callback()
}

const splPage = createPage()
assert.equal(splPage.data.coverageSource, null, '首次进入声压估算时覆盖来源保持未初始化')
let prewarmWrites = 0
const originalSetStorageSync = wx.setStorageSync
wx.setStorageSync = () => { prewarmWrites += 1 }
registeredPage.onReady.call(splPage)
wx.setStorageSync = originalSetStorageSync
assert.equal(splPage.data.coverageRequested, true, '声压估算 onReady 仅预挂载隐藏覆盖面板')
assert.equal(splPage.data.covering, false, '预挂载不切换离开的声压页面')
assert.equal(prewarmWrites, 0, '隐藏预挂载不写任何偏好')
const estimateModel = splPage.data.selectedSpeaker.model
assert.equal(splPage.openCoverage(), true, '声压估算可切入覆盖模式')
assert.equal(splPage.data.covering, true)
assert.equal(splPage.data.coverageRequested, true)
assert.equal(splPage.data.coverageSource.model, estimateModel)
assert.equal(splPage.data.coverageSource.count, 1)
assert.equal(splPage.openCoverage(), false, '重复点击当前模式不重复切换')
const panelSource = { model: primaryModel, count: 1 }
const modalCountBeforePreloadedSource = modalCalls.length
for (const updateOrder of ['source-first', 'active-first']) {
  const hiddenPanel = createComponent(null, false, true)
  const queryCountBeforeActivation = selectorQueries
  assert.equal(hiddenPanel._scene, null, '隐藏预挂载期间不构造场景')
  assert.equal(hiddenPanel.data.catalogOptions.length, 0)
  if (updateOrder === 'source-first') {
    setSource(hiddenPanel, panelSource)
    assert.equal(hiddenPanel._scene.speakers.length, 1, '首次真实来源才构造声场场景')
    assert.equal(selectorQueries, queryCountBeforeActivation, '尚未激活时来源初始化不查询画布')
    setActive(hiddenPanel, true)
  } else {
    setActive(hiddenPanel, true)
    assert.equal(selectorQueries, queryCountBeforeActivation, '激活空面板不查询画布')
    setSource(hiddenPanel, panelSource)
  }
  assert.equal(selectorQueries, queryCountBeforeActivation + 1, `${updateOrder}时首次来源只触发一次画布查询`)
  assert.equal(modalCalls.length, modalCountBeforePreloadedSource, '首次真实来源不弹估算更换确认')
  registeredComponent.lifetimes.detached.call(hiddenPanel)
}
const dragClosesPicker = createComponent({ model: primaryModel, count: 2 }, false, false)
dragClosesPicker.beginAddSpeaker()
assert(dragClosesPicker.data.catalogOptions.length > 0, '打开添加器时才生成型号候选')
dragClosesPicker.selectSpeakerForDrag(dragClosesPicker._scene.speakers[1])
assert.deepEqual(dragClosesPicker.data.catalogOptions, [], '画布选中并关闭选择器时清空候选，不重建完整目录')
registeredComponent.lifetimes.detached.call(dragClosesPicker)

const urgentOpenPage = createPage()
const urgentOpenPanel = createComponent(null, false, false)
const urgentOpenQueryCount = selectorQueries
assert.equal(urgentOpenPage.openCoverage(), true, '组件尚未 ready 时允许用户立即打开覆盖')
setSource(urgentOpenPanel, urgentOpenPage.data.coverageSource)
setActive(urgentOpenPanel, true)
assert(urgentOpenPanel._scene, '紧急打开时来源先完成初始化')
assert.equal(selectorQueries, urgentOpenQueryCount, '组件 ready 前不提前查画布')
registeredComponent.lifetimes.ready.call(urgentOpenPanel)
assert.equal(selectorQueries, urgentOpenQueryCount + 1, '组件 ready 后紧急打开只查询一次画布')
assert.equal(modalCalls.length, modalCountBeforePreloadedSource, '紧急首次打开无误提示')
registeredComponent.lifetimes.detached.call(urgentOpenPanel)

const firstOpenQueries = selectorQueries
const readyPanel = createComponent(splPage.data.coverageSource, true, true, () => registeredPage.onCoverageReady.call(splPage))
assert.equal(selectorQueries, firstOpenQueries + 1, '首次打开已预挂载面板只查询一次画布')
assert.equal(splPage.data.coverageReady, true, '子组件 ready 事件解除加载提示')
assert.equal(readyPanel.data.catalogOptions.length, 0, '进入覆盖时尚未构造型号候选列表')
const coverageActionEvents = []
readyPanel.triggerEvent = (name, detail) => coverageActionEvents.push({ name, detail })
readyPanel.data.shareDisabled = false
readyPanel.requestResultActions()
assert.deepEqual(coverageActionEvents, [{ name: 'actions', detail: { canUse: true, canReset: true } }],
  '覆盖读数把当前可分享和可重置状态交给父页操作栏')
assert(readyPanel.getCoverageRecord().resultText.includes('声场覆盖模拟'), '覆盖记录保留独立的声场模拟语义')
assert(readyPanel.getCoveragePreferences().coverage.version === 1, '覆盖偏好使用版本化布局快照')
readyPanel.data.actionsVisible = true
readyPanel.toggleResultNotes()
assert.equal(readyPanel.data.notesExpanded, true, '说明可在父操作栏显示时展开')
assert.deepEqual(coverageActionEvents.at(-1), { name: 'dismiss', detail: undefined }, '说明展开只关闭操作栏，不触发结果行')
readyPanel.data.actionsVisible = false
readyPanel.dismissResultActions()
assert.equal(coverageActionEvents.filter((item) => item.name === 'dismiss').length, 1, '隐藏操作栏时不额外跨组件发关闭事件')
readyPanel.data.shareDisabled = true
readyPanel.requestResultActions()
assert.deepEqual(coverageActionEvents.at(-1), { name: 'actions', detail: { canUse: false, canReset: true } },
  '未就绪画布通知父栏禁用分享相关动作')
readyPanel.data.shareDisabled = false
readyPanel._dragMode = 'move'
assert.equal(readyPanel.getCoverageRecord(), null, '拖动时不暴露可分享记录')
readyPanel.requestResultActions()
assert.deepEqual(coverageActionEvents.at(-1), { name: 'actions', detail: { canUse: false, canReset: true } },
  '拖动期间不允许启用分享操作')
readyPanel._dragMode = null
const resetProbe = {
  data: { coverageRestoreError: '之前的快照无法恢复' },
  setMapControlsVisible() {},
  setData(values) { Object.assign(this.data, values) },
  syncView() {},
}
resetProbe.applyNewScene = registeredComponent.methods.applyNewScene
registeredComponent.methods.resetCoverage.call(resetProbe)
assert.equal(resetProbe._scene.speakers.length, 0, '覆盖重置清空当前布置')
assert.equal(resetProbe.data.coverageRestoreError, '', '成功重置后清除快照恢复提示')
const savedCoverageCanvasState = [heatCanvasNode, overlayCanvasNode, selectorCanvasWidth, selectorCanvasHeight]
const savedCoveragePreferences = coveragePreferences(createScene({ model: primaryModel, count: 2 })).coverage
const restoredCoveragePanel = createComponent({ model: secondModel, count: 1, coverage: savedCoveragePreferences }, false, false)
assert.equal(restoredCoveragePanel._scene.speakers.length, 2, '存档覆盖布局优先于当前声压估算型号和数量')
assert.equal(restoredCoveragePanel._scene.speakers[0].model, primaryModel)
assert.equal(restoredCoveragePanel.data.scrollTarget, `s${restoredCoveragePanel._scene.selectedId}`, '重新挂载恢复布置时定位当前选中音箱')
assert.equal(restoredCoveragePanel.data.coverageRestoreError, '', '有效布局不显示恢复错误')
const invalidCoveragePanel = createComponent({ model: primaryModel, count: 2, coverage: null }, false, false)
assert.equal(invalidCoveragePanel._scene.speakers.length, 0, 'null 覆盖快照失败时载入空白布置而不替换为声压估算音箱')
assert(invalidCoveragePanel.data.coverageRestoreError.includes('声压估算保持不变'), '无效快照通过现有错误提示说明估算保持不变')
for (const instance of [restoredCoveragePanel, invalidCoveragePanel]) registeredComponent.lifetimes.detached.call(instance)
heatCanvasNode = savedCoverageCanvasState[0]
overlayCanvasNode = savedCoverageCanvasState[1]
selectorCanvasWidth = savedCoverageCanvasState[2]
selectorCanvasHeight = savedCoverageCanvasState[3]
assert.equal(readyPanel._scene.speakers.length, 1)
assert.equal(heatCanvasNode.height, 300, '热图画布保持原高度')
assert.equal(overlayCanvasNode.height, 396, '交互画布仅多出九十六像素控件区')
assert.deepEqual(SYSTEM_LEVELS, [0, -3, -6, -10, -12, -15])
assert.equal(readyPanel._scene.systemLevelDb, -10, '新布置默认使用相对额定 −10 dB')
assert.equal(readyPanel._scene.speakers[0].model, 'TS-803C', '当前默认实例是 TS-803C')
assert.equal(readyPanel._scene.speakers[0].ratedPower, 300, 'TS-803C 的产品额定功率为 300 W')
assert.deepEqual(readyPanel.data.systemLevelOptions, [
  '100% 额定功率（0 dB）',
  '50.1% 额定功率（−3 dB）',
  '25.1% 额定功率（−6 dB）',
  '10% 额定功率（−10 dB）',
  '6.3% 额定功率（−12 dB）',
  '3.2% 额定功率（−15 dB）',
])
assert.equal(readyPanel.data.systemLevelIndex, 3)
assert.equal(readyPanel.data.systemLevelText, '−10 dB')
assert.equal(readyPanel.data.powerLabel, '额定的 10%')
assert.equal(readyPanel.data.powerCaption, '每只按 10% 额定功率模拟')
assert.equal(readyPanel.data.powerExample, '#1 TS-803C · 300 W → 30 W')
const powerHelpScene = JSON.stringify(readyPanel._scene)
const powerHelpLevelIndex = readyPanel.data.systemLevelIndex
const originalActionsVisible = readyPanel.data.actionsVisible
const powerHelpEvents = []
const originalPowerHelpTrigger = readyPanel.triggerEvent
readyPanel.data.actionsVisible = true
readyPanel.triggerEvent = name => powerHelpEvents.push(name)
readyPanel.showPowerHelp()
assert.deepEqual(powerHelpEvents, ['dismiss'], '打开模拟功率说明前关闭结果操作层')
assert.deepEqual(modalCalls.at(-1), {
  title: '什么是模拟输入功率？',
  content: '0 dB 以每只音箱的额定功率为基准。每降低 3 dB，模拟输入功率约减半。\n\n这里的 dB 仅用于声场模拟，不能直接对应调音台推子位置、数字电平表读数（dBFS）或功放实际输出功率。',
  showCancel: false,
  confirmText: '知道了',
}, '模拟输入功率说明准确区分相对模拟和设备实际输出')
assert.equal(JSON.stringify(readyPanel._scene), powerHelpScene, '查看模拟输入功率说明不改变场景')
assert.equal(readyPanel.data.systemLevelText, '−10 dB', '查看模拟输入功率说明不改变当前电平')
assert.equal(readyPanel.data.systemLevelIndex, powerHelpLevelIndex, '查看模拟输入功率说明不改变 picker 选择')
readyPanel.triggerEvent = originalPowerHelpTrigger
readyPanel.data.actionsVisible = originalActionsVisible
assert.deepEqual(readyPanel.data.heatColors, HEAT_COLORS, '图例使用热图渲染的十六级色值')
assert.equal(readyPanel.data.legendMin, '<65')
assert.equal(readyPanel.data.legendTarget, '80')
assert.equal(readyPanel.data.legendMax, '≥107')
assert.equal('summaryMetrics' in readyPanel.data, false, '结果改用画布卡直接数据，移除旧六项循环')
assert.notEqual(readyPanel.data.maxSpl, '—', '有效场地读数生成观众区最高值')
assert.notEqual(readyPanel.data.minSpl, '—', '有效场地读数生成观众区最低值')
assert.notEqual(readyPanel.data.spreadDb, '—', '有效场地读数生成声压级差')
const preparedEstimatePage = createPage()
preparedEstimatePage.data.covering = true
preparedEstimatePage.resultReportSignature = 'ready-estimate-signature'
preparedEstimatePage.resultReportPendingSignature = ''
preparedEstimatePage._reportPreparation = { ready: true, signature: 'ready-estimate-signature' }
preparedEstimatePage.data.resultReportImagePath = '/tmp/ready-estimate.png'
preparedEstimatePage.data.resultReportPreviewVisible = true
assert.equal(preparedEstimatePage.backToEstimate(), true, '没有打开覆盖分享时可返回估算')
assert.equal(preparedEstimatePage.data.resultReportImagePath, '/tmp/ready-estimate.png', '保留已生成的估算图片缓存')
assert.equal(preparedEstimatePage.data.resultReportPreviewVisible, true)
assert.equal(preparedEstimatePage._reportPreparation.ready, true, '保留已完成的估算预生成任务')
const coverageSharePage = createPage()
coverageSharePage._pageVisible = true
coverageSharePage._isUnloaded = false
coverageSharePage._inputRevision = 4
coverageSharePage._shareCloseRevision = 0
coverageSharePage.resultReportRevision = 6
coverageSharePage.resultReportSignature = 'estimate-signature'
coverageSharePage.resultReportPendingSignature = 'estimate-pending'
coverageSharePage._resultReportImageTheme = 'light'
coverageSharePage._reportPreparation = { ready: true }
coverageSharePage.data.covering = true
coverageSharePage.data.canUseResultActions = false
coverageSharePage.data.isCalculationPending = true
coverageSharePage.data.resultReportImagePath = '/tmp/old-estimate.png'
coverageSharePage.data.resultReportPreviewVisible = true
const coverageExportRequests = []
const coverageTransitionTimer = (before) => {
  const scheduled = [...timers.entries()].filter(([id]) => !before.has(id))
  assert.equal(scheduled.length, 1, '首次覆盖分享只安排一个入场等待')
  assert.equal(scheduled[0][1].delay, 320, '首次覆盖导出等待完整的 320 ms 入场动画')
  return scheduled[0][0]
}
coverageSharePage.selectComponent = (selector) => {
  assert.equal(selector, '#coveragePanel')
  return {
    exportCoverageReport(page, callbacks) {
      assert.equal(page, coverageSharePage)
      coverageExportRequests.push(callbacks)
      return true
    },
  }
}
assert.equal(coverageSharePage.openSharePreview(), false, '估算分享入口在覆盖模式下不生成旧估算图')
const vibrationCallsBeforeCoverageOpen = vibrationCalls.length
const timersBeforeCoverageOpen = new Set(timers.keys())
assert.equal(coverageSharePage.openCoverageShare(), true, '覆盖面板可独立打开共享预览而不依赖有效估算')
assert.equal(vibrationCalls.length, vibrationCallsBeforeCoverageOpen + 1)
assert.equal(vibrationCalls.at(-1).type, 'light', '覆盖分享入口沿用估算入口的轻触感')
assert.equal(coverageSharePage.data.shareSheetVisible, true)
assert.equal(coverageSharePage.data.isGeneratingResultReport, true)
assert.equal(coverageExportRequests.length, 0, '图片导出不会在分享弹窗开始入场时触发')
assert.equal(coverageSharePage.data.resultReportImagePath, '', '覆盖导出先清除可能残留的估算图片路径')
assert.equal(coverageSharePage.resultReportSignature, '', '覆盖导出清除估算签名缓存')
assert.equal(coverageSharePage.resultReportPendingSignature, '')
assert.equal(coverageSharePage._reportCacheCheckRevision, 0, '覆盖导出取消估算缓存检查')
assert.equal(coverageSharePage._resultReportImageTheme, '')
assert.equal(coverageSharePage._reportPreparation, null, '覆盖导出取消估算预生成缓存')
flushTimer(coverageTransitionTimer(timersBeforeCoverageOpen))
assert.equal(coverageExportRequests.length, 1, '320 ms 入场完成后恰好启动一次覆盖导出')
assert.equal(coverageExportRequests[0].isCurrent(), true)
const vibrationCallsBeforeCoverageSuccess = vibrationCalls.length
coverageExportRequests[0].onSuccess('/tmp/coverage.png', 2330)
assert.equal(vibrationCalls.length, vibrationCallsBeforeCoverageSuccess, '导出完成不再额外触感')
assert.equal(coverageSharePage.data.resultReportImagePath, '/tmp/coverage.png')
assert.equal(coverageSharePage.data.resultReportCanvasHeight, 2330)
assert.equal(coverageSharePage.data.resultReportPreviewVisible, true)
assert.equal(coverageSharePage.data.isGeneratingResultReport, false)
const savedImageApis = {
  previewImage: wx.previewImage,
  showShareImageMenu: wx.showShareImageMenu,
  saveImageToPhotosAlbum: wx.saveImageToPhotosAlbum,
}
const coveragePreviewCalls = []
const coverageShareCalls = []
const coverageSaveCalls = []
wx.previewImage = (options) => coveragePreviewCalls.push(options)
wx.showShareImageMenu = (options) => coverageShareCalls.push(options)
wx.saveImageToPhotosAlbum = (options) => coverageSaveCalls.push(options)
const timersBeforeCoveragePreview = new Set(timers.keys())
assert.equal(coverageSharePage.previewResultReportImage(), true, '覆盖图片可走现有原图预览链路')
for (const timerId of timers.keys()) {
  if (!timersBeforeCoveragePreview.has(timerId)) clearTimeout(timerId)
}
assert.equal(coverageSharePage.shareResultReportImage(), true, '覆盖图片可走现有微信分享链路')
assert.equal(coverageSharePage.saveResultReportImage(), true, '覆盖图片可走现有相册保存链路')
assert.equal(coveragePreviewCalls[0].current, '/tmp/coverage.png')
assert.equal(coverageShareCalls[0].path, '/tmp/coverage.png')
assert.equal(coverageSaveCalls[0].filePath, '/tmp/coverage.png')
Object.assign(wx, savedImageApis)
coverageSharePage.closeSharePreview({ silent: true })
const requestsBeforeEarlyClose = coverageExportRequests.length
const timersBeforeEarlyClose = new Set(timers.keys())
assert.equal(coverageSharePage.openCoverageShare(), true, '关闭后可重新生成当前覆盖图')
const delayedEarlyExport = coverageTransitionTimer(timersBeforeEarlyClose)
const timersBeforeEarlyCloseTransition = new Set(timers.keys())
assert.equal(coverageSharePage.closeSharePreview(), true, '首次图片开始前可以关闭弹窗')
const earlyCloseTransition = coverageTransitionTimer(timersBeforeEarlyCloseTransition)
flushTimer(delayedEarlyExport)
assert.equal(coverageExportRequests.length, requestsBeforeEarlyClose, '入场期间提前关闭会取消尚未开始的导出')
flushTimer(earlyCloseTransition)
assert.equal(coverageSharePage.data.shareSheetVisible, false)
assert.equal(coverageSharePage.data.resultReportImagePath, '')
for (const reason of ['mode switch', 'unload']) {
  const canceledOpenPage = createPage()
  canceledOpenPage._pageVisible = true
  canceledOpenPage._isUnloaded = false
  canceledOpenPage.data.covering = true
  let componentSelections = 0
  let componentExports = 0
  canceledOpenPage.selectComponent = () => {
    componentSelections += 1
    return { exportCoverageReport: () => { componentExports += 1; return true } }
  }
  const timersBeforeCanceledOpen = new Set(timers.keys())
  assert.equal(canceledOpenPage.openCoverageShare(), true)
  const delayedExport = coverageTransitionTimer(timersBeforeCanceledOpen)
  if (reason === 'mode switch') canceledOpenPage.backToEstimate()
  else canceledOpenPage._isUnloaded = true
  flushTimer(delayedExport)
  assert.equal(componentExports, 0, `${reason} during entry prevents starting the export`)
  assert.equal(componentSelections, reason === 'mode switch' ? 1 : 0,
    `${reason} during entry only resolves the component when close cleanup requires it`)
  assert.equal(canceledOpenPage.data.resultReportImagePath, '')
}
const timersBeforeStaleExport = new Set(timers.keys())
assert.equal(coverageSharePage.openCoverageShare(), true)
flushTimer(coverageTransitionTimer(timersBeforeStaleExport))
const staleCoverageCallbacks = coverageExportRequests.at(-1)
coverageSharePage.closeSharePreview({ silent: true })
staleCoverageCallbacks.onSuccess('/tmp/stale-coverage.png', 2330)
assert.equal(staleCoverageCallbacks.isCurrent(), false)
assert.equal(coverageSharePage.data.resultReportImagePath, '', '关闭期间完成的导出不得重新写入图片路径')
const timersBeforeFailureExport = new Set(timers.keys())
assert.equal(coverageSharePage.openCoverageShare(), true)
flushTimer(coverageTransitionTimer(timersBeforeFailureExport))
coverageExportRequests.at(-1).onFailure('声场覆盖图生成失败')
assert.equal(coverageSharePage.data.isGeneratingResultReport, false)
assert.equal(coverageSharePage.data.resultReportError, '声场覆盖图生成失败')
const requestsBeforeRetry = coverageExportRequests.length
const timersBeforeRetry = new Set(timers.keys())
assert.equal(coverageSharePage.retryResultReport(), true, '覆盖报告失败后重试覆盖导出，不调用估算生成器')
assert.equal(coverageExportRequests.length, requestsBeforeRetry + 1, '重试直接导出，不等待新的入场动画')
assert.deepEqual([...timers.keys()], [...timersBeforeRetry], '覆盖图重试不安排入场计时器')
assert.equal(coverageExportRequests.at(-1).isCurrent(), true)
coverageExportRequests.at(-1).onSuccess('/tmp/coverage-retry.png', 2440)
assert.equal(coverageSharePage.data.resultReportImagePath, '/tmp/coverage-retry.png')
coverageSharePage.closeSharePreview({ silent: true })
coverageSharePage.data.canUseResultActions = true
coverageSharePage.data.isCalculationPending = false
assert.equal(coverageSharePage.backToEstimate(), true, '覆盖图关闭后可切回估算模式')
assert.equal(coverageSharePage.data.resultReportImagePath, '', '切回估算先移除覆盖图路径')
assert.equal(coverageSharePage.data.resultReportPreviewVisible, false)
const estimateGenerationCalls = []
const originalEstimateGenerator = coverageSharePage.generateResultReportImage
coverageSharePage.generateResultReportImage = (options) => {
  assert.equal(coverageSharePage.data.resultReportImagePath, '', '估算入口不会复用覆盖图路径')
  estimateGenerationCalls.push(options)
  return false
}
assert.equal(coverageSharePage.openSharePreview(), true, '切回估算后仍可打开原结果图分享流程')
assert.deepEqual(estimateGenerationCalls, [{ opening: true }])
coverageSharePage.generateResultReportImage = originalEstimateGenerator
coverageSharePage.closeSharePreview({ silent: true })

const reportClosePanel = {
  data: { reportHeight: 2440 },
  setData(changes, callback) { Object.assign(this.data, changes); if (callback) callback() },
}
const reportClosePage = createPage()
reportClosePage._pageVisible = true
reportClosePage._isUnloaded = false
reportClosePage.data.covering = true
reportClosePage.data.shareSheetVisible = true
reportClosePage.data.isGeneratingResultReport = true
reportClosePage.selectComponent = selector => {
  assert.equal(selector, '#coveragePanel')
  return reportClosePanel
}
const timersBeforeReportClose = new Set(timers.keys())
assert.equal(reportClosePage.closeSharePreview(), true, '取消正在生成的覆盖报告')
assert.equal(reportClosePanel.data.reportHeight, 0, '关闭弹窗时立即卸载已挂载的报告画布')
const reportCloseTimer = [...timers.entries()].find(([id, timer]) => !timersBeforeReportClose.has(id) && timer.delay === 320)
assert(reportCloseTimer, '覆盖报告取消后沿用当前 320 ms 关闭动效')
flushTimer(reportCloseTimer[0])
assert.equal(reportClosePage.data.shareSheetVisible, false)
assert.equal(reportClosePage.data.isGeneratingResultReport, false)

const levelSetDataCalls = readyPanel.setDataCalls
const levelVibrationCalls = vibrationCalls.length
const fieldRender = readyPanel._field.render
let levelRenderCalls = 0
readyPanel._field.render = (...args) => { levelRenderCalls += 1; return fieldRender(...args) }
readyPanel.onSystemLevelChange({ detail: { value: 'not-an-index' } })
readyPanel.onSystemLevelChange({ detail: { value: '99' } })
readyPanel.onSystemLevelChange({ detail: { value: '3' } })
assert.equal(readyPanel._scene.systemLevelDb, -10)
assert.equal(readyPanel.setDataCalls, levelSetDataCalls, '无效选择或重复选择不更新视图')
assert.equal(levelRenderCalls, 0, '无效选择或重复选择不重绘热图')
assert.equal(vibrationCalls.length, levelVibrationCalls, '无效选择或重复选择不触发触感')
readyPanel.onSystemLevelChange({ detail: { value: '2' } })
assert.equal(readyPanel._scene.systemLevelDb, -6, '原生 picker 选择映射到正确工作电平')
assert.equal(readyPanel.data.systemLevelIndex, 2)
assert.equal(readyPanel.data.systemLevelText, '−6 dB')
assert.equal(readyPanel.data.powerLabel, '额定的 25.1%')
assert.equal(readyPanel.data.powerCaption, '每只按约 25.1% 额定功率模拟')
assert.equal(readyPanel.data.powerExample, '#1 TS-803C · 300 W → 75.4 W')
assert.equal(levelRenderCalls, 1, '有效电平变化只重绘一次')
assert.equal(vibrationCalls.length, levelVibrationCalls + 1, '有效电平变化只轻触感一次')
const powerPanel = createComponent({ model: 'TS-803C', count: 1 }, false, false)
const powerView = powerPanel.getViewData()
assert.equal(powerView.powerEstimate, '30.0 W', '300 W 音箱在 −10 dB 下等效为 30 W')
assert.equal(powerView.speakerSummaryRows.find((item) => item.key === 'power').value, '300.0 W / 30.0 W · −10 dB', '紧凑功率行明确显示额定/等效关系与当前电平')
const expectedPowerLevels = [
  ['额定的 100%', '每只按 100% 额定功率模拟', '#1 TS-803C · 300 W → 300 W'],
  ['额定的 50.1%', '每只按约 50.1% 额定功率模拟', '#1 TS-803C · 300 W → 150.4 W'],
  ['额定的 25.1%', '每只按约 25.1% 额定功率模拟', '#1 TS-803C · 300 W → 75.4 W'],
  ['额定的 10%', '每只按 10% 额定功率模拟', '#1 TS-803C · 300 W → 30 W'],
  ['额定的 6.3%', '每只按约 6.3% 额定功率模拟', '#1 TS-803C · 300 W → 18.9 W'],
  ['额定的 3.2%', '每只按约 3.2% 额定功率模拟', '#1 TS-803C · 300 W → 9.5 W'],
]
for (let index = 0; index < SYSTEM_LEVELS.length; index += 1) {
  powerPanel._scene.systemLevelDb = SYSTEM_LEVELS[index]
  const view = powerPanel.getViewData()
  assert.deepEqual([view.powerLabel, view.powerCaption, view.powerExample], expectedPowerLevels[index], `TS-803C 示例值和比例对应 ${SYSTEM_LEVELS[index]} dB`)
}
powerPanel._scene.systemLevelDb = -10
powerPanel._scene.speakers[0].ratedPower = NaN
assert.equal(powerPanel.getViewData().powerExample, '各音箱按自身额定功率换算', '无有效额定功率时使用通用提示')
registeredComponent.lifetimes.detached.call(powerPanel)
const mixedPowerPanel = createComponent({ model: 'TS-803C', count: 1 }, false, false)
mixedPowerPanel.addSpeaker('KF-D10F')
mixedPowerPanel.addSpeaker('KA-2100H')
mixedPowerPanel._scene.systemLevelDb = -10
const mixedPowerExpectations = [
  [1, '#1 TS-803C · 300 W → 30 W'],
  [2, '#2 KF-D10F · 350 W → 35 W'],
  [3, '#3 KA-2100H · 700 W → 70 W'],
]
for (const [id, example] of mixedPowerExpectations) {
  mixedPowerPanel._scene.selectedId = id
  const view = mixedPowerPanel.getViewData()
  assert.equal(view.powerCaption, '每只按 10% 额定功率模拟')
  assert.equal(view.powerExample, example, `混合额定配置按选中音箱计算 #${id}`)
}
mixedPowerPanel._scene.speakers[1].on = false
mixedPowerPanel._scene.selectedId = mixedPowerPanel._scene.speakers[1].id
const closedMixedView = mixedPowerPanel.getViewData()
assert.equal(mixedPowerPanel._scene.speakers.filter((speaker) => speaker.on).length, 2)
assert.equal(closedMixedView.powerCaption, '每只按 10% 额定功率模拟', '混合配置关掉当前箱但其他箱仍启用时保留全局比例说明')
assert.equal(closedMixedView.powerExample, '#2 已关闭，仅启用的音箱参与模拟')
registeredComponent.lifetimes.detached.call(mixedPowerPanel)
readyPanel._scene.target = 83
assert.equal(splPage.backToEstimate(), true, '估算按钮切回同一页面')
setActive(readyPanel, false)
splPage.data.countIndex = 1
assert.equal(splPage.openCoverage(), true)
setSource(readyPanel, splPage.data.coverageSource)
confirmModal(modalCalls.length - 1, false)
setActive(readyPanel, true)
assert.equal(readyPanel._scene.target, 83, '切换模式保留同一份面板布置')
assert.equal(readyPanel._scene.speakers.length, 1, '取消重新带入保留完整旧布置')
assert.equal(readyPanel._scene.systemLevelDb, -6, '同页切换和取消重新带入保留工作电平')
splPage.backToEstimate()
setActive(readyPanel, false)
splPage.data.countIndex = 2
splPage.openCoverage()
setSource(readyPanel, splPage.data.coverageSource)
confirmModal(modalCalls.length - 1, true)
assert.equal(readyPanel._scene.speakers.length, 3, '确认后以最新估算重新带入')
assert.equal(readyPanel._scene.systemLevelDb, -10, '重新带入估算按场景默认值重置工作电平')
registeredComponent.lifetimes.detached.call(readyPanel)

const empty = createComponent({ model: '', count: 0 }, false, false)
assert.equal(empty._scene.speakers.length, 0, '无估算型号时不生成演示音箱')
assert.equal(empty._scene.selectedId, null)
assert.deepEqual(empty.data.speakerSummaryRows, [], '无音箱时不显示音箱参数行')
assert.equal(empty.data.powerCaption, '每只按 10% 额定功率模拟', '无选中音箱时仍说明全场使用的额定比例')
assert.equal(empty.data.powerExample, '各音箱按自身额定功率换算', '无选中音箱时使用通用换算提示')
empty.beginAddSpeaker()
assert(empty.data.catalogOptions.length > 0)
assert(empty.data.catalogOptions.every((item) => item.model), '新增型号选项全部来自库内可计算产品')
const firstChoiceModel = empty.data.catalogOptions[0].model
empty.onCatalogChange({ currentTarget: { dataset: { model: firstChoiceModel } } })
assert.equal(empty._scene.speakers.length, 1, '明确选择型号后才添加音箱')
assert.equal(empty._scene.speakers[0].model, firstChoiceModel, '可直接点击候选列表第一行')
assert.equal(empty._scene.speakers[0].axisSpl, speakerSpec(firstChoiceModel).axisSpl)
assert.equal(empty._scene.speakers[0].horizontal, speakerSpec(firstChoiceModel).horizontal)
assert.equal(empty._scene.speakers[0].vertical, speakerSpec(firstChoiceModel).vertical)

const incomplete = createComponent({ model: incompleteModel, count: 2 }, true, true)
assert.equal(incomplete._scene.speakers.length, 2, '缺角估算型号按原型号保留')
assert(incomplete._scene.speakers.every((speaker) => speaker.model === incompleteModel))
assert.equal(incomplete._scene.speakers[0].horizontal, null)
assert.equal(incomplete._scene.speakers[0].vertical, null)
assert.match(incomplete.data.speakerSpecNote, /缺少覆盖角，暂不参与模拟，请更换型号/)
assert.equal(incomplete.data.coverage, '0%')
assert.deepEqual([incomplete.data.maxSpl, incomplete.data.minSpl, incomplete.data.spreadDb], ['—', '—', '—'], '缺少声学参数时观众区统计保持无读数态')
assert.equal(incomplete.data.speakerSummaryRows.find((item) => item.key === 'coverage').value, '缺项 × 缺项', '紧凑覆盖角行仍标明产品缺项')

const keepLayout = createComponent({ model: primaryModel, count: 1 }, false, false)
keepLayout._scene.target = 86
setSource(keepLayout, { model: '', count: 0 })
assert.match(modalCalls.at(-1).content, /当前布置会保留/)
assert.equal(keepLayout._scene.target, 86, '估算型号为空时来源变更保留场景')

const listTargetPanel = createComponent({ model: primaryModel, count: 3 }, false, false)
const thirdListSpeaker = listTargetPanel._scene.speakers[2]
assert.equal(listTargetPanel.data.scrollTarget, 's1')
listTargetPanel.selectSpeaker({ currentTarget: { dataset: { id: thirdListSpeaker.id } } })
assert.equal(listTargetPanel.data.selectedId, thirdListSpeaker.id, '点按可选择长列表中的音箱行')
assert.equal(listTargetPanel.data.scrollTarget, '', '点按列表行不会跳到列表顶部或重置当前位置')
listTargetPanel.toggleSpeaker({ currentTarget: { dataset: { id: thirdListSpeaker.id } }, detail: { value: false } })
assert.equal(listTargetPanel.data.scrollTarget, '', '切换音箱开关不会触发列表滚动')
listTargetPanel.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(listTargetPanel.data.scrollTarget, '')
listTargetPanel.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })
assert.equal(listTargetPanel.data.scrollTarget, `s${thirdListSpeaker.id}`, '切回音箱标签滚到当前选中项')
listTargetPanel.beginAddSpeaker()
assert.equal(listTargetPanel.data.scrollTarget, '')
listTargetPanel.cancelAddSpeaker()
assert.equal(listTargetPanel.data.scrollTarget, `s${thirdListSpeaker.id}`, '取消选型后恢复当前音箱位置')
registeredComponent.lifetimes.detached.call(listTargetPanel)

const mapTargetPanel = createComponent({ model: primaryModel, count: 2 }, true, true)
const secondMapSpeaker = mapTargetPanel._scene.speakers[1]
mapTargetPanel.onCanvasTouchStart({ touches: [canvasPointFor(mapTargetPanel, secondMapSpeaker.x, secondMapSpeaker.y)] })
assert.equal(mapTargetPanel.data.selectedId, secondMapSpeaker.id, '画布点选音箱同步选中状态')
assert.equal(mapTargetPanel.data.scrollTarget, `s${secondMapSpeaker.id}`, '画布点选后滚动到对应列表行')
mapTargetPanel.onCanvasTouchEnd()
registeredComponent.lifetimes.detached.call(mapTargetPanel)

const coordinateSwitch = createComponent({ model: primaryModel, count: 2 }, true, true)
coordinateSwitch.toggleResultNotes()
const movingSpeaker = coordinateSwitch._scene.speakers[1]
const movingIndex = coordinateSwitch._scene.speakers.findIndex((speaker) => speaker.id === movingSpeaker.id)
assert.equal(movingIndex, 1)
assert.notEqual(movingSpeaker.id, movingIndex, '同步使用数组下标而非音箱编号')
const sceneChanges = []
coordinateSwitch.triggerEvent = (name, detail) => { if (name === 'scenechange') sceneChanges.push(detail) }
coordinateSwitch.onCanvasTouchStart({ touches: [canvasPointFor(coordinateSwitch, movingSpeaker.x, movingSpeaker.y)] })
assert.equal(coordinateSwitch.data.selectedId, movingSpeaker.id, '拖动第二只音箱会切换当前箱')
flushAnimationFrame(coordinateSwitch._dragFrameId)
const unchangedCalls = coordinateSwitch.setDataCalls
const unchangedX = coordinateSwitch.data.speakers[movingIndex].x
coordinateSwitch.onCanvasTouchMove({ touches: [canvasPointFor(coordinateSwitch, movingSpeaker.x + 0.01, movingSpeaker.y)] })
flushAnimationFrame(coordinateSwitch._dragFrameId)
assert.equal(coordinateSwitch.setDataCalls, unchangedCalls, '同一位小数的小幅移动不写坐标')
const edge = canvasPointFor(coordinateSwitch, coordinateSwitch._scene.length + 2, coordinateSwitch._scene.width / 2 + 2)
const framesBefore = animationFrames.size
coordinateSwitch.onCanvasTouchMove({ touches: [canvasPointFor(coordinateSwitch, 8, 1)] })
coordinateSwitch.onCanvasTouchMove({ touches: [edge] })
assert.equal(animationFrames.size, framesBefore + 1, '多次移动合并到一个 RAF')
assert.equal(coordinateSwitch.data.speakers[movingIndex].x, unchangedX, 'RAF 前列表保留旧坐标')
const positionIndex = coordinateSwitch.data.speakerSummaryRows.findIndex((item) => item.key === 'position')
flushAnimationFrame(coordinateSwitch._dragFrameId)
const xText = coordinateSwitch._scene.length.toFixed(1)
const yText = (coordinateSwitch._scene.width / 2).toFixed(1)
const positionText = xText + '/' + yText + ' m · ' + movingSpeaker.height.toFixed(1) + ' m'
assert.deepEqual(coordinateSwitch.lastSetData, {
  ['speakers[' + movingIndex + '].x']: xText,
  ['speakers[' + movingIndex + '].y']: yText,
  ['speakerSummaryRows[' + positionIndex + '].value']: positionText,
}, '单个 RAF 只 patch 当前音箱的两轴和已展开位置说明')
assert.equal(coordinateSwitch.data.speakers[movingIndex].x, xText)
assert.equal(coordinateSwitch.data.speakers[movingIndex].y, yText)
assert.equal(coordinateSwitch.data.speakerSummaryRows[positionIndex].value, positionText)
assert.equal(sceneChanges.length, 0, '拖动中的坐标刷新不写入偏好')
const bottomEdge = canvasPointFor(coordinateSwitch, coordinateSwitch._scene.length, -coordinateSwitch._scene.width / 2)
coordinateSwitch.onCanvasTouchMove({ touches: [bottomEdge] })
const pendingCancelFrame = coordinateSwitch._dragFrameId
coordinateSwitch.onCanvasTouchCancel()
assert.equal(animationFrames.has(pendingCancelFrame), false, '取消时丢弃未刷帧')
assert.equal(coordinateSwitch.data.speakers[movingIndex].y, (-coordinateSwitch._scene.width / 2).toFixed(1), '取消同步最后的边缘坐标')
assert.equal(sceneChanges.length, 1, '取消后一次性提交当前坐标')
registeredComponent.lifetimes.detached.call(coordinateSwitch)

const selectedModel = availableSpeakers[Math.floor(availableSpeakers.length / 2)].model
const edit = createComponent({ model: selectedModel, count: 1 }, false, false)
const selected = edit._scene.speakers[0]
assert.equal(edit.data.scrollTarget, `s${selected.id}`, '首次挂载将当前音箱滚入可见列表区域')
assert.equal(edit.data.notesExpanded, false, '音箱规格说明默认收起')
assert.equal(edit.data.modelPickerOpen, false, '型号选择器默认关闭')
assert.equal(edit.data.settingsTab, 'speaker', '输入卡默认打开音箱设置标签')
assert.deepEqual(edit.data.speakerSummaryRows.map((item) => item.key), ['reference', 'coverage', 'position', 'aim', 'power'])
assert.equal(edit.data.speakerSummaryRows.length, 5, '十项产品与安装信息收敛成五行')
assert(edit.data.speakerSummaryRows[0].value.includes(`${speakerSpec(selectedModel).axisSpl.toFixed(1)} dB`))
assert(edit.data.speakerSummaryRows[0].value.includes(`${speakerSpec(selectedModel).sensitivityDb.toFixed(1)} dB`))
assert(edit.data.speakerSummaryRows[1].value.includes(`${speakerSpec(selectedModel).horizontal}°`))
assert(edit.data.speakerSummaryRows[1].value.includes(`${speakerSpec(selectedModel).vertical}°`))
assert(edit.data.speakerSummaryRows[2].value.includes(`${selected.x.toFixed(1)}/${selected.y.toFixed(1)} m`))
assert(edit.data.speakerSummaryRows[2].value.includes(`${selected.height.toFixed(1)} m`))
assert(edit.data.speakerSummaryRows[3].value.includes(`${selected.yaw.toFixed(0)}° / ${selected.tilt.toFixed(0)}°`))
assert(edit.data.speakerSummaryRows[4].label.includes('额定 / 等效输入') && edit.data.speakerSummaryRows[4].value.includes(edit.data.powerEstimate))
edit._scene.systemLevelDb = -6
edit.syncView(false)
const tabCallsBefore = edit.setDataCalls
const tabVibrationsBefore = vibrationCalls.length
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })
assert.equal(edit.setDataCalls, tabCallsBefore, '重复选择当前设置标签不更新视图')
assert.equal(vibrationCalls.length, tabVibrationsBefore, '重复选择当前设置标签不触发触感')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(edit.data.settingsTab, 'venue')
assert.equal(edit.data.scrollTarget, '', '离开音箱列表时清除滚动目标')
assert.equal(edit._scene.selectedId, selected.id, '切换设置标签保留当前音箱')
assert.equal(edit._scene.systemLevelDb, -6, '切换设置标签保留工作电平')
assert.equal(vibrationCalls.length, tabVibrationsBefore + 1, '改变设置标签轻触感一次')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(edit.setDataCalls, tabCallsBefore + 1, '重复选择场地标签不额外更新')
assert.equal(vibrationCalls.length, tabVibrationsBefore + 1, '重复选择场地标签不重复触感')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })
assert.equal(edit.data.settingsTab, 'speaker', '可切回音箱设置标签')
assert.equal(edit.data.scrollTarget, `s${selected.id}`, '切回音箱列表时跟随当前选中音箱')
edit.toggleResultNotes()
assert.equal(edit.data.notesExpanded, true, '结果区可展开只读产品参数说明')
edit.toggleResultNotes()
assert.equal(edit.data.notesExpanded, false)
edit.beginAddSpeaker()
assert.equal(edit.data.modelPickerOpen, true, '添加时展示搜索和型号选择')
assert.equal(edit.data.scrollTarget, '', '进入选型列表时清除音箱列表目标')
const sceneBeforeSearch = JSON.stringify(edit._scene)
edit.onCatalogKeywordInput({ detail: { value: secondModel } })
assert.deepEqual(edit.data.catalogOptions.map((item) => item.model), [secondModel], '单项搜索结果只展示匹配型号')
assert.equal(JSON.stringify(edit._scene), sceneBeforeSearch, '搜索过程不改变当前布置')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(edit.data.modelPickerOpen, true, '切出音箱设置保留打开的型号搜索面板')
assert.equal(edit.data.catalogKeyword, secondModel, '切换标签保留型号搜索关键词')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })
assert.equal(edit.data.catalogOptions.length, 1, '切回后保留型号搜索结果')
const sceneBeforeInvalidChoice = JSON.stringify(edit._scene)
edit.onCatalogChange({ currentTarget: { dataset: { model: selectedModel } } })
assert.equal(JSON.stringify(edit._scene), sceneBeforeInvalidChoice, '点击过滤外型号不改变布置')
assert.equal(edit._scene.speakers.length, 1, '过滤外的当前型号不能绕过候选列表')
assert.equal(edit._scene.speakers[0].model, selectedModel, '过滤外的型号不会更改当前型号')
assert.equal(edit.data.modelPickerOpen, true, '无效候选不会关闭选型')
edit.cancelAddSpeaker()
assert.equal(edit.data.addingSpeaker, false)
assert.equal(edit.data.modelPickerOpen, false, '取消关闭型号选择界面')
assert.equal(edit.data.scrollTarget, `s${selected.id}`, '退出选型视图后定位原音箱')
assert.equal(edit._scene.speakers.length, 1, '取消选择不增加音箱')
edit.beginAddSpeaker()
edit.onCatalogKeywordInput({ detail: { value: 'no-matching-model' } })
assert.equal(edit.data.catalogOptions.length, 0)
edit.onCatalogChange({ currentTarget: { dataset: { model: secondModel } } })
assert.equal(edit._scene.speakers.length, 1, '无匹配型号不能添加虚构音箱')
edit.cancelAddSpeaker()
assert.equal(edit.data.modelPickerOpen, false)
edit.beginAddSpeaker()
edit.onCatalogKeywordInput({ detail: { value: secondModel } })
edit.onCatalogChange({ currentTarget: { dataset: { model: secondModel } } })
const added = edit._scene.speakers[1]
assert.equal(edit.data.scrollTarget, `s${added.id}`, '新增音箱后自动滚到新选中项')
assert.equal(edit._scene.systemLevelDb, -6, '新增音箱保持既有工作电平')
assert.equal(edit.data.systemLevelText, '−6 dB')
assert.equal(added.model, secondModel)
assert.equal(added.axisSpl, speakerSpec(secondModel).axisSpl)
assert.equal(added.horizontal, speakerSpec(secondModel).horizontal)
assert.equal(added.vertical, speakerSpec(secondModel).vertical)
const layoutBeforeModelChange = {
  id: added.id,
  count: edit._scene.speakers.length,
  x: added.x,
  y: added.y,
  height: added.height,
  yaw: added.yaw,
  tilt: added.tilt,
  group: added.group,
  on: added.on,
}
edit.toggleCatalogPicker()
assert.equal(edit.data.modelPickerOpen, true, '已选音箱可打开换型界面')
edit.onCatalogChange({ currentTarget: { dataset: { model: primaryModel } } })
assert.deepEqual({
  id: added.id,
  count: edit._scene.speakers.length,
  x: added.x,
  y: added.y,
  height: added.height,
  yaw: added.yaw,
  tilt: added.tilt,
  group: added.group,
  on: added.on,
}, layoutBeforeModelChange, '换型保留音箱身份、数量、位置、朝向、组别和开关状态')
assert.equal(added.model, primaryModel, '换型只允许库内型号')
assert.equal(edit._scene.systemLevelDb, -6, '更换音箱型号保持工作电平')
assert.equal(added.axisSpl, speakerSpec(primaryModel).axisSpl, '参考声压随产品切换且不可手改')
assert.equal(added.horizontal, speakerSpec(primaryModel).horizontal)
assert.equal(added.vertical, speakerSpec(primaryModel).vertical)
assert.equal(edit.data.modelPickerOpen, false, '完成换型后关闭选择界面')
assert.equal(edit.data.scrollTarget, `s${added.id}`, '完成换型后重新定位当前音箱')
assert(edit.data.speakerSummaryRows[0].value.includes(`${speakerSpec(primaryModel).axisSpl.toFixed(1)} dB`), '紧凑参考声压随型号同步')
edit.toggleCatalogPicker()
const multiKeyword = availableSpeakers.map((item) => item.model.slice(0, 2)).find((keyword) => availableSpeakers.filter((item) => item.model.toLowerCase().includes(keyword.toLowerCase())).length > 1)
assert(multiKeyword, '目录包含可用于多项搜索的型号前缀')
edit.onCatalogKeywordInput({ detail: { value: multiKeyword } })
assert(edit.data.catalogOptions.length > 1, '多项搜索结果显示多个候选')
assert(!edit.data.catalogOptions.some((item) => item.model === primaryModel), '筛选后不会把当前型号额外插入候选列表')
const secondRowModel = edit.data.catalogOptions[1].model
edit.onCatalogChange({ currentTarget: { dataset: { model: secondRowModel } } })
assert.equal(added.model, secondRowModel, '可直接点击多项搜索结果的第二行')
assert.equal(added.axisSpl, speakerSpec(secondRowModel).axisSpl)
assert.equal(edit.data.modelPickerOpen, false, '点击候选后关闭换型面板')
const sameModelAdd = createComponent({ model: primaryModel, count: 1 }, false, false)
sameModelAdd.beginAddSpeaker()
sameModelAdd.onCatalogKeywordInput({ detail: { value: primaryModel } })
assert.deepEqual(sameModelAdd.data.catalogOptions.map((item) => item.model), [primaryModel])
sameModelAdd.onCatalogChange({ currentTarget: { dataset: { model: primaryModel } } })
assert.equal(sameModelAdd._scene.speakers.length, 2, '添加当前同型号仍会正常新增音箱')
assert.equal(sameModelAdd._scene.speakers[1].model, primaryModel)
const groupPanel = createComponent({ model: primaryModel, count: 4 }, false, false)
assert.deepEqual(groupPanel.data.groupOptions, [...GROUPS, NEW_GROUP_OPTION], '预设组保留且新建入口在列表末项')
const groupSceneChanges = []
groupPanel.triggerEvent = (name) => { if (name === 'scenechange') groupSceneChanges.push(name) }
const groupOperationIndex = () => groupPanel.data.groupOptions.indexOf(NEW_GROUP_OPTION)
const pickNewGroup = () => {
  groupPanel.onGroupChange({ detail: { value: groupOperationIndex() } })
  return modalCalls.length - 1
}
const originalGroups = groupPanel._scene.speakers.map((speaker) => speaker.group)
const vibrationsBeforeInvalidGroups = vibrationCalls.length
const canceledGroupModal = pickNewGroup()
assert.deepEqual(
  [modalCalls[canceledGroupModal].title, modalCalls[canceledGroupModal].editable, modalCalls[canceledGroupModal].confirmText],
  ['新建分组', true, '创建'],
)
confirmModal(canceledGroupModal, false, '取消组')
for (const invalidName of ['', '   ', '1234567890123', '前补\n后补', NEW_GROUP_OPTION]) {
  confirmModal(pickNewGroup(), true, invalidName)
}
assert.deepEqual(groupPanel._scene.speakers.map((speaker) => speaker.group), originalGroups, '取消或无效名称不改变音箱分组')
assert.equal(groupSceneChanges.length, 0, '取消或无效名称不保存场景')
assert.equal(vibrationCalls.length, vibrationsBeforeInvalidGroups, '取消或无效名称不触发触感')
assert.equal(toastCalls.length, 5, '无效名称均提示用户')

confirmModal(pickNewGroup(), true, '  二层延时  ')
assert.equal(groupPanel._scene.speakers[0].group, '二层延时', '创建时去除首尾空格并分配当前音箱')
assert.equal(groupPanel.data.groupOptions.filter((group) => group === '二层延时').length, 1)
groupPanel.selectSpeaker({ currentTarget: { dataset: { id: groupPanel._scene.speakers[1].id } } })
confirmModal(pickNewGroup(), true, '二层延时')
assert.equal(groupPanel._scene.speakers[1].group, '二层延时', '同名新建操作将当前音箱加入已存在组')
assert.equal(groupPanel.data.groupOptions.filter((group) => group === '二层延时').length, 1, '同名加入不会重复分组')
groupPanel.selectSpeaker({ currentTarget: { dataset: { id: groupPanel._scene.speakers[2].id } } })
groupPanel.onGroupChange({ detail: { value: groupPanel.data.groupOptions.indexOf('二层延时') } })
groupPanel.toggleGroup()
assert.deepEqual(groupPanel._scene.speakers.map((speaker) => speaker.on), [false, false, false, true], '整组开关只操作该组成员')
groupPanel.addSpeaker(primaryModel)
assert.equal(groupPanel._scene.speakers.at(-1).group, '二层延时', '添加音箱继承当前自定义组')
groupPanel.duplicateSpeaker()
assert.equal(groupPanel._scene.speakers.at(-1).group, '二层延时', '复制音箱继承自定义组')
groupPanel.mirrorSpeaker()
assert.equal(groupPanel._scene.speakers.at(-1).group, '二层延时', '镜像音箱继承自定义组')
for (const id of groupPanel._scene.speakers.filter((speaker) => speaker.group === '二层延时').map((speaker) => speaker.id)) {
  groupPanel.selectSpeaker({ currentTarget: { dataset: { id } } })
  groupPanel.onGroupChange({ detail: { value: groupPanel.data.groupOptions.indexOf('前补') } })
}
assert(!groupPanel.data.groupOptions.includes('二层延时'), '最后一只音箱离开后自定义组从选项消失')
assert.equal(groupPanel.data.groupOptions.filter((group) => group === '前补').length, 1)
registeredComponent.lifetimes.detached.call(groupPanel)
edit.onGroupChange({ detail: { value: 2 } })
assert.equal(added.group, '延时')
edit.toggleGroup()
assert.equal(added.on, false)
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(added.group, '延时', '切换标签保留音箱组别')
assert.equal(added.on, false, '切换标签保留整组启用状态')
edit.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })

const beforeCopy = { model: added.model, x: added.x, y: added.y, yaw: added.yaw }
edit.duplicateSpeaker()
const duplicate = edit._scene.speakers.find((speaker) => speaker.id === edit._scene.selectedId)
assert.equal(edit.data.scrollTarget, `s${duplicate.id}`, '复制音箱后滚到新选中项')
assert.equal(duplicate.model, beforeCopy.model)
assert(Math.abs(duplicate.x - beforeCopy.x) + Math.abs(duplicate.y - beforeCopy.y) > 0.5)
edit.mirrorSpeaker()
const mirrored = edit._scene.speakers.find((speaker) => speaker.id === edit._scene.selectedId)
assert.equal(edit.data.scrollTarget, `s${mirrored.id}`, '镜像复制后滚到新选中项')
assert.equal(mirrored.model, duplicate.model)
assert.equal(mirrored.y, -duplicate.y)
assert.equal(mirrored.yaw, -duplicate.yaw)
edit.removeSpeaker()
confirmModal(modalCalls.length - 1, true)
assert(!edit._scene.speakers.some((speaker) => speaker.id === mirrored.id))
assert.equal(edit.data.scrollTarget, `s${edit._scene.selectedId}`, '删除后滚到替代选中项')
for (let index = 0; index < 16 && edit._scene.speakers.length < 16; index += 1) edit.addSpeaker(primaryModel)
assert(edit._scene.speakers.length >= 16, '阵列支持至少十六只库内型号音箱')
assert(edit._scene.speakers.every((speaker) => availableSpeakers.some((item) => item.model === speaker.model)))

const mirrorOverlapText = '原音箱位于中线，镜像位置重合，可从列表分别调整。'
const mirrorDrag = createComponent({ model: 'TS-803C', count: 1 }, true, true)
assert.equal(mirrorDrag._scene.speakers[0].y, 0, '镜像提示回归以中线音箱作为前提')
mirrorDrag.mirrorSpeaker()
const mirrorCopy = mirrorDrag._scene.speakers.find((speaker) => speaker.id === mirrorDrag._scene.selectedId)
assert.equal(mirrorDrag.data.validationError, mirrorOverlapText, '中线镜像后提示原件和副本重合')
const mirrorPoint = canvasPointFor(mirrorDrag, mirrorCopy.x, mirrorCopy.y)
assert.equal(mirrorDrag._field.hit(mirrorPoint.x, mirrorPoint.y).id, mirrorCopy.id, '重合音箱触点命中选中的镜像副本')
mirrorDrag.onCanvasTouchStart({ touches: [mirrorPoint] })
mirrorDrag.onCanvasTouchMove({ touches: [canvasPointFor(mirrorDrag, mirrorCopy.x + 2, mirrorCopy.y)] })
mirrorDrag.onCanvasTouchEnd()
assert.equal(mirrorCopy.y, 0, '只沿 x 拖动镜像副本')
assert.notEqual(mirrorCopy.x, mirrorDrag._scene.speakers[0].x, 'x 拖动后副本与原件分开')
assert.equal(mirrorDrag.data.validationError, '', '只沿 x 拖开副本后清除重合提示')
registeredComponent.lifetimes.detached.call(mirrorDrag)

const mirrorDelete = createComponent({ model: 'TS-803C', count: 1 }, true, true)
mirrorDelete.mirrorSpeaker()
assert.equal(mirrorDelete.data.validationError, mirrorOverlapText, '删除回归先复现镜像重合提示')
mirrorDelete.removeSpeaker()
confirmModal(modalCalls.length - 1, true)
assert.equal(mirrorDelete._scene.speakers.length, 1, '删除镜像副本后保留原音箱')
assert.equal(mirrorDelete.data.validationError, '', '删除镜像副本后清除重合提示')
registeredComponent.lifetimes.detached.call(mirrorDelete)

const mirrorSelection = createComponent({ model: 'TS-803C', count: 1 }, true, true)
mirrorSelection.mirrorSpeaker()
const mirrorSelectionCopyId = mirrorSelection._scene.selectedId
mirrorSelection.selectSpeaker({ currentTarget: { dataset: { id: mirrorSelection._scene.speakers[0].id } } })
assert.equal(mirrorSelection.data.validationError, '', '切换到原音箱后清除副本提示')
mirrorSelection.selectSpeaker({ currentTarget: { dataset: { id: mirrorSelectionCopyId } } })
assert.equal(mirrorSelection.data.validationError, '', '切回副本不会恢复已失效提示')
registeredComponent.lifetimes.detached.call(mirrorSelection)

const mirrorAdd = createComponent({ model: 'TS-803C', count: 1 }, true, true)
mirrorAdd.mirrorSpeaker()
const mirrorAddCopyId = mirrorAdd._scene.selectedId
mirrorAdd.addSpeaker(primaryModel)
assert.equal(mirrorAdd.data.validationError, '', '新增并选中音箱后清除原镜像提示')
mirrorAdd.selectSpeaker({ currentTarget: { dataset: { id: mirrorAddCopyId } } })
assert.equal(mirrorAdd.data.validationError, '', '选回旧副本不会恢复提示')
registeredComponent.lifetimes.detached.call(mirrorAdd)

const mirrorReset = createComponent({ model: 'TS-803C', count: 1 }, true, true)
mirrorReset.mirrorSpeaker()
mirrorReset.resetCoverage()
assert.equal(mirrorReset.data.validationError, '', '清空场景后清除镜像提示')
assert.equal(mirrorReset._scene.speakers.length, 0, '重置回归清空了音箱')
registeredComponent.lifetimes.detached.call(mirrorReset)

const room = createComponent({ model: primaryModel, count: 1 }, false, false)
assert.equal(room.data.roomFields.length, 6, '所有场地输入加载后始终存在')
assert(room.data.roomFields.every((field) => field.unit === (field.key === 'target' ? 'dB' : 'm')), '场地输入单位始终提供')
{
  const targetRoom = createComponent({ model: 'TK-M10', count: 1 }, true, true)
  for (const target of ['60', '95.1', '96', '130']) {
    targetRoom.onRoomFieldBlur(event('target', target))
    assert.equal(targetRoom._scene.target, Number(target), '范围内目标声压保留一位小数')
    assert.equal(targetRoom.data.roomValidationError, '')
    assert.deepEqual([targetRoom._scene.length, targetRoom._scene.width, targetRoom._scene.front, targetRoom._scene.rear], [20, 12, 3, 18])
  }
  for (const target of ['59.9', '130.1']) {
    targetRoom.onRoomFieldBlur(event('target', target))
    assert.equal(targetRoom._scene.target, 130, '越界目标不改变已提交值')
    assert.equal(targetRoom.data.roomFields.find((field) => field.key === 'target').value, target)
    assert.equal(targetRoom.data.roomValidationError, '目标声压须在 60～130 dB 之间。')
  }
  targetRoom.onRoomFieldBlur(event('target', '130'))
  assert.equal(targetRoom.data.coverage, '0%', '单只可用音箱在130 dB目标下覆盖率可为零')
  assert.equal(targetRoom.data.shareDisabled, false, '零覆盖率仍可分享和保存')
  const targetPayload = targetRoom.getCoverageRecord()
  assert(targetPayload.resultText.includes('目标声压：130.0 dB SPL'))
  assert(targetPayload.resultText.includes('观众区达标率：0%'))
  const targetStorage = new Map()
  global.wx.getStorageSync = (key) => targetStorage.get(key)
  global.wx.setStorageSync = (key, value) => targetStorage.set(key, JSON.parse(JSON.stringify(value)))
  global.wx.removeStorageSync = (key) => targetStorage.delete(key)
  const records = require('../utils/records')
  const favorite = records.saveFavoriteSnapshot(targetPayload)
  const project = records.createProject('目标声压边界回归')
  const projectRecord = records.addRecordToProject(targetPayload, project.id, { name: '130 dB 声场', note: '' })
  assert(favorite && projectRecord, '零覆盖率可保存收藏和项目')
  const savedFavorite = records.getFavorites().find((item) => item.id === favorite.id)
  const savedProject = records.getProjectRecords(project.id).find((item) => item.id === projectRecord.id)
  for (const saved of [savedFavorite, savedProject]) {
    const restored = createComponent({ model: 'TK-M10', count: 1, coverage: saved.preferences.coverage }, true, true)
    assert.equal(restored._scene.target, 130, '收藏与项目恢复目标声压')
    assert.equal(restored.data.coverage, '0%')
    assert.equal(restored.data.shareDisabled, false)
    registeredComponent.lifetimes.detached.call(restored)
  }
  delete global.wx.getStorageSync
  delete global.wx.setStorageSync
  delete global.wx.removeStorageSync
  registeredComponent.lifetimes.detached.call(targetRoom)
}
const shortRoom = createComponent({ model: primaryModel, count: 1 }, true, true)
const shortRoomRenders = []
const renderShortRoom = shortRoom._field.render.bind(shortRoom._field)
shortRoom._field.render = (scene, ...args) => {
  shortRoomRenders.push({ length: scene.length, rear: scene.rear })
  return renderShortRoom(scene, ...args)
}
shortRoomRenders.length = 0
shortRoom._scene.seatX = 17
shortRoom._scene.speakers[0].x = 19.5
shortRoom._scene.speakers[0].y = 5.8
shortRoom.onRoomFieldBlur(event('length', '5'))
assert.equal(shortRoom._scene.length, 5, '长度可以从20米缩短至5米')
assert.equal(shortRoom._scene.front, 3)
assert.equal(shortRoom._scene.rear, 5, '缩短场地后排同步留在场地边界')
assert.equal(shortRoom._scene.seatX, 5, '听音点深度夹到缩短后的场地边界')
assert.equal(shortRoom._scene.speakers[0].x, 5, '缩短场地将音箱限制在长度边界')
assert.equal(shortRoom._scene.speakers[0].y, 5.8, '未越过侧边界的音箱坐标保持不变')
assert.deepEqual(shortRoomRenders.at(-1), { length: 5, rear: 5 }, '5米场地和新后排进入画布重绘')
shortRoom.onRoomFieldBlur(event('target', '81'))
assert.equal(shortRoom._scene.length, 5, '提交其他场地字段后长度仍为5米')
assert.equal(shortRoom.data.roomFields.find((field) => field.key === 'length').value, '5.0')
assert.deepEqual(shortRoomRenders.at(-1), { length: 5, rear: 5 }, '其他字段失焦后画布仍按5米场地绘制')
shortRoom.onRoomFieldBlur(event('length', '4'))
assert.equal(shortRoom._scene.length, 5, '无效长度不改变已提交场地')
assert.equal(shortRoom.data.roomFields.find((field) => field.key === 'length').value, '4', '无效长度仍在输入框中显示')
assert.equal(shortRoom.data.roomValidationError, '场地长度须在 5 至 100 米之间。')
registeredComponent.lifetimes.detached.call(shortRoom)

const edgeRoom = createComponent({ model: primaryModel, count: 1 }, true, true)
edgeRoom.onRoomFieldBlur(event('length', '8'))
edgeRoom.onRoomFieldBlur(event('width', '5'))
edgeRoom.toggleCatalogPicker()
edgeRoom.onCatalogKeywordInput({ detail: { value: 'TK-M10' } })
edgeRoom.onCatalogChange({ currentTarget: { dataset: { model: 'TK-M10' } } })
const edgeSpeaker = edgeRoom._scene.speakers[0]
assert.equal(edgeSpeaker.model, 'TK-M10')
edgeRoom.toggleResultNotes()
const edgeCenter = canvasPointFor(edgeRoom, edgeSpeaker.x, edgeSpeaker.y)
const edgePress = { x: edgeCenter.x + 4, y: edgeCenter.y + 3 }
edgeRoom.onCanvasTouchStart({ touches: [edgePress] })
assert.equal(edgeRoom._dragMode, 'move', '8×5 场地换型号后可抓住音箱')
for (let pixel = 1; pixel <= 8; pixel += 1) {
  edgeRoom.onCanvasTouchMove({ touches: [{ x: edgePress.x + pixel, y: edgePress.y }] })
  assert(Math.abs(edgeSpeaker.x - (1 + pixel / edgeCenter.scale)) < 1e-9, '逐像素拖动保留精确坐标')
  assert(Math.abs(edgeSpeaker.y) < 1e-9, '偏移抓取不改变横向坐标')
}
const edgeReleaseFrame = edgeRoom._dragFrameId
edgeRoom.onCanvasTouchEnd()
assert.equal(animationFrames.has(edgeReleaseFrame), false, '松手取消尚未执行的最后一帧')
assert.deepEqual([edgeRoom.data.speakers[0].x, edgeRoom.data.speakers[0].y], [edgeSpeaker.x.toFixed(1), edgeSpeaker.y.toFixed(1)])
assert.equal(edgeRoom.data.speakerSummaryRows.find((item) => item.key === 'position').value,
  `${edgeSpeaker.x.toFixed(1)}/${edgeSpeaker.y.toFixed(1)} m · ${edgeSpeaker.height.toFixed(1)} m`, '松手同步展开说明坐标')
for (const [x, y] of [[-2, 4], [10, 4], [-2, -4], [10, -4]]) {
  const current = canvasPointFor(edgeRoom, edgeSpeaker.x, edgeSpeaker.y)
  edgeRoom.onCanvasTouchStart({ touches: [current] })
  assert.equal(edgeRoom._dragMode, 'move', '边角音箱可以再次抓取')
  const outside = canvasPointFor(edgeRoom, x, y)
  edgeRoom.onCanvasTouchMove({ touches: [outside] })
  assert.deepEqual([edgeSpeaker.x, edgeSpeaker.y], [x < 0 ? 0 : 8, y < 0 ? -2.5 : 2.5], '图外拖动夹到场地角落')
  edgeRoom.onCanvasTouchEnd()
}
const edgeCorner = canvasPointFor(edgeRoom, edgeSpeaker.x, edgeSpeaker.y)
const edgeOutsideGrab = { x: edgeCorner.x + 3, y: edgeCorner.y + 3 }
edgeRoom.onCanvasTouchStart({ touches: [edgeOutsideGrab] })
assert.equal(edgeRoom._dragMode, 'move', '伸出场地图的音箱图标仍可抓取')
edgeRoom.onCanvasTouchMove({ touches: [{ x: edgeOutsideGrab.x - 2 * edgeCorner.scale, y: edgeOutsideGrab.y - edgeCorner.scale }] })
assert(Math.abs(edgeSpeaker.x - 6) < 1e-9 && Math.abs(edgeSpeaker.y + 1.5) < 1e-9, '从角落偏移抓取可以准确拖回')
assert.deepEqual([edgeRoom._scene.seatX, edgeRoom._scene.seatY], [3, 0], '拖动音箱不移动听音点')
edgeRoom.onCanvasTouchEnd()
const edgeBlank = canvasPointFor(edgeRoom, -1, 0)
assert.equal(edgeRoom._field.position(edgeBlank.x, edgeBlank.y), null, '普通位置换算拒绝图外')
edgeRoom.onCanvasTouchStart({ touches: [edgeBlank] })
assert.equal(edgeRoom._dragMode, null, '图外空白点按无效')
registeredComponent.lifetimes.detached.call(edgeRoom)

room._scene.seatX = 17
room.onRoomFieldBlur(event('length', '12'))
assert.equal(room._scene.length, 12)
assert.equal(room._scene.rear, 12)
assert.equal(room._scene.seatX, 12)
room._scene.speakers[0].height = 2.4
room.onRoomFieldBlur(event('ear', '2.5'))
assert.equal(room._scene.ear, 1.2)
assert.equal(room.data.roomFields.find((field) => field.key === 'ear').value, '2.5')
assert.match(room.data.roomValidationError, /低于所有音箱中心/)
room.onRoomFieldBlur(event('front', '4.1'))
assert.equal(room._scene.front, 4.1)
assert(room.data.roomFields.some((field) => field.key === 'target' && field.label === '观众区目标' && field.unit === 'dB'))
room.onRoomFieldBlur(event('target', '80.5'))
assert.equal(room.data.legendMin, '<65.5', '图例左边界随小数目标保留一位')
assert.equal(room.data.legendTarget, '80.5')
assert.equal(room.data.legendMax, '≥107.5', '图例右边界随小数目标保留一位')
room.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
room.switchSettingsTab({ currentTarget: { dataset: { tab: 'speaker' } } })
room.switchSettingsTab({ currentTarget: { dataset: { tab: 'venue' } } })
assert.equal(room.data.roomFields.find((field) => field.key === 'target').value, '80.5', '切换标签保留已输入场地值')

const seatPick = createComponent({ model: primaryModel, count: 1 }, true, true)
const seatPoint = canvasPointFor(seatPick, 10, -2)
assert.equal(seatPick._field.hit(seatPoint.x, seatPoint.y).id, null, '观众区空白处命中听音点')
seatPick.onCanvasTouchStart({ touches: [seatPoint] })
assert.equal(seatPick._dragMode, 'seat')
seatPick.onCanvasTouchEnd()
assert.equal(seatPick.data.seatX, '10.0', '点图仍更新听音点纵深坐标')
assert.equal(seatPick.data.seatYText, '-2.0', '点图仍更新听音点横向坐标')
registeredComponent.lifetimes.detached.call(seatPick)

for (const canvasSize of [{ width: 286, height: 190 }, { width: 356, height: 226 }]) {
  const frontDrag = createComponent({ model: primaryModel, count: 1 }, true, true, undefined, canvasSize)
  assert.deepEqual([frontDrag._canvasWidth, frontDrag._canvasHeight], [canvasSize.width, canvasSize.height], 'touch regression uses the narrow and wide real canvas sizes')
  const cross = canvasPointFor(frontDrag, 3, 0)
  for (const offsetX of [-3, -6, -8, 8]) {
    assert.equal(frontDrag._field.hit(cross.x + offsetX, cross.y).mode, 'seat', `front cross stays selectable at horizontal offset ${offsetX} px`)
  }
  for (const offsetY of [-8, 8]) {
    assert.equal(frontDrag._field.hit(cross.x, cross.y + offsetY).mode, 'seat', `front cross stays selectable at vertical offset ${offsetY} px`)
  }
  const farLeftHit = frontDrag._field.hit(cross.x - 11, cross.y)
  assert.equal(canvasSize.width === 286 ? farLeftHit.id : farLeftHit.mode,
    canvasSize.width === 286 ? 1 : 'seat', 'an overlapping tap resolves to the nearer visible center')
  const speakerCenter = canvasPointFor(frontDrag, frontDrag._scene.speakers[0].x, frontDrag._scene.speakers[0].y)
  assert.equal(frontDrag._field.hit(speakerCenter.x, speakerCenter.y).id, frontDrag._scene.speakers[0].id, 'speaker center keeps priority')

  const press = { x: cross.x - 8, y: cross.y }
  const speakerX = frontDrag._scene.speakers[0].x
  let seatRenderCalls = 0
  const originalSeatRender = frontDrag._field.render
  frontDrag._field.render = (...args) => { seatRenderCalls += 1; return originalSeatRender(...args) }
  const seatPreviewModes = []
  const originalSeatPreview = frontDrag._field.preview
  frontDrag._field.preview = (...args) => { seatPreviewModes.push(args[2]); return originalSeatPreview(...args) }
  const seatViewWrites = []
  const originalSeatSetData = frontDrag.setData.bind(frontDrag)
  frontDrag.setData = (changes, callback) => {
    seatViewWrites.push(structuredClone(changes))
    originalSeatSetData(changes, callback)
  }
  frontDrag.data.scrollTarget = `s${frontDrag.data.selectedId}`
  const seatSelectedId = frontDrag.data.selectedId
  const seatSpeakerView = structuredClone(frontDrag.data.speakers)
  const seatSetDataCalls = frontDrag.setDataCalls
  frontDrag.onCanvasTouchStart({ touches: [press] })
  assert.equal(frontDrag._dragMode, 'seat', 'front-row cross starts a seat drag')
  frontDrag.onCanvasTouchMove({ touches: [{ x: press.x + cross.scale, y: press.y }] })
  assert(Math.abs(frontDrag._scene.seatX - 4) < 0.11, 'seat drag preserves the pressed offset while moving one metre inward')
  assert.equal(frontDrag._scene.speakers[0].x, speakerX, 'front seat drag does not move the nearby speaker')
  assert.equal(frontDrag._dragIdleTimer, null, 'seat drag avoids an idle heat-map redraw')
  assert.equal(frontDrag.setDataCalls, seatSetDataCalls, 'seat movement does not write page data per touch event')
  flushAnimationFrame(frontDrag._dragFrameId)
  assert.equal(seatPreviewModes.at(-1), 'seat', 'seat animation frame uses the single-point readout preview')
  assert.equal(seatRenderCalls, 0, 'seat animation frame does not repaint the heat map')
  frontDrag.onCanvasTouchEnd()
  assert.equal(frontDrag.data.seatX, '4.0', 'front-row touch updates the live seat coordinates')
  assert.equal(seatRenderCalls, 1, 'seat release performs one full final render')
  assert.equal(frontDrag.data.scrollTarget, '', 'seat release clears any pending speaker scroll target')
  assert.equal(frontDrag.data.selectedId, seatSelectedId, 'seat release preserves the selected speaker')
  assert.deepEqual(frontDrag.data.speakers, seatSpeakerView, 'seat release preserves the speaker list view')
  assert.deepEqual(seatViewWrites[0], { scrollTarget: '' }, 'seat release only clears scroll state before refreshing readouts')
  assert(!Object.hasOwn(seatViewWrites[1], 'speakers'), 'seat result refresh does not resend the speaker list')
  assert.deepEqual(frontDrag.getCoveragePreferences().coverage.seatX, frontDrag._scene.seatX,
    'seat release keeps the saved coverage record in sync with the scene')

  frontDrag._scene.seatX = 18
  frontDrag.renderField(false)
  const rearCross = canvasPointFor(frontDrag, 18, 0)
  assert.equal(frontDrag._field.hit(rearCross.x, rearCross.y).mode, 'seat', 'rear audience boundary cross starts a seat drag')
  frontDrag.onCanvasTouchStart({ touches: [rearCross] })
  frontDrag.onCanvasTouchMove({ touches: [{ x: rearCross.x - rearCross.scale, y: rearCross.y }] })
  assert(Math.abs(frontDrag._scene.seatX - 17) < 0.11, 'rear seat drag remains inside the listener range')
  frontDrag.onCanvasTouchEnd()
  registeredComponent.lifetimes.detached.call(frontDrag)
}

const wholeField = createComponent({ model: primaryModel, count: 1 }, true, true, undefined, { width: 356, height: 226 })
wholeField._scene.seatX = 10
wholeField._scene.seatY = 0
wholeField.renderField(false)
const audienceMetrics = () => [wholeField.data.coverage, wholeField.data.midline, wholeField.data.maxSpl,
  wholeField.data.minSpl, wholeField.data.spreadDb]
const audienceMetricsBaseline = audienceMetrics()
const initialWholeRoomTotal = wholeField.data.total
const tapSeatAt = (x, y) => {
  const point = canvasPointFor(wholeField, x, y)
  wholeField.onCanvasTouchStart({ touches: [point] })
  assert.equal(wholeField._dragMode, 'seat', `room point ${x}, ${y} starts a listening-point tap`)
  wholeField.onCanvasTouchEnd()
}
const dragSeatTo = (x, y) => {
  wholeField.onCanvasTouchStart({ touches: [canvasPointFor(wholeField, wholeField._scene.seatX, wholeField._scene.seatY)] })
  assert.equal(wholeField._dragMode, 'seat', 'current listening-point cross starts a whole-room drag')
  wholeField.onCanvasTouchMove({ touches: [canvasPointFor(wholeField, x, y)] })
  wholeField.onCanvasTouchEnd()
}

for (const [x, y] of [[0, -6], [0, 6], [20, -6], [20, 6], [2.9, 5.5], [18.1, 5.5]]) {
  tapSeatAt(x, y)
  assert.equal(wholeField._scene.seatX, x, `tap selects room depth ${x} m outside the audience bounds when applicable`)
  assert.equal(wholeField._scene.seatY, y, `tap selects room width ${y} m`)
  assert.notEqual(wholeField.data.total, '—', 'whole-room tap returns an SPL reading')
  assert.deepEqual(audienceMetrics(), audienceMetricsBaseline,
    'moving a listener outside the audience range does not change the audience coverage metrics')
}
assert.notEqual(wholeField.data.total, initialWholeRoomTotal, 'listener position changes the point SPL readout')

dragSeatTo(2, 4)
assert.deepEqual([wholeField._scene.seatX, wholeField._scene.seatY], [2, 4], 'dragging before the front row keeps the whole-room position')
dragSeatTo(19, -4.5)
assert.deepEqual([wholeField._scene.seatX, wholeField._scene.seatY], [19, -4.5], 'dragging past the rear row keeps the whole-room position')
assert.deepEqual(audienceMetrics(), audienceMetricsBaseline,
  'whole-room dragging leaves audience-only coverage metrics unchanged')

wholeField.onRoomFieldBlur(event('width', '12.3'))
assert.equal(wholeField._scene.width, 12.3, 'width field updates the live map width')
assert.equal(wholeField.data.roomFields.find((item) => item.key === 'width').value, '12.3')
for (const y of [-6.15, 6.15]) {
  tapSeatAt(10, y)
  assert.equal(wholeField._scene.seatY, y, `rounded pointer at the physical side edge ${y} m is clamped to the room edge`)
  assert.equal(wholeField.data.seatYText, `${y > 0 ? '+' : ''}${y.toFixed(1)}`, 'side-edge readout preserves one-decimal display precision')
}
const edgePosition = [wholeField._scene.seatX, wholeField._scene.seatY]
const edgeTotal = wholeField.data.total
const edgeStatus = wholeField.data.status
wholeField.onRoomFieldBlur(event('target', '82'))
assert.deepEqual([wholeField._scene.seatX, wholeField._scene.seatY], edgePosition, 'changing the audience target keeps the side-edge listening position')
assert.equal(wholeField.data.total, edgeTotal, 'changing the audience target keeps the calculated SPL readout')
assert.notEqual(wholeField.data.status, edgeStatus, 'changing the audience target updates the point status')

tapSeatAt(20, 6.15)
wholeField._scene.speakers[0].x = 23
wholeField._scene.speakers[0].y = 6
wholeField.onRoomFieldBlur(event('width', '12.1'))
assert.equal(wholeField._scene.seatY, 6.05, 'shrinking the room width clamps the listening point to its side edge')
wholeField.onRoomFieldBlur(event('length', '19'))
assert.equal(wholeField._scene.length, 19, 'shorter room input updates the map bounds')
assert.equal(wholeField._scene.rear, 18, 'shorter room keeps the entered audience rear row')
assert.equal(wholeField._scene.seatX, 19, 'shorter room clamps the listening point to the room edge instead of the audience rear')
assert.equal(wholeField._scene.speakers[0].x, 19, 'speaker placement is clamped to the room edge')
assert.equal(wholeField._scene.speakers[0].y, 6, 'speaker side placement within the room is preserved')
assert.notEqual(wholeField.data.total, '—', 'whole-room edge still provides an SPL reading after a room resize')
assert.notEqual(wholeField.data.total, initialWholeRoomTotal, 'the listener edge still has its own SPL result')
registeredComponent.lifetimes.detached.call(wholeField)

const blankFront = createComponent({ model: '', count: 0 }, true, true)
const outsideAudience = canvasPointFor(blankFront, 0.5, 0)
assert.equal(blankFront._field.hit(outsideAudience.x, outsideAudience.y).x, 0.5, 'room blank hit remains available outside the audience range')
blankFront.onCanvasTouchStart({ touches: [outsideAudience] })
assert.equal(blankFront._dragMode, 'seat', 'blank room area before the front row can pick the listening point')
blankFront.onCanvasTouchEnd()
assert.equal(blankFront.data.seatX, '0.5', 'whole-room listening point updates at the front of the room')
const outsideCanvas = canvasPointFor(blankFront, -0.1, 4)
assert.equal(blankFront._field.hit(outsideCanvas.x, outsideCanvas.y), null, 'a blank hit outside the room has no position')
blankFront.onCanvasTouchStart({ touches: [outsideCanvas] })
assert.equal(blankFront._dragMode, null, 'blank area outside the venue stays rejected')
registeredComponent.lifetimes.detached.call(blankFront)

const mapVisibility = createComponent({ model: primaryModel, count: 1 }, true, true)
assert.equal(mapVisibility._mapControlsVisible, false, 'map direction controls start hidden')
mapVisibility.selectSpeaker({ currentTarget: { dataset: { id: mapVisibility._scene.selectedId } } })
assert.equal(mapVisibility._mapControlsVisible, true, 'selecting a speaker shows map direction controls')
assert.equal(timers.get(mapVisibility._mapControlsTimer).delay, 2500, 'speaker selection schedules the 2.5 second hide')
const selectionTimer = mapVisibility._mapControlsTimer
flushTimer(selectionTimer)
assert.equal(mapVisibility._mapControlsVisible, false, 'map direction controls hide after the selection timeout')
const selectedSpeakerPoint = canvasPointFor(mapVisibility, mapVisibility._scene.speakers[0].x, mapVisibility._scene.speakers[0].y)
mapVisibility.onCanvasTouchStart({ touches: [selectedSpeakerPoint] })
assert.equal(mapVisibility._mapControlsVisible, true, 'pressing a speaker shows its map direction control')
flushAnimationFrame(mapVisibility._dragFrameId)
mapVisibility.onCanvasTouchEnd()
assert.equal(timers.get(mapVisibility._mapControlsTimer).delay, 2500, 'releasing a speaker restarts the hide timeout')
const seatTap = canvasPointFor(mapVisibility, mapVisibility._scene.seatX, mapVisibility._scene.seatY)
mapVisibility.onCanvasTouchStart({ touches: [seatTap] })
assert.equal(mapVisibility._mapControlsVisible, false, 'pressing the listener cross hides map direction controls immediately')
assert.equal(mapVisibility._mapControlsTimer, null, 'listener press clears any pending hide timer')
mapVisibility.onCanvasTouchEnd()
mapVisibility.selectSpeaker({ currentTarget: { dataset: { id: mapVisibility._scene.selectedId } } })
const replacementScene = JSON.parse(JSON.stringify(mapVisibility._scene))
mapVisibility.applyNewScene(replacementScene)
assert.equal(mapVisibility._mapControlsVisible, false, 'reimporting a scene does not carry the old selected box handle')
assert.equal(mapVisibility._mapControlsTimer, null, 'reimport clears the old map handle timer')
mapVisibility.selectSpeaker({ currentTarget: { dataset: { id: mapVisibility._scene.selectedId } } })
setActive(mapVisibility, false)
assert.equal(mapVisibility._mapControlsTimer, null, 'leaving the active panel clears map handle timers')
assert.equal(mapVisibility._mapControlsVisible, false, 'leaving the active panel hides map handles')
setActive(mapVisibility, true)
mapVisibility.selectSpeaker({ currentTarget: { dataset: { id: mapVisibility._scene.selectedId } } })
registeredComponent.lifetimes.detached.call(mapVisibility)
assert.equal(mapVisibility._mapControlsTimer, null, 'detaching the component clears map handle timers')

const drag = createComponent({ model: primaryModel, count: 2 }, true, true)
const first = drag._scene.speakers[0]
const second = drag._scene.speakers[1]
const pointFor = (x, y) => canvasPointFor(drag, x, y)
const firstPoint = pointFor(first.x, first.y)
const initialSeatX = drag._scene.seatX
assert.equal(drag._field.hit(firstPoint.x, firstPoint.y).id, first.id, '普通画布命中音箱编号')
const dragActionEvents = []
drag.triggerEvent = (name) => dragActionEvents.push(name)
drag.data.actionsVisible = true
const sameSelectionSets = drag.setDataCalls
drag.onCanvasTouchStart({ touches: [firstPoint] })
assert.equal(drag._dragMode, 'move')
assert.deepEqual(dragActionEvents, ['dismiss'], '操作栏显示时画布拖动仍命中并先关闭操作栏')
assert.equal(drag.setDataCalls, sameSelectionSets, '拖动当前箱不重发整页数据')
let hitCalls = 0
const originalHit = drag._field.hit
drag._field.hit = (...args) => { hitCalls += 1; return originalHit(...args) }
const originalPosition = drag._field.position
let positionCalls = 0
drag._field.position = (...args) => { positionCalls += 1; return originalPosition(...args) }
let previewCalls = 0
const previewModes = []
const originalPreview = drag._field.preview
drag._field.preview = (...args) => { previewCalls += 1; previewModes.push(args[2]); return originalPreview(...args) }
let renderCalls = 0
const originalRender = drag._field.render
drag._field.render = (...args) => { renderCalls += 1; return originalRender(...args) }
drag.onCanvasTouchMove({ touches: [{ x: firstPoint.x + 14, y: firstPoint.y + 10 }] })
drag.onCanvasTouchMove({ touches: [{ x: firstPoint.x + 21, y: firstPoint.y + 12 }] })
assert.equal(animationFrames.size, 1, '密集移动事件合并为一个待执行帧')
assert.equal(drag.setDataCalls, sameSelectionSets, '连续拖动不调用 setData')
assert.equal(hitCalls, 0, '已锁定移动模式后不重复最近音箱命中')
assert.equal(positionCalls, 2, '移动每次只做纯场地坐标换算')
assert.notEqual(first.x, 1, '场地拖动确实更新音箱坐标')
assert.equal(first.y < 0, false)
assert.equal(second.x, 1, '拖动不移动其他音箱')
assert.equal(drag._scene.seatX, initialSeatX, '拖动音箱不移动听音点')
const frameId = drag._dragFrameId
flushAnimationFrame(frameId)
assert.equal(previewCalls, 1, '动画帧只做交互层局部预览')
assert.equal(renderCalls, 0, '连续触摸不重算热图')
assert.equal(drag.setDataCalls, sameSelectionSets + 1, '一个 RAF 只同步一次音箱坐标')
assert.deepEqual([drag.data.speakers[0].x, drag.data.speakers[0].y], [first.x.toFixed(1), first.y.toFixed(1)])
assert.deepEqual(drag.lastSetData, {
  'speakers[0].x': first.x.toFixed(1),
  'speakers[0].y': first.y.toFixed(1),
}, '说明收起时 RAF 只 patch 当前音箱的两轴坐标')
assert(!Object.hasOwn(drag.lastSetData, 'speakers'), '坐标 RAF 不整批发送音箱列表')
assert.equal([...timers.values()].at(-1).delay, 120, '停顿一百二十毫秒后才安排一次快速预览')
const idleTimer = drag._dragIdleTimer
drag.onCanvasTouchMove({ touches: [{ x: firstPoint.x + 23, y: firstPoint.y + 13 }] })
assert(!timers.has(idleTimer), '继续移动会取消并延后停顿预览')
flushAnimationFrame(drag._dragFrameId)
assert.equal(renderCalls, 0)
const lastIdleTimer = drag._dragIdleTimer
const setDataBeforeIdle = drag.setDataCalls
const rendersBeforeIdle = renderCalls
flushTimer(lastIdleTimer)
assert.equal(renderCalls, rendersBeforeIdle + 1, '停顿时只精简快速预览一次')
assert.equal(drag.setDataCalls, setDataBeforeIdle + 1, '停顿前后只增加一次快速预览读数更新')
drag.onCanvasTouchMove({ touches: [{ x: firstPoint.x + 27, y: firstPoint.y + 16 }] })
flushAnimationFrame(drag._dragFrameId)
const beforeEndX = first.x
drag.onCanvasTouchEnd()
assert.equal(first.x, beforeEndX, '松手保留最新场地位置')
assert.equal(renderCalls, 2, '松手按最终坐标精算完整热图')
assert.equal(timers.size, 1, '松开后保留短暂的地图朝向控制显示')
assert.equal(timers.get(drag._mapControlsTimer).delay, 2500)
assert.equal(animationFrames.size, 0)

const yawX = ((320 - 94) / 2) * 0.24
const dialY = 349
const yawRadius = 15
const yawPoint = {
  x: yawX + Math.cos(first.yaw * Math.PI / 180) * yawRadius,
  y: dialY - Math.sin(first.yaw * Math.PI / 180) * yawRadius,
}
const yawHit = drag._field.hit(yawPoint.x, yawPoint.y)
assert.equal(yawHit.mode, 'yaw', '角度盘命中直接锁定旋转模式')
const firstBeforeYaw = { x: first.x, y: first.y, yaw: first.yaw }
const secondYaw = second.yaw
const previewsBeforeYaw = previewCalls
drag.onCanvasTouchStart({ touches: [yawPoint] })
assert.equal(drag._dragMode, 'yaw')
assert.equal(timers.size, 0, '再次操作会取消之前的地图控制隐藏计时')
let rotateHitCalls = 0
const oldHit = drag._field.hit
drag._field.hit = (...args) => { rotateHitCalls += 1; return oldHit(...args) }
const nextYaw = 75
drag.onCanvasTouchMove({ touches: [{
  x: yawX + Math.cos(nextYaw * Math.PI / 180) * yawRadius,
  y: dialY - Math.sin(nextYaw * Math.PI / 180) * yawRadius,
}] })
assert.equal(rotateHitCalls, 0, '旋转锁定后不重新命中画面')
assert.equal(first.yaw, nextYaw, '角度盘旋转朝向')
assert.deepEqual([first.x, first.y], [firstBeforeYaw.x, firstBeforeYaw.y], '转朝向不改变音箱位置')
assert.equal(second.yaw, secondYaw, '转朝向不影响其它音箱')
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewCalls, previewsBeforeYaw + 1)
drag.onCanvasTouchEnd()
assert.equal(renderCalls, 3)
assert.equal(timers.get(drag._mapControlsTimer).delay, 2500)
assert.equal(first.axisSpl, speakerSpec(primaryModel).axisSpl, '位置与朝向调节不改库内参考声压')
assert.equal(first.horizontal, speakerSpec(primaryModel).horizontal, '位置与朝向调节不改库内水平覆盖角')
assert.equal(first.vertical, speakerSpec(primaryModel).vertical, '位置与朝向调节不改库内垂直覆盖角')

const heightTrackY = 300 + 82 - ((first.height - 2.2) / (7 - 2.2)) * 68
const heightPoint = { x: 278, y: 301 }
assert.equal(drag._field.hit(296, heightTrackY).mode, 'height', '滑块中心仍可命中高度控制')
const heightHit = drag._field.hit(heightPoint.x, heightPoint.y)
assert.equal(heightHit.mode, 'height', '画布底部高度竖向滑条命中高度模式')
const firstBeforeHeight = { x: first.x, y: first.y, height: first.height }
const previewsBeforeHeight = previewCalls
drag.onCanvasTouchStart({ touches: [heightPoint] })
assert.equal(drag._dragMode, 'height')
assert.equal(first.height, firstBeforeHeight.height, '按住轨道任意位置不跳变高度')
assert.equal(timers.size, 0, '调整高度期间暂停地图控制隐藏计时')
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewModes.at(-1), 'height', '按住轨道立即显示高度侧视图')
drag.onCanvasTouchMove({ touches: [{ x: heightPoint.x, y: heightPoint.y - 14 }] })
assert.equal(first.height, 6.2)
assert.deepEqual([first.x, first.y], [firstBeforeHeight.x, firstBeforeHeight.y], '高度滑条不改变音箱位置')
assert.equal(drag._dragIdleTimer, null, '高度测试预览不会触发热图停顿重算')
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewCalls, previewsBeforeHeight + 2)
assert.equal(renderCalls, 3, '按住调高时只显示测试图，不重算覆盖热图')
drag.onCanvasTouchCancel()
assert.equal(renderCalls, 4, '取消高度拖动立即恢复完整声场图')
assert.equal(animationFrames.size, 0)
assert.equal(timers.get(drag._mapControlsTimer).delay, 2500)

const tiltX = ((320 - 94) / 2) * 1.1
const tiltDialY = 334
const tiltRadius = 34
const tiltPoint = (angle) => ({
  x: tiltX + Math.cos(angle * Math.PI / 180) * tiltRadius,
  y: tiltDialY + Math.sin(angle * Math.PI / 180) * tiltRadius,
})
const tiltStart = tiltPoint(first.tilt)
assert.equal(drag._field.hit(tiltStart.x, tiltStart.y).mode, 'tilt', '下倾角盘圆点可直接命中')
const firstBeforeTilt = {
  x: first.x, y: first.y, height: first.height, yaw: first.yaw, tilt: first.tilt,
  axisSpl: first.axisSpl, horizontal: first.horizontal, vertical: first.vertical,
}
const secondBeforeTilt = { ...second }
const previewsBeforeTilt = previewCalls
drag.onCanvasTouchStart({ touches: [tiltStart] })
assert.equal(drag._dragMode, 'tilt')
assert.equal(drag._dragIdleTimer, null, '按住下倾不启动会覆盖侧视图的热图定时器')
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewCalls, previewsBeforeTilt + 1, '按住未移动的第一帧立即显示下倾侧视测试')
assert.equal(previewModes.at(-1), 'tilt', '下倾预览显式传入 tilt 模式')
assert.equal(renderCalls, 4, '下倾侧视预览不重算热图')
assert.equal(timers.size, 0, '按住等待期间没有快速热图刷新')
drag.onCanvasTouchEnd()
assert.equal(renderCalls, 5, '松开下倾立即精算并清除侧视图')
assert.equal(timers.get(drag._mapControlsTimer).delay, 2500)

const tiltMoveStart = tiltPoint(first.tilt)
drag.onCanvasTouchStart({ touches: [tiltMoveStart] })
drag.onCanvasTouchMove({ touches: [tiltPoint(40)] })
assert(Math.abs(first.tilt - 40) < 0.001, '下倾圆盘按触点变化调整角度')
assert.equal(first.height, firstBeforeTilt.height, '转下倾不改变当前安装高度')
assert.deepEqual([first.x, first.y, first.yaw], [firstBeforeTilt.x, firstBeforeTilt.y, firstBeforeTilt.yaw], '转下倾不改变箱体位置或朝向')
assert.equal(first.axisSpl, firstBeforeTilt.axisSpl, '下倾调节不改库内参考声压')
assert.equal(first.horizontal, firstBeforeTilt.horizontal, '下倾调节不改库内水平覆盖角')
assert.equal(first.vertical, firstBeforeTilt.vertical, '下倾调节不改库内垂直覆盖角')
assert.deepEqual(second, secondBeforeTilt, '下倾调节不影响其他音箱')
assert.equal(drag._dragIdleTimer, null, '下倾移动期间没有热图停顿刷新')
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewModes.at(-1), 'tilt')
assert.equal(renderCalls, 5, '拖动下倾期间保留测试侧视而不重算热图')
drag.onCanvasTouchCancel()
assert.equal(renderCalls, 6, '取消下倾立即恢复完整声场图')
assert.equal(animationFrames.size, 0)
assert.equal(timers.get(drag._mapControlsTimer).delay, 2500)

drag.onCanvasTouchStart({ touches: [tiltPoint(first.tilt)] })
flushAnimationFrame(drag._dragFrameId)
assert.equal(previewModes.at(-1), 'tilt')
const rendersBeforeHide = renderCalls
setActive(drag, false)
assert.equal(drag._dragMode, null, '切走时退出下倾测试模式')
assert.equal(animationFrames.size, 0)
assert.equal(timers.size, 0)
setActive(drag, true)
assert.equal(renderCalls, rendersBeforeHide + 1, '切回时重新精绘热图并清除侧视层')
assert.equal(drag._scene.speakers[0].tilt, first.tilt, '切换模式保留已调下倾角')

const angleCancelPoint = {
  x: yawX + Math.cos(first.yaw * Math.PI / 180) * yawRadius,
  y: dialY - Math.sin(first.yaw * Math.PI / 180) * yawRadius,
}
const angleCancelHit = drag._field.hit(angleCancelPoint.x, angleCancelPoint.y)
assert.equal(angleCancelHit.mode, 'yaw')
drag.onCanvasTouchStart({ touches: [angleCancelPoint] })
drag.onCanvasTouchMove({ touches: [{ x: angleCancelPoint.x + 2, y: angleCancelPoint.y - 4 }] })
const pendingFrame = drag._dragFrameId
setActive(drag, false)
assert.equal(drag._dragMode, null, '隐藏组件取消角度拖动状态')
assert.equal(animationFrames.has(pendingFrame), false, '隐藏组件取消预览帧')
assert.equal(timers.size, 0, '隐藏组件取消所有拖动定时器')
setActive(drag, true)
registeredComponent.lifetimes.detached.call(drag)

for (const instance of [empty, incomplete, keepLayout, edit, sameModelAdd, room]) registeredComponent.lifetimes.detached.call(instance)
console.log('SPL coverage same-page dual-canvas regression passed')
