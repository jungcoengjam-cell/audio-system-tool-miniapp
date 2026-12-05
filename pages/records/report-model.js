const REPORT_WIDTH = 750
const REPORT_MAX_PAGE_HEIGHT = 3200
const REPORT_A4_PAGE_HEIGHT = 1061
const REPORT_MARGIN_X = 48
const REPORT_CONTENT_WIDTH = REPORT_WIDTH - (REPORT_MARGIN_X * 2)
const LIGHTING_WORKSPACE_KEY = 'audioTool.dmxLightingWorkspace.v2'
const LIGHTING_ENVELOPE_VERSION = 1
const LIGHTING_SCHEME_VERSION = 2

const isObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key)
const {
  COMMON_PREFERENCE_LABELS,
  PREFERENCE_LABELS_BY_MODULE,
  flattenEntries,
  formatPreferenceRows,
  formatValue,
} = require('../../utils/report-preferences')

const PREFERENCE_VALUE_LABELS_BY_MODULE = Object.freeze({
  spl: Object.freeze({
    summationMode: Object.freeze({ distributed: '常规叠加（推荐）', coherent: '同相叠加（理想）' }),
  }),
  cable: Object.freeze({
    mode: Object.freeze({ constant: '定压广播', professional: '专业音箱' }),
    environment: Object.freeze({ indoor: '室内', outdoor: '室外' }),
  }),
  camera: Object.freeze({
    sceneMode: Object.freeze({ ground: '地面区域', plane: '垂直平面' }),
    heightMode: Object.freeze({ auto: '自动建议高度', fixed: '已有安装高度' }),
  }),
  limiter: Object.freeze({
    wiring: Object.freeze({ parallel: '并联', series: '串联' }),
    mode: Object.freeze({ stereo: '立体声/单通道', bridge: '桥接' }),
  }),
  gainStructure: Object.freeze({
    mode: Object.freeze({ stereo: '立体声/单通道', bridge: '桥接' }),
  }),
  dmxAddress: Object.freeze({
    allocationMode: Object.freeze({ auto: '连续自动', manual: '按组分域' }),
  }),
  ledScreen: Object.freeze({
    unitKey: Object.freeze({
      module: '模组 · 320 × 160 mm',
      cabinetStandard: '常规箱体 · 640 × 480 mm',
      cabinetPremiumA: '高端 A 系列 · 600 × 337.5 mm',
    }),
    pitch: Object.freeze({ recommended: '系统推荐' }),
  }),
})

const LINE_LABELS = Object.freeze({
  buildType: { finished: '成品线', bulk: '散线制作' },
  cableType: { balanced: '平衡音频线', unbalanced: '非平衡音频线', speaker: '扬声器线', custom: '自定义线材' },
  connector: {
    xlrFemale: 'XLR 母头', xlrMale: 'XLR 公头', trs635: '6.35 mm TRS', ts635: '6.35 mm TS',
    trs35: '3.5 mm TRS', rcaMale: 'RCA 公头', rcaFemale: 'RCA 母头', speakon2: 'Speakon NL2',
    speakon4: 'Speakon NL4', terminal: '接线端子', bareWire: '裸线 / 压接端', custom: '自定义接头',
  },
  status: { pending: '待施工', connected: '已连接', checked: '已核对' },
})

const TYPE_LABELS = Object.freeze({
  calculation: '计算记录',
  wiring: '线路',
  lighting: '灯位方案',
})

function clone(value) {
  if (value === undefined) return undefined
  return JSON.parse(JSON.stringify(value))
}

function text(value, fallback = '未填写') {
  if (value === null || value === undefined || value === '') return fallback
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function validStableId(value) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 120
}

function readLightingProjectContext(projectId, options = {}) {
  const getStorage = options.getStorage || ((key) => wx.getStorageSync(key))
  const calculateScheme = options.calculateScheme || require('../dmx-layout/lighting-workspace').calculateScheme
  let envelope
  try {
    envelope = getStorage(LIGHTING_WORKSPACE_KEY)
  } catch (error) {
    return { ok: false, error: '灯位工作区读取失败，项目报告无法确认灯位内容。' }
  }
  if (envelope === undefined || envelope === null || envelope === '') return { ok: true, lighting: null }
  if (!isObject(envelope) || envelope.version !== LIGHTING_ENVELOPE_VERSION || !isObject(envelope.contexts)) {
    return { ok: false, error: '灯位工作区版本或格式异常，项目报告无法读取灯位内容。' }
  }
  const entry = envelope.contexts[projectId]
  if (entry === undefined) return { ok: true, lighting: null }
  if (!isObject(entry) || !Number.isSafeInteger(entry.revision) || entry.revision < 0
    || !isObject(entry.scheme) || entry.scheme.version !== LIGHTING_SCHEME_VERSION
    || !isObject(entry.scheme.preferences) || !Array.isArray(entry.scheme.preferences.groups)
    || !Array.isArray(entry.scheme.groupIds) || !isObject(entry.scheme.fixtureIdsByGroup)) {
    return { ok: false, error: '项目灯位方案格式异常，未将其加入候选。' }
  }

  const scheme = clone(entry.scheme)
  const groupIds = scheme.groupIds
  if (groupIds.length !== scheme.preferences.groups.length
    || Object.keys(scheme.fixtureIdsByGroup).length !== groupIds.length
    || groupIds.some((id) => !own(scheme.fixtureIdsByGroup, id))
    || groupIds.some((id) => !validStableId(id))
    || new Set(groupIds).size !== groupIds.length) {
    return { ok: false, error: '灯位组缺少完整编号，未将灯位方案加入候选。' }
  }
  const fixtureIds = new Set()
  for (let index = 0; index < groupIds.length; index += 1) {
    const groupId = groupIds[index]
    const count = Number(scheme.preferences.groups[index]?.fixtureCount)
    const ids = scheme.fixtureIdsByGroup[groupId]
    if (!Number.isInteger(count) || count < 0 || count > 200 || !Array.isArray(ids) || ids.length !== count
      || new Set(ids).size !== ids.length || ids.some((id) => !validStableId(id) || fixtureIds.has(id))) {
      return { ok: false, error: `第 ${index + 1} 组灯位编号与数量不匹配，未将灯位方案加入候选。` }
    }
    ids.forEach((id) => fixtureIds.add(id))
  }

  let calculated
  try {
    calculated = calculateScheme(clone(scheme))
  } catch (error) {
    return { ok: false, error: '灯位方案计算失败，未将灯位方案加入候选。' }
  }
  if (!calculated?.ok || !calculated.valid || !calculated.result || !Array.isArray(calculated.result.fixtures)
    || calculated.result.fixtures.length !== fixtureIds.size
    || new Set(calculated.result.fixtures.map((fixture) => fixture?.stableId)).size !== fixtureIds.size) {
    return { ok: false, error: calculated?.error || '灯位方案无法生成完整地址，未将其加入候选。' }
  }
  const positionsById = isObject(scheme.layout?.positionsById) ? scheme.layout.positionsById : {}
  const fixtures = calculated.result.fixtures.map((fixture) => {
    if (!validStableId(fixture?.stableId) || !fixtureIds.has(fixture.stableId)) return null
    return {
      ...clone(fixture),
      stableId: fixture.stableId,
      position: own(positionsById, fixture.stableId) ? clone(positionsById[fixture.stableId]) : null,
    }
  })
  if (fixtures.some((fixture) => !fixture)) {
    return { ok: false, error: '灯位地址与灯具编号无法对应，未将灯位方案加入候选。' }
  }
  if (!fixtures.length) return { ok: true, lighting: null }
  return {
    ok: true,
    lighting: {
      projectId,
      revision: entry.revision,
      scheme: clone(scheme),
      plan: clone(calculated.result),
      fixtures,
      positionsById: clone(positionsById),
    },
  }
}

function loadProjectReportSource(projectId, dependencies = {}) {
  if (typeof projectId !== 'string' || !projectId.trim()) {
    return { ok: false, error: '缺少项目编号。' }
  }
  const recordsApi = dependencies.recordsApi || require('../../utils/records')
  let snapshot
  try {
    snapshot = recordsApi.getWorkspaceSnapshot({ forceRefresh: true })
  } catch (error) {
    return { ok: false, error: '项目资料读取失败，请重试。' }
  }
  if (!snapshot?.ok || !Array.isArray(snapshot.projects) || !Array.isArray(snapshot.records)) {
    return { ok: false, error: snapshot?.error || '项目资料读取失败，请重试。' }
  }
  const project = snapshot.projects.find((item) => item.id === projectId)
  if (!project) return { ok: false, error: '项目不存在或已删除。' }

  const records = snapshot.records
    .filter((record) => Array.isArray(record.projectIds) && record.projectIds.includes(projectId))
    .map((record) => recordsApi.getProjectRecordView(record, projectId))
  let wiring
  try {
    wiring = recordsApi.getProjectWiring(projectId)
  } catch (error) {
    return { ok: false, error: '项目线路读取失败，请重试。' }
  }
  if (!wiring?.ok || !wiring.schedule || !Array.isArray(wiring.schedule.lines)) {
    return { ok: false, error: wiring?.error || '项目线路读取失败，请重试。' }
  }
  const lightingResult = readLightingProjectContext(projectId, dependencies.lightingOptions || {})
  if (!lightingResult.ok) return { ok: false, error: lightingResult.error }
  return {
    ok: true,
    project: clone(project),
    records: records.map(clone),
    schedule: clone(wiring.schedule),
    lighting: lightingResult.lighting,
  }
}

