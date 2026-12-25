// 这里只控制操作栏的显隐，按钮沿用各工具的处理函数。
module.exports = {
  toggleResultActions() {
    if (this._resultActionsTimer || this.data.resultActionsVisible) return this.hideResultActions()
    this._resultActionsTimer = setTimeout(() => this.hideResultActions(), 3000)
    const afterShow = this.prepareResultReport && (() => {
      const defer = wx.nextTick || setTimeout
      defer(() => this.prepareResultReport())
    })
    if (!this._resultCanvas || this._resultFrame) {
      this.setData({ resultActionsVisible: true, resultActionsPreview: this._resultFrame || '' }, afterShow)
      return
    }
    // 原生画布会挡住普通按钮。只在第一次唤出时截取当前帧，重绘后再更新。
    wx.canvasToTempFilePath({
      canvas: this._resultCanvas,
      complete: ({ tempFilePath }) => {
        if (!this._resultActionsTimer) return
        this._resultFrame = tempFilePath
        this.setData({ resultActionsVisible: true, resultActionsPreview: tempFilePath || '' }, afterShow)
      },
    }, this)
  },

  setResultCanvas(canvas) {
    if (this._resultActionsTimer) this.hideResultActions()
    this._resultCanvas = canvas
    this._resultFrame = ''
  },

  hideResultActions() {
    clearTimeout(this._resultActionsTimer)
    this._resultActionsTimer = null
    if (this.data.resultActionsVisible) this.setData({ resultActionsVisible: false })
  },
}
