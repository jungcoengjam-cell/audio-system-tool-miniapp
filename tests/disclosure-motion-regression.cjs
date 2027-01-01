'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const disclosureCases = [
  {
    file: 'pages/led-screen/led-screen.wxml',
    id: 'led-viewing-details-content',
    state: 'viewingDetailsExpanded',
    content: ['viewing-details', 'result.viewingDetailsText'],
  },
]

for (const item of disclosureCases) {
  const source = fs.readFileSync(path.join(root, item.file), 'utf8')
  const openingTag = source.split(/\r?\n/).find((line) => line.includes(`id="${item.id}"`))
  assert.ok(openingTag, `${item.file} keeps the disclosure wrapper in the template`)
  assert.ok(openingTag.includes('class="disclosure-motion '), `${item.file} uses the shared disclosure grid`)
  assert.ok(openingTag.includes(`{{${item.state} ? 'disclosure-motion-open' : ''}}`),
    `${item.file} maps its existing boolean directly to the expanded class`)
  assert.ok(openingTag.includes(`aria-hidden="{{!${item.state}}}"`),
    `${item.file} hides collapsed contents from accessibility navigation`)
  assert.ok(!openingTag.includes('wx:if='), `${item.file} does not destroy the disclosure subtree while closing`)
  assert.ok(source.includes('<view class="disclosure-motion-inner">'), `${item.file} clips content inside the grid row`)
  for (const marker of item.content) assert.ok(source.includes(marker), `${item.file} retains ${marker}`)
  if (item.control) {
    const control = source.split(/\r?\n/).find((line) => line.includes(item.control))
    assert.ok(control && control.includes('aria-expanded="{{showFullExplanation}}"')
      && control.includes(`aria-controls="${item.id}"`), 'basis disclosure keeps its expanded/control relationship')
  }
}

const basisTemplate = fs.readFileSync(path.join(root, 'pages/basis/detail.wxml'), 'utf8')
assert(!/data-reading-tab|data-reading-panel|activeTab|selectReadingTab/.test(basisTemplate),
  'basis detail opens the complete article directly without reading-mode tabs')
for (const field of ['what', 'inputs', 'method', 'limits', 'sourceSummary']) {
  assert(basisTemplate.includes(`data-basis-field="${field}"`), `basis article keeps the ${field} content marker`)
}
const basisFieldOrder = ['what', 'inputs', 'method', 'limits', 'sourceSummary']
  .map((field) => basisTemplate.indexOf(`data-basis-field="${field}"`))
assert(basisFieldOrder.every((position, index) => position >= 0 && (index === 0 || position > basisFieldOrder[index - 1])),
  'basis article keeps the requested field order')
assert(!basisTemplate.includes('disclosure-motion') && !basisTemplate.includes('toggleFullExplanation'),
  'basis article does not add a boolean disclosure wrapper')
for (const field of ['figure', 'inputRows', 'methodSections', 'limitRows', 'sourceRows']) {
  assert(basisTemplate.includes(`article.${field}`), `basis article renders article.${field}`)
}
assert(basisTemplate.includes('data-basis-formula-id="{{segment.id}}"'),
  'basis formulas retain their stable content identifiers')

const appStyles = fs.readFileSync(path.join(root, 'app.wxss'), 'utf8')
assert.ok(appStyles.startsWith('@import "styles/disclosure-motion.wxss";'), 'the shared motion style loads globally')
const motionStyles = fs.readFileSync(path.join(root, 'styles/disclosure-motion.wxss'), 'utf8')
assert.match(motionStyles, /grid-template-rows:minmax\(0,0fr\)/)
assert.match(motionStyles, /\.disclosure-motion-open\{grid-template-rows:minmax\(0,1fr\);opacity:1\}/)
assert.match(motionStyles, /opacity:0;transition:grid-template-rows 210ms/)
assert.match(motionStyles, /\.disclosure-motion-inner\{min-height:0;overflow:hidden\}/)
assert.match(motionStyles, /\.disclosure-motion:not\(\.disclosure-motion-open\)\{pointer-events:none\}/)
assert.match(motionStyles, /prefers-reduced-motion:reduce\)\{\.disclosure-motion\{transition:none!important\}\}/)

console.log('Disclosure motion regression checks passed (LED section, direct basis article, accessibility state, and reduced motion).')
