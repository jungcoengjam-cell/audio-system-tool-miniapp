'use strict'

// Generate with node tests/generate-dmx-channel-data.cjs. Use --check for read-only verification.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const missingRanges = 4095
const commonTextFragments = [
  '通道保留/未定义', '灯珠线性调光', '线性调光', '调光', '线性调', '频闪灯', '图案', '颜色', '频闪', '效果', '由慢到快', '组辅光', '通道',
  '慢到快', '从暗到亮', '线性', '蓝色', '红色', '绿色', '暗到亮', '宏功能', '辅光', '灯珠', '白色', '速度', '第1', '旋转', '功能',
  '自走', '选择', '模式', '主灯', '图形', '段RGB', '抖动', '棱镜', '（数值为0时无效）', '第2', '，由', '色 0-100%', '由快到慢',
  '（配合缩放', '色温', '0-100%', '水平', '数值', '快到慢', '垂直', '电机', '冷白', '暖白', '度由',
]
const parts = [
  ['-extra', 'stageLightingChannelProfilesExtra'],
  ['-final-a', 'stageLightingChannelProfilesFinalA'],
  ['-final-b', 'stageLightingChannelProfilesFinalB'],
  ['', 'stageLightingChannelProfiles'],
]
const outputDirectory = path.join(__dirname, '../pages/dmx-address/data')
const strings = [], rangeLists = [], channelRows = []
const stringIndices = new Map(), rangeIndices = new Map(), channelIndices = new Map()
const sourcePatterns = [], pageLists = [], metadata = []
const sourceIndices = new Map(), pageIndices = new Map(), metadataIndices = new Map()

function intern(value, values, indices) {
  if (indices.has(value)) return indices.get(value)
  const index = values.length
  assert(index < missingRanges, 'Two-character dictionary index exhausted')
  values.push(value)
  indices.set(value, index)
  return index
}

function code(index) {
  assert(Number.isInteger(index) && index >= 0 && index <= missingRanges)
  return alphabet[Math.floor(index / 64)] + alphabet[index % 64]
}

function stringCode(value) {
  assert.equal(typeof value, 'string')
  return code(intern(value, strings, stringIndices))
}

function encodeChannel(channel, index) {
  const hasRanges = Object.hasOwn(channel, 'ranges')
  assert.deepEqual(Object.keys(channel), hasRanges
    ? ['channel', 'name', 'summary', 'ranges'] : ['channel', 'name', 'summary'])
  assert.equal(channel.channel, index + 1)
  let rangesCode = code(missingRanges)
  if (hasRanges) {
    const ranges = channel.ranges.map(range => {
      assert.deepEqual(Object.keys(range), ['range', 'description'])
      return stringCode(range.range) + stringCode(range.description)
    }).join('')
    rangesCode = code(intern(ranges, rangeLists, rangeIndices))
  }
  const row = stringCode(channel.name) + stringCode(channel.summary) + rangesCode
  return code(intern(row, channelRows, channelIndices))
}

function encodeProfiles(profiles, excludedModels) {
  const encoded = {}
  for (const [model, profile] of Object.entries(profiles)) {
    if (excludedModels.has(model)) continue
    assert.deepEqual(Object.keys(profile),
      ['model', 'source', 'sourcePages', 'sourcePageText', 'verification', 'verificationStatus', 'modes'])
    assert.equal(profile.model, model)
    const modes = profile.modes.map(mode => {
      assert.deepEqual(Object.keys(mode), ['channelCount', 'channels'])
      return [mode.channelCount, mode.channels.map(encodeChannel).join('')]
    })
    const modelIndex = profile.source.indexOf(model)
    const pattern = modelIndex < 0 ? [profile.source]
      : [profile.source.slice(0, modelIndex), profile.source.slice(modelIndex + model.length)]
    const sourceId = intern(JSON.stringify(pattern), sourcePatterns, sourceIndices)
    const pagesId = intern(JSON.stringify(profile.sourcePages), pageLists, pageIndices)
    const textId = intern(profile.sourcePageText, metadata, metadataIndices)
    const verificationId = intern(profile.verification, metadata, metadataIndices)
    const statusId = intern(profile.verificationStatus, metadata, metadataIndices)
    encoded[model] = [sourceId, pagesId, textId, verificationId, statusId, modes]
  }
  return encoded
}

