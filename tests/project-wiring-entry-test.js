const assert = require('assert')
const fs = require('fs')
const Module = require('module')
const path = require('path')

const root = path.resolve(__dirname, '..')

function loadPage(relativePath, mocks) {
  const filename = path.join(root, relativePath)
  const pageModule = new Module(filename, module)
  pageModule.filename = filename
  pageModule.paths = Module._nodeModulePaths(path.dirname(filename))
  const previousPage = global.Page
  const originalLoad = Module._load
  let definition
  global.Page = (page) => { definition = page }
  Module._load = function loadMockedPageDependency(request, parent, isMain) {
    if (parent && parent.filename === filename && Object.prototype.hasOwnProperty.call(mocks, request)) {
      return mocks[request]
    }
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    pageModule._compile(fs.readFileSync(filename, 'utf8'), filename)
  } finally {
    Module._load = originalLoad
    if (previousPage === undefined) delete global.Page
    else global.Page = previousPage
  }
  assert.ok(definition, `${relativePath} registered a Page controller`)
  return definition
}

function instantiate(definition) {
  const instance = Object.create(definition)
  instance.data = JSON.parse(JSON.stringify(definition.data))
  instance.setData = function setData(patch, callback) {
    Object.assign(this.data, patch)
    if (callback) callback()
  }
  return instance
}

const priorToolWx = global.wx
const toolStorage = new Map()
let failToolVisibilityRead = false
global.wx = {
  getStorageSync: (key) => {
    if (key === 'audioTool.toolVisibility.v1' && failToolVisibilityRead) throw new Error('synthetic read failure')
    return toolStorage.get(key)
  },
  setStorageSync: (key, value) => toolStorage.set(key, value),
  removeStorageSync: (key) => toolStorage.delete(key),
}
const toolsDefinition = loadPage('pages/tools/tools.js', {
  '../../data/app-meta': { APP_VERSION: 'test', PRODUCT_DATA_DATE: 'test' },
  '../../utils/preferences': { removePreferences: () => true },
  '../../utils/haptics': { vibrate() {} },
})
const { CATEGORY_FILTERS, getTool, getTools } = require('../utils/tool-registry')
const { TOOL_VISIBILITY_KEY } = require('../utils/tool-visibility')
assert.deepStrictEqual(CATEGORY_FILTERS, ['全部', '布线', '音频', '视频', '灯光', '中控', '资料'])
assert.deepStrictEqual(getTools('布线').map(({ id }) => id), ['audioWiring', 'cable'])
assert.deepStrictEqual(getTools('全部').map(({ id }) => id), [
  'audioWiring', 'cable', 'gainStructure', 'limiter', 'spl', 'camera', 'ledScreen', 'dmxAddress',
  'controlProtocol', 'productLibrary',
])
assert.strictEqual(getTools('全部').length, 10)
assert.deepStrictEqual(toolsDefinition.data.categories, CATEGORY_FILTERS)
assert.strictEqual(getTool('audioWiring').title, '接线助手')
assert.deepStrictEqual(getTools('资料').map(({ id }) => id), ['productLibrary'])
assert.strictEqual(getTool('productLibrary').title, '产品资料库')
assert.strictEqual(getTool('productLibrary').path, '/pages/products/library')
assert.strictEqual(Object.hasOwn(getTool('productLibrary'), 'basis'), false)
const libraryIconPath = path.join(root, 'assets', 'home', 'module-library-catalog.png')
assert(fs.existsSync(libraryIconPath), '产品资料库入口专属 PNG 文件缺失')

const toolsWxml = fs.readFileSync(path.join(root, 'pages/tools/tools.wxml'), 'utf8')
assert(toolsWxml.includes('<button wx:for="{{tools}}"')
  && toolsWxml.includes('data-load-route="{{item.path}}"')
  && toolsWxml.includes('bindtap="onToolNavigationTap"'),
  '整个工具目录卡片由唯一按钮触发 registry 路由导航')
assert(toolsWxml.includes('wx:for="{{categories}}"') && toolsWxml.includes('data-category="{{item}}"'),
  '工具分类筛选使用 registry 提供的分类')
assert(toolsWxml.includes('aria-label="打开{{item.title}}，{{item.subtitle}}"'),
  '工具卡路由保留标题和用途的辅助信息')
assert(toolsWxml.includes('<view wx:else class="home-tool-title-line">{{item.title}}</view>')
  && !toolsWxml.includes('projectWiring'),
  '工具卡标题使用普通单行标题模板')
const toolsPageInstance = instantiate(toolsDefinition)
const toolsSetDataPatches = []
toolsPageInstance.setData = function setToolData(patch, callback) {
  toolsSetDataPatches.push(JSON.parse(JSON.stringify(patch)))
  Object.assign(this.data, patch)
  if (callback) callback()
}
try {
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '返回工具首页应通过一次 setData 刷新列表')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), getTools('全部').map(({ id }) => id),
    '首页工具目录通过真实可见性接口展示 registry 的完整结果')
  const cardFields = ['icon', 'id', 'path', 'subtitle', 'title']
  toolsPageInstance.data.tools.forEach((tool) => {
    assert.deepStrictEqual(Object.keys(tool).sort(), cardFields, '工具卡只投影首页 WXML 使用的字段')
  })
  assert(Buffer.byteLength(JSON.stringify(toolsSetDataPatches[0].tools))
    < Buffer.byteLength(JSON.stringify(getTools('全部'))), '工具卡投影应减少 setData 的目录字节')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 0, '从工具返回且目录未变化时不重复提交工具卡数组')
  toolStorage.set(TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: ['limiter'] })
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '设置页更新后返回应重新读取可见工具')
  assert(!toolsPageInstance.data.tools.some(({ id }) => id === 'limiter'),
    '关闭的工具通过真实存储设置从工具目录筛除')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id),
    getTools('全部').filter(({ id }) => id !== 'limiter').map(({ id }) => id),
    '可见性筛选保留其余工具和 registry 顺序')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 0, '设置页未修改目录时返回不重复传送工具卡')
  toolStorage.delete(TOOL_VISIBILITY_KEY)
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '重新启用隐藏工具后返回会提交恢复后的目录')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), getTools('全部').map(({ id }) => id))
  toolStorage.set(TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: ['productLibrary'] })
  toolsPageInstance.onShow()
  assert(!toolsPageInstance.data.tools.some(({ id }) => id === 'productLibrary'), '隐藏产品资料库时不强制显示')
  assert.strictEqual(toolsPageInstance.data.tools.at(-1).id, 'controlProtocol', '隐藏产品资料库后最后一个可见普通工具保持原序')
  toolStorage.delete(TOOL_VISIBILITY_KEY)
  toolsPageInstance.onShow()
  assert.strictEqual(toolsPageInstance.data.tools.at(-1).id, 'productLibrary', '重新启用产品资料库后恢复到全部工具末位')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '布线' } } })
  assert.strictEqual(toolsSetDataPatches.length, 1, '切换分类应在一个 setData 中更新分类和工具卡')
  assert.deepStrictEqual(Object.keys(toolsSetDataPatches[0]).sort(), ['activeCategory', 'tools', 'visibilityError'])
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), ['audioWiring', 'cable'],
    '布线分类保留接线助手和线材选型顺序')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '未知分类' } } })
  assert.strictEqual(toolsSetDataPatches.length, 0, '未知分类不能触发 setData')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), ['audioWiring', 'cable'],
    '未知分类不会清空上次有效的工具列表')
  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '布线' } } })
  assert.strictEqual(toolsSetDataPatches.length, 0, '重复选择当前分类不能触发无效 setData')
  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '全部' } } })
  assert.strictEqual(toolsSetDataPatches.length, 1, '有效分类切换应触发一次 setData')
  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '灯光' } } })
  assert.strictEqual(toolsSetDataPatches.length, 2, '灯光分类切换更新分类和工具卡')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onHide()
  toolsPageInstance.onShow()
  assert.strictEqual(toolsPageInstance.data.activeCategory, '灯光', '从工具返回保留当前分类')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), getTools('灯光').map(({ id }) => id))
  assert.strictEqual(toolsSetDataPatches.length, 0, '从分类工具返回时保留分类且不重复提交相同列表')

  failToolVisibilityRead = true
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '可见性读取失败时仍刷新错误状态')
  assert(toolsPageInstance.data.visibilityError, '可见性读取失败显示提示')
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), getTools('灯光').map(({ id }) => id),
    '读取失败时按现有策略保留当前分类的全部工具入口')
  failToolVisibilityRead = false
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '读取恢复时清除错误状态')
  assert.strictEqual(toolsPageInstance.data.visibilityError, '')
  assert.deepStrictEqual(Object.keys(toolsSetDataPatches[0]).sort(), ['activeCategory', 'tools', 'visibilityError'])
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 0, '错误恢复后的相同目录不会重复提交')

  toolsPageInstance.onCategoryTap({ currentTarget: { dataset: { category: '全部' } } })
  assert.strictEqual(toolsPageInstance.data.activeCategory, '全部')
  toolStorage.set(TOOL_VISIBILITY_KEY, { version: 1, hiddenToolIds: getTools('全部').map(({ id }) => id) })
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 1, '隐藏全部工具时提交空目录')
  assert.deepStrictEqual(toolsPageInstance.data.tools, [], '全部工具隐藏后首页目录为空')
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.strictEqual(toolsSetDataPatches.length, 0, '全隐藏状态重复返回不提交相同空目录')
  toolStorage.delete(TOOL_VISIBILITY_KEY)
  toolsSetDataPatches.length = 0
  toolsPageInstance.onShow()
  assert.deepStrictEqual(toolsPageInstance.data.tools.map(({ id }) => id), getTools('全部').map(({ id }) => id),
    '从全隐藏恢复后完整目录重新显示')

} finally {
  if (priorToolWx === undefined) delete global.wx
  else global.wx = priorToolWx
}

