function createPageControllerChecks(context) {
  const {
    assert,
    calculateDmxAddressPlan,
    fs,
    path,
    root,
    require,
    expandWxmlIncludes,
    PRODUCT_DATA_DATE,
    RECENT_STORAGE_KEY,
    amplifiers,
    cameras,
    dmxFixtures,
    findByModel,
    formatKiB,
    getCameraMountLabel,
    getProductDetail,
    getRecentProducts,
    recordsApi,
    themeAliasMap,
    assertFinalThemeDeclaration,
    assertThemeCascade,
    assertDarkNoBrightTail,
  } = context

  function checkDmxAddressLazyChannelGuide() {
    const dmxAddressPath = path.join(root, 'pages/dmx-address/dmx-address.js')
    const dmxAddressSource = fs.readFileSync(dmxAddressPath, 'utf8')
    const resultViewSource = fs.readFileSync(path.join(root, 'pages/dmx-address/result-view.js'), 'utf8')
    const channelGuideRequires = [...dmxAddressSource.matchAll(
      /require\(['"]\.\/utils\/dmx-channel-guide['"]\)/g,
    )]
    const channelGuideApiBody = dmxAddressSource.match(
      /function getChannelGuideApi\(\)\s*\{([\s\S]*?)\n\}/,
    )
    assert.strictEqual(channelGuideRequires.length, 1,
      'DMX 地址页的通道资料 require 必须且只能出现一次')
    assert(channelGuideApiBody
      && /channelGuideApi\s*=\s*require\(['"]\.\/utils\/dmx-channel-guide['"]\)/.test(channelGuideApiBody[1]),
    'DMX 地址页的通道资料 require 未位于 getChannelGuideApi 缓存赋值中')
    assert(resultViewSource.includes('new Set(dmxFixtures.map((fixture) => fixture.model))'),
      'DMX 结果视图未使用轻量灯具型号 Set 标记通道入口')

    const Module = require('module')
    const guidePath = require.resolve('../pages/dmx-address/utils/dmx-channel-guide')
    delete require.cache[require.resolve(dmxAddressPath)]
    delete require.cache[guidePath]
    const previousPage = global.Page
    const previousWx = global.wx
    const originalLoad = Module._load
    let definition = null
    let channelProfilesLoaded = 0
    global.Page = (value) => { definition = value }
    global.wx = { vibrateShort: () => {}, showToast: () => {} }
    Module._load = function trackDmxChannelProfiles(request, parent, isMain) {
      if (request === '../data/stage-lighting-channels') channelProfilesLoaded += 1
      return originalLoad.call(this, request, parent, isMain)
    }
    try {
      require(dmxAddressPath)
      assert(definition, 'DMX 地址页未注册页面')
      assert.strictEqual(channelProfilesLoaded, 0, '进入 DMX 地址页时已加载完整通道资料')
      const page = {
        ...definition,
        data: { fixtureChannelGuide: null, fixtureChannelGuideDetail: null },
        setData(value) { Object.assign(this.data, value) },
      }
      page._pageVisible = true
      page.data.floatingGroup = { hasChannelGuide: true, fixtureSource: 'library', fixtureModel: 'TL-SV3103', channelCount: '14' }
      page.openFixtureChannelGuide()
      assert.strictEqual(channelProfilesLoaded, 1, '首次打开通道入口未按需加载完整通道资料')
      assert(page.data.fixtureChannelGuide, '按需加载后未生成通道指南')
      assert.strictEqual(page.data.fixtureChannelGuide.channels.length, 14, '按需生成的通道指南内容异常')
      page.openFixtureChannelGuide()
      assert.strictEqual(channelProfilesLoaded, 1, '重复打开通道入口重复加载完整通道资料')
    } finally {
      Module._load = originalLoad
      delete require.cache[require.resolve(dmxAddressPath)]
      delete require.cache[guidePath]
      if (previousPage === undefined) delete global.Page
      else global.Page = previousPage
      if (previousWx === undefined) delete global.wx
      else global.wx = previousWx
    }
  }

  function checkSharedResultReportPreviewTemplate() {
    const templateRelativePath = 'templates/result-report-preview.wxml'
    const templatePath = path.join(root, templateRelativePath)
    assert(fs.existsSync(templatePath), '共享结果图片 Canvas/预览模板不存在')
    const template = expandWxmlIncludes(templateRelativePath)
    assert(template.includes('canvas-id="resultReportCanvas"')
      && template.includes('bindtap="shareResultReportImage"')
      && template.includes('bindtap="saveResultReportImage"'),
    '共享结果图片模板缺少 Canvas、分享或保存入口')
    ;['camera', 'cable'].forEach((page) => {
      const source = fs.readFileSync(path.join(root, `pages/${page}/${page}.wxml`), 'utf8')
      assert.strictEqual(
        (source.match(/<include\s+src="\.\.\/\.\.\/templates\/result-report-preview\.wxml"\s*\/>/g) || []).length,
        1,
        `${page} 页面未唯一引用共享结果图片模板`,
      )
    })
    const splWxml = expandWxmlIncludes('pages/spl/spl.wxml')
    const splJs = fs.readFileSync(path.join(root, 'pages/spl/spl.js'), 'utf8')
    const splReport = fs.readFileSync(path.join(root, 'pages/spl/spl-report.js'), 'utf8')
    const nativeImagePreviewSource = fs.readFileSync(path.join(root, 'pages/native-image-preview.js'), 'utf8')
    assert.strictEqual(
      (splWxml.match(/<canvas\b[^>]*canvas-id="resultReportCanvas"/g) || []).length,
      1,
      'SPL 页内结果图片预览必须保留唯一 Canvas',
    )
    assert(splWxml.includes('bindtap="openSharePreview"')
      && splWxml.includes('class="share-image-scroll result-scroll" scroll-y enhanced show-scrollbar="{{false}}"')
      && splWxml.includes('class="share-image" src="{{resultReportImagePath}}" mode="aspectFit" style="--report-height:{{resultReportCanvasHeight}}"')
      && splWxml.includes('bindtap="previewResultReportImage"')
      && !splWxml.includes('share-image-frame'),
    'SPL 结果图片预览必须使用按画布比例预留高度的可纵向滚动图片，并保留生成和原图预览入口')
    assert(splWxml.includes('class="share-state share-error"')
      && splWxml.includes('bindtap="retryResultReport"')
      && splWxml.includes('bindtap="closeSharePreview"')
      && splWxml.includes('bindtap="shareResultReportImage"')
      && splWxml.includes('bindtap="saveResultReportImage"'),
    'SPL 页内结果图片预览缺少失败重试、关闭、转发或保存入口')
    assert.strictEqual(
      (splWxml.match(/disabled="\{\{!resultReportImagePath \|\| isGeneratingResultReport \|\| isCheckingResultReportCache \|\| \(isCalculationPending&&!covering\)\}\}"/g) || []).length,
      2,
      'SPL 转发与保存必须保留无缓存、生成中、检查缓存和估算待计算保护，并允许覆盖图生成时分享',
    )
    assert(splJs.includes('generateResultReportImage()')
      && splJs.includes("require('../../utils/report-image-actions')")
      && splJs.includes('accessLocalImage(path, showCached, regenerate)')
      && !splJs.includes('updateShareImageLayout')
      && !splJs.includes('shareImageFrameStyle')
      && !splJs.includes('updateShareImageScrollStyle')
      && splJs.includes("const nativeImagePreview = require('../native-image-preview')")
      && splJs.includes('nativeImagePreview.onShow(this)')
      && splJs.includes('const returningFromImagePreview = nativeImagePreview.onHide(this)')
      && splJs.includes('if (returningFromImagePreview) return')
      && splJs.includes('return nativeImagePreview.preview(this, this.data.resultReportImagePath,')
      && splJs.includes('() => this.closeSharePreview({ silent: true })')
      && !splJs.includes('wx.previewImage(')
      && nativeImagePreviewSource.includes('if (page._nativeImagePreview !== state || state.failed) return')
      && nativeImagePreviewSource.includes('if (state.hidden) {')
      && nativeImagePreviewSource.includes('if (onFailure) onFailure()')
      && splJs.includes('wx.showShareImageMenu({')
      && splJs.includes('saveGeneratedImage(this.data.resultReportImagePath)')
      && splJs.includes("require('../common/report-modules').spl()")
      && require('../pages/common/report-modules').spl() === require('../pages/spl/spl-report')
      && splReport.includes('function drawSplReport(')
      && splReport.includes('function calculateSplReportHeight('),
    'SPL 本地结果图片预览缺少生成、缓存校验、整图布局、原图、转发、保存或本地 renderer')
    const gainWxml = fs.readFileSync(path.join(root, 'pages/gain-structure/gain-structure.wxml'), 'utf8')
    const gainExpandedWxml = expandWxmlIncludes('pages/gain-structure/gain-structure.wxml')
    const gainOverlay = fs.readFileSync(path.join(root, 'pages/gain-structure/gain-overlays.wxml'), 'utf8')
    assert(!gainWxml.includes('../..\/templates\/result-report-preview.wxml')
      && gainWxml.includes('<include src="./gain-overlays.wxml" />')
      && gainOverlay.includes('bindtap="shareResultReportImage"')
      && gainOverlay.includes('bindtap="saveResultReportImage"')
      && gainExpandedWxml.includes('canvas-id="resultReportCanvas"'),
    '增益架构本地结果图片模板缺少 Canvas、发送或保存入口')
    const limiter = expandWxmlIncludes('pages/limiter/limiter.wxml')
    const limiterShareActions = /<view class="share-actions result-footer">([\s\S]*?)<\/view>/.exec(limiter)
    assert(limiter.includes('canvas-id="resultReportCanvas"')
      && limiter.includes('bindtap="openSharePreview"')
      && limiter.includes('bindtap="shareResultReportImage"')
      && limiter.includes('bindtap="saveResultReportImage"'),
    '限制器本地结果图片模板缺少 Canvas、预览或发送/保存入口')
    assert(limiterShareActions
      && (limiterShareActions[1].match(/<button\b/g) || []).length === 2
      && limiterShareActions[1].includes('分享图片')
      && limiterShareActions[1].includes('保存到相册'),
    '限制器图片预览必须只提供发送与保存两个应用内动作')
  }

  function checkPageControllers() {
    const storage = new Map()
    let clipboard = ''
    let navigationTitle = ''
    let navigatedUrl = ''
    let storageWriteCount = 0
    const storageReadCounts = new Map()
    const storageWriteCounts = new Map()
    const vibrationTypes = []
    const ledPreviews = []
    let systemTheme = 'light'
    let themeChangeHandler = null
    let removedThemeChangeHandler = null
    global.wx = {
      getSystemInfoSync: () => ({ theme: systemTheme }),
      onThemeChange: (handler) => { themeChangeHandler = handler },
      offThemeChange: (handler) => { removedThemeChangeHandler = handler },
      getStorageSync: (key) => {
        storageReadCounts.set(key, (storageReadCounts.get(key) || 0) + 1)
        return storage.get(key)
      },
      getStorageInfoSync: () => ({ currentSize: 128, limitSize: 10240 }),
      setStorageSync: (key, value) => {
        storageWriteCount += 1
        storageWriteCounts.set(key, (storageWriteCounts.get(key) || 0) + 1)
        storage.set(key, value)
      },
      removeStorageSync: (key) => storage.delete(key),
      setClipboardData: ({ data }) => { clipboard = data },
      previewImage: (options) => ledPreviews.push(options),
      setNavigationBarTitle: ({ title }) => { navigationTitle = title },
      showModal: ({ success }) => success({ confirm: true, content: '测试会议室' }),
      showToast: () => {},
      vibrateShort: ({ type }) => vibrationTypes.push(type),
      navigateTo: ({ url }) => { navigatedUrl = url },
      navigateBack: () => {},
      reLaunch: () => {},
    }

    const loadPage = (relativePath) => {
      const file = path.join(root, relativePath)
      let definition = null
      global.Page = (value) => { definition = value }
      delete require.cache[require.resolve(file)]
      require(file)
      assert(definition, `${relativePath} 未注册页面`)
      return {
        ...definition,
        data: JSON.parse(JSON.stringify(definition.data)),
        setData(value, callback) {
          Object.entries(value).forEach(([dataPath, item]) => {
            const segments = dataPath.replace(/\[(\d+)\]/g, '.$1').split('.')
            if (segments.length === 1) {
              this.data[dataPath] = item
              return
            }
            let target = this.data
            segments.slice(0, -1).forEach((segment) => { target = target[segment] })
            target[segments[segments.length - 1]] = item
          })
          if (callback) callback()
        },
      }
    }

    const completeRenderedDmxClose = (page, key, action) => {
      const originalSetTimeout = global.setTimeout
      const originalClearTimeout = global.clearTimeout
      const timers = []
      let nextTimerId = 1
      global.setTimeout = (callback, delay, ...args) => {
        const timer = { id: `dmx-close-${nextTimerId++}`, callback, delay, args, cancelled: false }
        timers.push(timer)
        return timer.id
      }
      global.clearTimeout = (timerId) => {
        const timer = timers.find((item) => item.id === timerId)
        if (timer) timer.cancelled = true
      }
      try {
        action()
        const timerId = key === 'floating' ? page._floatingTransitionTimer : page._sheetCloseTimers?.[key]
        const timer = timers.find((item) => item.id === timerId)
        assert(timer && !timer.cancelled, `DMX ${key} close must schedule after its setData callback`)
        assert.strictEqual(timer.delay, key === 'floating' ? 230 : 180, `DMX ${key} exit duration changed`)
        timer.callback(...timer.args)
      } finally {
        global.setTimeout = originalSetTimeout
        global.clearTimeout = originalClearTimeout
      }
    }

    const assertWxmlHandlers = (page, relativePath) => {
      const wxml = expandWxmlIncludes(relativePath)
      const handlers = [...wxml.matchAll(/\b(?:bind|catch)[a-z]+="([^"]+)"/g)]
        .map((match) => match[1])
      handlers.forEach((handler) => {
        assert.strictEqual(typeof page[handler], 'function', `${relativePath} 缺少事件处理：${handler}`)
      })
    }

    storage.set('audioTool.limiter.preferences', {
      amplifierModel: 'TC-2350B',
      speakerModel: 'TS-803C',
      count: 1,
      wiring: 'parallel',
      mode: 'stereo',
      sensitivityVoltage: 1,
      highPassFrequency: 80,
    })
    const limiterPage = loadPage('pages/limiter/limiter.js')
    assertWxmlHandlers(limiterPage, 'pages/limiter/limiter.wxml')
    const limiterSetData = limiterPage.setData
    const writesBeforeLimiterLoad = storageWriteCount
    let limiterInitializationSetDataCount = 0
    limiterPage.setData = function countLimiterInitializationSetData(value, callback) {
      limiterInitializationSetDataCount += 1
      return limiterSetData.call(this, value, callback)
    }
    limiterPage.onLoad()
    limiterPage.setData = limiterSetData
    assert.strictEqual(limiterPage.getRecordLookupPayload().module, 'limiter')
    assert.strictEqual(limiterInitializationSetDataCount, 1, '限幅器初始化仍执行多次视图提交')
    assert.strictEqual(storageWriteCount, writesBeforeLimiterLoad, '限幅器初始化仍把刚读取的偏好重复写回本地')
    assert(!Object.prototype.hasOwnProperty.call(limiterPage.data, 'amplifiers'),
      '限幅器仍把完整功放目录常驻在 Page.data')
    assert(!Object.prototype.hasOwnProperty.call(limiterPage.data, 'speakers'),
      '限幅器仍把完整音箱目录常驻在 Page.data')
    assert.strictEqual(limiterPage.data.selectedAmplifier.model, 'TC-2350B')
    assert.strictEqual(limiterPage.data.selectedSpeaker.model, 'TS-803C')
    const limiterPreferences = storage.get('audioTool.limiter.preferences')
    for (const [speakerModel, ampLimited, samePower, percent] of [
      ['TS-803C', false, false, 50],
      ['KA-2100H', true, false, 50],
      ['KF-D10F', false, true, 100],
    ]) {
      storage.set('audioTool.limiter.preferences', { ...limiterPreferences, speakerModel })
      const diagramPage = loadPage('pages/limiter/limiter.js')
      diagramPage.onLoad()
      const view = diagramPage.data
      assert(view.hasValidResult && view.selectedSpeaker.model === speakerModel)
      assert.deepStrictEqual([view.ampLimited, view.samePower, view.limitPercent],
        [ampLimited, samePower, percent], speakerModel + ' 的功率图限幅点或限制设备不符')
    }
    storage.set('audioTool.limiter.preferences', limiterPreferences)
    const limiterResultText = limiterPage.getResultText()
    assert(limiterResultText.includes('-19.2 dBFS')
      && limiterResultText.includes('0 dBFS = +18.4 dBu')
      && limiterResultText.includes('Attack：8 ms'))
    assert(limiterResultText.includes('结果性质：产品参数计算'))
    assert.strictEqual(limiterPage.getRecordPayload().resultText, limiterResultText,
      '限幅器结果图/可见结果文本之外的记录文本不得分叉')
    const limiterWxml = expandWxmlIncludes('pages/limiter/limiter.wxml')
    assert(limiterWxml.includes('--limit:{{limitPercent}}%')
      && limiterWxml.includes('ampLimited ? result.amplifierRatedPower : result.totalRatedPower')
      && limiterWxml.includes('wx:if="{{!samePower}}" class="power-excess"')
      && limiterWxml.includes('catchtap="toggleResultNotes"'), '限幅图应绑定实际限制设备，等功率时隐藏超额段')
    assert(limiterWxml.includes('0 dBFS = +18.4 dBu'), '限幅器页面未显示当前 DSP 校准值')
    assert(limiterWxml.includes('bindtap="openSharePreview"')
      && limiterWxml.includes('canvas-id="resultReportCanvas"'),
    '限幅器页面缺少结果图片生成入口或离屏 Canvas')
    assert(limiterWxml.includes('bindtap="shareResultReportImage"')
      && limiterWxml.includes('bindtap="saveResultReportImage"'),
    '限幅器结果图片缺少转发或保存入口')
    assert(limiterWxml.includes('bindtap="onCountStep"')
      && limiterWxml.includes('bindtap="onChoiceTap"'),
    '限幅器数量、功放模式和输入灵敏度必须使用直接可选控件')
    assert((limiterWxml.match(/<page-container\b/g) || []).length === 2
      && limiterWxml.includes('show="{{pageContainerSupported && !pageContainerClosingOverlay && (selectorVisible || detailsVisible || shareSheetVisible || projectSheetVisible)}}"')
      && limiterWxml.includes('bind:beforeleave="onPageContainerBeforeLeave"')
      && limiterWxml.includes('bind:afterleave="onPageContainerAfterLeave"')
      && limiterWxml.includes('class="editor-navigation-guard"')
      && limiterWxml.includes('bind:beforeleave="onEditorNavigationBeforeLeave"')
      && limiterWxml.includes('bind:afterleave="onEditorNavigationAfterLeave"')
      && limiterWxml.includes('!pageContainerSupported && (selectorVisible || detailsVisible || shareSheetVisible || projectSheetVisible)'),
    '限幅器必须保留互不包裹的编辑返回守卫、原浮层生命周期和旧基础库遮罩回退')
    let limiterReportExportCount = 0
    let exportedLimiterCanvas = null
    const limiterReportContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'resultReportCanvas')
      return limiterReportContext
    }
    wx.getFileSystemManager = () => ({ access: ({ success }) => success() })
    wx.canvasToTempFilePath = (options) => {
      limiterReportExportCount += 1
      exportedLimiterCanvas = options
      options.success({ tempFilePath: 'temp://limiter-result.png' })
    }
    let limiterShowLoadingCalls = 0
    wx.showLoading = () => { limiterShowLoadingCalls += 1 }
    wx.hideLoading = () => {}
    limiterPage.onShow()
    limiterPage.openSharePreview()
    assert.strictEqual(limiterShowLoadingCalls, 0, '限幅器图片生成不得打开遮挡关闭按钮的全屏加载蒙层')
    assert.strictEqual(limiterPage.data.resultReportImagePath, 'temp://limiter-result.png')
    assert.strictEqual(limiterPage.data.resultReportPreviewVisible, true)
    assert(exportedLimiterCanvas.destWidth <= 1500 && exportedLimiterCanvas.destHeight <= 4096,
      '限幅器结果图导出尺寸超过安全上限')
    limiterPage.closeResultReportPreview()
    limiterPage.openSharePreview()
    assert.strictEqual(limiterReportExportCount, 1, '相同限幅器结果没有复用已生成图片')
    const originalSetTimeoutForLimiterClose = global.setTimeout
    const originalClearTimeoutForLimiterClose = global.clearTimeout
    let limiterCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForLimiterClose(callback, delay, ...args)
      limiterCloseTimer = { callback, args }
      return limiterCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === limiterCloseTimer) {
        limiterCloseTimer = null
        return
      }
      return originalClearTimeoutForLimiterClose(timer)
    }
    limiterPage.closeSharePreview()
    const thresholdOnlyResult = limiterPage.commitInput({ highPassFrequencyIndex: 0 })
    assert.strictEqual(thresholdOnlyResult.valid, true)
    assert.strictEqual(thresholdOnlyResult.timingReady, false)
    assert.strictEqual(limiterPage.data.resultReportImagePath, '', '限幅器参数变化后仍沿用旧结果图片')
    assert(limiterPage.getResultText().includes('-19.2 dBFS'))
    assert(!limiterPage.getResultText().includes('Attack：'))
    assert(!limiterPage.getRecordPayload().summary.includes('Attack'))
    assert.strictEqual(limiterPage.data.pageContainerFallbackClosing, true,
      '限幅器回退遮罩关闭时必须等待退出动画完成')
    assert(limiterCloseTimer, '限幅器回退遮罩关闭未安排退出动画计时器')
    const completedLimiterCloseTimer = limiterCloseTimer
    limiterCloseTimer = null
    completedLimiterCloseTimer.callback(...completedLimiterCloseTimer.args)
    assert.strictEqual(limiterPage.data.pageContainerFallbackClosing, false,
      '限幅器回退遮罩完成退出动画后仍锁定页面操作')
    delete wx.createCanvasContext
    delete wx.getFileSystemManager
    delete wx.canvasToTempFilePath
    delete wx.showLoading
    delete wx.hideLoading
    limiterPage.toggleCurrentFavorite()
    assert.strictEqual(limiterPage.data.currentFavorite, true)
    limiterPage.openEquipmentSelector({ currentTarget: { dataset: { type: 'amplifier' } } })
    assert(limiterPage.data.selectorItems.every((item) => !item.stereoPower && !item.source),
      '限幅器功放选择器仍传入完整产品资料')
    limiterPage.openEquipmentDetail({ currentTarget: { dataset: { model: 'TC-2350B' } } })
    assert.strictEqual(limiterPage.data.pageContainerFallbackClosing, true,
      '限幅器详情导航必须先开始回退选择器的退出动画')
    assert.strictEqual(navigatedUrl, '', '限幅器详情导航不得早于回退选择器退出完成')
    assert(limiterCloseTimer, '限幅器详情导航未等待选择器退出动画计时器')
    const completedLimiterDetailCloseTimer = limiterCloseTimer
    limiterCloseTimer = null
    completedLimiterDetailCloseTimer.callback(...completedLimiterDetailCloseTimer.args)
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=amplifier&model=TC-2350B')
    limiterPage.openEquipmentSelector({ currentTarget: { dataset: { type: 'speaker' } } })
    assert.strictEqual(limiterPage.data.selectorItems.length, 60, '限幅器音箱选择器未按首批 60 条渲染')
    assert(limiterPage.data.selectorTotalCount > limiterPage.data.selectorItems.length)
    limiterPage.appendSelectorItems()
    assert.strictEqual(limiterPage.data.selectorItems.length, 120, '限幅器音箱选择器滚动后未追加第二批')
    global.setTimeout = originalSetTimeoutForLimiterClose
    global.clearTimeout = originalClearTimeoutForLimiterClose

    const splPage = loadPage('pages/spl/spl.js')
    assertWxmlHandlers(splPage, 'pages/spl/spl.wxml')
    const splSetData = splPage.setData
    const writesBeforeSplLoad = storageWriteCount
    let splInitializationSetDataCount = 0
    splPage.setData = function countSplInitializationSetData(value, callback) {
      splInitializationSetDataCount += 1
      return splSetData.call(this, value, callback)
    }
    splPage.onLoad()
    splPage.setData = splSetData
    assert.strictEqual(splPage.getRecordLookupPayload().module, 'spl')
    assert.strictEqual(splInitializationSetDataCount, 1, '声压级页面初始化仍执行多次视图提交')
    assert.strictEqual(storageWriteCount, writesBeforeSplLoad, '声压级页面初始化仍把刚读取的偏好重复写回本地')
    assert(!Object.prototype.hasOwnProperty.call(splPage.data, 'speakers'),
      '声压级页面仍把完整音箱目录常驻在 Page.data')
    assert.strictEqual(splPage.data.selectedSpeaker.model, 'TS-803C')
    splPage.copyResult()
    assert(clipboard.includes('107.7 dB SPL'))
    assert(clipboard.includes('结果性质：自由场理论估算'))
    const splWxml = expandWxmlIncludes('pages/spl/spl.wxml')
    assert(splWxml.includes('bindtap="openSharePreview"')
      && splWxml.includes('canvas-id="resultReportCanvas"'),
    '声压级页面缺少结果图片生成入口或离屏 Canvas')
    assert(splWxml.includes('bindtap="shareResultReportImage"')
      && splWxml.includes('bindtap="saveResultReportImage"')
      && splWxml.includes('bindtap="saveProjectConfiguration"'),
    '声压级结果图片缺少转发或保存入口')
    let splReportExportCount = 0
    let exportedSplCanvas = null
    const splReportContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'createLinearGradient') return () => ({ addColorStop() {} })
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'resultReportCanvas')
      return splReportContext
    }
    wx.canvasToTempFilePath = (options) => {
      splReportExportCount += 1
      exportedSplCanvas = options
      options.success({ tempFilePath: 'temp://spl-result.png' })
    }
    let splCacheAccessPath = ''
    wx.getFileSystemManager = () => ({ access: ({ path, success }) => { splCacheAccessPath = path; success() } })
    wx.showLoading = () => {}
    wx.hideLoading = () => {}
    splPage.onShow()
    const originalSplSetTimeout = global.setTimeout
    const originalSplClearTimeout = global.clearTimeout
    const splTimers = []
    global.setTimeout = (callback, delay) => {
      const timer = { callback, delay, cleared: false }
      splTimers.push(timer)
      return timer
    }
    global.clearTimeout = (timer) => { if (timer) timer.cleared = true }
    assert.strictEqual(splPage.openSharePreview(), true, '声压级分享预览未能打开')
    assert.strictEqual(splPage.data.resultReportImagePath, 'temp://spl-result.png')
    assert.strictEqual(splPage.data.shareSheetVisible, true)
    assert.strictEqual(splPage.data.resultReportPreviewVisible, true)
    assert(exportedSplCanvas.destWidth <= 1500 && exportedSplCanvas.destHeight <= 4096,
      '声压级结果图导出尺寸超过安全上限')
    assert.strictEqual(splPage.openSharePreview(), false, '重复打开声压级分享预览未被阻止')
    assert.strictEqual(splPage.closeSharePreview(), true, '声压级分享预览未能关闭')
    const splCloseTimer = splTimers.find((timer) => timer.delay === 320 && !timer.cleared)
    assert(splCloseTimer, '声压级分享关闭动画没有 320ms 生命周期')
    assert.strictEqual(splPage.openSharePreview(), false, '关闭动画期间声压级分享预览仍可重开')
    splCloseTimer.callback()
    assert.strictEqual(splPage.data.shareSheetVisible, false)
    assert.strictEqual(splPage.openSharePreview(), true, '声压级分享预览关闭后无法重新打开')
    assert.strictEqual(splCacheAccessPath, 'temp://spl-result.png', '声压级重新打开没有校验缓存文件')
    assert.strictEqual(splPage.data.resultReportPreviewVisible, true)
    assert.strictEqual(splReportExportCount, 1, '相同声压级结果没有复用已生成图片')
    assert.strictEqual(splPage.closeSharePreview({ silent: true }), true)
    global.setTimeout = originalSplSetTimeout
    global.clearTimeout = originalSplClearTimeout
    splPage.openSpeakerSelector()
    assert.strictEqual(splPage.data.selectorItems.length, 60, '声压级音箱选择器未按首批 60 条渲染')
    assert(splPage.data.selectorTotalCount > splPage.data.selectorItems.length)
    assert(splPage.data.selectorItems.every((item) => !item.ratedPower && !item.source),
      '声压级选择器仍传入完整音箱产品资料')
    splPage.appendSelectorItems()
    assert.strictEqual(splPage.data.selectorItems.length, 120, '声压级音箱选择器滚动后未追加第二批')
    const originalSetTimeoutForSplDetail = global.setTimeout
    const originalClearTimeoutForSplDetail = global.clearTimeout
    let splDetailCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForSplDetail(callback, delay, ...args)
      splDetailCloseTimer = { callback, args }
      return splDetailCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === splDetailCloseTimer) {
        splDetailCloseTimer = null
        return
      }
      return originalClearTimeoutForSplDetail(timer)
    }
    splPage.openSpeakerDetail({ currentTarget: { dataset: { model: 'TS-803C' } } })
    assert.strictEqual(splPage.data.selectorClosing, true, '声压级详情导航必须等待选择器退出动画')
    assert(splDetailCloseTimer, '声压级详情导航未安排选择器退出动画计时器')
    const completedSplDetailCloseTimer = splDetailCloseTimer
    splDetailCloseTimer = null
    completedSplDetailCloseTimer.callback(...completedSplDetailCloseTimer.args)
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=speaker&model=TS-803C')
    global.setTimeout = originalSetTimeoutForSplDetail
    global.clearTimeout = originalClearTimeoutForSplDetail
    splPage.onDistanceInput({ detail: { value: '5' } })
    assert.strictEqual(splPage.data.result.distanceMeters, 4, '声压级输入尚未结束就进行了完整计算')
    splPage.onDistanceBlur()
    assert.strictEqual(splPage.data.result.distanceMeters, 5, '声压级输入结束后未立即刷新计算')
    assert.strictEqual(splPage.data.resultReportImagePath, '', '声压级参数变化后仍沿用旧结果图片')
    delete wx.createCanvasContext
    delete wx.canvasToTempFilePath
    delete wx.getFileSystemManager
    delete wx.showLoading
    delete wx.hideLoading
    splPage.onDistanceInput({ detail: { value: '4' } })
    splPage.onDistanceBlur()
    const writesBeforeRepeatedSplCalculation = storageWriteCount
    splPage.calculate()
    assert.strictEqual(storageWriteCount, writesBeforeRepeatedSplCalculation, '相同声压级状态仍重复写入偏好')

    const cablePage = loadPage('pages/cable/cable.js')
    assertWxmlHandlers(cablePage, 'pages/cable/cable.wxml')
    const cableSetData = cablePage.setData
    let cableInitializationSetDataCount = 0
    cablePage.setData = function countCableInitializationSetData(value, callback) {
      cableInitializationSetDataCount += 1
      return cableSetData.call(this, value, callback)
    }
    cablePage.onLoad()
    cablePage.setData = cableSetData
    assert.strictEqual(cablePage.getRecordLookupPayload().module, 'cable')
    assert.strictEqual(cableInitializationSetDataCount, 1, '线材页面初始化仍执行多次视图提交')
    cablePage.copyResult()
    assert(clipboard.includes('RVV2×0.5 mm²'))
    assert(clipboard.includes('结果性质：公司标准推荐'))
    const cableWxml = expandWxmlIncludes('pages/cable/cable.wxml')
    assert(cableWxml.includes('bindtap="generateResultReportImage"')
      && cableWxml.includes('canvas-id="resultReportCanvas"'),
    '线材页面缺少结果图片生成入口或离屏 Canvas')
    assert(cableWxml.includes('bindtap="shareResultReportImage"')
      && cableWxml.includes('bindtap="saveResultReportImage"'),
    '线材结果图片缺少转发或保存入口')
    let cableReportExportCount = 0
    let exportedCableCanvas = null
    const cableReportContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'resultReportCanvas')
      return cableReportContext
    }
    wx.canvasToTempFilePath = (options) => {
      cableReportExportCount += 1
      exportedCableCanvas = options
      options.success({ tempFilePath: 'temp://cable-result.png' })
    }
    wx.showLoading = () => {}
    wx.hideLoading = () => {}
    cablePage.generateResultReportImage()
    assert.strictEqual(cablePage.data.resultReportImagePath, 'temp://cable-result.png')
    assert.strictEqual(cablePage.data.resultReportPreviewVisible, true)
    assert(exportedCableCanvas.destWidth <= 1500 && exportedCableCanvas.destHeight <= 4096,
      '线材结果图导出尺寸超过安全上限')
    cablePage.closeResultReportPreview()
    cablePage.generateResultReportImage()
    assert.strictEqual(cableReportExportCount, 1, '相同线材结果没有复用已生成图片')
    cablePage.onInput({
      currentTarget: { dataset: { field: 'constantPowerText' } },
      detail: { value: '120' },
    })
    assert.strictEqual(cablePage.data.result.designPowerW, 150, '线材输入尚未结束就进行了完整计算')
    assert.strictEqual(cablePage.data.canUseResultActions, false, '输入待计算期间应隐藏旧选型和阶梯图')
    cablePage.onInputBlur()
    assert.strictEqual(cablePage.data.result.designPowerW, 180, '线材输入结束后未立即刷新计算')
    assert.strictEqual(cablePage.data.resultReportImagePath, '', '线材参数变化后仍沿用旧结果图片')
    const cableDiagram = loadPage('pages/cable/cable.js')
    const indoor = cableDiagram.commitCalculatedState({
      constantPowerText: '300', constantDistanceText: '420',
    }, { skipPreferenceWrite: true })
    const indoorChart = cableDiagram.data.chart
    assert.deepStrictEqual([indoor.distanceBracket, indoor.powerBracket, indoor.selectedArea, indoor.formulaMinimumArea],
      ['500 m', '450 W', 1.5, 0.95])
    assert.deepStrictEqual([indoorChart.x, indoorChart.y, indoorChart.bracket], [42, 60, 500])
    assert.strictEqual(indoorChart.ticks.find(tick => tick.active).area, indoor.selectedArea)
    assert.strictEqual(indoorChart.steps.find(step => step.limit === indoorChart.bracket).height, indoorChart.y)
    for (const [power, bracket, area] of [['200', 300, 1.6], ['200.01', 600, 2.4]]) {
      const professional = cableDiagram.commitCalculatedState({
        modeIndex: 1, professionalPowerText: power, professionalDistanceText: '100',
      }, { skipPreferenceWrite: true })
      const chart = cableDiagram.data.chart
      assert.deepStrictEqual([chart.bracket, professional.selectedArea], [bracket, area])
      assert.strictEqual(chart.steps.find(step => step.limit === bracket).height, chart.y)
      assert.strictEqual(chart.x, Number(power) * 1.5 / 1500 * 100, '专业音箱横轴必须使用未舍入设计功率')
    }
    for (const [power, distance] of [['1000.02', '100'], ['200', '100.01']]) {
      const review = cableDiagram.commitCalculatedState({
        professionalPowerText: power, professionalDistanceText: distance,
      }, { skipPreferenceWrite: true })
      assert(!review.isWithinStandard && review.warnings.length && !cableDiagram.data.chart,
        '专业音箱超出功率或距离范围后应保留警告且不显示选型图')
    }
    delete wx.createCanvasContext
    delete wx.canvasToTempFilePath
    delete wx.showLoading
    delete wx.hideLoading

    const gainPage = loadPage('pages/gain-structure/gain-structure.js')
    assertWxmlHandlers(gainPage, 'pages/gain-structure/gain-structure.wxml')
    const gainWxml = expandWxmlIncludes('pages/gain-structure/gain-structure.wxml')
    const resultActionsCss = fs.readFileSync(path.join(root, 'styles/result-actions.wxss'), 'utf8').replace(/\s+/g, '')
    const gainWxss = fs.readFileSync(path.join(root, 'pages/gain-structure/gain-structure.wxss'), 'utf8').replace(/\s+/g, '')
    for (const [name, section] of [
      ['cable', 'class="input-pane"'],
      ['camera', 'id="cameraInputPanelCamera"'],
      ['led-screen', 'class="card input-card"'],
      ['spl', 'wx:if="{{notesExpanded}}" id="splNotes"'],
      ['limiter', 'class="input-pane"'],
      ['gain-structure', 'class="input-pane"'],
    ]) {
      const file = 'pages/' + name + '/' + name + '.wxml'
      const source = expandWxmlIncludes(file)
      assert(source.includes(section), file + ' 保留输入区或展开说明')
      assert(!/计算依据|openBasis|tool-basis-|basis-detail-link|\/pages\/basis\//.test(source),
        file + ' 不应提供计算依据跳转入口')
    }
    assert(!gainWxml.includes('basis-detail-link')
      && !gainWxml.includes('/pages/basis/detail?tool=gainStructure')
      && /\.result-pane\{[^}]*display:flex;[^}]*flex-direction:column;/.test(gainWxss)
      && /\.result-card\{[^}]*width:100%;/.test(gainWxss)
      && gainWxml.includes('class="action-rail result-actions ')
      && /\.page-root\.result-actions\{[^}]*position:absolute;/.test(resultActionsCss),
    '增益结构结果区应纵向占满结果面板，操作栏悬浮，结果区不放计算依据入口')
    assert(gainWxml.includes('0 dBFS = +18.4 dBu'), '增益结构页面未显示当前 DSP 校准值')
    assert(!gainWxml.includes('功放输入旋钮'), '增益结构页面仍使用不适用于屏幕或软件控制的旧称呼')
    assert(!gainWxml.includes('bindtap="calculate"')
      && !gainWxml.includes('calculate-button')
      && !gainWxml.includes('重新计算')
      && !gainWxml.includes('再计算'),
    '增益结构有效输入应自动更新，页面不能保留手动计算入口')
    assert(gainWxml.includes('calculationState === \'incomplete\'')
      && gainWxml.includes("nextInput ? '待选' + nextInput.label")
      && gainWxml.includes('data-group="{{nextInput.group}}" catchtap="onGroupTap"')
      && gainWxml.includes("nextInput.group === 'amplifier' ? '功放' : nextInput.group === 'load' ? '负载' : '标定'"),
    '增益结构缺项应显示待选项并跳转对应输入组')
    storage.set('audioTool.gainStructure.preferences', {
      amplifierModel: 'TC-X2200B', stageValue: 1, mode: 'stereo',
      loadImpedance: null, targetPeakDbfs: -6,
    })
    const gainSetData = gainPage.setData
    const writesBeforeGainLoad = storageWriteCount
    let gainInitializationSetDataCount = 0
    gainPage.setData = function countGainInitializationSetData(value, callback) {
      gainInitializationSetDataCount += 1
      return gainSetData.call(this, value, callback)
    }
    gainPage.onLoad()
    gainPage.setData = gainSetData
    gainPage.onShow()
    assert.strictEqual(gainPage.getRecordLookupPayload().module, 'gainStructure')
    assert.strictEqual(gainInitializationSetDataCount, 1, '增益结构初始化仍执行多次视图提交')
    assert.strictEqual(storageWriteCount, writesBeforeGainLoad, '增益结构初始化仍把刚读取的偏好重复写回本地')
    assert.strictEqual(gainPage.data.selectedAmplifier.model, 'TC-X2200B')
    assert.strictEqual(gainPage.data.amplifiers, undefined, '增益架构仍把完整功放库常驻页面数据')
    assert.strictEqual(gainPage.data.selectorItems.length, 0, '增益架构初始化仍把完整搜索列表传入视图层')
    assert.strictEqual(gainPage.data.stageOptions[gainPage.data.stageIndex].value, 1)
    assert.strictEqual(gainPage.data.result.recommendedAttenuationDb, 10.19)
    const gainResult = gainPage.data.result
    assert.deepStrictEqual([gainResult.dspLevelText, gainResult.ampLevelText, gainResult.primaryValue],
      ['+12.40', '+2.21', 10.19], '增益图应显示调整前 DSP 电平、额定输入电平和正确差额')
    assert(gainWxml.includes('{{result.dspLevelText}} dBu') && gainWxml.includes('{{result.ampLevelText}} dBu')
      && gainWxml.includes('gain-{{result.alignmentMode}}') && gainWxml.includes('{{result.primaryValue}} dB'),
    '增益图两端和差额应绑定当前计算结果')
    const originalGainSetData = gainPage.setData
    let unchangedGainSetDataCount = 0
    gainPage.setData = function countUnchangedGainSetData(value, callback) {
      unchangedGainSetDataCount += 1
      return originalGainSetData.call(this, value, callback)
    }
    gainPage.onTargetPeakTap({ currentTarget: { dataset: { index: gainPage.data.targetPeakIndex } } })
    gainPage.setData = originalGainSetData
    assert.strictEqual(unchangedGainSetDataCount, 0, '重复选择当前增益结构选项仍触发视图与存储更新')
    gainPage.copyResult()
    assert(clipboard.includes('系统增益结构助手'))
    assert(clipboard.includes('DSP 标定：0 dBFS = +18.4 dBu'))
    assert(clipboard.includes('系统对齐衰减：10.19 dB'))
    assert(clipboard.includes('DSP 输入表目标：节目峰值约 -6 dBFS'))
    assert(clipboard.includes('DSP 最终输出增益：-10.19 dB'))
    assert(clipboard.includes('功放输入电平控制：0 dB 衰减'))
    assert(clipboard.includes('不要重复衰减'))
    assert(clipboard.includes('相同衰减不代表相同功放功率'))
    assert(clipboard.includes('设置限幅保护'))
    assert(gainWxml.includes('bindtap="openSharePreview"')
      && gainWxml.includes('canvas-id="resultReportCanvas"'),
    '增益架构页面缺少结果图片生成入口或离屏 Canvas')
    assert(gainWxml.includes('bindtap="shareResultReportImage"')
      && gainWxml.includes('bindtap="saveResultReportImage"'),
    '增益架构结果图片缺少转发或保存入口')
    let gainReportExportCount = 0
    let exportedGainCanvas = null
    const gainReportContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'resultReportCanvas')
      return gainReportContext
    }
    wx.canvasToTempFilePath = (options) => {
      gainReportExportCount += 1
      exportedGainCanvas = options
      options.success({ tempFilePath: 'temp://gain-result.png' })
    }
    wx.getFileSystemManager = () => ({ access: ({ success }) => success() })
    wx.showLoading = () => {}
    wx.hideLoading = () => {}
    gainPage.openSharePreview()
    assert.strictEqual(gainPage.data.resultReportImagePath, 'temp://gain-result.png')
    assert.strictEqual(gainPage.data.resultReportPreviewVisible, true)
    assert(exportedGainCanvas.destWidth <= 1500 && exportedGainCanvas.destHeight <= 4096,
      '增益架构结果图导出尺寸超过安全上限')
    gainPage.closeSharePreview()
    gainPage.openSharePreview()
    assert.strictEqual(gainReportExportCount, 1, '相同增益架构结果没有复用已生成图片')
    gainPage.onTargetPeakTap({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(gainPage.data.resultReportImagePath, '', '增益架构参数变化后仍沿用旧结果图片')
    assert.strictEqual(gainPage.data.result.valid, true,
      '增益架构参数变化后应立即导出当前计算结果')
    assert.strictEqual(gainPage.getRecordPayload().preferences.targetPeakDbfs, -3,
      '自动推导后的记录 payload 应使用新的目标峰值')
    gainPage.onTargetPeakTap({ currentTarget: { dataset: { index: 1 } } })
    delete wx.createCanvasContext
    delete wx.canvasToTempFilePath
    delete wx.getFileSystemManager
    delete wx.showLoading
    delete wx.hideLoading
    assert.strictEqual(gainPage.getRecordPayload().module, 'gainStructure',
      '完整输入的自动推导结果应立即生成记录 payload')
    gainPage.calculate()
    const gainPayload = gainPage.getRecordPayload()
    assert.strictEqual(gainPayload.module, 'gainStructure')
    assert.strictEqual(gainPage.data.result.executionMode, 'dsp')
    const writesBeforeRepeatedGainCalculation = storageWriteCount
    gainPage.calculate()
    assert.strictEqual(storageWriteCount, writesBeforeRepeatedGainCalculation, '相同增益结构状态仍重复写入偏好')
    gainPage.openAmplifierDetail({ currentTarget: { dataset: { model: 'TC-X2200B' } } })
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=amplifier&model=TC-X2200B')

    gainPage.openAmplifierSelector()
    assert.strictEqual(gainPage.data.selectorTotalCount, amplifiers.length)
    assert.strictEqual(gainPage.data.selectorItems.length, Math.min(60, amplifiers.length))
    const originalSetTimeoutForGainClose = global.setTimeout
    const originalClearTimeoutForGainClose = global.clearTimeout
    let gainCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForGainClose(callback, delay, ...args)
      gainCloseTimer = { callback, args }
      return gainCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === gainCloseTimer) {
        gainCloseTimer = null
        return
      }
      return originalClearTimeoutForGainClose(timer)
    }
    gainPage.closeAmplifierSelector()
    assert.strictEqual(gainPage.data.pageContainerFallbackClosing, true,
      '增益架构回退遮罩关闭时必须等待退出动画完成')
    assert(gainCloseTimer, '增益架构回退遮罩关闭未安排退出动画计时器')
    const completedGainCloseTimer = gainCloseTimer
    gainCloseTimer = null
    completedGainCloseTimer.callback(...completedGainCloseTimer.args)
    assert.strictEqual(gainPage.data.selectorItems.length, 0)
    assert.strictEqual(gainPage.data.pageContainerFallbackClosing, false,
      '增益架构回退遮罩完成退出动画后仍锁定页面操作')
    global.setTimeout = originalSetTimeoutForGainClose
    global.clearTimeout = originalClearTimeoutForGainClose

    const noDefaultIndex = amplifiers.findIndex((item) => item.model === 'TC-2350B')
    gainPage.selectAmplifier({ currentTarget: { dataset: { index: noDefaultIndex } } })
    assert.strictEqual(gainPage.data.stageIndex, -1)
    assert.strictEqual(gainPage.data.result, null)
    assert.strictEqual(gainPage.data.calculationState, 'incomplete')
    assert.deepStrictEqual(gainPage.data.nextInput, {
      group: 'amplifier', label: gainPage.data.stageTypeLabel, field: 'stage',
    }, '增益结构缺少输入级时应清除旧结果并指向功放输入组')
    assert(gainPage.data.groupTabs.some(({ key }) => key === gainPage.data.nextInput.group),
      '增益结构待选项必须对应可跳转的输入组')
    gainPage.onStageTap({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(gainPage.data.result.valid, true)

    const voltageGainIndex = amplifiers.findIndex((item) => item.model === 'TC-22000')
    gainPage.selectAmplifier({ currentTarget: { dataset: { index: voltageGainIndex } } })
    gainPage.onStageTap({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(gainPage.data.result, null)
    gainPage.onLoadChange({ detail: { value: '1' } })
    assert.strictEqual(gainPage.data.result.valid, true)
    assert.strictEqual(gainPage.data.result.calculationBasis, 'ratedPowerAndVoltageGain')

    const lightingWorkspace = require('../pages/common/lighting-workspace')
    const { createGroup, buildPreferences } = require('../pages/dmx-address/group-input')
    const dmxWorkspaceBeforeLoad = lightingWorkspace.readLightingWorkspace()
    assert.strictEqual(dmxWorkspaceBeforeLoad.ok, true, 'DMX canonical fixture workspace could not be read')
    assert.strictEqual(dmxWorkspaceBeforeLoad.contextId, lightingWorkspace.TEMPORARY_CONTEXT_ID)
    const canonicalFixtureGroup = createGroup(1, {
      fixtureSource: 'library',
      fixtureModel: 'TL-SE3401',
      libraryChannelCount: 16,
      channelCount: '16',
      fixtureCount: '4',
      targetUniverse: 'A',
    })
    assert.strictEqual(canonicalFixtureGroup.fixtureModel, 'TL-SE3401')
    assert.strictEqual(canonicalFixtureGroup.libraryChannelCount, '16')
    const canonicalFixturePreferences = buildPreferences({
      groups: [canonicalFixtureGroup],
      startAddressText: '1',
      allocationMode: 'auto',
    })
    const canonicalFixtureScheme = lightingWorkspace.createLightingScheme(canonicalFixturePreferences)
    assert(canonicalFixtureScheme, 'canonical DMX fixture scheme could not be created')
    const canonicalFixtureSave = lightingWorkspace.saveLightingScheme(
      dmxWorkspaceBeforeLoad.contextId,
      canonicalFixtureScheme,
      dmxWorkspaceBeforeLoad.revision,
    )
    assert.strictEqual(canonicalFixtureSave.ok, true, 'canonical DMX fixture workspace could not be saved')

    const stableCheckFixtureGroups = [
      createGroup(1, {
        fixtureSource: 'library', fixtureModel: 'TL-SE3401', libraryChannelCount: 16,
        channelCount: '16', fixtureCount: '2', targetUniverse: 'A',
      }),
      createGroup(2, {
        fixtureSource: 'library', fixtureModel: 'TL-SE3401', libraryChannelCount: 16,
        channelCount: '16', fixtureCount: '2', targetUniverse: 'B',
      }),
    ]
    const stableCheckFixturePreferences = buildPreferences({
      groups: stableCheckFixtureGroups,
      startAddressText: '1',
      allocationMode: 'manual',
    })
    const stableCheckFixtureScheme = lightingWorkspace.createLightingScheme(stableCheckFixturePreferences)
    assert(stableCheckFixtureScheme, 'stableId address-check fixture scheme could not be created')
    const stableCheckWorkspaceBeforeSeed = lightingWorkspace.readLightingWorkspace(lightingWorkspace.TEMPORARY_CONTEXT_ID)
    assert(stableCheckWorkspaceBeforeSeed.ok, 'stableId address-check fixture workspace could not be read')
    const stableCheckSeed = lightingWorkspace.saveLightingScheme(
      stableCheckWorkspaceBeforeSeed.contextId,
      stableCheckFixtureScheme,
      stableCheckWorkspaceBeforeSeed.revision,
    )
    assert(stableCheckSeed.ok, 'stableId address-check fixture scheme could not be saved')
    const stableCheckPage = loadPage('pages/dmx-address/dmx-address.js')
    stableCheckPage.onLoad()
    stableCheckPage.onShow()
    assert.strictEqual(stableCheckPage.data.result.totalFixtures, 4)
    const stableCheckContextId = stableCheckPage._contextId
    stableCheckPage.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    const stableAChip = stableCheckPage.data.floatingGroup.fixtureChips.find((chip) => chip.addressText === 'A001')
    assert(stableAChip && stableAChip.stableId, 'current address chip did not expose A001 stable identity')
    const stableCheckBeforeA = lightingWorkspace.readLightingWorkspace(stableCheckContextId)
    assert(stableCheckBeforeA.ok, 'A001 check could not read its public workspace')
    assert.deepStrictEqual(Object.keys(stableCheckBeforeA.scheme.checksById), [], 'stableId check fixture must begin unchecked')
    stableCheckPage.toggleFixtureCheck({
      currentTarget: { dataset: { stableId: stableAChip.stableId, globalIndex: stableAChip.globalIndex } },
    })
    const stableCheckAfterA = lightingWorkspace.readLightingWorkspace(stableCheckContextId)
    assert(stableCheckAfterA.scheme.checksById[stableAChip.stableId], 'A001 check was not persisted through the current chip handler')
    stableCheckPage.openFloatingCard({ currentTarget: { dataset: { index: 1 } } })
    const stableBChip = stableCheckPage.data.floatingGroup.fixtureChips.find((chip) => chip.addressText === 'B001')
    assert(stableBChip && stableBChip.stableId, 'current address chip did not expose B001 stable identity')
    stableCheckPage.toggleFixtureCheck({
      currentTarget: { dataset: { stableId: stableBChip.stableId, globalIndex: stableBChip.globalIndex } },
    })
    const stableCheckAfterAAndB = lightingWorkspace.readLightingWorkspace(stableCheckContextId)
    assert.deepStrictEqual(
      Object.keys(stableCheckAfterAAndB.scheme.checksById).sort(),
      [stableAChip.stableId, stableBChip.stableId].sort(),
      'A001 and B001 must both persist as separate address checks',
    )
    stableCheckPage.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    const restoredAChip = stableCheckPage.data.floatingGroup.fixtureChips.find((chip) => chip.addressText === 'A001')
    assert.strictEqual(restoredAChip.checked, true, 'A001 current chip did not restore its checked state')
    stableCheckPage.toggleFixtureCheck({
      currentTarget: { dataset: { stableId: restoredAChip.stableId, globalIndex: restoredAChip.globalIndex } },
    })
    const stableCheckAfterClearA = lightingWorkspace.readLightingWorkspace(stableCheckContextId)
    assert.deepStrictEqual(
      Object.keys(stableCheckAfterClearA.scheme.checksById),
      [stableBChip.stableId],
      'clearing A001 by its current chip must preserve the unrelated B001 check',
    )
    assert.strictEqual(stableCheckPage.data.floatingGroup.fixtureChips.find((chip) => chip.addressText === 'A001').checked, false)
    const canonicalFixtureRestore = lightingWorkspace.saveLightingScheme(
      stableCheckContextId,
      canonicalFixtureScheme,
      stableCheckAfterClearA.revision,
    )
    assert(canonicalFixtureRestore.ok, 'canonical DMX fixture workspace could not be restored after stableId check coverage')
    stableCheckPage.onHide()

    const dmxPage = loadPage('pages/dmx-address/dmx-address.js')
    assertWxmlHandlers(dmxPage, 'pages/dmx-address/dmx-address.wxml')
    const dmxAddressJs = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.js'), 'utf8')
    const dmxWxml = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxml'), 'utf8')
    const dmxWxss = fs.readFileSync(path.join(root, 'pages/dmx-address/dmx-address.wxss'), 'utf8')
    const dmxResultViewJs = fs.readFileSync(path.join(root, 'pages/dmx-address/result-view.js'), 'utf8')
    const dmxLayoutWxml = fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.wxml'), 'utf8')
    const dmxLayoutFactory = fs.readFileSync(path.join(root, 'pages/dmx-layout/page-factory.js'), 'utf8')
    const dmxLayoutExportController = fs.readFileSync(path.join(root, 'pages/dmx-layout/layout-export-controller.js'), 'utf8')
    const dmxLayoutInteractions = fs.readFileSync(path.join(root, 'pages/dmx-layout/layout-interactions.js'), 'utf8')
    const dmxLayoutSettings = fs.readFileSync(path.join(root, 'pages/dmx-layout/layout-settings.js'), 'utf8')
    assert(dmxResultViewJs.includes('CHANNEL_GUIDE_FIXTURE_MODELS')
      && dmxAddressJs.includes('getChannelGuideApi')
      && !dmxAddressJs.includes('hasDmxChannelProfile')
      && !dmxAddressJs.includes('getDmxChannelProfile'),
    'DMX 结果视图未使用轻量 Set 标记通道资料可用性，或仍存在顶层 profile 查询')
    assert(!dmxWxss.includes('fixture-channel-guide-modes')
      && !dmxWxss.includes('fixture-channel-guide-mode {')
      && !dmxWxss.includes('fixture-channel-guide-mode-active'),
    'DMX 通道速查仍残留未使用的模式切换样式')
    assert(dmxWxml.includes('bindtap="openFixtureLayout"')
      && dmxAddressJs.includes('openFixtureLayout()')
      && dmxAddressJs.includes('lightingContextId=${encodeURIComponent(this._contextId)}')
      && dmxLayoutWxml.includes('bindtap="generateLayoutImage"')
      && dmxLayoutWxml.includes('bindtap="previewImage"')
      && dmxLayoutWxml.includes('bindtap="shareImage"')
      && dmxLayoutWxml.includes('bindtap="saveImage"')
      && dmxLayoutFactory.includes("require('./layout-export-controller')")
      && dmxLayoutFactory.includes('createLayoutExportMethods({')
      && dmxLayoutFactory.includes('...layoutExportMethods')
      && dmxLayoutExportController.includes('generateLayoutImage()')
      && dmxLayoutExportController.includes('previewImage()')
      && dmxLayoutExportController.includes('shareImage()')
      && dmxLayoutExportController.includes('saveImage()'),
    'DMX 统一布局图未从地址页连通到生成、预览、转发与保存动作')
    assert(!dmxWxml.includes('class="notice-card"')
      && !dmxWxml.includes('域尾保留地址')
      && !dmxWxss.includes('.notice-card'),
    'DMX 编址结果仍渲染重复的域尾保留地址提示卡')
    assert(!dmxWxml.includes('方案汇总')
      && !dmxWxml.includes('class="result-summary-section"')
      && !dmxWxss.includes('.result-summary-section'),
    'DMX 地址方案仍渲染重复的方案汇总信息')
    assert(/class="fixture-card [^>]*data-index="{{groupIndex}}"[^>]*bindtap="openFloatingCard"/.test(dmxWxml)
      && dmxWxml.includes('wx:for="{{group.rangeLines}}"')
      && dmxWxml.includes('bindtap="editFloatingGroup"')
      && dmxWxml.includes(`class="floating-backdrop {{floatingClosing ? 'floating-backdrop-closing' : ''}}" bindtap="closeFloatingCard"`)
      && dmxWxml.includes('bindchange="onPendingModeChange"')
      && dmxWxml.includes('bindinput="onPendingQuantityInput"')
      && dmxWxml.includes('bindblur="onPendingQuantityBlur"')
      && dmxWxml.includes('wx:for="{{floatingGroup.fixtureChips}}"')
      && dmxWxml.includes('data-stable-id="{{chip.stableId}}"')
      && dmxWxml.includes('bindtap="toggleFixtureCheck"')
      && dmxWxml.includes('bindtouchend="onFloatingTouchEnd"')
      && !dmxWxml.includes('class="group-editor-summary"')
      && !dmxWxml.includes('class="group-editor-overlay"')
      && !dmxWxml.includes('class="group-editor-row'),
    'DMX 灯具组编辑必须符合当前浮卡交互契约')
    assert(dmxWxml.includes('class="context-picker"')
      && dmxWxml.includes('bindchange="onLightingContextChange"')
      && dmxWxml.includes('class="add-group-button')
      && dmxWxml.includes('bindtap="addGroup"')
      && dmxWxml.includes('class="fixture-search-row')
      && dmxWxml.includes('bindtap="selectFixture"')
      && dmxAddressJs.includes("this.resetFixturePicker('search', { fixtureSearchGroupIndex: -1 })")
      && dmxWxml.includes('class="layout-entry" bindtap="openFixtureLayout"'),
    'DMX 现场方案、单型号灯组添加入口或灯位图导航结构不完整')
    assert(/<view\b[^>]*class="page-title"[^>]*>灯具编址<\/view>/.test(dmxWxml)
      && !dmxWxml.includes('class="hero"')
      && !dmxWxml.includes('class="hero-title"')
      && !dmxWxml.includes('class="hero-subtitle"')
      && !dmxWxml.includes('查看地址方案')
      && !dmxWxml.includes('class="plan-workspace-head"')
      && !dmxWxml.includes('class="plan-workspace-title"')
      && !dmxWxml.includes('class="plan-workspace-back"')
      && !dmxWxml.includes('修改配置')
      && !dmxWxml.includes('class="workspace-primary-action"')
      && !dmxWxss.includes('.workspace-primary-action'),
    'DMX 配置页仍保留重复的标题说明或地址方案跳转按钮')
    ;[
      'group-order-note',
      'plan-workspace-note',
      'dmx-solution-actions-note',
      'dmx-layout-entry-note',
      'group-editor-sheet-note',
      'fixture-search-subtitle',
      'result-report-preview-subtitle',
    ].forEach((className) => assert(!dmxWxml.includes(className), `DMX 页面标题仍保留解释小字：${className}`))
    const dmxSetData = dmxPage.setData
    let dmxInitializationSetDataCount = 0
    dmxPage.setData = function countDmxInitializationSetData(value, callback) {
      dmxInitializationSetDataCount += 1
      return dmxSetData.call(this, value, callback)
    }
    dmxPage.onLoad()
    dmxPage.setData = dmxSetData
    assert.strictEqual(dmxPage.getRecordLookupPayload().module, 'dmxAddress')
    assert.strictEqual(dmxInitializationSetDataCount, 1, 'DMX 编址初始化仍执行多次视图提交')
    assert.strictEqual(dmxPage.data.result.totalFixtures, 4)
    assert.strictEqual(dmxPage.data.result.nextText, 'A065')
    assert.deepStrictEqual(dmxPage.data.result.universes.map((universe) => universe.label),
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    assert.strictEqual(dmxPage.data.result.selectedUniverse.label, 'A')
    assert.strictEqual(dmxPage.data.result.selectedUniverse.fixtureCount, 4)
    assert.strictEqual(dmxPage.data.result.selectedUniverse.detailGroups.length, 0)
    assert.strictEqual(dmxPage.data.fixtureSearchTotal, 0)
    assert.deepStrictEqual(dmxPage.data.fixtureSearchResults, [], 'DMX 页面关闭搜索时仍常驻灯具结果')
    dmxPage.onShow()
    dmxPage.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(dmxPage.data.floatingVisible, true, '打开灯具组预览卡后未显示浮卡')
    assert.strictEqual(dmxPage.data.floatingGroup.groupIndex, 0, '浮卡未对应选中的灯具组')
    completeRenderedDmxClose(dmxPage, 'floating', () => {
      dmxPage.closeFloatingCard()
      assert.strictEqual(dmxPage._floatingClosing, true, '点击浮卡背景后未启动关闭生命周期')
    })
    assert.strictEqual(dmxPage.data.floatingVisible, false)
    assert.strictEqual(dmxPage.data.allocationMode, 'auto')
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'A')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'A001')
    dmxPage.switchAllocationMode({ currentTarget: { dataset: { mode: 'manual' } } })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'allocationMode')
    assert.strictEqual(dmxPage.data.pendingChange.valid, true)
    assert.strictEqual(dmxPage.data.allocationMode, 'auto', '确认前不得提交手动编址方式')
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'A', '确认前不得提交目标域变化')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'A001', '确认前地址结果保持不变')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.allocationMode, 'manual')
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'A')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'A001')
    dmxPage.onGroupUniverseChange({
      currentTarget: { dataset: { index: 0 } },
      detail: { value: 1 },
    })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'groupUniverse')
    assert.strictEqual(dmxPage.data.pendingChange.valid, true)
    assert.strictEqual(dmxPage.data.allocationMode, 'manual')
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'A', '确认前目标域仍保持 A')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'A001', '确认前地址仍保持 A001')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'B')
    assert.strictEqual(dmxPage.data.result.fixtures, undefined, 'DMX 页面不应把逐台数组传入视图层')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'B001')
    assert.strictEqual(dmxPage.getPreferences().allocationMode, 'manual')
    assert.strictEqual(dmxPage.getPreferences().groups[0].targetUniverse, 'B')
    dmxPage.switchAllocationMode({ currentTarget: { dataset: { mode: 'auto' } } })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'allocationMode')
    assert.strictEqual(dmxPage.data.pendingChange.valid, true)
    assert.strictEqual(dmxPage.data.allocationMode, 'manual', '确认前仍保持手动编址方式')
    assert.strictEqual(dmxPage.data.groups[0].targetUniverse, 'B')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'B001', '确认前地址仍保持 B001')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.allocationMode, 'auto')
    assert.strictEqual(dmxPage._calculationResult.fixtures[0].addressText, 'A001')
    dmxPage.openFixtureLayout()
    const layoutUrl = new URL(navigatedUrl, 'https://tunebuddy.invalid')
    assert.strictEqual(layoutUrl.pathname, '/pages/dmx-layout/dmx-layout')
    assert.deepStrictEqual(Array.from(layoutUrl.searchParams.entries()), [['lightingContextId', dmxPage._contextId]])

    const appConfig = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
    const registeredAppRoutes = new Set([
      ...appConfig.pages,
      ...(appConfig.subPackages || []).flatMap((pack) => pack.pages.map((page) => `${pack.root}/${page}`)),
    ])
    const dmxLayoutPageConfig = JSON.parse(fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.json'), 'utf8'))
    assert(registeredAppRoutes.has('pages/dmx-layout/dmx-layout')
      && !registeredAppRoutes.has('pages/dmx-layout-landscape/dmx-layout-landscape'),
    '灯位图正式应用路由应保持竖屏页面，横屏兼容文件不得注册')
    assert.strictEqual(dmxLayoutPageConfig.pageOrientation, 'portrait', '正式灯位图路由应固定竖屏')
    assert(!dmxLayoutWxml.includes('openLandscapeLayout') && !dmxLayoutWxml.includes('layout-orientation-button'),
      '正式竖屏灯位图仍暴露已退役横屏入口')
    assert(dmxLayoutWxml.includes('bindtap="openPlacementActions"')
      && dmxLayoutFactory.includes("require('./layout-interactions')")
      && dmxLayoutFactory.includes('createLayoutPlacementMethods(layoutInteractionDependencies)')
      && dmxLayoutFactory.includes('...layoutPlacementMethods')
      && dmxLayoutInteractions.includes('openPlacementActions()')
      && dmxLayoutInteractions.includes('wx.showActionSheet({')
      && dmxLayoutInteractions.includes("title: '清空当前灯杆'")
      && dmxLayoutInteractions.includes("title: '清空全图'")
      && dmxLayoutInteractions.includes('clearSelectedRodLayout()')
      && dmxLayoutInteractions.includes('this.clearLayoutPositions(targetRodId)')
      && dmxLayoutInteractions.includes("this.clearLayoutPositions('')")
      && dmxLayoutInteractions.includes('String(position.rodId) === targetRodId'),
    '灯位图须通过整理菜单区分当前杆清空和全图清空，并将单杆操作限制在目标杆')
    const dmxWritesBeforeRepeatedCalculation = storageWriteCount
    let unchangedDmxSetDataCount = 0
    dmxPage.setData = function countUnchangedDmxSetData(value, callback) {
      unchangedDmxSetDataCount += 1
      return dmxSetData.call(this, value, callback)
    }
    dmxPage.commitCalculation()
    dmxPage.setData = dmxSetData
    assert.strictEqual(unchangedDmxSetDataCount, 0, '相同 DMX 输入仍重复提交视图')
    assert.strictEqual(storageWriteCount, dmxWritesBeforeRepeatedCalculation, '相同 DMX 输入仍重复写入偏好')
    assert.strictEqual(dmxPage.data.activeWorkspace, 'config', 'DMX 页面默认应先显示编址配置工作区')
    dmxPage.switchWorkspace({ currentTarget: { dataset: { workspace: 'plan' } } })
    assert.strictEqual(dmxPage.data.activeWorkspace, 'plan', 'DMX 工作区切换未进入地址方案')
    dmxPage.switchWorkspace({ currentTarget: { dataset: { workspace: 'config' } } })
    assert.strictEqual(dmxPage.data.activeWorkspace, 'config', '地址方案返回配置入口失效')
    const dmxOriginalGroups = JSON.parse(JSON.stringify(dmxPage.data.groups))
    const validDmxFixtureModels = dmxFixtures
      .filter((fixture) => fixture && fixture.model && Array.isArray(fixture.channelModes) && fixture.channelModes.length)
    const existingFixtureModel = validDmxFixtureModels[0]?.model
    assert(existingFixtureModel, '单型号编址回归缺少可用灯具型号')
    dmxPage.openFixtureSearch({ currentTarget: { dataset: { index: 0 } } })
    completeRenderedDmxClose(dmxPage, 'fixturePicker', () => {
      dmxPage.selectFixture({ currentTarget: { dataset: { model: existingFixtureModel } } })
    })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'edit', '更换现有型号应先进入待确认状态')
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, dmxOriginalGroups[0].fixtureModel,
      '确认前不应覆盖现有灯组型号')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, existingFixtureModel, '灯具目录选择未更新现有组型号')

    const dmxGroupsBeforeSingleModelAdd = JSON.parse(JSON.stringify(dmxPage.data.groups))
    dmxPage.onBaseInput({ currentTarget: { dataset: { key: 'startAddressText' } }, detail: { value: '513' } })
    dmxPage.onFieldBlur({ currentTarget: { dataset: { key: 'startAddressText' } } })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'startAddress', '无效起始地址应进入确认预览')
    assert.strictEqual(dmxPage.data.pendingChange.valid, false, '无效起始地址未被阻止')
    assert(dmxPage.data.pendingChange.error, '无效起始地址未保留错误原因')
    dmxPage.confirmPendingChange()
    assert.deepStrictEqual(dmxPage.data.groups, dmxGroupsBeforeSingleModelAdd,
      '无效起始地址确认不得修改灯具组')
    dmxPage.cancelPendingChange()

    dmxPage.addGroup()
    assert.strictEqual(dmxPage.data.fixtureSearchOpen, true, '添加灯组未打开单型号灯具目录')
    assert.strictEqual(dmxPage.data.fixtureBatchOpen, false, '添加灯组仍打开多型号选择面板')
    completeRenderedDmxClose(dmxPage, 'fixturePicker', () => {
      dmxPage.selectFixture({ currentTarget: { dataset: { model: existingFixtureModel } } })
    })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'add', '选择一个型号后未进入新增灯组确认')
    assert.strictEqual(dmxPage.data.pendingChange.fixtureModel, existingFixtureModel)
    dmxPage.onPendingQuantityInput({ detail: { value: '2' } })
    dmxPage.onPendingQuantityBlur()
    assert.strictEqual(dmxPage.data.pendingChange.valid, true, '合法的同型号数量未通过验证')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.fixtureBatchOpen, false, '确认新增后多型号面板仍打开')
    assert.strictEqual(dmxPage.data.groups.length, dmxGroupsBeforeSingleModelAdd.length + 1,
      '单型号确认未创建新灯组')
    const addedSameModelGroup = dmxPage.data.groups.at(-1)
    assert.strictEqual(addedSameModelGroup.fixtureModel, existingFixtureModel,
      '新增灯组型号与本次选择不一致')
    assert.strictEqual(Number(addedSameModelGroup.fixtureCount), 2,
      '单型号流程未保留多台同型号数量')

    const legacyCustomGroupFixture = {
      name: '染色灯',
      customName: '染色灯',
      fixtureSource: 'custom',
      fixtureModel: '',
      fixtureName: '',
      channelModes: [],
      channelCount: '8',
      customChannelCount: '8',
      fixtureCount: '6',
      targetUniverse: 'A',
    }
    dmxPage.commitCalculation({
      groups: [...dmxOriginalGroups, legacyCustomGroupFixture],
      startAddressText: '1',
      allocationMode: 'auto',
    })
    const restoredLegacyCustomGroup = dmxPage.data.groups.at(-1)
    assert.strictEqual(restoredLegacyCustomGroup.fixtureSource, 'custom',
      '显式旧自定义灯具 fixture 未按历史数据恢复')
    assert.strictEqual(restoredLegacyCustomGroup.name, '染色灯')
    assert.strictEqual(dmxPage.data.result.totalFixtures, 10)
    assert.strictEqual(dmxPage.data.result.nextText, 'A113')
    const dmxResultText = dmxPage.getResultText()
    assert(dmxResultText.includes('灯具地址码计算'))
    assert(dmxResultText.includes('编址方式：连续自动'), 'DMX 完整结果格式缺少编址方式')
    assert(dmxResultText.includes('染色灯 · 6 台 · 8 CH/台'))
    assert(dmxPage.getRecordPayload().resultText.includes('染色灯 · 6 台 · 8 CH/台'),
      'DMX 项目历史须继续保留完整文字结果')
    assert(!dmxWxml.includes('bindtap="copyResult"') && !dmxWxml.includes('class="copy-result-button"'),
      'DMX 页面不应提供用户侧全文复制入口')
    assert.strictEqual(dmxPage.getRecordPayload().module, 'dmxAddress')
    const dmxReportRecord = dmxPage.buildResultReportRecord()
    assert.strictEqual(dmxReportRecord.resultText.split('\n').length, 2)
    assert(!dmxReportRecord.resultText.includes('#1'), 'DMX 方案长图仍塞入逐台地址明细')
    assert(dmxReportRecord.resultText.includes('染色灯'), 'DMX 方案长图缺少灯具组范围')
    const autoCrossDomainPlan = calculateDmxAddressPlan({
      startAddress: 500,
      groups: [{ name: '跨域组', channelCount: 16, fixtureCount: 2 }],
    })
    const autoCrossDomainReport = dmxPage.buildResultReportRecord({ ...autoCrossDomainPlan, valid: true })
    assert(!autoCrossDomainReport.resultText.includes('· A域'), '连续自动跨域报告不应误标单一域')
    const manualReport = dmxPage.buildResultReportRecord({
      ...calculateDmxAddressPlan({
        startAddress: 1,
        allocationMode: 'manual',
        groups: [{ name: 'B组', channelCount: 16, fixtureCount: 2, targetUniverse: 'B' }],
      }),
      valid: true,
    })
    assert(manualReport.resultText.includes('· B域'), '按组分域报告缺少目标域')
    assert.strictEqual(typeof dmxPage.generateResultReportImage, 'undefined',
      'DMX 地址页不应再暴露已退役的旧画布生成入口')
    dmxPage.onOpenCombinedExport()
    const dmxExportUrl = new URL(navigatedUrl, 'https://tunebuddy.invalid')
    assert.strictEqual(dmxExportUrl.pathname, '/pages/dmx-layout/dmx-layout')
    assert.strictEqual(dmxExportUrl.searchParams.get('lightingContextId'), dmxPage._contextId)
    assert.strictEqual(dmxExportUrl.searchParams.get('openExport'), '1', 'DMX 导出须经布局页打开')
    dmxPage.openFixtureSearch({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(dmxPage.data.fixtureSearchOpen, true)
    assert.strictEqual(dmxPage.data.fixtureSearchTotal, 121)
    assert.deepStrictEqual(
      dmxPage.data.fixtureSearchCategories.map((item) => [item.label, item.count]),
      [
        ['全部', 121],
        ['摇头灯', 36],
        ['PAR/染色', 21],
        ['柔光灯', 11],
        ['成像/聚光', 22],
        ['效果灯', 21],
        ['舞台特效', 10],
      ],
      '灯具搜索分类或分类数量异常',
    )
    dmxPage.selectFixtureCategory({ currentTarget: { dataset: { category: '舞台特效' } } })
    assert.strictEqual(dmxPage.data.fixtureSearchCategory, '舞台特效')
    assert.strictEqual(dmxPage.data.fixtureSearchTotal, 10)
    assert(dmxPage.data.fixtureSearchResults.every((item) => item.category === '舞台特效'))
    assert.strictEqual(vibrationTypes.at(-1), 'light')
    dmxPage.selectFixtureCategory({ currentTarget: { dataset: { category: '全部' } } })
    dmxPage.onFixtureSearchInput({ detail: { value: 'SV3103' } })
    assert.notDeepStrictEqual(dmxPage.data.fixtureSearchResults.map((item) => item.model), ['TL-SV3103'],
      '灯具搜索输入仍在每个字符后立即刷新完整结果列表')
    dmxPage.flushFixtureSearch()
    assert.deepStrictEqual(dmxPage.data.fixtureSearchResults.map((item) => item.model), ['TL-SV3103'])
    assert.strictEqual(dmxPage.data.fixtureSearchTotal, 1)
    const searchedFixtureGroupsBeforeEdit = JSON.parse(JSON.stringify(dmxPage.data.groups))
    const storageWritesBeforeSearchedFixtureEdit = storageWriteCount
    completeRenderedDmxClose(dmxPage, 'fixturePicker', () => {
      dmxPage.selectFixture({ currentTarget: { dataset: { model: 'TL-SV3103' } } })
    })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'edit', '更换灯具型号应先进入确认预览')
    assert.strictEqual(dmxPage.data.pendingChange.fixtureModel, 'TL-SV3103', '型号预览与搜索选择不一致')
    assert.strictEqual(dmxPage.data.pendingChange.valid, true, '合法型号更换预览未通过验证')
    assert.deepStrictEqual(dmxPage.data.groups, searchedFixtureGroupsBeforeEdit, '确认前已覆盖原灯组')
    assert.strictEqual(storageWriteCount, storageWritesBeforeSearchedFixtureEdit, '型号更换预览阶段不得写入偏好')
    dmxPage.resultReportSignature = dmxPage.getResultReportSignature()
    dmxPage.setData({ resultReportImagePath: 'temp://previous-dmx.png' })
    assert(dmxPage.data.resultReportImagePath && dmxPage.resultReportSignature)
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, 'TL-SV3103')
    assert.strictEqual(dmxPage.data.groups[0].fixtureSource, 'library')
    assert.strictEqual(dmxPage.data.groups[0].channelCount, '14')
    assert.strictEqual(dmxPage.getPreferences().groups[0].fixtureModel, 'TL-SV3103')
    assert.strictEqual(dmxPage.data.resultReportImagePath, '', 'DMX 灯具参数变化后仍沿用旧方案图片')
    assert.strictEqual(dmxPage.data.fixtureSearchTotal, 0)
    assert.deepStrictEqual(dmxPage.data.fixtureSearchResults, [], '选择灯具后仍保留搜索结果')
    assert.strictEqual(vibrationTypes.at(-1), 'light')
    dmxPage.openFloatingCard({ currentTarget: { dataset: { index: 0 } } })
    dmxPage.openFixtureChannelGuide()
    assert(dmxPage.data.fixtureChannelGuide, '灯具信息未打开当前灯组的通道表')
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail, null, '打开通道速查时未清理旧详情')
    assert(dmxPage.data.fixtureChannelGuide.channels.every(
      (channel) => !Object.prototype.hasOwnProperty.call(channel, 'expanded'),
    ), '通道速查卡片仍保留旧 expanded 状态')
    const firstGuideRangeIndex = dmxPage._guideChannels.findIndex(
      (channel) => channel.ranges.length,
    )
    const secondGuideRangeIndex = dmxPage._guideChannels.findIndex(
      (channel, index) => index > firstGuideRangeIndex && channel.ranges.length,
    )
    assert(firstGuideRangeIndex >= 0 && secondGuideRangeIndex >= 0, '通道速查缺少可查看数值段的通道')
    const firstGuideChannel = dmxPage.data.fixtureChannelGuide.channels[firstGuideRangeIndex]
    dmxPage.selectFixtureChannelGuideDetail({
      currentTarget: { dataset: { channelIndex: firstGuideRangeIndex } },
    })
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail.channel, firstGuideChannel.channel)
    assert(!('actualAddress' in dmxPage.data.fixtureChannelGuideDetail))
    assert(dmxPage.data.fixtureChannelGuide.channels.every(channel => !('actualAddress' in channel)))
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail.name, firstGuideChannel.name)
    assert.deepStrictEqual(dmxPage.data.fixtureChannelGuideDetail.ranges, dmxPage._guideChannels[firstGuideRangeIndex].ranges)
    dmxPage.selectFixtureChannelGuideDetail({
      currentTarget: { dataset: { channelIndex: secondGuideRangeIndex } },
    })
    assert.notStrictEqual(
      dmxPage.data.fixtureChannelGuideDetail.channel,
      firstGuideChannel.channel,
      '通道详情未支持切换到另一通道',
    )
    dmxPage.closeFixtureChannelGuideDetail()
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetailExpanded, false, '通道详情关闭入口未开始折叠')
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail.channel, dmxPage.data.fixtureChannelGuide.channels[secondGuideRangeIndex].channel,
      '折叠动画期间通道详情内容应继续保留')
    dmxPage.selectFixtureChannelGuideDetail({
      currentTarget: { dataset: { channelIndex: firstGuideRangeIndex } },
    })
    dmxPage.openFixtureChannelGuide()
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail, null, '重新打开通道速查后仍残留详情')
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetailExpanded, false, '重新打开通道速查后详情仍处于展开态')
    dmxPage.closeFixtureChannelGuide()
    assert.strictEqual(dmxPage.data.fixtureChannelGuide, null)
    assert.strictEqual(dmxPage.data.fixtureChannelGuideDetail, null, '关闭通道速查后未清理详情')
    let unchangedModeSetDataCount = 0
    dmxPage.setData = function countUnchangedModeSetData(value, callback) {
      unchangedModeSetDataCount += 1
      return dmxSetData.call(this, value, callback)
    }
    dmxPage.onChannelModeChange({
      currentTarget: { dataset: { index: 0 } },
      detail: { value: 0 },
    })
    dmxPage.setData = dmxSetData
    assert.strictEqual(unchangedModeSetDataCount, 0, '重复选择当前 DMX 通道模式仍触发视图更新')
    const vibrationsBeforeModeChange = vibrationTypes.length
    dmxPage.onChannelModeChange({
      currentTarget: { dataset: { index: 0 } },
      detail: { value: 1 },
    })
    assert.strictEqual(dmxPage.data.groups[0].channelCount, '16')
    assert.strictEqual(dmxPage.data.groups[0].libraryChannelCount, '16')
    assert.strictEqual(dmxPage.data.groups[0].channelModeIndex, 1)
    assert.deepStrictEqual(vibrationTypes.slice(vibrationsBeforeModeChange), ['light'])
    dmxPage.switchFixtureSource({ currentTarget: { dataset: { index: 0, source: 'custom' } } })
    assert.strictEqual(dmxPage.data.groups[0].fixtureSource, 'custom')
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, 'TL-SV3103', '切换自定义后未保留库内灯具')
    dmxPage.onGroupInput({
      currentTarget: { dataset: { index: 0, field: 'name' } },
      detail: { value: '自定义测试灯具' },
    })
    dmxPage.onGroupInput({
      currentTarget: { dataset: { index: 0, field: 'channelCount' } },
      detail: { value: '20' },
    })
    dmxPage.onFieldBlur()
    dmxPage.switchFixtureSource({ currentTarget: { dataset: { index: 0, source: 'library' } } })
    assert.strictEqual(dmxPage.data.groups[0].fixtureSource, 'library')
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, 'TL-SV3103')
    assert.strictEqual(dmxPage.data.groups[0].channelCount, '16', '切回库内后未恢复原通道模式')
    dmxPage.switchFixtureSource({ currentTarget: { dataset: { index: 0, source: 'custom' } } })
    assert.strictEqual(dmxPage.data.groups[0].name, '自定义测试灯具')
    assert.strictEqual(dmxPage.data.groups[0].channelCount, '20', '再次切换自定义后未恢复自定义通道数')
    dmxPage.switchFixtureSource({ currentTarget: { dataset: { index: 0, source: 'library' } } })
    assert.strictEqual(vibrationTypes.at(-1), 'light')
    const groupsBeforeConfirmedDelete = JSON.parse(JSON.stringify(dmxPage.data.groups))
    const storageWritesBeforeConfirmedDelete = storageWriteCount
    dmxPage.requestDeleteGroup({ currentTarget: { dataset: { index: 1 } } })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'delete', '删除灯组应先进入确认预览')
    assert.strictEqual(dmxPage.data.pendingChange.deleteIndex, 1, '删除预览索引与目标灯组不一致')
    assert.strictEqual(dmxPage.data.pendingChange.groupId, groupsBeforeConfirmedDelete[1]._lightingGroupId)
    assert.deepStrictEqual(dmxPage.data.groups, groupsBeforeConfirmedDelete, '删除确认前已改变灯组')
    assert.strictEqual(storageWriteCount, storageWritesBeforeConfirmedDelete, '删除预览阶段不得写入偏好')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.groups.length, groupsBeforeConfirmedDelete.length - 1, '确认删除未只移除目标灯组')
    assert.strictEqual(dmxPage.data.groups[0]._lightingGroupId, groupsBeforeConfirmedDelete[0]._lightingGroupId, '确认删除改变了其他灯组身份')
    assert.strictEqual(dmxPage.data.groups[0].fixtureModel, groupsBeforeConfirmedDelete[0].fixtureModel, '确认删除改变了其他灯组型号')
    assert.strictEqual(dmxPage.data.groups[0].channelCount, groupsBeforeConfirmedDelete[0].channelCount, '确认删除改变了其他灯组通道模式')
    assert.strictEqual(dmxPage.getPreferences().groups.length, groupsBeforeConfirmedDelete.length - 1, '确认删除未持久化指定灯组移除')
    assert.strictEqual(dmxPage.data.pendingChange, null, '删除确认后仍残留预览')
    assert.strictEqual(vibrationTypes.at(-1), 'medium')
    const lastGroupBeforeDeleteRequest = JSON.parse(JSON.stringify(dmxPage.data.groups))
    const storageWritesBeforeLastGroupRequest = storageWriteCount
    dmxPage.requestDeleteGroup({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(dmxPage.data.pendingChange.kind, 'delete', '最后一组删除应先进入确认预览')
    assert.strictEqual(dmxPage.data.pendingChange.deleteIndex, 0)
    assert.deepStrictEqual(dmxPage.data.groups, lastGroupBeforeDeleteRequest, '最后一组删除预览已改变当前方案')
    assert.strictEqual(storageWriteCount, storageWritesBeforeLastGroupRequest, '最后一组删除预览阶段不得写入偏好')
    dmxPage.onUserCancelPendingChange()
    assert.strictEqual(dmxPage.data.pendingChangeClosing, true, '最后一组取消未走当前关闭生命周期')
    assert.deepStrictEqual(dmxPage.data.groups, lastGroupBeforeDeleteRequest, '最后一组取消改变了当前方案')
    assert.strictEqual(storageWriteCount, storageWritesBeforeLastGroupRequest, '最后一组取消产生了存储写入')
    dmxPage.finishPendingChangeClose()
    assert.strictEqual(dmxPage.data.pendingChange, null, '最后一组取消后预览未关闭')
    const lastGroupVibrationsBeforeConfirm = vibrationTypes.length
    const storageWritesBeforeLastGroupConfirm = storageWriteCount
    dmxPage.requestDeleteGroup({ currentTarget: { dataset: { index: 0 } } })
    assert.strictEqual(dmxPage.data.pendingChange.valid, true)
    assert.strictEqual(dmxPage.data.pendingChange.remainingGroupCount, 0)
    assert(dmxPage.data.pendingChange.deleteAddressText.includes('删除后当前方案将没有灯具'), '最后一组预览须明确确认后会留下空方案')
    assert(dmxWxml.includes('{{pendingChange.deleteAddressText}}'), '最后一组预览须显示空方案说明')
    assert.strictEqual(storageWriteCount, storageWritesBeforeLastGroupConfirm, '最后一组确认前不得写入偏好')
    completeRenderedDmxClose(dmxPage, 'pendingChange', () => dmxPage.confirmPendingChange())
    assert.strictEqual(dmxPage.data.groups.length, 0, '确认删除最后一组后须保留空方案')
    assert.strictEqual(dmxPage.getPreferences().groups.length, 0, '空方案须保存到偏好')
    assert.strictEqual(dmxPage._unsavedScheme, false, '最后一组删除须确认保存成功')
    assert(storageWriteCount > storageWritesBeforeLastGroupConfirm, '最后一组删除成功后须完成存储写入')
    assert.deepStrictEqual(vibrationTypes.slice(lastGroupVibrationsBeforeConfirm), ['medium'], '最后一组保存成功后恰好触发一次 medium')

    const largeDmxPage = loadPage('pages/dmx-address/dmx-address.js')
    largeDmxPage.onLoad()
    largeDmxPage.onShow()
    largeDmxPage.commitCalculation({
      startAddressText: '1',
      groups: [
        { id: 'large-1', name: '灯具组一', fixtureModel: '', fixtureName: '', channelModes: [], channelCount: '4', fixtureCount: '200' },
        { id: 'large-2', name: '灯具组二', fixtureModel: '', fixtureName: '', channelModes: [], channelCount: '4', fixtureCount: '200' },
        { id: 'large-3', name: '灯具组三', fixtureModel: '', fixtureName: '', channelModes: [], channelCount: '4', fixtureCount: '100' },
      ],
    })
    assert.strictEqual(largeDmxPage._calculationResult.fixtures.length, 500)
    assert(!Object.prototype.hasOwnProperty.call(largeDmxPage.data.result, 'fixtures'),
      'DMX 完整逐台数组仍重复传入视图层')
    assert(!Object.prototype.hasOwnProperty.call(largeDmxPage.data.result, 'groups'),
      'DMX 完整分组逐台数据仍重复传入视图层')
    assert.deepStrictEqual(largeDmxPage.data.result.universes.map((universe) => universe.label),
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.label, 'A')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.fixtureCount, 128)
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.detailGroups.length, 0,
      'DMX 域默认仍一次性渲染逐台明细')
    assert(JSON.stringify(largeDmxPage.data.result).length < 12000,
      '500 台灯具的默认 DMX 视图数据仍然过大')
    largeDmxPage.toggleUniverseDetails()
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .reduce((sum, group) => sum + group.fixtures.length, 0),
      80,
      'DMX 域逐台地址首批未限制为 80 台',
    )
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.hasMoreFixtures, true)
    const firstFixtureProgressKey =
      largeDmxPage.data.result.selectedUniverse.detailGroups[0].fixtures[0].progressKey
    const secondFixtureProgressKey =
      largeDmxPage.data.result.selectedUniverse.detailGroups[0].fixtures[1].progressKey
    largeDmxPage.loadMoreFixtureDetails()
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .reduce((sum, group) => sum + group.fixtures.length, 0),
      128,
      'DMX 域滚动到底后未加载剩余逐台地址',
    )
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.hasMoreFixtures, false)
    const crossBatchFixtureProgressKey =
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .flatMap((group) => group.fixtures)[100].progressKey
    const largeDmxSetData = largeDmxPage.setData
    let fixtureSelectionPatch = null
    largeDmxPage.setData = function captureFixtureSelectionPatch(value, callback) {
      fixtureSelectionPatch = value
      return largeDmxSetData.call(this, value, callback)
    }
    const writesBeforeProgressSelection = storageWriteCount
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: firstFixtureProgressKey } },
    })
    assert.strictEqual(vibrationTypes.at(-1), 'light')
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: secondFixtureProgressKey } },
    })
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: crossBatchFixtureProgressKey } },
    })
    largeDmxPage.setData = largeDmxSetData
    assert(!Object.prototype.hasOwnProperty.call(fixtureSelectionPatch, 'result'),
      'DMX 地址勾选仍重复传输完整结果视图')
    assert.strictEqual(storageWriteCount, writesBeforeProgressSelection,
      'DMX 地址连续勾选仍逐次同步写入本地存储')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 3)
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .reduce((sum, group) => sum + group.checkedCount, 0),
      3,
    )
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .flatMap((group) => group.fixtures)
        .filter((fixture) => fixture.selected).length,
      3,
      'DMX 地址卡片不支持跨批次连续多选',
    )
    largeDmxPage.toggleUniverseDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.detailGroups.length, 0)
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 3)
    largeDmxPage.toggleUniverseDetails()
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups
        .reduce((sum, group) => sum + group.fixtures.length, 0),
      80,
      '重新打开 DMX 域详情后未重置为首批 80 台',
    )
    assert.strictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups[0].fixtures
        .filter((fixture) => fixture.selected).length,
      2,
      'DMX 地址详情关闭后丢失设置进度',
    )
    largeDmxPage.toggleUniverseDetails()
    largeDmxPage.selectUniverse({ currentTarget: { dataset: { label: 'B' } } })
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.label, 'B')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 0)
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.detailGroups.length, 0)
    largeDmxPage.toggleUniverseDetails()
    assert.deepStrictEqual(
      largeDmxPage.data.result.selectedUniverse.detailGroups.map((group) => group.name),
      ['灯具组一', '灯具组二'],
      'DMX 域逐台地址未按灯具组分段',
    )
    largeDmxPage.toggleUniverseDetails()
    largeDmxPage.switchResultView({ currentTarget: { dataset: { mode: 'group' } } })
    largeDmxPage.toggleGroupDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.checkedCount, 3)
    assert.strictEqual(
      largeDmxPage.data.result.selectedGroup.displayFixtures.filter((fixture) => fixture.selected).length,
      2,
      '切换到按灯具组查看后丢失首批内的地址设置进度',
    )
    largeDmxPage.loadMoreFixtureDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.displayFixtures.length, 160,
      'DMX 灯具组首次滚动加载未追加到 160 台')
    assert.strictEqual(
      largeDmxPage.data.result.selectedGroup.displayFixtures.filter((fixture) => fixture.selected).length,
      3,
      'DMX 灯具组加载下一批后未恢复跨批次设置进度',
    )
    largeDmxPage.loadMoreFixtureDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.displayFixtures.length, 200,
      'DMX 灯具组后续滚动加载未显示完整 200 台')
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.hasMoreFixtures, false)
    const thirdFixtureProgressKey = largeDmxPage.data.result.selectedGroup.displayFixtures[2].progressKey
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: thirdFixtureProgressKey } },
    })
    largeDmxPage.flushFixtureProgressWrite()
    assert.strictEqual(storageWriteCount, writesBeforeProgressSelection + 1,
      'DMX 地址连续勾选未合并为一次进度存储')
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.checkedCount, 4)
    const restoredDmxProgressPage = loadPage('pages/dmx-address/dmx-address.js')
    restoredDmxProgressPage.onLoad()
    restoredDmxProgressPage.onShow()
    assert.strictEqual(restoredDmxProgressPage.data.result.totalFixtures, 500)
    assert.strictEqual(restoredDmxProgressPage.data.result.selectedUniverse.checkedCount, 4,
      '重新进入 DMX 页面后未恢复相同编址方案的设置进度')
    const dmxProgressStorageKey = 'audioTool.dmxAddress.progress'
    const previousDmxShowModal = wx.showModal
    let staleClearConfirmation = null
    largeDmxPage.switchResultView({ currentTarget: { dataset: { mode: 'universe' } } })
    largeDmxPage.selectUniverse({ currentTarget: { dataset: { label: 'B' } } })
    if (!largeDmxPage.data.result.selectedUniverse.detailGroups.length) largeDmxPage.toggleUniverseDetails()
    const bProgressFixture = largeDmxPage.data.result.selectedUniverse.detailGroups
      .flatMap((group) => group.fixtures)
      .find((fixture) => fixture.addressText === 'B001')
    assert(bProgressFixture, 'DMX 持久化夹具未包含 B001')
    const bProgressKey = bProgressFixture.progressKey
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: bProgressKey } },
    })
    largeDmxPage.flushFixtureProgressWrite()
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 1,
      'B 域设置进度没有进入可见结果')
    const progressWithFourAAndOneB = storage.get(dmxProgressStorageKey)
    assert.strictEqual(progressWithFourAAndOneB.calculationSignature, largeDmxPage._fixtureProgressSignature)
    assert.strictEqual(progressWithFourAAndOneB.keys.length, 5,
      'A、B 两域的五个设置标记未共同持久化')
    assert.strictEqual(progressWithFourAAndOneB.keys.filter((key) => key.endsWith(':B001')).length, 1)
    assert.strictEqual(progressWithFourAAndOneB.keys.filter((key) => key.includes(':A')).length, 4)

    largeDmxPage.selectUniverse({ currentTarget: { dataset: { label: 'A' } } })
    if (!largeDmxPage.data.result.selectedUniverse.detailGroups.length) largeDmxPage.toggleUniverseDetails()
    const workspaceBeforeCurrentClear = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert(workspaceBeforeCurrentClear.ok, '旧 progressKey 标记迁移前无法读取公开工作区')
    assert.notStrictEqual(largeDmxPage._workspaceRevision, workspaceBeforeCurrentClear.revision,
      '公开读取迁入旧 progressKey 标记后，原页面版本应显式识别为过期')
    let legacyClearConfirmation = null
    wx.showModal = ({ success }) => { legacyClearConfirmation = success }
    const progressBeforeStaleLegacyClear = JSON.parse(JSON.stringify(storage.get(dmxProgressStorageKey)))
    const writesBeforeStaleLegacyClear = storageWriteCount
    largeDmxPage.clearVisibleFixtureSelections()
    assert.strictEqual(typeof legacyClearConfirmation, 'function', '旧同页清空前没有请求确认')
    legacyClearConfirmation({ confirm: true })
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 4,
      '公开工作区迁移后，过期旧页面不得清除地址标记')
    assert.strictEqual(storageWriteCount, writesBeforeStaleLegacyClear,
      '过期旧页面的 bulk-clear 确认不得再次写入设置进度')
    assert.deepStrictEqual(storage.get(dmxProgressStorageKey), progressBeforeStaleLegacyClear,
      '过期旧页面的 bulk-clear 确认不得改写旧 progressKey 数据')
    const workspaceAfterStaleLegacyClear = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert.strictEqual(workspaceAfterStaleLegacyClear.revision, workspaceBeforeCurrentClear.revision,
      '过期旧页面的 bulk-clear 确认不得推进公开工作区版本')
    assert.deepStrictEqual(workspaceAfterStaleLegacyClear.scheme, workspaceBeforeCurrentClear.scheme,
      '过期旧页面的 bulk-clear 确认不得改写公开工作区方案')
    wx.showModal = previousDmxShowModal

    const freshLegacyClearPage = loadPage('pages/dmx-address/dmx-address.js')
    freshLegacyClearPage.onLoad()
    freshLegacyClearPage.onShow()
    assert.strictEqual(freshLegacyClearPage.data.result.totalFixtures, 500)
    assert.strictEqual(freshLegacyClearPage.data.result.selectedUniverse.checkedCount, 4,
      'fresh 页面未恢复公开工作区中的四个 A 域地址检查')
    const freshLegacyWorkspace = lightingWorkspace.readLightingWorkspace(freshLegacyClearPage._contextId)
    assert.strictEqual(freshLegacyClearPage._workspaceRevision, freshLegacyWorkspace.revision,
      'fresh bulk-clear compatibility 页面未基于当前工作区版本')
    if (!freshLegacyClearPage.data.result.selectedUniverse.detailGroups.length) freshLegacyClearPage.toggleUniverseDetails()
    freshLegacyClearPage.clearVisibleFixtureSelections()
    assert.strictEqual(freshLegacyClearPage.data.result.selectedUniverse.checkedCount, 0,
      'fresh 页面无法清除已有 A 域 progressKey 标记')
    const progressAfterFreshLegacyClear = storage.get(dmxProgressStorageKey)
    assert.strictEqual(progressAfterFreshLegacyClear.calculationSignature, progressBeforeStaleLegacyClear.calculationSignature)
    assert.deepStrictEqual(progressAfterFreshLegacyClear.keys, [bProgressKey],
      'fresh legacy clear 必须保留 B 域的独立设置')
    const workspaceAfterFreshLegacyClear = lightingWorkspace.readLightingWorkspace(freshLegacyClearPage._contextId)
    const migratedCheckCalculation = lightingWorkspace.calculateScheme(workspaceAfterFreshLegacyClear.scheme)
    assert(migratedCheckCalculation.ok && migratedCheckCalculation.valid, 'fresh legacy clear workspace did not retain a valid lighting plan')
    const persistedCheckedAddresses = migratedCheckCalculation.result.fixtures
      .filter((fixture) => Object.prototype.hasOwnProperty.call(workspaceAfterFreshLegacyClear.scheme.checksById, fixture.stableId))
      .map((fixture) => fixture.addressText)
    assert.strictEqual(Object.keys(workspaceAfterFreshLegacyClear.scheme.checksById).length, 1)
    assert.deepStrictEqual(persistedCheckedAddresses, ['B001'],
      'fresh legacy clear must preserve the unrelated B001 public workspace check after legacy identity migration')
    largeDmxPage.onHide()
    largeDmxPage.onShow()
    assert.strictEqual(largeDmxPage._workspaceRevision, workspaceAfterFreshLegacyClear.revision,
      '旧 large Page 未通过显示生命周期刷新到 clear 后的公开工作区')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 0,
      'legacy clear 后 A 域地址检查未从公开工作区刷新')
    restoredDmxProgressPage.onHide()
    restoredDmxProgressPage.onShow()

    while (largeDmxPage.data.result.selectedUniverse.hasMoreFixtures) largeDmxPage.loadMoreFixtureDetails()
    const staleAProgressFixtures = largeDmxPage.data.result.selectedUniverse.detailGroups
      .flatMap((group) => group.fixtures)
    assert(staleAProgressFixtures.length > 100, '陈旧确认夹具没有覆盖跨批次地址')
    ;[0, 1, 2, 100].forEach((index) => largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: staleAProgressFixtures[index].progressKey } },
    }))
    largeDmxPage.flushFixtureProgressWrite()
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 4,
      '陈旧确认前没有恢复 A 域的跨批次已设置状态')
    wx.showModal = ({ success }) => { staleClearConfirmation = success }
    largeDmxPage.clearVisibleFixtureSelections()
    assert.strictEqual(typeof staleClearConfirmation, 'function', '清空前没有请求确认')
    const publicWorkspaceBeforePlanChange = lightingWorkspace.readLightingWorkspace(restoredDmxProgressPage._contextId)
    assert(publicWorkspaceBeforePlanChange.ok, 'DMX 地址进度迁入后无法读取公开工作区')
    assert.strictEqual(publicWorkspaceBeforePlanChange.scheme.preferences.startAddressText, '1')
    restoredDmxProgressPage.onHide()
    restoredDmxProgressPage.onShow()
    assert.strictEqual(restoredDmxProgressPage._workspaceRevision, publicWorkspaceBeforePlanChange.revision,
      '编址输入变更页面未通过显示生命周期刷新到 legacy progress 迁移后的公开版本')
    assert.strictEqual(restoredDmxProgressPage.data.startAddressText, '1')
    assert.strictEqual(restoredDmxProgressPage._unsavedScheme, false, '编址变更前页面不应保留未保存草稿')
    assert.strictEqual(restoredDmxProgressPage.data.result.selectedUniverse.checkedCount, 4,
      '公开导入 legacy progress 后未在新页面恢复四个 A 域地址检查')
    const changedDmxPlan = restoredDmxProgressPage.commitCalculation({ startAddressText: '2' })
    assert(changedDmxPlan.valid, '当前公开工作区上的新编址方案计算失败')
    assert.strictEqual(restoredDmxProgressPage.data.result.selectedUniverse.checkedCount, 0,
      '改变 DMX 编址方案后错误继承了旧设置进度')
    assert.strictEqual(restoredDmxProgressPage._unsavedScheme, false,
      '当前公开工作区上的新编址方案未能保存')
    const publicWorkspaceAfterPlanChange = lightingWorkspace.readLightingWorkspace(restoredDmxProgressPage._contextId)
    assert(publicWorkspaceAfterPlanChange.ok, '新编址方案保存后无法读取公开工作区')
    assert.strictEqual(publicWorkspaceAfterPlanChange.scheme.preferences.startAddressText, '2',
      '新编址输入未保存到公开工作区')
    const committedDmxPlan = lightingWorkspace.calculateScheme(publicWorkspaceAfterPlanChange.scheme)
    assert(committedDmxPlan.ok && committedDmxPlan.valid, '保存后的新编址方案无法复算')
    assert.strictEqual(committedDmxPlan.result.fixtures[0].addressText, 'A002',
      'public calculation must expose the new A002 start address')
    const restoredCommittedDmxPage = loadPage('pages/dmx-address/dmx-address.js')
    restoredCommittedDmxPage.onLoad()
    restoredCommittedDmxPage.onShow()
    assert.strictEqual(restoredCommittedDmxPage.data.startAddressText, '2',
      'fresh DMX page did not restore the saved public start address')
    assert.strictEqual(restoredCommittedDmxPage.data.result.totalFixtures, 500)
    for (const universeLabel of ['A', 'B', 'C', 'D']) {
      restoredCommittedDmxPage.selectUniverse({ currentTarget: { dataset: { label: universeLabel } } })
      assert.strictEqual(restoredCommittedDmxPage.data.result.selectedUniverse.checkedCount, 0,
        `saved start-address change must invalidate old checks in ${universeLabel}`)
    }
    restoredCommittedDmxPage.onHide()
    const workspaceBeforeStaleConfirmation = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert(workspaceBeforeStaleConfirmation.ok, '陈旧确认前无法读取公开工作区')
    const progressBeforeStaleConfirmation = JSON.parse(JSON.stringify(storage.get(dmxProgressStorageKey)))
    const writesBeforeStaleConfirmation = storageWriteCount
    staleClearConfirmation({ confirm: true })
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 4,
      '陈旧页面的清空确认错误地修改了新版本的地址核对')
    assert.strictEqual(storageWriteCount, writesBeforeStaleConfirmation,
      '陈旧确认不得再次写入地址设置进度')
    assert.deepStrictEqual(storage.get(dmxProgressStorageKey), progressBeforeStaleConfirmation,
      '陈旧确认不得修改已保存的地址设置进度')
    const workspaceAfterStaleConfirmation = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert.strictEqual(workspaceAfterStaleConfirmation.revision, workspaceBeforeStaleConfirmation.revision,
      '陈旧确认不得改写公开工作区版本')
    assert.deepStrictEqual(workspaceAfterStaleConfirmation.scheme, workspaceBeforeStaleConfirmation.scheme,
      '陈旧确认不得改写公开工作区方案')

    wx.showModal = previousDmxShowModal
    largeDmxPage.onHide()
    largeDmxPage.onShow()
    const latestDmxWorkspace = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert(latestDmxWorkspace.ok, '清空测试未能读取当前公开工作区')
    assert.strictEqual(largeDmxPage._workspaceRevision, latestDmxWorkspace.revision,
      '清空测试页面未通过显示生命周期刷新到最新工作区版本')
    assert.strictEqual(largeDmxPage.data.startAddressText, '2',
      '显示生命周期未采用最新公开工作区的编址输入')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 0,
      '当前地址方案没有清空旧设置进度')
    largeDmxPage.switchResultView({ currentTarget: { dataset: { mode: 'universe' } } })
    largeDmxPage.selectUniverse({ currentTarget: { dataset: { label: 'A' } } })
    if (!largeDmxPage.data.result.selectedUniverse.detailGroups.length) largeDmxPage.toggleUniverseDetails()
    while (largeDmxPage.data.result.selectedUniverse.hasMoreFixtures) largeDmxPage.loadMoreFixtureDetails()
    const currentUniverseFixtures = largeDmxPage.data.result.selectedUniverse.detailGroups
      .flatMap((group) => group.fixtures)
    ;[0, 1, 2, 100].forEach((index) => largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: currentUniverseFixtures[index].progressKey } },
    }))
    largeDmxPage.flushFixtureProgressWrite()
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 4,
      '当前可见页面未建立非空跨批次地址核对集合')
    const currentPlanProgress = storage.get(dmxProgressStorageKey)
    assert.strictEqual(currentPlanProgress.calculationSignature, JSON.stringify(latestDmxWorkspace.scheme.preferences))
    assert.strictEqual(currentPlanProgress.keys.length, 4)
    const workspaceAfterCurrentLegacyProgress = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert(workspaceAfterCurrentLegacyProgress.ok, 'legacy progress flush 后无法读取公开工作区')
    assert.strictEqual(workspaceAfterCurrentLegacyProgress.scheme.preferences.startAddressText, '2')
    largeDmxPage.onHide()
    largeDmxPage.onShow()
    assert.strictEqual(largeDmxPage._workspaceRevision, workspaceAfterCurrentLegacyProgress.revision,
      '地址清空页面未先通过显示生命周期刷新到 legacy progress 导入后的版本')
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 4,
      'legacy progress 导入后当前页面未恢复四个 A 域核对')
    largeDmxPage.clearVisibleFixtureSelections()
    assert.strictEqual(largeDmxPage.data.result.selectedUniverse.checkedCount, 0)
    assert.strictEqual(storage.get(dmxProgressStorageKey).calculationSignature,
      JSON.stringify(latestDmxWorkspace.scheme.preferences))
    assert.deepStrictEqual(storage.get(dmxProgressStorageKey).keys, [],
      '清空当前域后未持久删除全部已渲染批次的标记')
    assert.strictEqual(
      [...largeDmxPage._checkedFixtureKeys].filter((key) => key.includes(':')).length,
      0,
      '清空当前域时只清除了首批已渲染地址',
    )
    assert.strictEqual(vibrationTypes.at(-1), 'medium')
    largeDmxPage.switchResultView({ currentTarget: { dataset: { mode: 'group' } } })
    if (!largeDmxPage.data.result.selectedGroup.expanded) largeDmxPage.toggleGroupDetails()
    largeDmxPage.loadMoreFixtureDetails()
    const hiddenGroupFixtureProgressKey =
      largeDmxPage.data.result.selectedGroup.displayFixtures[100].progressKey
    largeDmxPage.toggleFixtureSelection({
      currentTarget: { dataset: { progressKey: hiddenGroupFixtureProgressKey } },
    })
    largeDmxPage.toggleGroupDetails()
    largeDmxPage.toggleGroupDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.displayFixtures.length, 80)
    largeDmxPage.flushFixtureProgressWrite()
    const workspaceAfterHiddenGroupToggle = lightingWorkspace.readLightingWorkspace(largeDmxPage._contextId)
    assert(workspaceAfterHiddenGroupToggle.ok, 'hidden-group legacy progress flush could not import into the public workspace')
    assert.strictEqual(workspaceAfterHiddenGroupToggle.scheme.preferences.startAddressText, '2')
    largeDmxPage.onHide()
    largeDmxPage.onShow()
    assert.strictEqual(largeDmxPage._workspaceRevision, workspaceAfterHiddenGroupToggle.revision,
      'hidden-group clear page did not refresh to the imported public workspace revision')
    assert.strictEqual(largeDmxPage.data.result.viewMode, 'group')
    if (!largeDmxPage.data.result.selectedGroup.expanded) largeDmxPage.toggleGroupDetails()
    while (largeDmxPage.data.result.selectedGroup.hasMoreFixtures) largeDmxPage.loadMoreFixtureDetails()
    const restoredHiddenGroupFixture = largeDmxPage.data.result.selectedGroup.displayFixtures[100]
    assert.strictEqual(restoredHiddenGroupFixture.progressKey, hiddenGroupFixtureProgressKey)
    assert.strictEqual(restoredHiddenGroupFixture.selected, true,
      'public progress import lost the checked fixture beyond the first 80 rows')
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.checkedCount, 1)
    largeDmxPage.toggleGroupDetails()
    largeDmxPage.toggleGroupDetails()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.displayFixtures.length, 80)
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.checkedCount, 1,
      'collapsing/reopening group details lost the hidden checked fixture')
    assert(!largeDmxPage.data.result.selectedGroup.displayFixtures.some((fixture) => fixture.progressKey === hiddenGroupFixtureProgressKey),
      'hidden row 100 unexpectedly remained in the first 80-row render')
    largeDmxPage.clearVisibleFixtureSelections()
    assert.strictEqual(largeDmxPage.data.result.selectedGroup.checkedCount, 0)
    assert(!largeDmxPage._checkedFixtureKeys.has(hiddenGroupFixtureProgressKey),
      '清空当前灯具组时只清除了首批已渲染地址')
    const largeDmxResultText = largeDmxPage.getResultText()
    assert.strictEqual(
      largeDmxResultText.split('\n').filter((line) => /^\s+#\d+\s+/.test(line)).length,
      500,
      'DMX 分批渲染后复制结果未保留完整 500 台地址',
    )
    const lastAssignedFixture = largeDmxPage._calculationResult.fixtures.at(-1)
    assert(largeDmxResultText.includes(
      `#${lastAssignedFixture.fixtureIndex}  ${lastAssignedFixture.addressText}  占用 ${lastAssignedFixture.rangeText}`,
    ), 'DMX 分批渲染后复制结果缺少最后一台灯具地址')
    assert.strictEqual(
      largeDmxPage.getRecordPayload().resultText
        .split('\n').filter((line) => /^\s+#\d+\s+/.test(line)).length,
      500,
      'DMX 分批渲染后项目记录未保留完整 500 台地址',
    )

    const dmxLayoutWxss = fs.readFileSync(path.join(root, 'pages/dmx-layout/dmx-layout.wxss'), 'utf8')

    const appWxss = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
    const firstDarkIndex = dmxLayoutWxss.search(/@media\s*\(prefers-color-scheme:\s*dark\)/)
    const dmxLight = dmxLayoutWxss.slice(0, firstDarkIndex)
    const dmxDark = dmxLayoutWxss.slice(firstDarkIndex)
    const assertDarkDeclaration = (selector, declaration, source = dmxDark) => {
      const matched = [...source.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some(([, selectors, declarations]) => (
        selectors.split(',').some((item) => item.trim() === selector || item.trim().endsWith(` ${selector}`)) && declarations.includes(declaration)
      ))
      assert(matched,
        `深色样式缺少 ${selector} 的 ${declaration}`)
    }
    const assertFinalDarkDeclaration = (selector, declaration, source = dmxDark) => {
      const neutral = selector.includes('palette-group-chip') ? '.palette-group-chip.palette-group-chip,' : '.palette-group.palette-group,'
      const tail = source.slice(Math.max(0, source.lastIndexOf(neutral)))
      assertDarkDeclaration(selector, declaration, tail)
    }
    assert(dmxLayoutFactory.includes("require('./layout-settings')")
      && dmxLayoutFactory.includes('createLayoutSettingsMethods({')
      && dmxLayoutFactory.includes('...layoutSettingsMethods')
      && dmxLayoutSettings.includes('const validationErrors = {}')
      && dmxLayoutSettings.includes('collectRodErrors(\'internalRods\', draft.internalRods, internalRods, axis)')
      && dmxLayoutSettings.includes('collectRodErrors(\'frontRods\', draft.frontRods, frontRods, 200)')
      && dmxLayoutSettings.includes('layoutValidationErrorsById: validationErrors')
      && dmxLayoutSettings.includes("layoutErrorScrollIntoView: 'rod-error-' + firstInvalidRodId")
      && dmxLayoutWxml.includes('layoutValidationErrorsById[item.id]')
      && /\.rod-inline-error\{[^}]*background:rgba\(220,55,55,\.1\)[^}]*color:#a5231d/.test(dmxLayoutWxss)
      && /\.layout-page\.dark-mode \.rod-inline-error\{color:#ff8b83\}/.test(dmxLayoutWxss),
    '逐杆错误须绑定到各杆、定位首错且保持明暗主题可读')
    const { getMarkerTextColor, GROUP_COLORS, CANVAS_THEMES } = require('../pages/common/layout-renderer')
    const contrast = (hex, text) => { const rgb=[0,2,4].map(i=>parseInt(hex.slice(i+1,i+3),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4); const l=rgb.reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0); const t=text==='#000000'?0:1; const a=Math.max(l,t),b=Math.min(l,t); return (a+.05)/(b+.05) }
    GROUP_COLORS.forEach((color) => assert(contrast(color, getMarkerTextColor(color)) >= 4.5, `地址标记文字对比度不足 ${color}`))
    const hexContrast = (a, b) => { const lum = (hex) => { const rgb=[0,2,4].map(i=>parseInt(hex.slice(i+1,i+3),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4); return rgb.reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0) }; const x=lum(a),y=lum(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05) }
    assert(hexContrast('#ededf2', '#c43830') >= 4.5, '竖屏清空按钮浅色对比度不足')
    const canvasContrast = (a, b) => { const lum = (hex) => { const rgb=[0,2,4].map(i=>parseInt(hex.slice(i+1,i+3),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4); return rgb.reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0) }; const x=lum(a),y=lum(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05) }
    ;[['border','stage'],['border','background'],['rail','stage'],['success','stage']].forEach(([a,b]) => assert(canvasContrast(CANVAS_THEMES.light[a], CANVAS_THEMES.light[b]) >= 3, `浅色 Canvas ${a}/${b} 对比度不足`))
    ;[['border','stage'],['rail','stage'],['success','stage']].forEach(([a,b]) => assert(canvasContrast(CANVAS_THEMES.dark[a], CANVAS_THEMES.dark[b]) >= 3, `深色 Canvas ${a}/${b} 对比度不足`))
    const requiredThemeAliases = Object.entries(themeAliasMap)
    requiredThemeAliases.forEach(([longName, shortName]) => {
      const declaration = `${shortName}:var(${longName})`
      assert(appWxss.includes(declaration), `app.wxss 浅色主题别名缺少 ${declaration}`)
      const darkStart = appWxss.search(/@media\s*\(prefers-color-scheme:\s*dark\)/)
      assert(darkStart >= 0 && appWxss.slice(darkStart).includes(declaration), `app.wxss 深色主题别名缺少 ${declaration}`)
    })
    assert.throws(() => {
      const unknownAliasFixture = '--unknown-theme-alias:var(--not-declared)'
      assert(requiredThemeAliases.some(([, shortName]) => unknownAliasFixture.startsWith(`${shortName}:`)), '未知主题别名未被拒绝')
    }, /未知主题别名未被拒绝/)
    assert(/\.result-report-preview-subtitle\{[^}]*color:var\(--theme-text-secondary\)/.test(appWxss), '全局预览副标题未使用主题辅助色')
    assertFinalThemeDeclaration(appWxss, '.result-report-preview-action-primary', 'background:var(--theme-primary-fill)', '全局预览主按钮未使用主题主按钮色', ['background:#0066cc'])
    assertDarkDeclaration('.result-report-preview-action-secondary', 'color:var(--theme-accent-text)', appWxss)
    assertFinalThemeDeclaration(appWxss, '.result-image-button', 'background:var(--theme-primary-fill)', '全局结果主按钮未使用主题主按钮色', ['background:#0066cc'])
    assertFinalThemeDeclaration(appWxss, '.copy-result-button', 'background:var(--theme-control)', '公共复制按钮未使用主题控件色', ['background:var(--theme-surface)'])
    const assertThemeDeclaration = (source, selector, declaration, message) => {
      const selectorText = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const declarationVariants = [declaration]
      Object.entries(themeAliasMap).forEach(([longName, shortName]) => {
        if (declaration.includes(longName)) declarationVariants.push(declaration.replace(longName, shortName))
      })
      const declarationPattern = declarationVariants.map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
      assert(new RegExp(`${selectorText}\\{[^}]*(${declarationPattern})`).test(source.replace(/\s+/g, '')), message)
    }
    ;[
      ['pages/camera/camera.wxss', '.camera-input-tab-active', 'background:var(--theme-surface)'],
      ['pages/camera/camera.wxss', '.choice-item-active', 'background:var(--theme-accent-soft)'],
      ['pages/camera/camera.wxss', 'button.camera-action-button', 'background:var(--theme-surface)'],
      ['pages/products/library.wxss', '.product-filter-picker-active.product-filter-value', 'color:var(--theme-accent-text)'],
      ['pages/records/project.wxss', '.interior-report-button', 'color:var(--theme-accent-text)'],
      ['pages/led-screen/led-screen.wxss', '.led-report-save', 'color:var(--theme-accent-text)'],
      ['pages/limiter/limiter.wxss', '.selector-detail', 'background:var(--theme-accent-soft)'],
      ['pages/spl/spl.wxss', '.selector-detail.selector-detail', 'background:var(--theme-accent-soft)'],
    ].forEach(([file, selector, declaration]) => {
      const source = fs.readFileSync(path.join(root, file), 'utf8')
      assertThemeDeclaration(source, selector, declaration, `${file} 缺少 ${selector} 主题控件层级`)
    })
    ;[
      ['app.wxss', '.copy-result-button', 'background:var(--theme-control)', ['background:var(--theme-surface)']],
      ['app.wxss', '.result-image-button', 'background:var(--theme-primary-fill)', ['background:#0066cc']],
      // Retired result-view tab selector; current single-model and result contracts remain covered.
      ['pages/dmx-address/dmx-address.wxss', '.fixture-channel-guide-detail', 'background:var(--surface)', ['background:#f2f7ff']],
      ['pages/dmx-address/dmx-address.wxss', '.fixture-search-row-selected', 'background:var(--control)', ['background:#007aff']],
      ['pages/gain-structure/gain-structure.wxss', '.choice-card', 'background:var(--theme-surface)', []],
      ['pages/gain-structure/gain-structure.wxss', '.choice-description', 'color:var(--theme-text-secondary)', ['color:#86868d']],
      ['pages/gain-structure/gain-structure.wxss', '.project-target-name', 'color:var(--theme-text)', []],
      ['pages/camera/camera.wxss', '.camera-input-tab', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/camera/camera.wxss', '.equipment-model', 'color:var(--theme-text)', ['color:#1d1d1f']],
      ['pages/led-screen/led-screen.wxss', '.led-report-title', 'color:var(--theme-text)', ['color:#1d1d1f']],
      ['pages/led-screen/led-screen.wxss', '.led-report-share', 'background:var(--theme-primary-fill)', ['background:#007aff']],
      ['pages/spl/spl.wxss', '.spl-value', 'color:var(--theme-accent-text)', ['color:#1d1d1f']],
      ['pages/spl/spl.wxss', '.spl-unit', 'color:var(--theme-text-secondary)', ['color:#1d1d1f']],
      ['pages/products/detail.wxss', '.module-action', 'background:var(--theme-primary-fill)', ['background:#007aff']],
      ['pages/spl/spl.wxss', '.result-label', 'color:var(--theme-text)', ['color:#6e6e73']],
      ['pages/spl/spl.wxss', '.sound-scale', 'color:var(--theme-text-secondary)', ['color:#ffffff']],
      ['pages/spl/spl.wxss', '.plot-tick', 'color:var(--theme-text-secondary)', ['color:#ffffff']],
      ['pages/gain-structure/gain-structure.wxss', '.gain-level', 'color:var(--theme-accent-text)', ['color:#087f70']],
      ['pages/camera/camera.wxss', 'button.camera-action-button', 'background:var(--theme-surface)', ['background:#fff']],
      ['pages/records/project.wxss', '.interior-project-notes-copy', 'color:var(--theme-text)', ['color:#3a3a3c']],
      ['pages/products/detail.wxss', '.main-module-description', 'color:var(--theme-text-secondary)', ['color:#818188']],
      ['pages/products/detail.wxss', '.detail-context', 'color:var(--theme-text-secondary)', []],
      ['pages/products/detail.wxss', '.main-section-title', 'color:var(--theme-text)', []],
      ['pages/products/detail.wxss', '.spec-label', 'color:var(--theme-text-secondary)', []],
      ['pages/products/detail.wxss', '.spec-value', 'color:var(--theme-text)', []],
      ['pages/products/detail.wxss', '.camera-view-name', 'color:var(--theme-text)', []],
      ['pages/led-screen/led-screen.wxss', '.screen-dimension', 'color:var(--theme-accent-text)', ['color:#1d1d1f']],
      ['pages/led-screen/led-screen.wxss', '.result-label', 'color:var(--theme-text)', ['color:#7d7d83']],
      ['pages/led-screen/led-screen.wxss', '.viewing-result', 'background:var(--theme-accent-soft)', ['background:#eef6ff']],
      ['pages/led-screen/led-screen.wxss', '.viewing-facts', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/led-screen/led-screen.wxss', '.viewing-status', 'color:var(--theme-accent-text)', ['color:#007aff']],
      ['pages/led-screen/led-screen.wxss', '.viewing-status', 'background:var(--theme-surface)', ['background:rgba(0,122,255,.1)']],
      ['pages/led-screen/led-screen.wxss', '.viewing-note', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/products/detail.wxss', '.product-sheet', 'background:var(--theme-surface)', []],
      ['pages/spl/spl.wxss', '.distance-unit', 'color:var(--theme-text-secondary)', ['color:#667085']],
      ['pages/spl/spl.wxss', '.notes-toggle', 'color:var(--theme-accent-text)', ['color:#007aff']],
      ['pages/led-screen/led-screen.wxss', '.screen-install-dimension', 'color:var(--theme-text-secondary)', ['background:#efefff']],
      ['pages/led-screen/led-screen.wxss', '.result-label', 'color:var(--theme-text)', ['color:#6e6e73']],
      ['pages/led-screen/led-screen.wxss', '.screen-layout', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/led-screen/led-screen.wxss', '.wall-width-label', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/led-screen/led-screen.wxss', '.diagram-clearances', 'color:var(--theme-text-secondary)', ['color:#6e6e73']],
      ['pages/camera/camera.wxss', 'button.camera-action-button', 'background:var(--theme-surface)', ['background:#fff']],
      ['pages/products/library.wxss', '.result-count', 'color:var(--theme-text-secondary)', ['color:#2c6fae']],
      ['pages/products/library.wxss', '.product-model', 'color:var(--theme-text)', []],
      ['pages/products/library.wxss', '.product-selection-mark-active', 'background:var(--theme-primary-fill)', ['background:#007aff']],
      ['pages/products/library.wxss', '.product-filter-picker-active.product-filter-value', 'color:var(--theme-accent-text)', []],
      ['pages/products/library.wxss', '.product-status-partial', 'color:var(--theme-warning)', []],
      ['pages/products/detail.wxss', '.power-table-head', 'color:var(--theme-text-tertiary)', []],
      ['pages/limiter/limiter.wxss', '.result-label', 'color:var(--theme-text)', ['color:#6e6e73']],
      ['pages/cable/cable.wxss', '.input-unit', 'color:var(--theme-text-secondary)', ['color:#667085']],
      ['pages/cable/cable.wxss', '.result-label', 'color:var(--theme-text)', ['color:#6e6e73']],
      ['pages/records/project.wxss', '.interior-project-notes-label', 'color:var(--theme-text-secondary)', ['color:#86868b']],
    ].forEach(([file, selector, declaration, forbidden]) => {
      assertFinalThemeDeclaration(fs.readFileSync(path.join(root, file), 'utf8'), selector, declaration, `${file} 最终规则缺少 ${selector} 主题声明`, forbidden)
    })
    const recordsWxmlForTheme = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
    const splWxssForTheme = fs.readFileSync(path.join(root, 'pages/spl/spl.wxss'), 'utf8')
    const productsDetailWxssForTheme = fs.readFileSync(path.join(root, 'pages/products/detail.wxss'), 'utf8')
    const productsLibraryWxssForTheme = fs.readFileSync(path.join(root, 'pages/products/library.wxss'), 'utf8')
    const productsLibraryWxmlForTheme = fs.readFileSync(path.join(root, 'pages/products/library.wxml'), 'utf8')
    const productsComparisonWxssForTheme = fs.readFileSync(path.join(root, 'pages/products/comparison.wxss'), 'utf8')
    const productsComparisonWxmlForTheme = fs.readFileSync(path.join(root, 'pages/products/comparison.wxml'), 'utf8')
    const productsDetailWxmlForTheme = fs.readFileSync(path.join(root, 'pages/products/detail.wxml'), 'utf8')
    const limiterWxssForTheme = fs.readFileSync(path.join(root, 'pages/limiter/limiter.wxss'), 'utf8')
    const ledWxssForTheme = fs.readFileSync(path.join(root, 'pages/led-screen/led-screen.wxss'), 'utf8')
    assert(/\.input-wrap\s+text\{[^}]*color:var\(--theme-text-secondary\)/.test(ledWxssForTheme),
      'LED 输入单位未使用辅助文字主题色')
    assert(/\.field-label\{[^}]*color:var\(--theme-text-secondary\)/.test(limiterWxssForTheme),
      '限制器设备字段标签未使用辅助文字主题色')
    assert(/wx:if="\{\{project\.notes\}\}" class="interior-project-notes"/.test(recordsWxmlForTheme)
      && recordsWxmlForTheme.includes('class="interior-project-notes-label"')
      && /\.interior-project-notes-label\{[^}]*color:var\(--theme-text-secondary\)/.test(fs.readFileSync(path.join(root, 'pages/records/project.wxss'), 'utf8')),
    '项目详情须只读显示非空备注，并使用辅助文字主题色标注')
    const assertFrozenCascade = (file, selector, declaration, message, options = {}) => {
      assertThemeCascade(fs.readFileSync(path.join(root, file), 'utf8'), selector, declaration, message, options)
    }
    ;[
      ['pages/products/library.wxss', '.product-selection-mark-active', 'background:var(--theme-primary-fill)', '产品型号选择标记背景被覆盖'],
      ['pages/products/library.wxss', '.product-selection-mark-active', 'border-color:var(--theme-primary-fill)', '产品型号选择标记边框被覆盖'],
      ['pages/products/library.wxss', '.product-filter-picker-active .product-filter-value', 'color:var(--theme-accent-text)', '产品筛选器选中状态文字色被覆盖'],
      ['pages/products/library.wxss', '.product-status', 'color:var(--theme-text-secondary)', '产品状态默认文字色被覆盖'],
      ['pages/products/library.wxss', '.product-status-partial', 'color:var(--theme-warning)', '产品资料不完整状态文字色被覆盖'],
      ['pages/products/detail.wxss', '.camera-view-name', 'color:var(--theme-text)', '摄像机镜头名称文字色被覆盖'],
      ['pages/records/project.wxss', '.interior-project-notes-label', 'color:var(--theme-text-secondary)', '记录备注标签文字色被覆盖'],
      ['pages/limiter/limiter.wxss', '.field-label', 'color:var(--theme-text-secondary)', '限制器设备字段标签文字色被覆盖'],
      ['pages/led-screen/led-screen.wxss', '.input-wrap text', 'color:var(--theme-text-secondary)', 'LED 输入单位文字色被覆盖'],
    ].forEach(([file, selector, declaration, message]) => assertFrozenCascade(file, selector, declaration, message, { darkOnly: false }))
    assert(!recordsWxmlForTheme.includes('comparisonMode') && !recordsWxmlForTheme.includes('interior-comparison-card'),
      '项目详情不再显示计算记录比较界面')
    assert(splWxml.includes('<view class="spl-value">') && splWxml.includes('<text class="spl-unit">')
      && splWxssForTheme.includes('.spl-value{') && splWxssForTheme.includes('.spl-unit{'),
    'SPL 深色数值规则未绑定真实嵌套结构')
    assert(/<button[^>]*class="main-action"[^>]*data-module="\{\{item\.key\}\}"[^>]*bindtap="openCalculator"/.test(productsDetailWxmlForTheme)
      && /\.main-action\{[^}]*min-height:44px[^}]*background:var\(--theme-primary-fill\)/.test(productsDetailWxssForTheme),
    '产品详情计算入口未绑定真实操作，或触控高度不足')
    assert(/<button class="module-action dmx-guide-action" bindtap="openDmxChannelGuide">查看完整通道表<\/button>/.test(productsDetailWxmlForTheme)
      && /\.module-action\{[^}]*min-height:44px/.test(productsDetailWxssForTheme),
    'DMX 通道表入口未保留可见操作或触控高度不足')
    assert(productsDetailWxmlForTheme.includes('最大声压级')
      && productsDetailWxmlForTheme.includes('{{product.maximumSplText}}')
      && productsDetailWxmlForTheme.includes('水平 × 垂直覆盖角')
      && productsDetailWxmlForTheme.includes('{{product.coverageText}}'),
    '音箱详情未显示说明书中的最大声压级和覆盖角字段')
    ;['library-page', 'library-header', 'type-tabs', 'page-scroll', 'page-content', 'search-card', 'search-input', 'product-filter-row', 'product-filter-picker', 'recent-section',
      'product-row', 'product-model', 'product-status', 'product-reference-match', 'product-selection-mark',
      'comparison-toolbar', 'search-clear', 'empty-text'].forEach((className) => {
      assert(productsLibraryWxmlForTheme.includes(className), `产品资料库缺少真实类 ${className}`)
    })
    assert(productsLibraryWxmlForTheme.includes('bindtap="openComparison"')
      && !productsLibraryWxmlForTheme.includes('product-comparison-table'),
    '产品资料库保留比较入口，对比表迁到独立页面')
    ;['comparison-page', 'comparison-page-heading', 'comparison-table-scroll', 'product-comparison-table', 'product-comparison-row',
      'product-comparison-group-row', 'product-comparison-head', 'product-comparison-different', 'product-comparison-tip'].forEach((className) => {
      assert(productsComparisonWxmlForTheme.includes(className), `产品型号对比页缺少真实类 ${className}`)
    })
    const libraryTypeTabsPosition = productsLibraryWxmlForTheme.indexOf('class="type-tabs"')
    const libraryScrollPosition = productsLibraryWxmlForTheme.indexOf('<scroll-view class="page-scroll"')
    assert(libraryTypeTabsPosition >= 0 && libraryScrollPosition > libraryTypeTabsPosition
      && !productsLibraryWxmlForTheme.slice(libraryScrollPosition).includes('class="type-tabs"')
      && productsLibraryWxmlForTheme.includes('scroll-into-view="{{\'library-top-\' + typeIndex}}"')
      && productsLibraryWxmlForTheme.includes('id="library-top-{{typeIndex}}" class="page-content'),
    '产品资料库四类必须固定在滚动区外，并在切类时将列表滚回顶部')
    const productsLibraryCascadeSource = `${fs.readFileSync(path.join(root, 'styles/theme-page-shared.wxss'), 'utf8')}\n${productsLibraryWxssForTheme}`
    assert(/\.library-page\{[^}]*display:flex;[^}]*height:100vh;[^}]*min-height:0;[^}]*flex-direction:column/.test(productsLibraryWxssForTheme.replace(/\s+/g, ''))
      && /\.library-header\{[^}]*flex:00auto/.test(productsLibraryWxssForTheme.replace(/\s+/g, ''))
      && /\.page-scroll\{[^}]*height:0;[^}]*min-height:0;[^}]*flex:1/.test(productsLibraryWxssForTheme.replace(/\s+/g, '')),
    '产品资料库分类栏未固定，列表未使用独立纵向滚动区')
    assertThemeCascade(productsLibraryCascadeSource, '.type-tab-active', 'background:var(--theme-surface)',
      '产品资料库固定分类栏选中态被共享主题覆盖', { darkOnly: false })
    assert(productsLibraryWxmlForTheme.includes('product-status-{{item.statusKey}}'),
      '产品资料库状态类未使用真实动态绑定')
    assertThemeCascade(
      `${fs.readFileSync(path.join(root, 'styles/theme-page-shared.wxss'), 'utf8')}\n${productsLibraryWxssForTheme}`,
      '.search-input', 'background:transparent', '产品资料库搜索输入框未覆盖共享双 class 深色背景', { darkOnly: true },
    )
    ;['detail-tabs', 'detail-tab', 'detail-tab-active', 'detail-main-panel', 'detail-info-panel', 'detail-cross-reference-panel',
      'product-sheet', 'main-section', 'main-section-title', 'info-section', 'spec-row', 'coverage-row',
      'power-mode', 'camera-view-row', 'camera-main-view', 'camera-view-name', 'main-module-description',
      'section-warning', 'mode-item', 'camera-missing', 'cross-reference-brand', 'cross-reference-single-value',
      'cross-reference-fields', 'cross-reference-field-label', 'cross-reference-field-value', 'not-found'].forEach((className) => {
      assert(productsDetailWxmlForTheme.includes(className), `产品详情缺少真实类 ${className}`)
    })
    assertFinalThemeDeclaration(productsLibraryWxssForTheme, '.type-tabs', 'background:var(--theme-control)', '产品资料库页签容器应使用主题控件表面', ['background:var(--theme-surface)'])
    ;[
      ['.recent-item', 'color:var(--theme-accent-text)'],
      ['.product-status-partial', 'color:var(--theme-warning)'],
      ['.search-clear', 'color:var(--theme-text-secondary)'],
      ['.product-model', 'color:var(--theme-text)'],
      ['.empty-text', 'color:var(--theme-text-secondary)'],
      ['.comparison-toolbar', 'background:var(--theme-surface)'],
      ['.comparison-selection-remove', 'color:var(--theme-text-secondary)'],
    ].forEach(([selector, declaration]) => assertThemeCascade(
      productsLibraryWxssForTheme, selector, declaration, `产品资料库最终 ${selector} 覆盖缺失`, { darkOnly: false },
    ))
    ;[
      ['.comparison-page', 'background:var(--theme-page-bg)'],
      ['.product-comparison-table', 'background:var(--theme-control)'],
      ['.product-comparison-head', 'background:var(--theme-surface)'],
      ['.product-comparison-different .product-comparison-label', 'color:var(--theme-text)'],
    ].forEach(([selector, declaration]) => assertThemeCascade(
      productsComparisonWxssForTheme, selector, declaration, `产品型号对比页最终 ${selector} 覆盖缺失`, { darkOnly: false },
    ))
    const productComparisonDifferenceLabel = productsComparisonWxssForTheme.match(
      /\.product-comparison-different\s+\.product-comparison-label\s*\{[^}]*\}/,
    )?.[0] || ''
    assert(/color:\s*var\(--tx\)/.test(productComparisonDifferenceLabel)
      && /font-weight:\s*(?:6\d{2}|7\d{2}|bold)/.test(productComparisonDifferenceLabel)
      && !/border-left(?:-width)?\s*:/.test(productComparisonDifferenceLabel)
      && !/color:\s*var\(--(?:tw|theme-warning)\)/.test(productComparisonDifferenceLabel)
      && /\.product-comparison-label,\s*\.product-comparison-value\s*\{[^}]*color:\s*var\(--ts\)/s.test(productsComparisonWxssForTheme)
      && /\.product-comparison-value\s*\{[^}]*text-align:\s*right/s.test(productsComparisonWxssForTheme)
      && /\.columns-2\s+\.product-comparison-value\s*\{[^}]*justify-content:\s*center[^}]*text-align:\s*center/s.test(productsComparisonWxssForTheme)
      && /\.product-comparison-row\s*\+\s*\.product-comparison-row\s*\{[^}]*border-top:\s*1rpx\s+solid\s+var\(--td\)/s.test(productsComparisonWxssForTheme),
    '独立产品对比页用文字层级突出差异、双列值居中、通用数值右对齐并保留横向细线')
    const productDetailHeaderWxml = productsDetailWxmlForTheme.slice(0, productsDetailWxmlForTheme.indexOf('class="dmx-import-overlay'))
    assert(productDetailHeaderWxml.includes('class="detail-tabs"')
      && productDetailHeaderWxml.includes('主要参数')
      && productDetailHeaderWxml.includes('wx:if="{{product.detailTabLabel}}"')
      && productDetailHeaderWxml.includes('>{{product.detailTabLabel}}</view>')
      && productDetailHeaderWxml.includes('型号对照')
      && !productDetailHeaderWxml.includes('class="product-header"')
      && !productDetailHeaderWxml.includes('class="hero-title"')
      && !productDetailHeaderWxml.includes('class="hero-category"')
      && !productDetailHeaderWxml.includes('product.summary')
      && !productDetailHeaderWxml.includes('product.statusLabel')
      && !productDetailHeaderWxml.includes('只记录型号关系，不代表参数相同或当前可供货。'),
    '产品详情头部仍显示重复摘要/就绪说明，或型号对照重复解释')
    assert(productsDetailWxmlForTheme.includes('wx:if="{{group.fields.length == 1}}"')
      && productsDetailWxmlForTheme.includes('{{group.fields[0].value}}')
      && productsDetailWxmlForTheme.includes('wx:else class="cross-reference-fields"')
      && productsDetailWxmlForTheme.includes('{{field.label}}')
      && productsDetailWxmlForTheme.includes('{{field.value}}'),
    '型号对照的单值行/多值原标签和原值未分别保留')
    ;[
      ['.detail-tabs', 'background:var(--theme-surface)'],
      ['.detail-tab', 'color:var(--theme-text-secondary)'],
      ['.detail-tab-active', 'color:var(--theme-accent-text)'],
      ['.detail-tab-active', 'border-bottom-color:var(--theme-accent)'],
      ['.spec-label', 'color:var(--theme-text-secondary)'],
      ['.spec-value', 'color:var(--theme-text)'],
      ['.cross-reference-brand', 'color:var(--theme-text)'],
      ['.cross-reference-single-value', 'color:var(--theme-text)'],
      ['.cross-reference-field-label', 'color:var(--theme-text-secondary)'],
      ['.cross-reference-field-value', 'color:var(--theme-text)'],
      ['.section-warning', 'color:var(--theme-warning)'],
      ['.main-action', 'background:var(--theme-primary-fill)'],
      ['.module-action', 'background:var(--theme-primary-fill)'],
      ['.not-found', 'background:var(--theme-surface)'],

    ].forEach(([selector, declaration]) => assertThemeCascade(
      productsDetailWxssForTheme, selector, declaration, `产品详情最终 ${selector} 覆盖缺失`, { darkOnly: false },
    ))
    const productsDetailWxssCompact = productsDetailWxssForTheme.replace(/\s+/g, '')
    const productsLibraryWxssCompact = productsLibraryWxssForTheme.replace(/\s+/g, '')
    assert(!/\.product-list\{[^}]*border(?:-(?:top|bottom))?:/.test(productsLibraryWxssCompact)
      && !/\.product-row\{[^}]*border(?:-(?:top|bottom))?:/.test(productsLibraryWxssCompact)
      && /\.product-row\+\.product-row::before\{[^}]*left:14px;right:14px;height:1rpx;background:var\(--td\)/.test(productsLibraryWxssCompact)
      && !/\.product-sheet\{[^}]*border(?:-(?:top|bottom))?:/.test(productsDetailWxssCompact)
      && !/\.spec-row(?:\+\.spec-row|:last-child)?\{[^}]*border(?:-(?:top|bottom))?:/.test(productsDetailWxssCompact)
      && !/\.spec-row\+\.spec-row::before\{[^}]*border(?:-(?:top|bottom))?:/.test(productsDetailWxssCompact)
      && !/\.main-section,\.info-section\{[^}]*border(?:-(?:top|bottom))?:/.test(productsDetailWxssCompact)
      && !/\.detail-info-panel\.info-section:last-child\{[^}]*border(?:-(?:top|bottom))?:/.test(productsDetailWxssCompact),
    '产品卡片无描边，型号行保留内缩细线，详情常规参数行和分区无逐行分界线')
    assert([
      /\.power-mode\+\.power-mode\{[^}]*border-top:1pxsolidvar\(--theme-divider\)/,
      /\.camera-main-view\+\.camera-main-view\{[^}]*border-top:1pxsolidvar\(--theme-divider\)/,
      /\.camera-view-row\+\.camera-view-row,\.band-row\+\.band-row\{border-top:1pxsolidvar\(--theme-divider\)/,
      /\.cross-reference-row\+\.cross-reference-row\{border-top:1pxsolidvar\(--theme-divider\)/,
    ].every((rule) => rule.test(productsDetailWxssCompact)),
    '产品详情应保留功放、镜头、分频段和型号对照组之间的细分隔')
    assert(!limiterWxssForTheme.includes('.speaker-field') && !splWxssForTheme.includes('.warning-data'),
      '限制器或 SPL 残留未使用深色选择器')
    assert(!ledWxssForTheme.includes('.screen-dimension-value') && !ledWxssForTheme.includes('.screen-size-value')
      && !ledWxssForTheme.includes('.dimension-value'), 'LED 残留未使用深色选择器')
    assert(!dmxWxss.includes('.workspace-card,.universe-card') && !dmxWxss.includes('.channel-card,.fixture-search-sheet'),
      'DMX 残留未使用卡片选择器')
    assert(dmxWxml.includes('fixtureSearchCategories') && dmxWxml.includes('fixture-category-active')
      && dmxWxml.includes('bindtap="selectFixtureCategory"') && dmxWxml.includes('item.count')
      && dmxWxml.includes('fixtureSearchResults') && dmxWxml.includes('fixture.primaryName')
      && dmxWxml.includes('fixture.model') && dmxWxml.includes('fixture.modeText') && dmxWxml.includes('bindtap="selectFixture"'), '当前目录保类别计数、型号/名称/模式及选择入口')
    assert(limiterWxml.includes('class="result-timing"')
      && limiterWxml.includes('class="result-time-grid"')
      && limiterWxml.includes('class="result-time-item"')
      && limiterWxml.includes('class="result-time-label"')
      && /class="[^"]*\bresult-time-value\b[^"]*"/.test(limiterWxml)
      && limiterWxml.includes('class="result-time-source"'),
    '限制器结果时间卡片缺少本轮深色真实结构')
    ;['fixture-category', 'fixture-search-count', 'fixture-search-row', 'fixture-result-name',
      'floating-chips', 'address-chip', 'chip-index', 'floating-check-count',
      'fixture-channel-guide-list', 'fixture-channel-guide-row', 'fixture-channel-guide-detail', 'guide-detail-head'].forEach((className) => {
      assert(dmxWxml.includes(`class="${className}`), `当前 DMX 页面缺少真实类 ${className}`)
    })
    const closeout8SemanticResult = require('./closeout8-contract-regression.cjs').runCloseout8Contracts({ log: false, failFast: true })
    assert.strictEqual(closeout8SemanticResult.failures.length, 0, `Closeout 8 semantic contracts failed: ${JSON.stringify(closeout8SemanticResult.failures)}`)
    assertThemeCascade(limiterWxssForTheme, '.result-timing', 'border-top:1px solid var(--theme-divider)',
      '限幅器时间分组应使用主题分隔线', { darkOnly: false })
    ;[
      ['.result-time-label', 'color:var(--theme-text-secondary)'],
      ['.result-time-value', 'color:var(--theme-text)'],
      ['.result-time-source', 'color:var(--theme-text-secondary)'],
    ].forEach(([selector, declaration]) => assertThemeCascade(
      limiterWxssForTheme, selector, declaration, `限制器 dark 结果区缺少最终 ${selector} 覆盖`,
    ))
    const gainWxssForTheme = fs.readFileSync(path.join(root, 'pages/gain-structure/gain-structure.wxss'), 'utf8')
    assertDarkNoBrightTail(gainWxssForTheme, [
      { selector: '.result-card', forbidden: ['rgba(240,248,255,.92)'] },
      { selector: '.project-row-selected', forbidden: ['background:var(--theme-accent-soft)'] },
    ], '增益结构深色亮色尾部检查')
    assertDarkNoBrightTail(splWxssForTheme, [
      { selector: '.spl-value', forbidden: ['color:#1d1d1f', 'background:#fff'] },
      { selector: '.spl-unit', forbidden: ['color:#1d1d1f', 'background:#fff'] },
    ], 'SPL 数值深色亮色尾部检查')
    assert(/button\.placement-clear-button\{[^}]*background:rgba\(220,55,55,\.08\)[^}]*color:#c63a32/.test(dmxLayoutWxss)
      && hexContrast('#c63a32', '#f5f5f7') >= 4.5,
    '当前灯位图清空操作缺少可读的浅色文字对比度')
    assert(!dmxLayoutWxml.includes('bindtap="openLandscapeLayout"')
      && !dmxLayoutWxml.includes('layout-orientation-button'),
    '已批准退役的横屏入口不得回到正式竖屏页')
    assert(dmxLayoutWxml.includes('bindtouchcancel="onCanvasTouchCancel"'), '正式竖屏灯位图没有绑定触摸取消处理')
    assert(dmxWxml.includes('{{item.channelText}}') && dmxWxml.includes('{{item.name}}')
      && !dmxWxml.includes('actualAddress') && !dmxWxml.includes('actualRangeText')
      && dmxWxml.includes('{{fixtureChannelGuideDetail.channelText}}')
      && dmxWxml.includes('fixtureChannelGuideDetail.ranges')
      && dmxWxml.includes('bindtap="closeFixtureChannelGuideDetail"')
      && dmxWxml.includes('bindtap="onUserCloseFixtureChannelGuide"')
      && dmxWxml.includes('{{range.range}}') && dmxWxml.includes('range.description')
      && !/guideMatchText|guideSliderValue|onGuideValueInput|range\.hit/.test(dmxWxml),
    '通道表须按通道显示只读数值范围与功能，并能返回地址码')
    assert(/\.fixture-channel-guide-row[^{]*\{[^}]*min-height:44px/.test(dmxWxss)
      && /<scroll-view[^>]*class="fixture-channel-guide-scroll"[^>]*scroll-y/.test(dmxWxml)
      && /<scroll-view[^>]*class="fixture-channel-guide-detail[^>]*scroll-y/.test(dmxWxml),
    '通道按钮须可触摸，列表和详情须能独立滚动')
    assert(/<view(?=[^>]*class="address-chip )(?=[^>]*data-stable-id="{{chip.stableId}}")(?=[^>]*bindtap="toggleFixtureCheck")(?=[^>]*catchlongpress="stopPropagation")[^>]*>/.test(dmxWxml)
      && dmxWxml.includes('{{chip.addressText}}') && dmxWxml.includes('{{index + 1}}')
      && dmxWxml.includes('{{floatingGroup.checkedCount}}/{{floatingGroup.fixtureCountValue}}')
      && dmxWxml.includes('{{group.checkedCount}}/{{group.fixtureCountValue}}')
      && dmxWxml.includes('{{totalCheckedCount}}/{{totalFixtureCount}}'),
    '各层核对计数须可见，首地址按稳定 ID 点按核对，长按不得打开通道表')
    assert(/\.fixture-search-row-selected\s*\{[^}]*background:\s*var\(--control\)/s.test(dmxWxss)
      && !/\.fixture-search-row:active\s*,\s*\.fixture-search-row-selected/.test(dmxWxss),
      '型号选择弹层选中行使用随主题变化的中性表面')
    // Current Page overlay/style, placement, CAS, save/retry and export lifecycle contracts are registered in focused suites below.
    let cameraCanvasDrawCount = 0
    let cameraCanvasQueryCount = 0
    const cameraCanvasContext = new Proxy({}, {
      get: (target, key) => {
        if (key in target) return target[key]
        if (key === 'clearRect') return () => { cameraCanvasDrawCount += 1 }
        return () => {}
      },
      set: (target, key, value) => {
        target[key] = value
        return true
      },
    })
    const cameraCanvasNode = { getContext: () => cameraCanvasContext }
    wx.createSelectorQuery = () => {
      const query = {
        in: () => query,
        select: (selector) => {
          if (selector === '#cameraFovCanvas') cameraCanvasQueryCount += 1
          return query
        },
        fields: () => query,
        exec: (callback) => callback([{ node: cameraCanvasNode, width: 330, height: 350 }]),
      }
      return query
    }
    wx.getWindowInfo = () => ({ pixelRatio: 3 })
    const cameraPage = loadPage('pages/camera/camera.js')
    assertWxmlHandlers(cameraPage, 'pages/camera/camera.wxml')
    const cameraWxml = expandWxmlIncludes('pages/camera/camera.wxml')
    const cameraWxss = fs.readFileSync(path.join(root, 'pages/camera/camera.wxss'), 'utf8')
    const cameraJsSource = fs.readFileSync(path.join(root, 'pages/camera/camera.js'), 'utf8')
    assert(!/<(?:view|text)[^>]*class="[^"]*(?:page-header|page-title)/.test(cameraWxml),
      'V3 摄像机页面不应显示单独的页面标题；无障碍 aria-label 可以保留标题文本')
    assert(cameraWxml.includes('aria-label="摄像机安装计算"'),
      '摄像机页面滚动区域应保留可访问名称')
    assert(cameraWxml.includes('<canvas type="2d" id="cameraFovCanvas"'))
    assert(!cameraWxml.includes('安装后转向'), '摄像机页面仍保留旧云台文案')
    assert(!cameraWxml.includes('canvas-id="cameraFovCanvas"'),
      '摄像机安装示意图回退到会在真机滚动中错位的旧版 Canvas')
    assert(cameraWxml.includes('bindtap="generateResultReportImage"')
      && cameraWxml.includes('canvas-id="resultReportCanvas"')
      && cameraWxml.includes('bindtap="shareResultReportImage"')
      && cameraWxml.includes('bindtap="saveResultReportImage"'),
    '摄像机结果长图入口或预览动作不完整')
    assert(!cameraWxml.includes('镜头变焦端点'), '长焦端仍作为安装距离选项显示')
    assert(cameraWxml.includes('id="cameraInputCard" class="card camera-input-card"'), '摄像机输入项未合并到统一卡片')
    assert(cameraWxml.includes('水平距离从镜头中心量到实际拍摄区前沿；区域按宽度中心线居中。')
      && cameraWxml.includes('水平距离从镜头中心量到目标平面。'),
    '摄像机输入提示应分别说明地面和目标平面的水平距离参考')
    assert(!cameraWxml.includes('cameras[') && !cameraWxml.includes('cameras.length'),
      '摄像机 WXML 仍直接引用未暴露到页面 data 的完整产品库')
    assert(cameraWxml.includes('id="cameraResultHero" class="camera-result-screen"'), '摄像机主结果屏缺少常显结果区')
    assert(cameraWxml.includes('id="cameraFovCanvas"')
      && cameraWxml.includes('统一正交三维示意')
      && cameraJsSource.includes("renderPreviewAtSize(context, result, width, height, 'spatial', this.data.theme)"),
    '摄像机结果屏应展示当前统一正交三维示意并调用空间渲染器')
    const cameraRailStart = cameraWxml.indexOf('id="cameraResultRail"')
    const cameraHeroStart = cameraWxml.indexOf('id="cameraResultHero"')
    const cameraRail = cameraWxml.slice(cameraRailStart, cameraHeroStart)
    assert(cameraRailStart >= 0 && cameraHeroStart > cameraRailStart
      && cameraWxml.includes('id="cameraResultPane" class="camera-result-pane"'),
    '摄像机结果操作栏未覆盖在结果面板内并先于结果图')
    ;[
      ['cameraReset', 'resetToDefaults'],
      ['cameraShare', 'generateResultReportImage'],
      ['cameraFavorite', 'toggleCurrentFavorite'],
      ['cameraProject', 'saveToActiveProject'],
    ].forEach(([id, handler]) => {
      assert(new RegExp(`<button id="${id}" class="camera-action-button"(?=[^>]*bindtap="${handler}")[^>]*>`).test(cameraRail),
        `摄像机结果操作栏缺少 ${id}/${handler}`)
    })
    assert.strictEqual((cameraRail.match(/<button id="camera(?:Reset|Share|Favorite|Project)"/g) || []).length, 4,
      '摄像机 overlay rail 应恰有 reset/share/favorite/project 四个动作')
    const cameraActionStyle = cameraWxss.replace(/\s+/g, '')
    assert(cameraRail.includes('class="camera-result-rail result-actions ')
      && /\.page-root\.result-actions\{[^}]*position:absolute;[^}]*right:12px/.test(resultActionsCss),
      '摄像机操作 rail 应浮在结果图右侧')
    assert(/button\.camera-action-button\{[^}]*width:44px;[^}]*height:44px;[^}]*border-radius:50%/.test(cameraActionStyle),
      '摄像机 overlay 操作按钮应为 44px 圆形触控目标')
    let cameraScreenMarginRight = null
    const splitCssValues = (value) => {
      const values = []
      let depth = 0
      let current = ''
      for (const character of value.trim()) {
        if (character === '(') depth += 1
        else if (character === ')') depth = Math.max(0, depth - 1)
        if (/\s/.test(character) && depth === 0) {
          if (current) values.push(current)
          current = ''
        } else {
          current += character
        }
      }
      if (current) values.push(current)
      return values
    }
    ;[...cameraWxss.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selectors]) => selectors.split(',').some((selector) => selector.trim() === '.camera-result-screen'))
      .forEach(([, , declarations]) => declarations.split(';').forEach((item) => {
        const separator = item.indexOf(':')
        if (separator < 0) return
        const property = item.slice(0, separator).trim()
        const value = item.slice(separator + 1).replace(/!important\s*$/, '').trim()
        if (property === 'margin-right') {
          cameraScreenMarginRight = value
        } else if (property === 'margin') {
          const values = splitCssValues(value)
          if (values.length >= 1 && values.length <= 4) {
            cameraScreenMarginRight = values.length === 1 ? values[0] : values[1]
          }
        }
      }))
    assert(['0', '0px', '0rpx'].includes(cameraScreenMarginRight),
      '摄像机主图不应为 rail 让出一列并偏离居中布局')
    const cameraCanvasTag = cameraWxml.match(/<canvas type="2d" id="cameraFovCanvas"[^>]*>/)
    assert(cameraCanvasTag
      && cameraCanvasTag[0].includes('{{result.distanceReferenceText}}')
      && cameraCanvasTag[0].includes('{{result.presentationDistanceText}}')
      && cameraCanvasTag[0].includes('{{result.heightDisplayLabel}}')
      && cameraCanvasTag[0].includes('{{result.presentationHeightText}}')
      && cameraCanvasTag[0].includes('{{result.presentationPitchLabel}}')
      && cameraCanvasTag[0].includes('{{result.presentationStatusText}}'),
    '摄像机全屏主图的无障碍名称应绑定最终展示距离、高度、俯角和状态')
    assert(!cameraWxml.includes('光学几何估算'), '摄像机结果仍显示重复的估算性质说明')
    assert(!cameraWxml.includes('区域中心距摄像机'), '摄像机结果仍显示区域中心与远沿距离说明')
    assert(cameraWxml.indexOf('id="cameraResultHero"') < cameraWxml.indexOf('id="cameraInputCard"'),
      '摄像机主结果图未出现在输入卡之前')
    ;[
      'cameraSourceTabs', 'cameraCustomPanel', 'cameraCopySummary', 'cameraCopyFull',
      'cameraResultTail', 'cameraDetailsContent', 'camera-details-card',
      'camera-formula-equation', 'camera-geometry-section', 'camera-primary-results',
      'camera-copy-actions',
    ].forEach((marker) => assert(!cameraWxml.includes(marker), `V3 摄像机界面仍包含已移除的 UI：${marker}`))
    assert(!cameraWxml.includes('bindtap="copyResult"')
      && !cameraWxml.includes('bindtap="copyInstallSummary"')
      && !cameraWxml.includes('bindtap="toggleCalculationDetails"')
      && !cameraWxml.includes('wx:for="{{result.calculationRows}}"'),
    '摄像机页面不应再显示单独复制或推导详情控件')
    const cameraInitializationSetData = cameraPage.setData
    let cameraInitializationSetDataCount = 0
    cameraPage.setData = function countCameraInitializationSetData(value, callback) {
      cameraInitializationSetDataCount += 1
      return cameraInitializationSetData.call(this, value, callback)
    }
    cameraPage.onLoad()
    cameraPage.setData = cameraInitializationSetData
    cameraPage.onShow()
    assert.strictEqual(cameraPage.data.cameraCount, 26, '摄像机选择器数量展示不正确')
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-6124HK', '摄像机初始化型号展示不正确')
    assert.strictEqual(cameraPage.getRecordLookupPayload().module, 'camera')
    let unchangedCameraSetDataCount = 0
    cameraPage.setData = function countUnchangedCameraSetData(value, callback) {
      unchangedCameraSetDataCount += 1
      return cameraInitializationSetData.call(this, value, callback)
    }
    cameraPage.onSceneModeTap({ currentTarget: { dataset: { index: cameraPage.data.sceneModeIndex } } })
    cameraPage.setData = cameraInitializationSetData
    assert.strictEqual(unchangedCameraSetDataCount, 0,
      'Repeatedly selecting the active camera option still recalculates and updates the view')
    assert.strictEqual(cameraInitializationSetDataCount, 1, '摄像机页面初始化仍执行多次视图提交')
    assert(cameraCanvasDrawCount > 0, '摄像机主结果屏出现后未绘制安装示意图')
    assert.strictEqual(cameraCanvasQueryCount, 1, '摄像机 Canvas 初始化查询次数异常')
    const initialCameraCanvasDrawCount = cameraCanvasDrawCount
    assert.equal(typeof cameraPage.toggleCalculationDetails, 'undefined',
      'V3 摄像机界面不应保留已移除的推导详情切换控制器')
    assert.equal(typeof cameraPage.copyInstallSummary, 'undefined',
      'V3 摄像机界面不应保留独立安装摘要复制入口')
    assert.equal(typeof cameraPage.copyResult, 'undefined',
      'V3 摄像机界面不应保留独立完整公式复制入口')
    assert(!Object.prototype.hasOwnProperty.call(cameraPage.data, 'cameras'),
      '摄像机完整产品库仍被放入页面 data')
    const originalSetTimeoutForCameraClose = global.setTimeout
    const originalClearTimeoutForCameraClose = global.clearTimeout
    let cameraCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForCameraClose(callback, delay, ...args)
      cameraCloseTimer = { callback, args }
      return cameraCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === cameraCloseTimer) {
        cameraCloseTimer = null
        return
      }
      return originalClearTimeoutForCameraClose(timer)
    }
    const completeCameraCloseAnimation = () => {
      assert(cameraCloseTimer, '摄像机选择后未安排退出动画计时器')
      const timer = cameraCloseTimer
      cameraCloseTimer = null
      timer.callback(...timer.args)
    }
    cameraPage.openCameraSelector()
    assert.strictEqual(cameraPage.data.selectorItems.length, 26, '摄像机选择器未加载完整可选库')
    assert(cameraPage.data.selectorItems.every((item) => !item.views && !item.source),
      '摄像机完整产品参数仍被传入视图层')
    const defaultCameraIndex = cameraPage.data.selectorItems.findIndex((item) => item.model === 'TV-6124HK')
    cameraPage.selectCamera({ currentTarget: { dataset: { index: defaultCameraIndex } } })
    completeCameraCloseAnimation()
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-6124HK', '选择摄像机后型号展示未同步')
    if (cameraPage.data.viewOptions.length > 1) {
      cameraPage.onViewTap({ currentTarget: { dataset: { index: 1 } } })
      assert.strictEqual(cameraPage.data.selectedMountLabel, cameraPage.data.viewOptions[1].mountLabel,
        '切换摄像机视角后安装方式展示未同步')
      assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-6124HK', '切换视角后型号展示发生漂移')
    }
    cameraPage.onFieldInput({ currentTarget: { dataset: { field: 'groundWidthText' } }, detail: { value: '0' } })
    cameraPage.onFieldBlur()
    assert.strictEqual(cameraPage.data.result, null, '摄像机非法输入后仍保留无效结果')
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-6124HK', '摄像机非法输入后丢失所选型号展示')
    cameraPage.onFieldInput({ currentTarget: { dataset: { field: 'groundWidthText' } }, detail: { value: '6' } })
    cameraPage.onFieldBlur()
    assert.strictEqual(cameraCanvasQueryCount, 2, '无效输入清除结果后重新计算没有重建 Canvas 缓存')
    assert(cameraCanvasDrawCount > initialCameraCanvasDrawCount, '摄像机参数恢复有效后没有重绘示意图')
    assert.strictEqual(cameraPage.data.result.displayModel, 'TV-6124HK')
    assert.strictEqual(cameraPage.data.result.sceneMode, 'ground')
    assert.strictEqual(cameraPage.data.result.framingVersion, 2)
    assert.strictEqual(cameraPage.data.result.cameraSetbackMeters, 4.65)
    assert.strictEqual(cameraPage.data.result.primaryDistanceMeters, 4.65)
    assert(Math.abs(cameraPage.data.result.calculationDistanceMeters - 4.653141850232092) < 1e-12,
      '默认 v2 求解距离应保留完整精度')
    assert.strictEqual(cameraPage.data.result.presentedMinimumDistanceMeters, 4.66)
    assert.strictEqual(cameraPage.data.result.presentationDistanceText, '4.66 m')
    assert.strictEqual(cameraPage.data.result.cameraHeightMeters, 2.3)
    assert.strictEqual(cameraPage.data.result.presentationHeightText, '2.30 m')
    assert.strictEqual(cameraPage.data.result.presentationPitchLabel, '俯角 14.8°')
    assert.strictEqual(cameraPage.data.result.presentationStatusText, cameraPage.data.result.calculationConclusion)
    assert.strictEqual(cameraPage.data.result.distanceMeaning, '当前模型下理论最小距离')
    assert.deepStrictEqual(cameraPage.data.result.calculationRows, [
      {
        title: '确定真实目标边界',
        formula: '场地纵深保持输入值，投影目标各角点到相机取景截面',
        substitution: '宽 6 m，纵深 4 m',
        value: '使用镜头中心与俯仰基底',
      },
      {
        title: '加入取景余量',
        formula: '投影包络总宽、总高分别 × (1 + 余量)，两侧均分',
        substitution: '1 + 10%',
        value: '每侧 5%',
      },
      {
        title: '求解前沿退距',
        formula: '扩张后的水平、垂直投影包络同时位于镜头视场角内',
        substitution: '镜头高 2.30 m，俯角 14.8°；水平 71°，垂直 42.7°',
        value: '4.66 m',
      },
    ])
    assert.strictEqual(cameraPage.data.result.calculationVisual.horizontalBarPercent, 100)
    assert.strictEqual(cameraPage.data.result.calculationVisual.verticalBarPercent, 100)
    assert.strictEqual(cameraPage.data.result.calculationVisual.limitingAxisLabel, '水平下限处垂直校核通过')
    assert.strictEqual(cameraPage.data.result.calculationVisual.hasDepthMargin, false)
    assert(!Object.prototype.hasOwnProperty.call(cameraPage.getPreferences(), 'endpoint'),
      '摄像机新记录仍保存已取消的长焦端点字段')
    const originalCameraSetData = cameraPage.setData
    let cameraCalculationSetDataCount = 0
    cameraPage.setData = function setDataWithCount(value, callback) {
      cameraCalculationSetDataCount += 1
      originalCameraSetData.call(this, value, callback)
    }
    cameraPage.calculate()
    cameraPage.setData = originalCameraSetData
    assert.strictEqual(cameraCalculationSetDataCount, 1, '未变化的收藏状态仍触发重复 setData')
    assert.strictEqual(cameraCanvasQueryCount, 2, '重复计算时重新查询或创建了 Canvas')
    cameraPage.onFieldInput({
      currentTarget: { dataset: { field: 'groundWidthText' } },
      detail: { value: '7' },
    })
    assert.strictEqual(cameraPage.data.result.widthMeters, 6, '输入事件未经过合并计算')
    cameraPage.onFieldBlur()
    assert.strictEqual(cameraPage.data.result.widthMeters, 7, '输入结束后未立即刷新计算')
    cameraPage.onFieldInput({
      currentTarget: { dataset: { field: 'groundWidthText' } },
      detail: { value: '6' },
    })
    cameraPage.onFieldBlur()
    assert.strictEqual(cameraCanvasQueryCount, 2, '输入刷新时未复用 Canvas')
    const groundCameraText = cameraPage.getResultText()
    assert(groundCameraText.includes('摄像机安装反算｜地面区域'))
    assert(groundCameraText.includes('摄像机距区域前沿：4.66 m'))
    assert(groundCameraText.includes('建议镜头中心高度：2.30 m'))
    assert.strictEqual(cameraPage.data.result.presentationAimText, '向下 14.8°')
    assert.strictEqual(cameraPage.data.result.mountType, 'ptz', '默认 TV-6124HK 安装结构应为机械云台')
    assert.strictEqual(cameraPage.data.result.mountLabel, '机械云台')
    assert.strictEqual(cameraPage.data.result.aimLabel, '机械云台水平与俯仰')
    assert(groundCameraText.includes('机械云台水平与俯仰：向下 14.8°'),
      'PTZ v2 report text must retain the approved displayed aim and direction')
    assert(groundCameraText.includes('计算结论：当前展示的距离、高度与俯仰组合通过模型双轴校核；实际安装仍需现场复核。'),
      'current v2 result text must identify the complete displayed tuple and site-review limit')
    assert(groundCameraText.includes('展示状态：当前展示的距离、高度与俯仰组合通过模型双轴校核；实际安装仍需现场复核。'),
      'current v2 status text must match its displayed tuple')
    assert(groundCameraText.includes('安装点位统一按广角端计算'))
    assert(groundCameraText.includes('计算过程：'))
    assert(groundCameraText.includes('扩张后的水平、垂直投影包络同时位于镜头视场角内'))
    assert(groundCameraText.includes('镜头高 2.30 m，俯角 14.8°；水平 71°，垂直 42.7°'))
    assert(!groundCameraText.includes('max(Dₕ, Dᵥ)'), 'camera result should describe the constrained vertical check rather than independent max distance')
    const groundCameraPayload = cameraPage.getRecordPayload()
    assert.strictEqual(groundCameraPayload.resultText, groundCameraText,
      'camera record payload must retain the same complete v2 presentation text')
    let cameraReportExportCount = 0
    let exportedCameraReport = null
    const cameraReportTextLines = []
    const cameraReportContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'fillText') return (text) => { cameraReportTextLines.push(String(text)) }
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'resultReportCanvas')
      return cameraReportContext
    }
    wx.canvasToTempFilePath = (options) => {
      cameraReportExportCount += 1
      exportedCameraReport = options
      options.success({ tempFilePath: 'temp://camera-result.png' })
    }
    wx.showLoading = () => {}
    wx.hideLoading = () => {}
    cameraPage.generateResultReportImage()
    assert.strictEqual(cameraPage.data.resultReportImagePath, 'temp://camera-result.png')
    assert.strictEqual(cameraPage.data.resultReportPreviewVisible, true)
    assert(cameraReportTextLines.some((text) => text.includes('4.66 m')), 'camera report omitted the v2 displayed distance')
    assert(cameraReportTextLines.some((text) => text.includes('2.30 m')), 'camera report omitted the v2 displayed height')
    assert(cameraReportTextLines.some((text) => text.includes('向下 14.8°')), 'camera report omitted the v2 displayed pitch')
    assert(exportedCameraReport.destWidth <= 1500 && exportedCameraReport.destHeight <= 4096,
      '摄像机结果图导出尺寸超过安全上限')
    cameraPage.closeResultReportPreview()
    const previousCameraGetFileSystemManager = wx.getFileSystemManager
    let cameraReportCacheAccessPath = ''
    wx.getFileSystemManager = () => ({ access: ({ path, success }) => {
      cameraReportCacheAccessPath = path
      success()
    } })
    cameraPage.generateResultReportImage()
    assert.strictEqual(cameraReportExportCount, 1, '相同摄像机结果没有复用已生成图片')
    assert.strictEqual(cameraReportCacheAccessPath, 'temp://camera-result.png',
      '摄像机缓存复用未校验本地图片路径')
    if (previousCameraGetFileSystemManager === undefined) delete wx.getFileSystemManager
    else wx.getFileSystemManager = previousCameraGetFileSystemManager
    cameraPage.onSceneModeTap({ currentTarget: { dataset: { index: 1 } } })
    assert.strictEqual(cameraPage.data.resultReportImagePath, '', '摄像机参数变化后仍沿用旧结果图片')
    cameraPage.generateResultReportImage()
    assert.strictEqual(cameraReportExportCount, 2, '摄像机参数变化后未重新生成结果图片')
    delete wx.createCanvasContext
    delete wx.canvasToTempFilePath
    delete wx.showLoading
    delete wx.hideLoading
    assert.strictEqual(cameraPage.data.result.sceneMode, 'plane')
    assert.strictEqual(cameraPage.data.result.distanceMeters, 4.63)
    const planeCameraText = cameraPage.getResultText()
    assert(planeCameraText.includes('摄像机安装反算｜垂直平面'))
    assert(planeCameraText.includes('摄像机距目标平面：4.63 m'))
    cameraPage.onSceneModeTap({ currentTarget: { dataset: { index: 0 } } })
    cameraPage.openCameraSelector()
    const fixedCameraIndex = cameraPage.data.selectorItems.findIndex((item) => item.model === 'TS-0663JP')
    cameraPage.selectCamera({ currentTarget: { dataset: { index: fixedCameraIndex } } })
    completeCameraCloseAnimation()
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TS-0663JP', '切换固定安装摄像机后型号展示未同步')
    assert.strictEqual(cameraPage.data.result.mountLabel, '电子云台（固定安装）')
    assert.strictEqual(cameraPage.data.result.requiresInitialAim, true)
    assert(cameraPage.data.result.aimValue.includes('向下'))
    cameraPage.openCameraSelector()
    const multiViewCameraIndex = cameraPage.data.selectorItems.findIndex((item) => item.model === 'TS-0650JSM')
    cameraPage.selectCamera({ currentTarget: { dataset: { index: multiViewCameraIndex } } })
    completeCameraCloseAnimation()
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TS-0650JSM', '切换多视角摄像机后型号展示未同步')
    assert(cameraPage.data.viewOptions.length > 1, '多视角摄像机测试样本未提供多个视角')
    cameraPage.onViewTap({ currentTarget: { dataset: { index: 1 } } })
    assert.strictEqual(cameraPage.data.selectedMountLabel, getCameraMountLabel(findByModel(cameras, 'TS-0650JSM'), 1),
      '多视角摄像机切换视角后安装方式展示未同步')
    cameraPage.openCameraSelector()
    const fixedHorizontalCameraIndex = cameraPage.data.selectorItems.findIndex((item) => item.model === 'TV-6124UK')
    cameraPage.selectCamera({ currentTarget: { dataset: { index: fixedHorizontalCameraIndex } } })
    completeCameraCloseAnimation()
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-6124UK', '切换水平视场摄像机后型号展示未同步')
    assert.strictEqual(cameraPage.data.result.mountLabel, '固定式/枪机')
    assert.strictEqual(cameraPage.data.result.horizontalOnly, true)
    assert.strictEqual(cameraPage.data.result.requiresInitialAim, true)
    cameraPage.openCameraSelector()
    const horizontalCameraIndex = cameraPage.data.selectorItems.findIndex((item) => item.model === 'TV-MU650X')
    cameraPage.selectCamera({ currentTarget: { dataset: { index: horizontalCameraIndex } } })
    completeCameraCloseAnimation()
    assert.strictEqual(cameraPage.data.selectedCamera.model, 'TV-MU650X', '切换水平预估摄像机后型号展示未同步')
    assert.strictEqual(cameraPage.data.result.horizontalOnly, true)
    assert(cameraPage.data.result.distanceMeaning.includes('非完整安装距离'))
    assert(cameraPage.getResultText().includes('垂直未校核'))
    global.setTimeout = originalSetTimeoutForCameraClose
    global.clearTimeout = originalClearTimeoutForCameraClose
    assert.strictEqual(cameraPage.getPreferences().sourceMode, 'library',
      'camera page preferences must remain library-bound after selecting a catalog camera')
    delete wx.createSelectorQuery
    delete wx.getWindowInfo

    const legacyProject = recordsApi.createProject('Release legacy project')
    const project = recordsApi.createProject('Release selected project')
    const legacyActiveKey = 'audioTool.activeProject.v1'
    assert(legacyProject && project)
    assert.strictEqual(recordsApi.setActiveProject(legacyProject.id).id, legacyProject.id,
      'the legacy setter remains available for compatibility')
    const legacyKeyValueBeforeSave = storage.get(legacyActiveKey)
    const legacyKeyWritesBeforeSave = storageWriteCounts.get(legacyActiveKey) || 0
    const previousGetCurrentPages = global.getCurrentPages
    const previousSplPageVisibility = splPage._pageVisible
    splPage._pageVisible = true
    global.getCurrentPages = () => [splPage]
    const previousSplSetTimeoutForProject = global.setTimeout
    const previousSplClearTimeoutForProject = global.clearTimeout
    const projectTimers = []
    global.setTimeout = (callback, delay) => {
      const timer = { callback, delay, cleared: false }
      projectTimers.push(timer)
      return timer
    }
    global.clearTimeout = (timer) => { if (timer) timer.cleared = true }
    const writesBeforeProjectSelection = storageWriteCount
    const recordsBeforeProjectSelection = recordsApi.getRecords().length
    assert.strictEqual(splPage.openProjectSheet(), true, 'saving a result must open the project chooser')
    assert.strictEqual(storageWriteCount, writesBeforeProjectSelection,
      'opening the project chooser must not save the result')
    assert.strictEqual(recordsApi.getRecords().length, recordsBeforeProjectSelection,
      'the result must remain unsaved until a project is selected')
    assert.strictEqual(recordsApi.getProjectRecords(project.id).length, 0)
    assert(splPage.data.projectItems.some((item) => item.id === project.id))
    assert(splPage.data.projectItems.some((item) => item.id === legacyProject.id))
    assert(splPage.data.projectItems.every((item) => !Object.hasOwn(item, 'isActive')),
      'the project chooser lists targets without binding a legacy current-project state')
    assert.strictEqual(splPage.chooseProject({ currentTarget: { dataset: { id: project.id } } }), true)
    assert.strictEqual(splPage.data.projectStep, 'details')
    assert.strictEqual(splPage.data.projectTargetId, project.id)
    assert.strictEqual(storageWriteCount, writesBeforeProjectSelection,
      'choosing a project must not save before the explicit configuration confirmation')
    assert.strictEqual(recordsApi.getRecords().length, recordsBeforeProjectSelection)
    assert.strictEqual(splPage.closeProjectSheet(), true, 'canceling the project sheet must close it')
    const projectCloseTimer = projectTimers.find((timer) => timer.delay === 320 && !timer.cleared)
    assert(projectCloseTimer, 'project sheet close must retain its close lifecycle')
    projectCloseTimer.callback()
    assert.strictEqual(storageWriteCount, writesBeforeProjectSelection,
      'canceling before explicit save must not write the result')
    assert.strictEqual(recordsApi.getRecords().length, recordsBeforeProjectSelection)
    assert.strictEqual(recordsApi.getProjectRecords(project.id).length, 0)

    assert.strictEqual(splPage.openProjectSheet(), true)
    assert.strictEqual(splPage.data.projectStep, 'details')
    assert.strictEqual(splPage.data.projectTargetId, project.id,
      'the previous user-selected target must be restored without writing a record')
    assert.strictEqual(storageWriteCount, writesBeforeProjectSelection)
    assert.strictEqual(recordsApi.getRecords().length, recordsBeforeProjectSelection)
    const saveConfirmationAccepted = splPage.saveProjectConfiguration()
    assert.strictEqual(saveConfirmationAccepted, true, 'explicit project configuration confirmation must save')
    const recordsAfterProjectConfirmation = recordsApi.getRecords().length
    assert.strictEqual(recordsAfterProjectConfirmation, recordsBeforeProjectSelection + 1,
      'confirming the project save must create one canonical record')
    assert.strictEqual(splPage.saveProjectConfiguration(), false,
      'a second confirmation after the save must not save a duplicate record')
    assert.strictEqual(recordsApi.getRecords().length, recordsAfterProjectConfirmation)
    global.setTimeout = previousSplSetTimeoutForProject
    global.clearTimeout = previousSplClearTimeoutForProject
    if (previousGetCurrentPages === undefined) delete global.getCurrentPages
    else global.getCurrentPages = previousGetCurrentPages
    if (previousSplPageVisibility === undefined) delete splPage._pageVisible
    else splPage._pageVisible = previousSplPageVisibility
    assert(recordsApi.getProjectRecords(project.id).length > 0)
    assert.strictEqual(recordsApi.getProjectRecords(legacyProject.id).length, 0,
      'the result must be saved only to the explicitly selected project')
    assert.strictEqual(storage.get(legacyActiveKey), legacyKeyValueBeforeSave,
      'explicit project selection leaves the historical raw key unchanged')
    assert.strictEqual(storageWriteCounts.get(legacyActiveKey) || 0, legacyKeyWritesBeforeSave,
      'project selection and record saving never write the historical raw key')
    assert.strictEqual(recordsApi.getActiveProject().id, legacyProject.id,
      'the retained legacy getter remains available without driving project selection')
    storage.set('audioTool.records.v1', [
      ...storage.get('audioTool.records.v1'),
      {
        id: 'legacy-recent-record',
        module: 'spl',
        title: '旧版最近记录',
        summary: '升级时应自动清理',
        preferences: { legacy: true },
        resultText: '旧版普通历史',
        favorite: false,
        projectIds: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ])
    storage.set('audioTool.projects.v1', storage.get('audioTool.projects.v1').map(({ roomLengthText, ...item }) => item))
    storage.set('audioTool.storageSchemaVersion', 1)
    assert.strictEqual(recordsApi.getProjects()[0].roomLengthText, '')
    assert.strictEqual(storage.get('audioTool.storageSchemaVersion'), recordsApi.STORAGE_SCHEMA_VERSION)
    assert(!recordsApi.getRecords().some((record) => record.id === 'legacy-recent-record'))
    assert.strictEqual(recordsApi.getProjectRecords(project.id).length, 1)
    const migratedLegacyRecent = recordsApi.getRecoveryEntries().find((entry) => entry.kind === 'legacy-recent'
      && entry.snapshot?.id === 'legacy-recent-record')
    assert(migratedLegacyRecent, '旧版最近记录应进入可恢复区，而不是被静默丢弃')
    const limiterPayload = limiterPage.getRecordPayload()
    recordsApi.addRecordToProject(limiterPayload, project.id)
    assert.strictEqual(recordsApi.getProjectRecords(project.id).length, 2)
    const legacyKeyReadsBeforeSnapshot = storageReadCounts.get(legacyActiveKey) || 0
    const workspaceSnapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
    assert.strictEqual(workspaceSnapshot.projects.length, 2)
    assert.strictEqual(workspaceSnapshot.activeProject, null)
    assert.strictEqual(storageReadCounts.get(legacyActiveKey) || 0, legacyKeyReadsBeforeSnapshot,
      'the new workspace snapshot neither reads nor resolves the historical active-project key')
    assert.strictEqual(workspaceSnapshot.records.length, recordsApi.getRecords().length)
    const originalSetStorageSync = wx.setStorageSync
    const limiterRecordBeforeFailure = recordsApi.getRecordByPayload(limiterPayload)
    wx.setStorageSync = (key, value) => {
      if (key === 'audioTool.projects.v1') throw new Error('simulated project storage failure')
      originalSetStorageSync(key, value)
    }
    assert.strictEqual(recordsApi.removeRecordFromProject(limiterRecordBeforeFailure.id, project.id), false)
    assert(recordsApi.getProjectRecords(project.id).some((record) => record.id === limiterRecordBeforeFailure.id),
      '项目更新时间写入失败后，记录归属没有回滚')
    wx.setStorageSync = (key, value) => {
      if (key === 'audioTool.activeProject.v1') throw new Error('simulated active project storage failure')
      originalSetStorageSync(key, value)
    }
    assert.strictEqual(recordsApi.setActiveProject(project.id), null,
      '当前项目写入失败时仍返回设置成功')
    wx.setStorageSync = originalSetStorageSync
    assert.strictEqual(recordsApi.restoreRecord(recordsApi.getRecordByPayload(limiterPayload)), '/pages/limiter/limiter')
    const recordStorageReads = storageReadCounts.get('audioTool.records.v1') || 0
    recordsApi.getRecordByPayload(limiterPayload)
    recordsApi.getRecordByPayload(limiterPayload)
    assert.strictEqual(storageReadCounts.get('audioTool.records.v1') || 0, recordStorageReads,
      'Repeated favorite lookups should reuse the normalized record index instead of reading storage')
    const persistentRecordCount = recordsApi.getRecords().length
    for (let index = 0; index < 25; index += 1) {
      const transientRecord = recordsApi.saveRecord({
        module: 'spl',
        title: `测试记录 ${index}`,
        summary: '普通计算不应自动保存',
        preferences: { testIndex: index },
        resultText: `测试结果 ${index}`,
      })
      assert.strictEqual(transientRecord, null)
    }
    const storedRecords = recordsApi.getRecords()
    assert.strictEqual(storedRecords.length, persistentRecordCount)
    assert(storedRecords.every((record) => record.projectIds.length), '持久计算记录必须保留明确项目归属')
    const favoriteSnapshots = recordsApi.getFavorites()
    const limiterFavorite = favoriteSnapshots.find((favorite) => favorite.module === 'limiter')
    assert(limiterFavorite && limiterFavorite.id.startsWith('favorite-'), '收藏应保存为独立且稳定编号的快照')
    assert(!storedRecords.some((record) => record.id === limiterFavorite.id || record.favorite === true),
      '独立收藏快照不得伪装成项目计算记录')

    assert.deepStrictEqual(
      appConfig.tabBar.list.map((item) => item.pagePath),
      ['pages/tools/tools', 'pages/projects/projects', 'pages/index/index'],
    )
    assert.deepStrictEqual(
      appConfig.tabBar.list.map((item) => item.text),
      ['工具', '项目', '依据'],
      '主导航顺序应与工具、项目、依据一致',
    )
    const tabThemeConfig = JSON.parse(fs.readFileSync(path.join(root, 'theme.json'), 'utf8'))
    appConfig.tabBar.list.forEach((item) => {
      const resolveThemePath = (value) => tabThemeConfig.light[value.slice(1)]
      assert(fs.existsSync(path.join(root, resolveThemePath(item.iconPath))), `${item.text}页签缺少默认图标`)
      assert(fs.existsSync(path.join(root, resolveThemePath(item.selectedIconPath))), `${item.text}页签缺少选中图标`)
    })

    const toolRegistry = require('../utils/tool-registry')
    const indexSource = fs.readFileSync(path.join(root, 'pages/index/index.js'), 'utf8')
    assert(!indexSource.includes('knowledgeItems') && indexSource.includes('getBasisTools'),
      '依据首页应从统一工具注册表读取计算依据入口')
    const indexPage = loadPage('pages/index/index.js')
    assertWxmlHandlers(indexPage, 'pages/index/index.wxml')
    assert.deepStrictEqual(indexPage.data.basisTools, [], '依据目录首次渲染前应为空，避免隐藏条目闪现')
    const visibilityKey = require('../utils/tool-visibility').TOOL_VISIBILITY_KEY
    const hadVisibilityPreference = storage.has(visibilityKey)
    const previousVisibilityPreference = storage.get(visibilityKey)
    const previousGetApp = global.getApp
    global.getApp = () => ({ globalData: { primaryNavigation: { launchPath: '', restoreAllowed: false, restoreChecked: true } } })
    storage.delete(visibilityKey)
    indexPage.onShow()
    assert.deepStrictEqual(indexPage.data.basisTools.map(({ id }) => id),
      ['cable', 'gainStructure', 'limiter', 'spl', 'camera', 'ledScreen'])
    assert.deepStrictEqual(indexPage.data.basisTools, toolRegistry.getBasisTools(),
      '依据首页入口必须与工具注册表保持一致')
    assert.strictEqual(indexPage.data.visibilityReady, true, '依据目录应在 onShow 后标记为可显示')
    storage.set(visibilityKey, { version: 1, hiddenToolIds: ['camera'] })
    indexPage.onShow()
    assert(!indexPage.data.basisTools.some(({ id }) => id === 'camera'), '依据页 onShow 应同步隐藏设置已关闭的工具')
    storage.delete(visibilityKey)
    indexPage.onShow()
    assert.deepStrictEqual(indexPage.data.basisTools, toolRegistry.getBasisTools(), '重新显示工具后依据入口应在 onShow 恢复')
    if (hadVisibilityPreference) storage.set(visibilityKey, previousVisibilityPreference)
    else storage.delete(visibilityKey)
    indexPage.data.basisTools.forEach((item) => {
      assert.strictEqual(item.path, `/pages/basis/detail?tool=${encodeURIComponent(item.id)}`)
      assert.strictEqual(toolRegistry.getBasisTool(item.id).id, item.id)
      assert.strictEqual(item.title, toolRegistry.getTool(item.id).title)
    })
    const indexWxml = fs.readFileSync(path.join(root, 'pages/index/index.wxml'), 'utf8')
    assert(indexWxml.includes('wx:for="{{basisGroups}}"') && indexWxml.includes('wx:for="{{group.tools}}"')
      && indexWxml.includes('class="basis-category-group"') && indexWxml.includes('{{group.category}}')
      && indexWxml.includes('url="{{tool.path}}"'), '依据目录按类别分组并保留入口路径')
    assert(!indexWxml.includes('knowledgeItems') && !indexWxml.includes('知识文章'))
    const indexWxss = fs.readFileSync(path.join(root, 'pages/index/index.wxss'), 'utf8')
    assert(indexWxss.includes('@import "../../styles/homepage.wxss"'))
    assert(indexWxss.includes('.home-basis-row') && indexWxss.includes('var(--theme-surface)')
      && indexWxss.includes('prefers-reduced-motion'))

    assert.strictEqual(storage.get('audioTool.primaryTab.v1'), 'basis', '依据页显示时应记录依据主标签')
    if (previousGetApp === undefined) delete global.getApp
    else global.getApp = previousGetApp
    const toolsSource = fs.readFileSync(path.join(root, 'pages/tools/tools.js'), 'utf8')
    assert(!toolsSource.includes("require('../../data/equipment')"), '工具页应通过工具注册表惰性展示入口')
    assert(!toolsSource.includes("require('../../data/cameras')"), '工具页不应加载完整摄像机库')
    const toolsPage = loadPage('pages/tools/tools.js')
    const toolsWxss = fs.readFileSync(path.join(root, 'pages/tools/tools.wxss'), 'utf8')
    const toolsWxssCompact = toolsWxss.replace(/\s+/g, '')
    const toolsWxml = fs.readFileSync(path.join(root, 'pages/tools/tools.wxml'), 'utf8')
    const toolImageSpecs = [...new Map(toolRegistry.TOOLS.map(({ id, icon }) => {
      assert(/^\/assets\/home\/[\w-]+\.png$/.test(icon), `工具入口图片必须是本地透明 PNG：${icon}`)
      return [icon, { id, name: path.basename(icon) }]
    })).values()]
    const toolImageNames = toolImageSpecs.map(({ name }) => name)
    const parsePngHeader = (file) => {
      const bytes = fs.readFileSync(file)
      assert(bytes.readUInt32BE(0) === 0x89504e47 && bytes.readUInt32BE(4) === 0x0d0a1a0a, `${file} 不是 PNG`)
      let offset = 8
      let width = 0
      let height = 0
      let colorType = 0
      let hasTransparency = false
      while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset)
        const type = bytes.toString('ascii', offset + 4, offset + 8)
        const dataStart = offset + 8
        const dataEnd = dataStart + length
        assert(dataEnd + 4 <= bytes.length, `${file} PNG chunk 越界：${type}`)
        if (type === 'IHDR') {
          width = bytes.readUInt32BE(offset + 8)
          height = bytes.readUInt32BE(offset + 12)
          colorType = bytes[offset + 17]
        } else if (type === 'tRNS') {
          for (let index = dataStart; index < dataEnd; index += 1) {
            if (bytes[index] < 255) {
              hasTransparency = true
              break
            }
          }
        }
        offset += length + 12
        if (type === 'IEND') break
      }
      return { width, height, colorType, hasTransparency }
    }
    toolImageSpecs.forEach(({ id, name }) => {
      const file = path.join(root, 'assets', 'home', name)
      assert(fs.existsSync(file) && toolRegistry.TOOLS.some((tool) => tool.icon === `/assets/home/${name}`), `工具注册表缺少 PNG 引用或文件：${name}`)
      const { width, height, colorType, hasTransparency } = parsePngHeader(file)
      const acceptedSizes = id === 'controlProtocol' && name === 'module-control-protocol-catalog.png' ? [160, 256] : [256]
      assert(acceptedSizes.some((size) => width === size && height === size), `${file} 尺寸不符合 ${acceptedSizes.map((size) => `${size}x${size}`).join(' 或 ')}`)
      assert(colorType === 4 || colorType === 6 || (colorType === 3 && hasTransparency), `${file} 缺少真实 alpha 通道`)
    })
    const audioWiringCatalogImage = 'module-audio-wiring-catalog.png'
    const audioWiringCatalogPath = path.join(root, 'assets', 'home', audioWiringCatalogImage)
    assert(fs.existsSync(audioWiringCatalogPath) && toolRegistry.getTool('audioWiring').icon === `/assets/home/${audioWiringCatalogImage}`,
      '接线助手注册表缺少透明 PNG 引用或文件')
    assert(toolImageNames.includes(audioWiringCatalogImage), '接线助手图片未进入全部工具图片质量检查')
    const projectConfigForToolAssets = JSON.parse(fs.readFileSync(path.join(root, 'project.config.json'), 'utf8'))
    const ignoredToolJpgs = new Set((projectConfigForToolAssets.packOptions?.ignore || []).map((item) => item.value))
    ;['cable', 'limiter', 'spl'].forEach((id) => {
      assert(ignoredToolJpgs.has(`assets/home/module-${id}-catalog.jpg`), `旧工具 JPG 未加入忽略：${id}`)
    })
    ;['camera', 'dmx-address', 'led-screen', 'gain-structure'].forEach((id) => {
      assert(fs.existsSync(path.join(root, 'docs/asset-source/cutout-inputs', `module-${id}-catalog.jpg`)), `图标生成源图缺失：${id}`)
    })
    ;['cable', 'limiter', 'spl'].forEach((id) => {
      assert(fs.existsSync(path.join(root, 'assets', 'home', `module-${id}-catalog.jpg`)), `旧工具 JPG 缺失：${id}`)
    })
    const cutout = require('./generate-tool-cutouts')
    const sample = Buffer.from([255, 255, 255, 255, 100, 110, 120, 255, 255, 0, 0, 255, 220, 240, 255, 255])
    const originalSample = Buffer.from(sample)
    cutout.applyWhiteMatte(sample)
    assert.strictEqual(sample[3], 0, '白色 matte 未透明')
    assert.deepStrictEqual([...sample.slice(4, 7)], [...originalSample.slice(4, 7)], '暗色设备像素被改变')
    assert.deepStrictEqual([...sample.slice(8, 11)], [...originalSample.slice(8, 11)], '饱和色像素溢出或被改变')
    const paleAlpha = sample[15] / 255
    assert(paleAlpha > 0 && paleAlpha < 1, '浅蓝半透明 matte 未保留')
    for (let channel = 0; channel < 3; channel += 1) {
      const rebuilt = sample[12 + channel] * paleAlpha + 255 * (1 - paleAlpha)
      assert(Math.abs(rebuilt - originalSample[12 + channel]) <= 1.1, '浅蓝去白重建误差超过 1')
    }
    const ledSource = Buffer.alloc(256 * 256 * 4, 0)
    const ledPanel = Buffer.alloc(256 * 256 * 4, 0)
    ledSource[(100 * 256 + 100) * 4] = 17
    ledSource[(100 * 256 + 100) * 4 + 3] = 255
    cutout.restoreLedPanel(ledPanel, ledSource, 256, 256)
    assert.strictEqual(ledPanel[(100 * 256 + 100) * 4], 17, 'LED 屏内部保护区未恢复')
    assert.strictEqual(ledPanel[(100 * 256 + 100) * 4 + 3], 255, 'LED 屏内部保护区 alpha 未恢复')
    assert.strictEqual(ledPanel[(10 * 256 + 10) * 4 + 3], 0, 'LED 屏外部区域被错误恢复')
    assert.strictEqual(ledPanel[(195 * 256 + 230) * 4 + 3], 0, 'LED 屏右下外部区域被错误恢复')
    assertWxmlHandlers(toolsPage, 'pages/tools/tools.wxml')
    assert.deepStrictEqual(toolsPage.data.categories, ['全部', '布线', '音频', '视频', '灯光', '中控', '资料'])
    assert.strictEqual(toolsPage.data.activeCategory, '全部')
    assert.deepStrictEqual(toolsPage.data.tools, [], '显示偏好读取前不应闪现已隐藏工具')
    toolsPage.onShow()
    assert.deepStrictEqual(toolsPage.data.tools.map(({ id }) => id), toolRegistry.getTools().map(({ id }) => id))
    toolRegistry.getTools().forEach((tool) => {
      const route = tool.path.replace(/^\//, '').split('?')[0]
      assert(registeredAppRoutes.has(route), `${tool.id} 工具入口必须指向已注册路由：${tool.path}`)
      if (recordsApi.MODULES[tool.id]) assert.strictEqual(tool.path, recordsApi.MODULES[tool.id].path)
    })
    toolsPage.onCategoryTap({ currentTarget: { dataset: { category: '视频' } } })
    assert.strictEqual(toolsPage.data.activeCategory, '视频')
    assert.deepStrictEqual(toolsPage.data.tools.map(({ id }) => id), ['camera', 'ledScreen'])
    const videoTools = toolsPage.data.tools
    toolsPage.onCategoryTap({ currentTarget: { dataset: { category: '无效分类' } } })
    assert.strictEqual(toolsPage.data.activeCategory, '视频', '无效分类不能改变当前筛选状态')
    assert.deepStrictEqual(toolsPage.data.tools, videoTools)
    toolsPage.onCategoryTap({ currentTarget: { dataset: { category: '全部' } } })
    assert.deepStrictEqual(toolsPage.data.tools.map(({ id }) => id), toolRegistry.getTools().map(({ id }) => id))

    const previousToolGetApp = global.getApp
    global.getApp = () => ({ globalData: { primaryNavigation: { launchPath: '', restoreAllowed: false, restoreChecked: true } } })
    toolsPage.onShow()
    assert.strictEqual(storage.get('audioTool.primaryTab.v1'), 'tools', '工具页显示时应记录工具主标签')
    if (previousToolGetApp === undefined) delete global.getApp
    else global.getApp = previousToolGetApp

    assert(toolsWxml.includes('class="home-category-strip" scroll-x')
      && toolsWxml.includes('wx:for="{{categories}}"') && toolsWxml.includes('data-category="{{item}}"')
      && toolsWxml.includes('bindtap="onCategoryTap"') && toolsWxml.includes('aria-pressed="{{activeCategory === item}}"'))
    assert(toolsWxml.includes('class="home-tool-grid"')
      && toolsWxml.includes('button wx:for="{{tools}}"')
      && toolsWxml.includes('data-load-route="{{item.path}}"')
      && toolsWxml.includes('bindtap="onToolNavigationTap"')
      && toolsWxml.includes('wx:key="id"'))
    assert(toolsWxml.includes('bindtap="openSettings"')
      && toolsWxml.includes('aria-label="打开设置"')
      && toolsWxml.includes("item.id === 'productLibrary'")
      && toolsWxml.includes('home-tool-title-line">产品</view><view class="home-tool-title-line">资料库')
      && !toolsWxml.includes('home-library-card'))
    assert(toolsWxss.includes('@import "../../styles/homepage.wxss"'))
    assert(toolsWxssCompact.includes('.home-tool-grid{display:grid;box-sizing:border-box;width:100%;grid-template-columns:repeat(4,minmax(0,1fr));column-gap:16rpx;row-gap:16rpx}')
      && toolsWxssCompact.includes('.home-tool-card{display:flex;box-sizing:border-box;width:100%;height:200rpx;min-width:0;min-height:200rpx;flex:00auto;margin:0;padding:10rpx6rpx;')
      && toolsWxssCompact.includes('.home-tool-title{display:flex;box-sizing:border-box;width:100%;min-height:32px;padding-top:2px;flex-direction:column;align-items:center;justify-content:flex-start')
      && toolsWxssCompact.includes('.home-tool-title-line{display:block;box-sizing:border-box;width:100%;min-width:0;font-size:13px;line-height:1.2')
      && toolsWxssCompact.includes('background:var(--theme-surface)')
      && /\.home-tool-grid\s+\.home-tool-card\{width:100%;max-width:100%\}/.test(toolsWxss)
      && toolsWxssCompact.includes('overflow-wrap:anywhere'),
    '工具目录需维持四列（11 项按 4/4/3 排列）、16rpx 间距、固定 200rpx 高度、13px 两行名称首行对齐和主题表面')
    assert(toolsWxssCompact.includes('.home-header-action{')
      && toolsWxssCompact.includes('min-width:44px;min-height:44px')
      && toolsWxssCompact.includes('.tools-settings-glyph{'),
    '设置按钮需保留清晰图标和可操作触区')
    assert(!toolsWxml.includes('wiringModules') && !toolsWxml.includes('module-strip')
      && !toolsWxml.includes('module-row'), '工具页仍引用旧分组卡片视图模型')

    assert.deepStrictEqual(Object.keys(recordsApi.MODULES).sort(), [
      'audioWiring', 'camera', 'cable', 'dmxAddress', 'gainStructure', 'ledScreen', 'limiter', 'spl',
    ].sort(), '接线助手须加入记录归档模块，同时保持七个计算模块范围')
    const ledScreenPage = loadPage('pages/led-screen/led-screen.js')
    assertWxmlHandlers(ledScreenPage, 'pages/led-screen/led-screen.wxml')
    ledScreenPage.onLoad()
    ledScreenPage.onShow()
    assert.strictEqual(ledScreenPage.data.result.pixelPitch, 1.53)
    assert.strictEqual(ledScreenPage.data.result.unitKey, 'module')
    assert.strictEqual(ledScreenPage.data.result.frameWidthCentimeters, 5)
    assert.strictEqual(ledScreenPage.data.result.layoutText, '横向模组 14 × 纵向模组 15，总共 210 块')
    ledScreenPage.onAspectRatioChange({ detail: { value: 3 } })
    assert.strictEqual(ledScreenPage.data.result.targetAspectRatioKey, '16:10')
    ledScreenPage.onUnitChange({ detail: { value: 1 } })
    assert.strictEqual(ledScreenPage.data.result.unitKey, 'cabinetStandard')
    ledScreenPage.onUnitChange({ detail: { value: 2 } })
    assert.strictEqual(ledScreenPage.data.result.unitKey, 'cabinetPremiumA')
    ledScreenPage.onPitchChange({ detail: { value: 3 } })
    assert.strictEqual(ledScreenPage.data.result.pixelPitch, 1.86)
    const unchangedLedResult = ledScreenPage.data.result
    ledScreenPage.onPitchChange({ detail: { value: 3 } })
    assert.strictEqual(ledScreenPage.data.result, unchangedLedResult)
    ledScreenPage.copyResult()
    assert(clipboard.includes('LED 大屏尺寸预估'))
    const ledWxml = expandWxmlIncludes('pages/led-screen/led-screen.wxml')
    assert(ledWxml.includes('bindtap="openSharePreview"')
      && ledWxml.includes('canvas-id="ledScreenReportCanvas"'),
    'LED 页面缺少方案预览入口或离屏 Canvas')
    assert(ledWxml.includes('bindtap="shareReportImage"')
      && ledWxml.includes('bindtap="saveReportImage"')
      && ledWxml.includes('bindtap="retryReportPreview"')
      && ledWxml.includes('bindtap="previewReportImage"')
      && !/ReportImageViewer|report-image-viewer/.test(ledWxml),
    'LED 方案长图缺少转发或保存入口')
    let exportedLedCanvas = null
    const ledCanvasContext = new Proxy({}, {
      get: (target, key) => {
        if (key === 'measureText') return (text) => ({ width: String(text).length * 14 })
        if (key === 'draw') return (reserve, callback) => {
          const done = typeof reserve === 'function' ? reserve : callback
          if (done) done()
        }
        return () => {}
      },
    })
    wx.createCanvasContext = (canvasId) => {
      assert.strictEqual(canvasId, 'ledScreenReportCanvas')
      return ledCanvasContext
    }
    wx.canvasToTempFilePath = (options) => {
      exportedLedCanvas = options
      options.success({ tempFilePath: 'temp://led-screen-report.png' })
    }
    wx.showLoading = () => {}
    wx.hideLoading = () => {}
    ledScreenPage.openSharePreview()
    assert.strictEqual(ledScreenPage.data.reportImagePath, 'temp://led-screen-report.png')
    assert.strictEqual(ledScreenPage.data.reportPreviewVisible, true)
    assert.strictEqual(exportedLedCanvas.destWidth, 1500)
    assert.strictEqual(exportedLedCanvas.destHeight, ledScreenPage.data.reportCanvasHeight * 2)
    assert.strictEqual(ledScreenPage.previewReportImage(), true,
      'LED 原图预览入口应使用共享原生预览 API')
    assert.strictEqual(ledPreviews.length, 1, 'LED 原图预览应只发起一次原生预览')
    assert.strictEqual(ledPreviews[0].current, 'temp://led-screen-report.png',
      'LED 原图预览应传入完整图片路径')
    assert.deepStrictEqual(ledPreviews[0].urls, ['temp://led-screen-report.png'],
      'LED 原图预览应传入当前图片 URL 列表')
    assert.strictEqual(typeof ledPreviews[0].fail, 'function',
      'LED 原图预览应注册 native preview fail 回调')
    ledScreenPage.closeReportPreview(true)
    assert.strictEqual(ledScreenPage.data.reportPreviewVisible, false)
    ledScreenPage.openSharePreview()
    assert.strictEqual(ledScreenPage.data.reportPreviewVisible, true,
      '相同 LED 方案没有复用已生成图片')
    assert.strictEqual(ledScreenPage.previewReportImage(), true,
      '重新打开的当前 LED 图片仍应支持原生预览')
    assert.strictEqual(ledPreviews.length, 2)
    ledPreviews.forEach((preview) => {
      assert.strictEqual(preview.current, 'temp://led-screen-report.png')
      assert.deepStrictEqual(preview.urls, ['temp://led-screen-report.png'])
      assert.strictEqual(typeof preview.fail, 'function')
    })
    ledScreenPage.commitCalculatedState({ wallWidthText: '7' })
    assert.strictEqual(ledScreenPage.data.reportImagePath, '', 'LED 输入变化后仍沿用旧方案图片')
    delete wx.createCanvasContext
    delete wx.canvasToTempFilePath
    delete wx.showLoading
    delete wx.hideLoading

    const projectsPage = loadPage('pages/projects/projects.js')
    const projectsWxss = fs.readFileSync(path.join(root, 'pages/projects/projects.wxss'), 'utf8')
    const projectsWxssCompact = projectsWxss.replace(/\s+/g, '')
    const projectListCss = projectsWxssCompact.match(/\.project-card-list\{([^}]*)\}/)?.[1] || ''
    const projectListRowCss = projectsWxssCompact.match(/\.projects-content\.project-list-card\{([^}]*)\}/)?.[1] || ''
    const projectListSeparatorCss = projectsWxssCompact.match(/\.project-list-item\+\.project-list-item::before,\.favorite-list-item\+\.favorite-list-item::before\{([^}]*)\}/)?.[1] || ''
    const projectFilterButtonCss = projectsWxssCompact.match(/\.project-filter-button\{([^}]*)\}/)?.[1] || ''
    const projectFilterOptionCss = projectsWxssCompact.match(/\.project-filter-option\{([^}]*)\}/)?.[1] || ''
    assert(projectsWxssCompact.includes('.project-tabs.project-tab{display:flex;box-sizing:border-box;min-width:44px;min-height:44px;flex:none;') &&
      projectsWxssCompact.includes('.project-tabs.project-tab-active{background:transparent;color:var(--theme-text);font-size:28px;font-weight:700;') &&
      /font-size:17px/.test(projectsWxssCompact.match(/\.project-card-title\{([^}]*)\}/)?.[1] || '') &&
      /font-size:13px/.test(projectsWxssCompact.match(/\.project-card-meta\{([^}]*)\}/)?.[1] || '') &&
      projectsWxssCompact.includes('.favorite-card-summary{display:-webkit-box;overflow:hidden;margin-top:5px;color:var(--theme-text-secondary);font-size:13px') &&
      projectsWxssCompact.includes('.favorite-card-title{min-width:0;flex:1;color:var(--theme-text);font-size:17px') &&
      projectsWxssCompact.includes('.project-card-updated{flex:none;color:var(--theme-text-secondary);font-size:12px') &&
      /gap:0/.test(projectListCss) && /border-radius:17px/.test(projectListCss) && /background:var\(--theme-surface\)/.test(projectListCss) &&
      /min-height:76px/.test(projectListRowCss) && /border:0/.test(projectListRowCss) && /border-radius:0/.test(projectListRowCss) &&
      /height:1rpx/.test(projectListSeparatorCss) && /background:var\(--theme-divider\)/.test(projectListSeparatorCss) &&
      projectsWxssCompact.includes('.project-search-match{color:var(--theme-accent-text);font-weight:600}') &&
      /min-height:44px/.test(projectFilterButtonCss) && /width:44px/.test(projectFilterButtonCss) &&
      /min-height:44px/.test(projectFilterOptionCss) &&
      projectsWxssCompact.includes('.favorite-card-list{display:flex;flex-direction:column;overflow:hidden;border-radius:17px;background:var(--theme-surface)}') &&
      /height:1rpx;[^}]*background:var\(--theme-divider\)/.test(projectListSeparatorCss) &&
      /\.list-swipe-content\{[^}]*background:var\(--theme-surface\)[^}]*transition:transform/.test(projectsWxssCompact) &&
      /\.favorite-card-summary\{[^}]*-webkit-line-clamp:2/.test(projectsWxssCompact) &&
      /\.favorite-filter-option-active::after\{[^}]*background:currentColor/.test(projectsWxssCompact) &&
      projectsWxssCompact.includes('color:var(--theme-text-secondary)') && projectsWxssCompact.includes('background:var(--theme-control)'),
    '项目页应使用主题色、合并圆角列表、内缩分隔线、搜索命中强调与至少44px交互区域')
    const projectRecoveryButtonCss = projectsWxssCompact.match(/\.project-header-actions\.project-recovery-button\{([^}]*)\}/)?.[1] || ''
    const projectCreateButtonCss = projectsWxssCompact.match(/\.projects-content\.project-create-button\{([^}]*)\}/)?.[1] || ''
    assert(['width:44px', 'height:44px', 'min-width:44px', 'min-height:44px', 'margin:0']
      .every((declaration) => projectRecoveryButtonCss.includes(declaration)) &&
      projectCreateButtonCss.includes('position:fixed') && projectCreateButtonCss.includes('width:52px') &&
      projectCreateButtonCss.includes('height:52px') && projectCreateButtonCss.includes('border-radius:50%') &&
      projectsWxssCompact.includes('.project-search-clear{display:flex;box-sizing:border-box;width:auto;min-width:44px;height:44px;'),
    '回收站与浮动新建按钮须保留触区，搜索清除也要保留44px触区')
    assertWxmlHandlers(projectsPage, 'pages/projects/projects.wxml')
    projectsPage.onShow()
    assert.deepStrictEqual(projectsPage.data.tabs, ['项目', '收藏'])
    assert.strictEqual(projectsPage.data.projects.length, 2)
    assert.strictEqual(projectsPage.data.tabIndex, 0, '项目首页默认展示项目列表')
    assert(projectsPage.data.projects.some((item) => item.id === project.id))
    assert(projectsPage.data.projects.every((item) => typeof item.displayTimeText === 'string' && item.displayTimeText),
      '项目行应始终提供简短的可见更新时间')
    assert(projectsPage.data.projects.every((item) => typeof item.timeText === 'string' && item.timeText),
      '项目更新时间的完整读屏文案保持可用')
    assert(projectsPage.data.favorites.some((item) => item.id === limiterFavorite.id),
      '独立收藏快照未展示在收藏列表')
    projectsPage.onProjectFilterButtonTap()
    assert.strictEqual(projectsPage.data.projectFilterOpen, true, '筛选按钮打开项目筛选浮层')
    projectsPage.closeProjectFilter()
    assert.strictEqual(projectsPage.data.projectFilterOpen, false, '关闭筛选浮层不改当前筛选')
    projectsPage.onProjectFilterButtonTap()
    assert.strictEqual(projectsPage.data.projectFilterOpen, true)
    projectsPage.onProjectFilterTap({ currentTarget: { dataset: { key: 'calculation' } } })
    assert.strictEqual(projectsPage.data.projectFilterOpen, false, '选择筛选项后关闭浮层')
    assert.deepStrictEqual(projectsPage.data.projects.map((item) => item.id), [project.id],
      '计算记录筛选没有按项目稳定关联显示结果')
    projectsPage.onProjectFilterButtonTap()
    assert.strictEqual(projectsPage.data.projectFilter, 'all', '再次点活动筛选入口清除筛选并显示全部项目')
    assert.strictEqual(projectsPage.data.projects.length, 2)
    projectsPage.onProjectFilterButtonTap()
    projectsPage.onProjectFilterTap({ currentTarget: { dataset: { key: 'lighting' } } })
    assert.strictEqual(projectsPage.data.projectFilter, 'lighting', '筛选保持单选状态')
    projectsPage.onProjectFilterButtonTap()
    projectsPage.onSearchInput({ detail: { value: 'selected' } })
    assert.strictEqual(projectsPage.data.projectFilterOpen, false, '输入搜索时关闭筛选浮层')
    assert.deepStrictEqual(projectsPage.data.projects.map((item) => item.id), [project.id],
      '项目搜索没有按项目名称筛选')
    const highlightedProject = projectsPage.data.projects[0]
    assert.strictEqual(highlightedProject.nameParts.map((part) => part.text).join(''), highlightedProject.name,
      '搜索命中分片应无损重组项目名称')
    assert(highlightedProject.nameParts.some((part) => part.matched && part.text === 'selected'),
      '项目名称中的搜索命中应标记为高亮片段')
    projectsPage.clearSearch()
    assert.strictEqual(projectsPage.data.projects.length, 2, '清除搜索后没有恢复当前筛选下的项目')
    projectsPage.onSearchInput({ detail: { value: 'no-project-matches-this' } })
    assert.strictEqual(projectsPage.data.projects.length, 0, '无匹配搜索词仍返回了项目')
    assert.strictEqual(projectsPage.data.searchText, 'no-project-matches-this')
    projectsPage.clearProjectSearchAndFilter()
    assert.strictEqual(projectsPage.data.projects.length, 2, '清除搜索和筛选后没有返回全部项目')
    assert.strictEqual(projectsPage.data.searchText, '')
    assert.strictEqual(projectsPage.data.projectFilter, 'all')

    projectsPage.onProjectFilterTap({ currentTarget: { dataset: { key: 'calculation' } } })
    projectsPage.onSearchInput({ detail: { value: 'Release selected' } })
    projectsPage.data.scrollTop = 42
    const showModalBeforeProjectCreate = wx.showModal
    const showToastBeforeProjectCreate = wx.showToast
    let projectCreateToast = null
    let duplicateProjectModal = null
    wx.showModal = (options) => { duplicateProjectModal = options }
    wx.showToast = (options) => { projectCreateToast = options }
    projectsPage.createProject()
    assert.strictEqual(projectsPage.data.createProjectVisible, true, '新建项目应打开名称面板')
    projectsPage.onProjectNameInput({ detail: { value: '未保存草稿' } })
    projectsPage.cancelCreateProject()
    assert.strictEqual(projectsPage.data.createProjectVisible, false)
    assert.strictEqual(projectsPage.data.searchText, 'Release selected', '取消创建不得清除项目搜索')
    assert.strictEqual(projectsPage.data.projectFilter, 'calculation', '取消创建不得清除项目筛选')
    assert.strictEqual(projectCreateToast, null, '取消创建不得显示成功提示')
    projectsPage.createProject()
    const projectsBeforeBlank = JSON.stringify(recordsApi.getProjects())
    projectsPage.onProjectNameInput({ detail: { value: '   ' } })
    projectsPage.submitCreateProject()
    assert.strictEqual(JSON.stringify(recordsApi.getProjects()), projectsBeforeBlank, '空白名称不得写入项目')
    projectsPage.onProjectNameInput({ detail: { value: project.name } })
    projectsPage.submitCreateProject()
    assert(duplicateProjectModal && duplicateProjectModal.title === '已有同名项目', '同名应提供打开或改名选择')
    duplicateProjectModal.success({ confirm: false })
    assert.strictEqual(projectsPage.data.createProjectVisible, true, '改名应返回创建面板')
    assert.strictEqual(projectsPage.data.projectNameDraft, project.name, '改名保留原输入')
    projectsPage.submitCreateProject()
    duplicateProjectModal.success({ confirm: true })
    assert.strictEqual(navigatedUrl, '/pages/records/project?id=' + encodeURIComponent(project.id), '同名可打开已有项目')
    assert.strictEqual(JSON.stringify(recordsApi.getProjects()), projectsBeforeBlank, '打开已有项目不得重复创建')
    projectsPage.createProject()
    projectsPage.onProjectNameInput({ detail: { value: 'Created while filtered' } })
    projectsPage.submitCreateProject()
    wx.showModal = showModalBeforeProjectCreate
    wx.showToast = showToastBeforeProjectCreate
    assert.strictEqual(projectsPage.data.searchText, '', '创建成功后必须清除搜索词')
    assert.strictEqual(projectsPage.data.projectFilter, 'all', '创建成功后必须显示全部项目')
    assert.strictEqual(projectsPage.data.scrollTop, 0, '创建成功后必须滚动到列表顶部')
    assert(projectsPage.data.projects.some(({ name }) => name === 'Created while filtered'),
      '筛选下创建的新项目应立即显示')
    assert.strictEqual(projectCreateToast?.title, '项目已创建', '创建成功后必须提示用户')
    projectsPage.onTabTap({ currentTarget: { dataset: { index: 1 } } })
    assert.strictEqual(projectsPage.data.tabIndex, 1)
    assert(projectsPage.data.favorites.some((item) => item.id === limiterFavorite.id))
    const projectsWxml = fs.readFileSync(path.join(root, 'pages/projects/projects.wxml'), 'utf8')
    assert(projectsWxml.includes('class="project-tabs" role="tablist"') && projectsWxml.includes('aria-selected="{{tabIndex === index}}"') && projectsWxml.includes('bindtap="onTabTap"'))
    assert(projectsWxml.includes('打开回收站，共 ') && projectsWxml.includes('class="recovery-symbol project-recovery-icon"') && projectsWxml.includes('wx:if="{{recoveryCount > 0}}" class="project-recovery-count"'))
    const recoveryIconCss = fs.readFileSync(path.join(root, 'pages/projects/recovery-icon.wxss'), 'utf8')
    assert(projectsWxss.includes('@import "./recovery-icon.wxss"') &&
      /\.recovery-symbol\{[^}]*background:currentColor/.test(recoveryIconCss) &&
      /mask-size:contain/.test(recoveryIconCss) && /mask-repeat:no-repeat/.test(recoveryIconCss) &&
      /stroke-width='[\d.]+'/.test(recoveryIconCss) && /stroke-linecap='round'/.test(recoveryIconCss),
    '回收入口应复用圆端线性图标并随主题着色')
    assert(projectsWxml.includes('wx:if="{{tabIndex === 0 && !workspaceError && !createProjectVisible && !projectSwipeActive}}" class="project-create-button" aria-label="新建项目"') &&
      /class="project-create-button"[^>]*><view class="project-add-icon" aria-hidden="true"><\/view><\/button>/.test(projectsWxml) &&
      projectsWxml.includes('class="project-create-space"') && projectsWxml.includes('bindtap="submitCreateProject"') &&
      projectsWxml.includes('bindinput="onProjectNameInput"'))
    assert(projectsWxml.includes("projects.length || searchText || projectFilter !== 'all'") &&
      projectsWxml.includes("favoriteModules.length > 1 || searchText || favoriteFilter !== 'all'") &&
      projectsWxml.includes('class="project-search home-panel"') && projectsWxml.includes('bindfocus="closeProjectFilter"'))
    assert(projectsWxml.includes('class="project-filter-button') && projectsWxml.includes('aria-expanded="{{projectFilterOpen}}"') &&
      projectsWxml.includes('bindtap="onProjectFilterButtonTap"') && projectsWxml.includes('class="project-filter-popover"') &&
      projectsWxml.includes('class="project-filter-option') && projectsWxml.includes('bindtap="onProjectFilterTap"') &&
      projectsWxml.includes('aria-pressed="{{projectFilter === item.key}}"') &&
      !projectsWxml.includes('class="project-filter-row project-filter-projects"'),
    '项目筛选应收在搜索栏浮层中并使用单选状态，不再常驻占一行')
    assert(projectsWxml.includes('<view wx:else class="project-empty-state">') && projectsWxml.includes('class="project-empty-icon"'))
    assert(projectsWxml.includes('wx:elif="{{!workspaceError}}" class="project-result-empty"') && projectsWxml.includes('bindtap="clearProjectSearchAndFilter"'))
    assert(projectsWxml.includes('wx:elif="{{!workspaceError}}" class="favorite-empty-state"') &&
      projectsWxml.includes('class="favorite-empty-icon"'))
    assert(projectsWxml.includes('wx:if="{{projects.length || searchText || projectFilter !== \'all\' || workspaceError}}"'))
    assert.strictEqual((projectsWxml.match(/class="project-search home-panel"/g) || []).length, 1,
      '项目和收藏应共用同一个搜索框模板')
    assert(projectsWxml.includes('class="project-card-list"') && projectsWxml.includes('class="project-list-card list-swipe-content"') &&
      /data-list="projects" data-id="\{\{item.id\}\}" data-index="\{\{index\}\}" catchtap="openProject" bindtouchstart="onListSwipeStart" bindtouchmove="onListSwipeMove" bindtouchend="onListSwipeEnd" bindtouchcancel="onListSwipeCancel"/.test(projectsWxml) &&
      /class="list-swipe-delete"[^>]*catchtap="confirmRemoveProject"/.test(projectsWxml) &&
      projectsWxml.includes('class="project-card-meta"') && projectsWxml.includes('{{item.displayTimeText}}') &&
      projectsWxml.includes('wx:for="{{item.nameParts}}"') && projectsWxml.includes('wx:for="{{item.venueParts}}"') &&
      projectsWxml.includes('class="{{part.matched ? \'project-search-match\' : \'\'}}"'),
    '项目行应在统一列表内展示地点、简短更新时间和可访问的搜索高亮片段')
    assert(/<view\b(?=[^>]*class="favorite-list-card list-swipe-content")(?=[^>]*data-id="\{\{item.id\}\}")(?=[^>]*catchtap="openFavorite")(?=[^>]*bindtouchstart="onListSwipeStart")(?=[^>]*bindtouchmove="onListSwipeMove")(?=[^>]*bindtouchend="onListSwipeEnd")(?=[^>]*aria-label=)[^>]*>/.test(projectsWxml)
      && /class="list-swipe-delete"[^>]*catchtap="confirmRemoveFavorite"/.test(projectsWxml)
      && !projectsWxml.includes('bindlongpress="confirmRemoveFavorite"')
      && !projectsWxml.includes('openFavoriteDetail') && !projectsWxml.includes('favorite-card-footer'),
    '收藏整行直达，左滑显示删除，移除独立详情入口')
    assert(projectsWxml.includes('favoriteHistory.id === item.id') && projectsWxml.includes('bindtap="openFavorite">收起'),
      '无法载入的收藏应在原行展示并可收起历史结果')
    assert(projectsWxml.includes("favoriteModules.length > 2 || favoriteFilter !== 'all'") &&
      projectsWxml.includes('bindtap="onFavoriteFilterTap"') &&
      projectsWxml.includes('aria-pressed="{{favoriteFilter === item.key}}"') &&
      projectsWxml.includes('item.summary !== item.title') && projectsWxml.includes('item.moduleLabel !== item.title'),
    '收藏筛选只在多模块或有活动筛选时显示，副标题不重复标题')
    assert(projectsWxml.includes('bindtap="openRecovery"') && projectsWxml.includes('project-recovery-button'))
    const projectHeaderActions = projectsWxml.match(/<view class="project-header-actions">([\s\S]*?)<\/view>\s*<\/view>/)?.[1] || ''
    assert(projectHeaderActions.includes('class="project-recovery-button ') && !projectHeaderActions.includes('project-create-button'),
      '项目与收藏页头只保留回收站入口')
    assert(!projectsWxml.includes('catchtap="openProjectWiring"') && !projectsWxml.includes('catchtap="openProjectReport"'),
      '项目列表卡片应由单一入口打开详情')
    projectsPage.openFavorite({ currentTarget: { dataset: { id: limiterFavorite.id } } })
    const favoriteEditorUrl = new URL(navigatedUrl, 'https://miniapp.local')
    assert.strictEqual(favoriteEditorUrl.pathname, '/pages/limiter/limiter',
      '可重算收藏应直接进入对应计算工具')
    const favoriteSessionId = favoriteEditorUrl.searchParams.get('editorSessionId')
    const resultRecordContext = require(path.join(root, 'utils/result-record-context.js'))
    const favoriteSession = resultRecordContext.getSession(favoriteSessionId)
    assert(favoriteSession && favoriteSession.sourceKind === 'favorite' && !favoriteSession.recordId,
      '收藏直达工具应创建独立收藏编辑会话')
    assert.deepStrictEqual(favoriteSession.preferences, limiterFavorite.preferences,
      '收藏会话应完整带入保存时的参数')
    const favoriteEditorPage = { data: {}, setData(value) { Object.assign(this.data, value) } }
    assert(resultRecordContext.attachResultEditor(favoriteEditorPage, 'limiter', { editorSessionId: favoriteSessionId }))
    assert(resultRecordContext.finalizeResultEditor(favoriteEditorPage), '结束收藏编辑会话应恢复原临时参数')
    projectsPage.onShow()
    assert(/\.favorite-list-card\{[^}]*min-height:76px/.test(projectsWxssCompact),
      '收藏整行保留足够的点按和左滑区域')
    assert.strictEqual(typeof projectsPage.openFavoriteDetail, 'undefined', '收藏不再有独立详情入口')
    projectsPage.openProject({ currentTarget: { dataset: { id: project.id } } })
    assert.strictEqual(navigatedUrl, `/pages/records/project?id=${encodeURIComponent(project.id)}`)

    const libraryPage = loadPage('pages/products/library.js')
    assertWxmlHandlers(libraryPage, 'pages/products/library.wxml')
    const librarySetData = libraryPage.setData
    let libraryInitializationSetDataCount = 0
    libraryPage.setData = function countLibraryInitializationSetData(value, callback) {
      libraryInitializationSetDataCount += 1
      return librarySetData.call(this, value, callback)
    }
    libraryPage.onLoad({ type: 'speaker' })
    libraryPage.onShow()
    libraryPage.setData = librarySetData
    assert.strictEqual(libraryInitializationSetDataCount, 1, '产品资料库首次显示仍执行重复刷新')
    assert.strictEqual(libraryPage.data.typeIndex, 1)
    assert.strictEqual(libraryPage.data.productTotalCount, 148)
    assert.strictEqual(libraryPage.data.products.length, 12)
    assert(libraryPage.data.hasMoreProducts)
    const categoryScrollPage = loadPage('pages/products/library.js')
    categoryScrollPage.onLoad({ type: 'speaker' })
    categoryScrollPage.loadMoreProducts()
    categoryScrollPage.loadMoreProducts()
    assert(categoryScrollPage.data.products.length > 24, '产品资料库滚动验证未到长列表深处')
    const categoryScrollTargetBefore = `library-top-${categoryScrollPage.data.typeIndex}`
    categoryScrollPage.onTypeTap({ currentTarget: { dataset: { index: 2 } } })
    const categoryScrollTargetAfter = `library-top-${categoryScrollPage.data.typeIndex}`
    assert.notStrictEqual(categoryScrollTargetAfter, categoryScrollTargetBefore,
      '从长列表切换类别未更新顶部滚动锚点')
    assert.strictEqual(categoryScrollPage.data.products.length, 12,
      '从长列表切换类别应回到新类别的首屏项目数量')
    assert.strictEqual(categoryScrollPage.data.products[0].model, categoryScrollPage.filteredProducts[0].model,
      '从长列表切换类别应显示新类别第一条结果')
    storage.set(RECENT_STORAGE_KEY, [{ type: 'speaker', model: 'TS-803C', viewedAt: Date.now() }])
    let recentRefreshPatch = null
    libraryPage.setData = function captureRecentRefresh(value, callback) {
      recentRefreshPatch = value
      return librarySetData.call(this, value, callback)
    }
    libraryPage.onShow()
    libraryPage.setData = librarySetData
    assert(recentRefreshPatch && !Object.prototype.hasOwnProperty.call(recentRefreshPatch, 'products'),
      '从产品详情返回后仍重复向视图层提交完整产品列表')
    assert.deepStrictEqual(Object.keys(libraryPage.data.recentProducts[0]).sort(), ['category', 'model'],
      '最近查看仍向视图层传入未使用的完整产品对象')
    let loadMorePatch = null
    let loadMoreSetDataCount = 0
    libraryPage.setData = function captureLoadMorePatch(value, callback) {
      loadMoreSetDataCount += 1
      loadMorePatch = value
      return librarySetData.call(this, value, callback)
    }
    libraryPage.loadMoreProducts()
    libraryPage.setData = librarySetData
    assert.strictEqual(loadMoreSetDataCount, 1, '产品资料库追加列表未保持一次 setData')
    assert(loadMorePatch && !Object.prototype.hasOwnProperty.call(loadMorePatch, 'products'),
      '产品资料库追加列表仍重传完整 products')
    assert(loadMorePatch['products[12]'] && loadMorePatch['products[23]'],
      '产品资料库追加列表未使用 products[12] 等逐项路径')
    assert.strictEqual(Object.keys(loadMorePatch).filter((key) => key.startsWith('products[')).length, 12,
      '产品资料库追加列表未只提交下一页 12 条')
    assert.strictEqual(libraryPage.data.products.length, 24)
    assert(libraryPage.data.products.every((item) => typeof item.compareSelected === 'boolean'))
    assert(libraryPage.data.products.every((item) => !Object.prototype.hasOwnProperty.call(item, 'capabilities')),
      '产品资料库仍向视图层传入筛选专用能力对象')
    libraryPage.onCapabilityTap({ detail: { value: '3' } })
    assert(libraryPage.data.products.length > 0)
    assert(libraryPage.filteredProducts.every((item) => item.capabilities.maximumSpl))
    libraryPage.onCapabilityTap({ detail: { value: '0' } })
    libraryPage.onSearchInput({ detail: { value: 'TS-610' } })
    libraryPage.onCategoryTap({ detail: { value: '0' } })
    assert.strictEqual(libraryPage.data.keyword, 'TS-610', '资料库切换分类时丢失了尚待合并的搜索词')
    libraryPage.onSearchInput({ detail: { value: 'TS-803' } })
    libraryPage.onSearchConfirm({ detail: { value: 'TS-803' } })
    assert(libraryPage.data.products.some((item) => item.model === 'TS-803C'))
    assert.strictEqual(libraryPage.data.showRecent, false)
    assert.deepStrictEqual(libraryPage.data.recentProducts, [],
      'Hidden recent products should not remain in the search result view data')
    libraryPage.openProduct({ currentTarget: { dataset: { model: 'TS-803C' } } })
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=speaker&model=TS-803C')
    const assertComparisonPatch = (patch, label) => {
      const keys = Object.keys(patch || {})
      ;['products', 'categories', 'recentProducts', 'productTotalCount'].forEach((key) => {
        assert(!Object.prototype.hasOwnProperty.call(patch, key), `${label}仍提交无关字段 ${key}`)
      })
      assert(keys.every((key) => key === 'compareSelectedModels'
        || key === 'productComparison'
        || /^products\[\d+\]\.compareSelected$/.test(key)),
      `${label}提交了非局部更新路径`)
    }
    let firstComparePatch = null
    let firstCompareSetDataCount = 0
    libraryPage.setData = function captureFirstComparePatch(value, callback) {
      firstCompareSetDataCount += 1
      firstComparePatch = value
      return librarySetData.call(this, value, callback)
    }
    libraryPage.toggleProductCompare({ currentTarget: { dataset: { model: 'TS-603C' } } })
    libraryPage.setData = librarySetData
    assert.strictEqual(firstCompareSetDataCount, 1, '第一次产品对比未保持一次 setData')
    assertComparisonPatch(firstComparePatch, '第一次产品对比')
    assert.deepStrictEqual(libraryPage.data.compareSelectedModels, ['TS-603C'])
    let secondComparePatch = null
    let secondCompareSetDataCount = 0
    libraryPage.setData = function captureSecondComparePatch(value, callback) {
      secondCompareSetDataCount += 1
      secondComparePatch = value
      return librarySetData.call(this, value, callback)
    }
    libraryPage.toggleProductCompare({ currentTarget: { dataset: { model: 'TS-803C' } } })
    libraryPage.setData = librarySetData
    assert.strictEqual(secondCompareSetDataCount, 1, '第二次产品对比未保持一次 setData')
    assertComparisonPatch(secondComparePatch, '第二次产品对比')
    assert.strictEqual(secondComparePatch['products[0].compareSelected'], true,
      '第二次产品对比未只更新可见卡片状态')
    assert.strictEqual(libraryPage.data.productComparison.models.length, 2)
    libraryPage.toggleProductCompare({ currentTarget: { dataset: { model: 'TS-603C' } } })
    assert.deepStrictEqual(libraryPage.data.compareSelectedModels, ['TS-803C'],
      '移除当前隐藏的产品型号后仍应保留可见选择')
    assert.strictEqual(libraryPage.data.productComparison, null,
      '仅剩一款时不应保留可用的产品对比')
    assert.strictEqual(libraryPage.data.products[0].compareSelected, true,
      '移除隐藏型号不应改动仍被选择的可见卡片')
    let removeComparePatch = null
    let removeCompareSetDataCount = 0
    libraryPage.setData = function captureRemoveComparePatch(value, callback) {
      removeCompareSetDataCount += 1
      removeComparePatch = value
      return librarySetData.call(this, value, callback)
    }
    libraryPage.toggleProductCompare({ currentTarget: { dataset: { model: 'TS-803C' } } })
    libraryPage.setData = librarySetData
    assert.strictEqual(removeCompareSetDataCount, 1, '移除最后一款产品对比未保持一次 setData')
    assertComparisonPatch(removeComparePatch, '移除最后一款产品对比')
    assert.strictEqual(removeComparePatch['products[0].compareSelected'], false,
      '移除最后一款产品对比未清除可见卡片状态')
    assert.deepStrictEqual(libraryPage.data.compareSelectedModels, [])
    assert.strictEqual(libraryPage.data.productComparison, null)
    console.log(
      `产品资料库列表提交：追加 ${Buffer.byteLength(JSON.stringify(loadMorePatch))} bytes；`
      + `对比1 ${Buffer.byteLength(JSON.stringify(firstComparePatch))} bytes；`
      + `对比2 ${Buffer.byteLength(JSON.stringify(secondComparePatch))} bytes；`
      + `移除 ${Buffer.byteLength(JSON.stringify(removeComparePatch))} bytes。`,
    )
    libraryPage.onTypeTap({ currentTarget: { dataset: { index: 2 } } })
    assert.strictEqual(libraryPage.data.productTotalCount, 26)
    assert.strictEqual(libraryPage.data.products.length, 12)
    assert.strictEqual(libraryPage.filteredProducts.filter((item) => item.capabilities.cameraFov).length, 26)
    libraryPage.openProduct({ currentTarget: { dataset: { model: 'TV-6124HK' } } })
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=camera&model=TV-6124HK')
    libraryPage.onTypeTap({ currentTarget: { dataset: { index: 3 } } })
    assert.strictEqual(libraryPage.data.productTotalCount, 149)
    assert.strictEqual(libraryPage.data.products.length, 12)
    libraryPage.onCapabilityTap({ detail: { value: '1' } })
    assert.strictEqual(libraryPage.data.productTotalCount, 121)
    libraryPage.onSearchConfirm({ detail: { value: 'TL-SV3103' } })
    assert.strictEqual(libraryPage.data.products[0].model, 'TL-SV3103')
    libraryPage.openProduct({ currentTarget: { dataset: { model: 'TL-SV3103' } } })
    assert.strictEqual(navigatedUrl, '/pages/products/detail?type=lighting&model=TL-SV3103')

    const detailWxml = fs.readFileSync(path.join(root, 'pages/products/detail.wxml'), 'utf8')
    assert(/data-index="0" bindtap="onDetailTabTap">主要参数<\/view>/.test(detailWxml)
      && /wx:if="\{\{detailTabIndex == 0\}\}" id="detail-panel-0" class="detail-main-panel"/.test(detailWxml),
    '产品详情缺少主要参数页签或面板')
    assert(/wx:if="\{\{product\.detailTabLabel\}\}" class="detail-tab[^\"]*"[^>]*data-index="1"[^>]*bindtap="onDetailTabTap">\{\{product\.detailTabLabel\}\}<\/view>/.test(detailWxml)
      && /wx:if="\{\{product\.detailTabLabel && detailTabIndex == 1\}\}" id="detail-panel-1" class="detail-info-panel"/.test(detailWxml),
    '产品详情仅在存在特定详情时显示中间页签及面板')
    assert(/data-index="2" bindtap="onDetailTabTap">型号对照<\/view>/.test(detailWxml)
      && /wx:if="\{\{detailTabIndex == 2\}\}" id="detail-panel-2" class="detail-cross-reference-panel"/.test(detailWxml),
    '产品详情缺少型号对照页签或面板')
    assert(detailWxml.includes('role="tablist"') && detailWxml.includes('bindtap="onDetailTabTap"'),
      '产品详情分页未使用真实可操作的页签绑定')
    assert(detailWxml.includes('wx:for="{{product.mainSpecRows}}"')
      && detailWxml.includes('wx:for="{{product.additionalSpecRows}}"')
      && detailWxml.includes('{{product.category}}')
      && !detailWxml.includes('product.specRows')
      && !detailWxml.includes('product.note')
      && !detailWxml.includes('product.missingParameters')
      && !detailWxml.includes('class="module-list"'),
    '产品详情应分区展示规格，由标题承载分类，并去除重复备注/缺项/计算模块')
    assert(detailWxml.includes('高音单元指向调节')
      && detailWxml.includes('±{{product.directivityAdjustmentDeg}}°')
      && detailWxml.includes('{{product.coverageText}}'),
    '音箱详情应将高音单元可调角与整箱覆盖角分开呈现')
    const detailProductFields = [...new Set([...detailWxml.matchAll(/product\.([A-Za-z_]\w*)/g)]
      .map((match) => match[1]))]
    const detailForbiddenFields = ['specification', 'views', 'sourcePages', 'channelModes', 'name', 'specRows']
    const detailProjectedNestedFields = new Set(['viewRows', 'profile', 'dmxChannelGuide', 'mainSpecRows', 'additionalSpecRows'])
    const detailProjectionOnlyFields = new Set(['detailTabLabel', 'mainSpecRows', 'additionalSpecRows'])
    const detailPayloads = []
    const assertProjectedDetail = (page, type, model) => {
      const fullDetail = getProductDetail(type, model)
      const viewProduct = page.data.product
      detailProductFields.forEach((field) => {
        if (fullDetail[field] === undefined) {
          if (detailProjectionOnlyFields.has(field)) assert.notStrictEqual(viewProduct[field], undefined,
            `产品详情视图模型缺少投影字段 product.${field}`)
          return
        }
        assert.notStrictEqual(viewProduct[field], undefined,
          `产品详情视图模型丢失 WXML 字段 product.${field}`)
        if (!detailProjectedNestedFields.has(field)) {
          assert.deepStrictEqual(viewProduct[field], fullDetail[field],
            `产品详情视图模型改变了原样字段 product.${field}`)
        }
      })
      detailForbiddenFields.forEach((field) => assert(
        !Object.prototype.hasOwnProperty.call(viewProduct, field),
        `产品详情视图模型仍携带逻辑字段 ${field}`,
      ))
      if (type === 'lighting') {
        const categoryRows = fullDetail.specRows.filter((row) => row.label === '设备分类')
        assert.strictEqual(categoryRows.length, 1, `${model} 原始规格必须含唯一设备分类行`)
        assert.strictEqual(viewProduct.category, categoryRows[0].value, `${model} 设备分类应独立显示在主标题`)
        const sourceRows = fullDetail.specRows.filter((row) => row.label !== '设备分类')
        const projectedRows = [...viewProduct.mainSpecRows, ...viewProduct.additionalSpecRows]
        const rowPairs = (rows) => rows.map(({ label, value }) => JSON.stringify([label, value])).sort()
        assert.deepStrictEqual(rowPairs(projectedRows), rowPairs(sourceRows),
          `${model} 主参数与更多规格分区遗漏、重复或改写了原始规格行`)
      }
      const viewBytes = Buffer.byteLength(JSON.stringify(viewProduct))
      const fullBytes = Buffer.byteLength(JSON.stringify(fullDetail))
      assert(viewBytes < fullBytes, `${type} 详情视图载荷未小于完整详情对象`)
      detailPayloads.push({ type, model, fullBytes, viewBytes })
    }

    const amplifierDetailPage = loadPage('pages/products/detail.js')
    assertWxmlHandlers(amplifierDetailPage, 'pages/products/detail.wxml')
    amplifierDetailPage.onLoad({ type: 'amplifier', model: 'KT-P21000' })
    assertProjectedDetail(amplifierDetailPage, 'amplifier', 'KT-P21000')
    assert(amplifierDetailPage.data.product.stereoRows.length > 0)
    amplifierDetailPage.openCalculator({ currentTarget: { dataset: { module: 'limiter' } } })
    assert.strictEqual(navigatedUrl, '/pages/limiter/limiter')
    assert.strictEqual(storage.get('audioTool.limiter.preferences').amplifierModel, 'KT-P21000')

    const productDetailPage = loadPage('pages/products/detail.js')
    assertWxmlHandlers(productDetailPage, 'pages/products/detail.wxml')
    productDetailPage.onLoad({ type: 'speaker', model: 'TS-803C' })
    assertProjectedDetail(productDetailPage, 'speaker', 'TS-803C')
    assert.strictEqual(productDetailPage.data.product.model, 'TS-803C')
    assert.strictEqual(productDetailPage.data.product.reviewDate, PRODUCT_DATA_DATE)
    assert.strictEqual(Object.prototype.hasOwnProperty.call(productDetailPage.data.product, 'profile'), false)
    assert(detailProductFields.includes('hasCoverageData') && detailProductFields.includes('coverageText'),
      '当前音箱详情 WXML 未由结构化覆盖角字段驱动')
    assert.strictEqual(productDetailPage.data.product.hasCoverageData, true)
    assert.strictEqual(productDetailPage.data.product.coverageText, '100° × 90°')
    assert.strictEqual(getRecentProducts('speaker')[0].model, 'TS-803C')
    productDetailPage.openCalculator({ currentTarget: { dataset: { module: 'spl' } } })
    assert.strictEqual(navigatedUrl, '/pages/spl/spl')
    assert.strictEqual(storage.get('audioTool.spl.preferences').speakerModel, 'TS-803C')

    const splitBandDetailPage = loadPage('pages/products/detail.js')
    splitBandDetailPage.onLoad({ type: 'speaker', model: 'KS-153' })
    assertProjectedDetail(splitBandDetailPage, 'speaker', 'KS-153')
    assert(splitBandDetailPage.data.product.bandRows.length > 0)
    assert.strictEqual(splitBandDetailPage.data.product.bandRows[0].key, 'LF')
    assert.strictEqual(splitBandDetailPage.data.product.detailTabLabel, '分频参数')

    ;[
      ['speaker', 'KS-405', [['内部识别（非开票名称）', 'EA-649'], ['产品型号', 'EA-648']]],
      ['speaker', 'KS-405S', [['内部识别（非开票名称）', 'EA-649T'], ['产品型号', 'EA-648T']]],
      ['lighting', 'TL-SK9202', [['内部识别（非开票名称）', 'EA-TU9640'], ['产品型号', 'EA-TU9646']]],
      ['lighting', 'TL-SK9204', [['内部识别（非开票名称）', 'EA-TU9641'], ['产品型号', 'EA-TU9646']]],
    ].forEach(([type, model, expectedFields]) => {
      const page = loadPage('pages/products/detail.js')
      page.onLoad({ type, model })
      const crossReference = page.data.product.modelCrossReferences.find((item) => item.kind === 'catalog')
      const senlang = crossReference.groups.find((group) => group.brand === 'SENLANG')
      assert.deepStrictEqual(senlang.fields.map((field) => [field.label, field.value]), expectedFields,
        `${model} 的多个 SENLANG 型号字段未保留各自标签和值`)
    })

    const profiledDetailPage = loadPage('pages/products/detail.js')
    profiledDetailPage.onLoad({ type: 'speaker', model: 'KF-D10F' })
    assertProjectedDetail(profiledDetailPage, 'speaker', 'KF-D10F')
    assert.strictEqual(profiledDetailPage.data.product.source, 'itc产品说明书 KF-D10F中文说明书-V0.2.pdf')
    assert.strictEqual(profiledDetailPage.data.product.sourcePageText, '规格页码：第 2 页')
    assert(!detailProductFields.includes('source') && !detailProductFields.includes('sourcePageText'),
      '产品详情模板不应绑定说明书来源与规格页字段')
    assert(!detailWxml.includes('数据复核日期')
      && !detailWxml.includes('product.reviewDate')
      && !detailWxml.includes('class="disclaimer"'),
    '产品详情模板不应再显示数据复核日期或免责声明')
    assert.strictEqual(profiledDetailPage.data.product.ratedPower, 350)
    assert.strictEqual(profiledDetailPage.data.product.impedance, 8)
    assert.strictEqual(profiledDetailPage.data.product.maximumSplText, '129 dB SPL')
    assert.strictEqual(profiledDetailPage.data.product.coverageText, '100° × 90°')

    const cameraDetailPage = loadPage('pages/products/detail.js')
    cameraDetailPage.onLoad({ type: 'camera', model: 'TV-6124HK' })
    assertProjectedDetail(cameraDetailPage, 'camera', 'TV-6124HK')
    assert.strictEqual(cameraDetailPage.data.product.type, 'camera')
    assert.strictEqual(cameraDetailPage.data.product.detailTabLabel, '镜头参数')
    assert(cameraDetailPage.data.product.viewRows[0].horizontalText)
    cameraDetailPage.openCalculator({ currentTarget: { dataset: { module: 'camera' } } })
    assert.strictEqual(navigatedUrl, '/pages/camera/camera')
    assert.strictEqual(storage.get('audioTool.camera.preferences').cameraModel, 'TV-6124HK')

    const partialCameraDetailPage = loadPage('pages/products/detail.js')
    partialCameraDetailPage.onLoad({ type: 'camera', model: 'TV-MU650X' })
    assertProjectedDetail(partialCameraDetailPage, 'camera', 'TV-MU650X')
    assert.strictEqual(partialCameraDetailPage.data.product.statusKey, 'partial')
    assert(partialCameraDetailPage.data.product.missingParameters.includes('主镜头：垂直视场角'))
    assert(partialCameraDetailPage.data.product.viewRows.some((row) => row.missingText))

    const directivityDetailPage = loadPage('pages/products/detail.js')
    directivityDetailPage.onLoad({ type: 'speaker', model: 'TS-208R' })
    assertProjectedDetail(directivityDetailPage, 'speaker', 'TS-208R')
    assert.strictEqual(directivityDetailPage.data.product.directivityAdjustmentDeg, 12)
    assert.strictEqual(directivityDetailPage.data.product.coverageText, '说明书未提供')
    assert(detailWxml.includes('高音单元指向调节') && detailWxml.includes('±{{product.directivityAdjustmentDeg}}°'),
      'TS-208R 高音单元可调角未在主屏独立展示')
    assert(detailWxml.includes('水平 × 垂直覆盖角') && detailWxml.includes('{{product.coverageText}}'),
      'TS-208R 的整箱覆盖角应保留说明书未提供状态')

    const lightingDetailPage = loadPage('pages/products/detail.js')
    lightingDetailPage.onLoad({ type: 'lighting', model: 'TL-SV3103' })
    assertProjectedDetail(lightingDetailPage, 'lighting', 'TL-SV3103')
    assert.strictEqual(lightingDetailPage.data.product.detailTabLabel, '更多规格')
    assert(lightingDetailPage.data.product.mainSpecRows.length > 0)
    assert(lightingDetailPage.data.product.additionalSpecRows.length > 0)
    assert(lightingDetailPage.data.product.dmxChannelGuide.modes.length > 0)
    assert.strictEqual(lightingDetailPage.data.product.type, 'lighting')
    assertWxmlHandlers(lightingDetailPage, 'pages/products/detail.wxml')
    const noExtraLightingDetailPage = loadPage('pages/products/detail.js')
    noExtraLightingDetailPage.onLoad({ type: 'lighting', model: 'TL-SC001' })
    assertProjectedDetail(noExtraLightingDetailPage, 'lighting', 'TL-SC001')
    assert.strictEqual(noExtraLightingDetailPage.data.product.detailTabLabel, '')
    assert.strictEqual(noExtraLightingDetailPage.data.product.additionalSpecRows.length, 0)
    const dmxPreferencesBeforeGuide = JSON.stringify(storage.get('audioTool.dmxAddress.preferences'))
    lightingDetailPage.openDmxChannelGuide()
    assert.strictEqual(navigatedUrl, '/pages/dmx-address/channel-guide?model=TL-SV3103')
    assert.strictEqual(JSON.stringify(storage.get('audioTool.dmxAddress.preferences')), dmxPreferencesBeforeGuide)

    const assertLightingCatalogImportRoute = (url) => {
      const parsed = new URL(url, 'https://tunebuddy.invalid')
      assert.strictEqual(parsed.pathname, '/pages/dmx-address/dmx-address')
      assert.deepStrictEqual(Array.from(parsed.searchParams.entries()), [['lightingCatalogImport', '1']])
    }
    const dmxPreferencesKey = 'audioTool.dmxAddress.preferences'
    const verifyDmxCatalogWorkspaceImport = (label, expectedGroups, expectedAddresses) => {
      const workspaceKeys = [
        lightingWorkspace.WORKSPACE_KEY,
        lightingWorkspace.JOURNAL_KEY,
        dmxPreferencesKey,
        'audioTool.dmxAddress.progress',
        'audioTool.dmxLayout.v1',
      ]
      const before = workspaceKeys.map((key) => ({
        key,
        present: storage.has(key),
        value: storage.has(key) ? JSON.parse(JSON.stringify(storage.get(key))) : undefined,
      }))
      try {
        const page = loadPage('pages/dmx-address/dmx-address.js')
        page.onLoad({ lightingCatalogImport: '1' })
        assert.strictEqual(page.data.contextError, '', label + '页面未能读入导入后的灯光工作区')
        const workspace = lightingWorkspace.readLightingWorkspace(lightingWorkspace.TEMPORARY_CONTEXT_ID)
        assert(workspace.ok, label + '公开灯光工作区读取失败')
        assert.strictEqual(page._contextId, workspace.contextId)
        assert.strictEqual(page._workspaceRevision, workspace.revision)
        const groupRows = (groups) => groups.map((group) => [
          group.fixtureModel || '',
          String(group.channelCount),
          String(group.fixtureCount),
          group.targetUniverse,
        ])
        assert.deepStrictEqual(groupRows(workspace.scheme.preferences.groups), expectedGroups,
          label + '导入未写入公开方案，或意外改动了现有组')
        assert.deepStrictEqual(groupRows(page.data.groups), expectedGroups,
          label + '实际 DMX 页面未呈现导入后的公开分组')
        const calculated = lightingWorkspace.calculateScheme(workspace.scheme)
        assert(calculated.ok && calculated.valid, label + '导入后的公开方案不能完成有效编址')
        const addresses = calculated.result.fixtures.map((fixture) => fixture.addressText)
        assert.deepStrictEqual(addresses, expectedAddresses,
          label + '导入后的逐台地址与独立预期不符')
        assert.deepStrictEqual(page._calculationResult.fixtures.map((fixture) => fixture.addressText), expectedAddresses,
          label + 'DMX 页面实际结果与独立逐台地址预期不符')
      } finally {
        before.forEach(({ key, present, value }) => {
          if (present) storage.set(key, value)
          else storage.delete(key)
        })
      }
    }
    const dmxPreferencesBeforeProductImport = storage.get(dmxPreferencesKey)
    const existingDmxGroup = {
      id: 'group-1',
      name: 'Existing fixture',
      fixtureSource: 'custom',
      fixtureModel: '',
      libraryChannelCount: '',
      customName: 'Existing fixture',
      customChannelCount: '8',
      channelCount: '8',
      fixtureCount: '2',
      targetUniverse: 'A',
    }
    const unrelatedDmxGroup = {
      id: 'group-unrelated',
      name: 'Unrelated fixture',
      fixtureSource: 'custom',
      fixtureModel: '',
      libraryChannelCount: '',
      customName: 'Unrelated fixture',
      customChannelCount: '4',
      channelCount: '4',
      fixtureCount: '1',
      targetUniverse: 'B',
    }
    storage.set(dmxPreferencesKey, {
      startAddressText: '1',
      allocationMode: 'auto',
      groups: [existingDmxGroup, unrelatedDmxGroup],
    })
    navigatedUrl = ''
    const writesBeforeDmxImportOpen = storageWriteCount
    lightingDetailPage.openCalculator({ currentTarget: { dataset: { module: 'dmxAddress' } } })
    assert.strictEqual(navigatedUrl, '')
    assert.strictEqual(storageWriteCount, writesBeforeDmxImportOpen,
      'opening DMX product import must not write preferences')
    assert.strictEqual(lightingDetailPage.data.dmxImportVisible, true)
    assert.deepStrictEqual(lightingDetailPage.data.dmxImportModes.map((mode) => mode.channelCount),
      lightingDetailPage._productDetail.channelModes)
    assert.strictEqual(lightingDetailPage.data.dmxImportChannelCount, '',
      'DMX product import requires an explicit channel-mode choice')
    assert.strictEqual(lightingDetailPage.data.dmxImportExistingGroupCount, 2)

    const cancelFixtureCount = storageWriteCount
    lightingDetailPage.selectDmxImportMode({ currentTarget: { dataset: { channelCount: 16 } } })
    lightingDetailPage.onDmxImportFixtureCountInput({ detail: { value: '2' } })
    lightingDetailPage.selectDmxImportAction({ currentTarget: { dataset: { action: 'append' } } })
    const preferencesBeforeInvalidDmxImport = JSON.stringify(storage.get(dmxPreferencesKey))
    const writesBeforeInvalidDmxImport = storageWriteCount
    lightingDetailPage.onDmxImportFixtureCountInput({ detail: { value: '0' } })
    lightingDetailPage.confirmDmxProductImport()
    assert.strictEqual(storageWriteCount, writesBeforeInvalidDmxImport, '非法灯具数量不得写入 DMX 草稿')
    assert.strictEqual(JSON.stringify(storage.get(dmxPreferencesKey)), preferencesBeforeInvalidDmxImport,
      '非法灯具数量不得改变已有组')
    assert.strictEqual(lightingDetailPage.data.dmxImportVisible, true)
    assert(lightingDetailPage.data.dmxImportError, '非法灯具数量未给出校验反馈')
    lightingDetailPage.onDmxImportFixtureCountInput({ detail: { value: '2' } })
    const originalSetTimeoutForImportClose = global.setTimeout
    const originalClearTimeoutForImportClose = global.clearTimeout
    let importCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForImportClose(callback, delay, ...args)
      importCloseTimer = { callback, args }
      return importCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === importCloseTimer) {
        importCloseTimer = null
        return
      }
      return originalClearTimeoutForImportClose(timer)
    }
    lightingDetailPage.closeDmxProductImport()
    assert.strictEqual(lightingDetailPage.data.dmxImportClosing, true,
      '取消 DMX 导入必须等待关闭动画完成')
    assert(importCloseTimer, '取消 DMX 导入未安排关闭动画计时器')
    const completedImportCloseTimer = importCloseTimer
    importCloseTimer = null
    completedImportCloseTimer.callback(...completedImportCloseTimer.args)
    assert.strictEqual(lightingDetailPage.data.dmxImportVisible, false)
    global.setTimeout = originalSetTimeoutForImportClose
    global.clearTimeout = originalClearTimeoutForImportClose
    assert.strictEqual(storageWriteCount, cancelFixtureCount, 'cancelling DMX product import must not write preferences')
    assert.deepStrictEqual(storage.get(dmxPreferencesKey).groups, [existingDmxGroup, unrelatedDmxGroup],
      'cancelling DMX product import must preserve existing groups')

    navigatedUrl = ''
    const writesBeforeDmxImportAppend = storageWriteCount
    lightingDetailPage.openCalculator({ currentTarget: { dataset: { module: 'dmxAddress' } } })
    assert.strictEqual(lightingDetailPage.data.dmxImportChannelCount, '')
    lightingDetailPage.selectDmxImportMode({ currentTarget: { dataset: { channelCount: 16 } } })
    lightingDetailPage.onDmxImportFixtureCountInput({ detail: { value: '2' } })
    lightingDetailPage.confirmDmxProductImport()
    assert.strictEqual(storageWriteCount, writesBeforeDmxImportAppend,
      'DMX product import must require an explicit append or replace choice')
    assert.strictEqual(lightingDetailPage.data.dmxImportVisible, true)
    lightingDetailPage.selectDmxImportAction({ currentTarget: { dataset: { action: 'append' } } })
    const originalSetTimeoutForSavedImport = global.setTimeout
    const originalClearTimeoutForSavedImport = global.clearTimeout
    let savedImportCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForSavedImport(callback, delay, ...args)
      savedImportCloseTimer = { callback, args }
      return savedImportCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === savedImportCloseTimer) {
        savedImportCloseTimer = null
        return
      }
      return originalClearTimeoutForSavedImport(timer)
    }
    lightingDetailPage.confirmDmxProductImport()
    assert.strictEqual(lightingDetailPage.data.dmxImportClosing, true,
      '保存 DMX 导入后必须完成关闭动画再跳转')
    assert.strictEqual(navigatedUrl, '', '保存 DMX 导入后导航不得早于关闭动画')
    assert(savedImportCloseTimer, '保存 DMX 导入未安排关闭动画计时器')
    const completedSavedImportCloseTimer = savedImportCloseTimer
    savedImportCloseTimer = null
    completedSavedImportCloseTimer.callback(...completedSavedImportCloseTimer.args)
    assertLightingCatalogImportRoute(navigatedUrl)
    global.setTimeout = originalSetTimeoutForSavedImport
    global.clearTimeout = originalClearTimeoutForSavedImport
    assert.strictEqual(storageWriteCount, writesBeforeDmxImportAppend + 1)
    let importedDmxPreferences = storage.get(dmxPreferencesKey)
    assert.strictEqual(importedDmxPreferences.groups.length, 3)
    assert.deepStrictEqual(importedDmxPreferences.groups[0], existingDmxGroup,
      'append must preserve the existing DMX group')
    assert.deepStrictEqual(importedDmxPreferences.groups[1], unrelatedDmxGroup,
      'append must preserve the unrelated existing DMX group')
    let lightingGroup = importedDmxPreferences.groups[2]
    assert.strictEqual(lightingGroup.fixtureModel, 'TL-SV3103')
    assert.strictEqual(lightingGroup.name, `${lightingDetailPage._productDetail.model} ${lightingDetailPage._productDetail.name}`)
    assert.strictEqual(lightingGroup.channelCount, '16', 'import must use the selected channel mode')
    assert.strictEqual(lightingGroup.fixtureCount, '2')
    verifyDmxCatalogWorkspaceImport('append', [
      ['', '8', '2', 'A'],
      ['', '4', '1', 'B'],
      ['TL-SV3103', '16', '2', 'A'],
    ], ['A001', 'A009', 'A017', 'A021', 'A037'])

    navigatedUrl = ''
    const writesBeforeDmxImportReplace = storageWriteCount
    lightingDetailPage.openCalculator({ currentTarget: { dataset: { module: 'dmxAddress' } } })
    lightingDetailPage.selectDmxImportMode({ currentTarget: { dataset: { channelCount: 18 } } })
    lightingDetailPage.onDmxImportFixtureCountInput({ detail: { value: '3' } })
    lightingDetailPage.selectDmxImportAction({ currentTarget: { dataset: { action: 'replace' } } })
    const originalSetTimeoutForReplaceImport = global.setTimeout
    const originalClearTimeoutForReplaceImport = global.clearTimeout
    let replaceImportCloseTimer = null
    global.setTimeout = (callback, delay, ...args) => {
      if (delay !== 180) return originalSetTimeoutForReplaceImport(callback, delay, ...args)
      replaceImportCloseTimer = { callback, args }
      return replaceImportCloseTimer
    }
    global.clearTimeout = (timer) => {
      if (timer === replaceImportCloseTimer) {
        replaceImportCloseTimer = null
        return
      }
      return originalClearTimeoutForReplaceImport(timer)
    }
    lightingDetailPage.confirmDmxProductImport()
    assert(replaceImportCloseTimer, '替换导入未安排关闭动画计时器')
    const completedReplaceImportCloseTimer = replaceImportCloseTimer
    replaceImportCloseTimer = null
    completedReplaceImportCloseTimer.callback(...completedReplaceImportCloseTimer.args)
    assertLightingCatalogImportRoute(navigatedUrl)
    global.setTimeout = originalSetTimeoutForReplaceImport
    global.clearTimeout = originalClearTimeoutForReplaceImport
    assert.strictEqual(storageWriteCount, writesBeforeDmxImportReplace + 1)
    importedDmxPreferences = storage.get(dmxPreferencesKey)
    assert.strictEqual(importedDmxPreferences.groups.length, 1,
      'replace must leave only the imported DMX group')
    lightingGroup = importedDmxPreferences.groups[0]
    assert.strictEqual(lightingGroup.fixtureModel, 'TL-SV3103')
    assert.strictEqual(lightingGroup.channelCount, '18', 'replace must use the selected channel mode')
    assert.strictEqual(lightingGroup.fixtureCount, '3')
    verifyDmxCatalogWorkspaceImport('replace', [
      ['TL-SV3103', '18', '3', 'A'],
    ], ['A001', 'A019', 'A037'])
    storage.set(dmxPreferencesKey, dmxPreferencesBeforeProductImport)

    const nonDmxLightingDetailPage = loadPage('pages/products/detail.js')
    nonDmxLightingDetailPage.onLoad({ type: 'lighting', model: 'TL-SL643' })
    assertProjectedDetail(nonDmxLightingDetailPage, 'lighting', 'TL-SL643')
    assert.strictEqual(nonDmxLightingDetailPage.data.product.dmxChannelGuide, null)
    assert.strictEqual(nonDmxLightingDetailPage.data.product.modules[0].actionable, false)
    console.log(`产品详情视图载荷：${detailPayloads.map((item) => (
      `${item.type} ${item.viewBytes}/${item.fullBytes} bytes`
    )).join('；')}。`)

    const channelGuidePage = loadPage('pages/dmx-address/channel-guide.js')
    assertWxmlHandlers(channelGuidePage, 'pages/dmx-address/channel-guide.wxml')
    const channelGuideWxml = fs.readFileSync(path.join(root, 'pages/dmx-address/channel-guide.wxml'), 'utf8')
    assert(channelGuideWxml.includes('class="range-list"'), '通道资料页缺少范围列')
    assert(!/<[^>]*(?:wx:if[^>]*wx:for|wx:for[^>]*wx:if)[^>]*>/s.test(channelGuideWxml),
      '通道资料页不得在同一节点混用 wx:if 与 wx:for，以免 wx:else 真机编译失败')
    assert(!channelGuideWxml.includes('toggleRanges') && !channelGuideWxml.includes('expanded'),
      '通道资料页不应保留展开交互')
    channelGuidePage.onLoad({ model: encodeURIComponent('TL-SV3103') })
    assert.strictEqual(channelGuidePage.data.empty, false)
    assert.strictEqual(channelGuidePage.data.guide.channels.length, 14)
    assert.deepStrictEqual(channelGuidePage.data.guide.modes.map((mode) => mode.channelCount), [14, 16, 18])
    channelGuidePage.switchMode({ currentTarget: { dataset: { channelCount: 16 } } })
    assert.strictEqual(channelGuidePage.data.guide.channelCount, 16)
    assert(channelGuidePage.data.guide.channels.some((channel) => channel.ranges.length))
    assert(channelGuidePage.data.guide.channels.every((channel) => !Object.prototype.hasOwnProperty.call(channel, 'expanded')))
    channelGuidePage.onLoad({ model: 'TL-SV3103', channelCount: 'invalid' })
    assert.strictEqual(channelGuidePage.data.guide.channelCount, 14)
    channelGuidePage.onLoad({ model: 'TL-SL612' })
    assert.strictEqual(channelGuidePage.data.empty, false)
    assert.strictEqual(channelGuidePage.data.guide.channelCount, 4)
    assert.strictEqual(channelGuidePage.data.guide.channels.length, 4)

    const missingProductPage = loadPage('pages/products/detail.js')
    missingProductPage.onLoad({ type: 'speaker', model: 'NOT-FOUND' })
    assert.strictEqual(missingProductPage.data.product, null)
    assert.strictEqual(navigationTitle, '产品资料')

    const projectPage = loadPage('pages/records/project.js')
    assertWxmlHandlers(projectPage, 'pages/records/project.wxml')
    projectPage.onLoad({ id: project.id })
    assert.strictEqual(projectPage.data.project.id, project.id)
    assert.strictEqual(Object.hasOwn(projectPage.data, 'storageHealth'), false,
      'project detail does not populate unrendered storage usage data')
    const projectRecordIds = recordsApi.getProjectRecords(project.id).map((record) => record.id).sort()
    const renderedProjectRecordIds = projectPage.data.recordGroups.flatMap((group) => group.records)
      .map((record) => record.id).sort()
    assert.deepStrictEqual(renderedProjectRecordIds, projectRecordIds,
      '项目详情 recordGroups 使用计算记录稳定 ID 对应当前项目关联')
    assert.strictEqual(Object.hasOwn(projectPage.data, 'records'), false,
      'project detail does not duplicate record IDs alongside rendered record groups')
    assert.strictEqual(projectPage.launchProjectModule, undefined)
    assert.strictEqual(projectPage.openProjectCalculatorPicker, undefined)
    assert.strictEqual(projectPage.data.recordGroups.length, 2)
    projectPage.startEditProject()
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: '交易集团二楼会议室' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'venueName' } }, detail: { value: '二楼多功能会议室' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'engineer' } }, detail: { value: '调试一组' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'notes' } }, detail: { value: '复核主扩与补声电平' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'roomLengthText' } }, detail: { value: '12' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'roomWidthText' } }, detail: { value: '8' } })
    projectPage.onProjectFieldInput({ currentTarget: { dataset: { field: 'roomHeightText' } }, detail: { value: '4' } })
    projectPage.onProjectDateChange({ detail: { value: '2026-07-16' } })
    projectPage.saveProjectDetails()
    assert.strictEqual(projectPage.data.project.name, '交易集团二楼会议室')
    assert.strictEqual(projectPage.data.project.venueName, '二楼多功能会议室')
    const projectWxml = fs.readFileSync(path.join(root, 'pages/records/project.wxml'), 'utf8')
    assert(projectWxml.includes('bindtap="openProjectReport"')
      && !projectWxml.includes('generateProjectReportImage')
      && !projectWxml.includes('canvas-id="projectReportCanvas"'),
    '项目详情应将完整报告交给独立分页报告页')
    assert(projectWxml.includes('data-id="{{record.id}}" bindtap="onProjectItemTap"')
      && projectWxml.includes('data-swipe-type="record"')
      && projectWxml.includes('catchtap="onProjectSwipeDelete"'),
    '项目计算记录应保留稳定 ID 打开入口，并通过受控的项目内左滑移除入口操作')
    assert(!projectWxml.includes('添加项目模块')
      && !projectWxml.includes('添加模块</button>')
      && !projectWxml.includes('wiringLines')
      && !projectWxml.includes('openProjectWiring')
      && !projectWxml.includes('data-swipe-type="line"')
      && !projectWxml.includes('添加线路</button>'),
    '项目详情只保留计算与灯位内容，不再提供项目布线入口或线路行操作')
    assert(!projectWxml.includes('moduleProgress')
      && !Object.hasOwn(projectPage.data, 'moduleProgress')
      && !Object.hasOwn(projectPage.data, 'moduleOptions'),
    '项目详情不传入无入口的计算菜单或未渲染进度宫格')
    projectPage.openProjectReport()
    assert.strictEqual(navigatedUrl, `/pages/records/report?id=${encodeURIComponent(project.id)}`,
      '项目报告入口必须把稳定项目 ID 传给独立报告页')
    const reportPage = loadPage('pages/records/report.js')
    assertWxmlHandlers(reportPage, 'pages/records/report.wxml')
    reportPage.onLoad({ id: project.id })
    assert.strictEqual(reportPage.projectId, project.id)
    const reportItems = reportPage.data.selectionSections.flatMap((section) => section.key === 'wiring'
      ? section.groups.flatMap((group) => group.rows)
      : section.items)
    const reportItemIds = reportItems.map((item) => item.id)
    const reportRecordIds = reportItems.filter((item) => item.type === 'calculation').map((item) => item.id)
      .map((id) => id.slice('record:'.length)).sort()
    assert.deepStrictEqual(reportRecordIds, projectRecordIds,
      '报告候选应按稳定计算记录 ID 完整覆盖项目记录')
    assert.strictEqual(reportPage.data.selectedCount, reportItemIds.length,
      '报告初始选择未包含全部真实项目内容')
    assert(reportPage.data.totalCount >= projectRecordIds.length)
    const selectedBeforeToggle = reportPage.data.selectedCount
    const firstReportItemId = reportPage.data.selectedItemIds[0]
    reportPage.toggleReportItem({ currentTarget: { dataset: { id: firstReportItemId } } })
    assert.strictEqual(reportPage.data.selectedCount, selectedBeforeToggle - 1,
      '分页报告选择没有按稳定候选 ID 更新')
    reportPage.toggleReportItem({ currentTarget: { dataset: { id: firstReportItemId } } })
    assert.strictEqual(reportPage.data.selectedCount, selectedBeforeToggle)
    const reportWxml = fs.readFileSync(path.join(root, 'pages/records/report.wxml'), 'utf8')
    assert(reportWxml.includes('bindtap="toggleAllReportItems"')
      && reportWxml.includes('bindtap="toggleReportItem"')
      && reportWxml.includes('bindtap="generateReport"')
      && reportWxml.includes('bindtap="generateReportPdf"')
      && reportWxml.includes('bindtap="shareReportPdf"')
      && reportWxml.includes('projectReportPdfCanvas')
      && !reportWxml.includes('bindtap="inspectReportPages"')
      && !reportWxml.includes('bindtap="saveAllReportPages"')
      && !reportWxml.includes('bindtap="shareCurrentReportPage"'),
    '独立项目报告缺少选择、分页预览或 PDF 导出/分享操作，或仍暴露图片预览/保存入口')

    const preferenceKeys = [
      'audioTool.limiter.preferences',
      'audioTool.spl.preferences',
      'audioTool.cable.preferences',
      'audioTool.camera.preferences',
      'audioTool.ledScreen.preferences',
      'audioTool.gainStructure.preferences',
      'audioTool.dmxAddress.preferences',
    ]
    preferenceKeys.forEach((key) => storage.set(key, { test: true }))
    toolsPage.openSettings()
    assert.strictEqual(navigatedUrl, '/pages/settings/settings', '工具页设置入口未打开设置页')
    const settingsPage = loadPage('pages/settings/settings.js')
    assertWxmlHandlers(settingsPage, 'pages/settings/settings.wxml')
    settingsPage.onShow()
    assert.strictEqual(typeof settingsPage.resetPreferences, 'undefined', '设置不再提供一键重置')
    const settingsWxml = fs.readFileSync(path.join(root, 'pages/settings/settings.wxml'), 'utf8')
    assert(!settingsWxml.includes('resetPreferences') && settingsWxml.includes('open-type="feedback"') &&
      settingsWxml.includes('bindtap="openAbout"') && settingsWxml.includes('bindchange="onToolVisibilityChange"'))
    settingsPage.onToolVisibilityChange({ currentTarget: { dataset: { id: 'camera' } }, detail: { value: false } })
    toolsPage.onShow()
    assert(!toolsPage.data.tools.some(({ id }) => id === 'camera'), '关闭工具显示后返回首页应立即隐藏入口')
    settingsPage.openAbout()
    assert.strictEqual(navigatedUrl, '/pages/settings/about', '关于页应使用独立路由')
    const aboutPage = loadPage('pages/settings/about.js')
    assertWxmlHandlers(aboutPage, 'pages/settings/about.wxml')
    aboutPage.onShow()
    assert(aboutPage.data.appVersion && aboutPage.data.productDataDate, '关于页保留版本和资料复核日期')
    preferenceKeys.forEach((key) => assert(storage.has(key), `${key} 不应被设置操作清除`))
    assert(storage.has('audioTool.toolVisibility.v1'), '工具显示偏好应保留')
    settingsPage.onToolVisibilityChange({ currentTarget: { dataset: { id: 'camera' } }, detail: { value: true } })
    toolsPage.onShow()
    assert.strictEqual(toolsPage.data.tools.length, toolRegistry.getTools().length, '重新启用后全部工具应重新显示')

    delete global.Page
    delete global.wx
  }

  return {
    checkDmxAddressLazyChannelGuide,
    checkSharedResultReportPreviewTemplate,
    checkPageControllers,
  }
}

module.exports = { createPageControllerChecks }