function getProjectReportSections(source) {
  if (!source?.ok || !source.project) return []
  const sections = []
  const calculations = (source.records || []).map((record) => ({
    id: `record:${record.id}`,
    stableId: record.id,
    type: 'calculation',
    title: record.title || record.summary || '计算记录',
    subtitle: `${require('../../utils/records').getModuleMetadata(record.module)?.label || record.module} · ${record.summary || ''}`,
    record,
  }))
  if (calculations.length) sections.push({ key: 'calculation', title: '计算记录', items: calculations })

  const devicesById = new Map((source.schedule.devices || []).map((device) => [device.id, device]))
  const lines = (source.schedule.lines || []).map((line) => {
    const fromDevice = line.fromDeviceId ? devicesById.get(line.fromDeviceId) : null
    const toDevice = line.toDeviceId ? devicesById.get(line.toDeviceId) : null
    const fromDeviceName = fromDevice?.name || line.fromDevice || ''
    const toDeviceName = toDevice?.name || line.toDevice || ''
    const route = wiringRouteLabel(line, fromDeviceName, toDeviceName)
    return {
      id: `line:${line.id}`,
      stableId: line.id,
      type: 'wiring',
      title: [line.code || '线路', route].filter(Boolean).join(' · '),
      subtitle: `${line.spec || '规格待确认'} · ${line.lengthText ? `${line.lengthText} m` : '长度待确认'}`,
      line,
      fromDeviceName,
      toDeviceName,
      fromDeviceModelName: fromDevice?.model || fromDevice?.modelName || fromDevice?.modelText || '',
      toDeviceModelName: toDevice?.model || toDevice?.modelName || toDevice?.modelText || '',
    }
  })
  if (lines.length) sections.push({ key: 'wiring', title: '线路', items: lines })

  if (source.lighting) {
    sections.push({
      key: 'lighting',
      title: '灯位方案',
      items: [{
        id: `lighting:${source.project.id}`,
        stableId: source.project.id,
        type: 'lighting',
        title: `项目灯位方案 · ${source.lighting.fixtures.length} 台灯具`,
        subtitle: `${source.lighting.plan.totalGroups || 0} 组 · ${source.lighting.plan.startText || '未编址'}`,
        lighting: source.lighting,
      }],
    })
  }
  return sections
}

function getReportSourceFingerprint(source) {
  if (!source?.ok || !source.project) return ''
  const records = [...(source.records || [])].sort((left, right) => String(left.id).localeCompare(String(right.id)))
  return JSON.stringify({
    project: source.project,
    records,
    schedule: source.schedule,
    lighting: source.lighting,
  })
}

function getCalculationKeyFields(record) {
  const keyFields = {
    spl: ['speakerModel', 'speakerCount', 'distanceText', 'summationMode'],
    cable: ['mode', 'environment', 'constantPowerText', 'constantDistanceText', 'professionalPowerText', 'professionalDistanceText'],
    camera: ['cameraModel', 'viewLabel', 'sceneMode', 'heightMode', 'marginPercent', 'groundWidthText', 'groundDepthText', 'subjectHeightText', 'planeWidthText', 'planeHeightText', 'planeBottomHeightText', 'fixedCameraHeightText'],
    ledScreen: ['wallWidthText', 'wallHeightText', 'topReserveText', 'bottomReserveText', 'frameWidthText', 'viewingDistanceText', 'aspectRatio', 'unitKey', 'pitch'],
    dmxAddress: ['startAddressText', 'allocationMode', 'groupSummary'],
    limiter: ['amplifierModel', 'speakerModel', 'count', 'wiring', 'mode', 'sensitivityVoltage', 'highPassFrequency'],
    gainStructure: ['amplifierModel', 'stageValue', 'mode', 'loadImpedance', 'targetPeakDbfs'],
  }[record.module] || []

  const preferences = record.preferences || {}
  if (record.module === 'cable') {
    if (preferences.mode === 'constant') {
      return keyFields.filter((key) => !['professionalPowerText', 'professionalDistanceText'].includes(key))
    }
    if (preferences.mode === 'professional') {
      return keyFields.filter((key) => !['environment', 'constantPowerText', 'constantDistanceText'].includes(key))
    }
  }
  if (record.module === 'camera') {
    const inactive = []
    if (preferences.sceneMode === 'ground') inactive.push('planeWidthText', 'planeHeightText', 'planeBottomHeightText')
    else if (preferences.sceneMode === 'plane') inactive.push('groundWidthText', 'groundDepthText', 'subjectHeightText')
    if (preferences.heightMode === 'auto') inactive.push('fixedCameraHeightText')
    return keyFields.filter((key) => !inactive.includes(key))
  }
  return keyFields
}

function formatCalculationPreferenceValue(module, key, value) {
  const valueLabels = PREFERENCE_VALUE_LABELS_BY_MODULE[module]?.[key]
  if (valueLabels && own(valueLabels, String(value))) return valueLabels[String(value)]
  return formatValue(value)
}

function mapLineValue(value, labelSet) {
  return labelSet[value] || (value ? String(value) : '未填写')
}

function linesForCalculation(record) {
  const moduleMeta = require('../../utils/records').getModuleMetadata(record.module)
  const heading = record.title || record.summary || '计算记录'
  const lines = [
    { text: `计算记录 · ${moduleMeta?.label || record.module}`, style: 'section' },
    { text: heading, style: 'heading' },
    { text: `保存时间：${new Date(record.updatedAt || record.createdAt || 0).toLocaleString('zh-CN')}`, style: 'muted' },
  ]
  if (record.hasProjectMetadata) {
    if (record.projectNote) lines.push({ text: `项目备注：${record.projectNote}`, style: 'body' })
  }
  if (record.summary && record.summary !== heading) {
    lines.push({ text: `关键结果：${record.summary}`, style: 'body' })
  }
  const keyFields = getCalculationKeyFields(record)
  const selectedPreferences = Object.fromEntries(keyFields
    .filter((key) => own(record.preferences, key)
      && record.preferences[key] !== null && record.preferences[key] !== undefined && record.preferences[key] !== '')
    .map((key) => [key, record.preferences[key]]))
  if (Object.keys(selectedPreferences).length) {
    lines.push({ text: '关键输入', style: 'subhead' })
    const labels = { ...COMMON_PREFERENCE_LABELS, ...(PREFERENCE_LABELS_BY_MODULE[record.module] || {}) }
    Object.entries(selectedPreferences).forEach(([key, value]) => {
      const label = labels[key] || `原始字段 ${key}`
      const displayValue = formatCalculationPreferenceValue(record.module, key, value)
      lines.push({ text: `${label}：${displayValue}`, style: 'body' })
    })
  }
  if (record.module === 'gainStructure') {
    const conditionPrefixes = ['输入级档位：', '工作条件：', 'DSP 标定：']
    const savedConditions = String(record.resultText || '').split(/\r\n|\r|\n/)
    const conditionLines = conditionPrefixes
      .map((prefix) => savedConditions.find((line) => line.startsWith(prefix)))
      .filter(Boolean)
    if (conditionLines.length) {
      lines.push({ text: '计算条件', style: 'subhead' })
      conditionLines.forEach((text) => lines.push({ text, style: 'body' }))
    }
  }
  return lines
}

function wiringEndpointLabel(line, side, deviceName) {
  const location = line[side + 'Location']
  const device = deviceName || line[side + 'Device']
  return [location, device].map((value) => value === null || value === undefined ? '' : String(value).trim())
    .filter(Boolean).join(' / ')
}

function wiringRouteLabel(line, fromDeviceName, toDeviceName) {
  const from = wiringEndpointLabel(line, 'from', fromDeviceName)
  const to = wiringEndpointLabel(line, 'to', toDeviceName)
  if (from && to) return from + ' → ' + to
  return from || to
}

function wiringEndpointRoute(item, side) {
  const line = item.line
  const location = line[side + 'Location'] === null || line[side + 'Location'] === undefined
    ? '' : String(line[side + 'Location']).trim()
  const device = String(item[side + 'DeviceName'] || line[side + 'Device'] || '').trim()
  const model = String(item[side + 'DeviceModelName'] || line[side + 'DeviceModel'] || '').trim()
  const port = line[side + 'Port'] === null || line[side + 'Port'] === undefined
    ? '' : String(line[side + 'Port']).trim()
  const endpoint = [location, device, model ? `型号 ${model}` : ''].filter(Boolean).join(' / ')
  return [endpoint, port || '端口未填写'].filter(Boolean).join(' · ')
}

function numericTemplate(value) {
  const source = String(value ?? '')
  const parts = []
  const numbers = []
  const digits = []
  const widths = []
  const pattern = /\d+/g
  let cursor = 0
  let match
  while ((match = pattern.exec(source)) !== null) {
    const number = Number(match[0])
    if (!Number.isSafeInteger(number)) return null
    parts.push(source.slice(cursor, match.index))
    numbers.push(number)
    digits.push(match[0])
    widths.push(match[0].length)
    cursor = match.index + match[0].length
  }
  if (!numbers.length) return null
  parts.push(source.slice(cursor))
  return { parts, numbers, digits, widths }
}

