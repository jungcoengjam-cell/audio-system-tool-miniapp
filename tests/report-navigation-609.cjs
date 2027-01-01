'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const { MAX_JPEG_BYTES, MAX_PAGES } = require('../pages/records/report-pdf')

let controller
global.Page = (config) => { controller = config }
const reportFiles = new Map()
global.wx = {
  env: { USER_DATA_PATH: '/local' },
  getImageInfo() {}, createSelectorQuery() {}, canvasToTempFilePath() {}, showToast() {},
  getFileSystemManager: () => ({
    writeFile({ filePath, data, success }) { reportFiles.set(filePath, Buffer.from(data)); success?.({}) },
    appendFile({ filePath, data, success }) {
      reportFiles.set(filePath, Buffer.concat([reportFiles.get(filePath) || Buffer.alloc(0), Buffer.from(data)]))
      success?.({})
    },
    unlink({ filePath, success }) { reportFiles.delete(filePath); success?.({}) },
  }),
}
require('../pages/records/report')

function preview(body, lightingDetails = 0, dmx = 0, tools = 0) {
  const selectedIds = ['record:one', 'lighting:one']
  const page = {
    ...controller,
    data: {
      ...controller.data, hasSelection: true, selectedItemIds: selectedIds,
      canIncludeLightingDetails: true, includeLightingDetails: !!lightingDetails,
      canIncludeDmxDetails: true, includeDmxDetails: !!dmx,
    },
    setData(update, callback) { Object.assign(this.data, update); callback?.() },
    reportSource: {}, refreshSourceForGeneration: () => true,
    _reportRevision: 1, _sourceFingerprint: 'source',
    _buildingSignature: JSON.stringify({
      source: 'source', selectedIds: [...selectedIds].sort(),
      includeLightingDetails: !!lightingDetails, includeDmxDetails: !!dmx,
    }),
    _buildingPayload: {
      pages: Array(body),
      attachments: [
        { title: '灯位局部图', pages: Array(lightingDetails) },
        { title: '逐灯 DMX 地址表', pages: Array(dmx) },
      ].filter((item) => item.pages.length),
    },
    _renderedPages: Array.from({ length: body + lightingDetails + dmx + tools }, (_, i) => ({
      path: '/page-' + i, pageNumber: i + 1, width: 2, height: 2,
    })),
  }
  page.finishReportGeneration(1)
  return page
}

function verifyNavigation() {
  const page = preview(16, 22, 3, 2)
  const { data } = page
  assert.deepEqual(data.reportChapters, [
    { title: '正文', index: 0 }, { title: '灯位局部图', index: 16 },
    { title: '逐灯 DMX 地址表', index: 38 }, { title: '工具图', index: 41 },
  ])
  assert.deepEqual(preview(1, 0, 2).data.reportChapters, [
    { title: '正文', index: 0 }, { title: '逐灯 DMX 地址表', index: 1 },
  ])
  const original = page._reportPages
  for (const { index } of data.reportChapters) {
    const anchor = data.previewAnchor
    page.toggleReportDirectory()
    assert.equal(data.directoryOpen, true)
    page.jumpToReportPage({ currentTarget: { dataset: { index } } })
    assert.equal(data.directoryOpen, false)
    assert.equal(data.currentPagePath, original[index].path)
    assert.notEqual(data.previewAnchor, anchor)
  }
  for (let i = 0; i < 3; i++) {
    const anchor = data.previewAnchor
    page.toggleReportDirectory()
    page.jumpToReportPage({ currentTarget: { dataset: {} }, detail: { value: '42' } })
    assert.equal(data.currentPageNumber, 43)
    assert.notEqual(data.previewAnchor, anchor)
    assert.equal(data.directoryOpen, false)
  }
  page.nextReportPage()
  assert.equal(data.currentPageNumber, 43)
  page.previousReportPage()
  assert.equal(data.currentPageNumber, 42)
  page.toggleReportDirectory()
  page.toggleReportDirectory()
  assert.equal(data.directoryOpen, false)
  page.toggleReportDirectory()
  page.backToSelection()
  page.generateReport()
  assert.equal(data.directoryOpen, false)
  assert.equal(data.currentPageNumber, 1)
  assert.equal(data.reportChapters.length, 4)
  assert.equal(page._reportPages, original)
  page.backToSelection()
  page.data.isGenerating = true
  page.cancelReportGeneration()
  page.finishReportGeneration(1)
  assert.equal(data.mode, 'select')
  assert.deepEqual(data.selectedItemIds, ['record:one', 'lighting:one'])
  const template = fs.readFileSync(require.resolve('../pages/records/report.wxml'), 'utf8')
  assert.match(template, /scroll-into-view="{{previewAnchor}}"/)
  for (const anchor of ['reportTopA', 'reportTopB']) assert.ok(template.includes('id="' + anchor + '"'))
  assert.match(template, /range-key="pageNumber".*bindchange="jumpToReportPage"/)
  assert.match(template, /bindtap="backToSelection">返回调整选项/)
}

