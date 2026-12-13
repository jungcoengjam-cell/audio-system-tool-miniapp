'use strict'

const { endpoint, STATUS_OPTIONS, BUILD_OPTIONS, CABLE_OPTIONS } = require('../../utils/project-wiring')
const { getModuleMetadata } = require('../../utils/record-modules')
const { findModelAliasMatches } = require('../../utils/model-alias-search')
const { filterLightingFixtures } = require('../common/lighting-workspace')
const { buildWiringDevices, deviceIdentityKey, endpointKey } = require('../common/wiring-display')

const FILTERS = new Set(['all', 'calculations', 'wiring', 'lighting'])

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

function buildWiringRows(schedule, query, pendingOnly) {
  const lines = Array.isArray(schedule?.lines) ? schedule.lines.filter(Boolean) : []
  const { deviceMap } = buildWiringDevices(schedule?.devices || [], lines)
  const groups = new Map()
  let pendingCount = 0
  lines.forEach((line, index) => {
    const from = endpoint(line.fromLocation, deviceMap.get(deviceIdentityKey(line, 'from'))?.choiceLabel || line.fromDevice)
    const to = endpoint(line.toLocation, deviceMap.get(deviceIdentityKey(line, 'to'))?.choiceLabel || line.toDevice)
    const displayTitle = line.code || `线路 ${index + 1}`
    const endpointSummary = [[from, line.fromPort], [to, line.toPort]]
      .map((side) => side.filter(Boolean).join(' · ')).join(' → ')
    const checked = line.status === 'checked'
    const materialSummary = [line.spec, line.lengthText ? `${line.lengthText} m` : '', checked ? '已核对' : '待核对']
      .filter(Boolean).join(' · ')
    if (query && !containsQuery([
      displayTitle, endpointSummary, materialSummary, line.notes, line.purpose, line.connectorA, line.connectorB,
      STATUS_OPTIONS.find((option) => option.id === line.status)?.label,
      BUILD_OPTIONS.find((option) => option.id === line.buildType)?.label,
      CABLE_OPTIONS.find((option) => option.id === line.cableType)?.label,
    ], query)) return
    if (!checked) pendingCount += 1
    if (pendingOnly && checked) return

    // Keep the two directions separate even when the same devices are connected both ways.
    const key = JSON.stringify([endpointKey(line, 'from'), endpointKey(line, 'to')])
    if (!groups.has(key)) groups.set(key, { from, to, rows: [] })
    groups.get(key).rows.push({
      id: line.id, displayTitle, endpointSummary, materialSummary, checked,
      fromPort: line.fromPort, toPort: line.toPort, spec: line.spec, lengthText: line.lengthText,
    })
  })

  // One flat row per stable line ID keeps swipe updates local to that row.
  const rows = []
  for (const group of groups.values()) {
    const first = group.rows[0]
    const spec = group.rows.every((row) => row.spec === first.spec) ? first.spec : ''
    first.heading = {
      from: group.from || (group.to ? '来源' : '未指定设备'),
      to: group.to || (group.from ? '去向' : ''),
      count: group.rows.length, spec,
    }
    group.rows[group.rows.length - 1].last = true
    for (const row of group.rows) {
      row.groupId = first.id
      row.long = row.fromPort?.length > 7 || row.toPort?.length > 7 || row.lengthText?.length > 5
      if (spec) row.spec = ''
      rows.push(row)
    }
  }
  return { rows, pendingCount }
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

  const includeWiring = filter === 'all' || filter === 'wiring'
  const wiring = includeWiring
    ? buildWiringRows(options.wiringSchedule, query, options.wiringPendingOnly)
    : { rows: [], pendingCount: 0 }

  const includeCalculations = filter === 'all' || filter === 'calculations'
  const includeLighting = filter === 'all' || filter === 'lighting'
  const hasLightingContext = Boolean(options.hasLightingContext)
  const visibleRecords = includeCalculations ? records : []
  const visibleWiringLines = wiring.rows
  const showWiring = includeWiring && (visibleWiringLines.length > 0 || Boolean(options.wiringPendingOnly))
  const lightingFixtures = includeLighting && Array.isArray(options.lightingFixtures) ? options.lightingFixtures : []
  const visibleLightingFixtures = query && lightingFixtures.length
    ? filterLightingFixtures(lightingFixtures, query, options.lightingGroups) : lightingFixtures
  const visibleCount = visibleRecords.length + visibleWiringLines.length + visibleLightingFixtures.length
  const hasVisibleLightingError = includeLighting && Boolean(options.lightingSummaryError)

  return {
    filter,
    visibleRecords,
    visibleWiringLines,
    visibleLightingFixtures,
    showCalculations: includeCalculations,
    showWiring,
    wiringPendingCount: wiring.pendingCount,
    showLighting: includeLighting && (hasVisibleLightingError
      || visibleLightingFixtures.length > 0
      || hasLightingContext && !query),
    lightingSummaryError: text(options.lightingSummaryError),
    visibleCount,
    isSearchEmpty: Boolean(query) && visibleCount === 0 && !showWiring && !hasVisibleLightingError,
    isTypeEmpty: !query && visibleCount === 0 && !showWiring && !hasVisibleLightingError
      && !(includeLighting && hasLightingContext),
  }
}

module.exports = { buildProjectContentView, getLightingPlacementSummary }