function formatSequentialValues(values) {
  if (!values.length) return ''
  const strings = values.map((value) => String(value ?? ''))
  if (strings.every((value) => value === strings[0])) return strings[0]
  const templates = strings.map(numericTemplate)
  const first = templates[0]
  if (!first || templates.some((template) => !template
    || template.parts.length !== first.parts.length
    || template.numbers.length !== first.numbers.length
    || template.parts.some((part, index) => part !== first.parts[index]))) return null
  const changingIndexes = []
  for (let numberIndex = 0; numberIndex < first.numbers.length; numberIndex += 1) {
    const sequence = templates.map((template) => template.numbers[numberIndex])
    const isConstant = sequence.every((number) => number === sequence[0])
    const isSequential = sequence.every((number, valueIndex) => number === sequence[0] + valueIndex)
    if (!isConstant && !isSequential) return null
    if (isSequential && sequence.length > 1) changingIndexes.push(numberIndex)
    if (isConstant && templates.some((template) => template.digits[numberIndex] !== first.digits[numberIndex])) return null
    if (isSequential && sequence.length > 1 && templates.some((template) => {
      const digits = template.digits[numberIndex]
      const firstDigits = first.digits[numberIndex]
      const firstNumber = first.numbers[numberIndex]
      const padded = firstDigits.length > String(firstNumber).length
      return padded
        ? digits.length !== firstDigits.length
        : digits !== String(template.numbers[numberIndex])
    })) return null
  }
  if (changingIndexes.length !== 1) return null
  const changingIndex = changingIndexes[0]
  return first.parts.reduce((output, part, index) => {
    if (index >= first.numbers.length) return output + part
    if (index !== changingIndex) return output + part + first.digits[index]
    const padded = first.digits[index].length > String(first.numbers[index]).length
    const start = padded
      ? String(first.numbers[index]).padStart(first.widths[index], '0')
      : String(first.numbers[index])
    const last = templates[templates.length - 1]
    const end = padded
      ? String(last.numbers[index]).padStart(first.widths[index], '0')
      : String(last.numbers[index])
    return `${output}${part}${start}–${end}`
  }, '')
}

function parseLineCode(value) {
  const match = String(value ?? '').match(/^([^\d]*)(\d+)([^\d]*)$/)
  if (!match) return null
  const parsedValue = Number(match[2])
  if (!Number.isSafeInteger(parsedValue)) return null
  return { prefix: match[1], digits: match[2], suffix: match[3], value: parsedValue }
}

function formatLineCodeRange(values) {
  const codes = values.map(parseLineCode)
  const first = codes[0]
  if (!first || codes.some((code, index) => !code
    || code.prefix !== first.prefix || code.suffix !== first.suffix
    || code.value !== first.value + index
    || (first.digits.length > String(first.value).length
      ? code.digits.length !== first.digits.length
      : code.digits !== String(code.value)))) return null
  const last = codes[codes.length - 1]
  const padded = first.digits.length > String(first.value).length
  const firstDigits = padded ? first.digits : String(first.value)
  const lastDigits = padded ? String(last.value).padStart(first.digits.length, '0') : String(last.value)
  return `${first.prefix}${firstDigits}${first.suffix}–${last.prefix}${lastDigits}${last.suffix}`
}

function wiringEndpointIdentity(item, side) {
  const line = item.line
  return JSON.stringify([
    line[`${side}DeviceId`] || '',
    item[`${side}DeviceName`] || line[`${side}Device`] || '',
    item[`${side}DeviceModelName`] || line[`${side}DeviceModel`] || '',
    line[`${side}Location`] ?? '',
  ])
}

function wiringEndpointRouteRange(items, side) {
  const item = items[0]
  const line = item.line
  const location = line[`${side}Location`] === null || line[`${side}Location`] === undefined
    ? '' : String(line[`${side}Location`]).trim()
  const device = String(item[`${side}DeviceName`] || line[`${side}Device`] || '').trim()
  const model = String(item[`${side}DeviceModelName`] || line[`${side}DeviceModel`] || '').trim()
  const endpoint = [location, device, model ? `型号 ${model}` : ''].filter(Boolean).join(' / ')
  const ports = items.map(({ line: itemLine }) => itemLine[`${side}Port`] === null || itemLine[`${side}Port`] === undefined
    ? '' : String(itemLine[`${side}Port`]).trim())
  const portRange = formatSequentialValues(ports)
  if (portRange === null) return null
  const port = portRange || '端口未填写'
  return [endpoint, port].filter(Boolean).join(' · ')
}

function canSummarizeWiringRun(items) {
  if (items.length < 2 || !formatLineCodeRange(items.map((item) => item.line.code))) return false
  if (items.some((item) => String(item.line.notes || '') !== String(items[0].line.notes || ''))) return false
  if (['from', 'to'].some((side) => items.some((item) => wiringEndpointIdentity(item, side)
    !== wiringEndpointIdentity(items[0], side)))) return false
  if (['from', 'to'].some((side) => wiringEndpointRouteRange(items, side) === null)) return false
  return formatSequentialValues(items.map((item) => item.line.purpose || '')) !== null
}

function sortedWiringGroup(group) {
  const parsed = group.map(({ item }) => parseLineCode(item.line.code))
  const first = parsed[0]
  const sameCodeFamily = Boolean(first) && parsed.every((code) => code
    && code.prefix === first.prefix && code.suffix === first.suffix)
  const ordered = sameCodeFamily
    ? [...group].sort((left, right) => {
      const leftCode = parseLineCode(left.item.line.code)
      const rightCode = parseLineCode(right.item.line.code)
      return leftCode.value - rightCode.value || left.index - right.index
    })
    : [...group].sort((left, right) => left.index - right.index)
  return ordered.map(({ item }) => item)
}

function linesForWiringTable(items, options = {}) {
  const compressRuns = options.compressRuns !== false
  const includeFullNotes = options.includeFullNotes === true
  const groups = new Map()
  items.forEach((item, index) => {
    const line = item.line
    const key = JSON.stringify([
      line.cableType || '', line.spec || '', line.connectorA || '', line.connectorB || '',
      line.buildType || '', line.status || '', line.lengthText || '',
    ])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ item, index })
  })
  const lengthValues = new Set(items.map((item) => String(item.line.lengthText || '')))
  const statusValues = new Set(items.map((item) => String(item.line.status || '')))
  const sharedLengthAndStatus = lengthValues.size === 1 && statusValues.size === 1
  const sharedLength = items[0]?.line.lengthText ? `${items[0].line.lengthText} m` : '待确认'
  const sharedStatus = mapLineValue(items[0]?.line.status, LINE_LABELS.status)
  const connectorCounts = new Map()
  items.forEach((item) => {
    const key = JSON.stringify([item.line.connectorA || '', item.line.connectorB || ''])
    connectorCounts.set(key, (connectorCounts.get(key) || 0) + 1)
  })
  const compactConnectorPair = (connectorA, connectorB) => {
    const from = mapLineValue(connectorA, LINE_LABELS.connector)
    const to = mapLineValue(connectorB, LINE_LABELS.connector)
    const family = (value) => value.match(/XLR|TRS|TS|RCA|Speakon/i)?.[0]?.toUpperCase()
    const fromFamily = family(from)
    const toFamily = family(to)
    if (fromFamily && fromFamily === toFamily) return fromFamily
    return [fromFamily || from, toFamily || to].filter(Boolean).join(' → ')
  }
  const badges = [{ text: `${items.length} 条线路`, tone: 'blue' }]
  connectorCounts.forEach((count, key) => {
    const [connectorA, connectorB] = JSON.parse(key)
    badges.push({ text: `${count} 条 ${compactConnectorPair(connectorA, connectorB)}`, tone: badges.length % 2 ? 'green' : 'amber' })
  })
  const output = [{
    text: sharedLengthAndStatus
      ? `单程长度 ${sharedLength} · 施工状态 ${sharedStatus}`
      : `${groups.size} 组线材 / 接头配置，线长与施工状态按组列示`,
    style: 'wiring-summary',
    badges,
    keepWithNext: true,
  }]
  let groupIndex = 0
  groups.forEach((indexedItems) => {
    const groupItems = sortedWiringGroup(indexedItems)
    const sample = groupItems[0].line
    const groupKey = `wiring-table:${groupIndex++}`
    const cableType = mapLineValue(sample.cableType, LINE_LABELS.cableType)
    const spec = sample.spec ? String(sample.spec) : '未填写'
    const connectorA = mapLineValue(sample.connectorA, LINE_LABELS.connector)
    const connectorB = mapLineValue(sample.connectorB, LINE_LABELS.connector)
    const buildType = mapLineValue(sample.buildType, LINE_LABELS.buildType)
    const status = mapLineValue(sample.status, LINE_LABELS.status)
    const length = sample.lengthText ? `${sample.lengthText} m` : '待确认'
    const noteValues = [...new Set(groupItems.map((item) => String(item.line.notes || '')))]
    const notesPresent = noteValues.some(Boolean)
    const sharedNote = noteValues.length === 1 ? noteValues[0] : ''
    const noteHint = notesPresent && !includeFullNotes
      ? sharedNote
        ? '本组线路含共同备注；请开启“逐线接线明细”附件查看全文。'
        : '本组线路备注各有不同；请开启“逐线接线明细”附件查看全文。'
      : ''
    const groupDescription = [
      `线材 / 规格：${cableType} · ${spec}`,
      ...(!sharedLengthAndStatus ? [`单程长度：${length} · 施工状态：${status}`] : []),
      ...(noteHint ? [noteHint] : []),
    ].join('\n')
    output.push({
      text: groupDescription,
      style: 'wiring-group',
      groupTitle: `${connectorA} → ${connectorB} · ${buildType} · ${groupItems.length} 条`,
      layoutGroup: groupKey,
      keepWithNext: true,
    })
    const tableKey = `wiring-shared-table:${groupIndex}`
    output.push({
      style: 'wiring-table-head',
      tableKey,
      groupKey,
      keepWithNext: true,
    })
    for (let index = 0; index < groupItems.length;) {
      let end = index + 1
      let run = groupItems.slice(index, end)
      while (compressRuns && end < groupItems.length) {
        const candidate = groupItems.slice(index, end + 1)
        if (!canSummarizeWiringRun(candidate)) break
        run = candidate
        end += 1
      }
      const firstLine = run[0].line
      const code = run.length > 1
        ? formatLineCodeRange(run.map((item) => item.line.code))
        : firstLine.code || '线路'
      const purpose = run.length > 1
        ? formatSequentialValues(run.map((item) => item.line.purpose || ''))
        : firstLine.purpose || ''
      const title = [code, purpose].filter(Boolean).join(' · ')
      const fromRoute = run.length > 1
        ? wiringEndpointRouteRange(run, 'from') : wiringEndpointRoute(run[0], 'from')
      const toRoute = run.length > 1
        ? wiringEndpointRouteRange(run, 'to') : wiringEndpointRoute(run[0], 'to')
      const routeText = `${fromRoute} → ${toRoute}`
      const rowGroup = `wiring-row:${run[0].id}`
      output.push({
        style: 'wiring-table-row',
        columns: { title, count: `${run.length} 条`, route: routeText },
        tableKey,
        groupKey,
        layoutGroup: rowGroup,
      })
      index = end
    }
    if (includeFullNotes) {
      if (sharedNote) {
        output.push({
          text: `本组共同备注：${sharedNote}`,
          style: 'wiring-table-note',
          layoutGroup: `wiring-note:${groupKey}`,
        })
      } else {
        groupItems.forEach((item) => {
          const note = String(item.line.notes || '')
          if (!note) return
          output.push({
            text: `备注（${item.line.code || '线路'}）：${note}`,
            style: 'wiring-table-note',
            layoutGroup: `wiring-note:${item.id}`,
          })
        })
      }
    }
  })
  return output
}