async function verifyExport() {
  assert.equal(preview(MAX_PAGES).data.pdfLimitText, '')
  const large = preview(116, 2, 2, 1)
  assert.match(large.data.pdfLimitText, /121.*120/)
  large.generateReportPdf()
  assert.equal(large._pdfPromise, undefined)
  large.backToSelection()
  assert.equal(large.data.includeLightingDetails && large.data.includeDmxDetails, true)
  large.generateReport()
  assert.match(large.data.pdfLimitText, /121.*120/)

  const page = preview(1, 1)
  const converted = []
  const removed = []
  page.exportReportPageAsJpeg = ({ path }) => {
    converted.push(path)
    return { path: path + '.jpg', width: 2, height: 2 }
  }
  page.removeReportFile = (path) => removed.push(path)
  page.readReportFile = () => Uint8Array.from([255, 216, 1, 255, 217])
  page.getReportFileInfo = () => 0
  page.generateReportPdf()
  await page._pdfPromise
  assert.match(page.data.pdfStatusText, /大小无效/)
  assert.equal(page.data.pdfLimitText, '')
  assert.deepEqual(page.data.selectedItemIds, ['record:one', 'lighting:one'])
  page.getReportFileInfo = (path) => path === '/page-0.jpg' ? 5 : MAX_JPEG_BYTES - 4
  page.generateReportPdf()
  await page._pdfPromise
  assert.match(page.data.pdfLimitText, /32 MiB/)
  assert.ok(removed.includes('/page-0.jpg') && removed.includes('/page-1.jpg'))
  assert.ok(removed.some((path) => path.endsWith('.pdf')), 'over-limit generation removes its partial PDF')
  page.backToSelection()
  assert.equal(page.data.includeLightingDetails, true)
  page.generateReport()
  assert.match(page.data.pdfLimitText, /32 MiB/)

  const valid = preview(2)
  valid.exportReportPageAsJpeg = page.exportReportPageAsJpeg
  valid.getReportFileInfo = () => 5
  valid.readReportFile = page.readReportFile
  valid.removeReportFile = page.removeReportFile
  valid._pdfChunks = []
  valid.writeReportFile = (_, bytes, append = false) => {
    if (!append) valid._pdfChunks = []
    assert.equal(append, valid._pdfChunks.length > 0, 'PDF file writes a fresh header then appends each segment')
    valid._pdfChunks.push(Buffer.from(bytes))
    if (!append) assert.ok(Buffer.from(bytes).includes('/Count 2'))
  }
  valid.generateReportPdf()
  valid.backToSelection()
  await valid._pdfPromise
  assert.equal(valid.data.reportPdfPath, '')
  valid.generateReport()
  valid.nextReportPage()
  valid.generateReportPdf()
  await valid._pdfPromise
  assert.match(valid.data.reportPdfPath, /\.pdf$/)
  assert.ok(Buffer.concat(valid._pdfChunks).includes(Buffer.from('%%EOF\n')))
  assert.deepEqual(converted.slice(-2), ['/page-0', '/page-1'])
  assert.equal(valid.data.currentPageNumber, 2)
}

verifyNavigation()
verifyExport().then(() => console.log('Report navigation and PDF limits passed (body, lighting and DMX chapters).'))
