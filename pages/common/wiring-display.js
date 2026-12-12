function countProjectLines(project) {
  const lines = project?.wiringSchedule?.lines
  return Array.isArray(lines) ? lines.length : 0
}

// Load the device catalog only when displaying a device.
let deviceLabels
function deviceLabel(type) {
  if (!deviceLabels) {
    const { DEVICE_OPTIONS } = require('../../utils/project-wiring')
    deviceLabels = new Map(DEVICE_OPTIONS.map(({ id, label }) => [id, label]))
  }
  return deviceLabels.get(type) || '自定义'
}

function projectDeviceNames(sourceDevices) {
  const projected = new Map()
  const byType = new Map()
  sourceDevices.forEach((device) => {
    if (!byType.has(device.type)) byType.set(device.type, [])
    byType.get(device.type).push(device)
  })

  byType.forEach((devices, type) => {
    const typeLabel = deviceLabel(type)
    const legacy = devices.filter((device) => !Object.prototype.hasOwnProperty.call(device, 'autoName'))
    const legacyNumbered = legacy.map((device) => {
      const suffix = device.name.startsWith(typeLabel) ? device.name.slice(typeLabel.length) : ''
      return /^[1-9]\d*$/.test(suffix) ? Number(suffix) : null
    })
    const canInferLegacy = type !== 'custom'
    const completeLegacySequence = canInferLegacy && legacy.length > 1
      && legacyNumbered.every((number) => Number.isSafeInteger(number) && number >= 1 && number <= legacy.length)
      && new Set(legacyNumbered).size === legacy.length
    const singletonLegacyAuto = canInferLegacy && legacy.length === 1
      && (legacy[0].name === typeLabel || legacyNumbered[0] === 1)
    const inferredLegacyIds = new Set(completeLegacySequence || singletonLegacyAuto
      ? legacy.map((device) => device.id)
      : [])
    const automatic = devices.filter((device) => device.autoName === true || inferredLegacyIds.has(device.id))
    automatic.forEach((device, index) => {
      projected.set(device.id, {
        name: automatic.length === 1 ? typeLabel : `${typeLabel}${index + 1}`,
        ...(device.autoName === true ? {} : { nameProvenanceAmbiguous: true }),
      })
    })

    legacy.forEach((device, index) => {
      if (inferredLegacyIds.has(device.id)) return
      const inferred = device.name === typeLabel || legacyNumbered[index] === 1
      projected.set(device.id, {
        name: device.name,
        ...(inferred ? { nameProvenanceAmbiguous: true } : {}),
      })
    })

    devices.filter((device) => device.autoName === false).forEach((device) => {
      projected.set(device.id, { name: device.name, nameProvenanceAmbiguous: false })
    })
  })
  return projected
}

function deviceIdentityKey(line, side) {
  const id = line[`${side}DeviceId`]
  return id ? `device:${id}` : `legacy:${JSON.stringify(line[`${side}Device`] || '')}`
}

function endpointKey(line, side) {
  const deviceKey = deviceIdentityKey(line, side)
  const location = String(line[`${side}Location`] || '').trim()
  return location ? JSON.stringify(['location', location, deviceKey]) : deviceKey
}

function buildWiringDevices(sourceDevices, lines) {
  const nameProjection = projectDeviceNames(sourceDevices)
  const devices = sourceDevices.map((device) => ({
    ...device,
    ...nameProjection.get(device.id),
    legacy: false,
    key: `device:${device.id}`,
    typeLabel: deviceLabel(device.type),
    lineCount: 0,
    sourceLineCount: 0,
  }))
  const deviceMap = new Map(devices.map((device) => [device.key, device]))
  lines.forEach((line) => {
    for (const side of ['from', 'to']) {
      const key = deviceIdentityKey(line, side)
      const name = String(line[`${side}Device`] || '').trim()
      if (!deviceMap.has(key) && !line[`${side}DeviceId`] && name) {
        const device = {
          id: key,
          key,
          name,
          type: 'custom',
          typeLabel: '自定义',
          legacy: true,
          lineCount: 0,
          sourceLineCount: 0,
        }
        devices.push(device)
        deviceMap.set(key, device)
      }
    }
  })
  const nameCounts = new Map()
  devices.forEach(({ name }) => nameCounts.set(name, (nameCounts.get(name) || 0) + 1))
  devices.forEach((device, index) => {
    device.choiceLabel = nameCounts.get(device.name) > 1 ? `${device.name} · ${index + 1}` : device.name
  })
  return { devices, deviceMap }
}

module.exports = { countProjectLines, buildWiringDevices, deviceIdentityKey, endpointKey }
