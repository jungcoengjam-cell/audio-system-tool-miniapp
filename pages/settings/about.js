'use strict'

const { APP_VERSION, PRODUCT_DATA_DATE } = require('../../data/app-meta')
const { getStorageHealth } = require('../../utils/records')

Page({
  data: {
    appVersion: APP_VERSION,
    productDataDate: PRODUCT_DATA_DATE,
    storageHealth: null,
  },

  onShow() {
    const health = getStorageHealth()
    this.setData({ storageHealth: health?.limitSize > 0 ? health : null })
  },
})