let workspace = null
let lastWorkspaceOptions = null
let projectCreateModalCount = 0
let projectCreateModal = null
let projectCreateResult = null
const projectCreateCalls = []
const routes = []
let activeProjectChanges = 0
const recordsApi = {
  MODULES: { limiter: { label: '限幅器', trustLabel: '核验完成', theme: 'blue' } },
  getModuleMetadata: (key) => recordsApi.MODULES[key],
  getWorkspaceSnapshot: (options) => { lastWorkspaceOptions = options; return workspace },
  createProject(name) { projectCreateCalls.push(name); return projectCreateResult },
  setActiveProject() { activeProjectChanges += 1; return true },
}
const projectsDefinition = loadPage('pages/projects/projects.js', {
  '../../utils/performance': {
    printPerformanceSummary() {},
    startMeasurement: () => () => null,
  },
  '../../utils/records': recordsApi,
  '../common/lighting-workspace': { getLightingContexts: () => ({ ok: true, rows: [] }) },
})
const previousWx = global.wx
global.wx = {
  navigateTo: ({ url }) => routes.push(url),
  showModal: (options) => { projectCreateModalCount += 1; projectCreateModal = options },
  showToast() {},
}
try {
  const project = {
    id: 'project / 42',
    name: '社区剧场',
    updatedAt: 100,
  }
  const favorite = {
    id: 'favorite-1', updatedAt: 99, favorite: true, module: 'limiter',
    title: '功放限幅器', summary: '限幅建议', projectIds: [],
  }
  workspace = { ok: true, projects: [project], records: [favorite], favorites: [favorite], recoveryEntries: [], activeProject: project }
  const page = instantiate(projectsDefinition)
  page.onShow()
  assert.deepStrictEqual(page.data.tabs, ['项目', '收藏'])
  assert.strictEqual(page.data.tabIndex, 0)
  assert.strictEqual(page.data.projects.length, 1)
  assert.strictEqual(Object.hasOwn(page.data.projects[0], 'wiringCount'), false,
    '项目卡不再呈现项目布线统计')
  assert.strictEqual(Object.hasOwn(page.data, 'activeProject'), false, '项目列表不绑定历史当前项目状态')
  assert.strictEqual(page.data.favorites[0].id, favorite.id, '收藏视图数据保留，首屏由项目标签展示现场项目')

  page.openProject({ currentTarget: { dataset: { id: project.id } } })
  assert.strictEqual(routes.at(-1), '/pages/records/project?id=project%20%2F%2042',
    '项目卡以编码后的稳定 ID 打开项目详情')
  assert.strictEqual(activeProjectChanges, 0, '打开项目详情不会切换当前项目')

  page.onTabTap({ currentTarget: { dataset: { index: 1 } } })
  assert.strictEqual(page.data.tabIndex, 1)
  assert.strictEqual(page.data.favorites.length, 1)
  assert.strictEqual(page.data.favorites[0].id, favorite.id, '收藏标签仍显示收藏记录')
  page.onShow()
  assert.strictEqual(page.data.tabIndex, 1, '重新显示页面时保留用户选择的标签')

  const priorDisplayRecords = page.data.favorites
  workspace = { ok: false, error: '本地项目和收藏数据读取失败，请重试。', projects: [], records: [], favorites: [], recoveryEntries: [], activeProject: null }
  page.refresh({ forceRefresh: true })
  assert.strictEqual(page.data.workspaceError, workspace.error, '读取失败时显示错误状态')
  assert.strictEqual(page.data.projects[0].id, project.id, '读取失败保留上次成功项目')
  assert.strictEqual(page.data.favorites, priorDisplayRecords, '读取失败保留上次成功收藏视图')
  page.createProject()
  assert.strictEqual(projectCreateModalCount, 0, '读取失败时不开放新建写入入口')

  workspace = { ok: true, projects: [project], records: [favorite], favorites: [favorite], recoveryEntries: [], activeProject: project }
  page.retryWorkspace()
  assert.strictEqual(lastWorkspaceOptions.forceRefresh, true, '重试必须绕过存储缓存重新读取')
  assert.strictEqual(page.data.workspaceError, '', '同一快照重读成功也清除错误横幅')
  assert.strictEqual(page.data.projects[0].id, project.id)

  const createPage = instantiate(projectsDefinition)
  createPage.onShow()
  createPage.onSearchInput({ detail: { value: '剧场' } })
  createPage.onProjectFilterTap({ currentTarget: { dataset: { key: 'calculation' } } })
  createPage.createProject()
  assert(createPage.data.createProjectVisible)
  assert(!createPage.data.projectNameReady)
  createPage.onProjectNameInput({ detail: { value: '   ' } })
  createPage.submitCreateProject()
  assert(!createPage.data.projectNameReady && projectCreateCalls.length === 0, '空白名称不能写入')
  createPage.cancelCreateProject()
  assert(!createPage.data.createProjectVisible)
  assert.strictEqual(createPage.data.searchText, '剧场', '取消保留搜索')
  assert.strictEqual(createPage.data.projectFilter, 'calculation', '取消保留筛选')

  createPage.createProject()
  createPage.onProjectNameInput({ detail: { value: ' 社区剧场 ' } })
  createPage.submitCreateProject()
  assert.strictEqual(projectCreateModal.title, '已有同名项目')
  projectCreateModal.success({ confirm: false })
  assert(createPage.data.createProjectVisible && createPage.data.projectNameDraft === ' 社区剧场 ')
  assert.strictEqual(projectCreateCalls.length, 0, '同名项目不重复写入')
  createPage.submitCreateProject()
  projectCreateModal.success({ confirm: true })
  assert(!createPage.data.createProjectVisible)
  assert.strictEqual(routes.at(-1), '/pages/records/project?id=project%20%2F%2042')

  createPage.createProject()
  createPage.onProjectNameInput({ detail: { value: '新会议室' } })
  createPage.submitCreateProject()
  assert(createPage.data.createProjectVisible && createPage.data.projectCreateError)
  assert.strictEqual(createPage.data.projectNameDraft, '新会议室', '写入失败保留草稿')
  projectCreateResult = { id: 'new', name: '新会议室' }
  createPage.submitCreateProject()
  assert.deepStrictEqual(projectCreateCalls, ['新会议室', '新会议室'])
  assert(!createPage.data.createProjectVisible && createPage.data.searchText === '' && createPage.data.projectFilter === 'all')

  const thirty = '甲'.repeat(30)
  workspace = { ...workspace, projects: [...workspace.projects, { id: 'long', name: thirty, updatedAt: 101 }] }
  createPage.createProject()
  const rawLongName = '  ' + thirty + '多余  '
  createPage.onProjectNameInput({ detail: { value: rawLongName } })
  assert.strictEqual(createPage.data.projectNameLength, 32, '计数忽略首尾空白')
  createPage.submitCreateProject()
  assert.strictEqual(projectCreateModal.title, '已有同名项目', '查重使用去空白后前 30 字')
  projectCreateModal.success({ confirm: false })
  assert.strictEqual(createPage.data.projectNameDraft, rawLongName, '返回改名保留完整原草稿')
  createPage.onProjectNameInput({ detail: { value: '  ' + '乙'.repeat(30) + '  ' } })
  assert.strictEqual(createPage.data.projectNameLength, 30)
  createPage.submitCreateProject()
  assert.strictEqual(projectCreateCalls.at(-1), '  ' + '乙'.repeat(30) + '  ', '原始输入交由存储 API 去空白并限长')
  createPage.createProject()
  const spacedName = '丙'.repeat(29) + ' 后续'
  createPage.onProjectNameInput({ detail: { value: spacedName } })
  createPage.submitCreateProject()
  assert.strictEqual(projectCreateCalls.at(-1), spacedName, '截断位置为空格时仍交给 API 处理原始输入')
  workspace = { ...workspace, projects: [project] }
  createPage.createProject()
  createPage.onProjectNameInput({ detail: { value: '未完成' } })
  createPage.onHide()
  assert(!createPage.data.createProjectVisible && !createPage.data.projectNameDraft, '隐藏页面关闭创建面板')

  workspace = { ok: true, projects: [], records: [favorite], favorites: [favorite], recoveryEntries: [], activeProject: null }
  const emptyPage = instantiate(projectsDefinition)
  emptyPage.onShow()
  assert.strictEqual(emptyPage.data.tabIndex, 0)
  assert.deepStrictEqual(emptyPage.data.projects, [], '无项目时项目列表为空')
  assert.strictEqual(emptyPage.data.favorites[0].id, favorite.id, '无项目首页仍保留独立收藏数据')
  emptyPage.onTabTap({ currentTarget: { dataset: { index: 1 } } })
  assert.strictEqual(emptyPage.data.favorites[0].id, favorite.id,
    '无项目时仍可以切换并查看常用收藏')
  assert.strictEqual(activeProjectChanges, 0)
} finally {
  if (previousWx === undefined) delete global.wx
  else global.wx = previousWx
}