function lightingPositionKind(position, layout, layoutReadable, fixtureId) {
  if (!layoutReadable) return 'invalid'
  const layoutPosition = own(layout.positionsById, fixtureId) ? layout.positionsById[fixtureId] : null
  if (JSON.stringify(layoutPosition ?? null) !== JSON.stringify(position ?? null)) return 'invalid'
  if (position === null || position === undefined) return 'unplaced'
  if (!isObject(position)) return 'invalid'

  const isGround = position.kind === 'ground' || position.ground === true
  if (isGround) {
    const hasConflictingGroundMarker = (own(position, 'kind') && position.kind !== 'ground')
      || (own(position, 'ground') && position.ground !== true)
    const hasRodPosition = own(position, 'rodId') || own(position, 't')
    const validCoordinates = Number.isFinite(position.x) && position.x >= 0 && position.x <= 1
      && Number.isFinite(position.y) && position.y >= 0 && position.y <= 1
    return !hasConflictingGroundMarker && !hasRodPosition && validCoordinates ? 'ground' : 'invalid'
  }

  if (typeof position.rodId !== 'string' || !position.rodId.trim()
    || !Number.isFinite(position.t) || position.t < 0 || position.t > 1) return 'invalid'

  const rodLists = [
    ['internal', Array.isArray(layout?.internalRods) ? layout.internalRods : []],
    ['front', Array.isArray(layout?.frontRods) ? layout.frontRods : []],
    ['legacy-side', Array.isArray(layout?.legacySideRods) ? layout.legacySideRods : []],
  ]
  const matches = rodLists.flatMap(([type, rods]) => rods
    .filter((rod) => isObject(rod) && rod.id === position.rodId)
    .map((rod) => ({ type, rod })))
  if (matches.length !== 1 || !Number.isFinite(matches[0].rod.distance) || matches[0].rod.distance <= 0) return 'invalid'
  if (matches[0].type === 'legacy-side'
    && ((matches[0].rod.side !== 'left' && matches[0].rod.side !== 'right')
      || !Number.isInteger(matches[0].rod.positionIndex) || matches[0].rod.positionIndex < 0)) return 'invalid'
  return 'rod'
}

function linesForLighting(lighting, positionMarkByFixtureId = {}, title = '灯具地址图例') {
  const preferences = lighting.scheme.preferences || {}
  const modeText = lighting.plan.modeText
    || (preferences.allocationMode === 'manual' ? '按组分域' : '连续自动')
  const startAddressText = lighting.plan.startText || preferences.startAddressText || '未填写'
  const lines = [{ text: title, style: 'section' }]
  const fixturesById = new Map(lighting.fixtures.map((fixture) => [fixture.stableId, fixture]))
  const layout = lighting.scheme.layout
  const { hasRenderableLightingLayout } = require('./report-snapshot-adapter')
  const layoutReadable = hasRenderableLightingLayout(layout) && isObject(layout?.positionsById)
  let globalNumber = 0
  lighting.scheme.groupIds.forEach((groupId, groupIndex) => {
    const preference = preferences.groups[groupIndex] || {}
    const fixtureModel = preference.fixtureSource === 'custom'
      ? (preference.customName || preference.fixtureModel || '自定义灯具')
      : (preference.fixtureModel || preference.customName || '自定义灯具')
    const groupFixtures = (lighting.scheme.fixtureIdsByGroup[groupId] || []).map((fixtureId) => fixturesById.get(fixtureId)).filter(Boolean)
    const actualDomains = [...new Set(groupFixtures.map((fixture) => fixture.universeLabel).filter(Boolean))]
    const domainText = actualDomains.length
      ? actualDomains.join('、')
      : (preferences.allocationMode === 'manual' ? preference.targetUniverse || '未编址' : '未编址')
    const groupKey = `lighting-group:${groupId}`
    const groupName = preference.name || `第 ${groupIndex + 1} 组`
    const count = preference.fixtureCount === undefined || preference.fixtureCount === null || preference.fixtureCount === ''
      ? groupFixtures.length : preference.fixtureCount
    const channelMode = preference.channelCount || groupFixtures[0]?.channelCount || '未填写'
    const totalChannels = groupFixtures.reduce((sum, fixture) => sum + (Number(fixture.channelCount) || 0), 0)
    lines.push({
      text: `${groupName} · 型号：${fixtureModel} · ${count} 台 · ${channelMode} CH/台 · 共 ${totalChannels} CH · DMX 域 ${domainText}`,
      style: 'light-group',
      layoutGroup: groupKey,
      lightingGroupKey: groupKey,
      keepWithNext: true,
    })
    const entries = groupFixtures.map((fixture) => {
      globalNumber += 1
      const positionKind = lightingPositionKind(fixture.position, layout,
        layoutReadable, fixture.stableId)
      const rangeText = fixture.rangeText || fixture.addressText || '未编址'
      const rangeIncludesDomain = fixture.universeLabel && String(rangeText).includes(String(fixture.universeLabel))
      const completeRange = fixture.universeLabel && !rangeIncludesDomain
        ? `${fixture.universeLabel} ${rangeText}` : rangeText
      const positionMark = positionMarkByFixtureId[fixture.stableId]
      const status = positionKind === 'unplaced' ? '未布置'
        : positionKind === 'ground' ? '地面'
          : positionKind === 'invalid' ? '位置待核对' : ''
      return {
        label: `#${globalNumber}`,
        range: completeRange,
        positionMark: positionKind === 'rod' || positionKind === 'ground' ? positionMark || '' : '',
        status,
        warning: positionKind === 'unplaced' || positionKind === 'invalid',
      }
    })
    const entriesPerRow = 3
    for (let start = 0, rowIndex = 0; start < entries.length; start += entriesPerRow, rowIndex += 1) {
      lines.push({
        style: 'fixture-legend',
        cells: entries.slice(start, start + entriesPerRow),
        lightingGroupKey: groupKey,
        layoutGroup: `lighting-legend:${groupId}:${rowIndex}`,
      })
    }
  })
  if (lighting.fixtures.length) {
    lines.splice(1, 0, {
      text: `起始地址：${startAddressText} · 编址方式：${modeText}`,
      style: 'light-summary',
      keepWithNext: true,
    })
  } else {
    lines.push({ text: '此方案当前没有已编址灯具。', style: 'muted' })
  }
  const firstGroupLine = lines.find((line) => line.style === 'light-group')
  if (firstGroupLine) {
    const introLayoutGroup = `lighting-intro:${firstGroupLine.lightingGroupKey}`
    lines.filter((line) => line.style === 'section' || line.style === 'light-summary'
      || (line.style === 'light-group' && line.lightingGroupKey === firstGroupLine.lightingGroupKey))
      .forEach((line) => { line.layoutGroup = introLayoutGroup })
  }
  return lines
}

function completeFixtureRange(fixture) {
  const range = fixture.rangeText || fixture.addressText || '未编址'
  return fixture.universeLabel && !String(range).includes(String(fixture.universeLabel))
    ? `${fixture.universeLabel} ${range}` : String(range)
}

