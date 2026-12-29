'use strict'

const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const source = require('../docs/catalog-source/model-cross-reference.json')
const outputPath = path.join(root, 'data/model-alias-search-index.js')
const referencePath = path.join(root, 'pages/products/data/model-cross-reference.js')

function isSearchable(value) {
  return value !== null && value !== undefined
    && String(value).trim() !== '' && String(value).trim() !== '/'
}

function assertEncodable(value, model, field) {
  const text = String(value)
  if (/[|\r\n]/.test(text)) {
    throw new Error(`型号对照索引无法编码：型号 ${JSON.stringify(model)} 的${field} ${JSON.stringify(text)} 含保留分隔符 |、CR 或 LF`)
  }
  return text
}

function buildPackedIndex(data) {
  const models = new Map()
  const ensureModel = (model) => {
    const canonicalModel = assertEncodable(model, model, '原型号')
    if (!models.has(canonicalModel)) models.set(canonicalModel, [])
    return canonicalModel
  }
  const addValue = (model, value) => {
    const canonicalModel = ensureModel(model)
    if (value !== null && value !== undefined) {
      assertEncodable(value, canonicalModel, '对照型号')
    }
    if (!isSearchable(value)) return
    const aliases = models.get(canonicalModel)
    const alias = String(value)
    if (!aliases.includes(alias)) aliases.push(alias)
  }

  Object.entries(data.records || {}).forEach(([model, references]) => {
    ensureModel(model)
    ;(Array.isArray(references) ? references : []).forEach((reference) => {
      ;(Array.isArray(reference.values) ? reference.values : []).forEach((pair) => {
        ;(Array.isArray(pair) ? pair : []).forEach((value) => addValue(model, value))
      })
    })
  })
  Object.entries(data.historical || {}).forEach(([model, references]) => {
    ensureModel(model)
    ;(Array.isArray(references) ? references : []).forEach((reference) => {
      addValue(model, reference.targetModel)
    })
  })

  return [...models].map(([model, aliases]) => (
    [model, ...aliases.filter((alias) => alias !== model)].join('|')
  )).join('\n')
}

function renderPackedIndexModule(packedIndex) {
  const rows = packedIndex.split('\n').map(row => row.split('|'))
  if (rows.some(fields => fields.some(field => /^[a-z]/.test(field)))) {
    return `module.exports = ${JSON.stringify(packedIndex)}\n`
  }

  let previous = []
  const encoded = rows.map(fields => {
    const encodedFields = fields.map((field, index) => {
      const prior = previous[index]
      if (prior === undefined) return field
      let prefixLength = 0
      const limit = Math.min(field.length, prior.length, 25)
      while (prefixLength < limit && field[prefixLength] === prior[prefixLength]) prefixLength += 1
      return prefixLength >= 2
        ? String.fromCharCode(97 + prefixLength) + field.slice(prefixLength)
        : field
    })
    previous = fields
    return encodedFields.join('|')
  }).join('\n')

  return `const encoded=${JSON.stringify(encoded)}
let previous=[]
module.exports=encoded.split('\\n').map(row=>{const fields=row.split('|');for(let index=0;index<fields.length;index++){const field=fields[index];const prefix=field.charCodeAt(0)-97;if(prefix>=2&&prefix<=25)fields[index]=previous[index].slice(0,prefix)+field.slice(1)}previous=fields;return fields.join('|')}).join('\\n')
`
}

function renderReferences(data, packedIndex) {
  // The index lists record models first in source order, then historical-only models.
  // Keep both columns of each pair, including blanks and distinct billing models.
  const names = packedIndex.split('\n')
  const layouts = []
  const rows = Object.entries(data.records).map(([model, references], index) => {
    const columns = ['', ...names[index].split('|')]
    if (columns[1] !== model) throw new Error('型号索引顺序不一致：' + model)
    return references.map(({ sheet, row, values }) => {
      const pairs = values.map(pair => pair.map(value => {
        const column = columns.indexOf(value)
        if (column < 0) throw new Error(`无法关联型号 ${model} 的来源值 ${JSON.stringify(value)}`)
        return column
      }))
      const layout = JSON.stringify([sheet, pairs])
      if (!layouts.includes(layout)) layouts.push(layout)
      return [row, layouts.indexOf(layout)]
    })
  })
  const renderedColumnGroups = Object.entries(data.columnGroups).map(([name, groupRows]) => {
    const tuples = groupRows.map(({ brand, identifierColumn, modelColumn, identifierLabel, modelLabel }) => (
      [brand, identifierColumn, modelColumn, identifierLabel, modelLabel]
    ))
    return `${JSON.stringify(name)}:restoreColumnGroups(${JSON.stringify(tuples)})`
  })

  return `// Generated from docs/catalog-source/model-cross-reference.json by tests/generate-model-alias-search-index.cjs.
const names = require('../../../data/model-alias-search-index').split('\\n')
const layouts = [
  ${layouts.join(',\n  ')}
]
const rows = ${JSON.stringify(rows)}
const records = {}
rows.forEach((references, index) => {
  const columns = names[index].split('|')
  columns.unshift('') // 0 is an explicitly blank source cell.
  records[columns[1]] = references.map(([row, layout]) => {
    const [sheet, pairs] = layouts[layout]
    return { sheet, row, values: pairs.map(([id, model]) => [columns[id], columns[model]]) }
  })
})
const restoreColumnGroups = function (rows) {return rows.map(([brand, identifierColumn, modelColumn, identifierLabel, modelLabel]) => ({brand, identifierColumn, modelColumn, identifierLabel, modelLabel}))}
module.exports = {
  source: ${JSON.stringify(data.source)},
  columnGroups: {${renderedColumnGroups.join(',')}},
  records,
  historical: ${JSON.stringify(data.historical)},
}
`
}

if (require.main === module) {
  const packedIndex = buildPackedIndex(source)
  const references = renderReferences(source, packedIndex)
  const indexModule = renderPackedIndexModule(packedIndex)
  const mode = process.argv[2]
  if (mode === '--check') {
    if (require(outputPath) !== packedIndex || fs.readFileSync(outputPath, 'utf8') !== indexModule
      || fs.readFileSync(referencePath, 'utf8') !== references
      || JSON.stringify(require(referencePath)) !== JSON.stringify(source)) {
      process.stderr.write('型号对照表或搜索索引已过期；运行 node tests/generate-model-alias-search-index.cjs 重建。\n')
      process.exitCode = 1
    } else {
      process.stdout.write(`型号对照索引一致（${packedIndex.split('\n').length} 个型号）。\n`)
    }
  } else if (mode === undefined) {
    fs.writeFileSync(outputPath, indexModule, 'utf8')
    fs.writeFileSync(referencePath, references, 'utf8')
    process.stdout.write(`已写入型号对照表与索引（${packedIndex.split('\n').length} 个型号）。\n`)
  } else {
    process.stderr.write('用法：node tests/generate-model-alias-search-index.cjs [--check]\n')
    process.exitCode = 2
  }
}

module.exports = { buildPackedIndex, renderPackedIndexModule }