const projectsWxml = fs.readFileSync(path.join(root, 'pages/projects/projects.wxml'), 'utf8')
const projectsWxss = fs.readFileSync(path.join(root, 'pages/projects/projects.wxss'), 'utf8')
const projectsWxssCompact = projectsWxss.replace(/\s+/g, '')
assert(projectsWxml.includes('class="project-card-list"') && projectsWxml.includes('class="project-list-card list-swipe-content"')
  && /data-list="projects" data-id="\{\{item.id\}\}" data-index="\{\{index\}\}" catchtap="openProject" bindtouchstart="onListSwipeStart" bindtouchmove="onListSwipeMove" bindtouchend="onListSwipeEnd" bindtouchcancel="onListSwipeCancel"/.test(projectsWxml)
  && /class="list-swipe-delete"[^>]*catchtap="confirmRemoveProject"/.test(projectsWxml))
assert(projectsWxml.includes('{{item.contentText}}') && !projectsWxml.includes('wiringCount')
  && !projectsWxml.includes('wiringSchedule'))
assert(projectsWxml.includes('项目') && projectsWxml.includes('收藏'))
assert(projectsWxml.includes('class="project-search-wrap"') && projectsWxml.includes('class="project-filter-button')
  && projectsWxml.includes('class="project-filter-popover"') && projectsWxml.includes('class="project-filter-option'))
assert(projectsWxml.includes('wx:for="{{item.nameParts}}"') && projectsWxml.includes('wx:for="{{item.venueParts}}"')
  && projectsWxml.includes('project-search-match') && projectsWxml.includes('{{item.displayTimeText}}'))
assert(!projectsWxml.includes('project-open-hint'))
assert(!projectsWxml.includes('project-current-badge') && !projectsWxml.includes('size="mini"'),
  '项目入口没有当前项目徽标，恢复/新建按钮不受 mini 原生尺寸样式影响')
const projectHeaderButtonDeclarations = projectsWxss.match(/\.project-header-actions\s+\.project-recovery-button\{([^}]*)\}/)?.[1].replace(/\s+/g, '').split(';')
const projectCreateButtonDeclarations = projectsWxss.match(/\.projects-content\s+\.project-create-button\{([^}]*)\}/)?.[1].replace(/\s+/g, '').split(';')
assert(projectHeaderButtonDeclarations && ['width:44px', 'height:44px', 'min-width:44px', 'min-height:44px', 'margin:0']
  .every((declaration) => projectHeaderButtonDeclarations.includes(declaration))
  && projectCreateButtonDeclarations && ['position:fixed', 'width:52px', 'height:52px', 'min-height:52px', 'margin:0']
    .every((declaration) => projectCreateButtonDeclarations.includes(declaration)),
  '回收站保留 44px 触区，新建按钮固定在项目页右下')
assert(projectsWxml.includes('class="project-add-icon"') && !projectsWxml.includes('project-empty-create')
  && projectsWxssCompact.includes('.project-add-icon::before,.project-add-icon::after{'),
  '空项目和正常列表共用圆形加号新建入口')
assert(projectsWxss.includes('.project-tabs .project-tab{') && projectsWxss.includes('min-height:44px;flex:none;')
  && projectsWxss.includes('.project-tabs .project-tab-active{') && projectsWxss.includes('font-size:28px;font-weight:700;'))
const projectCardGroupCss = projectsWxssCompact.match(/\.project-card-list\{([^}]*)\}/)?.[1] || ''
const projectListRowCss = projectsWxssCompact.match(/\.projects-content\.project-list-card\{([^}]*)\}/)?.[1] || ''
const projectListSeparatorCss = projectsWxssCompact.match(/\.project-list-item\+\.project-list-item::before,\.favorite-list-item\+\.favorite-list-item::before\{([^}]*)\}/)?.[1] || ''
assert(/border-radius:17px/.test(projectCardGroupCss) && /background:var\(--theme-surface\)/.test(projectCardGroupCss)
  && /min-height:76px/.test(projectListRowCss) && /border:0/.test(projectListRowCss)
  && /height:1rpx/.test(projectListSeparatorCss) && /background:var\(--theme-divider\)/.test(projectListSeparatorCss)
  && /\.list-swipe-content\{[^}]*touch-action:pan-y/.test(projectsWxssCompact),
  '项目卡片应合并为圆角列表组，单行保留44px以上触区与内缩主题分隔线')

const projectDetailWxml = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
assert(projectDetailWxml.includes('wx:for="{{projectViewFilters}}"')
  && projectDetailWxml.includes('data-key="{{item.key}}" bindtap="onProjectViewFilterTap"'),
  '项目详情筛选通过控制器提供的三类筛选项渲染')
assert(!projectDetailWxml.includes('wiring') && !projectDetailWxml.includes('线路')
  && !projectDetailWxml.includes('openProjectWiring'),
  '项目详情模板不再包含布线内容或导航')
assert(projectDetailWxml.includes('暂无计算记录或灯位方案')
  && projectDetailWxml.includes('保存到本项目的计算结果和灯位方案会显示在这里。'),
  '空项目仍显示明确说明，并指引保存计算结果或灯位方案')
assert(!projectDetailWxml.includes('添加项目模块') && !projectDetailWxml.includes('添加模块</button>')
  && !projectDetailWxml.includes('openAddProjectModule'),
  '项目详情不恢复通用添加内容按钮')

