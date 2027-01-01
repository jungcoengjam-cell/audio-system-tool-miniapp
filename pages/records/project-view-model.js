'use strict'

const { getModuleMetadata } = require('../../utils/record-modules')
const { findModelAliasMatches } = require('../../utils/model-alias-search')
const { filterLightingFixtures } = require('../common/lighting-workspace')

const FILTERS = new Set(['all', 'calculations', 'lighting'])

function text(value) {
  if (value === undefined || value === null) return ''
  return typeof value === 'string' ? value : String(value)
}

function containsQuery(values, query) {
  if (!query) return true
  return values.some((value) => text(value).toLowerCase().includes(query))
}

function getLightingPlacementSummary(layoutValue, fixtureValue) {
  const layout = layoutValue && typeof layoutValue === 'object' ? layoutValue : {}
  const positionsById = layout.positionsById && typeof layout.positionsById === 'object'
    ? layout.positionsById
    : {}
  const rods = [
    ...(Array.isArray(layout.internalRods) ? layout.internalRods : []),
    ...(Array.isArray(layout.frontRods) ? layout.frontRods : []),
    ...(Array.isArray(layout.legacySideRods) ? layout.legacySideRods : []),
  ]
  const validRodIds = new Set(rods
    .filter((rod) => rod && rod.id !== undefined && rod.id !== null)
    .map((rod) => String(rod.id)))
  let placedCount = 0
  let groundCount = 0
  const fixtures = Array.isArray(fixtureValue) ? fixtureValue : []

  fixtures.forEach((fixture) => {
    const fixtureId = String(fixture && fixture.stableId || '')
    const position = positionsById[fixtureId]
    const isGround = Boolean(position && (position.kind === 'ground' || position.ground === true))
    const isOnRod = Boolean(position && !isGround && position.rodId
      && validRodIds.has(String(position.rodId)))
    if (isGround) {
      placedCount += 1
      groundCount += 1
    } else if (isOnRod) {
      placedCount += 1
    }
  })

  return { placedCount, groundCount }
}

function buildProjectContentView(options = {}) {
  const projectId = text(options.projectId)
  const rawFilter = text(options.filter || 'all')
  const filter = FILTERS.has(rawFilter) ? rawFilter : 'all'
  const query = text(options.searchText).trim().toLowerCase()
  const records = (Array.isArray(options.records) ? options.records : [])
    .filter((record) => record && Array.isArray(record.projectIds) && record.projectIds.includes(projectId))
    .filter((record) => containsQuery([
      record.title,
      record.summary,
      record.resultText,
      record.projectNote,
      getModuleMetadata(record.module)?.label,
    ], query) || Object.entries(record.preferences || {}).some(([key, value]) =>
      (typeof value === 'string' || typeof value === 'number') && !/ids?$/i.test(key)
      && (containsQuery([value], query) || /model$/i.test(key) && findModelAliasMatches(value, query).length > 0)))

  const includeCalculations = filter === 'all' || filter === 'calculations'
  const includeLighting = filter === 'all' || filter === 'lighting'
  const hasLightingContext = Boolean(options.hasLightingContext)
  const visibleRecords = includeCalculations ? records : []
  const lightingFixtures = includeLighting && Array.isArray(options.lightingFixtures) ? options.lightingFixtures : []
  const visibleLightingFixtures = query && lightingFixtures.length
    ? filterLightingFixtures(lightingFixtures, query, options.lightingGroups) : lightingFixtures
  const visibleCount = visibleRecords.length + visibleLightingFixtures.length
  const hasVisibleLightingError = includeLighting && Boolean(options.lightingSummaryError)

  return {
    filter,
    visibleRecords,
    visibleLightingFixtures,
    showCalculations: includeCalculations,
    showLighting: includeLighting && (hasVisibleLightingError
      || visibleLightingFixtures.length > 0
      || hasLightingContext && !query),
    lightingSummaryError: text(options.lightingSummaryError),
    visibleCount,
    isSearchEmpty: Boolean(query) && visibleCount === 0 && !hasVisibleLightingError,
    isTypeEmpty: !query && visibleCount === 0 && !hasVisibleLightingError
      && !(includeLighting && hasLightingContext),
  }
}

module.exports = { buildProjectContentView, getLightingPlacementSummary }
