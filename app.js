const { initializePrimaryNavigation } = require('./utils/primary-navigation')
const PROJECT_WIRING_RETIREMENT_KEY = 'audioTool.projectWiringRetirement.v1'

App({
  globalData: {
    primaryNavigation: { launchPath: '', restoreAllowed: false, restoreChecked: true },
  },
  onLaunch(options = {}) {
    this.globalData.primaryNavigation = initializePrimaryNavigation(options)
    if (typeof wx === 'undefined' || typeof wx.getStorageSync !== 'function') return
    try {
      if (wx.getStorageSync(PROJECT_WIRING_RETIREMENT_KEY) === 1) return
      require('./utils/records').retireProjectWiringData()
    } catch (error) {
      // Storage retirement is retried by the existing records initialization path.
    }
  },
})
