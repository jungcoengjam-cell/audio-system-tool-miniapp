const { getProduct } = require('./utils/products')
const { vibrate } = require('../../utils/haptics')

const TYPE_LABELS = {
  amplifier: '功放',
  speaker: '音箱',
  camera: '摄像机',
  lighting: '灯光',
}

function makeAmplifierPowerRows(field, label, products) {
  const impedances = [...new Set(products.flatMap((product) => (
    Object.keys(product[field]).map(Number)
  )))].sort((left, right) => left - right)

  const rows = impedances.map((impedance) => {
    const values = products.map((product) => {
      const power = product[field][impedance]
      return {
        model: product.model,
        text: Number.isFinite(power) ? `${power} W` : '未提供',
      }
    })
    return {
      key: `${field}-${impedance}`,
      label: `${impedance} Ω`,
      values,
      different: new Set(values.map((value) => value.text)).size > 1,
    }
  })
  return [
    {
      key: `${field}-group`,
      label,
      values: [],
      groupHeader: true,
      different: rows.some((row) => row.different),
    },
    ...rows,
  ]
}

function makeSpeakerBandRows(comparison) {
  const products = comparison.models.map((model) => getProduct('speaker', model))
  const bands = ['LF', 'MHF', 'HF'].filter((band) => products.some((product) => product.bands?.[band]))
  const bandFields = [
    ['额定功率', 'ratedPower', ' W'],
    ['峰值功率', 'peakPower', ' W'],
    ['标称阻抗', 'impedance', ' Ω'],
    ['灵敏度', 'sensitivityDb', ' dB'],
    ['额定声压级', 'ratedMaximumSplDb', ' dB SPL'],
    ['峰值声压级', 'maximumSplDb', ' dB SPL'],
  ]
  const groups = bands.map((band) => ({
    key: band,
    label: `${band} 频段`,
    rows: bandFields.map(([label, field, unit]) => ({
      key: `${band}-${field}`,
      label,
      values: products.map((product) => {
        const channel = product.bands?.[band]
        const value = channel?.[field]
        return {
          model: product.model,
          text: !channel ? '不适用' : Number.isFinite(value) ? `${value}${unit}` : '未提供',
        }
      }),
    })),
  }))
  const wholeKeys = {
    '额定功率': 'ratedPower',
    '峰值/最大功率': 'peakPower',
    '标称阻抗': 'impedance',
    '最低频率': 'minimumFrequency',
    '灵敏度': 'sensitivityDb',
    '最大声压级': 'maximumSplDb',
    '水平覆盖': 'horizontalCoverageDeg',
    '垂直覆盖': 'verticalCoverageDeg',
  }
  const channelOnly = new Set(['额定功率', '峰值/最大功率', '标称阻抗', '灵敏度'])
  const wholeRows = comparison.rows.flatMap((row) => {
    const values = row.values.map((value, index) => (
      products[index].bands && channelOnly.has(row.label) ? { ...value, text: '不适用' } : value
    ))
    const result = [{ key: `whole-${wholeKeys[row.label]}`, label: row.label, values }]
    if (row.label === '最大声压级') {
      result.push({
        key: 'whole-ratedMaximumSplDb',
        label: '额定声压级',
        values: products.map((product) => ({
          model: product.model,
          text: Number.isFinite(product.ratedMaximumSplDb) ? `${product.ratedMaximumSplDb} dB SPL` : '未提供',
        })),
      })
    }
    return result
  })
  groups.push({ key: 'whole', label: '整箱参数', rows: wholeRows })
  return groups.flatMap((group) => {
    const rows = group.rows
      .filter((row) => row.values.some((value) => !['不适用', '未提供'].includes(value.text)))
      .map((row) => ({ ...row, different: new Set(row.values.map((value) => value.text)).size > 1 }))
    return rows.length ? [{
      key: `${group.key}-group`,
      label: group.label,
      values: [],
      groupHeader: true,
      different: rows.some((row) => row.different),
    }, ...rows] : []
  })
}

function buildComparisonRows(comparison) {
  if (comparison.type === 'speaker' && comparison.models.some((model) => getProduct('speaker', model).bands)) {
    return makeSpeakerBandRows(comparison)
  }
  if (comparison.type !== 'amplifier') {
    return comparison.rows.map((row) => ({ ...row, key: row.label }))
  }

  const products = comparison.models.map((model) => getProduct('amplifier', model))
  const series = comparison.rows.find((row) => row.label === '系列')
  return [
    { ...series, key: series.label },
    ...makeAmplifierPowerRows('stereoPower', '立体声输出', products),
    ...makeAmplifierPowerRows('bridgePower', '桥接输出', products),
  ]
}

Page({
  data: {
    models: [],
    rows: [],
    typeLabel: '',
    onlyDifferent: false,
    hasDifferences: false,
  },

  onLoad() {
    this.eventChannel = this.getOpenerEventChannel()
    this.eventChannel.on('comparison', (comparison) => {
      const rows = buildComparisonRows(comparison)
      this.setData({
        models: comparison.models,
        rows,
        typeLabel: TYPE_LABELS[comparison.type],
        onlyDifferent: comparison.onlyDifferent,
        hasDifferences: rows.some((row) => row.different),
      })
    })
  },

  onDifferenceChange(event) {
    const onlyDifferent = event.detail.value
    if (this.data.onlyDifferent === onlyDifferent) return
    this.setData({ onlyDifferent })
    this.eventChannel.emit('comparisonChanged', onlyDifferent)
    vibrate('light')
  },
})
