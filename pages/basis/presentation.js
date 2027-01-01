'use strict'

function splitPreservingPunctuation(text, punctuation = /[；。]/) {
  const parts = []
  let start = 0
  for (let index = 0; index < text.length; index += 1) {
    if (!punctuation.test(text[index])) continue
    parts.push(text.slice(start, index + 1))
    start = index + 1
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts.filter((part) => part.length > 0)
}

function makeInputRows(text) {
  return splitPreservingPunctuation(text, /[；。]/).map((part, index) => {
    const ending = /[；。]$/.test(part) ? part.slice(-1) : ''
    const body = ending ? part.slice(0, -1) : part
    const colonAt = body.indexOf('：')
    return {
      id: `input-${index + 1}`,
      full: colonAt < 0,
      label: colonAt < 0 ? '' : body.slice(0, colonAt),
      separator: colonAt < 0 ? '' : '：',
      meaning: colonAt < 0 ? `${body}${ending}` : body.slice(colonAt + 1),
      ending: colonAt < 0 ? '' : ending,
    }
  })
}

function formulaDisplayText(text) {
  // Zero-width break opportunities follow operators in the display copy only;
  // `text` remains the exact source expression for labels and auditing.
  return String(text).replace(/([=+−×÷;])/g, '$1\u200b')
}

// These markers split only presentation nodes; they never replace source copy.
// Each marked expression remains intact in `text`; only `displayText` adds
// invisible break opportunities so narrow screens can wrap at operators.
const FORMULA_MARKERS = Object.freeze({
  completeMethod: Object.freeze({
    cable: ['总功率 × 1.5', 'S ≥ P × L × 5'],
    gainStructure: [
      'dBu = 电平 dBFS + 18.4',
      'V_amp = √(P_rated × Z_load)',
      'V_in = V_amp ÷ 10^(Gain/20)',
      '系统对齐差值 = DSP 目标 dBu − 功放满功率输入 dBu',
    ],
    limiter: [
      'V_speaker = √(P_speaker_total × Z_total)',
      'V_amp = √(P_amp_rated × Z_total)',
      'V_target = min(V_speaker, V_amp)',
      'V_limiter = V_sensitivity × V_target ÷ V_amp',
      'dBu = 20 × log10(V_limiter ÷ 0.775)',
      'Threshold_dBFS = dBu − 18.4',
    ],
    spl: [
      '1 m 基准 = sensitivityDb + 10 × log10(ratedPower) + summationGainDb',
      '目标距离 SPL = 1 m 基准 − 20 × log10(distanceMeters)',
      '10 × log10(N)',
      '20 × log10(N)',
    ],
    camera: [
      'q_right = ((P−C)·r)/((P−C)·f)',
      'q_up = ((P−C)·u)/((P−C)·f)',
      '±tan(水平/垂直视场角 ÷ 2)',
    ],
    ledScreen: [
      '屏体宽、高 = 横向、纵向整数数量 × 单元宽、高',
      '目标比例误差 ≤5%',
      '含包边安装尺寸 = 净屏尺寸 + 两侧包边',
      '估算像素 = 净尺寸 ÷ 标称点间距并取最近整数',
      '最近距离 ≥1.7P',
    ],
  }),
  completeInputs: Object.freeze({
    spl: ['≥1 m'],
  }),
  completeSource: Object.freeze({
    cable: ['S ≥ P × L × 5'],
    gainStructure: ['0 dBFS = +18.4 dBu'],
  }),
  completeLimits: Object.freeze({
    ledScreen: ['≥1.7P'],
  }),
})

function splitMarkedText(text, markers = []) {
  const ranges = []
  for (const marker of markers) {
    if (!marker) continue
    let fromIndex = 0
    while (fromIndex < text.length) {
      const start = text.indexOf(marker, fromIndex)
      if (start < 0) break
      ranges.push({ start, end: start + marker.length })
      fromIndex = start + marker.length
    }
  }
  ranges.sort((left, right) => left.start - right.start || right.end - left.end)

  const nonOverlapping = []
  for (const range of ranges) {
    const previous = nonOverlapping[nonOverlapping.length - 1]
    if (!previous || range.start >= previous.end) nonOverlapping.push({ ...range })
  }

  const segments = []
  let cursor = 0
  for (const range of nonOverlapping) {
    while (range.end < text.length && /[，、,；。]/.test(text[range.end])) range.end += 1
    const displayBlock = segments[segments.length - 1]?.type === 'formula'
      && (range.start === cursor || (range.start > cursor && /^\s+$/.test(text.slice(cursor, range.start))))
    if (range.start > cursor) segments.push({ type: 'text', text: text.slice(cursor, range.start) })
    if (range.end > cursor) {
      const formulaText = text.slice(Math.max(cursor, range.start), range.end)
      segments.push({ type: 'formula', text: formulaText, displayText: formulaDisplayText(formulaText), displayBlock })
      cursor = range.end
    }
  }
  if (cursor < text.length) segments.push({ type: 'text', text: text.slice(cursor) })
  return segments.map((segment, index) => ({ id: `segment-${index + 1}`, ...segment }))
}

function makeMarkedRows(text, markers = [], scope = 'copy') {
  return splitPreservingPunctuation(text, /[；。]/).map((paragraph, index) => ({
    id: `${scope}-paragraph-${index + 1}`,
    text: paragraph,
    segments: splitMarkedText(paragraph, markers).map((segment, segmentIndex) => ({
      ...segment,
      id: `${scope}-paragraph-${index + 1}-segment-${segmentIndex + 1}`,
    })),
  }))
}

const METHOD_SECTION_CONFIG = Object.freeze({
  cable: [
    { title: '确定设计带载功率', paragraphs: 1 },
    { title: '按单芯截面积复核', paragraphs: 2 },
    { title: '核对专业音箱线', paragraphs: 1 },
  ],
  gainStructure: [
    { title: '换算 DSP 输出电平', paragraphs: 1 },
    { title: '确定功放满功率输入', paragraphs: 2 },
    { title: '计算系统对齐差值', paragraphs: 1 },
  ],
  limiter: [
    { title: '确定每通道负载', paragraphs: 1 },
    { title: '比较音箱与功放电压上限', paragraphs: 1 },
    { title: '回推限幅电压', paragraphs: 1 },
    { title: '换算 DSP 阈值', paragraphs: 1 },
  ],
  spl: [
    { title: '建立 1 m 基准', paragraphs: 1 },
    { title: '扣除距离衰减', paragraphs: 1 },
    { title: '按选择的模式计算叠加增益', paragraphs: 1 },
  ],
  camera: [
    { title: '确定目标角点与俯仰', paragraphs: 2 },
    { title: '投影到相机坐标', paragraphs: 1 },
    { title: '校核水平与垂直视场', paragraphs: 2 },
  ],
  ledScreen: [
    { title: '筛选整数拼装组合', paragraphs: 3 },
    { title: '计算安装尺寸与估算像素', paragraphs: 2 },
    { title: '选择点间距参考', paragraphs: 2 },
  ],
})

function makeMethodSections(toolId, rows) {
  let firstRow = 0
  return METHOD_SECTION_CONFIG[toolId].map(({ title, paragraphs }, index) => {
    const sectionRows = rows.slice(firstRow, firstRow + paragraphs)
    firstRow += paragraphs
    return {
      id: `method-section-${index + 1}`,
      number: String(index + 1).padStart(2, '0'),
      title,
      text: sectionRows.flatMap((row) => row.segments.map((segment) => segment.text)).join(''),
      rows: sectionRows,
    }
  })
}

const FIGURE_DETAILS = Object.freeze({
  cable: {
    figureCaption: '量最远单程距离（m）；公司表按 m 与功率 W 查档，公式复核前换成 P[kW]、L[km]。',
    figureAlt: '功放到音箱的单程布线路径标出输入距离（m）；公司表用距离 m、设计功率 W 查档，公式复核前将 P表[W] 除以 1000 换成 P[kW]，将单程距离[m] 除以 1000 换成 L[km]，再按 S 大于等于 P 乘 L 乘 5 复核线芯截面积。',
  },
  gainStructure: {
    figureCaption: 'DSP 的 dBFS 按本项目设备标定换成 dBu，再与功放满功率输入级对齐。',
    figureAlt: 'DSP 输出电平刻度通过本项目设备实测标定对应到 dBu，并与功放说明书中的满功率输入参考线比较，得到系统对齐差值和总衰减位置。',
  },
  limiter: {
    figureCaption: '音箱保护电压与功放能力取较低者，再按输入灵敏度回推 DSP 限幅阈值。',
    figureAlt: '音箱保护电压 V speaker 与功放能力 V amp 取较小的保护目标电压；按输入灵敏度转为限幅电压、dBu 和 dBFS。',
  },
  spl: {
    figureCaption: '以 1 m 灵敏度参考点为起点，沿自由场传播距离估算衰减。',
    figureAlt: '音箱周围的自由场波前以 1 米灵敏度参考点和目标距离 d 表示；通过距离衰减及多只音箱叠加增益计算目标声压。',
  },
  camera: {
    figureCaption: '非比例示意：完整几何角点投影、扩张包络后分别检查水平与垂直视场。',
    figureAlt: '非比例安装几何示意：地面区域按近远、底顶建立八个角点，垂直目标面有四个角点；相机按退距和俯仰将角点投影成包络，再分别校核水平及垂直视场边界。',
  },
  ledScreen: {
    figureCaption: '墙面尺寸扣除上下预留与包边后，以整数行列拼出净屏。',
    figureAlt: '矩形墙面标出上下预留、LED 净屏和按厘米每边输入的包边；内部网格表示整数行列模组，净屏尺寸以米计。',
  },
})

function buildBasisPresentation(tool) {
  if (!tool || !tool.basis) return null
  const { basis } = tool
  const formulaMarkers = (field) => (FORMULA_MARKERS[field] && FORMULA_MARKERS[field][tool.id]) || []
  const inputRows = makeInputRows(basis.inputs).map((row, index) => ({
    ...row,
    valueRows: makeMarkedRows(row.full ? row.meaning.replace(/[；。]$/, '') : row.meaning,
      formulaMarkers('completeInputs'), `article-input-${index + 1}`),
  }))
  const completeMethodRows = makeMarkedRows(basis.method, formulaMarkers('completeMethod'), 'complete-method')
  const completeSourceRows = makeMarkedRows(basis.sourceSummary, formulaMarkers('completeSource'), 'complete-source')
  const completeLimitRows = makeMarkedRows(basis.limits, formulaMarkers('completeLimits'), 'complete-limits')
  const details = FIGURE_DETAILS[tool.id]
  const figure = details ? {
    src: '/pages/basis/assets/' + tool.id + '.svg',
    fallbackSrc: '/pages/basis/assets/' + tool.id + '.png',
    alt: details.figureAlt,
    caption: details.figureCaption,
  } : null
  return {
    figure,
    article: {
      what: basis.what,
      figure,
      inputRows,
      methodSections: makeMethodSections(tool.id, completeMethodRows),
      limitRows: completeLimitRows,
      sourceRows: completeSourceRows,
    },
    completeExplanation: {
      what: basis.what,
      method: basis.method,
      inputs: basis.inputs,
      sourceSummary: basis.sourceSummary,
      limits: basis.limits,
    },
  }
}

module.exports = {
  buildBasisPresentation,
  makeInputRows,
  makeMarkedRows,
  splitMarkedText,
  splitPreservingPunctuation,
}
