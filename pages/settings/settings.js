'use strict'

const { APP_VERSION } = require('../../data/app-meta')
const { getStorageHealth } = require('../../utils/records')
const { vibrate } = require('../../utils/haptics')
const { getTools } = require('../../utils/tool-registry')
const { readToolVisibility, setToolVisible, repairToolVisibility } = require('../../utils/tool-visibility')

Page({
  data: {
    appVersion: APP_VERSION,
    toolGroups: [],
    visibilityError: '',
    visibilityRepairable: false,
    storageWarning: false,
  },

  onShow() {
    this.refreshToolVisibility()
  },

  refreshToolVisibility() {
    const state = readToolVisibility()
    const hidden = new Set(state.hiddenIds)
    const tools = getTools().map(({ id, title, icon }) => ({ id, title, icon }))
    this.setData({
      toolGroups: [
        { title: '已启用的功能', enabled: true, rows: tools.filter(tool => !hidden.has(tool.id)) },
        { title: '未启用的功能', enabled: false, rows: tools.filter(tool => hidden.has(tool.id)) },
      ],
      visibilityError: state.ok ? '' : state.error,
      visibilityRepairable: Boolean(state.repairable),
      storageWarning: Boolean(getStorageHealth()?.warning),
    })
  },

  repairToolVisibility() {
    wx.showModal({
      title: '修复功能设置',
      content: '仅重置工具显示设置，修复后所有工具都会显示。项目、收藏和计算记录不会改变。',
      confirmText: '修复',
      success: ({ confirm }) => {
        if (!confirm) return
        const repaired = repairToolVisibility()
        this.refreshToolVisibility()
        wx.showToast({ title: repaired ? '功能设置已修复' : '修复失败，请重试', icon: repaired ? 'success' : 'none' })
      },
    })
  },

  onToolVisibilityChange(event) {
    const id = event.currentTarget.dataset.id
    const visible = event.detail.value
    const group = this.data.toolGroups.find(item => item.rows.some(row => row.id === id))
    const changed = Boolean(group && group.enabled !== visible)
    if (!setToolVisible(id, visible)) {
      wx.showToast({ title: '保存失败，请重试', icon: 'none' })
      this.setData({ toolGroups: [] }, () => this.refreshToolVisibility())
      return
    }
    this.refreshToolVisibility()
    if (changed) vibrate('light')
  },

  openAbout() {
    wx.navigateTo({
      url: '/pages/settings/about',
      fail: () => wx.showToast({ title: '打开失败，请重试', icon: 'none' }),
    })
  },
})
