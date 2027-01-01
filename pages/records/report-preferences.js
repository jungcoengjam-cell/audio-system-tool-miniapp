'use strict'

const COMMON_PREFERENCE_LABELS = Object.freeze({
  id: '编号', stableId: '编号', position: '布置位置',
  x: '水平坐标', y: '垂直坐标', zone: '区域', row: '排号', column: '列号',
  fixtureIndex: '灯具序号', groupIndex: '灯具组序号', fixtureId: '灯具编号',
  addressText: '首地址', rangeText: '占用地址范围', startAddress: '起始地址',
  endAddress: '结束地址', endAddressText: '结束地址', universe: 'DMX 域序号',
  universeLabel: 'DMX 域', groups: '灯具组', output: '输出端', input: '输入端',
})

const PREFERENCE_LABELS_BY_MODULE = Object.freeze({
  limiter: Object.freeze({
    amplifierModel: '功放型号', speakerModel: '音箱型号', count: '音箱数量（只/通道）',
    wiring: '音箱连接方式', mode: '限幅器工作模式', sensitivityVoltage: '输入灵敏度（V）',
    highPassFrequency: '通道高通频率（Hz）',
  }),
  spl: Object.freeze({
    speakerModel: '音箱型号', speakerCount: '音箱数量（只）',
    distanceText: '测量距离（m）', summationMode: '声压级叠加方式',
  }),
  cable: Object.freeze({
    mode: '线材选型方式', environment: '敷设环境',
    constantPowerText: '定压系统总功率（W）', constantDistanceText: '定压系统单程距离（m）',
    professionalPowerText: '专业音箱总功率（W）', professionalDistanceText: '专业音箱单程距离（m）',
  }),
  camera: Object.freeze({
    cameraCalculationVersion: '摄像机计算版本', sourceMode: '参数来源', cameraModel: '摄像机型号',
    viewIndex: '视角序号', viewLabel: '镜头视角', definitionMode: '视场角参数方式',
    customMountType: '自定义镜头安装方式', customHorizontalFovText: '自定义水平视场角（°）',
    customVerticalFovText: '自定义垂直视场角（°）', customSensorWidthText: '传感器宽度（mm）',
    customSensorHeightText: '传感器高度（mm）', customFocalLengthText: '焦距（mm）',
    sceneMode: '目标场景', heightMode: '镜头高度方式', marginPercent: '构图余量（%）',
    groundWidthText: '拍摄区域宽度（m）', groundDepthText: '拍摄区域纵深（m）',
    subjectHeightText: '人物最高点（m）', planeWidthText: '目标宽度（m）',
    planeHeightText: '目标高度（m）', planeBottomHeightText: '目标底边离地高度（m）',
    fixedCameraHeightText: '镜头中心高度（m）',
  }),
  gainStructure: Object.freeze({
    amplifierModel: '功放型号', stageValue: '功放输入级参数', mode: '功放工作模式',
    loadImpedance: '负载阻抗（Ω）', targetPeakDbfs: 'DSP 目标峰值（dBFS）',
  }),
  dmxAddress: Object.freeze({
    startAddressText: '起始 DMX 地址', allocationMode: '编址方式', groupSummary: '灯具组摘要',
    version: '灯光编址参数版本', name: '灯具组名称', fixtureModel: '灯具型号',
    fixtureSource: '灯具型号来源', customName: '自定义灯具名称',
    fixtureCount: '灯具数量（台）', channelCount: '通道数（CH/台）',
    libraryChannelCount: '灯库通道模式（CH/台）', customChannelCount: '自定义通道数（CH/台）',
    targetUniverse: '目标 DMX 域',
  }),
  ledScreen: Object.freeze({
    wallWidthText: '墙体宽度（m）', wallHeightText: '墙体高度（m）',
    topReserveText: '上方预留（m）', bottomReserveText: '下方预留（m）',
    frameWidthText: '四周包边（cm/每边）', viewingDistanceText: '观看距离（m）',
    aspectRatio: '目标画面比例', unitKey: '拼装单元', pitch: '像素点间距（mm）',
  }),
  audioWiring: Object.freeze({
    version: '接线偏好版本', outputId: '输出设备接口类型', inputId: '输入设备接口类型',
    manualSelected: '手动选择状态', viewMode: '接线展示方式', face: '接头查看面',
    selections: '接口组合选项', outputMode: '输出端接法', destinationChannel: '输入目标声道',
    sourceChannel: '输出源声道',
  }),
})

const isObject = (value) => Boolean(value && typeof value === 'object' && !Array.isArray(value))

function formatValue(value) {
  if (value === null) return 'null'
  if (value === undefined) return '未填写'
  if (typeof value === 'string') return value === '' ? '（空）' : value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function flattenEntries(value, labels = COMMON_PREFERENCE_LABELS, prefix = []) {
  if (Array.isArray(value)) {
    if (!value.length) return [{ label: prefix.length ? (labels[prefix[prefix.length - 1]] || `原始字段 ${prefix.join('.')}`) : '参数', value: '（空列表）' }]
    return value.flatMap((item, index) => flattenEntries(item, labels, [...prefix, String(index)]))
  }
  if (isObject(value)) {
    const keys = Object.keys(value)
    if (!keys.length) return [{ label: prefix.length ? (labels[prefix[prefix.length - 1]] || `原始字段 ${prefix.join('.')}`) : '参数', value: '（空对象）' }]
    return keys.flatMap((key) => flattenEntries(value[key], labels, [...prefix, key]))
  }
  const key = prefix[prefix.length - 1]
  const known = key && labels[key]
  const path = prefix.filter((part) => !/^\d+$/.test(part))
  const label = known
    ? (path.length > 1 ? `${path.slice(0, -1).map((part) => labels[part] || part).join(' / ')} · ${known}` : known)
    : `原始字段 ${prefix.join('.')}`
  return [{ label, value: formatValue(value) }]
}

function formatPreferenceRows(preferences, module) {
  const labels = { ...COMMON_PREFERENCE_LABELS, ...(PREFERENCE_LABELS_BY_MODULE[module] || {}) }
  return flattenEntries(preferences, labels)
}

module.exports = {
  COMMON_PREFERENCE_LABELS,
  PREFERENCE_LABELS_BY_MODULE,
  flattenEntries,
  formatPreferenceRows,
  formatValue,
}