function renderDictionary() {
  // Every index uses two base64url characters. Range entries use four characters,
  // channel entries six. A missing ranges field uses the reserved final index.
  const packedStrings = strings.map(value => {
    assert(!value.startsWith('~'), 'Reserved numeric-range prefix in string dictionary')
    const match = value.match(/^(0|[1-9]\d{0,2})–(0|[1-9]\d{0,2})$/)
    if (!match || Number(match[1]) > 255 || Number(match[2]) > 255) return value
    const range = (Number(match[1]) << 8) | Number(match[2])
    return '~' + alphabet[range >> 12] + alphabet[(range >> 6) & 63] + alphabet[range & 63]
  })
  let packedStringTable = packedStrings.join('|')
  const textFragments = packedStringTable.includes('!') ? [] : commonTextFragments
  textFragments.forEach((fragment, index) => {
    packedStringTable = packedStringTable.split(fragment).join('!' + alphabet[index])
  })
  const decoder = [
    'function decodeText(text) {',
    "  if (text[0] !== '~') return text",
    '  const range = (digits[text.charCodeAt(1)] << 12) | (digits[text.charCodeAt(2)] << 6) | digits[text.charCodeAt(3)]',
    "  return (range >> 8) + '–' + (range & 255)",
    '}',
    'function indexAt(text, offset) {',
    '  return digits[text.charCodeAt(offset)] * 64 + digits[text.charCodeAt(offset + 1)]',
    '}',
    'function decodeChannel(id, channel) {',
    '  const offset = id * 6',
    '  const result = { channel, name: strings[indexAt(channelRows, offset)], summary: strings[indexAt(channelRows, offset + 2)] }',
    '  const rangesId = indexAt(channelRows, offset + 4)',
    '  if (rangesId !== 4095) {',
    '    const packed = rangeLists[rangesId]',
    '    result.ranges = []',
    '    for (let i = 0; i < packed.length; i += 4) {',
    '      result.ranges.push({ range: strings[indexAt(packed, i)], description: strings[indexAt(packed, i + 2)] })',
    '    }',
    '  }',
    '  return result',
    '}',
    'function decodeProfiles(encoded) {',
    '  const profiles = {}',
    '  for (const [model, [sourceId, pagesId, textId, verificationId, statusId, modes]] of Object.entries(encoded)) {',
    '    const pattern = sourcePatterns[sourceId]',
    '    const source = pattern.length === 2 ? pattern[0] + model + pattern[1] : pattern[0]',
    '    profiles[model] = { model, source, sourcePages: pageLists[pagesId].slice(), sourcePageText: metadata[textId],',
    '      verification: metadata[verificationId], verificationStatus: metadata[statusId],',
    '      modes: modes.map(([channelCount, sequence]) => {',
    '        const channels = []',
    '        for (let i = 0; i < sequence.length; i += 2) channels.push(decodeChannel(indexAt(sequence, i), i / 2 + 1))',
    '        return { channelCount, channels }',
    '      }),',
    '    }',
    '  }',
    '  return profiles',
    '}',
    'module.exports = { decodeProfiles }',
  ].join('\n')
  assert(strings.every(value => !value.includes('|')), 'String dictionary separator is present in a value')
  assert(rangeLists.every(value => !value.includes('.')), 'Range dictionary separator is present in a value')
  const encodedStringTable = JSON.stringify(packedStringTable)
    + (textFragments.length
      ? `.replace(/!([A-Za-z])/g, (_match, code) => textFragments[digits[code.charCodeAt(0)]])`
      : '')
  return '// Generated by tests/generate-dmx-channel-data.cjs\n'
    + "const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'" + '\n'
    + 'const digits = Array.from({ length: 128 }, (_, i) => alphabet.indexOf(String.fromCharCode(i)))\n'
    + (textFragments.length ? 'const textFragments = ' + JSON.stringify(textFragments) + '\n' : '')
    + 'const strings = ' + encodedStringTable + ".split('|').map(decodeText)\n"
    + 'const rangeLists = ' + JSON.stringify(rangeLists.join('.')) + ".split('.')\n"
    + 'const channelRows = ' + JSON.stringify(channelRows.join('')) + '\n'
    + 'const sourcePatterns = [' + sourcePatterns.join(',') + ']\n'
    + 'const pageLists = [' + pageLists.join(',') + ']\n'
    + 'const metadata = ' + JSON.stringify(metadata) + '\n'
    + decoder + '\n'
}

