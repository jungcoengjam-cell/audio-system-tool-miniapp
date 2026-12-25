const { accessLocalImage } = require('../../utils/report-image-actions')
const { drawAndExportReport } = require('../../utils/report-canvas')
const { getResultImageTheme } = require('../result-image-theme')

// 声压级、限幅器、增益结构和线材共用的预生成及弹层状态。
function prepareResultReport() {
  const page = this
  if (!page._pageVisible || !page.data.resultActionsVisible || page.data.shareSheetVisible
    || page.data.resultReportPreviewVisible || page.data.isGeneratingResultReport
    || page.data.isCheckingResultReportCache || page.data.inputPending || page.data.isCalculationPending
    || !(page.data.canUseResultActions || page.data.hasValidResult)) return
  const signature = page.getResultReportSignature()
  const theme = getResultImageTheme()
  const input = page._inputRevision
  const pending = page._reportPreparation
  if (pending && !pending.ready && pending.signature === signature && pending.theme === theme && pending.input === input) return

  const job = { signature, theme, input }
  page._reportPreparation = job
  const current = () => page._reportPreparation === job && page._pageVisible && !page._isUnloaded
    && page._inputRevision === input
  const finish = path => {
    if (!current()) return
    if (theme !== getResultImageTheme() || signature !== page.getResultReportSignature()) path = ''
    if (path) {
      page.resultReportSignature = signature
      page._resultReportImageTheme = theme
      job.ready = true
    }
    if (!path || job.open) page._reportPreparation = null
    if (!job.open) {
      if (path && path !== page.data.resultReportImagePath) page.setData({ resultReportImagePath: path })
      return
    }
    page.setData({
      isGeneratingResultReport: false, resultReportImagePath: path,
      resultReportPreviewVisible: job.cable || Boolean(path),
      ...(job.cable ? { cablePreviewState: path ? '' : 'error' } : {}),
    })
  }
  const generate = () => {
    if (!current()) return
    const drawing = page.generateResultReportImage({ prepare: true })
    if (!drawing) return finish('')
    page.setData({ resultReportCanvasWidth: drawing.width, resultReportCanvasHeight: drawing.height }, () => {
      if (!current()) return
      try {
        drawAndExportReport(page, { ...drawing, isCurrent: current, onSuccess: finish, onFailure: () => finish('') })
      } catch (error) {
        finish('')
      }
    })
  }
  const path = page.data.resultReportImagePath
  if (path && signature === page.resultReportSignature && theme === page._resultReportImageTheme) {
    accessLocalImage(path, () => finish(path), () => {
      if (!current()) return
      page.resultReportSignature = ''
      page.setData({ resultReportImagePath: '' })
      generate()
    })
  } else generate()
}

function openReportSheet(page, changes) {
  const job = page._reportPreparation
  if (job && job.input === page._inputRevision && job.theme === getResultImageTheme()
    && job.signature === page.getResultReportSignature()) {
    job.open = true
    job.cable = Boolean(changes.resultReportPreviewVisible)
    if (job.ready) page._reportPreparation = null
    page.setData({
      ...changes, resultReportPreviewVisible: job.cable || Boolean(job.ready),
      isGeneratingResultReport: !job.ready,
      ...(job.cable && job.ready ? { cablePreviewState: '' } : {}),
    })
    return
  }
  page._reportPreparation = null
  const input = page._inputRevision
  page.setData({ ...changes, isGeneratingResultReport: Boolean(changes.shareSheetVisible) }, () => {
    if (!page._isUnloaded && !page._pageContainerLeave && !page.data.shareSheetClosing
      && !page.data.resultReportPreviewClosing && page._inputRevision === input
      && (page.data.shareSheetVisible || page.data.resultReportPreviewVisible)) page.generateResultReportImage({ opening: true })
  })
}

// 接线助手、摄像机和 LED 沿用各自的缓存，点击时接续校验或导出。
function preparePreview(page, path, valid, render, open) {
  const pending = page._previewJob
  if (pending && !pending.ready && pending.current()) return
  const job = {
    current() {
      if (page._previewJob !== job) return false
      if (page._pageVisible && valid()) return true
      page._previewJob = null
      return false
    },
    open,
    finish(success) {
      if (!job.current()) return
      const requested = job.requested && !page.data.projectDialogVisible && !page.data.selectorVisible
      if (!success) {
        page._previewJob = null
        if (requested) wx.showToast({ title: '图片生成失败，请重试', icon: 'none' })
        return
      }
      job.ready = true
      if (requested) openPreparedPreview(page)
    },
  }
  page._previewJob = job
  const generate = () => {
    if (job.current() && render(job) === false) job.finish(false)
  }
  if (path) accessLocalImage(path, () => job.finish(true), generate)
  else generate()
}

function openPreparedPreview(page) {
  const job = page._previewJob
  if (!job || !job.current()) return false
  if (job.ready) {
    page._previewJob = null
    job.open()
  } else job.requested = true
  return true
}

// 多页报告只发布完整的一组原图。缺页时仅触发一次重建。
function checkReportImages(paths, done) {
  if (typeof wx.getFileSystemManager !== 'function') return done(true)
  let remaining = paths.length
  const finish = exists => {
    if (!remaining) return
    if (exists && --remaining) return
    remaining = 0
    done(exists)
  }
  for (const path of paths) {
    if (!remaining) break
    accessLocalImage(path, () => finish(true), () => finish(false))
  }
}

module.exports = { openReportSheet, prepareResultReport, preparePreview, openPreparedPreview, checkReportImages }
