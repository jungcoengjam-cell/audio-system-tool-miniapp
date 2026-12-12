'use strict'

let modelAliases = null

function getModelAliasIndex() {
  if (modelAliases) return modelAliases
  const packedRows = require('../data/model-alias-search-index')
  modelAliases = new Map()
  String(packedRows || '').split('\n').forEach((row) => {
    const fields = row.split('|')
    const model = fields.shift()
    if (model) {
      modelAliases.set(model, {
        aliases: fields,
        lowercaseAliases: fields.map((alias) => alias.toLowerCase()),
      })
    }
  })
  return modelAliases
}

function findModelAliasMatches(model, keyword) {
  const query = String(keyword || '').trim().toLowerCase()
  if (!query || !model) return []
  const entry = getModelAliasIndex().get(String(model))
  if (!entry) return []
  const matches = []
  entry.lowercaseAliases.forEach((alias, index) => {
    if (alias.includes(query)) matches.push(entry.aliases[index])
  })
  return matches
}

function formatModelAliasMatches(aliases) {
  const matches = Array.isArray(aliases) ? aliases : []
  if (!matches.length) return ''
  const shown = matches.slice(0, 2).join(' · ')
  return matches.length > 2 ? shown + ' 等' + matches.length + '项' : shown
}

module.exports = { findModelAliasMatches, formatModelAliasMatches }