let detailWorkspace = { ok: true, projects: [], records: [], activeProject: null }
const detailSnapshotOptions = []
const detailEffects = { activate: 0, draft: 0, recordEditor: 0, delete: 0, update: 0, actionSheet: 0, modal: 0, navigate: 0, navigateBack: 0 }
const detailUrls = []
const detailActionSheets = []
let detailLightingState = { ok: true, scheme: { fixtures: [] }, revision: 1 }
const detailProject = { id: 'detail-project', name: '详情存储测试', createdAt: 1, updatedAt: 2 }
const detailRecord = {
  id: 'detail-record', module: 'limiter', projectIds: [detailProject.id], updatedAt: 2,
  title: '限幅测试', summary: '测试摘要', resultText: '测试结果',
}
const detailRecordsApi = {
  MODULES: {
    limiter: { label: '限幅器', path: '/pages/limiter/limiter', trustLabel: '产品参数计算', trustDescription: '', theme: 'cyan' },
    dmxAddress: { label: '灯具编址', path: '/pages/dmx-address/dmx-address' },
  },
  getModuleMetadata: (key) => detailRecordsApi.MODULES[key],
  getWorkspaceSnapshot(options) { detailSnapshotOptions.push(options); return detailWorkspace },
  getProjectRecordView: require('../utils/records').getProjectRecordView,
  deleteProject() { detailEffects.delete += 1; return true },
  setActiveProject() { detailEffects.activate += 1; return true },
  updateProject() { detailEffects.update += 1; return true },
}
const previousDetailWx = global.wx
global.wx = {
  setNavigationBarTitle() {},
  showToast() {},
  showModal() { detailEffects.modal += 1 },
  navigateTo({ url }) { detailEffects.navigate += 1; detailUrls.push(url) },
  navigateBack() { detailEffects.navigateBack += 1 },
  showActionSheet(options) { detailEffects.actionSheet += 1; detailActionSheets.push(options) },
}
try {
  const detailDefinition = loadPage('pages/records/project.js', {
    '../../utils/performance': { printPerformanceSummary() {}, startMeasurement: () => () => null },
    '../../utils/haptics': { vibrate() {} },
    '../../utils/records': detailRecordsApi,
    '../../utils/result-record-context': {
      openRecordEditor() { detailEffects.recordEditor += 1; return true },
    },
    '../common/lighting-workspace': {
      readLightingWorkspace: () => detailLightingState,
      calculateScheme: () => ({ ok: true, valid: true, result: { fixtures: [] } }),
    },
  })
  detailWorkspace = { ok: true, projects: [detailProject], records: [detailRecord], activeProject: detailProject }
  const detailPage = instantiate(detailDefinition)
  detailPage.onLoad({ id: detailProject.id })
  assert.strictEqual(detailSnapshotOptions.at(-1).forceRefresh, true, '详情初次进入绕过本地快照缓存')
  detailPage.onShow()
  assert.strictEqual(detailPage.openProjectModule, undefined, '详情页没有不可达的项目计算菜单')
  assert.strictEqual(detailPage.openProjectCalculatorPicker, undefined, '详情页没有不可达的计算选择器')
  assert.strictEqual(Object.hasOwn(detailPage.data, 'moduleOptions'), false)
  assert.strictEqual(Object.hasOwn(detailPage.data, 'storageHealth'), false)
  assert.strictEqual(detailPage.data.project.id, detailProject.id)
  assert.deepStrictEqual(detailPage.data.projectViewFilters.map(({ key }) => key), ['all', 'calculations', 'lighting'])
  detailPage.onProjectViewFilterTap({ currentTarget: { dataset: { key: 'lighting' } } })
  assert.strictEqual(detailPage.data.showCalculations, false, '灯位筛选隐藏计算记录')
  assert.strictEqual(detailPage.data.showLighting, false, '无灯位项目在灯位筛选下保留清晰空态')
  assert.strictEqual(detailPage.data.projectTypeEmpty, true, '空灯位分类显示类型空态')
  detailPage.onProjectViewFilterTap({ currentTarget: { dataset: { key: 'all' } } })
  detailPage.onProjectSearchInput({ detail: { value: 'no-match' } })
  assert.strictEqual(detailPage.data.projectSearchEmpty, true, '搜索无结果保留通用搜索空状态')
  detailPage.clearProjectSearch()
  assert.strictEqual(detailEffects.activate, 0, '打开项目记录和报告不会更改历史项目状态')
  detailPage.openManagementMenu()
  assert.deepStrictEqual(detailActionSheets.at(-1).itemList, ['重命名', '编辑项目资料', '删除项目'],
    '项目菜单继续提供管理项目资料和删除操作')
  detailPage.openProjectReport()
  assert.strictEqual(detailUrls.at(-1), '/pages/records/report?id=detail-project',
    '项目报告入口使用稳定项目 ID 的正式报告路由')
  const navigationsBeforeStorageFailure = detailEffects.navigate
  detailWorkspace = { ok: false, error: '本地读取失败', projects: [detailProject], records: [detailRecord], activeProject: detailProject }
  detailPage.onShow()
  assert.strictEqual(detailSnapshotOptions.at(-1).forceRefresh, true, '返回详情页时重新验证本地存储')
  assert.strictEqual(detailPage.data.project.id, detailProject.id, '读取失败保留上次成功项目')
  assert.strictEqual(detailPage.data.recordGroups.reduce((total, group) => total + group.records.length, 0), 1,
    '读取失败保留上次成功记录组')
  assert.strictEqual(detailPage.data.workspaceError, '本地读取失败')
  detailPage.openProjectReport()
  assert.strictEqual(detailEffects.navigate, navigationsBeforeStorageFailure,
    '本地读取失败时正式项目 PDF 报告入口不会导航')

  detailPage.startEditProject()
  detailPage.openProjectLighting()
  detailPage.openProjectReport()
  detailPage.openManagementMenu()
  detailPage.confirmDeleteProject()
  detailPage.saveProjectDetails()
  detailPage.onProjectItemTap({ currentTarget: { dataset: { id: detailRecord.id } } })
  assert.deepStrictEqual(detailEffects, {
    activate: 0, draft: 0, recordEditor: 0, delete: 0, update: 0, actionSheet: 1, modal: 0,
    navigate: navigationsBeforeStorageFailure, navigateBack: 0,
  }, '读取失败期间阻止项目资料写入、删除、弹层、记录编辑和导航')

  detailWorkspace = { ok: true, projects: [detailProject], records: [detailRecord], activeProject: detailProject }
  detailPage.retryWorkspace()
  assert.strictEqual(detailSnapshotOptions.at(-1).forceRefresh, true, '重试强制重新读取存储')
  assert.strictEqual(detailPage.data.workspaceError, '', '同一快照重试成功时清除错误')

  detailWorkspace = { ok: false, error: '冷启动读取失败', projects: [], records: [], activeProject: null }
  const coldPage = instantiate(detailDefinition)
  coldPage.onLoad({ id: detailProject.id })
  assert.strictEqual(coldPage.data.missing, false, '冷启动存储错误不误报项目不存在')
  assert.strictEqual(coldPage.data.workspaceError, '冷启动读取失败')
  detailWorkspace = { ok: true, projects: [], records: [], activeProject: null }
  coldPage.retryWorkspace()
  assert.strictEqual(coldPage.data.missing, true, '重试成功确认项目不存在')
  assert.strictEqual(coldPage.data.workspaceError, '', '确认不存在后清除错误状态')

  const erroredMissingPage = instantiate(detailDefinition)
  erroredMissingPage.onLoad({ id: detailProject.id })
  detailWorkspace = { ok: false, error: '再次读取失败', projects: [], records: [], activeProject: null }
  erroredMissingPage.refresh()
  detailWorkspace = { ok: true, projects: [], records: [], activeProject: null }
  erroredMissingPage.retryWorkspace()
  assert.strictEqual(erroredMissingPage.data.missing, true)
  assert.strictEqual(erroredMissingPage.data.workspaceError, '', '已知缺失项目重试后清除错误')

  const emptyProject = { id: 'empty-project', name: '空内容项目', createdAt: 3, updatedAt: 4 }
  detailWorkspace = { ok: true, projects: [emptyProject], records: [], activeProject: null }
  const emptyProjectPage = instantiate(detailDefinition)
  emptyProjectPage.onLoad({ id: emptyProject.id })
  assert.strictEqual(emptyProjectPage.data.missing, false, '没有计算和灯位内容的项目仍正常打开')
  assert.strictEqual(emptyProjectPage.data.project.id, emptyProject.id, '空项目仍保留项目详情')
  assert.strictEqual(emptyProjectPage.data.project.recordCount, 0)
  assert.strictEqual(emptyProjectPage.data.projectTypeEmpty, true, '空项目显示正常内容空态')
  assert.strictEqual(emptyProjectPage.data.projectSearchEmpty, false, '空项目不显示搜索无结果状态')
  assert(projectDetailWxml.includes('暂无计算记录或灯位方案'), '正常空项目显示明确的空内容说明')

  detailLightingState = { ok: false, error: '灯位读取失败' }
  const unreadableProject = { id: 'unreadable-project', name: '灯位读取失败项目', createdAt: 5, updatedAt: 6 }
  detailWorkspace = { ok: true, projects: [unreadableProject], records: [], activeProject: null }
  const unreadableProjectPage = instantiate(detailDefinition)
  unreadableProjectPage.onLoad({ id: unreadableProject.id })
  assert.strictEqual(unreadableProjectPage.data.project.lightingSummaryError, '灯位读取失败')
  assert.strictEqual(unreadableProjectPage.data.showLighting, true, '灯位读取异常保留错误区域')
  assert.strictEqual(unreadableProjectPage.data.projectTypeEmpty, false,
    '灯位读取异常不得显示成没有灯位数据的正常空项目')
} finally {
  if (previousDetailWx === undefined) delete global.wx
  else global.wx = previousDetailWx
}

assert(projectDetailWxml.includes('bindtap="retryWorkspace"'), '详情页读取错误提供重试')
assert(projectDetailWxml.includes('disabled="{{workspaceError}}"'), '详情页错误时禁用保存和导出控件')

const recordsModulePath = require.resolve('../utils/records')
const priorRecordsModule = require.cache[recordsModulePath]
const priorStorageWx = global.wx
const storageKeys = {
  records: 'audioTool.records.v1',
  projects: 'audioTool.projects.v1',
  favorites: 'audioTool.favorites.v1',
  recovery: 'audioTool.recovery.v1',
  active: 'audioTool.activeProject.v1',
  schema: 'audioTool.storageSchemaVersion',
}
try {
  for (const failingKey of [storageKeys.records, storageKeys.projects]) {
    const persisted = new Map([
      [storageKeys.projects, [{
        id: 'warm-project', name: '缓存项目', createdAt: 100, updatedAt: 200,
        projectDate: '2026-10-01',
      }]],
      [storageKeys.records, [{
        id: 'warm-record', module: 'limiter', favorite: false, projectIds: ['warm-project'],
        preferences: { model: 'test-record' }, resultText: '测试结果', title: '缓存计算记录',
        summary: '离线读取前的项目计算记录', createdAt: 100, updatedAt: 200,
      }]],
      [storageKeys.favorites, [{
        id: 'warm-favorite', module: 'limiter', favorite: true, projectIds: [],
        preferences: { model: 'test-favorite' }, resultText: '测试收藏结果', title: '缓存收藏',
        summary: '离线读取前的已展示收藏', createdAt: 100, updatedAt: 200,
      }]],
      [storageKeys.recovery, []],
      [storageKeys.active, 'warm-project'],
      [storageKeys.schema, 4],
    ])
    let readFailureKey = ''
    const clone = (value) => value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value
    global.wx = {
      getStorageSync(key) {
        if (key === readFailureKey) throw new Error('simulated single-key read failure')
        return clone(persisted.get(key))
      },
      setStorageSync(key, value) { persisted.set(key, clone(value)) },
      showToast() {},
    }
    delete require.cache[recordsModulePath]
    const actualRecords = require('../utils/records')
    const actualSnapshot = actualRecords.getWorkspaceSnapshot({ forceRefresh: true })
    assert.strictEqual(actualSnapshot.ok, true, '真实records模块先成功读入本地工作区')
    const snapshotCalls = []
    const getSnapshot = actualRecords.getWorkspaceSnapshot
    actualRecords.getWorkspaceSnapshot = (options) => {
      snapshotCalls.push(options)
      return getSnapshot(options)
    }
    const projectsPageDefinition = loadPage('pages/projects/projects.js', {
      '../../utils/performance': { printPerformanceSummary() {}, startMeasurement: () => () => null },
      '../../utils/records': actualRecords,
    })
    const page = instantiate(projectsPageDefinition)
    page.onShow()
    assert.strictEqual(page.data.projects[0].id, 'warm-project')
    page.onTabTap({ currentTarget: { dataset: { index: 1 } } })
    assert.strictEqual(page.data.favorites[0].id, 'warm-favorite')
    const previousProjects = page.data.projects
    const previousFavorites = page.data.favorites

    readFailureKey = failingKey
    page.onShow()
    assert.strictEqual(snapshotCalls.at(-1).forceRefresh, true, '项目页onShow绕过已暖缓存')
    assert.ok(page.data.workspaceError, `${failingKey}读取失败显示错误状态`)
    assert.strictEqual(page.data.projects, previousProjects, '单键读取失败保留上次项目视图')
    assert.strictEqual(page.data.favorites, previousFavorites, '单键读取失败保留上次收藏视图')

    readFailureKey = ''
    page.retryWorkspace()
    assert.strictEqual(page.data.workspaceError, '', '恢复读取后清除错误状态')
    assert.strictEqual(page.data.projects[0].id, 'warm-project')
    assert.strictEqual(page.data.favorites[0].id, 'warm-favorite')
    delete require.cache[recordsModulePath]
  }
} finally {
  delete require.cache[recordsModulePath]
  if (priorRecordsModule) require.cache[recordsModulePath] = priorRecordsModule
  if (priorStorageWx === undefined) delete global.wx
  else global.wx = priorStorageWx
}

