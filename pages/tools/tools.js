'use strict'

const { CATEGORY_FILTERS } = require('../../utils/tool-registry')
const { vibrate } = require('../../utils/haptics')
const { activatePrimaryTab } = require('../../utils/primary-navigation')
const { readToolVisibility, getVisibleTools } = require('../../utils/tool-visibility')
let performanceProbe = {}
try { performanceProbe = require('../../utils/performance') } catch (error) {}

function probe(method, route) {
  try { performanceProbe[method](route) } catch (error) {}
}

function projectToolCards(tools) {
  return tools.map(({ id, title, subtitle, icon, path }) => ({ id, title, subtitle, icon, path }))
}

Page({
  data: {
    categories: CATEGORY_FILTERS,
    activeCategory: '全部',
    tools: [],
    visibilityError: '',
  },

  onShow() {
    this._toolNavigationPending = null
    probe('markToolLoadHomeShown')
    if (!activatePrimaryTab('tools')) return
    this.refreshTools()
  },

  onHide() {
    probe('markToolLoadHomeHidden')
  },

  refreshTools(activeCategory = this.data.activeCategory) {
    const visibility = readToolVisibility()
    this.setData({
      activeCategory,
      tools: projectToolCards(getVisibleTools(activeCategory, visibility)),
      visibilityError: visibility.ok ? '' : visibility.error,
    })
  },

  onCategoryTap(event) {
    const category = event.currentTarget.dataset.category
    if (!CATEGORY_FILTERS.includes(category)) return
    if (category === this.data.activeCategory) return
    this.refreshTools(category)
    vibrate('light')
  },

  onToolNavigationTap(event) {
    if (this._toolNavigationPending) return
    const route = event && event.currentTarget && event.currentTarget.dataset
      ? event.currentTarget.dataset.loadRoute
      : ''
    if (!route) return
    const attempt = {}
    this._toolNavigationPending = attempt
    probe('beginToolLoadProbe', route)
    const fail = () => {
      if (this._toolNavigationPending !== attempt) return
      this._toolNavigationPending = null
      probe('beginToolLoadProbe', '')
    }
    try { wx.navigateTo({ url: route, fail }) } catch (error) { fail() }
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },
})
