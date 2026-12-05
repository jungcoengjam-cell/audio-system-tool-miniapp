'use strict'

const { getBasisTool } = require('../../utils/tool-registry')
const { vibrate } = require('../../utils/haptics')
const { buildBasisPresentation } = require('./presentation')

function currentRoute(page) {
  const route = page && typeof page.route === 'string' ? page.route : ''
  return route.replace(/^\//, '')
}

Page({
  data: {
    basisTool: null,
    presentation: null,
    notFound: false,
    activeTab: 'quick',
    figureSrc: '',
    figureUsingFallback: false,
    figureImageFailed: false,
    figureZoomOpen: false,
    figureZoomFrame: null,
  },

  onLoad(options = {}) {
    this._figureZoomLayoutRequestToken = 0
    this._figureZoomMeasureRetryTimer = null
    const basisTool = getBasisTool(options.tool)
    if (!basisTool) {
      this.setData({
        basisTool: null,
        presentation: null,
        notFound: true,
        activeTab: 'quick',
        figureSrc: '',
        figureUsingFallback: false,
        figureImageFailed: false,
        figureZoomOpen: false,
        figureZoomFrame: null,
      })
      return
    }
    const presentation = buildBasisPresentation(basisTool)
    this.setData({
      basisTool,
      presentation,
      notFound: false,
      activeTab: 'quick',
      figureSrc: presentation.figure ? presentation.figure.src : '',
      figureUsingFallback: false,
      figureImageFailed: false,
      figureZoomOpen: false,
      figureZoomFrame: null,
    })
  },

  onHide() {
    if (this.data.figureZoomOpen) this.closeFigureZoom()
  },

  selectReadingTab(event) {
    const tab = String(event.currentTarget.dataset.readingTab || '')
    if (!['quick', 'figure', 'full'].includes(tab) || tab === this.data.activeTab) return
    this.invalidateFigureZoomMeasurement()
    this.setData({
      activeTab: tab,
      figureZoomOpen: false,
      figureZoomFrame: null,
    })
    vibrate('light')
  },

  onFigureImageError(event) {
    const imageSrc = String(event.currentTarget.dataset.imageSrc || '')
    const figure = this.data.presentation && this.data.presentation.figure
    if (!figure || !imageSrc || imageSrc !== this.data.figureSrc) return

    if (!this.data.figureUsingFallback && figure.fallbackSrc) {
      this.setData({ figureSrc: figure.fallbackSrc, figureUsingFallback: true, figureImageFailed: false })
      return
    }

    this.invalidateFigureZoomMeasurement()
    this.setData({
      figureImageFailed: true,
      figureZoomOpen: false,
      figureZoomFrame: null,
    })
  },

  retryFigureImage() {
    const figure = this.data.presentation && this.data.presentation.figure
    if (!figure) return
    this.setData({
      figureSrc: figure.src,
      figureUsingFallback: false,
      figureImageFailed: false,
    })
  },

  openFigureZoom() {
    if (!this.data.presentation || !this.data.presentation.figure) return
    if (this.data.figureImageFailed) {
      if (typeof wx.showToast === 'function') wx.showToast({ title: '图示暂不可查看，可重新加载', icon: 'none' })
      return
    }
    const requestToken = this.invalidateFigureZoomMeasurement()
    this.setData({
      figureZoomOpen: true,
      figureZoomFrame: null,
    }, () => {
      if (!this.data.figureZoomOpen || requestToken !== this._figureZoomLayoutRequestToken || this.data.figureZoomFrame) return
      this._figureZoomMeasureRetryTimer = setTimeout(() => {
        this._figureZoomMeasureRetryTimer = null
        this.fallbackFigureZoomStage(requestToken)
      }, 240)
    })
  },

  closeFigureZoom() {
    this.invalidateFigureZoomMeasurement()
    this.setData({
      figureZoomOpen: false,
      figureZoomFrame: null,
    })
  },

  invalidateFigureZoomMeasurement() {
    this._figureZoomLayoutRequestToken = (this._figureZoomLayoutRequestToken || 0) + 1
    this._figureZoomTapBlocked = false
    this._figureZoomTapStart = null
    if (this._figureZoomMeasureRetryTimer !== null) {
      clearTimeout(this._figureZoomMeasureRetryTimer)
      this._figureZoomMeasureRetryTimer = null
    }
    return this._figureZoomLayoutRequestToken
  },

  readFigureZoomStageRect(callback) {
    if (typeof wx.createSelectorQuery !== 'function') {
      callback(null)
      return
    }

    let completed = false
    const finish = rect => {
      if (completed) return
      completed = true
      const width = Number(rect && rect.width)
      const height = Number(rect && rect.height)
      callback(width > 0 && height > 0 ? { width, height } : null)
    }

    try {
      const baseQuery = wx.createSelectorQuery()
      const query = baseQuery && typeof baseQuery.in === 'function' ? baseQuery.in(this) || baseQuery : baseQuery
      const selector = query && typeof query.select === 'function' ? query.select('#basis-zoom-stage') : null
      if (!selector || typeof selector.boundingClientRect !== 'function') {
        finish(null)
        return
      }
      selector.boundingClientRect(finish)
      if (typeof query.exec === 'function') {
        query.exec(results => {
          if (completed) return
          finish(Array.isArray(results) ? results[0] : null)
        })
      } else if (!completed) {
        finish(null)
      }
    } catch (error) {
      finish(null)
    }
  },

  readFigureZoomViewportSize() {
    let info = null
    try {
      if (typeof wx.getWindowInfo === 'function') info = wx.getWindowInfo()
      else if (typeof wx.getSystemInfoSync === 'function') info = wx.getSystemInfoSync()
    } catch (error) {
      info = null
    }
    const width = Number(info && info.windowWidth)
    const height = Number(info && info.windowHeight)
    return width > 0 && height > 0 ? { width, height } : null
  },

  onFigureViewerAfterEnter() {
    if (!this.data.figureZoomOpen || this.data.figureZoomFrame) return
    this.measureFigureZoomStage(this._figureZoomLayoutRequestToken)
  },

  measureFigureZoomStage(requestToken) {
    if (!this.data.figureZoomOpen || requestToken !== this._figureZoomLayoutRequestToken || this.data.figureZoomFrame) return
    this.readFigureZoomStageRect(rect => {
      this.finishFigureZoomMeasurement(rect, requestToken)
    })
  },

  finishFigureZoomMeasurement(rect, requestToken) {
    if (!this.data.figureZoomOpen || requestToken !== this._figureZoomLayoutRequestToken || this.data.figureZoomFrame) return
    if (rect) {
      this.applyFigureZoomStageSize(rect, requestToken)
      return
    }
    const fallbackSize = this.readFigureZoomViewportSize()
    if (fallbackSize) this.applyFigureZoomStageSize(fallbackSize, requestToken)
  },

  fallbackFigureZoomStage(requestToken) {
    if (!this.data.figureZoomOpen || requestToken !== this._figureZoomLayoutRequestToken || this.data.figureZoomFrame) return
    const fallbackSize = this.readFigureZoomViewportSize()
    if (fallbackSize) this.applyFigureZoomStageSize(fallbackSize, requestToken)
    else this.closeFigureZoom()
  },

  applyFigureZoomStageSize(rect, requestToken) {
    if (!this.data.figureZoomOpen || requestToken !== this._figureZoomLayoutRequestToken || this.data.figureZoomFrame) return
    if (this._figureZoomMeasureRetryTimer !== null) {
      clearTimeout(this._figureZoomMeasureRetryTimer)
      this._figureZoomMeasureRetryTimer = null
    }

    const measuredWidth = Number(rect && rect.width)
    const measuredHeight = Number(rect && rect.height)
    if (!(measuredWidth > 0) || !(measuredHeight > 0)) return
    const areaWidth = Math.max(1, Math.floor(measuredWidth))
    const areaHeight = Math.max(1, Math.floor(measuredHeight))
    const fitScale = Math.min(areaWidth / 750, areaHeight / 560)
    const imageWidth = Math.max(1, Math.floor(750 * fitScale))
    const imageHeight = Math.max(1, Math.floor(560 * fitScale))
    this.setData({
      figureZoomFrame: {
        areaWidth,
        areaHeight,
        imageWidth,
        imageHeight,
        x: Math.round((areaWidth - imageWidth) / 2),
        y: Math.round((areaHeight - imageHeight) / 2),
      },
    })
  },

  onFigureViewerBeforeLeave() {
    if (!this.data.figureZoomOpen) return
    this.closeFigureZoom()
  },

  onFigureViewerTouchStart(event) {
    const touches = event && event.touches
    if (!Array.isArray(touches) || touches.length !== 1) {
      this._figureZoomTapBlocked = true
      this._figureZoomTapStart = null
      return
    }
    const touch = touches[0]
    const x = Number(touch && (touch.pageX !== undefined ? touch.pageX : touch.clientX))
    const y = Number(touch && (touch.pageY !== undefined ? touch.pageY : touch.clientY))
    this._figureZoomTapBlocked = false
    this._figureZoomTapStart = Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null
    if (!this._figureZoomTapStart) this._figureZoomTapBlocked = true
  },

  onFigureViewerTouchMove(event) {
    const start = this._figureZoomTapStart
    if (!start) return
    const touches = event && event.touches
    if (!Array.isArray(touches) || touches.length !== 1) {
      this._figureZoomTapBlocked = true
      return
    }
    const touch = touches[0]
    const x = Number(touch && (touch.pageX !== undefined ? touch.pageX : touch.clientX))
    const y = Number(touch && (touch.pageY !== undefined ? touch.pageY : touch.clientY))
    const dx = x - start.x
    const dy = y - start.y
    if (!Number.isFinite(x) || !Number.isFinite(y) || dx * dx + dy * dy > 64) {
      this._figureZoomTapBlocked = true
    }
  },

  onFigureViewerTouchCancel() {
    this._figureZoomTapBlocked = true
    this._figureZoomTapStart = null
  },

  onFigureViewerTap() {
    if (this._figureZoomTapBlocked) {
      return
    }
    this.closeFigureZoom()
  },

  openTool() {
    const tool = this.data.basisTool
    if (!tool) return
    const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
    const previous = pages.length > 1 ? pages[pages.length - 2] : null
    if (currentRoute(previous) === tool.path.replace(/^\//, '')) {
      wx.navigateBack({ delta: 1 })
      return
    }
    wx.navigateTo({ url: tool.path })
  },
})
