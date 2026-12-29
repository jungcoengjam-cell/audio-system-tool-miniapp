'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { packRows, createStringConstants, renderRow } = require('./generate-stage-lighting.cjs')

const root = path.resolve(__dirname, '../..')
for (const file of ['data/equipment.js', 'pages/products/data/speaker-specifications.js']) {
  const input = 'docs/catalog-source/' + path.basename(file, '.js') + '.json'
  const source = require(path.join(root, input))
  const output = path.join(root, file)
  const lines = [`// Generated from ${input} by tests/package-reclaim/generate-audio-catalog.cjs.`]
  const groups = Object.entries(source).map(([name, items]) => {
    const keyed = name === 'speakerSpecifications'
    const { schemas, rows } = packRows(keyed ? Object.values(items) : items)
    const models = keyed && Object.keys(items)
    return { name, keyed, schemas, rows, models }
  })
  const { names, declaration } = createStringConstants(groups.flatMap(group => group.rows))
  if (declaration) lines.push(declaration)
  for (const { name, keyed, schemas, rows, models } of groups) {
    lines.push(`const ${name}Fields = ${JSON.stringify(schemas)}`,
      `const ${name} = ${keyed ? 'Object.fromEntries(' : ''}[`,
      ...rows.map((row, i) => '  ' + renderRow(row, names, keyed ? models[i] : undefined) + ','),
      `].map(([${keyed ? 'model, ' : ''}schema, values]) => {`,
      '  const item = {}',
      `  ${name}Fields[schema].forEach((key, index) => { item[key] = values[index] })`,
      keyed ? '  return [model, item]' : '  return item',
      keyed ? '}))' : '})')
  }
  lines.push(`module.exports = { ${Object.keys(source).join(', ')} }`, '')
  const generated = lines.join('\n')
  if (process.argv.includes('--check')) {
    assert(fs.readFileSync(output, 'utf8') === generated, file + ' 需要重新生成')
  } else {
    fs.writeFileSync(output, generated)
  }
  const result = require(output)
  assert.deepStrictEqual(result, source)
  assert(JSON.stringify(result) === JSON.stringify(source), file + ' 字段顺序改变')
  console.log(file, Buffer.byteLength(generated), 'bytes, all fields match', input)
}