function parseFixtureAddressSpan(fixture) {
  const range = String(fixture.rangeText || fixture.addressText || '').trim()
  const match = range.match(/^([A-Za-z]?)\s*(\d+)(?:\s*[–-]\s*([A-Za-z]?)\s*(\d+))?$/)
  if (!match) return null
  const prefix = match[1] || String(fixture.universeLabel || match[3] || '')
  const endPrefix = match[3] || prefix
  if (prefix !== endPrefix) return null
  return {
    domain: String(fixture.universeLabel || prefix),
    prefix,
    start: Number(match[2]),
    end: Number(match[4] || match[2]),
    startDigits: match[2],
    endDigits: match[4] || match[2],
  }
}

function formatFixtureAddressSpan(start, end) {
  const prefix = start.prefix || start.domain
  const endPrefix = end.prefix || end.domain
  const startText = `${prefix}${String(start.start).padStart(start.startDigits.length, '0')}`
  const endText = `${endPrefix}${String(end.end).padStart(end.endDigits.length, '0')}`
  return startText === endText ? startText : `${startText}–${endText}`
}

function formatFixtureOrdinalRange(ordinals) {
  const sorted = [...new Set(ordinals)].sort((left, right) => left - right)
  const ranges = []
  for (let index = 0; index < sorted.length;) {
    let end = index
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1
    ranges.push(end === index ? `#${sorted[index]}` : `#${sorted[index]}–#${sorted[end]}`)
    index = end + 1
  }
  return ranges.join('、')
}

function lightingAddressSummaryLines(lighting, positionMarkByFixtureId = {}) {
  const { hasRenderableLightingLayout } = require('./report-snapshot-adapter')
  const layout = lighting.scheme.layout
  const layoutReadable = hasRenderableLightingLayout(layout) && isObject(layout?.positionsById)
  const fixturesById = new Map(lighting.fixtures.map((fixture) => [fixture.stableId, fixture]))
  const segments = []
  const ordinalByFixtureId = new Map()
  let ordinal = 0
  lighting.scheme.groupIds.forEach((groupId, groupIndex) => {
    const preference = lighting.scheme.preferences?.groups?.[groupIndex] || {}
    const fixtureModel = preference.fixtureSource === 'custom'
      ? (preference.customName || preference.fixtureModel || '自定义灯具')
      : (preference.fixtureModel || preference.customName || '自定义灯具')
    const groupFixtures = (lighting.scheme.fixtureIdsByGroup[groupId] || [])
      .map((fixtureId) => fixturesById.get(fixtureId)).filter(Boolean)
    const channelCount = preference.channelCount || groupFixtures[0]?.channelCount || '未填写'
    groupFixtures.forEach((fixture) => {
      ordinal += 1
      ordinalByFixtureId.set(fixture.stableId, ordinal)
      const positionKind = lightingPositionKind(fixture.position, layout, layoutReadable, fixture.stableId)
      const status = positionKind === 'unplaced' ? '未布置'
        : positionKind === 'invalid' ? '位置待核对' : '已布置'
      const address = parseFixtureAddressSpan(fixture)
      const current = {
        status,
        ordinal,
        fixtureModel,
        channelCount,
        universe: String(fixture.universeLabel || address?.domain || '未编址'),
        address,
        completeRange: completeFixtureRange(fixture),
      }
      const previous = segments[segments.length - 1]
      const continues = previous
        && previous.groupId === groupId
        && previous.status === current.status
        && previous.fixtureModel === current.fixtureModel
        && previous.channelCount === current.channelCount
        && previous.universe === current.universe
        && previous.endOrdinal + 1 === current.ordinal
        && previous.endAddress && current.address
        && previous.endAddress.domain === current.address.domain
        && previous.endAddress.prefix === current.address.prefix
        && previous.endAddress.end + 1 === current.address.start
      if (continues) {
        previous.endOrdinal = current.ordinal
        previous.endAddress = current.address
        previous.fixtureCount += 1
      } else {
        segments.push({
          ...current,
          groupId,
          startOrdinal: ordinal,
          endOrdinal: ordinal,
          startAddress: address,
          endAddress: address,
          fixtureCount: 1,
        })
      }
    })
  })

  const rows = segments.map((segment, index) => {
    const addressRange = segment.startAddress && segment.endAddress
      ? formatFixtureAddressSpan(segment.startAddress, segment.endAddress)
      : segment.fixtureCount === 1 ? segment.completeRange : '地址范围待核对'
    return {
      style: 'lighting-address-group',
      status: segment.status,
      fixtureRange: segment.startOrdinal === segment.endOrdinal
        ? `#${segment.startOrdinal}` : `#${segment.startOrdinal}–#${segment.endOrdinal}`,
      fixtureSummary: `${segment.fixtureModel} ×${segment.fixtureCount} · ${segment.channelCount} CH/台`,
      domain: segment.universe,
      addressRange,
      tableKey: 'lighting-address-index',
      layoutGroup: `lighting-address-row:${index}`,
      lineHeight: 30,
    }
  })
  if (!rows.length) return [{ text: '此方案当前没有已编址灯具。', style: 'muted' }]
  const fixtureIdsByPositionMark = new Map()
  Object.entries(positionMarkByFixtureId || {}).forEach(([fixtureId, mark]) => {
    const fixtureOrdinal = ordinalByFixtureId.get(fixtureId)
    if (!fixtureOrdinal || typeof mark !== 'string' || !mark.trim()) return
    if (!fixtureIdsByPositionMark.has(mark)) fixtureIdsByPositionMark.set(mark, [])
    fixtureIdsByPositionMark.get(mark).push(fixtureOrdinal)
  })
  const positionMarkLines = [...fixtureIdsByPositionMark.entries()]
    .sort(([left], [right]) => left.localeCompare(right, 'en', { numeric: true }))
    .map(([mark, ordinals]) => ({
      text: `${mark} 对应 ${formatFixtureOrdinalRange(ordinals)}`,
      style: 'lighting-position-mark-summary',
    }))
  return [
    { text: '灯具地址索引', style: 'subhead', keepWithNext: true },
    ...positionMarkLines,
    { style: 'lighting-address-table-head', tableKey: 'lighting-address-index', lineHeight: 28 },
    ...rows,
  ]
}

function projectFieldLines(project) {
  const fields = []
  if (project.venueName) fields.push(`场地：${project.venueName}`)
  if (project.projectDate) fields.push(`项目日期：${project.projectDate}`)
  if (project.engineer) fields.push(`负责人：${project.engineer}`)
  const dimensions = [
    ['长', project.roomLengthText],
    ['宽', project.roomWidthText],
    ['高', project.roomHeightText],
  ].filter(([, value]) => value !== null && value !== undefined && String(value).trim() !== '')
  if (dimensions.length) fields.push(`场地尺寸：${dimensions.map(([label, value]) => `${label} ${value} m`).join(' · ')}`)
  const standard = [project.standardClassKey, project.gradeKey]
    .filter((value) => value !== null && value !== undefined && String(value).trim() !== '')
  if (standard.length) fields.push(`配置标准：${standard.join(' · ')}`)
  return {
    metaText: fields.join(' · '),
    notes: project.notes ? String(project.notes) : '',
  }
}

function validLightingTask(task) {
  return Boolean(task && Number.isFinite(Number(task.width)) && Number(task.width) > 0
    && Number.isFinite(Number(task.height)) && Number(task.height) > 0
    && typeof task.drawSegment === 'function')
}

function lightingDiagramLines(tasks = []) {
  return tasks.filter(validLightingTask).map((task, index) => {
    const taskWidth = Number(task.width)
    const taskHeight = Number(task.height)
    const scale = Math.min(1, REPORT_CONTENT_WIDTH / taskWidth)
    const diagramTitle = typeof task.title === 'string' ? task.title : ''
    const captionHeight = diagramTitle ? 16 : 0
    return {
      text: '',
      style: 'diagram',
      task,
      diagramTitle,
      captionHeight,
      diagramIndex: index,
      sourceTop: 0,
      sourceHeight: taskHeight,
      displayWidth: Math.ceil(taskWidth * scale),
      displayHeight: Math.ceil(taskHeight * scale),
      scale,
      lineHeight: Math.ceil(taskHeight * scale) + captionHeight,
      layoutGroup: `lighting-diagram:${index}`,
    }
  })
}

function layoutWiringLines(line) {
  const innerWidth = REPORT_CONTENT_WIDTH - 32
  if (line.style === 'wiring-group') {
    const wrappedLines = String(line.text).split(/\r\n|\r|\n/)
      .flatMap((paragraph) => wrapText(paragraph, 16, innerWidth))
    return { ...line, wrappedLines, lineHeight: (wrappedLines.length * 20) + (line.groupTitle ? 30 : 8) }
  }
  if (line.style === 'wiring-summary') {
    const badgeRows = layoutBadgeRows(line.badges || [], REPORT_CONTENT_WIDTH - 8)
    const wrappedLines = line.text ? wrapText(line.text, 15, REPORT_CONTENT_WIDTH - 8) : []
    return {
      ...line,
      badgeRows,
      wrappedLines,
      lineHeight: (badgeRows.length * 30) + (wrappedLines.length * 20) + 8,
    }
  }
  if (line.style === 'wiring-table-head') return { ...line, lineHeight: 34 }
  if (line.style === 'wiring-table-row') {
    const titleLines = wrapText(line.columns.title, 16, 165)
    const countLines = wrapText(line.columns.count, 15, 48)
    const routeLines = wrapText(line.columns.route, 15, REPORT_CONTENT_WIDTH - 240)
    const rows = Math.max(titleLines.length, countLines.length, routeLines.length)
    return { ...line, titleLines, countLines, routeLines, lineHeight: 12 + (rows * 20) }
  }
  if (line.style === 'wiring-table-note') {
    const wrappedLines = wrapText(line.text, 15, REPORT_CONTENT_WIDTH - 32)
    return { ...line, wrappedLines, lineHeight: 8 + (wrappedLines.length * 19) }
  }
  return line
}