function runProjectDetailSwipeDeletionRegression() {
  const storageKeys = {
    records: 'audioTool.records.v1',
    projects: 'audioTool.projects.v1',
    favorites: 'audioTool.favorites.v1',
    recovery: 'audioTool.recovery.v1',
    active: 'audioTool.activeProject.v1',
    schema: 'audioTool.storageSchemaVersion',
  }
  const previousWx = global.wx
  const recordsModulePath = require.resolve('../utils/records')
  const previousRecordsModule = require.cache[recordsModulePath]
  const storage = new Map()
  const writeAttempts = []
  const modalRequests = []
  const openedRecords = []
  const navigated = []
  const toasts = []
  let readFailureKey = ''
  let writeFailureKey = ''
  let throwModalNext = false
  let actualRecords
  const clone = (value) => value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value
  const project = (id, name) => ({
    id, name, venueName: `${name} venue`, engineer: 'Engineer', projectDate: '2026-10-20',
    notes: `${name} notes`, roomLengthText: '12', roomWidthText: '8', roomHeightText: '4',
    standardClassKey: 'conference', gradeKey: 'II', createdAt: 100, updatedAt: 200,
  })
  const sharedRecord = {
    id: 'shared-record', module: 'limiter', title: 'Canonical title', summary: 'Shared calculation',
    resultText: 'Original calculation output', preferences: { model: 'preserve-me', threshold: -6 },
    favorite: false, archived: false, projectIds: ['project-a', 'project-b'], createdAt: 100, updatedAt: 200,
    projectMetadata: {
      'project-a': { name: 'A-side result', note: 'A-side note', savedAt: 210 },
      'project-b': { name: 'B-side result', note: 'B-side note', savedAt: 220 },
    },
  }
  const otherRecord = {
    id: 'other-record', module: 'limiter', title: 'Other result', summary: 'Unrelated calculation',
    resultText: 'Other output', preferences: { model: 'other' }, favorite: false, archived: false,
    projectIds: ['project-a'], createdAt: 90, updatedAt: 190,
    projectMetadata: { 'project-a': { name: 'Other result', note: 'Keep this row', savedAt: 190 } },
  }
  const favorite = {
    id: 'independent-favorite', module: 'limiter', title: 'Independent favorite', summary: 'Saved separately',
    resultText: 'Favorite output', preferences: { model: 'favorite' }, favorite: true, archived: false,
    projectIds: [], createdAt: 50, updatedAt: 60, signature: '["limiter",{"model":"favorite"}]',
  }
  function resetStorage() {
    storage.clear()
    storage.set(storageKeys.projects, [
      project('project-a', 'Project A'),
      project('project-b', 'Project B'),
    ])
    storage.set(storageKeys.records, [clone(otherRecord), clone(sharedRecord)])
    storage.set(storageKeys.favorites, [clone(favorite)])
    storage.set(storageKeys.recovery, [])
    storage.set(storageKeys.active, 'project-b')
    storage.set(storageKeys.schema, 4)
    writeAttempts.length = 0
    modalRequests.length = 0
    navigated.length = 0
    toasts.length = 0
    openedRecords.length = 0
    readFailureKey = ''
    writeFailureKey = ''
  }
  global.wx = {
    getStorageSync(key) {
      if (key === readFailureKey) throw new Error('simulated project detail read failure')
      return clone(storage.get(key))
    },
    setStorageSync(key, value) {
      writeAttempts.push(key)
      if (key === writeFailureKey) throw new Error('simulated project detail write failure')
      storage.set(key, clone(value))
    },
    removeStorageSync(key) { storage.delete(key) },
    getStorageInfoSync() { return { currentSize: 10, limitSize: 1000 } },
    setNavigationBarTitle() {},
    showToast(options) { toasts.push(options) },
    navigateTo(options) { navigated.push(options.url) },
    showModal(options) {
      assert(Array.from(String(options.confirmText || '')).length <= 4, '原生确认按钮文案不得超过4字')
      assert(Array.from(String(options.cancelText || '')).length <= 4, '原生取消按钮文案不得超过4字')
      if (throwModalNext) {
        throwModalNext = false
        throw new Error('simulated synchronous native modal failure')
      }
      modalRequests.push(options)
    },
  }
  try {
    delete require.cache[recordsModulePath]
    actualRecords = require('../utils/records')
    const definition = loadPage('pages/records/project.js', {
      '../../utils/performance': { printPerformanceSummary() {}, startMeasurement: () => () => null },
      '../../utils/haptics': { vibrate() {} },
      '../../utils/records': actualRecords,
      '../../utils/result-record-context': {
        openProjectDraft() {},
        openRecordEditor(record) { openedRecords.push(record.id); return true },
      },
      '../common/lighting-workspace': {
        readLightingWorkspace() { return { ok: true, exists: false, scheme: null, revision: 0 } },
        calculateScheme() { return null },
      },
    })
    function createPage() {
      resetStorage()
      const page = instantiate(definition)
      page.setData = function setNestedData(patch, callback) {
        Object.entries(patch).forEach(([key, value]) => {
          const parts = Array.from(key.matchAll(/([^.[\]]+)|\[(\d+)\]/g), (match) => (
            match[1] === undefined ? Number(match[2]) : match[1]
          ))
          let target = this.data
          parts.forEach((part, index) => {
            if (index === parts.length - 1) target[part] = value
            else {
              if (!target[part]) target[part] = typeof parts[index + 1] === 'number' ? [] : {}
              target = target[part]
            }
          })
        })
        if (callback) callback()
      }
      page.onLoad({ id: 'project-a' })
      page.onShow()
      assert.strictEqual(page.data.project.id, 'project-a', '项目详情测试须通过真实onLoad加载')
      return page
    }
    function rowEvent(type, id) {
      return { currentTarget: { dataset: { swipeType: type, swipeId: id, id } } }
    }
    function swipeOpen(page, type, id) {
      page.onProjectSwipeStart({
        ...rowEvent(type, id),
        touches: [{ clientX: 120, clientY: 20 }],
      })
      page.onProjectSwipeMove({ touches: [{ clientX: 24, clientY: 20 }] })
      page.onProjectSwipeEnd()
      assert.deepStrictEqual(page._projectOpenSwipe, { key: `${type}:${id}`, type, id, offset: -72 },
        '真实触摸起止必须按稳定类型和 ID 打开对应左滑操作')
      const actionButtonTouch = {
        ...rowEvent(type, id),
        touches: [{ clientX: 24, clientY: 20 }],
      }
      page.onProjectSwipeStart(actionButtonTouch)
      page.onProjectSwipeEnd()
      assert.strictEqual(page._projectOpenSwipe?.key, `${type}:${id}`,
        '按下已显示的操作按钮不应关闭行或吞掉按钮点击')
    }
    function tapDelete(page, type, id) {
      page.onProjectSwipeDelete(rowEvent(type, id))
      return modalRequests[modalRequests.length - 1]
    }
    function assertDeleteWaitsForSwipeEnd(page, type, id, getRow) {
      const row = getRow(page)
      page.onProjectSwipeStart({ ...rowEvent(type, id), touches: [{ clientX: 120, clientY: 20 }] })
      page.onProjectSwipeMove({ touches: [{ clientX: 48, clientY: 20 }] })
      assert.strictEqual(row.swipeDragging, true, `${type}最大位移拖动期间保留手势状态`)
      assert.strictEqual(row.swipeOffset, -72, `${type}动作位移到达完整宽度`)
      assert.strictEqual(row.swipeOpen, false, `${type}触摸结束前不进入确认态`)
      const modalCountBeforeDragTap = modalRequests.length
      const writesBeforeDragTap = writeAttempts.length
      page.onProjectSwipeDelete(rowEvent(type, id))
      assert.strictEqual(modalRequests.length, modalCountBeforeDragTap,
        `${type}最大位移但触摸尚未结束时零确认`)
      assert.strictEqual(writeAttempts.length, writesBeforeDragTap,
        `${type}最大位移但触摸尚未结束时零写入`)
      page.onProjectSwipeEnd()
      assert.strictEqual(row.swipeDragging, false, `${type}触摸结束后清除手势状态`)
      assert.strictEqual(row.swipeOpen, true, `${type}触摸结束后进入完整展开态`)
      page.onProjectSwipeDelete(rowEvent(type, id))
      assert.strictEqual(modalRequests.length, modalCountBeforeDragTap + 1,
        `${type}完整展开且触摸结束后仍可打开确认`)
      modalRequests.at(-1).success({ confirm: false })
      assert.strictEqual(writeAttempts.length, writesBeforeDragTap,
        `${type}确认取消仍零写入`)
    }

    assertDeleteWaitsForSwipeEnd(createPage(), 'record', 'shared-record', (currentPage) => (
      currentPage.data.recordGroups.flatMap((group) => group.records).find((record) => record.id === 'shared-record')
    ))

    let page = createPage()
    assert.strictEqual(page.rawRecords.find((record) => record.id === 'shared-record').title, 'A-side result',
      '详情页展示本项目的投影标题')
    assert.strictEqual(page.rawRecords.find((record) => record.id === 'shared-record').projectNote, 'A-side note')
    page.onProjectSwipeStart({ ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 8 }] })
    page.onProjectSwipeEnd()
    page.onProjectItemTap({ currentTarget: { dataset: { id: 'shared-record' } } })
    assert.deepStrictEqual(openedRecords, ['shared-record'], '普通轻触仍通过稳定 ID 打开计算记录')

    page = createPage()
    const partialStart = { ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 8 }] }
    page.onProjectSwipeStart(partialStart)
    page.onProjectSwipeMove({ touches: [{ clientX: 70, clientY: 8 }] })
    const partialRecord = page.data.recordGroups.flatMap((group) => group.records)
      .find((record) => record.id === 'shared-record')
    assert.strictEqual(partialRecord.swipeDragging, true, '水平拖动期间保留dragging状态')
    assert.strictEqual(partialRecord.swipeOffset, -30, '回归用例停在未完全展开的位置')
    assert.strictEqual(partialRecord.swipeOpen, false, '未完全展开仍不能进入确认态')
    const partialModalCount = modalRequests.length
    const partialWriteCount = writeAttempts.length
    page.onProjectSwipeDelete(rowEvent('record', 'shared-record'))
    assert.strictEqual(modalRequests.length, partialModalCount, '部分拖动露出操作时点击不能绕过fully-open确认守卫')
    assert.strictEqual(writeAttempts.length, partialWriteCount, '未完全展开操作零写入')
    page.onProjectSwipeMove({ touches: [{ clientX: 100, clientY: 8 }] })
    assert.strictEqual(partialRecord.swipeOffset, 0, '手势回滑时操作位移回到关闭位置')
    page.onProjectSwipeEnd()
    assert.strictEqual(partialRecord.swipeDragging, false, '回滑结束清除dragging状态')
    assert.strictEqual(partialRecord.swipeOpen, false, '回滑结束不显示关闭操作')
    page.onProjectSwipeStart({ ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 8 }] })
    page.onProjectSwipeMove({ touches: [{ clientX: 70, clientY: 8 }] })
    page.onProjectSwipeCancel()
    assert.strictEqual(partialRecord.swipeOffset, 0, '取消拖动复位操作位移')
    assert.strictEqual(partialRecord.swipeDragging, false, '取消拖动清除dragging状态')
    assert.strictEqual(partialRecord.swipeOpen, false, '取消拖动不打开操作')

    page = createPage()
    const opensBeforeVertical = openedRecords.length
    page.onProjectSwipeStart({ ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 8 }] })
    page.onProjectSwipeMove({ touches: [{ clientX: 98, clientY: 46 }] })
    page.onProjectScroll({ detail: { scrollTop: 40 } })
    page.onProjectSwipeEnd()
    page.onProjectItemTap({ currentTarget: { dataset: { id: 'shared-record' } } })
    assert.strictEqual(openedRecords.length, opensBeforeVertical, '纵向滚动不应误开记录或删除操作')
    page.onProjectSwipeStart({ ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 8 }] })
    page.onProjectSwipeEnd()
    page.onProjectItemTap({ currentTarget: { dataset: { id: 'shared-record' } } })
    assert.strictEqual(openedRecords.length, opensBeforeVertical + 1, '非横向的普通点击仍可打开记录')

    page = createPage()
    page.onProjectSearchInput({ detail: { value: 'A-side' } })
    const filteredIds = page.data.recordGroups.flatMap((group) => group.records.map((record) => record.id))
    assert.deepStrictEqual(filteredIds, ['shared-record'], '搜索重排后的可见行仍使用真实稳定 ID')
    swipeOpen(page, 'record', 'shared-record')
    let modal = tapDelete(page, 'record', 'shared-record')
    assert.strictEqual(modal.title, '移除项目记录？')
    assert(modal.content.includes('仅从“Project A”移除') && modal.content.includes('其他项目和独立收藏保留'))
    modal.fail({ errMsg: 'native modal failed' })
    assert.strictEqual(page._projectDeletionPending, null, '原生确认失败必须释放当前pending')
    assert.deepStrictEqual(writeAttempts, [], '原生确认失败零写入')
    modal = tapDelete(page, 'record', 'shared-record')
    modal.success({ confirm: false })
    assert.deepStrictEqual(writeAttempts, [], '取消项目内移除零写入')
    const modalCountBeforeThrow = modalRequests.length
    throwModalNext = true
    page.onProjectSwipeDelete(rowEvent('record', 'shared-record'))
    assert.strictEqual(modalRequests.length, modalCountBeforeThrow, 'showModal同步抛错时不应遗留确认回调')
    assert.strictEqual(page._projectDeletionPending, null, 'showModal同步抛错必须释放pending')
    assert.deepStrictEqual(writeAttempts, [], 'showModal同步抛错零写入')
    modal = tapDelete(page, 'record', 'shared-record')
    modal.success({ confirm: false })
    assert.deepStrictEqual(writeAttempts, [], '原生同步失败后重试仍可取消且零写入')

    const recordsBeforeWriteFailure = clone(storage.get(storageKeys.records))
    const recoveryBeforeWriteFailure = clone(storage.get(storageKeys.recovery))
    modal = tapDelete(page, 'record', 'shared-record')
    writeFailureKey = storageKeys.records
    modal.success({ confirm: true })
    writeFailureKey = ''
    assert.deepStrictEqual(storage.get(storageKeys.records), recordsBeforeWriteFailure,
      '记录存储写入失败必须回滚记录原值')
    assert.deepStrictEqual(storage.get(storageKeys.recovery), recoveryBeforeWriteFailure,
      '记录存储写入失败必须回滚已暂存的回收站关系')
    assert.strictEqual(page._projectDeletionPending, null, '记录写入失败后释放pending以便重试')
    assert(page.data.recordGroups.flatMap((group) => group.records).some((record) => record.id === 'shared-record'),
      '记录写入失败后刷新视图仍保留原项目关系')
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    const favoriteBefore = clone(storage.get(storageKeys.favorites))
    modal.success({ confirm: true })
    const writesAfterConfirm = writeAttempts.length
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesAfterConfirm, '重复原生回调不得重复提交')
    const savedRecord = storage.get(storageKeys.records).find((record) => record.id === 'shared-record')
    assert.deepStrictEqual(savedRecord.projectIds, ['project-b'], '只解除当前项目关联并保留另一项目关系')
    assert.deepStrictEqual(savedRecord.projectMetadata, { 'project-b': sharedRecord.projectMetadata['project-b'] },
      '移除A项目元信息，保留B项目自己的名称和备注')
    assert.deepStrictEqual(savedRecord.preferences, sharedRecord.preferences, '项目内移除不修改计算参数')
    assert.strictEqual(savedRecord.resultText, sharedRecord.resultText, '项目内移除不修改计算结果')
    assert.deepStrictEqual(storage.get(storageKeys.favorites), favoriteBefore,
      '独立收藏来自独立快照存储，项目内移除保持其内容原样')
    assert(!page.data.recordGroups.flatMap((group) => group.records).some((record) => record.id === 'shared-record'),
      '移除后刷新项目分组和可见记录')
    const recovery = actualRecords.getRecoveryEntries().find((entry) => entry.kind === 'record-project-link')
    assert(recovery && recovery.projectId === 'project-a', '项目关联移除写入可恢复的项目关系记录')
    assert.strictEqual(actualRecords.restoreRecoveryEntry(recovery.id), true, '回收站能恢复A项目关系')
    const restored = actualRecords.getWorkspaceSnapshot({ forceRefresh: true }).records.find((record) => record.id === 'shared-record')
    assert.deepStrictEqual(restored.projectIds.sort(), ['project-a', 'project-b'])
    assert.strictEqual(restored.projectMetadata['project-a'].note, 'A-side note')
    assert.strictEqual(restored.projectMetadata['project-b'].note, 'B-side note')

    page = createPage()
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    const currentRecords = storage.get(storageKeys.records).map((record) => (
      record.id === 'shared-record'
        ? { ...record, projectMetadata: { ...record.projectMetadata, 'project-a': { ...record.projectMetadata['project-a'], note: 'externally updated' } } }
        : record
    ))
    storage.set(storageKeys.records, currentRecords)
    const writesBeforeStale = writeAttempts.length
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesBeforeStale, '记录快照变化后确认必须零写入')
    assert(storage.get(storageKeys.records).find((record) => record.id === 'shared-record').projectIds.includes('project-a'),
      '记录变更时保留当前项目关系')

    page = createPage()
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    const recordsWithChangedPreferences = storage.get(storageKeys.records).map((record) => (
      record.id === 'shared-record'
        ? { ...record, preferences: { ...record.preferences, threshold: -9 } }
        : record
    ))
    storage.set(storageKeys.records, recordsWithChangedPreferences)
    const writesBeforePreferencesStale = writeAttempts.length
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesBeforePreferencesStale, '计算偏好变化后旧确认必须零写入')
    assert(storage.get(storageKeys.records).find((record) => record.id === 'shared-record').projectIds.includes('project-a'),
      '计算偏好变化时保留当前项目关系')

    page = createPage()
    const timestampFreeRecord = {
      ...sharedRecord,
      id: 'timestamp-free-record',
      title: 'Timestamp-free result',
      projectMetadata: {
        'project-a': { name: 'A timestamp-free result', note: 'A metadata without saved time' },
        'project-b': { name: 'B timestamp-free result', note: 'B metadata without saved time' },
      },
    }
    delete timestampFreeRecord.createdAt
    delete timestampFreeRecord.updatedAt
    storage.set(storageKeys.records, [...storage.get(storageKeys.records), timestampFreeRecord])
    page.refresh({ forceRefresh: true })
    const originalDateNow = Date.now
    let syntheticNow = 10000
    Date.now = () => { syntheticNow += 1000; return syntheticNow }
    try {
      const firstRead = actualRecords.getWorkspaceSnapshot({ forceRefresh: true }).records
        .find((record) => record.id === 'timestamp-free-record')
      const secondRead = actualRecords.getWorkspaceSnapshot({ forceRefresh: true }).records
        .find((record) => record.id === 'timestamp-free-record')
      assert.notStrictEqual(firstRead.createdAt, secondRead.createdAt,
        '合法的旧记录每次读取都会获得不同的规范化默认时间')
      page.refresh({ forceRefresh: true })
      page.onProjectSearchInput({ detail: { value: 'Timestamp-free' } })
      swipeOpen(page, 'record', 'timestamp-free-record')
      modal = tapDelete(page, 'record', 'timestamp-free-record')
      const favoriteBeforeTimestampFreeRemoval = clone(storage.get(storageKeys.favorites))
      modal.success({ confirm: true })
      const remainingTimestampFree = actualRecords.getWorkspaceSnapshot({ forceRefresh: true }).records
        .find((record) => record.id === 'timestamp-free-record')
      assert(!remainingTimestampFree?.projectIds?.includes('project-a'),
        '读取补充的默认时间变化不应阻断内容未变记录的项目内移除')
      assert.deepStrictEqual(remainingTimestampFree?.projectIds, ['project-b'], '无时间戳记录仍只解除A项目关系')
      assert.deepStrictEqual(remainingTimestampFree?.projectMetadata, {
        'project-b': { name: 'B timestamp-free result', note: 'B metadata without saved time' },
      }, '无savedAt的B项目元数据必须原样保留')
      assert.deepStrictEqual(storage.get(storageKeys.favorites), favoriteBeforeTimestampFreeRemoval,
        '无时间戳共享记录的移除不能改独立收藏快照')
      const timestampFreeRecovery = actualRecords.getRecoveryEntries()
        .find((entry) => entry.kind === 'record-project-link' && entry.snapshot?.id === 'timestamp-free-record')
      assert(timestampFreeRecovery, '无时间戳共享记录的A项目关系仍可回收恢复')
      assert.strictEqual(actualRecords.restoreRecoveryEntry(timestampFreeRecovery.id), true)
      const restoredTimestampFree = actualRecords.getWorkspaceSnapshot({ forceRefresh: true }).records
        .find((record) => record.id === 'timestamp-free-record')
      assert.deepStrictEqual(restoredTimestampFree.projectIds.sort(), ['project-a', 'project-b'])
      assert.strictEqual(restoredTimestampFree.projectMetadata['project-a'].note, 'A metadata without saved time')
      assert.strictEqual(restoredTimestampFree.projectMetadata['project-b'].note, 'B metadata without saved time')
    } finally {
      Date.now = originalDateNow
    }

    page = createPage()
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    const writesBeforeHide = writeAttempts.length
    page.onHide()
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesBeforeHide, '页面隐藏后到达的确认回调不能写入')
    page.onShow()
    assert(!page.data.workspaceError, '页面重新显示后应重新读取项目并清除错误状态')

    page = createPage()
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    const writesBeforeFilter = writeAttempts.length
    page.onProjectSearchInput({ detail: { value: 'Other' } })
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesBeforeFilter, '搜索筛选变化后旧确认不能操作已重排列表')
    assert.strictEqual(page._projectDeletionPending, null)

    page = createPage()
    const priorVisibleRows = page.data.recordGroups
    readFailureKey = storageKeys.records
    page.onProjectSwipeStart({ ...rowEvent('record', 'shared-record'), touches: [{ clientX: 100, clientY: 10 }] })
    page.onProjectSwipeMove({ touches: [{ clientX: 10, clientY: 10 }] })
    page.onProjectSwipeEnd()
    const writesBeforeReadError = writeAttempts.length
    page.onProjectSwipeDelete(rowEvent('record', 'shared-record'))
    assert.strictEqual(modalRequests.length, 0, '预检读取失败时不展示具有破坏性的确认')
    assert.strictEqual(writeAttempts.length, writesBeforeReadError, '预检读取失败零写入')
    assert(page.data.workspaceError, '预检读取失败显示错误状态并阻止后续操作')
    assert.strictEqual(page.data.recordGroups, priorVisibleRows, '读取错误保留上次项目视图')
    readFailureKey = ''
    page.retryWorkspace()
    assert.strictEqual(page.data.workspaceError, '')

    page = createPage()
    swipeOpen(page, 'record', 'shared-record')
    modal = tapDelete(page, 'record', 'shared-record')
    readFailureKey = storageKeys.records
    const priorRowsAtConfirm = page.data.recordGroups
    const writesBeforeConfirmReadError = writeAttempts.length
    modal.success({ confirm: true })
    assert.strictEqual(writeAttempts.length, writesBeforeConfirmReadError, '最终确认读取失败零写入')
    assert(page.data.workspaceError, '最终确认读取失败显示重试状态')
    assert.strictEqual(page.data.recordGroups, priorRowsAtConfirm, '最终确认读取错误保留此前视图')
    readFailureKey = ''
    page.retryWorkspace()

    const projectWxml = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
    const projectWxss = fs.readFileSync(path.join(root, 'pages/records/project.wxss'), 'utf8')
    const projectJs = fs.readFileSync(path.join(root, 'pages/records/project.js'), 'utf8')
    assert(projectWxml.includes('data-id="{{record.id}}" bindtap="onProjectItemTap"')
      && !projectWxml.includes('openProjectWiring'),
    '计算记录保留稳定 ID 点击导航，项目详情不再保留布线导航')
    const swipeActions = Array.from(projectWxml.matchAll(/<view\b(?=[^>]*class="interior-swipe-delete")(?=[^>]*aria-role="button")[^>]*>([\s\S]*?)<\/view>/g))
    const swipeLabels = swipeActions.map((action) => action[1].match(/<text class="interior-swipe-label">([^<]+)<\/text>/)?.[1] || null)
    assert.deepStrictEqual(swipeLabels, ['移除'],
      '项目详情仅为计算记录保留显式左滑操作文字')
    assert(!/<button\b[^>]*class="interior-swipe-delete"/.test(projectWxml)
      && swipeActions.length === 1
      && swipeActions[0][0].includes('data-swipe-type="record" data-swipe-id="{{record.id}}" catchtap="onProjectSwipeDelete"')
      && !projectWxml.includes('data-swipe-type="lighting"'),
    '计算记录左滑操作绑定稳定 ID，灯位摘要不暴露逐台左滑操作')
    assert(projectWxml.includes('wx:if="{{record.swipeOpen || (record.swipeDragging && record.swipeOffset < 0)}}"')
      && !projectWxml.includes('item.swipeOpen'),
    '计算记录左滑操作在负向拖动时显示，回滑到零位后隐藏')
    const swipeRule = projectWxss.match(/\.interior-swipe-delete\{([^}]+)\}/)
    const swipeRowRule = projectWxss.match(/\.interior-swipe-row\{([^}]+)\}/)
    const rowRule = projectWxss.match(/\.interior-item\{([^}]+)\}/)
    const contentRule = projectWxss.match(/\.interior-swipe-content\{([^}]+)\}/)
    const labelRule = projectWxss.match(/\.interior-swipe-label\{([^}]+)\}/)
    const actionWidth = Number(swipeRule?.[1].match(/width:(\d+)px/)?.[1])
    const actionMinWidth = Number(swipeRule?.[1].match(/min-width:(\d+)px/)?.[1])
    const actionMaxWidth = Number(swipeRule?.[1].match(/max-width:(\d+)px/)?.[1])
    const swipeOffsetWidth = Number(projectJs.match(/const PROJECT_SWIPE_ACTION_WIDTH = (\d+)/)?.[1])
    const rowMinHeight = Number(rowRule?.[1].match(/min-height:(\d+)px/)?.[1])
    const actionZIndex = Number(swipeRule?.[1].match(/z-index:(\d+)/)?.[1])
    const contentZIndex = Number(contentRule?.[1].match(/z-index:(\d+)/)?.[1])
    assert(actionWidth === 72 && actionMinWidth === 72 && actionMaxWidth === 72 && swipeOffsetWidth === 72
      && swipeRule[1].includes('top:0') && swipeRule[1].includes('right:0')
      && swipeRule[1].includes('bottom:0') && swipeRule[1].includes('min-height:44px')
      && !/(?:^|;)height:\d+px(?:;|$)/.test(swipeRule[1]) && !swipeRule[1].includes('transform:'),
    '左滑操作固定72px宽、上下贴合容器且保留至少44px触点')
    assert(swipeRowRule?.[1].includes('isolation:isolate') && swipeRowRule[1].includes('overflow:hidden')
      && actionZIndex === 0 && contentZIndex === 1 && rowMinHeight >= 44,
    '独立裁切层让完整左滑操作位于可平移卡片下方')
    assert(labelRule?.[1].includes('color:#fff')
      && labelRule[1].includes('font-size:14px') && labelRule[1].includes('line-height:20px')
      && labelRule[1].includes('white-space:nowrap'),
    '左滑操作文字不换行并显示在行内容上方')
  } finally {
    delete require.cache[recordsModulePath]
    if (previousRecordsModule) require.cache[recordsModulePath] = previousRecordsModule
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
}

