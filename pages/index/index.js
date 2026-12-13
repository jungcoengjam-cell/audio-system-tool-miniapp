'use strict'

const { CATEGORY_FILTERS, getBasisTools } = require('../../utils/tool-registry')
const { activatePrimaryTab } = require('../../utils/primary-navigation')
const { readToolVisibility } = require('../../utils/tool-visibility')

function groupBasisTools(tools) {
  const categories = CATEGORY_FILTERS.filter(category => category !== '全部')
  const groups = categories
    .map(category => ({ category, tools: tools.filter(tool => tool.category === category) }))
    .filter(group => group.tools.length)
  return groups
}

Page({
  data: {
    basisTools: [],
    basisGroups: [],
    visibilityError: '',
    visibilityReady: false,
  },

  onShow() {
    if (!activatePrimaryTab('basis')) return
    this.refreshBasisTools()
  },

  refreshBasisTools() {
    const visibility = readToolVisibility()
    const hidden = new Set(visibility.ok ? visibility.hiddenIds : [])
    const basisTools = getBasisTools().filter(tool => !hidden.has(tool.id))
    this.setData({
      basisTools,
      basisGroups: groupBasisTools(basisTools),
      visibilityError: visibility.ok ? '' : visibility.error,
      visibilityReady: true,
    })
  },

  onBasisOpenFail() {
    wx.showToast({ title: '依据打开失败，请重试', icon: 'none' })
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
})