function renderPart(exportName, encoded, isMain) {
  const entries = Object.entries(encoded).map(([model, value]) => '  ' + JSON.stringify(model) + ': ' + JSON.stringify(value))
  let output = '// Generated by tests/generate-dmx-channel-data.cjs\n'
    + "const { decodeProfiles } = require('./stage-lighting-channels-dictionary')\n"
  if (isMain) {
    output += "const { stageLightingChannelProfilesExtra } = require('./stage-lighting-channels-extra')\n"
      + "const { stageLightingChannelProfilesFinalA } = require('./stage-lighting-channels-final-a')\n"
      + "const { stageLightingChannelProfilesFinalB } = require('./stage-lighting-channels-final-b')\n"
      + 'const ' + exportName + ' = Object.freeze({\n'
      + '  ...stageLightingChannelProfilesExtra, ...stageLightingChannelProfilesFinalA, ...stageLightingChannelProfilesFinalB,\n'
      + '  ...decodeProfiles({\n' + entries.join(',\n') + '\n  }),\n})\n'
  } else {
    output += 'const ' + exportName + ' = decodeProfiles({\n' + entries.join(',\n') + '\n})\n'
  }
  return output + 'module.exports = { ' + exportName + ' }\n'
}

const expected = parts.map(([suffix, exportName]) => {
  const source = path.join(__dirname, 'dmx-channel-sources', 'stage-lighting-channels' + suffix + '.source.js')
  return { suffix, exportName, profiles: require(source)[exportName] }
})
const excludedModels = new Set()
const outputs = []
for (const part of expected) {
  const isMain = part.suffix === ''
  const encoded = encodeProfiles(part.profiles, isMain ? excludedModels : new Set())
  outputs.push([path.join(outputDirectory, 'stage-lighting-channels' + part.suffix + '.js'),
    renderPart(part.exportName, encoded, isMain)])
  if (!isMain) Object.keys(part.profiles).forEach(model => excludedModels.add(model))
}
outputs.push([path.join(outputDirectory, 'stage-lighting-channels-dictionary.js'), renderDictionary()])

const check = process.argv.includes('--check')
for (const [file, contents] of outputs) {
  if (check) assert.equal(fs.readFileSync(file, 'utf8'), contents, path.basename(file) + ' 生成内容不一致')
  else fs.writeFileSync(file, contents)
}
for (const part of expected) {
  const file = path.join(outputDirectory, 'stage-lighting-channels' + part.suffix + '.js')
  const actual = require(file)[part.exportName]
  assert.deepStrictEqual(actual, part.profiles, part.exportName + ' 通道资料与来源不一致')
  assert.equal(JSON.stringify(actual), JSON.stringify(part.profiles), part.exportName + ' 字段次序不一致')
  console.log(path.basename(file), fs.statSync(file).size, 'B，通道资料核对通过')
}
console.log('stage-lighting-channels-dictionary.js', fs.statSync(outputs.at(-1)[0]).size, 'B')
