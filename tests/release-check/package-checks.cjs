function createPackageChecks(context) {
  const {
    assert,
    fs,
    path,
    vm,
    root,
    themeAliasMap,
    evaluateDraftProtocolPackageGate,
  } = context

  const PACKAGE_BUDGETS = Object.freeze({
    total: 5120 * 1024,
    // Source-only ceiling; the compiled WeChat package still needs a DevTools size check.
    mainTotal: Math.floor(1.45 * 1024 * 1024),
    mainJavaScript: 1558 * 1024,
    subPackageJavaScript: 352 * 1024,
    '.wxss': 576 * 1024,
    '.wxml': 368 * 1024,
    media: 1680 * 1024,
    singleJavaScript: 160 * 1024,
  })

  const EXPECTED_APP_PAGES = Object.freeze([
    'pages/index/index',
    'pages/tools/tools',
    'pages/projects/projects',
    'pages/settings/settings',
    'pages/basis/detail',
    'pages/projects/favorite-detail',
    'pages/projects/recovery',
    'pages/records/report',
    'pages/limiter/limiter',
    'pages/spl/spl',
    'pages/cable/cable',
    'pages/audio-wiring/index',
    'pages/audio-wiring/report-bridge',
    'pages/camera/camera',
    'pages/led-screen/led-screen',
    'pages/gain-structure/gain-structure',
    'pages/dmx-address/dmx-address',
    'pages/dmx-address/channel-guide',
    'pages/dmx-layout/dmx-layout',
    'pages/products/library',
    'pages/products/detail',
    'pages/records/project',
    'pages/project-wiring/index',
    'pages/project-wiring/report-bridge',
    'pages/control-protocol/index',
    'pages/control-protocol/detail',
  ])

  const EXPECTED_TOOL_PRELOAD_PACKAGES = Object.freeze([
    'pages/audio-wiring',
    'pages/project-wiring',
    'pages/dmx-address',
    'pages/camera',
    'pages/led-screen',
    'pages/gain-structure',
  ])

  const EXPECTED_PROJECT_PRELOAD_PACKAGES = Object.freeze([
    'pages/records',
  ])

  const SENSITIVE_WECHAT_APIS = Object.freeze([
    {
      category: '网络请求',
      apis: ['request', 'uploadFile', 'downloadFile', 'connectSocket'],
    },
    {
      category: '登录与用户身份',
      apis: ['login', 'getUserProfile', 'getUserInfo', 'getWeRunData'],
    },
    {
      category: '位置',
      apis: [
        'getLocation',
        'getFuzzyLocation',
        'chooseLocation',
        'openLocation',
        'startLocationUpdate',
        'startLocationUpdateBackground',
        'onLocationChange',
      ],
    },
    {
      category: '麦克风',
      apis: ['getRecorderManager', 'startRecord', 'stopRecord', 'joinVoIPChat'],
    },
    {
      category: '摄像头与采集',
      apis: ['createCameraContext', 'chooseMedia', 'chooseImage', 'scanCode'],
    },
  ])

  function getRegisteredPagePaths(appConfig) {
    const subPackagePages = (appConfig.subPackages || []).flatMap((subPackage) => (
      (subPackage.pages || []).map((pagePath) => `${subPackage.root}/${pagePath}`)
    ))
    return [...(appConfig.pages || []), ...subPackagePages]
  }

  function getPackageGroups(packageFiles, appConfig) {
    const subPackages = appConfig.subPackages || []
    const definitions = [
      { name: '主包', root: '' },
      ...subPackages.map((subPackage) => ({ name: `分包 ${subPackage.root}`, root: subPackage.root })),
    ]
    return definitions.map((definition) => ({
      ...definition,
      files: packageFiles.filter((file) => {
        const relativePath = normalizeRelativePath(file)
        return definition.root
          ? relativePath === definition.root || relativePath.startsWith(`${definition.root}/`)
          : !subPackages.some((subPackage) => (
            relativePath === subPackage.root || relativePath.startsWith(`${subPackage.root}/`)
          ))
      }),
    }))
  }

  function checkPackageDependencies(groups, appConfig) {
    const owners = new Map()
    for (const group of groups) {
      for (const file of group.files) {
        if (file.endsWith('.js')) owners.set(normalizeRelativePath(file), group.root)
      }
    }
    const deps = new Map()
    for (const [file, owner] of owners) {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      const dependencies = []
      for (const [, request] of source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) {
        const resolved = request.startsWith('.')
          ? path.posix.join(path.posix.dirname(file), request)
          : request.replace(/^\//, '')
        const target = resolved.endsWith('.js') ? resolved : `${resolved}.js`
        assert(owners.has(target), `缺少 JS 依赖：${file} -> ${target}`)
        assert(!owners.get(target) || owners.get(target) === owner, `禁止跨包同步引用：${file} -> ${target}`)
        dependencies.push(target)
      }
      deps.set(file, dependencies)
    }
    // 主包文件必须从主包入口静态可达。
    const reachable = new Set(['app.js', ...appConfig.pages.map((page) => `${page}.js`)])
    for (const file of reachable) {
      assert.strictEqual(owners.get(file), '', `主包入口不在主包中：${file}`)
      for (const dependency of deps.get(file)) reachable.add(dependency)
    }
    for (const [file, owner] of owners) {
      if (!owner) assert(reachable.has(file), `主包未使用该 JS：${file}`)
    }
    for (const [tool, reports] of Object.entries({
      limiter: ['limiter-report'],
      spl: ['spl-report', 'spl-chart'],
      cable: ['cable-report', 'cable-chart'],
    })) {
      assert(reachable.has(`pages/${tool}/${tool}.js`), `${tool} 页面必须在主包且静态可达`)
      for (const report of reports) {
        assert(reachable.has(`pages/${tool}/${report}.js`), `${report} 必须从主包入口静态可达`)
      }
    }
    return deps
  }

  function collectJavaScriptFiles(directory, result = []) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === '.git') return
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) collectJavaScriptFiles(fullPath, result)
      else if (entry.name.endsWith('.js')) result.push(fullPath)
    })
    return result
  }

  function collectMediaFiles(directory, result = []) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) collectMediaFiles(fullPath, result)
      else if (/\.(png|jpe?g|gif|bmp|webp|mp3|wav|aac|m4a)$/i.test(entry.name)) result.push(fullPath)
    })
    return result
  }

  function collectFiles(directory, result = []) {
    fs.readdirSync(directory, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === '.git') return
      const fullPath = path.join(directory, entry.name)
      if (entry.isDirectory()) collectFiles(fullPath, result)
      else result.push(fullPath)
    })
    return result
  }

  function normalizeRelativePath(file) {
    return path.relative(root, file).replace(/\\/g, '/')
  }

  function isPackageIgnored(relativePath, ignoreRules) {
    return ignoreRules.some((item) => (
      item.type === 'folder'
        ? relativePath === item.value || relativePath.startsWith(`${item.value}/`)
        : relativePath === item.value
    ))
  }

  function getEffectivePackageFiles(projectConfig) {
    const ignoreRules = projectConfig.packOptions?.ignore || []
    return collectFiles(root).filter((file) => !isPackageIgnored(normalizeRelativePath(file), ignoreRules))
  }

  function formatKiB(bytes) {
    return `${(bytes / 1024).toFixed(1)} KiB`
  }

  function findSensitiveApiCalls(files) {
    const matches = []
    files.filter((file) => path.extname(file).toLowerCase() === '.js').forEach((file) => {
      const source = fs.readFileSync(file, 'utf8')
      SENSITIVE_WECHAT_APIS.forEach(({ category, apis }) => {
        apis.forEach((api) => {
          const pattern = new RegExp(
            `\\bwx\\s*(?:\\?\\.\\s*${api}\\b|\\.\\s*${api}\\b|\\[\\s*['\"]${api}['\"]\\s*\\])\\s*\\(`,
            'g',
          )
          let match
          while ((match = pattern.exec(source))) {
            matches.push({
              api: `wx.${api}`,
              category,
              file: normalizeRelativePath(file),
              line: source.slice(0, match.index).split(/\r?\n/).length,
            })
          }
        })
      })
    })
    return matches
  }

  function checkReleasePackageGates() {
    const projectConfig = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
    const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
    const packageFiles = getEffectivePackageFiles(projectConfig)
    const toolPreloadRule = appConfig.preloadRule?.['pages/tools/tools']
    assert(toolPreloadRule && Array.isArray(toolPreloadRule.packages), '工具页 Wi-Fi 预加载清单缺失')
    const toolPreloadPackages = toolPreloadRule.packages
    assert.strictEqual(toolPreloadRule.network, 'wifi', '工具页预加载网络条件应保持 Wi-Fi')
    assert.deepStrictEqual([...toolPreloadPackages].sort(), [...EXPECTED_TOOL_PRELOAD_PACKAGES].sort(),
      '工具页 Wi-Fi 预加载应覆盖接线、布线、编址、摄像机、LED 和增益架构')
    assert(toolPreloadPackages.every((rootPath) => (appConfig.subPackages || []).some((item) => item.root === rootPath)),
      '工具页预加载目标必须都是有效注册的分包根目录')
    const projectPreloadRule = appConfig.preloadRule?.['pages/projects/projects']
    assert(projectPreloadRule && Array.isArray(projectPreloadRule.packages), '项目页 Wi-Fi 预加载清单缺失')
    assert.strictEqual(projectPreloadRule.network, 'wifi', '项目页预加载网络条件应保持 Wi-Fi')
    assert.deepStrictEqual(projectPreloadRule.packages, EXPECTED_PROJECT_PRELOAD_PACKAGES,
      '项目页仅在 Wi-Fi 预加载项目记录分包')
    assert(projectPreloadRule.packages.every((rootPath) => (appConfig.subPackages || []).some((item) => item.root === rootPath)),
      '项目页预加载目标必须都是有效注册的分包根目录')
    for (const page of ['pages/dmx-address/dmx-address', 'pages/records/project']) {
      assert.deepStrictEqual(appConfig.preloadRule[page], { network: 'wifi', packages: ['pages/dmx-layout'] },
        `${page} 应在 Wi-Fi 下预加载灯位图`)
    }
    assert.strictEqual(appConfig.darkmode, true, 'app.json 未开启系统深色模式')
    assert.strictEqual(appConfig.themeLocation, 'theme.json', 'app.json 未配置主题文件')
    const themeConfig = JSON.parse(fs.readFileSync(path.join(root, 'theme.json'), 'utf8'))
    const tabItems = appConfig.tabBar?.list || []
    assert.strictEqual(tabItems.length, 3, 'app.json 应保留三个当前 tab 页签')
    const tabIconAliases = tabItems.flatMap((item) => [item.iconPath, item.selectedIconPath])
    assert(
      tabIconAliases.every((alias) => typeof alias === 'string' && alias.startsWith('@')),
      '当前 tab 图标必须使用主题别名',
    )
    const tabIconKeys = tabIconAliases.map((alias) => alias.slice(1))
    const themeKeys = ['navBgColor', 'navTextColor', 'bgTextStyle', 'pageBgColor', 'tabBgColor', 'tabTextColor', 'tabSelectedColor', 'tabBorderColor', ...tabIconKeys]
    for (const mode of ['light', 'dark']) {
      assert(themeConfig[mode] && themeKeys.every((key) => themeConfig[mode][key]), `theme.json 缺少 ${mode} 主题键`)
    }
    assert.strictEqual(themeConfig.light.pageBgColor, '#f2f2f7')
    assert.strictEqual(themeConfig.dark.pageBgColor, '#000000')
    assert.strictEqual(themeConfig.light.bgTextStyle, 'dark')
    assert.strictEqual(themeConfig.dark.bgTextStyle, 'light')
    assert.strictEqual(themeConfig.light.navTextColor, 'black')
    assert.strictEqual(themeConfig.dark.navTextColor, 'white')
    assert.strictEqual(themeConfig.light.tabTextColor, '#636366')
    assert.strictEqual(themeConfig.light.tabSelectedColor, '#0066cc')
    assert.strictEqual(themeConfig.dark.tabTextColor, '#aeaeb2')
    assert.strictEqual(themeConfig.dark.tabSelectedColor, '#0a84ff')
    const appWxss = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
    assert(/--theme-accent-text:\s*#005eb8/.test(appWxss) && /--theme-primary-fill:\s*#0066cc/.test(appWxss),
      '浅色主题缺少增强文字色或主按钮填充色')
    const appDarkCss = appWxss.slice(appWxss.indexOf('@media (prefers-color-scheme: dark)'))
    assert(/--theme-accent-text:\s*#8ac8ff/.test(appDarkCss) && /--theme-primary-fill:\s*#0066cc/.test(appDarkCss),
      '深色主题缺少增强文字色或主按钮填充色')
    assert(/--theme-text-secondary:\s*#5f5f64/.test(appWxss) && /--theme-text-tertiary:\s*#6e6e73/.test(appWxss),
      '浅色主题辅助文字色对比度未达标')
    assert(/--theme-success:\s*#1f744c/.test(appWxss), '浅色成功状态色对比度未达标')
    const secondThemePages = [
      'pages/limiter/limiter.wxss', 'pages/spl/spl.wxss', 'pages/cable/cable.wxss',
      'pages/camera/camera.wxss', 'pages/led-screen/led-screen.wxss',
      'pages/gain-structure/gain-structure.wxss', 'pages/products/library.wxss',
      'pages/products/detail.wxss',
      'pages/dmx-address/dmx-address.wxss', 'pages/dmx-address/channel-guide.wxss',
      'pages/control-protocol/index.wxss', 'pages/control-protocol/detail.wxss',
    ]
    secondThemePages.forEach((file) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      const darkStart = Math.min(...[source.indexOf('@media (prefers-color-scheme: dark)'), source.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
      const darkCss = darkStart >= 0 ? source.slice(darkStart) : ''
      const sourceWithoutWhitespace = source.replace(/\s+/g, '')
      const darkCssWithoutWhitespace = darkCss.replace(/\s+/g, '')
      const hasDarkThemeToken = file === 'pages/gain-structure/gain-structure.wxss'
        ? source.includes('var(--theme-control)') && source.includes('var(--theme-success)') && darkCss.includes('var(--tool-card-shadow)')
        : file === 'pages/dmx-address/dmx-address.wxss'
          ? ['--page-bg:var(--theme-page-bg)', '--surface:var(--theme-surface)', '--control:var(--theme-control)', '--line:var(--theme-divider)', '--text:var(--theme-text)', '--muted:var(--theme-text-secondary)', '--subtle:var(--theme-text-tertiary)', '--accent:var(--theme-accent)'].every((declaration) => sourceWithoutWhitespace.includes(declaration)) && darkCssWithoutWhitespace.includes('.page-root{background:var(--theme-page-bg);color:var(--theme-text)}')
        : darkCss.includes('var(--theme-text)') || darkCss.includes('var(--tx)')
      assert(source.startsWith('@import "../../styles/theme-page-shared.wxss"') && (source.match(/@import "\.\.\/\.\.\/styles\/theme-page-shared\.wxss"/g) || []).length === 1 && hasDarkThemeToken,
        `${file} 未接入第二批深色主题规则`)
    })
    const darkRequiredByPage = {
      'pages/limiter/limiter.wxss': ['.field-control', '.output-status-invalid'],
      'pages/spl/spl.wxss': ['.settings-card .speaker-field .equipment-value', '.settings-card .speaker-field .equipment-model'],
      'pages/cable/cable.wxss': ['.mode-tab.mode-tab-active .mode-label', '.cable-spec'],
      'pages/camera/camera.wxss': ['.selector-model.selector-model'],
      'pages/gain-structure/gain-structure.wxss': ['.result-card', '.sheet-panel', '.project-row-selected'],
      'pages/led-screen/led-screen.wxss': [],
      'pages/products/library.wxss': [],
      'pages/products/detail.wxss': [],
      'pages/dmx-address/dmx-address.wxss': ['.address-chip', '.fixture-name'],
      'pages/dmx-address/channel-guide.wxss': ['.product-name.product-name', '.mode.mode-active'],
    }
    const darkCssFromFirstMedia = (source) => {
      const starts = [source.indexOf('@media (prefers-color-scheme: dark)'), source.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0)
      return source.slice(Math.min(...starts)).replace(/\s+/g, '')
    }
    const assertDarkDeclaration = (source, selector, declaration, message) => {
      const darkCss = darkCssFromFirstMedia(source)
      const selectorText = selector.replace(/\s+/g, '')
      const declarationText = declaration.replace(/\s+/g, '')
      let selectorIndex = darkCss.indexOf(selectorText)
      let matched = false
      while (selectorIndex >= 0) {
        const blockStart = darkCss.indexOf('{', selectorIndex)
        const blockEnd = darkCss.indexOf('}', blockStart)
        const body = blockStart >= 0 && blockEnd > blockStart ? darkCss.slice(blockStart + 1, blockEnd) : ''
        const declarationVariants = [declarationText]
        Object.entries(themeAliasMap).forEach(([longName, shortName]) => {
          if (declarationText.includes(longName)) declarationVariants.push(declarationText.replace(longName, shortName))
        })
        if (declarationVariants.some((value) => body.includes(value))) {
          matched = true
          break
        }
        selectorIndex = darkCss.indexOf(selectorText, selectorIndex + selectorText.length)
      }
      assert(matched, message)
    }
    Object.entries(darkRequiredByPage).forEach(([file, selectors]) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      const darkStart = Math.min(...[source.indexOf('@media (prefers-color-scheme: dark)'), source.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
      const darkCss = source.slice(darkStart)
      selectors.forEach((selector) => assert(darkCss.includes(selector), `${file} dark 规则缺少真实选择器 ${selector}`))
    })
    const wxssFiles = []
    const collectWxss = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
      if (entry.name === 'tmp') return
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) collectWxss(full)
      else if (entry.isFile() && entry.name.endsWith('.wxss')) wxssFiles.push(full)
    })
    // Archived verification snapshots are outside the production page source set.
    collectWxss(path.join(root, 'pages'))
    const sharedImportFiles = wxssFiles.filter((file) => fs.readFileSync(file, 'utf8').includes('@import "../../styles/theme-page-shared.wxss"'))
    const expectedSharedThemePages = secondThemePages.concat('pages/audio-wiring/index.wxss', 'pages/project-wiring/index.wxss', 'pages/records/report.wxss')
    assert.strictEqual(sharedImportFiles.length, expectedSharedThemePages.length, '共享主题导入集合必须严格等于第二批页面与布线分包页面')
    assert(expectedSharedThemePages.every((file) => sharedImportFiles.includes(path.join(root, file))), '共享主题导入集合与预期页面不一致')
    const secondThemeRoots = {
      'pages/limiter/limiter.wxss': '.page-root, .page-scroll',
      'pages/spl/spl.wxss': '.page-root, .page-scroll',
      'pages/cable/cable.wxss': '.page-root, .page-scroll',
      'pages/camera/camera.wxss': '.page-root, .page-scroll',
      'pages/led-screen/led-screen.wxss': '.page-root, .page-scroll',
      'pages/gain-structure/gain-structure.wxss': '.page-root',
      'pages/products/library.wxss': '.page-scroll',
      'pages/products/detail.wxss': '.page-scroll',
      'pages/dmx-address/dmx-address.wxss': '.page-root',
      'pages/dmx-address/channel-guide.wxss': '.page',
    }
    Object.entries(secondThemeRoots).forEach(([file, rootSelector]) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      assert(source.replace(/\s+/g, '').includes(rootSelector.replace(/\s+/g, '')), `${file} 缺少真实页面根类覆盖`)
    })
    const recordsTheme = fs.readFileSync(path.join(root, 'pages/records/project.wxss'), 'utf8')
    const recordsWxmlTheme = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
    const projectHomeImport = '@import "../../styles/homepage.wxss"'
    const projectDarkStart = Math.min(...[recordsTheme.indexOf('@media (prefers-color-scheme: dark)'), recordsTheme.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
    const projectDarkCss = recordsTheme.slice(projectDarkStart)
    const appThemeForProject = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
    const appDarkStartForProject = appThemeForProject.indexOf('@media (prefers-color-scheme: dark)')
    const appDarkThemeForProject = appThemeForProject.slice(appDarkStartForProject)
    assert(recordsTheme.startsWith(`${projectHomeImport};`)
      && (recordsTheme.match(/@import "\.\.\/\.\.\/styles\/homepage\.wxss"/g) || []).length === 1
      && /\.interior-root\{[^}]*background:var\(--theme-page-bg\)[^}]*color:var\(--theme-text\)/.test(recordsTheme)
      && projectDarkCss.includes('.interior-root,.interior-scroll,.interior-content{background:#000}')
      && projectDarkCss.includes('background:var(--theme-surface)')
      && projectDarkCss.includes('background:var(--theme-control)')
      && /--theme-page-bg:\s*#000/.test(appDarkThemeForProject)
      && /--theme-surface:\s*#1c1c1e/.test(appDarkThemeForProject)
      && /--theme-control:\s*#2c2c2e/.test(appDarkThemeForProject)
      && /--theme-text:\s*#fff/.test(appDarkThemeForProject),
    '项目内部页需使用首页共享样式与有效的全局深色主题变量')
    assert(/\.interior-filter-row \.home-chip-active\{[^}]*background:var\(--theme-primary-fill\)[^}]*color:#fff/.test(projectDarkCss),
      '项目内部页深色筛选选中项需保持蓝底白字')
    assert(/\.interior-menu-button\{[^}]*width:44px[^}]*max-width:44px[^}]*flex:0 0 44px/.test(recordsTheme)
      && /\.interior-report-button\{[^}]*min-width:44px;[^}]*height:44px;[^}]*min-height:44px;[^}]*flex:0 0 auto/.test(recordsTheme)
      && /\.interior-filter-row \.home-chip\{[^}]*min-height:60px;[^}]*height:auto;[^}]*flex:1 1 0/.test(recordsTheme),
    '项目管理、报告和四项筛选需保留最小触区与等宽布局')
    assert(recordsTheme.includes('.interior-root{height:100vh;background:var(--theme-page-bg);color:var(--theme-text)}')
      && recordsTheme.includes('.interior-item{') && recordsTheme.includes('background:var(--theme-surface)')
      && recordsWxmlTheme.includes('class="interior-project-title"')
      && recordsWxmlTheme.includes('class="interior-report-button" disabled="{{workspaceError}}" bindtap="openProjectReport"')
      && recordsWxmlTheme.includes('project.recordCount')
      && recordsWxmlTheme.includes('project.wiringLineCount')
      && recordsWxmlTheme.includes('project.lightingSummaryError')
      && recordsWxmlTheme.includes('project.lightingFixtureCount')
      && recordsWxmlTheme.includes('class="interior-search-input"')
      && recordsWxmlTheme.includes('class="interior-item'),
    '项目内部页需使用首页共享样式、全局主题变量及当前真实结构')
    assert(!recordsWxmlTheme.includes('interior-add-button') && !recordsWxmlTheme.includes('interior-bottom-bar'),
      '项目详情不再显示添加内容固定底栏')
    const dmxTheme = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxss'), 'utf8')
    const channelGuideTheme = fs.readFileSync(path.join(root, 'pages/dmx-address/channel-guide.wxss'), 'utf8')
    const sharedTheme = fs.readFileSync(path.join(root, 'styles/theme-page-shared.wxss'), 'utf8')
    ;['.fixture-search-sheet', '.floating-card', '.pending-sheet', '.save-project-sheet', '.result-report-preview-sheet']
      .forEach((selector) => assert(dmxTheme.includes(selector), `DMX 页面缺少真实弹层覆盖：${selector}`))
    assert(sharedTheme.includes('.picker-value.picker-value') && sharedTheme.includes('.selector-model.selector-model') && sharedTheme.includes('.metric.metric') &&
      sharedTheme.includes('.selector-search.selector-search') && sharedTheme.includes('.input-shell.input-shell') &&
      sharedTheme.includes('.status-chip.status-chip-good'), '共享主题缺少明确控件与成功态覆盖')
    assert(fs.readFileSync(path.join(root, 'pages/dmx-address/channel-guide.wxss'), 'utf8').includes('.range text:first-child') &&
      recordsWxmlTheme.includes('interior-report-button') && dmxTheme.includes('.fixture-search-box input'),
    '第二批页面内部控件深色覆盖不完整')
    const recordsDarkStart = Math.min(...[recordsTheme.indexOf('@media (prefers-color-scheme: dark)'), recordsTheme.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
    const dmxDarkStart = Math.min(...[dmxTheme.indexOf('@media (prefers-color-scheme: dark)'), dmxTheme.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
    const hasRecordThemeClasses = [...recordsWxmlTheme.matchAll(/<view\b([^>]*)>/g)].some((match) => {
      const classAttribute = /\bclass="([^"]+)"/.exec(match[1])
      const classes = classAttribute ? classAttribute[1].split(/\s+/) : []
      return classes.includes('interior-item') && classes.includes('interior-record-item')
    })
    assert(recordsTheme.slice(recordsDarkStart).includes('.interior-project-title') &&
      recordsTheme.slice(recordsDarkStart).includes('background:var(--theme-control)') &&
      recordsTheme.slice(recordsDarkStart).includes('background:var(--theme-surface)') &&
      hasRecordThemeClasses &&
      dmxTheme.includes('.fixture-search-row-selected{background:var(--control)') &&
      dmxTheme.includes('.fixture-result-model{color:var(--text)') && dmxTheme.includes('.guide-range') && dmxTheme.includes('.guide-range-number') &&
      dmxTheme.slice(dmxDarkStart).includes('.address-chip{background:var(--group-tint)'), '深色主题内部真实结构覆盖不完整')
    assert(sharedTheme.includes('page .field-label.field-label') && sharedTheme.includes('page .input-wrap.input-wrap') && sharedTheme.includes('input::placeholder') && sharedTheme.includes('.selector-panel') && sharedTheme.includes('button[disabled]'),
      '第二批共享主题规则未覆盖输入、占位符、选择器和禁用态')
    const guideDarkStart = Math.min(...[channelGuideTheme.indexOf('@media (prefers-color-scheme: dark)'), channelGuideTheme.indexOf('@media (prefers-color-scheme:dark)')].filter((index) => index >= 0))
    const guideDark = channelGuideTheme.slice(guideDarkStart)
    assert(guideDark.includes('.mode.mode-active') && !/\.product-name\.product-name[^}]*background\s*:\s*var\(--theme-accent-soft\)/.test(guideDark), '通道页非激活文字规则不得携带激活背景')
    assertDarkDeclaration(dmxTheme, '.page-root', 'background:var(--theme-page-bg)', 'DMX 深色页面根背景应继承全局主题背景')
    assertDarkDeclaration(dmxTheme, '.page-root', 'color:var(--theme-text)', 'DMX 深色页面主文字应继承全局主题文字色')
    const dmxBaseCss = dmxTheme.slice(0, dmxDarkStart)
    const dmxBaseRootDeclarations = (/\.page-root\{([^{}]*)\}/.exec(dmxBaseCss)?.[1] || '').replace(/\s+/g, '')
    const dmxBaseDeclarations = (selector) => [...dmxBaseCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter((match) => match[1].split(',').map((value) => value.trim()).includes(selector))
      .map((match) => match[2].replace(/\s+/g, '')).join(';')
    assert(['--page-bg:var(--theme-page-bg)', '--surface:var(--theme-surface)', '--control:var(--theme-control)', '--line:var(--theme-divider)', '--text:var(--theme-text)', '--muted:var(--theme-text-secondary)', '--subtle:var(--theme-text-tertiary)', '--accent:var(--theme-accent)'].every((declaration) => dmxBaseRootDeclarations.includes(declaration)),
    'DMX 页面别名应映射到全局主题 surface/control/text/divider/accent token')
    assert(dmxBaseDeclarations('.guide-range').includes('color:var(--text)') &&
      dmxBaseDeclarations('.guide-range-number').includes('color:var(--theme-accent-text)') &&
      dmxBaseDeclarations('.guide-selected').includes('background:var(--theme-accent-soft)'), '浮卡数值范围、功能和选中通道须继承主题')
    assert(dmxBaseDeclarations('.page-scroll').includes('background:var(--page-bg)'), 'DMX 滚动页面未继承根主题背景')
    assert(dmxBaseDeclarations('.quantity-box input').includes('color:var(--theme-text)'), 'DMX 数量输入缺少主题文字色')
    ;['.fixture-search-sheet', '.floating-card', '.pending-sheet', '.save-project-sheet', '.result-report-preview-sheet']
      .forEach((selector) => assert(dmxBaseDeclarations(selector).includes('background:var(--surface)') &&
        (dmxBaseDeclarations(selector).includes('color:var(--text)') || selector === '.floating-card'),
      `DMX 实际弹层未继承深色表面与文字：${selector}`))
    assert(dmxBaseDeclarations('.fixture-search-box').includes('background:var(--control)') &&
      dmxBaseDeclarations('.fixture-search-box input').includes('color:var(--text)') &&
      dmxBaseDeclarations('.project-name-input').includes('background:var(--control)') &&
      dmxBaseDeclarations('.project-name-input').includes('color:var(--text)'), 'DMX 搜索与项目输入缺少主题继承')
    const splTheme = fs.readFileSync(path.join(root, 'pages/spl/spl.wxss'), 'utf8')
    assertDarkDeclaration(splTheme, '.distance-input-wrap', 'background:var(--theme-control)', 'SPL 距离输入壳缺少深色控件背景')
    assertDarkDeclaration(splTheme, '.settings-card .compact-grid .field-label.field-label', 'color:var(--theme-text-secondary)', 'SPL 紧凑输入标签缺少深色辅助文字色')
    assertDarkDeclaration(splTheme, '.sound-db', 'color:var(--theme-text)', 'SPL 听感参考值缺少深色主文字色')
    assertDarkDeclaration(splTheme, '.sound-scale', 'color:var(--theme-text-secondary)', 'SPL 听感对照缺少深色辅助文字色')
    assertDarkDeclaration(splTheme, '.plot-tick', 'color:var(--theme-text-secondary)', 'SPL 距离刻度缺少深色辅助文字色')
    assertDarkDeclaration(sharedTheme, 'page .warning-text.warning-text', 'color:var(--theme-warning)', '共享警告正文未使用 warning 语义色')
    assert(!recordsTheme.includes('.interior-comparison-grid') && !recordsTheme.includes('.interior-comparison-row'),
      '项目详情不再保留计算记录比较表样式')
    ;['pages/dmx-layout/dmx-layout.wxss']
      .forEach((file) => assert(!fs.readFileSync(path.join(root, file), 'utf8').includes('theme-page-shared'), `${file} 不得导入第二批共享主题`))
    ;['pages/led-screen/led-screen.json', 'pages/gain-structure/gain-structure.json', 'pages/products/library.json',
      'pages/products/detail.json', 'pages/dmx-address/dmx-address.json', 'pages/dmx-address/channel-guide.json',
      'pages/dmx-layout/dmx-layout.json']
      .forEach((file) => {
        const source = fs.readFileSync(path.join(root, file), 'utf8')
        assert(!source.includes('navigationBarBackgroundColor') && !source.includes('navigationBarTextStyle'),
          `${file} 不得写死导航栏颜色`)
      })
    assert.deepStrictEqual(
      Object.fromEntries(['navigationBarTextStyle', 'navigationBarBackgroundColor', 'backgroundColor', 'backgroundTextStyle'].map((key) => [key, appConfig.window[key]])),
      { navigationBarTextStyle: '@navTextColor', navigationBarBackgroundColor: '@navBgColor', backgroundColor: '@pageBgColor', backgroundTextStyle: '@bgTextStyle' },
    )
    assert.deepStrictEqual(
      Object.fromEntries(['color', 'selectedColor', 'backgroundColor', 'borderStyle'].map((key) => [key, appConfig.tabBar[key]])),
      { color: '@tabTextColor', selectedColor: '@tabSelectedColor', backgroundColor: '@tabBgColor', borderStyle: '@tabBorderColor' },
    )
    const packagePaths = new Set(packageFiles.map(normalizeRelativePath))
    for (const mode of ['light', 'dark']) {
      tabIconKeys.forEach((key) => {
        const relativePath = normalizeRelativePath(path.resolve(root, themeConfig[mode][key]))
        assert(packagePaths.has(relativePath), `${mode} 当前 tab 图标未进入有效打包文件：${key} -> ${relativePath}`)
      })
    }
    const layoutFactorySource = fs.readFileSync(path.join(root, 'pages/dmx-layout/page-factory.js'), 'utf8').replace(/\r\n?/g, '\n')
    const layoutRendererSource = fs.readFileSync(path.join(root, 'pages/common/layout-renderer.js'), 'utf8')
    const layoutCanvasSource = `${layoutFactorySource}\n${layoutRendererSource}`
    const layoutOnShowSource = layoutFactorySource.match(/    onShow\(\) \{([\s\S]*?)\n    \},\n\n    handleThemeChange/)?.[1] || ''
    const layoutOnShowThemeBranch = layoutOnShowSource.match(/if \(nextTheme !== this\._theme \|\| Boolean\(this\.data\.darkMode\) !== \(nextTheme === 'dark'\)\) \{([\s\S]*?)\n      \}/)?.[1] || ''
    const layoutThemeChangeSource = layoutFactorySource.match(/    handleThemeChange\(theme\) \{([\s\S]*?)\n    \},\n\n    clearImage/)?.[1] || ''
    const cancelActiveExport = 'if (this.data.isGeneratingImage) this.cancelExportGeneration()'
    assert(layoutCanvasSource.includes('CANVAS_THEMES') && layoutCanvasSource.includes('getCanvasTheme') &&
      layoutFactorySource.includes('wx.onThemeChange') && layoutFactorySource.includes('wx.offThemeChange') &&
      layoutOnShowThemeBranch.includes(cancelActiveExport) &&
      !layoutOnShowThemeBranch.includes('clearImage()') && !layoutOnShowThemeBranch.includes('invalidateExportPreview()') &&
      layoutThemeChangeSource.includes(cancelActiveExport) &&
      !layoutThemeChangeSource.includes('clearImage()') && !layoutThemeChangeSource.includes('invalidateExportPreview()') &&
      layoutThemeChangeSource.includes('this.measureCanvas(') && layoutThemeChangeSource.includes('this.drawLayout()') &&
      layoutRendererSource.includes('theme.background') && layoutRendererSource.includes('theme.stage'),
    '位置图 Canvas 缺少浅深色调色板、保留已生成快照、取消进行中导出或主题重绘机制')
    ;['pages/dmx-layout/dmx-layout.wxss'].forEach((file) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      const layoutDarkCss = source.slice(source.search(/@media\s*\(prefers-color-scheme:\s*dark\)/)).replace(/\s+/g, '')
      assert(/@media\s*\(prefers-color-scheme:\s*dark\)/.test(source) &&
        ['page-bg', 'surface', 'control'].every((token) => new RegExp(`var\\(\\s*--theme-${token}(?:\\s*,[^)]+)?\\s*\\)`).test(source)) &&
        /--theme-page-bg:\s*#000\b/.test(layoutDarkCss) && /--theme-surface:\s*#1c1c1e\b/.test(layoutDarkCss) &&
        /--theme-control:\s*#2c2c2e\b/.test(layoutDarkCss) && /--theme-text:\s*#fff\b/.test(layoutDarkCss) &&
        /\.settings-apply,\.reduction-confirm,\.export-share\{background:#007aff\}/.test(source), `${file} 缺少核心深色层级覆盖`)
    })
    const draftProtocolGate = evaluateDraftProtocolPackageGate(
      packageFiles.map(normalizeRelativePath),
    )
    assert(draftProtocolGate.allowed,
      `拒绝发布：包内仍含未正式收录的控制协议开发样本/照片：${draftProtocolGate.resources.join('、')}。开发样本只能存放在 tests/fixtures 中。`)
    const packageGroups = getPackageGroups(packageFiles, appConfig)
    const mainPackage = packageGroups.find((group) => !group.root)
    const mainPackageBytes = mainPackage.files.reduce((total, file) => total + fs.statSync(file).size, 0)
    checkPackageDependencies(packageGroups, appConfig)
    for (const name of ['camera', 'led-screen', 'dmx-layout', 'gain-structure']) {
      const group = appConfig.subPackages.find((item) => item.root === `pages/${name}`)
      assert.deepStrictEqual(group?.pages, [name], `${name} 必须按原路由拆分，保留旧收藏和跳转路径`)
    }
    for (const name of ['limiter', 'spl', 'cable']) {
      assert(appConfig.pages.includes(`pages/${name}/${name}`), `${name} 必须位于主包`)
      assert(!appConfig.subPackages.some(item => item.root === `pages/${name}`), `${name} 不应拆为分包`)
    }
    const basisSubPackage = (appConfig.subPackages || []).find((subPackage) => subPackage.root === 'pages/basis')
    assert(basisSubPackage?.pages?.includes('detail'), '依据详情页未注册为独立分包')
    assert(!appConfig.pages.includes('pages/basis/detail'), '依据详情页仍位于主包 pages 中')
    const productsSubPackage = (appConfig.subPackages || []).find((subPackage) => subPackage.root === 'pages/products')
    assert.deepStrictEqual(productsSubPackage?.pages, ['library', 'detail'], '产品库和详情应注册为按需独立分包页面')
    assert(!appConfig.pages.includes('pages/products/library') && !appConfig.pages.includes('pages/products/detail')
      && !appConfig.pages.includes('pages/products/coverage/index'), '产品页面或声场覆盖组件仍位于主包 pages 中')
    const splConfig = JSON.parse(fs.readFileSync(path.join(root, 'pages/spl/spl.json'), 'utf8'))
    const coverageConfig = JSON.parse(fs.readFileSync(path.join(root, 'pages/products/coverage/index.json'), 'utf8'))
    assert.equal(splConfig.usingComponents?.['coverage-panel'], '/pages/products/coverage/index', '声场覆盖异步组件路径错误')
    assert.equal(splConfig.componentPlaceholder?.['coverage-panel'], 'view', '声场覆盖缺少异步组件占位')
    assert.equal(coverageConfig.component, true, '声场覆盖必须为组件')
    const recordsSubPackage = (appConfig.subPackages || []).find((subPackage) => subPackage.root === 'pages/records')
    assert.deepStrictEqual(recordsSubPackage?.pages, ['project', 'report'], '项目详情和报告页面应位于 records 按需分包')
    assert(!appConfig.pages.includes('pages/records/project') && !appConfig.pages.includes('pages/records/report'),
      'records 页面仍位于主包 pages 中')
    const mainPackagePaths = new Set(mainPackage.files.map(normalizeRelativePath))
    const productsSubPackagePaths = new Set((packageGroups.find((group) => group.root === 'pages/products')?.files || []).map(normalizeRelativePath))
    ;['pages/products/utils/products.js', 'pages/products/utils/dmx-product-import.js', 'pages/products/data/speaker-specifications.js',
      'pages/products/coverage/scene.js', ...['js', 'json', 'wxml', 'wxss'].map(ext => `pages/products/coverage/index.${ext}`)].forEach((file) => {
      assert(productsSubPackagePaths.has(file), `${file} 未包含在产品分包中`)
      assert(!mainPackagePaths.has(file), `${file} 被计入主包`)
    })
    ;['utils/dmx-address.js', 'utils/camera-fov.js', 'data/app-meta.js', 'data/equipment.js', 'data/cameras.js', 'data/stage-lighting.js'].forEach((file) => {
      assert(mainPackagePaths.has(file), `${file} 共用依赖不在主包中`)
    })
    ;['pages/records/project.js', 'pages/records/report.js', 'pages/records/report-model.js'].forEach((file) => {
      assert(!mainPackagePaths.has(file), `${file} 不应计入主包`)
    })
    assert(mainPackagePaths.has('utils/report-preferences.js'), '收藏详情与报告共用的轻量偏好格式化 helper 必须留在主包')
    const favoriteDetailSource = fs.readFileSync(path.join(root, 'pages/projects/favorite-detail.js'), 'utf8')
    const reportModelSource = fs.readFileSync(path.join(root, 'pages/records/report-model.js'), 'utf8')
    assert(/require\(['"]\.\.\/\.\.\/utils\/report-preferences['"]\)/.test(favoriteDetailSource),
      '收藏详情应从主包 helper 加载偏好格式化逻辑')
    assert(/require\(['"]\.\.\/\.\.\/utils\/report-preferences['"]\)/.test(reportModelSource),
      '报告模型应复用主包偏好格式化逻辑')
    assert(!/require\(['"][^'"]*records\/report-model['"]\)/.test(favoriteDetailSource),
      '主包收藏详情不得静态 require records 分包报告模型')
    assert(!mainPackagePaths.has('data/speaker-specifications.js'), '产品专用音箱补充规格仍计入主包')
    assert(!mainPackagePaths.has('utils/products.js') && !mainPackagePaths.has('utils/dmx-product-import.js'),
      '产品专用 helper 仍位于主包')
    assert(fs.existsSync(path.join(root, 'pages/basis/assets/cable.png')))
    assert(!fs.existsSync(path.join(root, 'assets/basis')), '依据详情图仍位于主包 assets')
    const dmxSubPackage = (appConfig.subPackages || []).find((subPackage) => subPackage.root === 'pages/dmx-address')
    assert(dmxSubPackage?.pages?.includes('dmx-address'), 'DMX 地址页未注册为独立分包')
    assert(dmxSubPackage?.pages?.includes('channel-guide'), 'DMX 通道资料页未注册为独立分包')
    assert(!appConfig.pages.includes('pages/dmx-address/dmx-address'), 'DMX 地址页仍在主包 pages 中')
    assert(fs.existsSync(path.join(root, 'pages/dmx-address/data/stage-lighting-channels.js')))
    assert(fs.existsSync(path.join(root, 'pages/dmx-address/utils/dmx-channel-guide.js')))
    assert(!fs.existsSync(path.join(root, 'data/stage-lighting-channels.js')), '详细灯具通道资料仍位于主包 data')
    assert(!fs.existsSync(path.join(root, 'utils/dmx-channel-guide.js')), 'DMX 通道工具仍位于主包 utils')
    const bytesByExtension = packageFiles.reduce((totals, file) => {
      const extension = path.extname(file).toLowerCase()
      totals[extension] = (totals[extension] || 0) + fs.statSync(file).size
      return totals
    }, {})
    const totalBytes = packageFiles.reduce((total, file) => total + fs.statSync(file).size, 0)
    const javascriptFiles = packageFiles
      .filter((file) => path.extname(file).toLowerCase() === '.js')
      .map((file) => ({ file, bytes: fs.statSync(file).size }))
      .sort((left, right) => right.bytes - left.bytes)
    const largestJavaScript = javascriptFiles[0] || { file: '', bytes: 0 }

    assert(
      totalBytes <= PACKAGE_BUDGETS.total,
      `有效正式包超过 ${formatKiB(PACKAGE_BUDGETS.total)}：${formatKiB(totalBytes)}`,
    )
    assert(
      mainPackageBytes <= PACKAGE_BUDGETS.mainTotal,
      `主包源码资源超过 ${formatKiB(PACKAGE_BUDGETS.mainTotal)}：${formatKiB(mainPackageBytes)}`,
    )
    ;['.wxss', '.wxml'].forEach((extension) => {
      const actual = bytesByExtension[extension] || 0
      assert(
        actual <= PACKAGE_BUDGETS[extension],
        `有效正式包 ${extension.slice(1).toUpperCase()} 超过 ${formatKiB(PACKAGE_BUDGETS[extension])}：${formatKiB(actual)}`,
      )
    })
    assert(
      largestJavaScript.bytes <= PACKAGE_BUDGETS.singleJavaScript,
      `单个 JS 超过 ${formatKiB(PACKAGE_BUDGETS.singleJavaScript)}：${normalizeRelativePath(largestJavaScript.file)} ${formatKiB(largestJavaScript.bytes)}`,
    )
    packageGroups.forEach((group) => {
      const javascriptBytes = group.files
        .filter((file) => path.extname(file).toLowerCase() === '.js')
        .reduce((total, file) => total + fs.statSync(file).size, 0)
      const javascriptBudget = group.root
        ? PACKAGE_BUDGETS.subPackageJavaScript
        : PACKAGE_BUDGETS.mainJavaScript
      assert(
        javascriptBytes <= javascriptBudget,
        `${group.name} JS 超过 ${formatKiB(javascriptBudget)}：${formatKiB(javascriptBytes)}`,
      )
    })

    assert.strictEqual(new Set(appConfig.pages).size, appConfig.pages.length, 'app.json 页面清单存在重复路径')
    const registeredPages = getRegisteredPagePaths(appConfig)
    assert.strictEqual(new Set(registeredPages).size, registeredPages.length, '主包与分包页面清单存在重复路径')
    assert.deepStrictEqual([...registeredPages].sort(), [...EXPECTED_APP_PAGES].sort(), '主包与分包页面清单与发布基线不一致')
    registeredPages.forEach((pagePath) => {
      ;['.js', '.json', '.wxml', '.wxss'].forEach((extension) => {
        const file = path.join(root, `${pagePath}${extension}`)
        assert(fs.existsSync(file), `页面缺少 ${extension} 文件：${pagePath}`)
        if (extension === '.json') JSON.parse(fs.readFileSync(file, 'utf8'))
      })
    })
    const tabPages = (appConfig.tabBar?.list || []).map((item) => item.pagePath)
    assert.strictEqual(new Set(tabPages).size, tabPages.length, 'tabBar 页面存在重复路径')
    tabPages.forEach((pagePath) => assert(registeredPages.includes(pagePath), `tabBar 页面未注册：${pagePath}`))

    const sensitiveCalls = findSensitiveApiCalls(packageFiles)
    assert.strictEqual(
      sensitiveCalls.length,
      0,
      `检测到需人工审核的敏感 API：\n${sensitiveCalls.map((item) => (
        `- ${item.category} ${item.api} @ ${item.file}:${item.line}`
      )).join('\n')}`,
    )

    const javascriptByPackage = packageGroups.map((group) => {
      const bytes = group.files
        .filter((file) => path.extname(file).toLowerCase() === '.js')
        .reduce((total, file) => total + fs.statSync(file).size, 0)
      const budget = group.root
        ? PACKAGE_BUDGETS.subPackageJavaScript
        : PACKAGE_BUDGETS.mainJavaScript
      return `${group.name} JS ${formatKiB(bytes)} / ${formatKiB(budget)}`
    }).join('；')
    console.log(
      `发布包门禁：总计 ${formatKiB(totalBytes)} / ${formatKiB(PACKAGE_BUDGETS.total)}；`
      + `主包源码资源 ${formatKiB(mainPackageBytes)} / ${formatKiB(PACKAGE_BUDGETS.mainTotal)}（非微信编译包实测值）；`
      + `${javascriptByPackage}；`
      + `WXSS ${formatKiB(bytesByExtension['.wxss'] || 0)} / ${formatKiB(PACKAGE_BUDGETS['.wxss'])}；`
      + `WXML ${formatKiB(bytesByExtension['.wxml'] || 0)} / ${formatKiB(PACKAGE_BUDGETS['.wxml'])}；`
      + `最大 JS ${normalizeRelativePath(largestJavaScript.file)} ${formatKiB(largestJavaScript.bytes)} / ${formatKiB(PACKAGE_BUDGETS.singleJavaScript)}。`,
    )
    console.log(`页面清单门禁：${appConfig.pages.length} 个主包页面、${registeredPages.length - appConfig.pages.length} 个分包页面、${tabPages.length} 个 tabBar 页面均完整。`)
    console.log('分包依赖与 Wi-Fi 预加载检查通过，灯位图从编址页和项目详情预加载。')
    console.log('项目页 Wi-Fi 预加载门禁：records 页面分包有效；离开项目页时按需加载。')
    console.log('敏感 API 静态扫描：0 命中；用户触发的剪贴板、相册保存、震动与 Canvas API 保持允许。')
  }

  function checkSyntax() {
    collectJavaScriptFiles(root).forEach((file) => new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }))
  }

  return {
    PACKAGE_BUDGETS,
    EXPECTED_APP_PAGES,
    SENSITIVE_WECHAT_APIS,
    getRegisteredPagePaths,
    getPackageGroups,
    checkPackageDependencies,
    collectJavaScriptFiles,
    collectMediaFiles,
    collectFiles,
    normalizeRelativePath,
    isPackageIgnored,
    getEffectivePackageFiles,
    formatKiB,
    findSensitiveApiCalls,
    checkReleasePackageGates,
    checkSyntax,
  }
}

module.exports = { createPackageChecks }