function layoutBadgeRows(badges, maxWidth, size = 14, gap = 8, horizontalPadding = 22) {
  const rows = []
  let current = []
  let usedWidth = 0
  badges.forEach((badge) => {
    const text = String(badge?.text || '')
    if (!text) return
    const textWidth = graphemeClusters(text)
      .reduce((total, character) => total + safeCharacterWidth(character, size), 0)
    const width = Math.min(maxWidth, Math.max(74, Math.ceil(textWidth + horizontalPadding)))
    const nextWidth = current.length ? usedWidth + gap + width : width
    if (current.length && nextWidth > maxWidth) {
      rows.push(current)
      current = []
      usedWidth = 0
    }
    current.push({ ...badge, text, width })
    usedWidth += (current.length > 1 ? gap : 0) + width
  })
  if (current.length) rows.push(current)
  return rows
}

function normalizeLightingOverviewLines(result) {
  if (typeof result === 'string') return result ? [{ text: result, style: 'lighting-overview-text' }] : []
  const source = Array.isArray(result) ? result
    : Array.isArray(result?.lines) ? result.lines
      : typeof result?.text === 'string' ? [{ text: result.text, style: 'lighting-overview-text' }] : []
  return source.flatMap((line) => {
    if (typeof line === 'string') return line ? [{ text: line, style: 'lighting-overview-text' }] : []
    if (!isObject(line)) return []
    return [line]
  })
}

function attachDocumentPageNumbers(pages, documentKind, documentTitle = '') {
  return pages.map((page, index) => ({
    ...page,
    documentKind,
    ...(documentTitle ? { documentTitle } : {}),
    pageNumber: index + 1,
    pageCount: pages.length,
  }))
}

function includeLongProjectName(lines, project) {
  const name = String(project?.name || '')
  if (!name || wrapText(name, 28, REPORT_CONTENT_WIDTH).length <= 2) return lines
  return [{ text: `项目名称：${name}`, style: 'project-name-overflow', keepWithNext: true }, ...lines]
}

function buildReportPayload(source, selectedIds, lightingDiagrams = [], options = {}) {
  if (!source?.ok || !Array.isArray(selectedIds)) return null
  const sections = getProjectReportSections(source)
  const selected = new Set(selectedIds)
  const items = sections.flatMap((section) => section.items).filter((item) => selected.has(item.id))
  if (!items.length) return null
  const projectFields = projectFieldLines(source.project)
  const includeWiringDetails = options.includeWiringDetails === true
  const includeDmxDetails = options.includeDmxDetails === true
  const bodyPages = []
  const attachments = []
  let projectNotePending = Boolean(projectFields.notes)
  const addProjectNote = (lines) => {
    if (!projectNotePending) return lines
    projectNotePending = false
    return [{ text: `项目备注：${projectFields.notes}`, style: 'project-note' }, ...lines]
  }

  const calculationItems = items.filter((item) => item.type === 'calculation')
  const wiringItems = items.filter((item) => item.type === 'wiring')
  const lightingItems = items.filter((item) => item.type === 'lighting')

  if (calculationItems.length) {
    const calculationLines = addProjectNote(calculationItems.flatMap((item) => [
      ...linesForCalculation(item.record), { text: '', style: 'spacer' },
    ]))
    bodyPages.push(...paginateReportLines(
      wrapReportLines(includeLongProjectName(calculationLines, source.project)), source.project, projectFields.metaText,
    ))
  }

  if (wiringItems.length) {
    const wiringLines = includeLongProjectName(addProjectNote([
      { text: '线缆施工清单', style: 'section' },
      ...linesForWiringTable(wiringItems),
    ]), source.project)
    bodyPages.push(...paginateReportLines(
      wrapReportLines(wiringLines), source.project, projectFields.metaText,
      { maxPageHeight: REPORT_A4_PAGE_HEIGHT, fixedPageHeight: true, documentTitle: '线缆施工清单' },
    ))
    if (includeWiringDetails) {
      const detailLines = includeLongProjectName([
        { text: '逐线接线明细', style: 'section' },
        ...linesForWiringTable(wiringItems, { compressRuns: false, includeFullNotes: true }),
      ], source.project)
      const detailPages = paginateReportLines(
        wrapReportLines(detailLines), source.project, projectFields.metaText,
        {
          maxPageHeight: REPORT_A4_PAGE_HEIGHT,
          fixedPageHeight: true,
          documentKind: 'attachment',
          documentTitle: '逐线接线明细',
        },
      )
      if (detailPages.length) attachments.push({
        id: 'wiring-details', title: '逐线接线明细',
        pages: attachDocumentPageNumbers(detailPages, 'attachment', '逐线接线明细'),
      })
    }
  }

  if (lightingItems.length) {
    const lighting = lightingItems[0].lighting
    const reportDiagrams = lightingDiagrams.filter(validLightingTask)
    const overviewDiagrams = reportDiagrams.filter((task) => task.reportRole !== 'detail')
    const detailDiagrams = reportDiagrams.filter((task) => task.reportRole === 'detail')
    let overviewSnapshot = options.lightingOverviewSnapshotsById?.[lightingItems[0].id]
    let positionMarks = {}
    let overviewLines = []
    try {
      if (overviewSnapshot?.ok === false) {
        return {
          error: overviewSnapshot.error || '灯位方案快照校验失败，未生成项目报告。',
          pages: [], attachments: [],
        }
      }
      if (overviewSnapshot?.ok !== true && !isObject(overviewSnapshot?.layout)) {
        overviewSnapshot = require('./report-snapshot-adapter').buildLightingOverviewSnapshot(lighting)
      } else if (overviewSnapshot?.ok !== true) {
        overviewSnapshot = { ok: true, snapshot: overviewSnapshot }
      }
      if (overviewSnapshot?.ok === false || !overviewSnapshot?.snapshot) {
        return {
          error: overviewSnapshot?.error || '灯位方案快照校验失败，未生成项目报告。',
          pages: [], attachments: [],
        }
      }
      positionMarks = Object.assign(
        {}, overviewSnapshot.positionMarkByFixtureId || overviewSnapshot.snapshot?.positionMarkByFixtureId || {},
        ...reportDiagrams.map((task) => task?.positionMarkByFixtureId || {}),
      )
      const summary = require('./report-lighting-summary').buildLightingOverviewLines(
        lighting, positionMarks, overviewSnapshot,
      )
      if (summary?.ok === false) {
        return {
          error: summary.error || '灯位总图概览生成失败，未生成项目报告。',
          pages: [], attachments: [],
        }
      }
      overviewLines = normalizeLightingOverviewLines(summary).map((line) => {
        if (line.style !== 'lighting-overview-text' || !isObject(line.stats)) return line
        const stats = line.stats
        const badges = [
          { text: `已布置 ${Number(stats.placedCount) || 0} 台`, tone: 'blue' },
          { text: `未布置 ${Number(stats.unplacedCount) || 0} 台`, tone: 'amber' },
        ]
        const emptyRodNames = Array.isArray(stats.emptyRodNames) ? stats.emptyRodNames : []
        if (emptyRodNames.length) badges.push({ text: `${emptyRodNames.length} 根灯杆无灯`, tone: 'gray' })
        if (Number(stats.detailCount) > 0) {
          badges.push({ text: '密集区域详图见逐灯 DMX 附件', tone: 'gray' })
        }
        return { ...line, text: '', badges }
      })
    } catch (error) {
      return {
        error: '灯位总图概览生成失败，未生成项目报告。',
        pages: [], attachments: [],
      }
    }
    const lightingLines = includeLongProjectName(addProjectNote([
      { text: '灯位总图与地址索引', style: 'section' },
      ...overviewLines,
      ...lightingDiagramLines(overviewDiagrams),
      ...lightingAddressSummaryLines(lighting, positionMarks),
    ]), source.project)
    const lightingSnapshot = overviewSnapshot.snapshot || overviewSnapshot
    const lightingHeaderMeta = [
      source.project?.projectDate ? `项目日期：${source.project.projectDate}` : '',
      lightingSnapshot.stageWidthText && lightingSnapshot.stageDepthText
        ? `${lightingSnapshot.stageWidthText} m × ${lightingSnapshot.stageDepthText} m`
        : '',
      Number.isFinite(Number(lightingSnapshot.totalCount))
        ? `总计 ${Number(lightingSnapshot.totalCount)} 台` : '',
    ].filter(Boolean).join(' · ') || projectFields.metaText
    bodyPages.push(...paginateReportLines(
      wrapReportLines(lightingLines), source.project, projectFields.metaText,
      {
        maxPageHeight: REPORT_A4_PAGE_HEIGHT,
        fixedPageHeight: true,
        documentTitle: '灯位总图与地址索引',
        headerMetaText: lightingHeaderMeta,
      },
    ))
    if (includeDmxDetails) {
      const detailLines = includeLongProjectName([
        ...linesForLighting(lighting, positionMarks, '逐灯 DMX 地址表'),
        ...lightingDiagramLines(detailDiagrams),
      ], source.project)
      const detailPages = paginateReportLines(
        wrapReportLines(detailLines), source.project, projectFields.metaText,
        {
          maxPageHeight: REPORT_A4_PAGE_HEIGHT,
          fixedPageHeight: true,
          documentKind: 'attachment',
          documentTitle: '逐灯 DMX 地址表',
          headerMetaText: lightingHeaderMeta,
        },
      )
      if (detailPages.length) attachments.push({
        id: 'dmx-details', title: '逐灯 DMX 地址表',
        pages: attachDocumentPageNumbers(detailPages, 'attachment', '逐灯 DMX 地址表'),
      })
    }
  }

  const pages = attachDocumentPageNumbers(bodyPages, 'body')
  const selectedItems = items.map((item) => clone(item))
  return {
    project: clone(source.project),
    projectMeta: projectFields.metaText,
    selectedIds: [...selected].filter((id) => items.some((item) => item.id === id)),
    selectedTypes: [...new Set(items.map((item) => item.type))],
    itemCount: items.length,
    selectedItems,
    selectedSchedule: clone({
      version: source.schedule?.version,
      revision: source.schedule?.revision,
      nextNumber: source.schedule?.nextNumber,
      devices: source.schedule?.devices || [],
      lines: items.filter((item) => item.type === 'wiring').map((item) => item.line),
    }),
    pages,
    attachments,
  }
}

