'use strict'

const { getBasisTool } = require('../../utils/tool-registry')

function openBasis(event) {
  const tool = getBasisTool(event.currentTarget.dataset.tool)
  if (tool) navigateToolLink(this, tool, true)
}

function navigateToolLink(page, tool, toArticle = false) {
  if (page._toolLinkPending) return
  const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
  const previous = pages[pages.length - 2]
  const route = previous?.route?.replace(/^\//, '')
  // Popping a tool would discard its unsaved inputs, even when it came from this article.
  const returning = !toArticle && route === tool.path.slice(1)
  page._toolLinkPending = true
  const fail = () => {
    page._toolLinkPending = false
    wx.showToast({ title: toArticle ? '依据打开失败，请重试' : '工具打开失败，请重试', icon: 'none' })
  }
  if (returning) wx.navigateBack({ delta: 1, fail })
  else wx.navigateTo({ url: toArticle ? tool.basisPath : tool.path, fail })
}

// Keep the filtered batch until the selector has finished closing and navigation succeeds.
function productDetailAfterClose(page, type, model) {
  const { selectorItems, selectorTotalCount } = page.data
  const matches = page._selectorMatches
  return () => wx.navigateTo({
    url: `/pages/products/detail?type=${type}&model=${encodeURIComponent(model)}`,
    fail() {
      if (!page._pageVisible || page._isUnloaded || page.data.selectorVisible
        || page.data.shareSheetVisible || page.data.projectSheetVisible || page._activePageContainerOverlay) return
      page._selectorMatches = matches
      page.openPageContainerOverlay?.('selector')
      page.pauseReminderClock?.()
      page.setData({ selectorVisible: true, selectorItems, selectorTotalCount })
      wx.showToast({ title: '资料打开失败，请重试', icon: 'none' })
    },
  })
}

module.exports = { openBasis, navigateToolLink, productDetailAfterClose }