function runProjectDetailLightingSummaryRegression() {
  const keys = {
    schema: 'audioTool.storageSchemaVersion',
    projects: 'audioTool.projects.v1',
    records: 'audioTool.records.v1',
    favorites: 'audioTool.favorites.v1',
    recovery: 'audioTool.recovery.v1',
  }
  const previousWx = global.wx
  const recordsPath = require.resolve('../utils/records')
  const lightingPath = require.resolve('../pages/common/lighting-workspace')
  const previousRecords = require.cache[recordsPath]
  const previousLighting = require.cache[lightingPath]
  const storage = new Map([
    [keys.schema, 4],
    [keys.projects, []],
    [keys.records, []],
    [keys.favorites, []],
    [keys.recovery, []],
  ])
  const navigated = []
  const clone = (value) => value === undefined ? undefined : JSON.parse(JSON.stringify(value))
  global.wx = {
    getStorageSync: (key) => clone(storage.get(key)),
    setStorageSync: (key, value) => storage.set(key, clone(value)),
    removeStorageSync: (key) => storage.delete(key),
    getStorageInfoSync: () => ({ currentSize: 1, limitSize: 1024 }),
    setNavigationBarTitle() {},
    showToast() {},
    navigateTo: (options) => navigated.push(options.url),
  }

  try {
    delete require.cache[recordsPath]
    delete require.cache[lightingPath]
    const records = require('../utils/records')
    const lighting = require('../pages/common/lighting-workspace')
    const project = records.createProject('项目灯位摘要')
    const initial = lighting.readLightingWorkspace(project.id)
    assert.strictEqual(initial.ok, true, initial.error)
    const { createGroup, buildPreferences } = require('../pages/dmx-address/group-input')
    const group = createGroup(1, {
      fixtureSource: 'library', fixtureModel: 'TL-SE3401', libraryChannelCount: 16,
      channelCount: '16', fixtureCount: '2', targetUniverse: 'A',
    })
    const scheme = lighting.createLightingScheme(buildPreferences({
      groups: [group], startAddressText: '1', allocationMode: 'manual',
    }))
    scheme.groupIds = ['fixture-a-group']
    scheme.fixtureIdsByGroup = { 'fixture-a-group': ['fixture-a-target', 'fixture-a-other'] }
    const calculation = lighting.calculateScheme(scheme)
    assert(calculation.ok && calculation.valid, 'two-fixture project plan passes the real calculator')
    calculation.scheme.layout = {
      stageWidthText: '12',
      stageDepthText: '8',
      apronDirection: 'bottom',
      internalRods: [{ id: 'fixture-a-rod-a', distance: 1 }, { id: 'fixture-a-rod-b', distance: 2 }],
      frontRods: [],
      positionsById: {
        'fixture-a-target': { rodId: 'fixture-a-rod-a', t: 0.25 },
        'fixture-a-other': { rodId: 'fixture-a-rod-b', t: 0.75 },
      },
    }
    const saved = lighting.saveLightingScheme(project.id, calculation.scheme, initial.revision)
    assert.strictEqual(saved.ok, true, saved.error)
    const beforeNavigation = lighting.readLightingWorkspace(project.id)
    const definition = loadPage('pages/records/project.js', {
      '../../utils/performance': { printPerformanceSummary() {}, startMeasurement: () => () => null },
      '../../utils/haptics': { vibrate() {} },
      '../../utils/records': records,
      '../../utils/result-record-context': { openRecordEditor() { return true } },
      '../common/lighting-workspace': lighting,
    })
    const page = instantiate(definition)
    page.onLoad({ id: project.id })
    page.onShow()

    assert.strictEqual(page.data.project.lightingFixtureCount, 2, 'project summary retains both fixtures')
    assert.strictEqual(page.data.project.lightingPlacedCount, 2, 'project summary retains placed fixture count')
    assert.deepStrictEqual(page._visibleLightingFixtures.map((fixture) => fixture.stableId),
      ['fixture-a-target', 'fixture-a-other'], 'fixture IDs remain available for search and location')
    const projectWxml = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
    assert(projectWxml.includes('class="interior-lighting-summary-main"')
      && projectWxml.includes('bindtap="openProjectLighting"')
      && projectWxml.includes('catchtap="openProjectLightingAddress"')
      && !projectWxml.includes('data-swipe-type="lighting"')
      && !projectWxml.includes('wx:for="{{lightingFixtures}}"')
      && !projectWxml.includes('item.stableId'),
    'project detail keeps the lighting summary, layout and addressing actions without fixture rows')

    page.openProjectLighting()
    assert.strictEqual(navigated.at(-1), `/pages/dmx-layout/dmx-layout?lightingContextId=${project.id}`,
      'lighting summary opens the project layout')
    page.onProjectSearchInput({ detail: { value: 'A001' } })
    assert.deepStrictEqual(page._visibleLightingFixtures.map((fixture) => fixture.stableId), ['fixture-a-target'],
      'address search keeps the single matching fixture ID')
    assert.strictEqual(page.data.matchedLightingFixtureCount, 1)
    page.openProjectLighting()
    assert.strictEqual(navigated.at(-1), `/pages/dmx-layout/dmx-layout?lightingContextId=${project.id}&fixtureId=fixture-a-target`,
      'a unique project search match opens at its fixture')
    page.onProjectSearchInput({ detail: { value: 'TL-SE3101' } })
    assert.strictEqual(page.data.matchedLightingFixtureCount, 0, 'an unmatched query stays empty')
    page.onProjectSearchInput({ detail: { value: 'TL-SE3401' } })
    assert.strictEqual(page.data.matchedLightingFixtureCount, 2, 'model search retains both matching fixture IDs')
    page.openProjectLighting()
    assert.strictEqual(navigated.at(-1), `/pages/dmx-layout/dmx-layout?lightingContextId=${project.id}&fixtureQuery=TL-SE3401`,
      'multiple project search matches open with their search query')
    page.openProjectLightingAddress()
    assert.strictEqual(navigated.at(-1), `/pages/dmx-address/dmx-address?lightingProjectId=${project.id}`,
      'project lighting addressing entry remains available')
    assert.deepStrictEqual(lighting.readLightingWorkspace(project.id), beforeNavigation,
      'summary, search and navigation do not mutate the lighting plan')
  } finally {
    delete require.cache[recordsPath]
    delete require.cache[lightingPath]
    if (previousRecords) require.cache[recordsPath] = previousRecords
    if (previousLighting) require.cache[lightingPath] = previousLighting
    if (previousWx === undefined) delete global.wx
    else global.wx = previousWx
  }
}

runProjectDetailSwipeDeletionRegression()
runProjectDetailLightingSummaryRegression()

    console.log('项目详情记录左滑与灯位摘要入口专项通过。')