const STYLE = Object.freeze({
  section: { size: 24, lineHeight: 44, weight: 700, style: 'section' },
  heading: { size: 23, lineHeight: 34, weight: 650, style: 'heading' },
  subhead: { size: 20, lineHeight: 32, weight: 650, style: 'subhead' },
  body: { size: 18, lineHeight: 28, weight: 400, style: 'body' },
  meta: { size: 16, lineHeight: 22, weight: 400, style: 'meta' },
  'light-summary': { size: 17, lineHeight: 26, weight: 500, style: 'light-summary' },
  'light-group': { size: 18, lineHeight: 28, weight: 650, style: 'light-group' },
  'project-name-overflow': { size: 20, lineHeight: 30, weight: 650, style: 'project-name-overflow' },
  'project-note': { size: 16, lineHeight: 24, weight: 400, style: 'project-note' },
  muted: { size: 16, lineHeight: 25, weight: 400, style: 'muted' },
  mono: { size: 16, lineHeight: 25, weight: 400, style: 'mono' },
  spacer: { size: 1, lineHeight: 12, weight: 400, style: 'spacer' },
})

function safeCharacterWidth(character, size) {
  if (/^\s+$/.test(character)) return size * 0.32
  const point = character.codePointAt(0)
  if (point >= 0x1f000 && point <= 0x1faff) return size * 2
  if (/^[\x00-\xff]$/.test(character)) {
    if (/^[MW@#%&]$/.test(character)) return size * 0.85
    if (/^[ilI.,:;!'"|]$/.test(character)) return size * 0.4
    if (/^[A-Z]$/.test(character)) return size * 0.68
    return size * 0.59
  }
  return size
}

function isGraphemeExtension(character) {
  const point = character.codePointAt(0)
  return point === 0x200d
    || (point >= 0xfe00 && point <= 0xfe0f)
    || (point >= 0xe0100 && point <= 0xe01ef)
    || (point >= 0x0300 && point <= 0x036f)
    || (point >= 0x1ab0 && point <= 0x1aff)
    || (point >= 0x1dc0 && point <= 0x1dff)
    || (point >= 0x20d0 && point <= 0x20ff)
    || (point >= 0xfe20 && point <= 0xfe2f)
    || (point >= 0x1f3fb && point <= 0x1f3ff)
}

function graphemeClusters(value) {
  const clusters = []
  let regionalCount = 0
  for (const character of [...String(value)]) {
    const previous = clusters[clusters.length - 1] || ''
    const point = character.codePointAt(0)
    const isRegional = point >= 0x1f1e6 && point <= 0x1f1ff
    const previousIsRegionalOnly = previous.length > 0
      && [...previous].every((part) => {
        const partPoint = part.codePointAt(0)
        return partPoint >= 0x1f1e6 && partPoint <= 0x1f1ff
      })
    if (!clusters.length) {
      clusters.push(character)
      regionalCount = isRegional ? 1 : 0
    } else if (isGraphemeExtension(character) || previous.endsWith('\u200d')
      || (isRegional && previousIsRegionalOnly && regionalCount === 1)) {
      clusters[clusters.length - 1] += character
      if (isRegional) regionalCount += 1
    } else {
      clusters.push(character)
      regionalCount = isRegional ? 1 : 0
    }
  }
  return clusters
}

function reportTextTokens(value) {
  const source = String(value)
  const unitPattern = /\d+(?:[.,]\d+)?\s*(?:mm²|cm²|kHz|MHz|dBFS|dBu|mm|cm|km|ms|m|Hz|dB|CH(?:\/台)?|V|W|Ω|%|°)(?:\s*\/\s*[A-Za-z]+)?|[A-Za-z][A-Za-z0-9._+\-]*(?:[–—−]\d+)?(?:[²³])?/gi
  const tokens = []
  let cursor = 0
  let match
  while ((match = unitPattern.exec(source)) !== null) {
    if (match.index > cursor) tokens.push(...graphemeClusters(source.slice(cursor, match.index)))
    tokens.push(match[0])
    cursor = match.index + match[0].length
  }
  if (cursor < source.length) tokens.push(...graphemeClusters(source.slice(cursor)))
  return tokens
}

function wrapText(textValue, size, maxWidth = REPORT_CONTENT_WIDTH) {
  const output = []
  const paragraphs = String(textValue).split(/\r\n|\r|\n/)
  paragraphs.forEach((paragraph) => {
    if (!paragraph) {
      output.push('')
      return
    }
    let line = ''
    let width = 0
    for (const token of reportTextTokens(paragraph)) {
      const tokenClusters = graphemeClusters(token)
      const tokenWidth = tokenClusters.reduce((total, character) => total + safeCharacterWidth(character, size), 0)
      const pieces = tokenWidth > maxWidth ? tokenClusters : [token]
      pieces.forEach((piece) => {
        const pieceWidth = graphemeClusters(piece).reduce((total, character) => total + safeCharacterWidth(character, size), 0)
        if (line && width + pieceWidth > maxWidth) {
          output.push(line.trimEnd())
          line = piece.trimStart()
          width = graphemeClusters(line).reduce((total, character) => total + safeCharacterWidth(character, size), 0)
        } else {
          line += piece
          width += pieceWidth
        }
      })
    }
    output.push(line.trimEnd())
  })
  return output
}

function wrapReportLines(lines) {
  const wrappedLines = lines.flatMap((line) => {
    if (line.style === 'diagram') {
      return [{ ...line, lineHeight: line.lineHeight || 34 }]
    }
    if (line.style === 'lighting-overview-text' && Array.isArray(line.badges)) {
      const badgeRows = layoutBadgeRows(line.badges, REPORT_CONTENT_WIDTH - 8)
      const wrappedLines = line.text ? wrapText(line.text, 15, REPORT_CONTENT_WIDTH - 8) : []
      return [{
        ...line,
        badgeRows,
        wrappedLines,
        lineHeight: (badgeRows.length * 30) + (wrappedLines.length * 20) + 8,
      }]
    }
    if (line.style === 'lighting-address-table-head') return [{ ...line, lineHeight: line.lineHeight || 28 }]
    if (line.style === 'lighting-address-group') {
      const wrappedStatus = wrapText(line.status, 14, 72)
      const wrappedFixtureRange = wrapText(line.fixtureRange, 15, 108)
      const wrappedFixtureSummary = wrapText(line.fixtureSummary, 14, 212)
      const wrappedDomain = wrapText(line.domain, 15, 54)
      const wrappedAddressRange = wrapText(line.addressRange, 15, 152)
      const rows = Math.max(wrappedStatus.length, wrappedFixtureRange.length, wrappedFixtureSummary.length,
        wrappedDomain.length, wrappedAddressRange.length)
      return [{
        ...line,
        wrappedStatus,
        wrappedFixtureRange,
        wrappedFixtureSummary,
        wrappedDomain,
        wrappedAddressRange,
        lineHeight: Math.max(30, 10 + (rows * 17)),
      }]
    }
    if (line.style === 'fixture-legend') {
      const columnGap = 10
      const horizontalPadding = 12
      const cellWidth = Math.floor((REPORT_CONTENT_WIDTH - (horizontalPadding * 2) - (columnGap * 2)) / 3)
      const wrappedCells = line.cells.map((cell) => {
        const labelText = cell.positionMark ? `${cell.label} · ${cell.positionMark}` : cell.label
        const rangeLines = wrapText(cell.range, 15, cellWidth - 8)
        const labelWidth = graphemeClusters(labelText)
          .reduce((total, character) => total + safeCharacterWidth(character, 15), 0)
        const rangeWidth = rangeLines.length === 1
          ? graphemeClusters(rangeLines[0]).reduce((total, character) => total + safeCharacterWidth(character, 15), 0)
          : Infinity
        const singleLine = rangeLines.length === 1 && labelWidth + 10 + rangeWidth <= cellWidth - 14
        const lineCount = singleLine
          ? 1 + (cell.status ? 1 : 0)
          : 1 + rangeLines.length + (cell.status ? 1 : 0)
        return { ...cell, labelText, labelWidth, rangeLines, singleLine, lineCount }
      })
      const rowLineCount = Math.max(1, ...wrappedCells.map((cell) => cell.lineCount))
      return [{
        ...line,
        wrappedCells,
        cellWidth,
        columnGap,
        horizontalPadding,
        lineHeight: 20 + (rowLineCount * 18),
      }]
    }
    if (line.style.startsWith('wiring-')) {
      const layout = layoutWiringLines(line)
      const chunkSize = 28
      if (['wiring-group', 'wiring-table-note'].includes(line.style)
        && layout.wrappedLines.length > chunkSize) {
        const chunks = []
        for (let start = 0; start < layout.wrappedLines.length; start += chunkSize) {
          const wrappedLines = layout.wrappedLines.slice(start, start + chunkSize)
          const chunkIndex = start / chunkSize
          chunks.push({
            ...layout,
            layoutGroup: `${line.layoutGroup}:part:${chunkIndex}`,
            groupTitle: chunkIndex === 0 ? layout.groupTitle : '',
            wrappedLines,
            lineHeight: line.style === 'wiring-group'
              ? (wrappedLines.length * 20) + (chunkIndex === 0 && layout.groupTitle ? 30 : 8)
              : 8 + (wrappedLines.length * 19),
          })
        }
        return chunks
      }
      return [layout]
    }
    const style = STYLE[line.style] || STYLE.body
    const wrapped = wrapText(line.text, style.size)
    return wrapped.map((textValue) => ({
      ...style,
      ...line,
      text: textValue,
      lineHeight: line.style === 'light-group' ? 28 : style.lineHeight,
    }))
  })
  return wrappedLines
}

function makeHeader(project, pageNumber, pageCount, generatedAt, projectMeta = '', sectionTitle = '') {
  if (!sectionTitle) {
    const nameLines = wrapText(project.name || '项目报告', 20, REPORT_CONTENT_WIDTH)
    return {
      layout: 'legacy',
      nameLines,
      generatedAt,
      pageNumber,
      pageCount,
      height: 132 + (nameLines.length * 27),
    }
  }
  const fullNameLines = wrapText(project.name || '项目报告', 28, REPORT_CONTENT_WIDTH)
  const nameLines = fullNameLines.length > 2 ? ['工程项目'] : fullNameLines
  const metaLines = projectMeta ? wrapText(projectMeta, 16, REPORT_CONTENT_WIDTH) : []
  const sectionTitleLines = sectionTitle ? wrapText(sectionTitle, 27, REPORT_CONTENT_WIDTH) : []
  const projectName = String(project.name || '').trim()
  const eyebrow = projectName && graphemeClusters(projectName).length <= 12
    ? `项目报告 · ${projectName}` : '项目报告'
  const eyebrowY = 31
  const nameTop = 61
  const sectionTitleTop = nameTop + (nameLines.length * 31)
  const metaTop = sectionTitleLines.length
    ? sectionTitleTop + (sectionTitleLines.length * 26)
    : nameTop + (nameLines.length * 31) + 7
  const dividerY = metaTop + (metaLines.length * 20) + 5
  return {
    layout: 'section',
    eyebrow,
    eyebrowY,
    nameLines,
    nameTop,
    sectionTitleLines,
    sectionTitleTop,
    metaTop,
    metaLines,
    dividerY,
    generatedAt,
    pageNumber,
    pageCount,
    height: dividerY + 17 - 42,
  }
}

function paginateReportLines(lines, project, projectMeta = '', options = {}) {
  const top = 42
  const footer = 56
  const maxPageHeight = Number.isFinite(options.maxPageHeight) && options.maxPageHeight > 0
    ? options.maxPageHeight : REPORT_MAX_PAGE_HEIGHT
  const headerMetaText = options.headerMetaText || projectMeta
  const sectionTitle = options.documentTitle || ''
  const headerHeight = makeHeader(project, 1, 1, '', headerMetaText, sectionTitle).height
  const pageCapacity = maxPageHeight - top - footer - headerHeight
  const pageLineGroups = [[]]
  let used = 0
  let activeLightingGroupLines = null
  let activeWiringHeader = null
  let activeLightingTableHeader = null
  const groups = []
  let titleMovedToHeader = false
  const visibleLines = sectionTitle ? lines.filter((line) => {
    if (line.style !== 'section' || titleMovedToHeader) return true
    titleMovedToHeader = true
    return false
  }) : lines
  visibleLines.forEach((line) => {
    const previous = groups[groups.length - 1]
    if (line.layoutGroup && previous?.layoutGroup === line.layoutGroup) previous.lines.push(line)
    else groups.push({ layoutGroup: line.layoutGroup || '', lines: [line] })
  })
  groups.forEach((group, index) => {
    const nextGroup = groups[index + 1]
    const groupHeight = group.lines.reduce((total, line) => total + line.lineHeight, 0)
    const firstLine = group.lines[0]
    const keepWithNext = firstLine.style === 'section' || firstLine.style === 'subhead' || firstLine.keepWithNext
    const needed = groupHeight + (keepWithNext && nextGroup ? nextGroup.lines[0].lineHeight : 0)
    if (pageLineGroups[pageLineGroups.length - 1].length && used + needed > pageCapacity) {
      pageLineGroups.push([])
      used = 0
      if (firstLine.style === 'fixture-legend'
        && activeLightingGroupLines?.[0]?.lightingGroupKey === firstLine.lightingGroupKey) {
        const repeatedGroup = activeLightingGroupLines.map((line) => ({ ...line, repeated: true }))
        pageLineGroups[pageLineGroups.length - 1].push(...repeatedGroup)
        used += repeatedGroup.reduce((total, line) => total + line.lineHeight, 0)
      }
      if (firstLine.style === 'wiring-table-row' && activeWiringHeader?.tableKey === firstLine.tableKey) {
        const repeatedHeader = { ...activeWiringHeader, repeated: true }
        pageLineGroups[pageLineGroups.length - 1].push(repeatedHeader)
        used += repeatedHeader.lineHeight
      }
      if (firstLine.style === 'lighting-address-group'
        && activeLightingTableHeader?.tableKey === firstLine.tableKey) {
        const repeatedHeader = { ...activeLightingTableHeader, repeated: true }
        pageLineGroups[pageLineGroups.length - 1].push(repeatedHeader)
        used += repeatedHeader.lineHeight
      }
    }
    const lightingGroupLines = group.lines.filter((line) => line.style === 'light-group')
    if (lightingGroupLines.length) activeLightingGroupLines = lightingGroupLines
    if (firstLine.style === 'wiring-table-head') activeWiringHeader = firstLine
    if (firstLine.style === 'lighting-address-table-head') activeLightingTableHeader = firstLine
    if (groupHeight <= pageCapacity || !group.layoutGroup) {
      pageLineGroups[pageLineGroups.length - 1].push(...group.lines)
      used += groupHeight
      return
    }
    group.lines.forEach((line) => {
      if (pageLineGroups[pageLineGroups.length - 1].length && used + line.lineHeight > pageCapacity) {
        pageLineGroups.push([])
        used = 0
      }
      pageLineGroups[pageLineGroups.length - 1].push(line)
      used += line.lineHeight
    })
  })
  const count = pageLineGroups.length
  const generatedAt = new Date().toLocaleString('zh-CN')
  return pageLineGroups.map((pageLines, index) => {
    const header = makeHeader(project, index + 1, count, generatedAt, headerMetaText, sectionTitle)
    const bodyHeight = pageLines.reduce((total, line) => total + line.lineHeight, 0)
    const height = options.fixedPageHeight
      ? maxPageHeight
      : Math.min(maxPageHeight, Math.max(850, top + header.height + bodyHeight + footer))
    const page = { width: REPORT_WIDTH, height, top, header, lines: pageLines, pageNumber: index + 1, pageCount: count }
    if (options.documentKind) page.documentKind = options.documentKind
    if (options.documentTitle) page.documentTitle = options.documentTitle
    return page
  })
}

function summarizeSelection(sections, selectedIds = []) {
  const selected = new Set(selectedIds)
  const allItems = sections.flatMap((section) => section.items)
  const count = allItems.filter((item) => selected.has(item.id)).length
  return {
    selectedCount: count,
    totalCount: allItems.length,
    allSelected: allItems.length > 0 && count === allItems.length,
    hasSelection: count > 0,
  }
}

module.exports = {
  LIGHTING_WORKSPACE_KEY,
  REPORT_WIDTH,
  REPORT_MAX_PAGE_HEIGHT,
  REPORT_A4_PAGE_HEIGHT,
  PREFERENCE_LABELS_BY_MODULE,
  buildReportPayload,
  flattenEntries,
  formatPreferenceRows,
  getProjectReportSections,
  getReportSourceFingerprint,
  graphemeClusters,
  loadProjectReportSource,
  paginateReportLines,
  readLightingProjectContext,
  summarizeSelection,
  safeCharacterWidth,
  wrapText,
  wrapReportLines,
}
